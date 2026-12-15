/**
 * Cours et liquidité pour SIMBA.
 *
 *  - getPriceHistory : évolution du cours d'un titre ou d'un indice BRVM — performances sur toutes
 *    les périodes, comparaison au BRVM Composite, plus haut / plus bas sur 52 semaines (avec dates),
 *    volatilité, plus forte baisse sur un an, moyennes mobiles, années civiles, série de cours.
 *  - getLiquidity : volumes et valeurs échangés par séance, séances sans échange, rotation du
 *    capital, rang de liquidité ; ou classement de toutes les valeurs.
 *  - getTopPerformers : meilleures / pires performances, mêmes chiffres que la page Marchés.
 *
 * Règles communes avec la page Marchés (getScreenerSeries) : cours ajustés des fractionnements
 * vérifiés, séances de week-end écartées, performance = cours actuel contre la dernière clôture
 * connue à la date de début, « N/D » quand l'historique ne couvre pas la période. Performances
 * hors dividendes.
 *
 * Données vérifiées le 15/12/2026 : 251 séances sur 12 mois, une ligne par séance pour presque
 * tous les titres (volume nul les jours sans échange) ; historique du BRVM Composite disponible
 * depuis le 16/02/2026 seulement.
 */

import { prisma } from '../config/database';
import { adjustHistoryRows, getSplitsFor } from '../services/splitAdjust.service';
import { getScreenerSeries } from '../services/stock.service.prisma';
import { perfSince, sessionsOnly, spanStart, type DatedClose, type PerfSpan } from '../utils/periodPerf';
import { rsiLast, smaLast } from '../utils/technicals';
import { fmtDec, fmtFCFA, fmtInt, fmtLargeFCFA, marketCapFCFA } from './format';

const DAY = 86_400_000;
const TTL_MS = 10 * 60 * 1000;

// ─── Périodes et formats ──────────────────────────────────────────────────────

export const PRICE_PERIODS = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'MAX'] as const;
export type PricePeriod = (typeof PRICE_PERIODS)[number];

export const PERIOD_LABEL: Record<PricePeriod, string> = {
  '1W': '1 semaine', '1M': '1 mois', '3M': '3 mois', '6M': '6 mois', YTD: 'depuis le 1er janvier',
  '1Y': '1 an', '3Y': '3 ans', '5Y': '5 ans', MAX: "depuis le début de l'historique",
};
const SUMMARY_PERIODS: Exclude<PricePeriod, 'MAX'>[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'];

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const signed = (v: number, digits = 2) => `${v < 0 ? '-' : '+'}${fmtDec(Math.abs(v), digits)}`;
const pct = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? 'N/D' : `${signed(v, digits)} %`);
const change = (from: number, to: number) => Math.round((to / from - 1) * 10_000) / 100;
const squash = (s: string) => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

function yearsBack(now: Date, n: number): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d;
}

/** Date de début d'une période : celles de la page Marchés, plus 3 ans, 5 ans et tout l'historique. */
function startOf(p: PricePeriod, now: Date, first: Date | null): Date | null {
  if (p === '3Y') return yearsBack(now, 3);
  if (p === '5Y') return yearsBack(now, 5);
  if (p === 'MAX') return first;
  return spanStart(p as PerfSpan, now);
}

// ─── Séries de cours (titre ou indice) ────────────────────────────────────────

interface PriceSeries {
  kind: 'stock' | 'index';
  symbol: string;
  name: string;
  rows: DatedClose[];       // séances triées, cours ajustés des fractionnements
  current: number | null;   // cours actuel (ou valeur actuelle de l'indice)
  currentDate: string;
}

let indexCache: { at: number; list: { name: string; value: number; date: Date }[] } | null = null;

async function indexList() {
  if (indexCache && Date.now() - indexCache.at < TTL_MS) return indexCache.list;
  const list = (await prisma.marketIndex.findMany({ select: { index_name: true, index_value: true, date: true } }))
    .map((i) => ({ name: i.index_name, value: i.index_value, date: i.date }));
  indexCache = { at: Date.now(), list };
  return list;
}

// « BRVMC », « composite », « BRVM 30 », « prestige »… → nom exact de l'indice en base
const INDEX_ALIASES: Record<string, string> = { BRVMC: 'BRVMCOMPOSITE', COMPOSITE: 'BRVMCOMPOSITE', BRVM: 'BRVMCOMPOSITE', MARCHE: 'BRVMCOMPOSITE' };

async function findIndex(symbol: string) {
  const s = squash(symbol);
  const target = INDEX_ALIASES[s] ?? s;
  return (await indexList()).find((i) => squash(i.name) === target || squash(i.name) === `BRVM${target}`) ?? null;
}

