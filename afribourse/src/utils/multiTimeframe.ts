/**
 * Lecture multi-horizons (court, moyen, long terme) d'un titre : tendance, momentum, position dans
 * la fourchette récente, volatilité et liquidité par horizon, puis une synthèse rédigée.
 *
 * Règles volontairement simples et explicables (affichées à l'utilisateur) :
 * - tendance : cours au-dessus de sa moyenne de tendance ET moyenne orientée à la hausse → haussière
 *   (symétrique en baisse), sinon neutre ;
 * - momentum : RSI 14 de l'horizon (surachat ≥ 70, survente ≤ 30) ;
 * - BRVM : séances sans échange ignorées dans les calculs (option du graphique), liquidité mesurée
 *   sur toutes les séances, volatilité annualisée sur 250 séances / 52 semaines / 12 mois.
 * Lecture technique éducative, pas une recommandation.
 */
import type { OHLCVData } from '../types/chart.types';
import { applyResolution, type CandleResolution } from './chartDataAdapter';
import { calculateSMA, calculateRSI } from './indicators';
import { calculateHistoricalVolatility, isIdleSession, withoutIdleSessions } from './indicatorsExtra';

export interface HorizonConfig {
  id: 'daily' | 'weekly' | 'monthly';
  label: string;
  name: string;
  resolution: CandleResolution;
  /** Nombre de bougies affichées */
  window: number;
  windowLabel: string;
  maPeriod: number;
  maLabel: string;
  /** Bougies par an (annualisation de la volatilité) */
  perYear: number;
  /** Bougies d'écart pour mesurer la pente de la moyenne */
  slopeLookback: number;
}

export const HORIZONS: HorizonConfig[] = [
  { id: 'daily', label: '1J', name: 'Court terme', resolution: 'daily', window: 90, windowLabel: '3 derniers mois', maPeriod: 50, maLabel: 'MM 50 jours', perYear: 250, slopeLookback: 10 },
  { id: 'weekly', label: '1S', name: 'Moyen terme', resolution: 'weekly', window: 52, windowLabel: '12 derniers mois', maPeriod: 20, maLabel: 'MM 20 semaines', perYear: 52, slopeLookback: 4 },
  { id: 'monthly', label: '1M', name: 'Long terme', resolution: 'monthly', window: 36, windowLabel: '3 dernières années', maPeriod: 12, maLabel: 'MM 12 mois', perYear: 12, slopeLookback: 3 },
];

export type Trend = 'up' | 'down' | 'flat';
export type RsiZone = 'overbought' | 'oversold' | 'neutral';

export interface HorizonAnalysis {
  config: HorizonConfig;
  /** Bougies de la fenêtre affichée */
  closes: number[];
  /** Moyenne de tendance alignée sur `closes` (null avant qu'elle n'existe) */
  maLine: (number | null)[];
  last: number;
  changePct: number;
  high: number;
  low: number;
  /** Position du cours dans la fourchette de la fenêtre : 0 = plus bas, 1 = plus haut */
  rangePos: number;
  ma: number | null;
  /** Variation de la moyenne sur `slopeLookback` bougies (%) */
  maSlopePct: number | null;
  /** Écart du cours à sa moyenne (%) */
  distToMaPct: number | null;
  trend: Trend;
  rsi: number | null;
  rsiZone: RsiZone;
  /** Volatilité historique annualisée (%) */
  volatility: number | null;
  /** Part des bougies de la fenêtre avec au moins un échange (%) */
  liquidity: number;
  bars: number;
}

const SLOPE_EPS = 0.1; // % : en deçà, la moyenne est considérée plate

export function trendOf(last: number, ma: number | null, slope: number | null): Trend {
  if (ma === null || slope === null) return 'flat';
  if (last > ma && slope > SLOPE_EPS) return 'up';
  if (last < ma && slope < -SLOPE_EPS) return 'down';
  return 'flat';
}

export const rsiZoneOf = (rsi: number | null): RsiZone =>
  rsi === null ? 'neutral' : rsi >= 70 ? 'overbought' : rsi <= 30 ? 'oversold' : 'neutral';

export function analyzeHorizon(data: OHLCVData[], config: HorizonConfig, skipIdle = true): HorizonAnalysis | null {
  // Les moyennes et le RSI ignorent les séances sans échange (option BRVM) ; la liquidité les compte
  const calcInput = skipIdle ? withoutIdleSessions(data) : data;
  const series = applyResolution(calcInput, config.resolution);
  const rawSeries = applyResolution(data, config.resolution);
  if (series.length < 3) return null;

  const windowBars = series.slice(-config.window);
  const closes = windowBars.map(b => b.close);
  const last = closes[closes.length - 1];
  const first = closes[0];
  const high = Math.max(...windowBars.map(b => b.high));
  const low = Math.min(...windowBars.map(b => b.low));

  const closeSeries = series.map(b => ({ time: b.time, close: b.close }));
  const maPoints = calculateSMA(closeSeries, config.maPeriod);
  const maByTime = new Map(maPoints.map(p => [String(p.time), p.value]));
  const maLine = windowBars.map(b => maByTime.get(String(b.time)) ?? null);
  const ma = maPoints.length ? maPoints[maPoints.length - 1].value : null;
  const maBefore = maPoints.length > config.slopeLookback ? maPoints[maPoints.length - 1 - config.slopeLookback].value : null;
  const maSlopePct = ma !== null && maBefore ? ((ma / maBefore) - 1) * 100 : null;

  const rsiPoints = calculateRSI(closeSeries, 14);
  const rsi = rsiPoints.length ? rsiPoints[rsiPoints.length - 1].value : null;

  const hv = calculateHistoricalVolatility(closeSeries, Math.min(20, Math.max(5, series.length - 2)), config.perYear);

  // Liquidité : bougies de la fenêtre (sur la série brute) où il y a eu des échanges
  const rawWindow = rawSeries.slice(-config.window);
  const traded = rawWindow.filter((b, i) => !isIdleSession(b, rawWindow[i - 1])).length;

  return {
    config,
    closes,
    maLine,
    last,
    changePct: first ? ((last / first) - 1) * 100 : 0,
    high,
    low,
    rangePos: high > low ? (last - low) / (high - low) : 0.5,
    ma,
    maSlopePct,
    distToMaPct: ma ? ((last / ma) - 1) * 100 : null,
    trend: trendOf(last, ma, maSlopePct),
    rsi,
    rsiZone: rsiZoneOf(rsi),
    volatility: hv.length ? hv[hv.length - 1].value : null,
    liquidity: rawWindow.length ? (traded / rawWindow.length) * 100 : 0,
    bars: windowBars.length,
  };
}

