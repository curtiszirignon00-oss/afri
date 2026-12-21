// E-mails de l'abonnement : reçu après paiement, rappels avant l'échéance (J-7, J-2) et le jour de la fin.
// Les formules sont prépayées : sans rappel, l'accès s'arrête en silence.

import { prisma } from '../config/database';
import { log } from '../config/logger';
import config from '../config/environnement';
import { GRACE_DAYS, PLANS, type BillingPeriod, type PlanId } from '../config/plans';
import { sendEmail } from './email.service';
import { createNotification } from './notification.service';
import { stableId, type SubscriptionPeriod } from './subscription.service';

const DAY = 86_400_000;
export type ReminderKind = 'j7' | 'j2' | 'j0';

/**
 * Rappel dû pour un abonné, d'après toutes ses périodes. Seule la DERNIÈRE compte : un renouvellement
 * déjà payé, ou une formule qui prend la suite, annule le rappel de la période en cours.
 */
export function reminderDue(periods: SubscriptionPeriod[], now = new Date()): { kind: ReminderKind; period: SubscriptionPeriod } | null {
  const last = periods.filter((p) => p.status === 'active').sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];
  if (!last || last.startsAt.getTime() > now.getTime()) return null;
  const left = (last.endsAt.getTime() - now.getTime()) / DAY;
  if (left <= -GRACE_DAYS) return null;
  if (left <= 0) return { kind: 'j0', period: last };
  if (left <= 2) return { kind: 'j2', period: last };
  // Une courte période offerte n'a pas besoin de deux rappels
  const total = (last.endsAt.getTime() - last.startsAt.getTime()) / DAY;
  return left <= 7 && total > 10 ? { kind: 'j7', period: last } : null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fcfa = (n: number) => `${n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
const dateFr = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const planName = (plan: string) => PLANS[plan as PlanId]?.name ?? plan;

interface Mail { title: string; paragraphs: string[]; rows?: [string, string][]; action: { label: string; path: string }; footer?: string }

export function renderNotice(m: Mail, name: string | null): { html: string; text: string } {
  const url = `${config.app.frontendUrl}${m.action.path}`;
  const rows = (m.rows ?? []).map(([a, b]) => `<tr><td style="padding:8px 8px 8px 0;border-bottom:1px solid #E2E8F0;color:#475569">${esc(a)}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #E2E8F0;font-weight:700">${esc(b)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.title)}</title></head>
