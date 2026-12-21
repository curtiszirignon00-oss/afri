// Watchlist : modèle d'une ligne, colonnes personnalisables et vues (Aperçu, Performance,
// Fondamentale, Technique). Les données viennent de caches déjà partagés avec la page Marchés :
// /stocks (fondamentaux), /stocks/screener-series (performances, indicateurs), /gscore (Score SIMBA)
// et /watchlist/my/enriched (séance du jour, note, prix d'entrée, drapeau).
import type { ReactNode } from 'react';
import type { Stock, WatchlistFlag, WatchlistItemEnriched } from '../../hooks/useApi';
import type { ScreenerSeries } from '../markets/screenerUtils';
import { capOf, fmt1, fmtCap, fmtInt, fmtPct, peOf, sparkPath, toneStroke, toneText } from '../markets/screenerUtils';
import { LEVEL_STYLE, type GScoreRow } from '../../services/gscoreApi';
import { VERDICT_LABEL, type ValuationBoardRow } from '../../services/valuationApi';
import type { AlertSnapshot } from '../../utils/alertRules';

export interface WRow {
  ticker: string;
  item?: WatchlistItemEnriched;
  stock?: Stock;
  series?: ScreenerSeries;
  g?: GScoreRow;
  /** Formule Pro */
  v?: ValuationBoardRow;
}

// ── Valeurs dérivées ─────────────────────────────────────────────────────────
const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

export const nameOf = (r: WRow) => r.item?.company_name ?? r.stock?.company_name ?? r.g?.name ?? r.ticker;
export const sectorOf = (r: WRow) => r.item?.sector ?? r.stock?.sector ?? r.g?.sector ?? null;
export const logoOf = (r: WRow) => r.item?.logo_url ?? r.stock?.logo_url ?? null;
export const priceOf = (r: WRow) => num(r.item?.current_price) ?? num(r.stock?.current_price && r.stock.current_price > 0 ? r.stock.current_price : null);
export const chgPctOf = (r: WRow) => num(r.item?.change_pct) ?? num(r.stock?.daily_change_percent);
export function chgAbsOf(r: WRow) {
  const v = num(r.item?.change_abs);
  if (v != null) return v;
  const p = priceOf(r), prev = num(r.stock?.previous_close);
  return p != null && prev && prev > 0 ? p - prev : null;
}
export const volumeOf = (r: WRow) => num(r.item?.volume) ?? num(r.stock?.volume);
const divOf = (r: WRow) => num((r.stock as (Stock & { dividend_yield?: number | null }) | undefined)?.dividend_yield)
  ?? num(r.g?.ratios.dividendYield) ?? num(r.stock?.fundamentals?.[0]?.dividend_yield);
const gapTo = (p: number | null, ref: number | null | undefined) => (p != null && ref ? (p / ref - 1) * 100 : null);
export function rangePos(r: WRow): number | null {
  const p = priceOf(r), lo = num(r.series?.low52), hi = num(r.series?.high52);
  if (p == null || lo == null || hi == null || hi <= lo) return null;
  return Math.max(0, Math.min(1, (p - lo) / (hi - lo)));
}
export const volRatioOf = (r: WRow) => {
  const v = volumeOf(r), a = num(r.series?.avgVolume20);
  return v != null && a && a > 0 ? v / a : null;
};

/** Valeurs actuelles, pour prévisualiser les alertes. */
export function snapshotOf(r: WRow): AlertSnapshot {
  return {
    price: priceOf(r),
    change_pct: chgPctOf(r),
    volume: volumeOf(r),
    avgVolume20: num(r.series?.avgVolume20),
    simba: num(r.g?.note),
    rsi14: num(r.series?.rsi14),
    ma50: num(r.series?.ma50),
    ma200: num(r.series?.ma200),
    per: r.stock ? peOf(r.stock) : num(r.g?.ratios.pe),
    dividend_yield: divOf(r),
    prevHigh52: num(r.series?.prevHigh52),
    prevLow52: num(r.series?.prevLow52),
  };
}

// ── Drapeaux ─────────────────────────────────────────────────────────────────
export const FLAGS: { id: WatchlistFlag; label: string; hex: string }[] = [
  { id: 'red', label: 'Rouge', hex: '#DC2626' },
  { id: 'orange', label: 'Orange', hex: '#F48418' },
  { id: 'green', label: 'Vert', hex: '#059669' },
  { id: 'blue', label: 'Bleu', hex: '#2563EB' },
  { id: 'purple', label: 'Violet', hex: '#7C3AED' },
];
export const flagHex = (f?: WatchlistFlag | null) => FLAGS.find(x => x.id === f)?.hex ?? null;

