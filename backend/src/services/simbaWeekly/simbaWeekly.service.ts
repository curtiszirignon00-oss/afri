// Rapport hebdomadaire SIMBA des abonnés Pro : portefeuilles, titres suivis, commentaire.
// Les chiffres viennent du code ; le modèle n'écrit que le commentaire, et le rapport part sans lui en cas de panne.

import prisma from '../../config/prisma';
import { log } from '../../config/logger';
import config from '../../config/environnement';
import { GRACE_DAYS } from '../../config/plans';
import { completeChain } from '../../ai/providers';
import { CHAINS, stripReasoning } from '../../ai/models';
import { checkGrounding } from '../../ai/numberCheck';
import { sendEmail } from '../email.service';
import { createNotification } from '../notification.service';
import { previousNotes } from '../alertSnapshot.service';
import { computeGScores } from '../gscore/gscore.service';
import { toResultPublication } from '../publications.service';
import { compositeSeries, realPerformance, simulatedPerformance } from '../performance/performance.service';
import { listSimulatedPortfolios } from '../portfolio.service.prisma';
import { listPortfolios as listRealPortfolios } from '../real-portfolio/real-portfolio.service';
import { adjustHistoryRows, splitDivisorAt } from '../splitAdjust.service';
import { getCurrentPlan, stableId } from '../subscription.service';
import { SCORE_STEP, SYSTEM_PROMPT, factsText, isEmpty, portfolioWeek, renderEmail, weekChange, type WeeklyPortfolio, type WeeklyReport } from './content';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Variation de chaque titre sur la semaine, fractionnements neutralisés. */
async function tickerWeeks(tickers: string[], from: string, to: string): Promise<Map<string, number | null>> {
  const rows = await adjustHistoryRows(await prisma.stockHistory.findMany({
    // Une marge avant la semaine : un titre peu échangé n'a pas coté chaque jour
    where: { stock_ticker: { in: tickers }, close: { gt: 0 }, date: { gte: new Date(Date.parse(from) - 30 * DAY) } },
    orderBy: { date: 'asc' }, select: { stock_ticker: true, date: true, close: true },
  }));
  const by = new Map<string, { date: string; value: number }[]>();
  for (const r of rows) by.set(r.stock_ticker, [...(by.get(r.stock_ticker) ?? []), { date: iso(r.date), value: r.close }]);
  return new Map(tickers.map((t) => [t, weekChange(by.get(t) ?? [], from, to)]));
}

export async function buildWeeklyReport(userId: string, now = new Date()): Promise<WeeklyReport> {
  const to = iso(now), from = iso(new Date(now.getTime() - 7 * DAY));
  const [simulated, real, watched, composite] = await Promise.all([
    listSimulatedPortfolios(userId), listRealPortfolios(userId),
    prisma.watchlistItem.findMany({ where: { userId }, select: { stock_ticker: true } }), compositeSeries(),
  ]);

  const reports = [];
  for (const p of simulated) reports.push(await simulatedPerformance(userId, p.id));
  for (const p of real) reports.push(await realPerformance(userId, p.id));
  const open = reports.filter((r) => r !== null).filter((r) => r.positions.length > 0);

  const held = open.flatMap((r) => r.positions.map((p) => p.ticker));
  const tickers = [...new Set([...held, ...watched.map((w) => w.stock_ticker)])];
  const [weeks, stocks, board, before, published, dividends] = await Promise.all([
    tickerWeeks([...new Set(held)], from, to),
    prisma.stock.findMany({ where: { symbol: { in: tickers } }, select: { symbol: true, company_name: true } }),
    computeGScores(), previousNotes(tickers),
    prisma.financialPublication.findMany({
      where: { stock_ticker: { in: tickers }, published_at: { gt: new Date(`${from}T00:00:00.000Z`), lte: now } }, orderBy: { published_at: 'asc' },
    }),
    prisma.corporateAction.findMany({
      where: { stock_ticker: { in: tickers }, type: 'DIVIDEND', verified: true, amount: { gt: 0 }, ex_date: { gt: now, lte: new Date(now.getTime() + 45 * DAY) } },
      orderBy: { ex_date: 'asc' }, select: { stock_ticker: true, ex_date: true, amount: true },
    }),
  ]);
  const nameOf = new Map(stocks.map((s) => [s.symbol, s.company_name]));
  const name = (t: string) => nameOf.get(t) ?? t;
  const noteOf = new Map(board.rows.map((r) => [r.symbol, r.note]));

  const portfolios: WeeklyPortfolio[] = open.map((r) => ({
    id: r.id, name: r.name, kind: r.kind, totalValue: r.totalValue, weekPct: portfolioWeek(r.series, from, to),
    lines: r.positions.map((p) => ({ ticker: p.ticker, name: p.name, weight: p.weight, weekPct: weeks.get(p.ticker) ?? null })),
  }));

  return {
    from, to, compositePct: weekChange(composite, from, to), portfolios,
    scores: tickers.flatMap((t) => {
      const a = before.get(t), b = noteOf.get(t);
      return a !== undefined && b !== undefined && Math.abs(b - a) >= SCORE_STEP ? [{ ticker: t, name: name(t), before: a, now: b }] : [];
    }).sort((x, y) => Math.abs(y.now - y.before) - Math.abs(x.now - x.before)),
    results: published.map((p) => ({ ticker: p.stock_ticker, name: name(p.stock_ticker), label: toResultPublication(p).periodLabel, date: iso(p.published_at), url: p.url })),
    dividends: await Promise.all(dividends.map(async (d) => ({
      ticker: d.stock_ticker, name: name(d.stock_ticker), exDate: iso(d.ex_date), amount: d.amount! / (await splitDivisorAt(d.stock_ticker, d.ex_date)),
    }))),
    commentary: null,
  };
}

