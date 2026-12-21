// Contrôles d'offre à poser sur les routes, APRÈS `auth`. En mode observation, ils laissent toujours passer.

import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './auth.middleware';
import { prisma } from '../config/database';
import { log } from '../config/logger';
import { checkPlan, roomFor, type PlanRefusal, type PlanUser } from '../services/entitlements.service';
import { hasValuationAccess } from '../services/valuationAuto.service';
import { getSimbaUsage } from '../services/simbaQuota.service';
import { portfolioIncluded, realPortfolioOrder, simulatedPortfolioOrder } from '../services/planAllowance.service';

type Check = (req: AuthenticatedRequest, user: PlanUser) => Promise<PlanRefusal | null>;

function guard(check: Check) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user?.id) return next();
    try {
      const refusal = await check(req, req.user);
      if (refusal) {
        res.status(403).json({ success: false, ...refusal, error: refusal.message });
        return;
      }
    } catch (err: any) {
      // Un contrôle d'offre en panne ne doit jamais casser la fonction elle-même
      log.error('[Offres] Contrôle impossible — action autorisée', { path: req.path, err: err?.message });
    }
    next();
  };
}

/** Ajout d'un titre suivi (un titre déjà suivi ne compte pas deux fois). */
export const planWatchlistStock = guard(async (req, user) => {
  const ticker = String(req.body?.stockTicker ?? req.body?.ticker ?? '').toUpperCase();
  const items = await prisma.watchlistItem.findMany({ where: { userId: user.id }, select: { stock_ticker: true } });
  if (items.some((i) => i.stock_ticker === ticker)) return null;
  return checkPlan(user, 'watchlist.stocks', (l) => roomFor(l.watchlistStocks, items.length));
});

export const planWatchlistList = guard(async (_req, user) => {
  const count = await prisma.watchlist.count({ where: { userId: user.id } });
  return checkPlan(user, 'watchlist.lists', (l) => roomFor(l.watchlistLists, count));
});

/** Création d'une alerte, ou réactivation d'une alerte en pause. */
export const planActiveAlert = guard(async (req, user) => {
  if (req.method === 'PATCH' && req.body?.isActive !== true) return null;
  const count = await prisma.priceAlert.count({
    where: { userId: user.id, is_active: true, ...(req.params?.id ? { NOT: { id: req.params.id } } : {}) },
  });
  return checkPlan(user, 'alerts.active', (l) => roomFor(l.activeAlerts, count));
});

/** Anciens paliers et essais compris tant que les offres ne sont pas appliquées (cf. hasValuationAccess). */
export const planValuationScenarios = guard(async (_req, user) =>
  (await hasValuationAccess(user.id)) ? null : checkPlan(user, 'valuation.scenarios', (l) => l.valuation !== 'verdict'));

export const planSimbaPortfolios = guard((_req, user) =>
  checkPlan(user, 'simba.portfolios', (l) => l.simbaPortfolios));

export const planStatementsExport = guard((_req, user) => checkPlan(user, 'fundamentals.export', (l) => l.excelExport));
export const planValuationEdit = guard((_req, user) => checkPlan(user, 'valuation.edit', (l) => l.valuation === 'editable'));
export const planPerformance = guard((_req, user) => checkPlan(user, 'portfolios.performance', (l) => l.dividendsAndPerformance));

export const planPerformancePdf = guard((_req, user) => checkPlan(user, 'portfolios.pdf', (l) => l.pdfReport));

/** Portefeuilles simulés : le principal compte, celui du Concours non. */
export const planSimulatedPortfolio = guard(async (_req, user) => {
  const count = await prisma.portfolio.count({ where: { userId: user.id, wallet_type: { not: 'CONCOURS' } } });
  return checkPlan(user, 'portfolios.simulated', (l) => roomFor(l.simulatedPortfolios, Math.max(1, count)));
});

const LOCKED_PORTFOLIO = 'Ce portefeuille dépasse votre formule : il reste consultable, mais pour le modifier passez à la formule supérieure.';

