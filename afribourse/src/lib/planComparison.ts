// Tableau comparatif et résumé des formules, déduits des limites envoyées par le serveur.
import type { Plan, PlanLimits } from '../services/plansApi';

const nf = (n: number) => n.toLocaleString('fr-FR');
export const fcfa = (n: number) => `${nf(n)} FCFA`;
const quota = (n: number | null, unit: string) => (n === null ? 'Illimité' : `${nf(n)} ${unit}${n > 1 ? 's' : ''}`);

/** true = inclus, false = non inclus, texte = précision */
export type Cell = boolean | string;
export interface CompareRow { label: string; cell: (l: PlanLimits) => Cell }

const SCORE = { note: 'Note globale', detail: 'Note et 4 composantes', ranking: 'Note, composantes et classement' } as const;
const VALUATION = { verdict: 'Verdict sous ou surévaluée', scenarios: '3 scénarios', editable: '3 scénarios modifiables' } as const;
const simba = (l: PlanLimits) =>
  l.simbaQuestionsPerWeek !== null ? `${l.simbaQuestionsPerWeek} questions par semaine`
    : l.simbaTokensPerMonth !== null ? `${nf(l.simbaTokensPerMonth)} jetons par mois` : 'Illimité';

export const comparison = (notePrice: number): { title: string; rows: CompareRow[] }[] => [
  { title: 'Analyser une action', rows: [
    { label: 'Graphiques, fiches et analyse SIMBA du titre', cell: () => true },
    { label: 'Comptes des sociétés', cell: (l) => (l.fundamentalsYears === null ? 'Historique complet' : `${l.fundamentalsYears} dernières années`) },
    { label: 'Export Excel des comptes', cell: (l) => l.excelExport },
    { label: 'Score SIMBA', cell: (l) => SCORE[l.score] },
    { label: 'Filtrer les titres par score', cell: (l) => l.scoreFilters },
    { label: 'Valorisation', cell: (l) => VALUATION[l.valuation] },
    { label: 'Comparer des actions', cell: (l) => (l.compareStocks === null ? 'Sans limite' : `${l.compareStocks} à la fois`) },
    { label: 'Score et valorisation côte à côte', cell: (l) => l.compareScoreAndValuation },
  ] },
  { title: 'Suivre le marché', rows: [
    { label: 'Titres en watchlist', cell: (l) => quota(l.watchlistStocks, 'titre') },
    { label: 'Listes', cell: (l) => quota(l.watchlistLists, 'liste') },
    { label: 'Colonnes Score et Valorisation', cell: (l) => l.watchlistScoreColumn && l.watchlistValuationColumn },
    { label: 'Alertes actives', cell: (l) => quota(l.activeAlerts, 'alerte') },
    { label: 'Alertes sur le Score SIMBA', cell: (l) => l.scoreAlerts },
    { label: 'Alertes à la publication des résultats', cell: (l) => l.resultsAlerts },
  ] },
  { title: 'SIMBA, l’assistant IA', rows: [
    { label: 'Questions', cell: simba },
    { label: 'Analyse de vos portefeuilles', cell: (l) => l.simbaPortfolios },
    { label: 'Rapport de la semaine par e-mail', cell: (l) => l.simbaWeeklyReport },
  ] },
  { title: 'Gérer ses portefeuilles', rows: [
    { label: 'Portefeuilles simulés', cell: (l) => quota(l.simulatedPortfolios, 'portefeuille') },
    { label: 'Montant de départ libre', cell: (l) => l.simulatedCustomAmount },
    { label: 'Portefeuilles réels', cell: (l) => quota(l.realPortfolios, 'portefeuille') },
    { label: 'Dividendes et performance face au BRVM Composite', cell: (l) => l.dividendsAndPerformance },
    { label: 'Rapport PDF', cell: (l) => l.pdfReport },
  ] },
  { title: 'Apprendre et se documenter', rows: [
    { label: 'Académie, quiz et glossaire', cell: () => true },
    { label: 'Notes de recherche', cell: (l) => ({ unit: `${fcfa(notePrice)} l’unité`, included: 'Incluses', early: 'Incluses, 48 h avant' })[l.researchNotes] },
    { label: 'Scénarios Time Machine', cell: (l) => (l.timeMachineScenarios === null ? 'Tous' : quota(l.timeMachineScenarios, 'scénario')) },
  ] },
];

/** Ce que chaque formule apporte de plus que la précédente, pour les trois cartes. */
export function highlights(plan: Plan): string[] {
  const l = plan.limits;
  if (plan.id === 'free') return [
    'Graphiques, fiches et analyse SIMBA de chaque titre', `${l.fundamentalsYears} ans de comptes`, `${quota(l.watchlistStocks, 'titre')} suivis et ${quota(l.activeAlerts, 'alerte')}`,
    `${l.simbaQuestionsPerWeek} questions à SIMBA par semaine`, 'Un portefeuille simulé et un réel', 'Toute l’Académie',
  ];
  if (plan.id === 'investisseur') return [
    'Historique complet des comptes', 'Le détail du Score SIMBA et 3 scénarios de valorisation', 'Watchlists et alertes de prix sans limite',
    'SIMBA sur les titres et sur vos portefeuilles', `${l.simulatedPortfolios} portefeuilles simulés, réels sans limite`, 'Dividendes et performance face au BRVM Composite', 'Toutes les notes de recherche et la Time Machine',
  ];
  return [
    'Classement et filtres par Score SIMBA', 'Vos propres hypothèses de valorisation', 'Alertes sur le score et sur les publications de résultats',
    'Le rapport SIMBA de la semaine', 'Export Excel et rapport PDF', 'Portefeuilles simulés sans limite', 'Les notes de recherche 48 h avant les autres',
  ];
}

/** Remise de l'abonnement annuel, en mois offerts. */
export const freeMonths = (prices: { mensuel: number; annuel: number }) => Math.round(12 - prices.annuel / prices.mensuel);

/** « pro-annuel » → formule et période ; null si l'adresse est fausse. */
export function parseOffer(value: string | null): { plan: 'investisseur' | 'pro'; period: 'mensuel' | 'annuel' } | null {
  const m = /^(investisseur|pro)-(mensuel|annuel)$/.exec(value ?? '');
  return m ? { plan: m[1] as 'investisseur' | 'pro', period: m[2] as 'mensuel' | 'annuel' } : null;
}

/** Chemin interne du site (« /… », jamais « //autre-site »). */
export const internalPath = (v: unknown): v is string => typeof v === 'string' && /^\/(?![/\\])/.test(v);