/** Commentaire de SIMBA ; null si le modèle est indisponible ou cite un chiffre absent des faits. */
export async function writeCommentary(report: WeeklyReport): Promise<string | null> {
  const facts = factsText(report);
  try {
    // Chaîne « private » : des portefeuilles réels peuvent figurer dans les faits
    const { completion } = await completeChain(CHAINS.private, {
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: facts }], temperature: 0.3, max_tokens: 1500,
    }, 'weekly-pro');
    const text = stripReasoning(completion.choices[0]?.message?.content ?? '').replace(/\*\*|^#+\s*/gm, '').trim();
    const invented = checkGrounding(text, [facts]).ungrounded;
    if (invented.length) log.warn('[Rapport Pro] commentaire écarté : chiffres absents des données', { count: invented.length });
    return text && !invented.length ? text : null;
  } catch (err: any) {
    log.warn('[Rapport Pro] commentaire indisponible', { err: err?.message });
    return null;
  }
}

/** Envoie le rapport de la semaine à chaque abonné Pro. Rejouable : un seul rapport par abonné et par semaine. */
export async function sendProWeeklyReports(now = new Date()): Promise<{ sent: number; skipped: number; failed: number }> {
  const result = { sent: 0, skipped: 0, failed: 0 };
  const periods = await prisma.subscription.findMany({
    where: { plan: 'pro', status: 'active', startsAt: { lte: now }, endsAt: { gt: new Date(now.getTime() - GRACE_DAYS * DAY) } }, select: { userId: true },
  });
  for (const userId of new Set(periods.map((p) => p.userId))) {
    const id = stableId(`weekly-pro:${userId}:${iso(now)}`);
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId }, select: { id: true, email: true, name: true, role: true, investorProfile: { select: { email_notifications: true, weekly_digest: true } } },
      });
      if (!user || (await getCurrentPlan(user)).plan !== 'pro' || await prisma.simbaWeeklyReport.findUnique({ where: { id }, select: { id: true } })) { result.skipped++; continue; }
      const report = await buildWeeklyReport(userId, now);
      if (isEmpty(report)) { result.skipped++; continue; }
      report.commentary = await writeCommentary(report);
      // Enregistré avant l'envoi : une reprise ne peut pas envoyer deux fois le même rapport
      await prisma.simbaWeeklyReport.create({ data: { id, userId, week: iso(now), content: report as object } });
      await createNotification({
        userId, type: 'SYSTEM', title: 'Votre rapport SIMBA de la semaine', message: `Portefeuilles, scores et résultats ${iso(now).slice(8)}/${iso(now).slice(5, 7)} : votre rapport est prêt.`,
        metadata: { url: '/mon-abonnement#rapports' },
      });
      const prefs = user.investorProfile;
      if (prefs?.email_notifications !== false && prefs?.weekly_digest !== false) {
        await sendEmail({ to: user.email, ...renderEmail(report, user.name, config.app.frontendUrl) });
      }
      result.sent++;
    } catch (err: any) {
      result.failed++;
      log.error('[Rapport Pro] envoi impossible', { userId, err: err?.message });
    }
    await new Promise((r) => setTimeout(r, 3000)); // limites par minute de l'IA et du serveur d'e-mails
  }
  return result;
}

export async function listWeeklyReports(userId: string): Promise<{ id: string; week: string; content: WeeklyReport }[]> {
  const rows = await prisma.simbaWeeklyReport.findMany({ where: { userId }, orderBy: { week: 'desc' }, take: 8, select: { id: true, week: true, content: true } });
  return rows.map((r) => ({ id: r.id, week: r.week, content: r.content as unknown as WeeklyReport }));
}
