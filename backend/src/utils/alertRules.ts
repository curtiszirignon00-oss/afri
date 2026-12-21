/**
 * Alertes multicritères de la watchlist : définition, validation, évaluation et libellés.
 * Pur (aucun accès base) : testé dans utils/__tests__/alertRules.test.ts. Le frontend a son
 * miroir dans afribourse/src/utils/alertRules.ts (mêmes métriques, mêmes libellés).
 */
import zod from 'zod';

export const ALERT_METRICS = [
  'price', 'change_pct', 'volume', 'volume_ratio', 'simba', 'rsi14',
  'ma50', 'ma200', 'per', 'dividend_yield', 'high52', 'low52', 'simba_change', 'results',
] as const;
export type AlertMetric = (typeof ALERT_METRICS)[number];
export type AlertOp = 'gte' | 'lte';

export interface AlertCondition { metric: AlertMetric; op: AlertOp; value?: number | null }
export type AlertCombine = 'all' | 'any';
export type AlertRepeat = 'once' | 'session';

interface MetricMeta {
  label: string;
  unit: string;
  /** false = la condition n'a pas de seuil (croisement de moyenne, nouveau plus haut…) */
  needsValue: boolean;
  ops: AlertOp[];
  min?: number;
  max?: number;
}

export const METRIC_META: Record<AlertMetric, MetricMeta> = {
  price: { label: 'Cours', unit: 'FCFA', needsValue: true, ops: ['gte', 'lte'], min: 0 },
  change_pct: { label: 'Variation du jour', unit: '%', needsValue: true, ops: ['gte', 'lte'], min: -100, max: 100 },
  volume: { label: 'Volume du jour', unit: 'titres', needsValue: true, ops: ['gte'], min: 0 },
  volume_ratio: { label: 'Volume / moyenne 20 séances', unit: '×', needsValue: true, ops: ['gte'], min: 0 },
  simba: { label: 'Score SIMBA', unit: '/100', needsValue: true, ops: ['gte', 'lte'], min: 0, max: 100 },
  rsi14: { label: 'RSI 14', unit: '', needsValue: true, ops: ['gte', 'lte'], min: 0, max: 100 },
  ma50: { label: 'Moyenne mobile 50 séances', unit: '', needsValue: false, ops: ['gte', 'lte'] },
  ma200: { label: 'Moyenne mobile 200 séances', unit: '', needsValue: false, ops: ['gte', 'lte'] },
  per: { label: 'PER', unit: '', needsValue: true, ops: ['gte', 'lte'], min: 0 },
  dividend_yield: { label: 'Rendement du dividende', unit: '%', needsValue: true, ops: ['gte', 'lte'], min: 0, max: 100 },
  high52: { label: 'Nouveau plus haut sur 52 semaines', unit: '', needsValue: false, ops: ['gte'] },
  low52: { label: 'Nouveau plus bas sur 52 semaines', unit: '', needsValue: false, ops: ['lte'] },
  // Seuil toujours positif : gte = hausse d'au moins X points, lte = baisse d'au moins X points
  simba_change: { label: 'Variation du Score SIMBA', unit: 'points', needsValue: true, ops: ['gte', 'lte'], min: 1, max: 50 },
  results: { label: 'Publication de résultats', unit: '', needsValue: false, ops: ['gte'] },
};

export const MAX_CONDITIONS = 5;

const conditionSchema = zod.object({
  metric: zod.enum(ALERT_METRICS),
  op: zod.enum(['gte', 'lte']),
  value: zod.number().finite().nullable().optional(),
}).superRefine((c, ctx) => {
  const m = METRIC_META[c.metric];
  if (!m.ops.includes(c.op)) ctx.addIssue({ code: 'custom', message: `Opérateur non disponible pour « ${m.label} »` });
  if (m.needsValue) {
    if (c.value == null) { ctx.addIssue({ code: 'custom', message: `Seuil manquant pour « ${m.label} »` }); return; }
    if (m.min != null && c.value < m.min) ctx.addIssue({ code: 'custom', message: `Seuil trop bas pour « ${m.label} »` });
    if (m.max != null && c.value > m.max) ctx.addIssue({ code: 'custom', message: `Seuil trop haut pour « ${m.label} »` });
  }
});

export const alertRuleSchema = zod.object({
  stockTicker: zod.string().min(2).max(12).regex(/^[A-Za-z0-9]+$/),
  conditions: zod.array(conditionSchema).min(1, 'Ajoutez au moins une condition').max(MAX_CONDITIONS, `${MAX_CONDITIONS} conditions au maximum`),
  combine: zod.enum(['all', 'any']).default('all'),
  repeat: zod.enum(['once', 'session']).default('once'),
  label: zod.string().trim().max(80).nullable().optional(),
  notifyEmail: zod.boolean().optional(),
  notifyInApp: zod.boolean().optional(),
});
export type AlertRuleInput = zod.infer<typeof alertRuleSchema>;

/** Valeurs du titre au moment du contrôle ; null = donnée indisponible. */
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
  /** Score du jour moins celui du dernier relevé hebdomadaire */
  simba_change: number | null;
  /** Publication de résultats relevée depuis la création ou le dernier déclenchement de l'alerte */
  results: { at: Date; label: string } | null;
}

