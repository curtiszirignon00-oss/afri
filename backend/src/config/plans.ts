// Offres d'abonnement — SOURCE UNIQUE des prix et des limites (grille validée le 20/12/2026).
// Le site les lit par GET /api/subscriptions/plans ; ne pas recopier ces chiffres ailleurs.

export type PlanId = 'free' | 'investisseur' | 'pro';
export type PaidPlanId = Exclude<PlanId, 'free'>;
export type BillingPeriod = 'mensuel' | 'annuel';

/** null = illimité */
export type Limit = number | null;

export interface PlanLimits {
  fundamentalsYears: Limit;
  excelExport: boolean;
  /** note = note globale ; detail = 4 composantes ; ranking = + classement et filtres par score */
  score: 'note' | 'detail' | 'ranking';
  scoreFilters: boolean;
  /** verdict = sous/surévaluée ; scenarios = 3 scénarios en lecture ; editable = hypothèses modifiables */
  valuation: 'verdict' | 'scenarios' | 'editable';
  compareStocks: Limit;
  compareScoreAndValuation: boolean;
  watchlistStocks: Limit;
  watchlistLists: Limit;
  watchlistScoreColumn: boolean;
  watchlistValuationColumn: boolean;
  activeAlerts: Limit;
  /** Alerte sur le Score SIMBA d'un titre */
  scoreAlerts: boolean;
  /** Alerte à la publication des résultats d'un titre */
  resultsAlerts: boolean;
  simbaQuestionsPerWeek: Limit;
  simbaTokensPerMonth: Limit;
  simbaPortfolios: boolean;
  simbaWeeklyReport: boolean;
  simulatedPortfolios: Limit;
  simulatedCustomAmount: boolean;
  realPortfolios: Limit;
  dividendsAndPerformance: boolean;
  pdfReport: boolean;
  /** unit = achat à l'unité ; included = incluses ; early = incluses, 48 h avant publication */
  researchNotes: 'unit' | 'included' | 'early';
  timeMachineScenarios: Limit;
}

export interface Plan {
  id: PlanId;
  name: string;
  rank: number;
  prices: Record<BillingPeriod, number> | null;
  limits: PlanLimits;
}

export const PERIOD_DAYS: Record<BillingPeriod, number> = { mensuel: 30, annuel: 365 };

/** Accès conservé après l'échéance, le temps de renouveler. */
export const GRACE_DAYS = 3;

/** Prix d'une note de recherche à l'unité (offre gratuite). */
export const RESEARCH_NOTE_PRICE = 5000;

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free', name: 'Gratuit', rank: 0, prices: null,
    limits: {
      fundamentalsYears: 5, excelExport: false, score: 'note', scoreFilters: false, valuation: 'verdict',
      compareStocks: 2, compareScoreAndValuation: false,
      watchlistStocks: 3, watchlistLists: 1, watchlistScoreColumn: false, watchlistValuationColumn: false,
      activeAlerts: 3, scoreAlerts: false, resultsAlerts: false,
      simbaQuestionsPerWeek: 2, simbaTokensPerMonth: null, simbaPortfolios: false, simbaWeeklyReport: false,
      simulatedPortfolios: 1, simulatedCustomAmount: false, realPortfolios: 1,
      dividendsAndPerformance: false, pdfReport: false, researchNotes: 'unit', timeMachineScenarios: 1,
    },
  },
  investisseur: {
    id: 'investisseur', name: 'Investisseur', rank: 1, prices: { mensuel: 5800, annuel: 58000 },
    limits: {
      fundamentalsYears: null, excelExport: false, score: 'detail', scoreFilters: false, valuation: 'scenarios',
      compareStocks: null, compareScoreAndValuation: false,
      watchlistStocks: null, watchlistLists: null, watchlistScoreColumn: false, watchlistValuationColumn: false,
      activeAlerts: null, scoreAlerts: false, resultsAlerts: false,
      simbaQuestionsPerWeek: null, simbaTokensPerMonth: 300_000, simbaPortfolios: true, simbaWeeklyReport: false,
      simulatedPortfolios: 3, simulatedCustomAmount: true, realPortfolios: null,
      dividendsAndPerformance: true, pdfReport: false, researchNotes: 'included', timeMachineScenarios: null,
    },
  },
  pro: {
    id: 'pro', name: 'Pro', rank: 2, prices: { mensuel: 12900, annuel: 129000 },
    limits: {
      fundamentalsYears: null, excelExport: true, score: 'ranking', scoreFilters: true, valuation: 'editable',
      compareStocks: null, compareScoreAndValuation: true,
      watchlistStocks: null, watchlistLists: null, watchlistScoreColumn: true, watchlistValuationColumn: true,
      activeAlerts: null, scoreAlerts: true, resultsAlerts: true,
      simbaQuestionsPerWeek: null, simbaTokensPerMonth: 1_000_000, simbaPortfolios: true, simbaWeeklyReport: true,
      simulatedPortfolios: null, simulatedCustomAmount: true, realPortfolios: null,
      dividendsAndPerformance: true, pdfReport: true, researchNotes: 'early', timeMachineScenarios: null,
    },
  },
};

// ─── Offres vendues ───────────────────────────────────────────────────────────
// L'identifiant envoyé au paiement porte la formule ET la période : « pro-annuel ».

export interface SubscriptionOffer { offerId: string; plan: PaidPlanId; period: BillingPeriod; price: number; days: number }

export function getSubscriptionOffer(offerId: unknown): SubscriptionOffer | null {
  if (typeof offerId !== 'string') return null;
  const m = /^(investisseur|pro)-(mensuel|annuel)$/.exec(offerId);
  if (!m) return null;
  const plan = m[1] as PaidPlanId;
  const period = m[2] as BillingPeriod;
  return { offerId, plan, period, price: PLANS[plan].prices![period], days: PERIOD_DAYS[period] };
}

// ─── Interrupteurs (variables d'environnement, sans redéploiement de code) ────

/**
 * Les limites bloquent-elles vraiment ? Oui par défaut. PLANS_ENFORCED=false repasse en mode observation
 * (ce qui était ouvert à tous le reste, et on compte qui l'utilise).
 */
export const plansEnforced = (): boolean => process.env.PLANS_ENFORCED !== 'false';

/**
 * Droits réellement appliqués. En mode observation, ce que le site offrait déjà à tous reste ouvert ;
 * les fonctions construites pour les abonnements (export, filtres, valorisation en scénarios, plusieurs
 * portefeuilles, PDF, rapport…) suivent toujours la formule : personne ne perd rien.
 */
export function effectiveLimits(plan: PlanId, enforced = plansEnforced()): PlanLimits {
  const l = PLANS[plan].limits;
  if (enforced) return l;
  return {
    ...l,
    fundamentalsYears: null, score: 'ranking', watchlistStocks: null, watchlistLists: null, watchlistScoreColumn: true,
    activeAlerts: null, scoreAlerts: true,
    simbaQuestionsPerWeek: null, simbaTokensPerMonth: null, simbaPortfolios: true, timeMachineScenarios: null,
  };
}

/** Les abonnements sont-ils en vente ? Oui par défaut ; SUBSCRIPTIONS_ON_SALE=false suspend les paiements (urgence). */
export const subscriptionsOnSale = (): boolean => process.env.SUBSCRIPTIONS_ON_SALE !== 'false';

/** Ancien libellé de palier, encore lu par plusieurs écrans et contrôles. */
export const legacyTierOf = (plan: PlanId): 'free' | 'premium' | 'max' =>
  plan === 'pro' ? 'max' : plan === 'investisseur' ? 'premium' : 'free';
