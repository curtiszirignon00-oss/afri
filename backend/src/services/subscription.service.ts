// Abonnements prépayés. Chaque achat (ou geste admin) crée UNE période datée ; l'accès d'un
// utilisateur se déduit de ses périodes. Rien n'est prélevé automatiquement (PawaPay exige le PIN).

import crypto from 'crypto';
import { prisma } from '../config/database';
import { log } from '../config/logger';
import { GRACE_DAYS, PLANS, getSubscriptionOffer, type PaidPlanId, type PlanId } from '../config/plans';

const DAY = 86_400_000;

export interface SubscriptionPeriod {
  id: string;
  plan: string;
  status: string; // active | converted | refunded
  startsAt: Date;
  endsAt: Date;
  paidAmount: number;
}

export interface CurrentPlan {
  plan: PlanId;
  /** Fin de l'accès payé (périodes enchaînées comprises) ; null en Gratuit */
  endsAt: Date | null;
  inGrace: boolean;
  /** Période en cours : sert d'ancre au quota mensuel de SIMBA */
  periodId: string | null;
  periodStart: Date | null;
}

const rankOf = (plan: string): number => PLANS[plan as PlanId]?.rank ?? 0;

/** Identifiant de document dérivé d'une clé : MongoDB garantit l'unicité de _id, sans index à créer. */
export function stableId(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 24);
}

// ─── Règles pures (testées sans base) ─────────────────────────────────────────

export function resolveCurrentPlan(periods: SubscriptionPeriod[], now = new Date()): CurrentPlan {
  const t = now.getTime();
  const active = periods.filter((p) => p.status === 'active' && rankOf(p.plan) > 0);
  const running = active.filter((p) => p.startsAt.getTime() <= t && t < p.endsAt.getTime());
  const grace = running.length ? [] : active.filter((p) => p.endsAt.getTime() <= t && t < p.endsAt.getTime() + GRACE_DAYS * DAY);
  const best = [...(running.length ? running : grace)]
    .sort((a, b) => rankOf(b.plan) - rankOf(a.plan) || b.endsAt.getTime() - a.endsAt.getTime())[0];
  if (!best) return { plan: 'free', endsAt: null, inGrace: false, periodId: null, periodStart: null };

  // Renouvellements déjà payés : on affiche la fin de la dernière période enchaînée de la même formule
  let end = best.endsAt.getTime();
  for (const p of active.filter((x) => x.plan === best.plan).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    if (p.startsAt.getTime() <= end && p.endsAt.getTime() > end) end = p.endsAt.getTime();
  }
  return {
    plan: best.plan as PlanId, endsAt: new Date(end), inGrace: running.length === 0,
    periodId: best.id, periodStart: best.startsAt,
  };
}

export interface PurchasePlan { startsAt: Date; endsAt: Date; bonusDays: number; convertIds: string[] }

/**
 * Dates d'un nouvel achat :
 *  - même formule : s'ajoute à la suite ;
 *  - Investisseur alors que Pro est en cours : commence à la fin de Pro ;
 *  - Pro alors qu'Investisseur est en cours : commence tout de suite, et la valeur des jours
 *    Investisseur payés et non utilisés est convertie en jours Pro.
 */
export function planPurchase(
  periods: SubscriptionPeriod[],
  purchase: { plan: PaidPlanId; days: number; price: number },
  now = new Date(),
): PurchasePlan {
  const t = now.getTime();
  const live = periods.filter((p) => p.status === 'active' && p.endsAt.getTime() > t);
  const rank = rankOf(purchase.plan);

  const blocking = live.filter((p) => rankOf(p.plan) >= rank);
  const start = Math.max(t, ...blocking.map((p) => p.endsAt.getTime()));

  const lower = live.filter((p) => rankOf(p.plan) < rank && p.paidAmount > 0);
  const value = lower.reduce((sum, p) => {
    const total = p.endsAt.getTime() - p.startsAt.getTime();
    const left = p.endsAt.getTime() - Math.max(t, p.startsAt.getTime());
    return sum + (total > 0 ? p.paidAmount * (left / total) : 0);
  }, 0);
  const bonusDays = purchase.price > 0 ? Math.max(0, Math.ceil(value / (purchase.price / purchase.days) - 1e-9)) : 0;

  return {
    startsAt: new Date(start),
    endsAt: new Date(start + (purchase.days + bonusDays) * DAY),
    bonusDays,
    convertIds: lower.map((p) => p.id),
  };
}

/** Après remboursement d'une période, les suivantes avancent d'autant : aucun trou dans l'accès payé. */
export function shiftAfterRefund(periods: SubscriptionPeriod[], refunded: SubscriptionPeriod, now = new Date()) {
  const gap = refunded.endsAt.getTime() - Math.max(now.getTime(), refunded.startsAt.getTime());
  if (gap <= 0) return [];
  return periods
    .filter((p) => p.id !== refunded.id && p.status === 'active' && p.startsAt.getTime() >= refunded.endsAt.getTime())
    .map((p) => ({ id: p.id, startsAt: new Date(p.startsAt.getTime() - gap), endsAt: new Date(p.endsAt.getTime() - gap) }));
}

// ─── Lecture (avec cache court : appelée à chaque requête authentifiée) ───────

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: CurrentPlan }>();

export function invalidatePlan(userId: string): void {
  cache.delete(userId);
}

