// « Cet utilisateur a-t-il droit à ceci ? » — point de passage unique des limites d'offre.
//
// Tant que PLANS_ENFORCED n'est pas « true » : mode OBSERVATION. La réponse est toujours oui, et
// chaque refus qui aurait eu lieu est compté (PlanObservation) pour mesurer l'effet avant d'activer.
// Exception : les fonctions créées pour les abonnements (STRICT) sont réservées dans tous les cas.

import { prisma } from '../config/database';
import { log } from '../config/logger';
import { PLANS, effectiveLimits, plansEnforced, type PlanId, type PlanLimits } from '../config/plans';
import { getCurrentPlan, stableId, type CurrentPlan } from './subscription.service';

export type PlanFeature =
  | 'watchlist.stocks' | 'watchlist.lists' | 'alerts.active'
  | 'simba.questions' | 'simba.portfolios' | 'timemachine.scenarios' | 'alerts.score'
  | StrictFeature;

/** Fonctions nouvelles, jamais offertes gratuitement : réservées même en mode observation. */
export type StrictFeature =
  | 'fundamentals.export' | 'score.filters' | 'valuation.scenarios' | 'valuation.edit' | 'compare.scores' | 'watchlist.valuation'
  | 'alerts.results' | 'portfolios.simulated' | 'portfolios.real' | 'portfolios.performance' | 'portfolios.pdf';

export interface PlanUser { id: string; role?: string | null }

export interface PlanRefusal {
  code: 'PLAN_REQUIRED';
  feature: PlanFeature;
  currentPlan: PlanId;
  /** Première formule qui lève la limite ; null si l'utilisateur est déjà au maximum (quota épuisé) */
  requiredPlan: PlanId | null;
  message: string;
}

const MESSAGES: Record<PlanFeature, string> = {
  'watchlist.stocks': 'La formule Gratuite suit 3 titres. Passez à Investisseur pour en suivre autant que vous voulez.',
  'watchlist.lists': 'La formule Gratuite comprend 1 liste. Passez à Investisseur pour en créer d’autres.',
  'alerts.active': 'La formule Gratuite comprend 3 alertes actives. Passez à Investisseur pour en créer d’autres.',
  'simba.questions': 'Vous avez utilisé toutes vos questions SIMBA pour cette période.',
  'simba.portfolios': 'L’analyse de vos portefeuilles par SIMBA est incluse à partir de la formule Investisseur.',
  'valuation.scenarios': 'Les trois scénarios de valorisation sont inclus à partir de la formule Investisseur.',
  'timemachine.scenarios': 'La formule Gratuite comprend 1 scénario Time Machine. Passez à Investisseur pour les ouvrir tous.',
  'alerts.score': 'Les alertes sur le Score SIMBA sont incluses dans la formule Pro.',
  'fundamentals.export': 'L’export Excel des comptes est inclus dans la formule Pro.',
  'score.filters': 'Les filtres par score sont inclus dans la formule Pro.',
  'valuation.edit': 'Modifier les hypothèses et enregistrer votre valorisation est inclus dans la formule Pro.',
  'compare.scores': 'La comparaison des scores et des valorisations est incluse dans la formule Pro.',
  'watchlist.valuation': 'La colonne Valorisation est incluse dans la formule Pro.',
  'alerts.results': 'Les alertes de publication de résultats sont incluses dans la formule Pro.',
  'portfolios.simulated': 'Vous avez atteint le nombre de portefeuilles simulés de votre formule.',
  'portfolios.real': 'La formule Gratuite comprend 1 portefeuille réel. Passez à Investisseur pour en suivre plusieurs.',
  'portfolios.performance': 'Les dividendes et la performance face au BRVM Composite sont inclus à partir de la formule Investisseur.',
  'portfolios.pdf': 'Le rapport PDF est inclus dans la formule Pro.',
};

const STRICT = new Set<string>([
  'fundamentals.export', 'score.filters', 'valuation.scenarios', 'valuation.edit', 'compare.scores', 'watchlist.valuation',
  'alerts.results', 'portfolios.simulated', 'portfolios.real', 'portfolios.performance', 'portfolios.pdf',
]);

/** Compte un refus évité. Jamais bloquant ; une ligne par jour, par fonction et par utilisateur. */
function observe(userId: string, feature: PlanFeature, plan: PlanId): void {
  const day = new Date().toISOString().slice(0, 10);
  const id = stableId(`observation:${day}:${feature}:${userId}`);
  prisma.planObservation
    .upsert({ where: { id }, create: { id, day, feature, userId, plan, hits: 1 }, update: { hits: { increment: 1 }, plan } })
    .catch((err: any) => log.debug('[Offres] observation non enregistrée', { err: err?.message }));
}

/**
 * Vérifie une limite. Renvoie null si l'action est permise, sinon le refus à renvoyer en 403.
 * `fits` répond, pour une formule donnée, si l'action y est comprise.
 */
export async function checkPlan(
  user: PlanUser,
  feature: PlanFeature,
  fits: (limits: PlanLimits, current: CurrentPlan) => boolean,
): Promise<PlanRefusal | null> {
  let current: CurrentPlan;
  try {
    current = await getCurrentPlan(user);
  } catch (err: any) {
    // Base indisponible : on ne prive pas un abonné de son accès pour une panne
    log.error('[Offres] Formule illisible — action autorisée', { feature, err: err?.message });
    return null;
  }
  if (user.role === 'admin' || fits(PLANS[current.plan].limits, current)) return null;

  observe(user.id, feature, current.plan);
  if (!plansEnforced() && !STRICT.has(feature)) return null;

  const required = Object.values(PLANS)
    .filter((p) => p.rank > PLANS[current.plan].rank)
    .sort((a, b) => a.rank - b.rank)
    .find((p) => feature === 'simba.questions' || fits(p.limits, current));
  return { code: 'PLAN_REQUIRED', feature, currentPlan: current.plan, requiredPlan: required?.id ?? null, message: MESSAGES[feature] };
}

/** Droits appliqués à un visiteur (non connecté = Gratuit). Sert à alléger une réponse, sans la refuser. */
export async function limitsFor(user: PlanUser | null | undefined): Promise<PlanLimits> {
  if (!user?.id) return effectiveLimits('free');
  if (user.role === 'admin') return PLANS.pro.limits;
  try {
    return effectiveLimits((await getCurrentPlan(user)).plan);
  } catch (err: any) {
    // Base indisponible : ne pas priver un abonné de ce qu'il a payé
    log.error('[Offres] Formule illisible — droits élargis', { err: err?.message });
    return PLANS.pro.limits;
  }
}

/** `count` éléments existent déjà : peut-on en ajouter un ? */
export const roomFor = (limit: number | null, count: number): boolean => limit === null || count < limit;
