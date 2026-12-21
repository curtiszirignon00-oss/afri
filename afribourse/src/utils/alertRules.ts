// Alertes multicritères de la watchlist — miroir de backend/src/utils/alertRules.ts
// (mêmes métriques, mêmes libellés). Le serveur reste seul juge du déclenchement ;
// ici on décrit les règles et on prévisualise si elles seraient vraies maintenant.
import type { PriceAlert } from '../types';

export type AlertMetric =
  | 'price' | 'change_pct' | 'volume' | 'volume_ratio' | 'simba' | 'rsi14'
  | 'ma50' | 'ma200' | 'per' | 'dividend_yield' | 'high52' | 'low52' | 'simba_change' | 'results';

/** Critères de la formule Pro */
export const PRO_METRICS: readonly AlertMetric[] = ['simba', 'simba_change', 'results'];
export type AlertOp = 'gte' | 'lte';
export interface AlertCondition { metric: AlertMetric; op: AlertOp; value?: number | null }
export type AlertCombine = 'all' | 'any';
export type AlertRepeat = 'once' | 'session';

export interface MetricMeta {
  label: string;
  /** Libellé court pour les menus */
  short: string;
  unit: string;
  needsValue: boolean;
  ops: AlertOp[];
  group: 'Cours et séance' | 'Score et fondamentaux' | 'Technique';
  /** Explication affichée sous la condition */
  help: string;
  step?: number;
  min?: number;
  max?: number;
}

export const METRIC_META: Record<AlertMetric, MetricMeta> = {
  price: { label: 'Cours', short: 'Cours', unit: 'FCFA', needsValue: true, ops: ['gte', 'lte'], group: 'Cours et séance', help: 'Dernier cours relevé pendant la séance (toutes les 15 minutes).', step: 5, min: 0 },
  change_pct: { label: 'Variation du jour', short: 'Variation du jour', unit: '%', needsValue: true, ops: ['gte', 'lte'], group: 'Cours et séance', help: 'Par rapport à la clôture de la veille. La BRVM limite la variation à ±7,5 % par séance.', step: 0.5, min: -100, max: 100 },
  volume: { label: 'Volume du jour', short: 'Volume', unit: 'titres', needsValue: true, ops: ['gte'], group: 'Cours et séance', help: 'Nombre de titres échangés depuis l’ouverture.', step: 100, min: 0 },
  volume_ratio: { label: 'Volume / moyenne 20 séances', short: 'Volume inhabituel', unit: '×', needsValue: true, ops: ['gte'], group: 'Cours et séance', help: '« 3 » = trois fois plus de titres échangés qu’une séance moyenne : signe d’un vrai mouvement.', step: 0.5, min: 0 },
  high52: { label: 'Nouveau plus haut sur 52 semaines', short: 'Nouveau plus haut 52 sem.', unit: '', needsValue: false, ops: ['gte'], group: 'Cours et séance', help: 'Le cours dépasse le plus haut de l’année écoulée.' },
  low52: { label: 'Nouveau plus bas sur 52 semaines', short: 'Nouveau plus bas 52 sem.', unit: '', needsValue: false, ops: ['lte'], group: 'Cours et séance', help: 'Le cours passe sous le plus bas de l’année écoulée.' },
  simba: { label: 'Score SIMBA', short: 'Score SIMBA', unit: '/100', needsValue: true, ops: ['gte', 'lte'], group: 'Score et fondamentaux', help: 'Note de confiance de 0 à 100 (fondamentaux, valorisation, derniers résultats, tendance), mise à jour chaque jour.', step: 5, min: 0, max: 100 },
  simba_change: { label: 'Variation du Score SIMBA', short: 'Changement du Score SIMBA', unit: 'points', needsValue: true, ops: ['gte', 'lte'], group: 'Score et fondamentaux', help: 'Comparé au relevé hebdomadaire précédent. Une variation d’au moins 5 points est notable.', step: 1, min: 1, max: 50 },
  results: { label: 'Publication de résultats', short: 'Publication de résultats', unit: '', needsValue: false, ops: ['gte'], group: 'Score et fondamentaux', help: 'Dès qu’un rapport trimestriel, semestriel ou annuel est déposé sur brvm.org. Relevé deux fois par jour ouvré.' },
  per: { label: 'PER', short: 'PER', unit: '', needsValue: true, ops: ['gte', 'lte'], group: 'Score et fondamentaux', help: 'Cours ÷ bénéfice par action du dernier exercice. Plus il est bas, moins l’action est chère par rapport à ses bénéfices.', step: 0.5, min: 0 },
  dividend_yield: { label: 'Rendement du dividende', short: 'Rendement', unit: '%', needsValue: true, ops: ['gte', 'lte'], group: 'Score et fondamentaux', help: 'Dernier dividende ÷ cours du jour.', step: 0.5, min: 0, max: 100 },
  rsi14: { label: 'RSI 14', short: 'RSI 14', unit: '', needsValue: true, ops: ['gte', 'lte'], group: 'Technique', help: 'Force des hausses récentes de 0 à 100 : au-dessus de 70 le titre a beaucoup monté, sous 30 il a beaucoup baissé.', step: 1, min: 0, max: 100 },
  ma50: { label: 'Moyenne mobile 50 séances', short: 'Moyenne mobile 50', unit: '', needsValue: false, ops: ['gte', 'lte'], group: 'Technique', help: 'Moyenne des 50 dernières clôtures : la tendance de fond sur environ 2 mois et demi.' },
  ma200: { label: 'Moyenne mobile 200 séances', short: 'Moyenne mobile 200', unit: '', needsValue: false, ops: ['gte', 'lte'], group: 'Technique', help: 'Moyenne des 200 dernières clôtures : la tendance longue (environ 10 mois).' },
};

