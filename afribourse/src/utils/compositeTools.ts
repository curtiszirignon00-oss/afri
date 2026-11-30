/**
 * Outils d'analyse technique construits au-dessus des primitives de la librairie,
 * sur le même principe que les variantes Fibonacci (voir fibonacciTools.ts) :
 * l'utilisateur pose une ancre, on génère les tracés enfants, déplacer l'ancre recalcule tout.
 *
 * - Fourchette d'Andrews (3 points) : médiane + parallèles passant par les deux autres pivots
 * - Éventail de Gann (2 points) : rayons 1×8 … 8×1 autour de la pente 1×1 définie par l'ancre
 * - Canal de régression (2 points) : droite des moindres carrés des clôtures ± 2 écarts-types
 * - Position (3 points : entrée, objectif, stop) : zones de gain / de perte et ratio risque/rendement
 *
 * Géométrie pure, sans dépendance au graphique : testable hors navigateur.
 */
import {
  buildComposite as buildFibComposite,
  isFibComposite,
  type CompositeChild as FibChild,
  type FibConverters,
  type FibPoint,
} from './fibonacciTools';

/** Un tracé enfant : type de la librairie, points et options complètes */
export interface CompositeChildSpec {
  toolType: string;
  points: FibPoint[];
  options: Record<string, unknown>;
}

/** Bougie réduite à ce dont les calculs ont besoin */
export interface CompositeBar { timestamp: number; close: number }

export type ExtraCompositeType = 'Pitchfork' | 'GannFan' | 'RegressionChannel' | 'Position';
export type CompositeType = ExtraCompositeType | 'FibFan' | 'FibTimeZones' | 'FibArcs';

const EXTRA_TYPES: ExtraCompositeType[] = ['Pitchfork', 'GannFan', 'RegressionChannel', 'Position'];

export const isComposite = (type: string): type is CompositeType =>
  isFibComposite(type) || (EXTRA_TYPES as string[]).includes(type);

// ─── Ancre ───────────────────────────────────────────────────────────────────

const ANCHOR_GREY = '#9ca3af';

/** Outil de la librairie servant d'ancre (poignées déplaçables) */
export function anchorToolFor(type: CompositeType): 'TrendLine' | 'Triangle' {
  return type === 'Pitchfork' || type === 'Position' ? 'Triangle' : 'TrendLine';
}

/** Style discret de l'ancre : elle sert de poignée, le dessin utile est porté par les enfants */
export function anchorOptionsFor(type: CompositeType): Record<string, unknown> {
  if (anchorToolFor(type) === 'Triangle') {
    return { triangle: { background: { color: 'rgba(0,0,0,0)' }, border: { color: ANCHOR_GREY, width: 1, style: 2 } } };
  }
  return { line: { color: ANCHOR_GREY, width: 1, style: 2 } };
}

// ─── Couleurs (charte : bleu marine / orange ; vert / rouge réservés au gain / à la perte) ──

const NAVY = '#0B375C';
const ORANGE = '#F48418';
const GREEN = '#16a34a';
const RED = '#dc2626';

const lineChild = (toolType: string, points: FibPoint[], color: string, style = 0, width = 1, extra: Record<string, unknown> = {}): CompositeChildSpec => ({
  toolType,
  points,
  options: { editable: false, line: { color, width, style, end: { left: 0, right: 0 }, ...extra } },
});

// ─── Fourchette d'Andrews ────────────────────────────────────────────────────

/**
 * A = pivot, B et C = les deux extrémités. Médiane : de A vers le milieu de [B, C].
 * Les deux branches partent de B et de C, parallèles à la médiane.
 */
export function buildPitchfork(a: FibPoint, b: FibPoint, c: FibPoint): CompositeChildSpec[] {
  const m: FibPoint = { timestamp: (b.timestamp + c.timestamp) / 2, price: (b.price + c.price) / 2 };
  const dt = m.timestamp - a.timestamp;
  const dp = m.price - a.price;
  if (dt === 0 && dp === 0) return [];
  const along = (p: FibPoint): FibPoint => ({ timestamp: p.timestamp + dt, price: p.price + dp });
  return [
    lineChild('Ray', [a, m], ORANGE, 0, 2),
    lineChild('Ray', [b, along(b)], NAVY),
    lineChild('Ray', [c, along(c)], NAVY),
    lineChild('TrendLine', [b, c], NAVY, 2),
  ];
}

// ─── Éventail de Gann ────────────────────────────────────────────────────────

