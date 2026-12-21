// Quota SIMBA : 2 questions par semaine en Gratuit, réserve mensuelle de tokens dans les offres payantes.
// Seules les réponses réellement obtenues comptent. Les analyses pré-calculées n'entrent pas dans le quota.

import { prisma } from '../config/database';
import { log } from '../config/logger';
import { PLANS } from '../config/plans';
import { getCurrentPlan, stableId, type CurrentPlan } from './subscription.service';

const DAY = 86_400_000;
const WINDOW_DAYS = 30;

export interface QuotaWindow { key: string; resetsAt: Date }

/** Gratuit : semaine du lundi 00 h GMT. Payant : tranches de 30 jours depuis le début de la période. */
export function quotaWindow(current: Pick<CurrentPlan, 'plan' | 'periodId' | 'periodStart'>, now = new Date()): QuotaWindow {
  if (current.plan !== 'free' && current.periodId && current.periodStart) {
    const n = Math.max(0, Math.floor((now.getTime() - current.periodStart.getTime()) / (WINDOW_DAYS * DAY)));
    return { key: `${current.periodId}:${n}`, resetsAt: new Date(current.periodStart.getTime() + (n + 1) * WINDOW_DAYS * DAY) };
  }
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const monday = midnight - ((now.getUTCDay() + 6) % 7) * DAY;
  return { key: `semaine:${new Date(monday).toISOString().slice(0, 10)}`, resetsAt: new Date(monday + 7 * DAY) };
}

const usageId = (userId: string, key: string) => stableId(`simba:${userId}:${key}`);

export interface SimbaUsage { questions: number; tokens: number; questionLimit: number | null; tokenLimit: number | null; resetsAt: Date }

export async function getSimbaUsage(user: { id: string; role?: string | null }): Promise<SimbaUsage> {
  const current = await getCurrentPlan(user);
  const w = quotaWindow(current);
  const row = await prisma.simbaQuotaUsage.findUnique({ where: { id: usageId(user.id, w.key) } });
  const limits = PLANS[current.plan].limits;
  const unlimited = user.role === 'admin';
  return {
    questions: row?.questions ?? 0,
    tokens: row?.tokens ?? 0,
    questionLimit: unlimited ? null : limits.simbaQuestionsPerWeek,
    tokenLimit: unlimited ? null : limits.simbaTokensPerMonth,
    resetsAt: w.resetsAt,
  };
}

/** Enregistre une réponse obtenue. Ne bloque et n'échoue jamais. */
export async function recordSimbaAnswer(userId: string, tokens: number): Promise<void> {
  try {
    const { key } = quotaWindow(await getCurrentPlan({ id: userId }));
    const id = usageId(userId, key);
    const used = Math.max(0, Math.round(tokens));
    await prisma.simbaQuotaUsage.upsert({
      where: { id },
      create: { id, userId, windowKey: key, questions: 1, tokens: used },
      update: { questions: { increment: 1 }, tokens: { increment: used } },
    });
  } catch (err: any) {
    log.warn('[SIMBA] Consommation non enregistrée', { err: err?.message });
  }
}