// ── Colonnes ─────────────────────────────────────────────────────────────────
export type ColId =
  | 'price' | 'chgAbs' | 'chgPct' | 'high' | 'low' | 'volume' | 'spark' | 'simba' | 'value' | 'upside'
  | 'p1w' | 'p1m' | 'p3m' | 'p6m' | 'ytd' | 'p1y'
  | 'per' | 'div' | 'cap' | 'pbr' | 'roe'
  | 'rsi' | 'ma50' | 'ma200' | 'range52' | 'volRatio'
  | 'pnl' | 'note';

export type SparkSpan = '1W' | '1M' | '3M' | '1Y';
export interface CellCtx { spark: SparkSpan; seriesLoading: boolean }

export interface ColDef {
  id: ColId;
  label: string;
  group: 'Séance' | 'Performance' | 'Fondamentaux' | 'Technique' | 'Suivi';
  help: string;
  width: number;
  align?: 'left' | 'right';
  sort?: (r: WRow) => number | null;
  render: (r: WRow, ctx: CellCtx) => ReactNode;
}

const dash = <span className="text-slate-300">—</span>;
const pctCell = (v: number | null) => (v == null ? dash : <span className={`font-semibold ${toneText(v)}`}>{fmtPct(v)}</span>);
const plainCell = (s: string) => (s === '—' ? dash : <span className="text-navy-700">{s}</span>);
const spanPerf = (k: 'p1w' | 'p1m' | 'p3m' | 'p6m' | 'p1y') => (r: WRow) =>
  num(r.series?.perf[({ p1w: '1W', p1m: '1M', p3m: '3M', p6m: '6M', p1y: '1Y' } as const)[k]]);

function SimbaCell({ g }: { g?: GScoreRow }) {
  if (!g) return dash;
  const st = LEVEL_STYLE[g.level];
  return (
    <span className="inline-flex items-center gap-2 justify-end">
      <span className="font-extrabold text-navy-700 tabular-nums">{g.note}</span>
      <span className={`hidden xl:inline text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${st.chip}`}>{g.level}</span>
      <span className="xl:hidden w-2 h-2 rounded-full" style={{ backgroundColor: st.hex }} aria-hidden="true" />
    </span>
  );
}

