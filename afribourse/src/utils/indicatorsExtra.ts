/**
 * Indicateurs ajoutés le 25/11/2026 (définitions alignées sur TradingView) et calculs propres
 * à la BRVM (séances sans échange, seuils de variation, liquidité, valeur échangée).
 * Les indicateurs historiques restent dans indicators.ts.
 */
import {
  calculateSMA, calculateEMA, calculateATR, futureBarTimes, type IndicatorData,
} from './indicators';

export type Bar = { time: string | number; open?: number; high: number; low: number; close: number; volume?: number };

/** Point d'indicateur : sans `value`, c'est un trou (la ligne s'interrompt) */
export interface IndicatorPoint { time: string | number; value?: number; color?: string }

// ─── Moyennes ────────────────────────────────────────────────────────────────

/** Moyenne mobile pondérée (poids linéaires : la dernière barre pèse `period`) */
export function calculateWMA(data: { time: string | number; close: number }[], period: number): IndicatorData[] {
  const result: IndicatorData[] = [];
  if (period <= 0 || data.length < period) return result;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) sum += data[i - j].close * (period - j);
    result.push({ time: data[i].time, value: sum / denom });
  }
  return result;
}

export type MovingAverageType = 'sma' | 'ema' | 'wma';

export function movingAverage(data: { time: string | number; close: number }[], period: number, type: MovingAverageType): IndicatorData[] {
  if (type === 'ema') return calculateEMA(data, period);
  if (type === 'wma') return calculateWMA(data, period);
  return calculateSMA(data, period);
}

// ─── Tendance ────────────────────────────────────────────────────────────────

/** Parabolic SAR (Wilder) — points sous les cours en tendance haussière, au-dessus en baissière */
export function calculateParabolicSAR(data: Bar[], start = 0.02, increment = 0.02, maximum = 0.2): IndicatorData[] {
  const out: IndicatorData[] = [];
  if (data.length < 2) return out;
  let up = data[1].close >= data[0].close;
  let sar = up ? data[0].low : data[0].high;
  let ep = up ? data[0].high : data[0].low;
  let af = start;
  for (let i = 1; i < data.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      // Le SAR ne pénètre pas les deux barres précédentes
      sar = Math.min(sar, data[i - 1].low, i > 1 ? data[i - 2].low : data[i - 1].low);
      if (data[i].low < sar) { up = false; sar = ep; ep = data[i].low; af = start; }
      else if (data[i].high > ep) { ep = data[i].high; af = Math.min(af + increment, maximum); }
    } else {
      sar = Math.max(sar, data[i - 1].high, i > 1 ? data[i - 2].high : data[i - 1].high);
      if (data[i].high > sar) { up = true; sar = ep; ep = data[i].high; af = start; }
      else if (data[i].low < ep) { ep = data[i].low; af = Math.min(af + increment, maximum); }
    }
    out.push({ time: data[i].time, value: sar });
  }
  return out;
}

/** Canaux de Keltner : EMA ± multiple de l'ATR */
export function calculateKeltner(data: Bar[], period = 20, multiplier = 2, atrPeriod = 10) {
  const atr = new Map(calculateATR(data, atrPeriod).map(p => [String(p.time), p.value]));
  const upper: IndicatorData[] = [];
  const lower: IndicatorData[] = [];
  const middle: IndicatorData[] = [];
  for (const m of calculateEMA(data, period)) {
    const a = atr.get(String(m.time));
    if (a === undefined) continue;
    middle.push(m);
    upper.push({ time: m.time, value: m.value + multiplier * a });
    lower.push({ time: m.time, value: m.value - multiplier * a });
  }
  return { upper, middle, lower };
}