export interface ConditionResult {
  condition: AlertCondition;
  ok: boolean;
  /** Donnée absente : la condition est considérée comme non remplie. */
  missing: boolean;
  actual: number | null;
  /** Référence comparée quand elle n'est pas un seuil saisi (moyenne mobile, plus haut 52 sem.) */
  reference: number | null;
  /** Précision à afficher à la place d'une valeur (période publiée) */
  detail?: string;
}

function actualOf(c: AlertCondition, s: AlertSnapshot): { actual: number | null; reference: number | null } {
  switch (c.metric) {
    case 'price': return { actual: s.price, reference: c.value ?? null };
    case 'change_pct': return { actual: s.change_pct, reference: c.value ?? null };
    case 'volume': return { actual: s.volume, reference: c.value ?? null };
    case 'volume_ratio':
      return { actual: s.volume != null && s.avgVolume20 && s.avgVolume20 > 0 ? s.volume / s.avgVolume20 : null, reference: c.value ?? null };
    case 'simba': return { actual: s.simba, reference: c.value ?? null };
    case 'rsi14': return { actual: s.rsi14, reference: c.value ?? null };
    case 'ma50': return { actual: s.price, reference: s.ma50 };
    case 'ma200': return { actual: s.price, reference: s.ma200 };
    case 'per': return { actual: s.per, reference: c.value ?? null };
    case 'dividend_yield': return { actual: s.dividend_yield, reference: c.value ?? null };
    case 'high52': return { actual: s.price, reference: s.prevHigh52 };
    case 'low52': return { actual: s.price, reference: s.prevLow52 };
    case 'simba_change': return { actual: s.simba_change, reference: c.value == null ? null : c.op === 'lte' ? -c.value : c.value };
    case 'results': return { actual: s.results ? 1 : 0, reference: 1 };
  }
}

export function evaluateCondition(c: AlertCondition, s: AlertSnapshot): ConditionResult {
  const { actual, reference } = actualOf(c, s);
  if (actual == null || reference == null || !Number.isFinite(actual) || !Number.isFinite(reference)) {
    return { condition: c, ok: false, missing: true, actual, reference };
  }
  // Nouveau plus haut / plus bas : strictement au-delà de l'extrême précédent
  const ok = c.metric === 'high52' ? actual > reference
    : c.metric === 'low52' ? actual < reference
    : c.op === 'gte' ? actual >= reference : actual <= reference;
  return { condition: c, ok, missing: false, actual, reference, ...(c.metric === 'results' && s.results ? { detail: s.results.label } : {}) };
}

export function evaluateRule(conditions: AlertCondition[], combine: AlertCombine, s: AlertSnapshot) {
  const results = conditions.map(c => evaluateCondition(c, s));
  const met = results.length > 0 && (combine === 'any' ? results.some(r => r.ok) : results.every(r => r.ok));
  return { met, results };
}

const sameUtcDay = (a: Date, b: Date) =>
  a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() === b.getUTCDate();

/** Faut-il notifier ? « session » : au plus une fois par jour de séance tant que la règle reste vraie. */
export function shouldFire(met: boolean, repeat: AlertRepeat, lastTriggeredAt: Date | null | undefined, now = new Date()): boolean {
  if (!met) return false;
  if (repeat === 'session' && lastTriggeredAt && sameUtcDay(lastTriggeredAt, now)) return false;
  return true;
}

// ── Libellés (français) ──────────────────────────────────────────────────────
const nf = (v: number, d = 0) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(v).replace(/ /g, ' ');

function fmtValue(metric: AlertMetric, v: number): string {
  switch (metric) {
    case 'price': return `${nf(v)} FCFA`;
    case 'change_pct': return `${v > 0 ? '+' : ''}${nf(v, 2)} %`;
    case 'volume': return `${nf(v)} titres`;
    case 'volume_ratio': return `${nf(v, 1)} fois la moyenne`;
    case 'simba': return `${nf(v)}/100`;
    case 'simba_change': return `${v > 0 ? '+' : ''}${nf(v, 1)} points`;
    case 'dividend_yield': return `${nf(v, 2)} %`;
    case 'per': return nf(v, 1);
    default: return nf(v, 1);
  }
}

export function describeCondition(c: AlertCondition): string {
  const m = METRIC_META[c.metric];
  if (c.metric === 'ma50' || c.metric === 'ma200') return `Cours ${c.op === 'gte' ? 'au-dessus' : 'en dessous'} de la ${m.label.toLowerCase()}`;
  if (!m.needsValue) return m.label;
  if (c.metric === 'simba_change') return `Score SIMBA en ${c.op === 'gte' ? 'hausse' : 'baisse'} d'au moins ${nf(c.value ?? 0, 1)} points`;
  return `${m.label} ${c.op === 'gte' ? '≥' : '≤'} ${fmtValue(c.metric, c.value ?? 0)}`;
}

/** Valeur constatée, pour le message de notification : « Cours ≤ 25 000 FCFA (24 800 FCFA) ». */
export function describeResult(r: ConditionResult): string {
  const base = describeCondition(r.condition);
  if (r.condition.metric === 'results') return r.detail ? `${base} : ${r.detail}` : base;
  if (r.actual == null) return base;
  const m = r.condition.metric;
  if (m === 'ma50' || m === 'ma200') return `${base} (${nf(r.actual)} FCFA contre ${nf(r.reference ?? 0)})`;
  if (m === 'high52' || m === 'low52') return `${base} (${nf(r.actual)} FCFA, précédent ${nf(r.reference ?? 0)})`;
  return `${base} (${fmtValue(m, r.actual)})`;
}