async function loadIndexSeries(name: string, value: number | null, valueDate: Date | null): Promise<PriceSeries> {
  const raw = await prisma.marketIndexHistory.findMany({
    where: { index_name: name, close: { gt: 0 } },
    orderBy: { date: 'asc' },
    select: { date: true, close: true },
  });
  const rows = sessionsOnly(raw);
  const last = rows[rows.length - 1];
  const useLive = value != null && value > 0 && valueDate != null && (!last || valueDate >= last.date);
  return {
    kind: 'index',
    symbol: name,
    name,
    rows,
    current: useLive ? value : last?.close ?? null,
    currentDate: useLive ? isoDay(valueDate!) : last ? isoDay(last.date) : isoDay(new Date()),
  };
}

let compositeCache: { at: number; series: PriceSeries | null } | null = null;

async function compositeSeries(): Promise<PriceSeries | null> {
  if (compositeCache && Date.now() - compositeCache.at < TTL_MS) return compositeCache.series;
  const idx = await findIndex('BRVM COMPOSITE');
  const series = idx ? await loadIndexSeries(idx.name, idx.value, idx.date) : null;
  compositeCache = { at: Date.now(), series: series && series.rows.length ? series : null };
  return compositeCache.series;
}

async function loadSeries(symbol: string): Promise<PriceSeries | { error: string }> {
  const sym = String(symbol ?? '').toUpperCase().trim();
  if (!sym) return { error: 'Symbole manquant.' };
  const stock = await prisma.stock.findFirst({
    where: { symbol: sym, is_active: true },
    select: { symbol: true, company_name: true, current_price: true },
  });
  if (stock) {
    const raw = await prisma.stockHistory.findMany({
      where: { stock_ticker: sym, close: { gt: 0 } },
      orderBy: { date: 'asc' },
      select: { stock_ticker: true, date: true, close: true },
    });
    const rows = sessionsOnly(await adjustHistoryRows(raw)).map((r) => ({ date: r.date, close: r.close }));
    return {
      kind: 'stock',
      symbol: sym,
      name: stock.company_name,
      rows,
      current: stock.current_price > 0 ? stock.current_price : rows[rows.length - 1]?.close ?? null,
      currentDate: isoDay(new Date()),
    };
  }
  const idx = await findIndex(sym);
  if (!idx) return { error: `Titre ou indice "${sym}" introuvable sur la BRVM.` };
  return loadIndexSeries(idx.name, idx.value, idx.date);
}

/** Clôtures des séances depuis `start` (exclu), le cours actuel remplaçant ou complétant la dernière séance. */
function pointsSince(s: PriceSeries, start: Date): { date: string; close: number }[] {
  const pts = s.rows.filter((r) => r.date >= start).map((r) => ({ date: isoDay(r.date), close: r.close }));
  if (s.current != null) {
    const last = pts[pts.length - 1];
    if (last && last.date === s.currentDate) last.close = s.current;
    else pts.push({ date: s.currentDate, close: s.current });
  }
  return pts;
}

/** Volatilité annualisée (écart-type des variations quotidiennes × √252), en %. */
function volatility(closes: number[]): number | null {
  if (closes.length < 61) return null;
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0 && closes[i] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  const mean = r.reduce((t, x) => t + x, 0) / r.length;
  const variance = r.reduce((t, x) => t + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.round(Math.sqrt(variance) * Math.sqrt(252) * 1000) / 10;
}

/** Plus forte baisse d'un plus haut à un plus bas ultérieur. */
function maxDrawdown(pts: { date: string; close: number }[]) {
  if (pts.length < 2) return null;
  let peak = pts[0];
  let worst = { dd: 0, peak: pts[0], trough: pts[0] };
  for (const p of pts) {
    if (p.close > peak.close) peak = p;
    const dd = p.close / peak.close - 1;
    if (dd < worst.dd) worst = { dd, peak, trough: p };
  }
  return worst.dd < 0 ? { pct: Math.round(worst.dd * 10_000) / 100, peak: worst.peak.date, trough: worst.trough.date } : null;
}

type Granularity = 'day' | 'week' | 'month' | 'quarter' | 'half' | 'year';

function granularityFor(start: Date, now: Date): Granularity {
  const days = (now.getTime() - start.getTime()) / DAY;
  if (days <= 10) return 'day';
  if (days <= 100) return 'week';
  if (days <= 400) return 'month';
  if (days <= 1200) return 'quarter';
  if (days <= 2000) return 'half';
  return 'year';
}

function bucketOf(d: Date, g: Granularity): string {
  switch (g) {
    case 'day': return isoDay(d);
    case 'week': return isoDay(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY)); // lundi de la semaine
    case 'month': return isoDay(d).slice(0, 7);
    case 'quarter': return `${d.getUTCFullYear()}-T${Math.floor(d.getUTCMonth() / 3) + 1}`;
    case 'half': return `${d.getUTCFullYear()}-S${d.getUTCMonth() < 6 ? 1 : 2}`;
    case 'year': return String(d.getUTCFullYear());
  }
}