export async function getCurrentPlan(user: { id: string; role?: string | null }): Promise<CurrentPlan> {
  if (user.role === 'admin') return { plan: 'pro', endsAt: null, inGrace: false, periodId: null, periodStart: null };
  const hit = cache.get(user.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const periods = await prisma.subscription.findMany({
    where: { userId: user.id, status: 'active', endsAt: { gt: new Date(Date.now() - GRACE_DAYS * DAY) } },
  });
  const value = resolveCurrentPlan(periods);
  if (cache.size > 5000) cache.clear();
  cache.set(user.id, { at: Date.now(), value });
  return value;
}

// ─── Écriture ─────────────────────────────────────────────────────────────────

/**
 * Ouvre l'accès acheté par un paiement confirmé. Rejouable sans risque : l'identifiant de la
 * période est dérivé du dépôt, un même paiement ne peut donc créer qu'une seule période.
 */
export async function activateFromPayment(payment: { depositId: string; userId: string | null; planId: string; amount: string }): Promise<void> {
  const offer = getSubscriptionOffer(payment.planId);
  if (!offer) throw new Error(`Offre d'abonnement inconnue : ${payment.planId}`);
  if (!payment.userId) throw new Error(`Abonnement payé sans compte associé (dépôt ${payment.depositId})`);

  const userId = payment.userId;
  const id = stableId(`subscription:${payment.depositId}`);
  if (await prisma.subscription.findUnique({ where: { id }, select: { id: true } })) return;

  const periods = await prisma.subscription.findMany({ where: { userId, status: 'active', endsAt: { gt: new Date() } } });
  const p = planPurchase(periods, { plan: offer.plan, days: offer.days, price: offer.price });

  await prisma.$transaction([
    ...(p.convertIds.length
      ? [prisma.subscription.updateMany({ where: { id: { in: p.convertIds } }, data: { status: 'converted' } })]
      : []),
    prisma.subscription.create({
      data: {
        id, userId, plan: offer.plan, period: offer.period, source: 'payment', status: 'active',
        depositId: payment.depositId, paidAmount: Math.round(Number(payment.amount)) || 0,
        startsAt: p.startsAt, endsAt: p.endsAt, bonusDays: p.bonusDays,
      },
    }),
  ]);
  invalidatePlan(userId);
  log.info('[Abonnement] Période ouverte', { userId, offer: offer.offerId, startsAt: p.startsAt, endsAt: p.endsAt, bonusDays: p.bonusDays });
}

/** Ferme la période liée à un paiement intégralement remboursé. Sans effet pour les autres achats. */
export async function closeRefundedPayment(depositId: string): Promise<void> {
  const period = await prisma.subscription.findUnique({ where: { id: stableId(`subscription:${depositId}`) } });
  if (!period || period.status === 'refunded') return;

  const others = await prisma.subscription.findMany({ where: { userId: period.userId, status: 'active' } });
  // Une période déjà convertie en jours Pro ne décale rien : sa valeur a changé de formule
  const moves = period.status === 'active' ? shiftAfterRefund(others, period) : [];
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: period.id }, data: { status: 'refunded' } }),
    ...moves.map((m) => prisma.subscription.update({ where: { id: m.id }, data: { startsAt: m.startsAt, endsAt: m.endsAt } })),
  ]);
  invalidatePlan(period.userId);
  if (period.status === 'converted' || period.bonusDays > 0) {
    log.warn('[Abonnement] Remboursement d’une période liée à un changement de formule — à vérifier à la main', { depositId, userId: period.userId });
  }
  log.info('[Abonnement] Période fermée après remboursement', { depositId, userId: period.userId });
}

// ─── Gestes de l'équipe ───────────────────────────────────────────────────────

/** Formule d'un abonné à partir de toutes ses périodes (achats, gestes, remboursements). */
export const planStatus = (periods: SubscriptionPeriod[], now = new Date()) => resolveCurrentPlan(periods, now);

/** Ouvre un accès offert. Il s'ajoute à la suite d'un accès en cours et n'entame jamais ce qui a été payé. */
export async function grantPeriod(userId: string, plan: PaidPlanId, days: number, note: string | null) {
  const live = await prisma.subscription.findMany({ where: { userId, status: 'active', endsAt: { gt: new Date() } } });
  const start = Math.max(Date.now(), ...live.filter((p) => rankOf(p.plan) >= rankOf(plan)).map((p) => p.endsAt.getTime()));
  const period = await prisma.subscription.create({
    data: {
      id: crypto.randomBytes(12).toString('hex'), userId, plan, period: 'mensuel', source: 'admin', status: 'active', note,
      startsAt: new Date(start), endsAt: new Date(start + days * DAY),
    },
  });
  invalidatePlan(userId);
  return period;
}

/** Retire un accès offert (jamais un accès payé) et avance les périodes suivantes. */
export async function endAdminGrant(id: string): Promise<boolean> {
  const period = await prisma.subscription.findUnique({ where: { id } });
  if (!period || period.source !== 'admin' || period.status !== 'active') return false;
  const others = await prisma.subscription.findMany({ where: { userId: period.userId, status: 'active' } });
  await prisma.$transaction([
    prisma.subscription.update({ where: { id }, data: { status: 'refunded' } }),
    ...shiftAfterRefund(others, period).map((m) => prisma.subscription.update({ where: { id: m.id }, data: { startsAt: m.startsAt, endsAt: m.endsAt } })),
  ]);
  invalidatePlan(period.userId);
  return true;
}
