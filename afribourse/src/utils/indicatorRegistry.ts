/**
 * Registre des indicateurs techniques : une seule source pour le menu, la légende,
 * la fenêtre de réglages et le rendu (useStockChart).
 *
 * Valeurs par défaut : celles de TradingView, sauf mention « BRVM ».
 * Adaptations à la BRVM :
 * - les séances sans échange (volume nul ou bougie recopiée de la veille) peuvent être
 *   ignorées dans les calculs : sur un marché peu liquide, elles aplatissent artificiellement
 *   moyennes et oscillateurs (réglage global, activé par défaut) ;
 * - volatilité annualisée sur 250 séances ; VWAP et points pivots ancrés sur des périodes
 *   adaptées à la résolution (le VWAP « depuis le début » n'a pas de sens sur des années de données) ;
 * - indicateurs propres à la BRVM : seuils de variation ± 7,5 %, liquidité, valeur échangée.
 */
import {
  calculateSMA, calculateBollingerBands, calculateRSI, calculateStochastic, calculateWilliamsR,
  calculateCCI, calculateROC, calculateMFI, calculateAroon, calculateMACD, calculateATR,
  calculateADX, calculateOBV,
} from './indicators';
import {
  movingAverage, calculateParabolicSAR, calculateKeltner, calculateDonchian, calculateSupertrend,
  calculateEnvelopes, calculateIchimokuCustom, calculateMomentum, calculateAwesomeOscillator,
  colorHistogram, calculateBollingerExtras, calculateHistoricalVolatility, calculateCMF,
  calculateAccumulationDistribution, calculateVolumeMA, withoutIdleSessions, calculatePriceLimits,
  calculateLiquidity, calculateTradedValue, calculateAnchoredVWAP, calculatePeriodPivots,
  type AnchorPeriod, type Bar, type IndicatorPoint, type MovingAverageType,
} from './indicatorsExtra';

export type IndicatorPane = 'price' | 'osc' | 'volume';
export type IndicatorCategory = 'ma' | 'trend' | 'momentum' | 'volatility' | 'volume' | 'brvm';

export const CATEGORY_LABELS: Record<IndicatorCategory, string> = {
  ma: 'Moyennes mobiles',
  trend: 'Tendance',
  momentum: 'Momentum et oscillateurs',
  volatility: 'Volatilité',
  volume: 'Volume',
  brvm: 'Spécial BRVM',
};

export type ParamValue = number | string;
export type IndicatorParams = Record<string, ParamValue>;

export interface ParamDef {
  key: string;
  label: string;
  kind: 'int' | 'float' | 'select';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  hint?: string;
}

export interface OutputDef {
  key: string;
  label: string;
  color: string;
  kind: 'line' | 'histogram';
  lineStyle?: 0 | 1 | 2 | 3;
  lineWidth?: 1 | 2 | 3;
  /** Pastille du dernier prix sur l'axe */
  lastValue?: boolean;
}

export interface IndicatorLevel { value: number; color: string; label?: string }

export interface ComputeContext { isIntraday: boolean; barDays: number }

export interface IndicatorDef {
  id: string;
  name: string;
  /** Libellé court avec les paramètres (« RSI 14 ») */
  short: (p: IndicatorParams) => string;
  description: string;
  category: IndicatorCategory;
  pane: IndicatorPane;
  premium: boolean;
  params: ParamDef[];
  outputs: OutputDef[];
  levels?: (p: IndicatorParams) => IndicatorLevel[];
  /** Vrai : calcul sur toutes les séances (l'indicateur mesure justement l'absence d'échanges) */
  allSessions?: boolean;
  compute: (bars: Bar[], p: IndicatorParams, ctx: ComputeContext) => Record<string, IndicatorPoint[]>;
}

// ─── Aides ───────────────────────────────────────────────────────────────────

const n = (p: IndicatorParams, key: string) => Number(p[key]);
const closes = (bars: Bar[]) => bars.map(b => ({ time: b.time, close: b.close }));

const MA_TYPES = [
  { value: 'sma', label: 'Simple (MMS)' },
  { value: 'ema', label: 'Exponentielle (MME)' },
  { value: 'wma', label: 'Pondérée (MMP)' },
];
const MA_PREFIX: Record<string, string> = { sma: 'MM', ema: 'MME', wma: 'MMP' };