/** Série compacte depuis `start` : clôture de référence, dernière séance de chaque semaine / mois / trimestre…, cours actuel. */
function compactSeries(s: PriceSeries, start: Date, now: Date): { date: string; value: number }[] {
  if (!s.rows.length) return [];
  let base: DatedClose | null = null;
  for (const r of s.rows) { if (r.date.getTime() <= start.getTime() + DAY - 1) base = r; else break; }
  const from = base ?? s.rows[0];
  const g = granularityFor(start, now);
  const lastOfBucket = new Map<string, DatedClose>();
  for (const r of s.rows) if (r.date > from.date) lastOfBucket.set(bucketOf(r.date, g), r);
  const pts = [from, ...lastOfBucket.values()].map((r) => ({ date: isoDay(r.date), value: r.close }));
  if (s.current != null) {
    const last = pts[pts.length - 1];
    if (last.date === s.currentDate) last.value = s.current;
    else if (last.value !== s.current) pts.push({ date: s.currentDate, value: s.current });
  }
  if (pts.length <= 20) return pts;
  const step = (pts.length - 1) / 19;
  return Array.from({ length: 20 }, (_, i) => pts[Math.round(i * step)]);
}

// ─── Évolution du cours : données brutes (utilisées aussi par le jeu d'évaluation) ──

export interface PriceHistoryData {
  kind: 'stock' | 'index';
  symbol: string;
  name: string;
  current: number | null;
  currentDate: string;
  firstDate: string | null;
  /** Performances en % (null = historique insuffisant) */
  perf: Record<Exclude<PricePeriod, 'MAX'>, number | null>;
  /** BRVM Composite sur les mêmes périodes (null pour un indice ou sans historique) */
  composite: Record<Exclude<PricePeriod, 'MAX'>, number | null> | null;
  compositeFirstDate: string | null;
  /** Titre et Composite depuis le début de l'historique du Composite (quand 1 an n'est pas couvert) */
  sinceCompositeStart: { date: string; stock: number | null; composite: number | null } | null;
  high52: { value: number; date: string } | null;
  low52: { value: number; date: string } | null;
  volatility1y: number | null;
  drawdown1y: { pct: number; peak: string; trough: string } | null;
  ma50: number | null;
  ma200: number | null;
  rsi14: number | null;
  calendarYears: { year: number; perf: number }[];
  focus: { label: string; perf: number | null; series: { date: string; value: number }[] } | null;
  splits: { ex_date: string; type: string; parity: string | null; ratio: number }[];
}