function Spark({ r, ctx }: { r: WRow; ctx: CellCtx }) {
  const pts = r.series?.spark[ctx.spark] ?? [];
  if (pts.length < 2) return <span className={`block h-1.5 w-20 ml-auto rounded-full ${ctx.seriesLoading ? 'bg-navy-700/10 animate-pulse' : ''}`} aria-hidden="true" />;
  const trend = pts[pts.length - 1] - pts[0];
  return (
    <svg width="96" height="28" viewBox="0 0 96 28" className="ml-auto block" role="img" aria-label={`Tendance ${ctx.spark}`}>
      <path d={sparkPath(pts, 96, 28)} fill="none" stroke={toneStroke(trend)} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function RangeBar({ r }: { r: WRow }) {
  const p = rangePos(r);
  if (p == null) return dash;
  return (
    <span className="inline-flex items-center gap-2 justify-end w-full" title={`Plus bas ${fmtInt(r.series?.low52)} · plus haut ${fmtInt(r.series?.high52)} FCFA`}>
      <span className="relative block h-1.5 w-20 rounded-full bg-navy-700/10">
        <span className="absolute top-1/2 -translate-y-1/2 -ml-1 w-2 h-2 rounded-full bg-navy-700" style={{ left: `${p * 100}%` }} />
      </span>
      <span className="text-[11px] text-slate-500 tabular-nums w-8 text-right">{Math.round(p * 100)} %</span>
    </span>
  );
}

export const COLUMNS: ColDef[] = [
  { id: 'price', label: 'Cours', group: 'Séance', help: 'Dernier cours relevé (FCFA).', width: 96, sort: priceOf, render: r => <span className="font-bold text-navy-700">{fmtInt(priceOf(r))}</span> },
  { id: 'chgAbs', label: 'Var.', group: 'Séance', help: 'Variation du jour en FCFA, par rapport à la clôture de la veille.', width: 76, sort: chgAbsOf,
    render: r => { const v = chgAbsOf(r); return v == null ? dash : <span className={`font-semibold ${toneText(v)}`}>{v > 0 ? '+' : v < 0 ? '−' : ''}{fmtInt(Math.abs(v))}</span>; } },
  { id: 'chgPct', label: 'Var. %', group: 'Séance', help: 'Variation du jour en %. La BRVM limite la variation à ±7,5 % par séance.', width: 84, sort: chgPctOf, render: r => pctCell(chgPctOf(r)) },
  { id: 'high', label: 'Plus haut', group: 'Séance', help: 'Plus haut de la séance du jour (ou de la dernière séance).', width: 88, sort: r => num(r.item?.day_high), render: r => plainCell(fmtInt(r.item?.day_high)) },
  { id: 'low', label: 'Plus bas', group: 'Séance', help: 'Plus bas de la séance du jour (ou de la dernière séance).', width: 88, sort: r => num(r.item?.day_low), render: r => plainCell(fmtInt(r.item?.day_low)) },
  { id: 'volume', label: 'Volume', group: 'Séance', help: 'Titres échangés pendant la séance. Un volume élevé confirme qu’il y a un vrai mouvement.', width: 88, sort: volumeOf, render: r => plainCell(fmtInt(volumeOf(r))) },
  { id: 'spark', label: 'Tendance', group: 'Séance', help: 'Mini-courbe des clôtures sur la période choisie.', width: 112, render: (r, ctx) => <Spark r={r} ctx={ctx} /> },
  { id: 'simba', label: 'Score SIMBA', group: 'Suivi', help: 'Note de confiance de 0 à 100 : fondamentaux, valorisation, derniers résultats et tendance, comparés à 3 ans de marché BRVM.', width: 120, sort: r => num(r.g?.note), render: r => <SimbaCell g={r.g} /> },
  { id: 'value', label: 'Valeur estimée', group: 'Suivi', help: 'Valeur par action du scénario de base. Résultat d’un modèle, pas un cours cible. Formule Pro.', width: 112, sort: r => num(r.v?.value),
    render: r => plainCell(fmtInt(r.v?.value ?? null)) },
  { id: 'upside', label: 'Écart valeur', group: 'Suivi', help: 'Écart entre la valeur estimée et le cours : positif, le modèle juge l’action sous-évaluée. Formule Pro.', width: 108, sort: r => num(r.v?.upside),
    render: r => r.v?.upside == null ? dash : <span title={r.v.verdict ? VERDICT_LABEL[r.v.verdict] : undefined}>{pctCell(r.v.upside * 100)}</span> },
  { id: 'p1w', label: '1 sem.', group: 'Performance', help: 'Performance sur une semaine.', width: 80, sort: spanPerf('p1w'), render: r => pctCell(spanPerf('p1w')(r)) },
  { id: 'p1m', label: '1 mois', group: 'Performance', help: 'Performance sur un mois.', width: 80, sort: spanPerf('p1m'), render: r => pctCell(spanPerf('p1m')(r)) },
  { id: 'p3m', label: '3 mois', group: 'Performance', help: 'Performance sur trois mois.', width: 80, sort: spanPerf('p3m'), render: r => pctCell(spanPerf('p3m')(r)) },
  { id: 'p6m', label: '6 mois', group: 'Performance', help: 'Performance sur six mois.', width: 80, sort: spanPerf('p6m'), render: r => pctCell(spanPerf('p6m')(r)) },
  { id: 'ytd', label: 'Depuis janv.', group: 'Performance', help: 'Performance depuis la dernière clôture de l’année précédente.', width: 92, sort: r => num(r.series?.perfYTD), render: r => pctCell(num(r.series?.perfYTD)) },
  { id: 'p1y', label: '1 an', group: 'Performance', help: 'Performance sur un an glissant.', width: 80, sort: spanPerf('p1y'), render: r => pctCell(spanPerf('p1y')(r)) },
  { id: 'per', label: 'PER', group: 'Fondamentaux', help: 'Cours ÷ bénéfice par action du dernier exercice : combien d’années de bénéfices on paie.', width: 70, sort: r => snapshotOf(r).per, render: r => plainCell(fmt1(snapshotOf(r).per)) },
  { id: 'div', label: 'Rdt div.', group: 'Fondamentaux', help: 'Dernier dividende ÷ cours du jour.', width: 80, sort: divOf, render: r => plainCell(fmtPct(divOf(r), false)) },
  { id: 'cap', label: 'Capitalisation', group: 'Fondamentaux', help: 'Cours × nombre de titres, en milliards de FCFA.', width: 108, sort: r => (r.stock ? capOf(r.stock) : null) ?? num(r.item?.market_cap), render: r => plainCell(fmtCap((r.stock ? capOf(r.stock) : null) ?? num(r.item?.market_cap))) },
  { id: 'pbr', label: 'PBR', group: 'Fondamentaux', help: 'Cours ÷ fonds propres par action : 1 = l’action vaut ses capitaux propres comptables.', width: 64, sort: r => num(r.g?.ratios.pb), render: r => plainCell(fmt1(num(r.g?.ratios.pb))) },
  { id: 'roe', label: 'ROE', group: 'Fondamentaux', help: 'Bénéfice ÷ fonds propres : ce que l’entreprise gagne avec l’argent des actionnaires.', width: 72, sort: r => num(r.g?.ratios.roe), render: r => plainCell(fmtPct(num(r.g?.ratios.roe), false)) },
  { id: 'rsi', label: 'RSI 14', group: 'Technique', help: 'Force des hausses récentes, de 0 à 100. Au-dessus de 70 : le titre a beaucoup monté ; sous 30 : il a beaucoup baissé. Ce n’est pas un conseil d’achat ou de vente.', width: 72, sort: r => num(r.series?.rsi14),
    render: r => { const v = num(r.series?.rsi14); return v == null ? dash : <span className={`tabular-nums ${v >= 70 || v <= 30 ? 'font-bold text-navy-700' : 'text-navy-700'}`}>{Math.round(v)}</span>; } },
  { id: 'ma50', label: 'vs MM50', group: 'Technique', help: 'Écart entre le cours et sa moyenne des 50 dernières séances (tendance sur environ 2 mois et demi).', width: 84, sort: r => gapTo(priceOf(r), r.series?.ma50), render: r => pctCell(gapTo(priceOf(r), r.series?.ma50)) },
  { id: 'ma200', label: 'vs MM200', group: 'Technique', help: 'Écart entre le cours et sa moyenne des 200 dernières séances (tendance longue, environ 10 mois).', width: 88, sort: r => gapTo(priceOf(r), r.series?.ma200), render: r => pctCell(gapTo(priceOf(r), r.series?.ma200)) },
  { id: 'range52', label: 'Position 52 sem.', group: 'Technique', help: 'Où se situe le cours entre le plus bas (0 %) et le plus haut (100 %) de l’année écoulée.', width: 128, sort: rangePos, render: r => <RangeBar r={r} /> },
  { id: 'volRatio', label: 'Vol. / moy.', group: 'Technique', help: 'Volume du jour ÷ volume moyen des 20 séances précédentes. « 3,0 × » = trois fois plus d’échanges que d’habitude.', width: 88, sort: volRatioOf,
    render: r => { const v = volRatioOf(r); return v == null ? dash : <span className={`tabular-nums ${v >= 2 ? 'font-bold text-brand-700' : 'text-navy-700'}`}>{fmt1(v)} ×</span>; } },
  { id: 'pnl', label: 'Plus-value', group: 'Suivi', help: 'Évolution depuis le prix d’entrée que vous avez noté.', width: 96, sort: r => num(r.item?.pnl_pct), render: r => pctCell(num(r.item?.pnl_pct)) },
  { id: 'note', label: 'Note', group: 'Suivi', help: 'Votre note personnelle et vos tags.', width: 180, align: 'left', render: r => {
    const t = [...(r.item?.tags ?? []).map(x => `#${x}`), r.item?.note].filter(Boolean).join(' · ');
    return t ? <span className="block truncate text-xs text-slate-500 max-w-[180px]" title={t}>{t}</span> : dash;
  } },
];
export const COL_BY_ID = Object.fromEntries(COLUMNS.map(c => [c.id, c])) as Record<ColId, ColDef>;

// ── Vues ─────────────────────────────────────────────────────────────────────
export type ViewId = 'apercu' | 'perf' | 'fond' | 'tech';
export const VIEWS: { id: ViewId; label: string; cols: ColId[] }[] = [
  { id: 'apercu', label: 'Aperçu', cols: ['price', 'chgAbs', 'chgPct', 'high', 'low', 'volume', 'spark', 'simba', 'pnl'] },
  { id: 'perf', label: 'Performance', cols: ['price', 'chgPct', 'p1w', 'p1m', 'p3m', 'ytd', 'p1y', 'spark'] },
  { id: 'fond', label: 'Fondamentale', cols: ['price', 'chgPct', 'per', 'div', 'cap', 'pbr', 'roe', 'simba'] },
  { id: 'tech', label: 'Technique', cols: ['price', 'chgPct', 'rsi', 'ma50', 'ma200', 'range52', 'volRatio', 'volume'] },
];
export const DEFAULT_COLS = Object.fromEntries(VIEWS.map(v => [v.id, v.cols])) as Record<ViewId, ColId[]>;