const ANCHORS = [
  { value: 'auto', label: 'Automatique (selon l\'unité de temps)' },
  { value: 'session', label: 'Séance' },
  { value: 'week', label: 'Semaine' },
  { value: 'month', label: 'Mois' },
  { value: 'quarter', label: 'Trimestre' },
  { value: 'year', label: 'Année' },
];

/** Période d'ancrage automatique : séance en intraday, mois en journalier, année au-delà */
function resolveAnchor(value: ParamValue, ctx: ComputeContext): AnchorPeriod {
  if (value !== 'auto') return value as AnchorPeriod;
  if (ctx.isIntraday) return 'session';
  return ctx.barDays <= 2 ? 'month' : 'year';
}

const period = (def: number, label = 'Période', max = 500): ParamDef =>
  ({ key: 'period', label, kind: 'int', default: def, min: 1, max });

const ma = (id: string, name: string, def: number, type: MovingAverageType, color: string): IndicatorDef => ({
  id, name, category: 'ma', pane: 'price', premium: true,
  description: 'Moyenne des cours de clôture : simple, exponentielle ou pondérée.',
  params: [period(def), { key: 'type', label: 'Type', kind: 'select', default: type, options: MA_TYPES }],
  outputs: [{ key: 'ma', label: 'Moyenne', color, kind: 'line', lineWidth: 2 }],
  short: p => `${MA_PREFIX[String(p.type)] ?? 'MM'} ${p.period}`,
  compute: (bars, p) => ({ ma: movingAverage(closes(bars), n(p, 'period'), p.type as MovingAverageType) }),
});

const osc = (levels: number[], colors = ['#ef4444', '#9ca3af', '#10b981']) =>
  levels.map((value, i) => ({ value, color: colors[i] ?? '#9ca3af', label: i === 1 && levels.length === 3 ? undefined : String(value) }));

// ─── Registre ────────────────────────────────────────────────────────────────