export async function priceHistoryData(args: { symbol: string; period?: string | null; since?: string | null }): Promise<PriceHistoryData | { error: string }> {
  const s = await loadSeries(args.symbol);
  if ('error' in s) return s;
  if (!s.rows.length) return { error: `Pas d'historique de cours pour "${s.symbol}".` };

  const now = new Date();
  const first = s.rows[0].date;
  const perf = Object.fromEntries(SUMMARY_PERIODS.map((p) => [p, perfSince(s.rows, s.current, startOf(p, now, first)!)])) as PriceHistoryData['perf'];

  const comp = s.kind === 'stock' ? await compositeSeries() : null;
  const composite = comp
    ? Object.fromEntries(SUMMARY_PERIODS.map((p) => [p, perfSince(comp.rows, comp.current, startOf(p, now, first)!)])) as PriceHistoryData['composite']
    : null;
  const compStart = comp?.rows[0]?.date ?? null;
  const sinceCompositeStart = comp && compStart && composite && (composite['1Y'] == null || composite.YTD == null)
    ? { date: isoDay(compStart), stock: perfSince(s.rows, s.current, compStart), composite: perfSince(comp.rows, comp.current, compStart) }
    : null;

  // 52 semaines, volatilité et plus forte baisse : séances des 12 derniers mois + cours actuel (règle du screener)
  const year = pointsSince(s, spanStart('1Y', now));
  const high = year.reduce<typeof year[number] | null>((m, p) => (!m || p.close > m.close ? p : m), null);
  const low = year.reduce<typeof year[number] | null>((m, p) => (!m || p.close < m.close ? p : m), null);

  // Moyennes mobiles et RSI : toutes les clôtures + cours actuel (comme computeTechnicals)
  const closes = s.rows.map((r) => r.close);
  if (s.current != null) {
    if (isoDay(s.rows[s.rows.length - 1].date) === s.currentDate) closes[closes.length - 1] = s.current;
    else closes.push(s.current);
  }
  const rsi = rsiLast(closes, 14);

  // Années civiles complètes (5 dernières) : clôture de fin d'année contre celle de l'année précédente
  const closeAtOrBefore = (d: Date) => {
    let found: DatedClose | null = null;
    for (const r of s.rows) { if (r.date.getTime() <= d.getTime()) found = r; else break; }
    return found && d.getTime() - found.date.getTime() <= 15 * DAY ? found : null;
  };
  const calendarYears: PriceHistoryData['calendarYears'] = [];
  for (let y = now.getUTCFullYear() - 5; y < now.getUTCFullYear(); y++) {
    const b = closeAtOrBefore(new Date(Date.UTC(y - 1, 11, 31)));
    const e = closeAtOrBefore(new Date(Date.UTC(y, 11, 31)));
    if (b && e && b !== e) calendarYears.push({ year: y, perf: change(b.close, e.close) });
  }

  // Période détaillée (série de cours) : période nommée ou date de début personnalisée
  let focus: PriceHistoryData['focus'] = null;
  const since = args.since && /^\d{4}-\d{2}-\d{2}$/.test(args.since) ? new Date(`${args.since}T00:00:00Z`) : null;
  const period = PRICE_PERIODS.includes(args.period as PricePeriod) ? (args.period as PricePeriod) : null;
  if (since && !Number.isNaN(since.getTime()) && since < now) {
    focus = { label: `depuis le ${args.since}`, perf: perfSince(s.rows, s.current, since), series: compactSeries(s, since, now) };
  } else if (period) {
    const start = startOf(period, now, first)!;
    focus = { label: PERIOD_LABEL[period], perf: period === 'MAX' ? perfSince(s.rows, s.current, first) : perf[period], series: compactSeries(s, start, now) };
  }

  const fiveYears = isoDay(yearsBack(now, 5));
  const splits = s.kind === 'stock' ? (await getSplitsFor(s.symbol)).filter((x) => x.ex_date >= fiveYears) : [];

  return {
    kind: s.kind,
    symbol: s.symbol,
    name: s.name,
    current: s.current,
    currentDate: s.currentDate,
    firstDate: isoDay(first),
    perf,
    composite,
    compositeFirstDate: compStart ? isoDay(compStart) : null,
    sinceCompositeStart,
    high52: high ? { value: high.close, date: high.date } : null,
    low52: low ? { value: low.close, date: low.date } : null,
    volatility1y: volatility(year.map((p) => p.close)),
    drawdown1y: maxDrawdown(year),
    ma50: smaLast(closes, 50),
    ma200: smaLast(closes, 200),
    rsi14: rsi != null ? Math.round(rsi * 10) / 10 : null,
    calendarYears,
    focus,
    splits,
  };
}

const SPLIT_LABEL: Record<string, string> = {
  SPLIT: 'fractionnement', REVERSE_SPLIT: 'regroupement', BONUS: 'attribution gratuite', RIGHTS: 'augmentation de capital avec DPS',
};