/** Canaux de Donchian : plus haut / plus bas des N dernières barres */
export function calculateDonchian(data: Bar[], period = 20) {
  const upper: IndicatorData[] = [];
  const lower: IndicatorData[] = [];
  const middle: IndicatorData[] = [];
  for (let i = period - 1; i < data.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) { hi = Math.max(hi, data[j].high); lo = Math.min(lo, data[j].low); }
    upper.push({ time: data[i].time, value: hi });
    lower.push({ time: data[i].time, value: lo });
    middle.push({ time: data[i].time, value: (hi + lo) / 2 });
  }
  return { upper, middle, lower };
}

/** Couleur d'un segment masqué (la librairie ne coupe pas une ligne sur un point vide) */
export const HIDDEN = 'rgba(0,0,0,0)';

/**
 * Masque les segments de part et d'autre d'une rupture (changement de régime ou de période) :
 * selon la version de la librairie, un segment prend la couleur de son point de départ ou
 * d'arrivée, on rend donc transparents les deux points qui encadrent la rupture.
 */
export function hideJumps(points: IndicatorPoint[], isBreak: (i: number) => boolean): IndicatorPoint[] {
  return points.map((pt, i) => {
    const near = (i > 0 && isBreak(i)) || (i + 1 < points.length && isBreak(i + 1));
    return near ? { ...pt, color: HIDDEN } : pt;
  });
}

/**
 * Supertrend : stop suiveur basé sur l'ATR, en une seule ligne verte (tendance haussière)
 * ou rouge (baissière) ; le saut au retournement n'est pas tracé.
 */
export function calculateSupertrend(data: Bar[], atrPeriod = 10, factor = 3, upColor = '#16a34a', downColor = '#dc2626'): IndicatorPoint[] {
  const out: IndicatorPoint[] = [];
  const trend: boolean[] = [];
  const atr = new Map(calculateATR(data, atrPeriod).map(p => [String(p.time), p.value]));
  let finalUpper = 0;
  let finalLower = 0;
  let trendUp = true;
  let started = false;
  for (let i = 1; i < data.length; i++) {
    const a = atr.get(String(data[i].time));
    if (a === undefined) continue;
    const hl2 = (data[i].high + data[i].low) / 2;
    const basicUpper = hl2 + factor * a;
    const basicLower = hl2 - factor * a;
    const prevClose = data[i - 1].close;
    if (!started) {
      finalUpper = basicUpper; finalLower = basicLower; trendUp = data[i].close >= hl2; started = true;
    } else {
      finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
      finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;
      if (trendUp && data[i].close < finalLower) trendUp = false;
      else if (!trendUp && data[i].close > finalUpper) trendUp = true;
    }
    trend.push(trendUp);
    out.push({ time: data[i].time, value: trendUp ? finalLower : finalUpper, color: trendUp ? upColor : downColor });
  }
  return hideJumps(out, i => trend[i] !== trend[i - 1]);
}

/** Enveloppes : moyenne mobile ± un pourcentage */
export function calculateEnvelopes(data: { time: string | number; close: number }[], period = 20, percent = 5, type: MovingAverageType = 'sma') {
  const middle = movingAverage(data, period, type);
  return {
    middle,
    upper: middle.map(p => ({ time: p.time, value: p.value * (1 + percent / 100) })),
    lower: middle.map(p => ({ time: p.time, value: p.value * (1 - percent / 100) })),
  };
}

/** Ichimoku à périodes réglables (le nuage est décalé de la période de la Kijun) */
export function calculateIchimokuCustom(data: Bar[], tenkanP = 9, kijunP = 26, senkouP = 52) {
  const mid = (period: number, idx: number) => {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = idx - period + 1; j <= idx; j++) { hi = Math.max(hi, data[j].high); lo = Math.min(lo, data[j].low); }
    return (hi + lo) / 2;
  };
  const shift = kijunP;
  const future = futureBarTimes(data.map(d => d.time), shift);
  const timeAt = (idx: number) => (idx < data.length ? data[idx].time : future[idx - data.length]);
  const tenkan: IndicatorData[] = [];
  const kijun: IndicatorData[] = [];
  const spanA: IndicatorData[] = [];
  const spanB: IndicatorData[] = [];
  const chikou: IndicatorData[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i >= tenkanP - 1) tenkan.push({ time: data[i].time, value: mid(tenkanP, i) });
    if (i >= kijunP - 1) kijun.push({ time: data[i].time, value: mid(kijunP, i) });
    if (i >= shift) chikou.push({ time: data[i - shift].time, value: data[i].close });
    const t = timeAt(i + shift);
    if (t === undefined) continue;
    if (i >= Math.max(tenkanP, kijunP) - 1) spanA.push({ time: t, value: (mid(tenkanP, i) + mid(kijunP, i)) / 2 });
    if (i >= senkouP - 1) spanB.push({ time: t, value: mid(senkouP, i) });
  }
  return { tenkan, kijun, spanA, spanB, chikou };
}