/** Rapports prix/temps de l'éventail, du plus raide au plus plat */
export const GANN_RATIOS: { ratio: number; label: string }[] = [
  { ratio: 8, label: '1×8' }, { ratio: 4, label: '1×4' }, { ratio: 3, label: '1×3' }, { ratio: 2, label: '1×2' },
  { ratio: 1, label: '1×1' },
  { ratio: 1 / 2, label: '2×1' }, { ratio: 1 / 3, label: '3×1' }, { ratio: 1 / 4, label: '4×1' }, { ratio: 1 / 8, label: '8×1' },
];

/** L'ancre A→B définit la pente 1×1 ; les autres rayons multiplient ou divisent sa pente */
export function buildGannFan(a: FibPoint, b: FibPoint): CompositeChildSpec[] {
  const dt = b.timestamp - a.timestamp;
  const dp = b.price - a.price;
  if (dt === 0 || dp === 0) return [];
  return GANN_RATIOS.map(({ ratio }) => {
    // Rayons raides : même durée, amplitude × ratio. Rayons plats : même amplitude, durée ÷ ratio.
    const end: FibPoint = ratio >= 1
      ? { timestamp: b.timestamp, price: a.price + dp * ratio }
      : { timestamp: a.timestamp + dt / ratio, price: b.price };
    return lineChild('Ray', [a, end], ratio === 1 ? ORANGE : NAVY, ratio === 1 ? 0 : 2, ratio === 1 ? 2 : 1);
  });
}

// ─── Canal de régression ─────────────────────────────────────────────────────

export interface RegressionResult {
  start: FibPoint;
  end: FibPoint;
  /** Écart-type des résidus (en prix) */
  sigma: number;
  count: number;
}

/**
 * Droite des moindres carrés des clôtures entre deux dates (incluses), indexée par séance
 * (les jours sans cotation ne pèsent pas). Renvoie null s'il y a moins de 3 séances.
 */
export function linearRegression(bars: CompositeBar[], t0: number, t1: number): RegressionResult | null {
  const from = Math.min(t0, t1);
  const to = Math.max(t0, t1);
  const window = bars.filter(bar => bar.timestamp >= from && bar.timestamp <= to && Number.isFinite(bar.close));
  const n = window.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  window.forEach((bar, i) => { sx += i; sy += bar.close; sxx += i * i; sxy += i * bar.close; });
  const denom = n * sxx - sx * sx;
  if (denom === 0) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  const residuals = window.map((bar, i) => bar.close - (intercept + slope * i));
  const sigma = Math.sqrt(residuals.reduce((acc, r) => acc + r * r, 0) / n);
  return {
    start: { timestamp: window[0].timestamp, price: intercept },
    end: { timestamp: window[n - 1].timestamp, price: intercept + slope * (n - 1) },
    sigma,
    count: n,
  };
}

export function buildRegressionChannel(a: FibPoint, b: FibPoint, bars: CompositeBar[], deviations = 2): CompositeChildSpec[] {
  const reg = linearRegression(bars, a.timestamp, b.timestamp);
  if (!reg) return [];
  const shift = (p: FibPoint, k: number): FibPoint => ({ timestamp: p.timestamp, price: p.price + k * reg.sigma });
  return [
    lineChild('TrendLine', [reg.start, reg.end], ORANGE, 0, 2),
    lineChild('TrendLine', [shift(reg.start, deviations), shift(reg.end, deviations)], NAVY),
    lineChild('TrendLine', [shift(reg.start, -deviations), shift(reg.end, -deviations)], NAVY),
  ];
}

// ─── Position (risque / rendement) ───────────────────────────────────────────

const fmtNumber = (value: number, decimals: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);

