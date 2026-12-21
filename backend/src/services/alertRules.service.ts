/**
 * Alertes multicritères (PriceAlert.alert_type = "MULTI") : création, mise à jour et contrôle
 * pendant la séance (appelé par jobs/scraping.job.ts après chaque relevé des cours).
 */
import prisma from '../config/prisma';
import config from '../config/environnement';
import { log } from '../config/logger';
import { sendEmail } from './email.service';
import { createNotification } from './notification.service';
import { loadAlertSnapshots } from './alertSnapshot.service';
import {
  evaluateRule, shouldFire, describeCondition, describeResult,
  type AlertCondition, type AlertCombine, type AlertRepeat, type AlertRuleInput,
} from '../utils/alertRules';
import { limitsFor } from './entitlements.service';
import { getActiveAlerts, type PriceAlertWithUser } from './price-alert.service.prisma';

const ALERTS_PER_USER = 200;

/** Seuil de cours « principal » gardé dans target_price pour les anciens écrans. */
const primaryPrice = (conds: AlertCondition[]) => conds.find(c => c.metric === 'price')?.value ?? 0;

export async function createAlertRule(userId: string, input: AlertRuleInput) {
  const count = await prisma.priceAlert.count({ where: { userId, is_active: true } });
  if (count >= ALERTS_PER_USER) throw new Error(`Limite d'alertes atteinte (${ALERTS_PER_USER}).`);
  return prisma.priceAlert.create({
    data: {
      userId,
      stock_ticker: input.stockTicker.toUpperCase(),
      alert_type: 'MULTI',
      target_price: primaryPrice(input.conditions),
      conditions: input.conditions as object[],
      combine: input.combine,
      repeat: input.repeat,
      label: input.label || null,
      notify_email: input.notifyEmail !== false,
      notify_in_app: input.notifyInApp !== false,
      trigger_count: 0,
    },
  });
}