// ─── Momentum ────────────────────────────────────────────────────────────────

/** Momentum : clôture − clôture d'il y a N barres */
export function calculateMomentum(data: { time: string | number; close: number }[], period = 10): IndicatorData[] {
  const out: IndicatorData[] = [];
  for (let i = period; i < data.length; i++) out.push({ time: data[i].time, value: data[i].close - data[i - period].close });
  return out;
}

/** Awesome Oscillator : SMA 5 − SMA 34 du prix médian, histogramme coloré (vert si en hausse) */
export function calculateAwesomeOscillator(data: Bar[], fast = 5, slow = 34): IndicatorPoint[] {
  const median = data.map(b => ({ time: b.time, close: (b.high + b.low) / 2 }));
  const f = new Map(calculateSMA(median, fast).map(p => [String(p.time), p.value]));
  const out: IndicatorPoint[] = [];
  let prev: number | null = null;
  for (const s of calculateSMA(median, slow)) {
    const fv = f.get(String(s.time));
    if (fv === undefined) continue;
    const v = fv - s.value;
    out.push({ time: s.time, value: v, color: prev === null || v >= prev ? '#16a34a' : '#dc2626' });
    prev = v;
  }
  return out;
}

/** Histogramme coloré façon TradingView : vert / rouge, plus clair quand il se rapproche de zéro */
export function colorHistogram(points: IndicatorData[]): IndicatorPoint[] {
  let prev: number | null = null;
  return points.map(p => {
    const growing = prev === null || Math.abs(p.value) >= Math.abs(prev);
    prev = p.value;
    const color = p.value >= 0 ? (growing ? '#16a34a' : '#86efac') : (growing ? '#dc2626' : '#fca5a5');
    return { time: p.time, value: p.value, color };
  });
}

// ─── Volatilité ──────────────────────────────────────────────────────────────

/** Bollinger %B (0 = bande basse, 1 = bande haute) et largeur de bande (en % de la moyenne) */
export function calculateBollingerExtras(data: { time: string | number; close: number }[], period = 20, mult = 2) {
  const percentB: IndicatorData[] = [];
  const bandwidth: IndicatorData[] = [];
  for (let i = period - 1; i < data.length; i++) {
    let mean = 0;
    for (let j = 0; j < period; j++) mean += data[i - j].close;
    mean /= period;
    let v = 0;
    for (let j = 0; j < period; j++) v += (data[i - j].close - mean) ** 2;
    const sd = Math.sqrt(v / period);
    const upper = mean + mult * sd;
    const lower = mean - mult * sd;
    percentB.push({ time: data[i].time, value: upper === lower ? 0.5 : (data[i].close - lower) / (upper - lower) });
    bandwidth.push({ time: data[i].time, value: mean === 0 ? 0 : ((upper - lower) / mean) * 100 });
  }
  return { percentB, bandwidth };
}

/**
 * Volatilité historique annualisée (%) : écart-type des rendements logarithmiques × √(séances par an).
 * La BRVM compte environ 250 séances par an.
 */