// ─── Synthèse ────────────────────────────────────────────────────────────────

export type ReadingTone = 'bullish' | 'bearish' | 'pullback' | 'rebound' | 'mixed' | 'range';

export interface MtfReading {
  tone: ReadingTone;
  title: string;
  text: string;
  /** Remarques complémentaires (surachat, liquidité…) */
  notes: string[];
}

const fmtPrice = (v: number) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: v < 100 ? 2 : 0 }).format(v)} FCFA`;
const fmtPct = (v: number, d = 0) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(v)} %`;

export function readMultiTimeframe(analyses: HorizonAnalysis[]): MtfReading | null {
  if (analyses.length === 0) return null;
  const by = (id: HorizonConfig['id']) => analyses.find(a => a.config.id === id) ?? null;
  const short = by('daily');
  const medium = by('weekly');
  const long = by('monthly') ?? medium;
  const trends = analyses.map(a => a.trend);
  const notes: string[] = [];

  if (short && short.rsiZone === 'overbought') notes.push(`RSI court terme en surachat (${Math.round(short.rsi!)}) : le mouvement récent est tendu, un essoufflement est fréquent.`);
  if (short && short.rsiZone === 'oversold') notes.push(`RSI court terme en survente (${Math.round(short.rsi!)}) : la baisse récente est excessive, un rebond technique est fréquent.`);
  if (short && short.liquidity < 50) notes.push(`Titre peu liquide : échanges sur ${fmtPct(short.liquidity)} des séances des 3 derniers mois. Les signaux techniques y sont moins fiables et les écarts de cours plus brusques.`);

  const levelOf = (a: HorizonAnalysis | null) => (a?.ma ? `${a.config.maLabel} à ${fmtPrice(a.ma)}` : null);

  if (trends.every(t => t === 'up')) {
    const lvl = levelOf(short);
    return { tone: 'bullish', title: 'Tendance haussière sur les trois horizons', text: `Le cours est au-dessus de ses moyennes de tendance et celles-ci montent, du court au long terme.${lvl ? ` Premier support à surveiller : ${lvl}.` : ''}`, notes };
  }
  if (trends.every(t => t === 'down')) {
    const lvl = levelOf(short);
    return { tone: 'bearish', title: 'Tendance baissière sur les trois horizons', text: `Le cours est sous ses moyennes de tendance et celles-ci baissent sur tous les horizons.${lvl ? ` Première résistance : ${lvl}.` : ''}`, notes };
  }
  const longUp = long?.trend === 'up' && (medium?.trend ?? 'up') !== 'down';
  const longDown = long?.trend === 'down' && (medium?.trend ?? 'down') !== 'up';
  if (longUp && short && short.trend !== 'up') {
    const lvl = levelOf(medium);
    return { tone: 'pullback', title: 'Repli de court terme dans une tendance de fond haussière', text: `Le moyen et le long terme restent orientés à la hausse ; le court terme corrige.${lvl ? ` Niveau clé : ${lvl}, tant qu'il tient la tendance de fond est préservée.` : ''}`, notes };
  }
  if (longDown && short && short.trend !== 'down') {
    const lvl = levelOf(medium);
    return { tone: 'rebound', title: 'Rebond dans une tendance de fond baissière', text: `Le court terme se redresse mais le moyen et le long terme restent baissiers.${lvl ? ` Résistance à franchir : ${lvl}.` : ''}`, notes };
  }
  // Court et moyen terme alignés, long terme sans direction
  if (short && medium && long && long !== medium && long.trend === 'flat' && short.trend === medium.trend && short.trend !== 'flat') {
    const longChange = `${long.changePct >= 0 ? '+' : '−'}${fmtPct(Math.abs(long.changePct))} sur ${long.config.windowLabel}`;
    return short.trend === 'down'
      ? { tone: 'pullback', title: 'Correction de court et moyen terme', text: `Le court et le moyen terme sont baissiers ; à long terme, le titre n'a pas de direction nette (${longChange}).${levelOf(long) ? ` Niveau de long terme : ${levelOf(long)}.` : ''}`, notes }
      : { tone: 'rebound', title: 'Reprise de court et moyen terme', text: `Le court et le moyen terme sont haussiers ; à long terme, le titre n'a pas encore de direction nette (${longChange}).${levelOf(long) ? ` Niveau de long terme : ${levelOf(long)}.` : ''}`, notes };
  }
  if (trends.every(t => t === 'flat') && short) {
    return { tone: 'range', title: 'Pas de tendance marquée', text: `Le titre évolue sans direction nette, entre ${fmtPrice(short.low)} et ${fmtPrice(short.high)} sur les 3 derniers mois.`, notes };
  }
  return { tone: 'mixed', title: 'Horizons divergents', text: 'Les tendances ne sont pas alignées d\'un horizon à l\'autre : le signal est faible, mieux vaut attendre une confirmation.', notes };
}