export async function updateAlertRule(alertId: string, userId: string, input: AlertRuleInput) {
  const existing = await prisma.priceAlert.findUnique({ where: { id: alertId } });
  if (!existing) throw new Error('Alerte non trouvée');
  if (existing.userId !== userId) throw new Error('Non autorisé à modifier cette alerte');
  return prisma.priceAlert.update({
    where: { id: alertId },
    data: {
      alert_type: 'MULTI',
      target_price: primaryPrice(input.conditions),
      conditions: input.conditions as object[],
      combine: input.combine,
      repeat: input.repeat,
      label: input.label || null,
      notify_email: input.notifyEmail !== false,
      notify_in_app: input.notifyInApp !== false,
      // Une règle modifiée repart de zéro : elle peut se déclencher à nouveau
      is_active: true,
      is_notified: false,
    },
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function sendRuleEmail(p: { email: string; name: string | null; ticker: string; company: string; label: string | null; lines: string[]; once: boolean }) {
  const url = `${config.app.frontendUrl}/stock/${p.ticker}`;
  const watchUrl = `${config.app.frontendUrl}/watchlist`;
  const title = p.label ? `${p.ticker} · ${p.label}` : `${p.ticker} · ${p.company}`;
  const items = p.lines.map(l => `<li style="margin:0 0 6px">${esc(l)}</li>`).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Alerte ${esc(p.ticker)}</title></head>
<body style="margin:0;padding:24px;background:#F1F5F9;font-family:Segoe UI,Arial,sans-serif;color:#0B375C">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px">
    <p style="margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#C2410C">Alerte watchlist</p>
    <h1 style="margin:0 0 16px;font-size:22px">${esc(title)}</h1>
    <p style="margin:0 0 12px;color:#475569">Bonjour ${esc(p.name || 'Investisseur')}, votre alerte vient de se déclencher :</p>
    <ul style="margin:0 0 20px;padding-left:18px;color:#0B375C;font-weight:600">${items}</ul>
    <p style="margin:0 0 24px;color:#64748B;font-size:14px">${p.once
      ? 'Cette alerte est maintenant désactivée. Vous pouvez la réactiver depuis votre watchlist.'
      : 'Cette alerte reste active : vous serez prévenu au plus une fois par séance tant que la condition est remplie.'}</p>
    <a href="${url}" style="display:inline-block;padding:12px 22px;background:#F48418;color:#0B375C;font-weight:700;border-radius:8px;text-decoration:none">Voir ${esc(p.ticker)}</a>
    <a href="${watchUrl}" style="display:inline-block;margin-left:12px;color:#0B375C;font-weight:600">Ma watchlist</a>
    <p style="margin:28px 0 0;font-size:12px;color:#94A3B8">Informations à titre éducatif, pas un conseil en investissement. AfriBourse · contact@africbourse.com</p>
  </div>
</body></html>`;
  const text = `Alerte ${title}\n\n${p.lines.map(l => `- ${l}`).join('\n')}\n\n${url}`;
  await sendEmail({ to: p.email, subject: `Alerte ${p.ticker} : ${p.lines[0]}`, html, text });
}

const conditionsOf = (alert: PriceAlertWithUser) => (Array.isArray(alert.conditions) ? alert.conditions : []) as unknown as AlertCondition[];

/** Une alerte Pro reste en place après la fin de l'abonnement, mais ne se déclenche plus avant son renouvellement. */
async function stillIncluded(alert: PriceAlertWithUser): Promise<boolean> {
  const metrics = conditionsOf(alert).map(c => c.metric);
  const score = metrics.includes('simba') || metrics.includes('simba_change'), results = metrics.includes('results');
  if (!score && !results) return true;
  const limits = await limitsFor(alert.user);
  return (!score || limits.scoreAlerts) && (!results || limits.resultsAlerts);
}

/** Alertes « publication de résultats » des titres qui viennent de publier (appelé après le relevé de brvm.org). */
export async function checkResultsAlerts(tickers: string[]): Promise<number> {
  const concerned = (await getActiveAlerts())
    .filter(a => a.alert_type === 'MULTI' && tickers.includes(a.stock_ticker) && conditionsOf(a).some(c => c.metric === 'results'));
  return checkMultiCriteriaAlerts(concerned);
}

/** Contrôle toutes les règles multicritères actives. Renvoie le nombre de déclenchements. */
export async function checkMultiCriteriaAlerts(alerts: PriceAlertWithUser[]): Promise<number> {
  if (alerts.length === 0) return 0;
  const tickers = [...new Set(alerts.map(a => a.stock_ticker))];
  const [snapshots, names] = await Promise.all([
    loadAlertSnapshots(tickers),
    prisma.stock.findMany({ where: { symbol: { in: tickers } }, select: { symbol: true, company_name: true } }),
  ]);
  const nameBy = new Map(names.map(n => [n.symbol, n.company_name]));
  const now = new Date();
  let fired = 0;

  for (const alert of alerts) {
    try {
      const ticker = snapshots.get(alert.stock_ticker);
      const conditions = conditionsOf(alert);
      if (!ticker || conditions.length === 0) continue;
      // Une publication ne compte que si elle est arrivée après l'alerte, et une seule fois
      const since = alert.last_triggered_at ?? alert.created_at;
      const snap = ticker.results && ticker.results.at <= since ? { ...ticker, results: null } : ticker;
      const combine = (alert.combine === 'any' ? 'any' : 'all') as AlertCombine;
      const repeat = (alert.repeat === 'session' ? 'session' : 'once') as AlertRepeat;
      const { met, results } = evaluateRule(conditions, combine, snap);
      if (!shouldFire(met, repeat, alert.last_triggered_at, now) || !(await stillIncluded(alert))) continue;

      const lines = results.filter(r => r.ok).map(describeResult);
      const once = repeat === 'once';
      await prisma.priceAlert.update({
        where: { id: alert.id },
        data: {
          last_triggered_at: now,
          triggered_at: now,
          triggered_price: snap.price ?? 0,
          trigger_count: (alert.trigger_count ?? 0) + 1,
          ...(once ? { is_active: false, is_notified: true } : {}),
        },
      });

      const company = nameBy.get(alert.stock_ticker) || alert.stock_ticker;
      let emailSent = false;
      if (alert.notify_email && alert.user?.email) {
        try {
          await sendRuleEmail({ email: alert.user.email, name: alert.user.name, ticker: alert.stock_ticker, company, label: alert.label, lines, once });
          emailSent = true;
        } catch (e) { log.error(`[alertes] e-mail ${alert.id}`, e); }
      }
      if (alert.notify_in_app) {
        await createNotification({
          userId: alert.userId,
          type: 'PRICE_ALERT',
          title: `Alerte ${alert.stock_ticker}${alert.label ? ` · ${alert.label}` : ''}`,
          message: `${company} : ${lines.join(' · ')}`,
          metadata: { stockSymbol: alert.stock_ticker, stockName: company, currentPrice: snap.price, alertType: 'MULTI', conditions: conditions.map(describeCondition) },
        }).catch(e => log.error(`[alertes] notification ${alert.id}`, e));
      }
      await prisma.priceAlertNotification.create({
        data: {
          priceAlertId: alert.id,
          triggered_price: snap.price ?? 0,
          notification_method: alert.notify_email && alert.notify_in_app ? 'BOTH' : alert.notify_email ? 'EMAIL' : 'IN_APP',
          email_sent: emailSent,
          email_sent_at: emailSent ? now : null,
        },
      }).catch(e => log.error(`[alertes] journal ${alert.id}`, e));
      fired++;
    } catch (e) {
      log.error(`[alertes] règle ${alert.id}`, e);
    }
  }
  return fired;
}