<body style="margin:0;padding:24px 12px;background:#F1F5F9;font-family:Segoe UI,Arial,sans-serif;color:#0B375C">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 28px">
    <h1 style="margin:0 0 16px;font-size:22px">${esc(m.title)}</h1>
    <p style="margin:0 0 12px;color:#334155">Bonjour${name ? ` ${esc(name)}` : ''},</p>
    ${m.paragraphs.map((p) => `<p style="margin:0 0 12px;color:#334155;line-height:1.6">${esc(p)}</p>`).join('')}
    ${rows ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 8px;border-collapse:collapse;font-size:14px">${rows}</table>` : ''}
    <p style="margin:24px 0 0"><a href="${url}" style="display:inline-block;padding:12px 22px;background:#F48418;color:#0B375C;font-weight:700;border-radius:8px;text-decoration:none">${esc(m.action.label)}</a></p>
    <p style="margin:28px 0 0;font-size:12px;color:#64748B">${esc(m.footer ?? 'Une question sur votre abonnement ? Répondez à cet e-mail.')} AfriBourse · contact@africbourse.com</p>
  </div>
</body></html>`;
  const text = [m.title, '', `Bonjour${name ? ` ${name}` : ''},`, '', ...m.paragraphs, '', ...(m.rows ?? []).map(([a, b]) => `${a} : ${b}`), '', `${m.action.label} : ${url}`].join('\n');
  return { html, text };
}

export function reminderMail(kind: ReminderKind, period: SubscriptionPeriod & { period?: string }): Mail & { subject: string } {
  const name = planName(period.plan);
  const billing: BillingPeriod = period.period === 'annuel' ? 'annuel' : 'mensuel';
  const price = PLANS[period.plan as PlanId]?.prices?.[billing];
  const action = { label: `Renouveler ma formule ${name}`, path: `/checkout?offre=${period.plan}-${billing}` };
  const cost = price ? ` Renouvellement : ${fcfa(price)} pour ${billing === 'annuel' ? '12 mois' : '30 jours'}.` : '';
  const kept = 'Vos portefeuilles, listes et alertes sont conservés dans tous les cas.';
  if (kind === 'j0') {
    const until = dateFr(new Date(period.endsAt.getTime() + GRACE_DAYS * DAY));
    return {
      subject: `Votre formule ${name} est arrivée à échéance`, title: `Votre formule ${name} est arrivée à échéance`,
      paragraphs: [`Nous vous laissons l’accès jusqu’au ${until}, le temps de renouveler. Ensuite, votre compte repasse en formule Gratuite.${cost}`, kept], action,
    };
  }
  const when = dateFr(period.endsAt);
  return {
    subject: `Votre formule ${name} se termine le ${when}`, title: `Votre formule ${name} se termine le ${when}`,
    paragraphs: [`Rien n’est prélevé automatiquement : pour garder vos accès, renouvelez quand vous voulez. Les jours restants s’ajoutent à la nouvelle période, vous ne perdez rien à renouveler tôt.${cost}`, kept], action,
  };
}

/** Réserve un envoi : vrai une seule fois par période et par type, même si deux passages se croisent. */
async function claim(userId: string, subscriptionId: string, kind: string): Promise<boolean> {
  try {
    await prisma.subscriptionNotice.create({ data: { id: stableId(`notice:${subscriptionId}:${kind}`), userId, subscriptionId, kind } });
    return true;
  } catch (err: any) {
    if (err?.code === 'P2002') return false;
    throw err;
  }
}

/** Reçu d'un paiement confirmé. Ne bloque et n'échoue jamais : l'accès est déjà ouvert. */
export async function sendReceipt(subscriptionId: string): Promise<void> {
  try {
    const p = await prisma.subscription.findUnique({ where: { id: subscriptionId }, include: { user: { select: { email: true, name: true } } } });
    if (!p || !(await claim(p.userId, p.id, 'receipt'))) return;
    const name = planName(p.plan), later = p.startsAt.getTime() > Date.now() + 60_000;
    const mail = renderNotice({
      title: `Votre formule ${name} est ${later ? 'enregistrée' : 'active'}`,
      paragraphs: [later ? `Elle prendra la suite de votre formule en cours le ${dateFr(p.startsAt)}.` : 'Tous vos accès sont ouverts. Voici votre reçu.'],
      rows: [
        ['Formule', `${name}, ${p.period === 'annuel' ? '12 mois' : '30 jours'}`], ['Montant payé', fcfa(p.paidAmount)],
        ['Date', dateFr(p.created_at)], ['Accès', `du ${dateFr(p.startsAt)} au ${dateFr(p.endsAt)}`],
        ...(p.bonusDays ? [['Jours convertis', `${p.bonusDays} jours ajoutés en échange de votre ancienne formule`] as [string, string]] : []),
        ...(p.depositId ? [['Référence', p.depositId] as [string, string]] : []),
      ],
      action: { label: 'Voir mon abonnement', path: '/mon-abonnement' },
      footer: 'Aucun renouvellement automatique : nous vous écrirons avant l’échéance. Une question ? Répondez à cet e-mail.',
    }, p.user.name);
    await sendEmail({ to: p.user.email, subject: `Reçu de votre formule ${name}`, ...mail });
  } catch (err: any) {
    log.warn('[Abonnement] reçu non envoyé', { subscriptionId, err: err?.message });
  }
}

/** Passage quotidien : envoie les rappels dus. */
export async function sendDueReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const horizon = { gt: new Date(now.getTime() - GRACE_DAYS * DAY), lte: new Date(now.getTime() + 7 * DAY) };
  const ending = await prisma.subscription.findMany({ where: { status: 'active', endsAt: horizon }, select: { userId: true } });
  const result = { sent: 0, failed: 0 };
  for (const userId of new Set(ending.map((e) => e.userId))) {
    try {
      const periods = await prisma.subscription.findMany({ where: { userId, status: 'active', endsAt: { gt: horizon.gt } }, include: { user: { select: { email: true, name: true } } } });
      const due = reminderDue(periods, now);
      const period = due && periods.find((p) => p.id === due.period.id);
      if (!due || !period || !(await claim(userId, period.id, due.kind))) continue;
      const mail = reminderMail(due.kind, period);
      await createNotification({ userId, type: 'SYSTEM', title: mail.title, message: mail.paragraphs[0], metadata: { url: '/mon-abonnement' } });
      await sendEmail({ to: period.user.email, subject: mail.subject, ...renderNotice(mail, period.user.name) });
      result.sent++;
    } catch (err: any) {
      result.failed++;
      log.error('[Abonnement] rappel non envoyé', { userId, err: err?.message });
    }
  }
  return result;
}