/** Outil getPriceHistory : évolution du cours, formatée pour le modèle. */
export async function getPriceHistory(args: { symbol: string; period?: string | null; since?: string | null; compact?: boolean }) {
  const d = await priceHistoryData(args);
  if ('error' in d) return d;
  const isIndex = d.kind === 'index';
  const price = (v: number | null) => (v == null ? 'N/D' : isIndex ? `${fmtDec(v, 2)} points` : fmtFCFA(v));
  const vsCurrent = (v: number) => (d.current ? ` (${isIndex ? 'valeur' : 'cours'} actuel${isIndex ? 'le' : ''} ${pct(change(v, d.current))})` : '');
  const side = (ma: number | null) => (ma == null || d.current == null ? null : d.current >= ma ? 'au-dessus' : 'en dessous');

  const performances = Object.fromEntries(SUMMARY_PERIODS.map((p) => [PERIOD_LABEL[p], pct(d.perf[p])]));
  const composite = d.composite
    ? Object.fromEntries(SUMMARY_PERIODS.filter((p) => d.composite![p] != null).map((p) => [PERIOD_LABEL[p], pct(d.composite![p])]))
    : null;
  const gaps = d.composite
    ? Object.fromEntries(SUMMARY_PERIODS.filter((p) => d.perf[p] != null && d.composite![p] != null)
      .map((p) => [PERIOD_LABEL[p], `${signed(d.perf[p]! - d.composite![p]!)} points`]))
    : null;

  // Fenêtres des indicateurs écrites en clair (« sur 52 semaines », « 50 séances », « 14 séances ») :
  // le modèle les reprend dans sa réponse et le contrôle des chiffres cités doit les retrouver ici
  const extremes52 = {
    plus_haut: d.high52 ? `${price(d.high52.value)} le ${d.high52.date}${vsCurrent(d.high52.value)}` : 'N/D',
    plus_bas: d.low52 ? `${price(d.low52.value)} le ${d.low52.date}${vsCurrent(d.low52.value)}` : 'N/D',
  };

  const notes = ['Performances hors dividendes (variation du cours seule).'];
  if (d.composite && d.compositeFirstDate) notes.push(`Historique du BRVM Composite disponible depuis le ${d.compositeFirstDate} : pas de comparaison au-delà.`);
  for (const sp of d.splits) {
    notes.push(`Cours antérieurs au ${SPLIT_LABEL[sp.type] ?? 'fractionnement'} du ${sp.ex_date}${sp.parity ? ` (${sp.parity})` : ''} ajustés : comparables au cours actuel.`);
  }

  // Version compacte (appréciation d'ensemble) : l'essentiel, sans comparaisons détaillées ni indicateurs techniques
  if (args.compact) {
    return {
      historique_disponible_depuis: d.firstDate,
      performances,
      'sur 52 semaines': extremes52,
      volatilite_annualisee_1_an: d.volatility1y != null ? `${fmtDec(d.volatility1y, 1)} %` : 'N/D',
      plus_forte_baisse_1_an: d.drawdown1y ? `${pct(d.drawdown1y.pct)} (du ${d.drawdown1y.peak} au ${d.drawdown1y.trough})` : 'aucune',
      notes: notes.filter((n) => !n.startsWith('Historique du BRVM')).join(' '),
    };
  }

  return {
    symbol: d.symbol,
    nom: d.name,
    ...(isIndex ? { type: 'indice' } : {}),
    [isIndex ? 'valeur_actuelle' : 'cours_actuel']: price(d.current),
    date: d.currentDate,
    historique_disponible_depuis: d.firstDate,
    performances,
    ...(composite && Object.keys(composite).length ? { brvm_composite: composite, ecart_avec_brvm_composite: gaps } : {}),
    ...(d.sinceCompositeStart ? {
      [`depuis_le_${d.sinceCompositeStart.date}`]: { titre: pct(d.sinceCompositeStart.stock), brvm_composite: pct(d.sinceCompositeStart.composite) },
    } : {}),
    'sur 52 semaines': extremes52,
    volatilite_annualisee_1_an: d.volatility1y != null ? `${fmtDec(d.volatility1y, 1)} %` : 'N/D',
    plus_forte_baisse_1_an: d.drawdown1y ? `${pct(d.drawdown1y.pct)} (du ${d.drawdown1y.peak} au ${d.drawdown1y.trough})` : 'aucune baisse depuis un plus haut',
    moyennes_mobiles: d.ma50 == null ? 'N/D (historique trop court)'
      : `50 séances : ${price(d.ma50)} (cours ${side(d.ma50)})${d.ma200 != null ? ` ; 200 séances : ${price(d.ma200)} (cours ${side(d.ma200)})` : ''}`,
    rsi: d.rsi14 != null ? `${fmtDec(d.rsi14, 1)} (sur 14 séances)` : 'N/D',
    ...(d.calendarYears.length ? { annees_civiles: Object.fromEntries(d.calendarYears.map((y) => [String(y.year), pct(y.perf)])) } : {}),
    ...(d.focus ? {
      periode_detaillee: d.focus.label,
      performance_periode: pct(d.focus.perf),
      [isIndex ? 'evolution_points' : 'evolution_cours_fcfa']: d.focus.series.map((p) => `${p.date} : ${isIndex ? fmtDec(p.value, 2) : fmtInt(p.value)}`),
    } : {}),
    notes: notes.join(' '),
  };
}

// ─── Liquidité ────────────────────────────────────────────────────────────────

type LiqWindowKey = '1M' | '3M' | '1Y';
const LIQ_WINDOWS: LiqWindowKey[] = ['1M', '3M', '1Y'];
const LIQ_LABEL: Record<LiqWindowKey, string> = { '1M': '1 mois', '3M': '3 mois', '1Y': '12 mois' };

interface LiqWindow { sessions: number; traded: number; volume: number; value: number }

export interface LiquidityRow {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  todayVolume: number;
  suspendedSince: string | null;
  /** Première séance du titre dans la fenêtre de 12 mois si elle commence après (titre récent) */
  recentSince: string | null;
  windows: Record<LiqWindowKey, LiqWindow>;
  lastTrade: string | null;
  marketCap: number | null;
  /** Rang selon la valeur moyenne échangée par séance sur 3 mois (1 = le plus liquide) */
  rank: number | null;
}

interface LiquidityBoard {
  at: number;
  sessions: Record<LiqWindowKey, number>;
  rows: LiquidityRow[];
  ranked: number;
  /** Valeur médiane par titre et valeur totale du marché, par séance sur 3 mois (FCFA) */
  median3M: number | null;
  total3M: number;
}

let liqCache: LiquidityBoard | null = null;