export function calculateHistoricalVolatility(data: { time: string | number; close: number }[], period = 20, sessionsPerYear = 250): IndicatorData[] {
  const out: IndicatorData[] = [];
  const rets: number[] = [];
  for (let i = 1; i < data.length; i++) {
    rets.push(data[i - 1].close > 0 && data[i].close > 0 ? Math.log(data[i].close / data[i - 1].close) : 0);
    if (rets.length < period) continue;
    let mean = 0;
    for (let j = rets.length - period; j < rets.length; j++) mean += rets[j];
    mean /= period;
    let v = 0;
    for (let j = rets.length - period; j < rets.length; j++) v += (rets[j] - mean) ** 2;
    // Écart-type d'échantillon (n − 1), comme TradingView
    out.push({ time: data[i].time, value: Math.sqrt(v / Math.max(1, period - 1)) * Math.sqrt(sessionsPerYear) * 100 });
  }
  return out;
}

// ─── Volume ──────────────────────────────────────────────────────────────────

/** Multiplicateur de flux monétaire : position de la clôture dans la barre, de −1 à +1 */
const moneyFlowMultiplier = (b: Bar) => (b.high === b.low ? 0 : ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low));

/** Chaikin Money Flow */
export function calculateCMF(data: Bar[], period = 20): IndicatorData[] {
  const out: IndicatorData[] = [];
  for (let i = period - 1; i < data.length; i++) {
    let mfv = 0;
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const v = data[j].volume ?? 0;
      mfv += moneyFlowMultiplier(data[j]) * v;
      vol += v;
    }
    out.push({ time: data[i].time, value: vol === 0 ? 0 : mfv / vol });
  }
  return out;
}

/** Accumulation / Distribution : cumul du volume pondéré par la position de la clôture */
export function calculateAccumulationDistribution(data: Bar[]): IndicatorData[] {
  let ad = 0;
  return data.map(b => { ad += moneyFlowMultiplier(b) * (b.volume ?? 0); return { time: b.time, value: ad }; });
}

/** Moyenne du volume (séances sans échange comprises : c'est la liquidité réelle du titre) */
export function calculateVolumeMA(data: Bar[], period = 20): IndicatorData[] {
  return calculateSMA(data.map(b => ({ time: b.time, close: b.volume ?? 0 })), period);
}

// ─── Spécificités BRVM ───────────────────────────────────────────────────────

/**
 * Séance sans échange : volume nul, ou bougie recopiée à l'identique de la veille
 * (jour férié absent du calendrier, cours repris sans transaction).
 */
export function isIdleSession(bar: Bar, prev?: Bar): boolean {
  if ((bar.volume ?? 0) <= 0) return true;
  return !!prev && bar.open === prev.open && bar.high === prev.high && bar.low === prev.low
    && bar.close === prev.close && bar.volume === prev.volume;
}

/**
 * Retire les séances sans échange avant calcul. Si le titre n'a quasiment pas de volume
 * renseigné (historique ancien, indice), on garde tout : filtrer viderait la série.
 */
export function withoutIdleSessions<T extends Bar>(data: T[]): T[] {
  const kept = data.filter((b, i) => !isIdleSession(b, data[i - 1]));
  return kept.length >= Math.max(2, data.length * 0.2) ? kept : data;
}

/** Seuils de variation journalière de la BRVM : ± 7,5 % du cours de référence (clôture de la veille) */
export function calculatePriceLimits(data: Bar[], percent = 7.5) {
  const upper: IndicatorData[] = [];
  const lower: IndicatorData[] = [];
  for (let i = 1; i < data.length; i++) {
    const ref = data[i - 1].close;
    upper.push({ time: data[i].time, value: ref * (1 + percent / 100) });
    lower.push({ time: data[i].time, value: ref * (1 - percent / 100) });
  }
  return { upper, lower };
}

/** Liquidité : part des N dernières séances où le titre a réellement été échangé (%) */
export function calculateLiquidity(data: Bar[], period = 20): IndicatorData[] {
  const out: IndicatorData[] = [];
  const traded = data.map((b, i) => (isIdleSession(b, data[i - 1]) ? 0 : 1));
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += traded[i];
    if (i >= period) sum -= traded[i - period];
    if (i >= period - 1) out.push({ time: data[i].time, value: (sum / period) * 100 });
  }
  return out;
}