/** Ordre dans un portefeuille simulé au-delà de la formule (après la fin d'un abonnement) : refusé, le portefeuille reste lisible. */
export const planSimulatedOrder = guard(async (req, user) => {
  const id = typeof req.body?.portfolio_id === 'string' ? req.body.portfolio_id : null;
  if (!id) return null; // portefeuille principal
  const rank = (await simulatedPortfolioOrder(user.id)).indexOf(id);
  const refusal = await checkPlan(user, 'portfolios.simulated', (l) => portfolioIncluded(rank, l.simulatedPortfolios));
  return refusal && { ...refusal, message: LOCKED_PORTFOLIO };
});

/** Modification d'un portefeuille réel au-delà de la formule : refusée, il reste lisible (et peut être supprimé). */
export const planRealPortfolioWrite = guard(async (req, user) => {
  const id = typeof req.query?.portfolioId === 'string' && req.query.portfolioId ? req.query.portfolioId : null;
  if (!id || req.body?.newPortfolio === true) return null; // le plus ancien, ou création (planRealPortfolio)
  const rank = (await realPortfolioOrder(user.id)).indexOf(id);
  const refusal = await checkPlan(user, 'portfolios.real', (l) => portfolioIncluded(rank, l.realPortfolios));
  return refusal && { ...refusal, message: LOCKED_PORTFOLIO };
});

/** Seul un import qui crée un portefeuille de plus est concerné ; compléter un portefeuille existant reste libre. */
export const planRealPortfolio = guard(async (req, user) => {
  if (req.body?.newPortfolio !== true) return null;
  const count = await prisma.realPortfolio.count({ where: { userId: user.id } });
  return checkPlan(user, 'portfolios.real', (l) => roomFor(l.realPortfolios, count));
});

/** Une alerte peut porter sur le Score SIMBA ou sur la publication de résultats : formule Pro. */
export const planAlertKind = guard(async (req, user) => {
  const metrics: unknown[] = Array.isArray(req.body?.conditions) ? req.body.conditions.map((c: any) => c?.metric) : [];
  if (metrics.includes('results')) {
    const refusal = await checkPlan(user, 'alerts.results', (l) => l.resultsAlerts);
    if (refusal) return refusal;
  }
  if (metrics.includes('simba') || metrics.includes('simba_change')) return checkPlan(user, 'alerts.score', (l) => l.scoreAlerts);
  return null;
});

/** Nouveau scénario Time Machine : rejouer un scénario déjà commencé reste toujours possible. */
export const planTimeMachine = guard(async (req, user) => {
  const sessions = await prisma.timeMachineSession.findMany({ where: { userId: user.id }, select: { scenario: { select: { slug: true } } } });
  const started = new Set(sessions.map((s) => s.scenario?.slug).filter(Boolean));
  if (started.has(req.body?.scenarioSlug)) return null;
  return checkPlan(user, 'timemachine.scenarios', (l) => roomFor(l.timeMachineScenarios, started.size));
});

// Questions en cours de réponse : sans ce compteur, des questions envoyées en même temps
// passeraient toutes avant que la première ne soit enregistrée.
const inflight = new Map<string, number>();
const RELEASE_DELAY_MS = 5_000; // la consommation s'enregistre juste après la fin de la réponse

/** Quota de questions SIMBA (la consommation est enregistrée par trackAICall). */
export async function planSimbaQuestion(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const user = req.user;
  if (!user?.id) return next();
  const waiting = inflight.get(user.id) ?? 0;
  inflight.set(user.id, waiting + 1);
  const release = () => {
    const n = (inflight.get(user.id) ?? 1) - 1;
    if (n > 0) inflight.set(user.id, n); else inflight.delete(user.id);
  };

  let resetsAt: Date | undefined;
  await guard(async (_req, u) => {
    const usage = await getSimbaUsage(u);
    resetsAt = usage.resetsAt;
    const fits = roomFor(usage.questionLimit, usage.questions + waiting) && roomFor(usage.tokenLimit, usage.tokens);
    const refusal = await checkPlan(u, 'simba.questions', () => fits);
    return refusal && { ...refusal, message: `${refusal.message} Elles reviennent le ${usage.resetsAt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.` };
  })(req, res, next);

  if (res.writableEnded) { release(); return; }
  res.once('close', () => { setTimeout(release, RELEASE_DELAY_MS).unref(); });
}