export const avgValue = (r: LiquidityRow, w: LiqWindowKey = '3M') => (r.windows[w].sessions ? r.windows[w].value / r.windows[w].sessions : 0);
const avgVolume = (r: LiquidityRow, w: LiqWindowKey) => (r.windows[w].sessions ? r.windows[w].volume / r.windows[w].sessions : 0);

export async function liquidityBoard(): Promise<LiquidityBoard> {
  if (liqCache && Date.now() - liqCache.at < TTL_MS) return liqCache;
  const now = new Date();
  const starts: Record<LiqWindowKey, string> = { '1M': isoDay(spanStart('1M', now)), '3M': isoDay(spanStart('3M', now)), '1Y': isoDay(spanStart('1Y', now)) };

  const [stocks, funds] = await Promise.all([
    prisma.stock.findMany({
      where: { is_active: true },
      select: { symbol: true, company_name: true, sector: true, current_price: true, volume: true, shares_outstanding: true, trading_suspended_at: true },
    }),
    prisma.stockFundamental.findMany({ orderBy: { year: 'desc' }, select: { stock_ticker: true, shares_outstanding: true, market_cap: true } }),
  ]);
  const raw = await prisma.stockHistory.findMany({
    where: { stock_ticker: { in: stocks.map((s) => s.symbol) }, date: { gt: new Date(`${starts['1Y']}T00:00:00Z`) } },
    select: { stock_ticker: true, date: true, close: true, volume: true },
  });
  // Volumes ajustés : exprimés en titres d'aujourd'hui (la valeur échangée, elle, ne change pas)
  const rows = await adjustHistoryRows(raw);

  // Calendrier des séances : jours où au moins 60 % des titres ont une ligne (un jour férié isolé
  // ou un relevé partiel n'est pas une séance)
  const perDay = new Map<string, number>();
  for (const r of rows) perDay.set(isoDay(r.date), (perDay.get(isoDay(r.date)) ?? 0) + 1);
  const minRows = Math.max(10, Math.floor(stocks.length * 0.6));
  const calendar = [...perDay.entries()].filter(([, n]) => n >= minRows).map(([d]) => d).sort();

  const byStock = new Map<string, Map<string, { close: number; volume: number }>>();
  for (const r of rows) {
    const m = byStock.get(r.stock_ticker) ?? new Map();
    m.set(isoDay(r.date), { close: r.close, volume: r.volume ?? 0 });
    byStock.set(r.stock_ticker, m);
  }
  const fundOf = new Map<string, (typeof funds)[number]>();
  for (const f of funds) if (!fundOf.has(f.stock_ticker)) fundOf.set(f.stock_ticker, f);
  // Titre « récent » : première ligne plus de 10 jours après la première séance de la fenêtre
  // (une séance manquante isolée en début de fenêtre n'en fait pas un titre récent)
  const firstSession = calendar.find((d) => d > starts['1Y']);
  const recentAfter = firstSession ? isoDay(new Date(Date.parse(`${firstSession}T00:00:00Z`) + 10 * DAY)) : null;

  const board: LiquidityRow[] = stocks.map((s) => {
    const own = byStock.get(s.symbol) ?? new Map<string, { close: number; volume: number }>();
    const firstDay = [...own.keys()].sort()[0] ?? null;
    const windows = Object.fromEntries(LIQ_WINDOWS.map((w) => {
      const days = calendar.filter((d) => d > starts[w] && (!firstDay || d >= firstDay));
      let traded = 0, volume = 0, value = 0;
      for (const d of days) {
        const r = own.get(d);
        if (r && r.volume > 0) { traded++; volume += r.volume; value += r.volume * r.close; }
      }
      return [w, { sessions: days.length, traded, volume, value }];
    })) as Record<LiqWindowKey, LiqWindow>;
    const lastTrade = [...own.entries()].filter(([, r]) => r.volume > 0).map(([d]) => d).sort().pop() ?? null;
    const fund = fundOf.get(s.symbol);
    return {
      symbol: s.symbol,
      name: s.company_name,
      sector: s.sector,
      price: s.current_price,
      todayVolume: s.volume ?? 0,
      suspendedSince: s.trading_suspended_at ? isoDay(s.trading_suspended_at) : null,
      recentSince: firstDay && recentAfter && firstDay > recentAfter ? firstDay : null,
      windows,
      lastTrade,
      // Même règle que la fiche du titre (getStockData)
      marketCap: marketCapFCFA(s.current_price, fund?.shares_outstanding ?? s.shares_outstanding, fund?.market_cap),
      rank: null,
    };
  });

  const ranked = board.filter((r) => r.windows['3M'].sessions > 0).sort((a, b) => avgValue(b) - avgValue(a));
  ranked.forEach((r, i) => { r.rank = i + 1; });
  const values = ranked.map((r) => avgValue(r)).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median3M = values.length ? (values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2) : null;
  const sessions3M = calendar.filter((d) => d > starts['3M']).length;

  liqCache = {
    at: Date.now(),
    sessions: Object.fromEntries(LIQ_WINDOWS.map((w) => [w, calendar.filter((d) => d > starts[w]).length])) as Record<LiqWindowKey, number>,
    rows: board,
    ranked: ranked.length,
    median3M,
    total3M: sessions3M ? board.reduce((t, r) => t + r.windows['3M'].value, 0) / sessions3M : 0,
  };
  return liqCache;
}