/** Valeur échangée par séance (cours × titres échangés, en FCFA) */
export function calculateTradedValue(data: Bar[]): IndicatorPoint[] {
  return data.map((b, i) => ({
    time: b.time,
    value: isIdleSession(b, data[i - 1]) ? 0 : b.close * (b.volume ?? 0),
    color: b.close >= (b.open ?? b.close) ? 'rgba(22,163,74,0.6)' : 'rgba(220,38,38,0.6)',
  }));
}

// ─── Ancrages (VWAP, points pivots) ──────────────────────────────────────────

export type AnchorPeriod = 'session' | 'week' | 'month' | 'quarter' | 'year' | 'all';

/** Clé de la période d'une barre (les heures intraday sont en UTC, qui est l'heure de la BRVM) */
export function periodKey(time: string | number, period: AnchorPeriod): string {
  const d = typeof time === 'number' ? new Date(time * 1000) : new Date(String(time).slice(0, 10) + 'T00:00:00Z');
  const y = d.getUTCFullYear();
  switch (period) {
    case 'session': return d.toISOString().slice(0, 10);
    case 'week': {
      const monday = new Date(d);
      monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      return monday.toISOString().slice(0, 10);
    }
    case 'month': return `${y}-${d.getUTCMonth()}`;
    case 'quarter': return `${y}-T${Math.floor(d.getUTCMonth() / 3)}`;
    case 'year': return String(y);
    default: return 'all';
  }
}

/** VWAP remis à zéro à chaque période (séance, semaine, mois…) */
export function calculateAnchoredVWAP(data: Bar[], anchor: AnchorPeriod): IndicatorData[] {
  const out: IndicatorData[] = [];
  let key = '';
  let pv = 0;
  let vol = 0;
  for (const b of data) {
    const k = periodKey(b.time, anchor);
    if (k !== key) { key = k; pv = 0; vol = 0; }
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * (b.volume ?? 0);
    vol += b.volume ?? 0;
    out.push({ time: b.time, value: vol === 0 ? tp : pv / vol });
  }
  return out;
}

export const PIVOT_KEYS = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'] as const;
export type PivotKey = (typeof PIVOT_KEYS)[number];

/**
 * Points pivots classiques de la période précédente (jour, semaine, mois, année), tracés
 * en paliers sur toute la période courante, comme sur TradingView (saut entre paliers masqué).
 */
export function calculatePeriodPivots(data: Bar[], period: AnchorPeriod): Record<PivotKey, IndicatorPoint[]> {
  const out = Object.fromEntries(PIVOT_KEYS.map(k => [k, [] as IndicatorPoint[]])) as Record<PivotKey, IndicatorPoint[]>;
  const periodOf: string[] = [];
  let curKey = '';
  let hi = -Infinity;
  let lo = Infinity;
  let close = 0;
  let levels: Record<PivotKey, number> | null = null;
  for (const b of data) {
    const k = periodKey(b.time, period);
    if (k !== curKey) {
      if (curKey) {
        const pivot = (hi + lo + close) / 3;
        const range = hi - lo;
        levels = {
          p: pivot,
          r1: 2 * pivot - lo, s1: 2 * pivot - hi,
          r2: pivot + range, s2: pivot - range,
          r3: hi + 2 * (pivot - lo), s3: lo - 2 * (hi - pivot),
        };
      }
      curKey = k;
      hi = -Infinity; lo = Infinity;
    }
    hi = Math.max(hi, b.high);
    lo = Math.min(lo, b.low);
    close = b.close;
    if (!levels) continue;
    periodOf.push(k);
    for (const key of PIVOT_KEYS) out[key].push({ time: b.time, value: levels[key] });
  }
  for (const key of PIVOT_KEYS) out[key] = hideJumps(out[key], i => periodOf[i] !== periodOf[i - 1]);
  return out;
}