export const INDICATORS: IndicatorDef[] = [
  // Moyennes mobiles (les identifiants historiques sont conservés)
  ma('ma20', 'Moyenne mobile courte', 20, 'sma', '#2962FF'),
  ma('ma50', 'Moyenne mobile intermédiaire', 50, 'sma', '#F23645'),
  ma('ma200', 'Moyenne mobile longue', 200, 'sma', '#9C27B0'),
  ma('ema12', 'Moyenne mobile exponentielle', 12, 'ema', '#FF6D00'),
  {
    id: 'envelopes', name: 'Enveloppes', category: 'ma', pane: 'price', premium: true,
    description: 'Moyenne mobile ± un pourcentage fixe. 5 % par défaut (BRVM : le seuil journalier est de 7,5 %).',
    params: [period(20), { key: 'percent', label: 'Écart (%)', kind: 'float', default: 5, min: 0.1, max: 50, step: 0.5 },
      { key: 'type', label: 'Type de moyenne', kind: 'select', default: 'sma', options: MA_TYPES }],
    outputs: [
      { key: 'upper', label: 'Haute', color: '#2962FF', kind: 'line' },
      { key: 'middle', label: 'Moyenne', color: '#FF6D00', kind: 'line', lineStyle: 2 },
      { key: 'lower', label: 'Basse', color: '#2962FF', kind: 'line' },
    ],
    short: p => `Env ${p.period} ${p.percent} %`,
    compute: (bars, p) => calculateEnvelopes(closes(bars), n(p, 'period'), n(p, 'percent'), p.type as MovingAverageType),
  },

  // Tendance
  {
    id: 'bb', name: 'Bandes de Bollinger', category: 'volatility', pane: 'price', premium: true,
    description: 'Moyenne ± N écarts-types : la largeur des bandes mesure la volatilité.',
    params: [period(20), { key: 'mult', label: 'Écarts-types', kind: 'float', default: 2, min: 0.5, max: 5, step: 0.1 }],
    outputs: [
      { key: 'upper', label: 'Haute', color: '#787B86', kind: 'line', lineStyle: 2 },
      { key: 'middle', label: 'Moyenne', color: '#FF6D00', kind: 'line' },
      { key: 'lower', label: 'Basse', color: '#787B86', kind: 'line', lineStyle: 2 },
    ],
    short: p => `BB ${p.period} ${p.mult}`,
    compute: (bars, p) => calculateBollingerBands(closes(bars), n(p, 'period'), n(p, 'mult')),
  },
  {
    id: 'ichimoku', name: 'Ichimoku Kinko Hyo', category: 'trend', pane: 'price', premium: true,
    description: 'Tenkan, Kijun, nuage (Senkou A/B) projeté dans le futur et Chikou.',
    params: [
      { key: 'tenkan', label: 'Tenkan-sen', kind: 'int', default: 9, min: 1, max: 100 },
      { key: 'kijun', label: 'Kijun-sen (et décalage)', kind: 'int', default: 26, min: 1, max: 200 },
      { key: 'senkou', label: 'Senkou B', kind: 'int', default: 52, min: 1, max: 300 },
    ],
    outputs: [
      { key: 'tenkan', label: 'Tenkan', color: '#ef4444', kind: 'line' },
      { key: 'kijun', label: 'Kijun', color: '#2962FF', kind: 'line' },
      { key: 'spanA', label: 'Senkou A', color: '#10b981', kind: 'line', lineStyle: 2 },
      { key: 'spanB', label: 'Senkou B', color: '#ef4444', kind: 'line', lineStyle: 2 },
      { key: 'chikou', label: 'Chikou', color: '#9C27B0', kind: 'line', lineStyle: 1 },
    ],
    short: p => `Ichimoku ${p.tenkan} ${p.kijun} ${p.senkou}`,
    compute: (bars, p) => calculateIchimokuCustom(bars, n(p, 'tenkan'), n(p, 'kijun'), n(p, 'senkou')),
  },
  {
    id: 'psar', name: 'Parabolic SAR', category: 'trend', pane: 'price', premium: true,
    description: 'Points « stop and reverse » qui suivent la tendance et basculent à son retournement.',
    params: [
      { key: 'start', label: 'Départ', kind: 'float', default: 0.02, min: 0.001, max: 1, step: 0.01 },
      { key: 'increment', label: 'Pas', kind: 'float', default: 0.02, min: 0.001, max: 1, step: 0.01 },
      { key: 'max', label: 'Maximum', kind: 'float', default: 0.2, min: 0.01, max: 1, step: 0.01 },
    ],
    outputs: [{ key: 'sar', label: 'SAR', color: '#2962FF', kind: 'line', lineStyle: 1 }],
    short: p => `SAR ${p.start} ${p.increment} ${p.max}`,
    compute: (bars, p) => ({ sar: calculateParabolicSAR(bars, n(p, 'start'), n(p, 'increment'), n(p, 'max')) }),
  },
  {
    id: 'supertrend', name: 'Supertrend', category: 'trend', pane: 'price', premium: true,
    description: 'Stop suiveur basé sur l\'ATR : vert en tendance haussière, rouge en baissière.',
    params: [
      { key: 'atr', label: 'Période ATR', kind: 'int', default: 10, min: 1, max: 100 },
      { key: 'factor', label: 'Multiplicateur', kind: 'float', default: 3, min: 0.5, max: 10, step: 0.1 },
    ],
    outputs: [{ key: 'st', label: 'Supertrend', color: '#16a34a', kind: 'line', lineWidth: 2 }],
    short: p => `Supertrend ${p.atr} ${p.factor}`,
    compute: (bars, p) => ({ st: calculateSupertrend(bars, n(p, 'atr'), n(p, 'factor')) }),
  },
  {
    id: 'keltner', name: 'Canaux de Keltner', category: 'volatility', pane: 'price', premium: true,
    description: 'Moyenne exponentielle ± un multiple de l\'ATR.',
    params: [period(20, 'Période de la moyenne'), { key: 'mult', label: 'Multiplicateur', kind: 'float', default: 2, min: 0.5, max: 10, step: 0.1 },
      { key: 'atr', label: 'Période ATR', kind: 'int', default: 10, min: 1, max: 100 }],
    outputs: [
      { key: 'upper', label: 'Haut', color: '#2962FF', kind: 'line' },
      { key: 'middle', label: 'Moyenne', color: '#FF6D00', kind: 'line', lineStyle: 2 },
      { key: 'lower', label: 'Bas', color: '#2962FF', kind: 'line' },
    ],
    short: p => `KC ${p.period} ${p.mult}`,
    compute: (bars, p) => calculateKeltner(bars, n(p, 'period'), n(p, 'mult'), n(p, 'atr')),
  },
  {
    id: 'donchian', name: 'Canaux de Donchian', category: 'volatility', pane: 'price', premium: true,
    description: 'Plus haut et plus bas des N dernières séances : cassures de range.',
    params: [period(20)],
    outputs: [
      { key: 'upper', label: 'Haut', color: '#2962FF', kind: 'line' },
      { key: 'middle', label: 'Milieu', color: '#FF6D00', kind: 'line', lineStyle: 2 },
      { key: 'lower', label: 'Bas', color: '#2962FF', kind: 'line' },
    ],
    short: p => `DC ${p.period}`,
    compute: (bars, p) => calculateDonchian(bars, n(p, 'period')),
  },
  {
    id: 'pivots', name: 'Points pivots', category: 'trend', pane: 'price', premium: true,
    description: 'Pivots classiques de la période précédente (P, R1–R3, S1–S3), en paliers.',
    params: [{ key: 'anchor', label: 'Période de calcul', kind: 'select', default: 'auto', options: ANCHORS }],
    outputs: [
      { key: 'r3', label: 'R3', color: '#16a34a', kind: 'line', lineStyle: 1 },
      { key: 'r2', label: 'R2', color: '#16a34a', kind: 'line', lineStyle: 1 },
      { key: 'r1', label: 'R1', color: '#16a34a', kind: 'line', lineStyle: 1 },
      { key: 'p', label: 'P', color: '#FF6D00', kind: 'line' },
      { key: 's1', label: 'S1', color: '#dc2626', kind: 'line', lineStyle: 1 },
      { key: 's2', label: 'S2', color: '#dc2626', kind: 'line', lineStyle: 1 },
      { key: 's3', label: 'S3', color: '#dc2626', kind: 'line', lineStyle: 1 },
    ],
    short: p => `Pivots${p.anchor === 'auto' ? '' : ' ' + (ANCHORS.find(a => a.value === p.anchor)?.label.toLowerCase() ?? '')}`,
    compute: (bars, p, ctx) => calculatePeriodPivots(bars, resolveAnchor(p.anchor, ctx)),
  },
  {
    id: 'adx', name: 'ADX / DMI', category: 'trend', pane: 'osc', premium: true,
    description: 'Force de la tendance (ADX) et direction (+DI / −DI). Tendance établie au-dessus de 25.',
    params: [period(14), { key: 'threshold', label: 'Seuil de tendance', kind: 'int', default: 25, min: 1, max: 100 }],
    outputs: [
      { key: 'diPlus', label: '+DI', color: '#10b981', kind: 'line', lastValue: true },
      { key: 'diMinus', label: '−DI', color: '#ef4444', kind: 'line' },
      { key: 'adx', label: 'ADX', color: '#FF9800', kind: 'line', lineWidth: 2 },
    ],
    levels: p => [{ value: n(p, 'threshold'), color: '#9ca3af', label: String(p.threshold) }],
    short: p => `ADX ${p.period}`,
    compute: (bars, p) => calculateADX(bars, n(p, 'period')),
  },
  {
    id: 'aroon', name: 'Aroon', category: 'trend', pane: 'osc', premium: true,
    description: 'Temps écoulé depuis le plus haut / plus bas : émergence d\'une nouvelle tendance.',
    params: [period(14)],
    outputs: [
      { key: 'up', label: 'Aroon +', color: '#10b981', kind: 'line', lastValue: true },
      { key: 'down', label: 'Aroon −', color: '#ef4444', kind: 'line' },
    ],
    levels: () => [{ value: 50, color: '#9ca3af' }],
    short: p => `Aroon ${p.period}`,
    compute: (bars, p) => calculateAroon(bars, n(p, 'period')),
  },

  // Momentum
  {
    id: 'rsi', name: 'RSI (force relative)', category: 'momentum', pane: 'osc', premium: true,
    description: 'Oscillateur de 0 à 100 : surachat au-dessus du seuil haut, survente sous le seuil bas.',
    params: [period(14),
      { key: 'high', label: 'Seuil de surachat', kind: 'int', default: 70, min: 50, max: 100 },
      { key: 'low', label: 'Seuil de survente', kind: 'int', default: 30, min: 0, max: 50 }],
    outputs: [{ key: 'rsi', label: 'RSI', color: '#9C27B0', kind: 'line', lastValue: true }],
    levels: p => osc([n(p, 'high'), 50, n(p, 'low')]),
    short: p => `RSI ${p.period}`,
    compute: (bars, p) => ({ rsi: calculateRSI(closes(bars), n(p, 'period')) }),
  },
  {
    id: 'macd', name: 'MACD', category: 'momentum', pane: 'osc', premium: true,
    description: 'Écart entre deux moyennes exponentielles, sa ligne de signal et l\'histogramme.',
    params: [
      { key: 'fast', label: 'Moyenne rapide', kind: 'int', default: 12, min: 1, max: 200 },
      { key: 'slow', label: 'Moyenne lente', kind: 'int', default: 26, min: 2, max: 300 },
      { key: 'signal', label: 'Signal', kind: 'int', default: 9, min: 1, max: 100 },
    ],
    outputs: [
      { key: 'histogram', label: 'Histogramme', color: '#16a34a', kind: 'histogram' },
      { key: 'macd', label: 'MACD', color: '#2962FF', kind: 'line', lastValue: true },
      { key: 'signal', label: 'Signal', color: '#FF6D00', kind: 'line' },
    ],
    levels: () => [{ value: 0, color: '#9ca3af' }],
    short: p => `MACD ${p.fast} ${p.slow} ${p.signal}`,
    compute: (bars, p) => {
      // Rapide et lente inversées par erreur : on les remet dans l'ordre
      const fast = Math.min(n(p, 'fast'), n(p, 'slow'));
      const slow = Math.max(n(p, 'fast'), n(p, 'slow'));
      if (fast === slow) return { macd: [], signal: [], histogram: [] };
      const m = calculateMACD(closes(bars), fast, slow, n(p, 'signal'));
      return { macd: m.macd, signal: m.signal, histogram: colorHistogram(m.histogram) };
    },
  },
  {
    id: 'stoch', name: 'Stochastique', category: 'momentum', pane: 'osc', premium: true,
    description: 'Position de la clôture dans le range récent (%K) et sa moyenne (%D).',
    params: [period(14, '%K'), { key: 'smoothK', label: 'Lissage %K', kind: 'int', default: 3, min: 1, max: 50 },
      { key: 'smoothD', label: '%D', kind: 'int', default: 3, min: 1, max: 50 },
      { key: 'high', label: 'Seuil de surachat', kind: 'int', default: 80, min: 50, max: 100 },
      { key: 'low', label: 'Seuil de survente', kind: 'int', default: 20, min: 0, max: 50 }],
    outputs: [
      { key: 'k', label: '%K', color: '#2962FF', kind: 'line', lastValue: true },
      { key: 'd', label: '%D', color: '#FF6D00', kind: 'line' },
    ],
    levels: p => osc([n(p, 'high'), 50, n(p, 'low')]),
    short: p => `Stoch ${p.period} ${p.smoothK} ${p.smoothD}`,
    compute: (bars, p) => calculateStochastic(bars, n(p, 'period'), n(p, 'smoothK'), n(p, 'smoothD')),
  },
  {
    id: 'willr', name: 'Williams %R', category: 'momentum', pane: 'osc', premium: true,
    description: 'Stochastique inversé, de −100 (survente) à 0 (surachat).',
    params: [period(14)],
    outputs: [{ key: 'r', label: '%R', color: '#9C27B0', kind: 'line', lastValue: true }],
    levels: () => osc([-20, -50, -80]),
    short: p => `%R ${p.period}`,
    compute: (bars, p) => ({ r: calculateWilliamsR(bars, n(p, 'period')) }),
  },
  {
    id: 'cci', name: 'CCI', category: 'momentum', pane: 'osc', premium: true,
    description: 'Écart du prix typique à sa moyenne : excès au-delà de ±100.',
    params: [period(20)],
    outputs: [{ key: 'cci', label: 'CCI', color: '#F23645', kind: 'line', lastValue: true }],
    levels: () => osc([100, 0, -100]),
    short: p => `CCI ${p.period}`,
    compute: (bars, p) => ({ cci: calculateCCI(bars, n(p, 'period')) }),
  },
  {
    id: 'roc', name: 'ROC (taux de variation)', category: 'momentum', pane: 'osc', premium: true,
    description: 'Variation en % par rapport à la clôture d\'il y a N séances.',
    params: [period(9)],
    outputs: [{ key: 'roc', label: 'ROC', color: '#00BCD4', kind: 'line', lastValue: true }],
    levels: () => [{ value: 0, color: '#9ca3af' }],
    short: p => `ROC ${p.period}`,
    compute: (bars, p) => ({ roc: calculateROC(closes(bars), n(p, 'period')) }),
  },
  {
    id: 'momentum', name: 'Momentum', category: 'momentum', pane: 'osc', premium: true,
    description: 'Différence entre la clôture et celle d\'il y a N séances (en FCFA).',
    params: [period(10)],
    outputs: [{ key: 'mom', label: 'Momentum', color: '#2962FF', kind: 'line', lastValue: true }],
    levels: () => [{ value: 0, color: '#9ca3af' }],
    short: p => `Mom ${p.period}`,
    compute: (bars, p) => ({ mom: calculateMomentum(closes(bars), n(p, 'period')) }),
  },
  {
    id: 'ao', name: 'Awesome Oscillator', category: 'momentum', pane: 'osc', premium: true,
    description: 'Moyenne 5 − moyenne 34 du prix médian ; vert quand il accélère.',
    params: [
      { key: 'fast', label: 'Rapide', kind: 'int', default: 5, min: 1, max: 100 },
      { key: 'slow', label: 'Lente', kind: 'int', default: 34, min: 2, max: 300 },
    ],
    outputs: [{ key: 'ao', label: 'AO', color: '#16a34a', kind: 'histogram' }],
    short: p => `AO ${p.fast} ${p.slow}`,
    compute: (bars, p) => ({ ao: calculateAwesomeOscillator(bars, Math.min(n(p, 'fast'), n(p, 'slow')), Math.max(n(p, 'fast'), n(p, 'slow'))) }),
  },

  // Volatilité
  {
    id: 'atr', name: 'ATR (amplitude moyenne)', category: 'volatility', pane: 'osc', premium: true,
    description: 'Amplitude réelle moyenne d\'une séance, en FCFA (lissage de Wilder).',
    params: [period(14)],
    outputs: [{ key: 'atr', label: 'ATR', color: '#FF9800', kind: 'line', lastValue: true }],
    short: p => `ATR ${p.period}`,
    compute: (bars, p) => ({ atr: calculateATR(bars, n(p, 'period')) }),
  },
  {
    id: 'bbpb', name: 'Bollinger %B', category: 'volatility', pane: 'osc', premium: true,
    description: 'Position du cours dans les bandes : 1 = bande haute, 0 = bande basse.',
    params: [period(20), { key: 'mult', label: 'Écarts-types', kind: 'float', default: 2, min: 0.5, max: 5, step: 0.1 }],
    outputs: [{ key: 'pb', label: '%B', color: '#2962FF', kind: 'line', lastValue: true }],
    levels: () => osc([1, 0.5, 0]),
    short: p => `%B ${p.period} ${p.mult}`,
    compute: (bars, p) => ({ pb: calculateBollingerExtras(closes(bars), n(p, 'period'), n(p, 'mult')).percentB }),
  },
  {
    id: 'bbw', name: 'Largeur des bandes de Bollinger', category: 'volatility', pane: 'osc', premium: true,
    description: 'Écart entre les bandes en % de la moyenne : un resserrement précède souvent un mouvement.',
    params: [period(20), { key: 'mult', label: 'Écarts-types', kind: 'float', default: 2, min: 0.5, max: 5, step: 0.1 }],
    outputs: [{ key: 'bw', label: 'Largeur (%)', color: '#FF6D00', kind: 'line', lastValue: true }],
    short: p => `BBW ${p.period} ${p.mult}`,
    compute: (bars, p) => ({ bw: calculateBollingerExtras(closes(bars), n(p, 'period'), n(p, 'mult')).bandwidth }),
  },
  {
    id: 'hv', name: 'Volatilité historique', category: 'volatility', pane: 'osc', premium: true,
    description: 'Écart-type annualisé des rendements, en %. BRVM : annualisé sur 250 séances.',
    params: [period(20), { key: 'sessions', label: 'Séances par an', kind: 'int', default: 250, min: 50, max: 366, hint: 'BRVM : environ 250' }],
    outputs: [{ key: 'hv', label: 'Volatilité (%)', color: '#9C27B0', kind: 'line', lastValue: true }],
    short: p => `VH ${p.period}`,
    compute: (bars, p) => ({ hv: calculateHistoricalVolatility(closes(bars), n(p, 'period'), n(p, 'sessions')) }),
  },

  // Volume
  {
    id: 'volma', name: 'Volume moyen', category: 'volume', pane: 'volume', premium: false, allSessions: true,
    description: 'Moyenne du volume, séances sans échange comprises : le niveau réel de liquidité.',
    params: [period(20)],
    outputs: [{ key: 'ma', label: 'Volume moyen', color: '#FF6D00', kind: 'line', lineWidth: 2 }],
    short: p => `Vol moyen ${p.period}`,
    compute: (bars, p) => ({ ma: calculateVolumeMA(bars, n(p, 'period')) }),
  },
  {
    id: 'vwap', name: 'VWAP', category: 'volume', pane: 'price', premium: true,
    description: 'Prix moyen pondéré par les volumes, remis à zéro à chaque période (mois par défaut en journalier).',
    params: [{ key: 'anchor', label: 'Remise à zéro', kind: 'select', default: 'auto', options: ANCHORS }],
    outputs: [{ key: 'vwap', label: 'VWAP', color: '#E91E63', kind: 'line', lineWidth: 2 }],
    short: () => 'VWAP',
    compute: (bars, p, ctx) => ({ vwap: calculateAnchoredVWAP(bars, resolveAnchor(p.anchor, ctx)) }),
  },
  {
    id: 'obv', name: 'OBV (volume cumulé)', category: 'volume', pane: 'osc', premium: true,
    description: 'Volume ajouté les jours de hausse, retranché les jours de baisse.',
    params: [],
    outputs: [{ key: 'obv', label: 'OBV', color: '#2962FF', kind: 'line', lastValue: true }],
    short: () => 'OBV',
    compute: bars => ({ obv: calculateOBV(bars.map(b => ({ time: b.time, close: b.close, volume: b.volume ?? 0 }))) }),
  },
  {
    id: 'mfi', name: 'MFI (flux monétaire)', category: 'volume', pane: 'osc', premium: true,
    description: 'RSI pondéré par le volume : surachat au-dessus de 80, survente sous 20.',
    params: [period(14),
      { key: 'high', label: 'Seuil de surachat', kind: 'int', default: 80, min: 50, max: 100 },
      { key: 'low', label: 'Seuil de survente', kind: 'int', default: 20, min: 0, max: 50 }],
    outputs: [{ key: 'mfi', label: 'MFI', color: '#4CAF50', kind: 'line', lastValue: true }],
    levels: p => osc([n(p, 'high'), 50, n(p, 'low')]),
    short: p => `MFI ${p.period}`,
    compute: (bars, p) => ({ mfi: calculateMFI(bars.map(b => ({ ...b, volume: b.volume ?? 0 })), n(p, 'period')) }),
  },
  {
    id: 'cmf', name: 'Chaikin Money Flow', category: 'volume', pane: 'osc', premium: true,
    description: 'Pression acheteuse (> 0) ou vendeuse (< 0) sur N séances.',
    params: [period(20)],
    outputs: [{ key: 'cmf', label: 'CMF', color: '#16a34a', kind: 'line', lastValue: true }],
    levels: () => [{ value: 0, color: '#9ca3af' }],
    short: p => `CMF ${p.period}`,
    compute: (bars, p) => ({ cmf: calculateCMF(bars, n(p, 'period')) }),
  },
  {
    id: 'ad', name: 'Accumulation / Distribution', category: 'volume', pane: 'osc', premium: true,
    description: 'Cumul du volume pondéré par la position de la clôture dans la séance.',
    params: [],
    outputs: [{ key: 'ad', label: 'A/D', color: '#2962FF', kind: 'line', lastValue: true }],
    short: () => 'A/D',
    compute: bars => ({ ad: calculateAccumulationDistribution(bars) }),
  },

  // Spécial BRVM
  {
    id: 'brvmlimits', name: 'Seuils de variation BRVM', category: 'brvm', pane: 'price', premium: false, allSessions: true,
    description: 'Cours plafond et plancher de chaque séance : ± 7,5 % de la clôture de la veille (règle BRVM).',
    params: [{ key: 'percent', label: 'Seuil (%)', kind: 'float', default: 7.5, min: 1, max: 20, step: 0.5, hint: 'BRVM : 7,5 %' }],
    outputs: [
      { key: 'upper', label: 'Plafond', color: '#16a34a', kind: 'line', lineStyle: 2 },
      { key: 'lower', label: 'Plancher', color: '#dc2626', kind: 'line', lineStyle: 2 },
    ],
    short: p => `Seuils ± ${p.percent} %`,
    compute: (bars, p) => calculatePriceLimits(bars, n(p, 'percent')),
  },
  {
    id: 'liquidity', name: 'Liquidité du titre', category: 'brvm', pane: 'osc', premium: false, allSessions: true,
    description: 'Part des N dernières séances où le titre a réellement été échangé (%).',
    params: [period(20)],
    outputs: [{ key: 'liq', label: 'Séances échangées (%)', color: '#0B375C', kind: 'line', lastValue: true }],
    levels: () => [{ value: 50, color: '#9ca3af', label: '50' }],
    short: p => `Liquidité ${p.period}`,
    compute: (bars, p) => ({ liq: calculateLiquidity(bars, n(p, 'period')) }),
  },
  {
    id: 'tradedvalue', name: 'Valeur échangée (FCFA)', category: 'brvm', pane: 'osc', premium: false, allSessions: true,
    description: 'Montant échangé par séance (cours × titres) et sa moyenne : plus parlant que le nombre de titres.',
    params: [period(20, 'Moyenne')],
    outputs: [
      { key: 'value', label: 'Valeur échangée', color: '#16a34a', kind: 'histogram' },
      { key: 'ma', label: 'Moyenne', color: '#FF6D00', kind: 'line', lastValue: true },
    ],
    short: p => `Valeur échangée ${p.period}`,
    compute: (bars, p) => {
      const value = calculateTradedValue(bars);
      return { value, ma: calculateSMA(value.map(v => ({ time: v.time, close: v.value ?? 0 })), n(p, 'period')) };
    },
  },
];