const ordinal = (n: number) => (n === 1 ? '1er' : `${n}e`);

/** Niveau relatif au marché : quart du classement de la valeur échangée par séance sur 3 mois. */
export function liquidityLevel(rank: number | null, universe: number): string {
  if (rank == null || !universe) return 'N/D';
  const q = rank / universe;
  return q <= 0.25 ? 'élevée' : q <= 0.5 ? 'moyenne' : q <= 0.75 ? 'faible' : 'très faible';
}

/** Rotation annuelle : valeur échangée sur 12 mois (ramenée à une année pleine pour un titre récent) ÷ capitalisation. */
export function annualTurnover(r: LiquidityRow, marketSessions1Y: number): number | null {
  const w = r.windows['1Y'];
  if (!r.marketCap || !w.sessions) return null;
  return Math.round((w.value / w.sessions) * marketSessions1Y / r.marketCap * 1000) / 10;
}

function liquidityLine(r: LiquidityRow, b: LiquidityBoard) {
  const turnover = annualTurnover(r, b.sessions['1Y']);
  return {
    rang: r.rank,
    symbol: r.symbol,
    nom: r.name,
    secteur: r.sector,
    valeur_par_seance_3_mois: fmtLargeFCFA(avgValue(r)),
    volume_par_seance_3_mois: `${fmtInt(avgVolume(r, '3M'))} titres`,
    seances_sans_echange_3_mois: `${r.windows['3M'].sessions - r.windows['3M'].traded} sur ${r.windows['3M'].sessions}`,
    rotation_annuelle: turnover != null ? `${fmtDec(turnover, 1)} %` : 'N/D',
    ...(r.recentSince ? { historique_depuis: r.recentSince } : {}),
    ...(r.suspendedSince ? { cotation: `suspendue depuis le ${r.suspendedSince} (référentiel Afribourse)` } : {}),
  };
}