const fmtPct = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${fmtNumber(Math.abs(value), 2)} %`;

export interface PositionSummary {
  side: 'long' | 'short';
  rewardPct: number;
  riskPct: number;
  /** Gain potentiel / perte potentielle (null si le stop est au prix d'entrée) */
  ratio: number | null;
}

export function summarizePosition(entry: number, target: number, stop: number): PositionSummary {
  const side = target >= entry ? 'long' : 'short';
  const reward = Math.abs(target - entry);
  const risk = Math.abs(stop - entry);
  return {
    side,
    rewardPct: entry ? ((target - entry) / entry) * 100 : 0,
    riskPct: entry ? ((stop - entry) / entry) * 100 : 0,
    ratio: risk > 0 ? reward / risk : null,
  };
}

const labelChild = (point: FibPoint, value: string, background: string, vertical: 'top' | 'bottom'): CompositeChildSpec => ({
  toolType: 'Text',
  points: [point],
  options: {
    editable: false,
    text: {
      value,
      font: { color: '#ffffff', size: 11, bold: true },
      // La librairie centre la boîte horizontalement sur le point : on le place au milieu de la zone
      box: { alignment: { vertical, horizontal: 'center' }, background: { color: background }, padding: { x: 6, y: 3 } },
    },
  },
});

/**
 * Entrée, objectif, stop : deux zones (gain en vert, perte en rouge) qui s'étendent de la
 * date d'entrée à la plus tardive des deux autres, et une étiquette sur chacune.
 * `minEnd` : date de fin minimale (évite une zone de largeur nulle si tout est sur la même bougie).
 */
export function buildPosition(entry: FibPoint, target: FibPoint, stop: FibPoint, minEnd?: number | null): CompositeChildSpec[] {
  let endTime = Math.max(target.timestamp, stop.timestamp);
  if (endTime <= entry.timestamp && minEnd != null) endTime = Math.max(endTime, minEnd);
  if (endTime <= entry.timestamp) return [];
  const sum = summarizePosition(entry.price, target.price, stop.price);
  const start = { timestamp: entry.timestamp, price: entry.price };
  const zone = (price: number, color: string, fill: string): CompositeChildSpec => ({
    toolType: 'Rectangle',
    points: [start, { timestamp: endTime, price }],
    options: { editable: false, rectangle: { background: { color: fill }, border: { color, width: 1, style: 0 } } },
  });
  const decimals = Math.abs(entry.price) >= 100 ? 0 : 2;
  const midTime = entry.timestamp + (endTime - entry.timestamp) / 2;
  const ratio = sum.ratio === null ? '—' : fmtNumber(sum.ratio, 2);
  const sideLabel = sum.side === 'long' ? 'Achat' : 'Vente';
  return [
    zone(target.price, GREEN, 'rgba(22,163,74,0.14)'),
    zone(stop.price, RED, 'rgba(220,38,38,0.12)'),
    lineChild('TrendLine', [start, { timestamp: endTime, price: entry.price }], NAVY, 0, 1),
    labelChild({ timestamp: midTime, price: target.price }, `Objectif ${fmtNumber(target.price, decimals)} (${fmtPct(sum.rewardPct)})`, GREEN, target.price >= entry.price ? 'bottom' : 'top'),
    labelChild({ timestamp: midTime, price: stop.price }, `Stop ${fmtNumber(stop.price, decimals)} (${fmtPct(sum.riskPct)})`, RED, stop.price >= entry.price ? 'bottom' : 'top'),
    labelChild({ timestamp: midTime, price: entry.price }, `${sideLabel} ${fmtNumber(entry.price, decimals)} · R/R ${ratio}`, NAVY, target.price >= entry.price ? 'top' : 'bottom'),
  ];
}

// ─── Aiguillage commun (Fibonacci compris) ───────────────────────────────────

/** Options d'un enfant Fibonacci (format historique de fibonacciTools) */
function fibChildSpec(child: FibChild): CompositeChildSpec {
  return {
    toolType: child.toolType,
    points: child.points,
    options: {
      editable: false,
      line: {
        color: child.color,
        width: 1,
        style: child.ratio === 0 || child.ratio === 1 ? 0 : 2,
        // Les arcs sont des chemins : sans cela la librairie ajoute une pointe de flèche au bout
        end: { left: 0, right: 0 },
      },
    },
  };
}

export interface CompositeContext {
  conv: FibConverters;
  bars: CompositeBar[];
}

/** Tracés enfants d'un composite à partir des points de son ancre */
export function buildCompositeChildren(type: CompositeType, points: FibPoint[], ctx: CompositeContext): CompositeChildSpec[] {
  if (isFibComposite(type)) return buildFibComposite(type, points, ctx.conv).map(fibChildSpec);
  switch (type) {
    case 'GannFan':
      return points.length >= 2 ? buildGannFan(points[0], points[1]) : [];
    case 'RegressionChannel':
      return points.length >= 2 ? buildRegressionChannel(points[0], points[1], ctx.bars) : [];
    case 'Pitchfork':
      return points.length >= 3 ? buildPitchfork(points[0], points[1], points[2]) : [];
    case 'Position': {
      if (points.length < 3) return [];
      // Largeur minimale d'environ 12 bougies si les trois clics sont sur la même date
      const x = ctx.conv.timeToX(points[0].timestamp);
      const minEnd = x === null ? null : ctx.conv.xToTime(x + 120);
      return buildPosition(points[0], points[1], points[2], minEnd);
    }
    default:
      return [];
  }
}

/** Nombre de clics de l'ancre */
export const anchorPointCount = (type: CompositeType): number => (anchorToolFor(type) === 'Triangle' ? 3 : 2);