export const INDICATOR_BY_ID: Record<string, IndicatorDef> = Object.fromEntries(INDICATORS.map(d => [d.id, d]));

/** Identifiants affichés dans le panneau inférieur (oscillateurs) */
export const OSCILLATOR_IDS = INDICATORS.filter(d => d.pane === 'osc').map(d => d.id);

export const defaultParams = (def: IndicatorDef): IndicatorParams =>
  Object.fromEntries(def.params.map(p => [p.key, p.default]));

/** Paramètres d'un indicateur : réglages de l'utilisateur bornés et complétés par les valeurs par défaut */
export function resolveParams(def: IndicatorDef, saved?: IndicatorParams): IndicatorParams {
  const out = defaultParams(def);
  if (!saved) return out;
  for (const p of def.params) {
    const v = saved[p.key];
    if (v === undefined || v === null || v === '') continue;
    if (p.kind === 'select') {
      if (p.options?.some(o => o.value === v)) out[p.key] = v;
      continue;
    }
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    const clamped = Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, num));
    out[p.key] = p.kind === 'int' ? Math.round(clamped) : clamped;
  }
  return out;
}

/** Écart médian entre barres, en jours (≈ 1 en journalier, 7 en hebdomadaire…) */
export function medianBarDays(times: (string | number)[]): number {
  const toMs = (t: string | number) => (typeof t === 'number' ? t * 1000 : Date.parse(String(t).slice(0, 10) + 'T00:00:00Z'));
  const gaps: number[] = [];
  for (let i = Math.max(1, times.length - 30); i < times.length; i++) gaps.push((toMs(times[i]) - toMs(times[i - 1])) / 86_400_000);
  if (!gaps.length) return 1;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * Calcule un indicateur. `skipIdle` : les séances sans échange sont retirées avant le calcul
 * (sauf pour les indicateurs qui mesurent justement la liquidité).
 */
export function computeIndicator(
  def: IndicatorDef,
  bars: Bar[],
  params: IndicatorParams,
  opts: { skipIdle: boolean; isIntraday: boolean },
): Record<string, IndicatorPoint[]> {
  const input = opts.skipIdle && !def.allSessions ? withoutIdleSessions(bars) : bars;
  if (input.length === 0) return {};
  try {
    return def.compute(input, params, { isIntraday: opts.isIntraday, barDays: medianBarDays(input.map(b => b.time)) });
  } catch (e) {
    console.warn(`[indicateur ${def.id}]`, e);
    return {};
  }
}