/** Outil getLiquidity : un titre en détail, plusieurs titres côte à côte, ou le classement. */
export async function getLiquidity(args: { symbol?: string | null; symbols?: string[] | null; ranking?: 'most' | 'least' | null; sector?: string | null; limit?: number | null; compact?: boolean }) {
  const b = await liquidityBoard();
  const marketRef = {
    seances_3_mois: b.sessions['3M'],
    valeur_mediane_par_titre_et_par_seance: fmtLargeFCFA(b.median3M),
    valeur_totale_du_marche_par_seance: fmtLargeFCFA(b.total3M),
  };
  const notes = 'Valeur échangée = volume × cours de clôture ; moyennes sur toutes les séances de bourse, y compris celles sans échange. Rotation annuelle = valeur échangée sur 12 mois ÷ capitalisation. Niveau relatif aux autres titres de la BRVM.';

  if (args.symbol && !args.symbols?.length) {
    const sym = String(args.symbol).toUpperCase().trim();
    const r = b.rows.find((x) => x.symbol === sym);
    if (!r) return { error: `Titre "${sym}" introuvable sur la BRVM.` };
    const turnover = annualTurnover(r, b.sessions['1Y']);
    const level = `${liquidityLevel(r.rank, b.ranked)}${r.rank ? ` : ${ordinal(r.rank)} titre sur ${b.ranked} par valeur échangée par séance sur 3 mois` : ''}`;
    if (args.compact) {
      return {
        niveau_de_liquidite: level,
        valeur_echangee_par_seance_3_mois: fmtLargeFCFA(avgValue(r)),
        volume_par_seance_3_mois: `${fmtInt(avgVolume(r, '3M'))} titres`,
        seances_sans_echange_12_mois: `${r.windows['1Y'].sessions - r.windows['1Y'].traded} sur ${r.windows['1Y'].sessions}`,
        rotation_annuelle: turnover != null ? `${fmtDec(turnover, 1)} %` : 'N/D',
        valeur_mediane_marche_par_seance: fmtLargeFCFA(b.median3M),
        ...(r.suspendedSince ? { cotation: `suspendue depuis le ${r.suspendedSince} (référentiel Afribourse)` } : {}),
      };
    }
    return {
      symbol: r.symbol,
      nom: r.name,
      secteur: r.sector,
      niveau_de_liquidite: level,
      valeur_echangee_par_seance: Object.fromEntries(LIQ_WINDOWS.map((w) => [LIQ_LABEL[w], fmtLargeFCFA(avgValue(r, w))])),
      volume_par_seance: Object.fromEntries(LIQ_WINDOWS.map((w) => [LIQ_LABEL[w], `${fmtInt(avgVolume(r, w))} titres`])),
      seances_sans_echange: Object.fromEntries((['3M', '1Y'] as LiqWindowKey[]).map((w) => [LIQ_LABEL[w], `${r.windows[w].sessions - r.windows[w].traded} sur ${r.windows[w].sessions}`])),
      derniere_seance_avec_echanges: r.lastTrade ?? 'aucune sur 12 mois',
      volume_du_jour: `${fmtInt(r.todayVolume)} titres (${fmtLargeFCFA(r.todayVolume * r.price)})`,
      rotation_annuelle: turnover != null ? `${fmtDec(turnover, 1)} % de la capitalisation échangés en 12 mois` : 'N/D',
      reference_marche: marketRef,
      ...(r.recentSince ? { historique_depuis: `${r.recentSince} : moyennes calculées depuis cette date` } : {}),
      ...(r.suspendedSince ? { cotation: `suspendue par la BRVM depuis le ${r.suspendedSince} (référentiel Afribourse)` } : {}),
      notes,
    };
  }

  if (args.symbols?.length) {
    const wanted = args.symbols.slice(0, 12).map((s) => String(s).toUpperCase().trim());
    const found = b.rows.filter((r) => wanted.includes(r.symbol)).sort((x, y) => avgValue(y) - avgValue(x));
    const missing = wanted.filter((s) => !found.some((r) => r.symbol === s));
    return {
      critere: 'valeur moyenne échangée par séance sur 3 mois (rang sur tout le marché)',
      reference_marche: marketRef,
      titres: found.map((r) => liquidityLine(r, b)),
      ...(missing.length ? { introuvables: missing } : {}),
      notes,
    };
  }

  const sector = args.sector?.trim().toLowerCase();
  const pool = b.rows
    .filter((r) => r.rank != null && (!sector || (r.sector ?? '').toLowerCase().includes(sector)))
    .sort((x, y) => (args.ranking === 'least' ? avgValue(x) - avgValue(y) : avgValue(y) - avgValue(x)));
  const limit = Math.min(Math.max(Math.round(args.limit ?? 10), 1), 48);
  return {
    classement: args.ranking === 'least' ? 'titres les moins liquides' : 'titres les plus liquides',
    critere: 'valeur moyenne échangée par séance sur 3 mois ; rang = position sur tout le marché (1 = le plus liquide)',
    ...(sector ? { secteur: args.sector } : {}),
    reference_marche: marketRef,
    titres: pool.slice(0, limit).map((r) => liquidityLine(r, b)),
    notes,
  };
}

// ─── Meilleures / pires performances ──────────────────────────────────────────

/**
 * Mêmes chiffres que la page Marchés (série du screener, en cache 30 min) : un seul calcul pour
 * toutes les valeurs, au lieu d'une requête par titre.
 */
export async function getTopPerformers(args: { period?: string | null; sector?: string | null; limit?: number | null; direction?: 'top' | 'bottom' | null }) {
  const period = (['1W', '1M', '3M', '6M', '1Y', 'YTD'] as const).find((p) => p === args.period) ?? '1M';
  const [{ as_of, items }, stocks] = await Promise.all([
    getScreenerSeries(),
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, company_name: true, sector: true, current_price: true } }),
  ]);
  const sector = args.sector?.trim().toLowerCase();
  const perfOf = new Map(items.map((i) => [i.symbol, period === 'YTD' ? i.perfYTD : i.perf[period]]));
  const rows = stocks
    .filter((s) => !sector || (s.sector ?? '').toLowerCase().includes(sector))
    .map((s) => ({ s, v: perfOf.get(s.symbol) ?? null }))
    .filter((x): x is { s: (typeof stocks)[number]; v: number } => x.v != null)
    .sort((a, b) => (args.direction === 'bottom' ? a.v - b.v : b.v - a.v));
  const limit = Math.min(Math.max(Math.round(args.limit ?? 5), 1), 10);
  return {
    periode: PERIOD_LABEL[period],
    calcul: 'cours actuel contre la dernière clôture à la date de début ; cours ajustés des fractionnements, hors dividendes (comme la page Marchés)',
    au: as_of.slice(0, 16).replace('T', ' '),
    titres_classes: rows.length,
    titres: rows.slice(0, limit).map(({ s, v }, i) => ({
      rang: i + 1, symbol: s.symbol, nom: s.company_name, secteur: s.sector, performance: pct(v), cours_actuel: fmtFCFA(s.current_price),
    })),
  };
}

/** Réservé aux tests et au rafraîchissement après import de données. */
export function invalidateMarketDataCache(): void {
  indexCache = null;
  compositeCache = null;
  liqCache = null;
}