export const METRIC_ORDER: AlertMetric[] = [
  'price', 'change_pct', 'volume', 'volume_ratio', 'high52', 'low52', 'simba', 'simba_change', 'results', 'per', 'dividend_yield', 'rsi14', 'ma50', 'ma200',
];
export const MAX_CONDITIONS = 5;

export interface AlertSnapshot {
  price: number | null;
  change_pct: number | null;
  volume: number | null;
  avgVolume20: number | null;
  simba: number | null;
  rsi14: number | null;
  ma50: number | null;
  ma200: number | null;
  per: number | null;
  dividend_yield: number | null;
  prevHigh52: number | null;
  prevLow52: number | null;
}

export function currentValue(metric: AlertMetric, s: AlertSnapshot): number | null {
  switch (metric) {
    case 'price': case 'ma50': case 'ma200': case 'high52': case 'low52': return s.price;
    case 'volume_ratio': return s.volume != null && s.avgVolume20 ? s.volume / s.avgVolume20 : null;
    case 'simba_change': case 'results': return null; // connus du serveur seulement
    default: return s[metric];
  }
}

function referenceOf(c: AlertCondition, s: AlertSnapshot): number | null {
  if (c.metric === 'ma50') return s.ma50;
  if (c.metric === 'ma200') return s.ma200;
  if (c.metric === 'high52') return s.prevHigh52;
  if (c.metric === 'low52') return s.prevLow52;
  return c.value ?? null;
}

/** true / false, ou null si la donnée manque */
export function conditionMet(c: AlertCondition, s: AlertSnapshot): boolean | null {
  const a = currentValue(c.metric, s), r = referenceOf(c, s);
  if (a == null || r == null || !isFinite(a) || !isFinite(r)) return null;
  if (c.metric === 'high52') return a > r;
  if (c.metric === 'low52') return a < r;
  return c.op === 'gte' ? a >= r : a <= r;
}

export function ruleMet(conds: AlertCondition[], combine: AlertCombine, s: AlertSnapshot): boolean {
  const r = conds.map(c => conditionMet(c, s) === true);
  return r.length > 0 && (combine === 'any' ? r.some(Boolean) : r.every(Boolean));
}

// ── Libellés ──────────────────────────────────────────────────────────────────
const nf = (v: number, d = 0) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(v);

export function fmtMetric(metric: AlertMetric, v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '—';
  switch (metric) {
    case 'price': case 'ma50': case 'ma200': case 'high52': case 'low52': return `${nf(v)} FCFA`;
    case 'change_pct': return `${v > 0 ? '+' : ''}${nf(v, 2)} %`;
    case 'volume': return `${nf(v)} titres`;
    case 'volume_ratio': return `${nf(v, 1)} ×`;
    case 'simba': return `${nf(v)}/100`;
    case 'simba_change': return `${nf(v)} points`;
    case 'results': return '—';
    case 'dividend_yield': return `${nf(v, 2)} %`;
    case 'per': return nf(v, 1);
    case 'rsi14': return nf(v, 0);
  }
}

export function describeCondition(c: AlertCondition): string {
  const m = METRIC_META[c.metric];
  if (c.metric === 'ma50' || c.metric === 'ma200') return `Cours ${c.op === 'gte' ? 'au-dessus' : 'en dessous'} de la ${m.label.toLowerCase()}`;
  if (!m.needsValue) return m.label;
  if (c.metric === 'simba_change') return `Score SIMBA en ${c.op === 'gte' ? 'hausse' : 'baisse'} d’au moins ${nf(c.value ?? 0, 1)} points`;
  const v = c.metric === 'volume_ratio' ? `${nf(c.value ?? 0, 1)} fois la moyenne` : fmtMetric(c.metric, c.value ?? 0);
  return `${m.label} ${c.op === 'gte' ? '≥' : '≤'} ${v}`;
}

/** Conditions d'une alerte, qu'elle soit simple (ancien format) ou multicritère. */
export function conditionsOf(a: PriceAlert): AlertCondition[] {
  if (a.alert_type === 'MULTI' && Array.isArray(a.conditions)) return a.conditions;
  return [{ metric: 'price', op: a.alert_type === 'ABOVE' ? 'gte' : 'lte', value: a.target_price }];
}

export function describeAlert(a: PriceAlert): string {
  const conds = conditionsOf(a);
  return conds.map(describeCondition).join(a.combine === 'any' ? ' ou ' : ' et ');
}

/** Valeur proposée par défaut pour un nouveau seuil, à partir de la valeur actuelle. */
export function suggestValue(metric: AlertMetric, op: AlertOp, s: AlertSnapshot): number | null {
  const v = currentValue(metric, s);
  switch (metric) {
    case 'price': return v ? Math.round((op === 'gte' ? v * 1.05 : v * 0.95) / 5) * 5 : null;
    case 'change_pct': return op === 'gte' ? 3 : -3;
    case 'volume': return s.avgVolume20 ? Math.round(s.avgVolume20 * 3 / 100) * 100 || 100 : 1000;
    case 'volume_ratio': return 3;
    case 'simba': return op === 'gte' ? 70 : 40;
    case 'simba_change': return 5;
    case 'rsi14': return op === 'gte' ? 70 : 30;
    case 'per': return op === 'lte' ? 8 : 15;
    case 'dividend_yield': return op === 'gte' ? 7 : 3;
    default: return null;
  }
}
