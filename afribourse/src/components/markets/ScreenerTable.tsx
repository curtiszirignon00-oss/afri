// Screener BRVM — tableau à vues (modèle « Investing ») : Aperçu · Performance · Fondamentaux.
// Tri en cliquant les en-têtes, tendance 1 mois en mini-courbe, comparer / suivre par ligne.
// Les titres de la watchlist de l'utilisateur passent toujours en tête (triés entre eux).
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Plus, Star } from 'lucide-react';
import type { Stock } from '../../hooks/useApi';
import { getStockLogo } from '../../utils/stockLogos';
import {
  capOf, fmt1, fmtCap, fmtInt, fmtPct, peOf, revenueOf, sectorLabel, sparkPath, toneChip, toneStroke, toneText,
  type ScreenerSeries,
} from './screenerUtils';

export type ScreenerView = 'apercu' | 'perf' | 'fond';

type Col = {
  key: string;
  label: string;
  value: (s: Stock, sr?: ScreenerSeries) => number | null;
  format: (v: number | null) => string;
  tone?: 'text' | 'chip';
  title?: string;
};

const f0 = (s: Stock) => s.fundamentals?.[0];
const COLS: Record<ScreenerView, Col[]> = {
  apercu: [
    { key: 'price', label: 'Cours', value: s => s.current_price, format: v => fmtInt(v) },
    { key: 'dv', label: 'Var. jour', value: s => s.daily_change_percent, format: v => fmtPct(v), tone: 'text' },
    { key: 'vol', label: 'Volume', value: s => s.volume, format: v => fmtInt(v) },
  ],
  perf: [
    { key: 'dv', label: '1 jour', value: s => s.daily_change_percent, format: v => fmtPct(v), tone: 'text' },
    { key: 'p1w', label: '1 sem.', value: (_s, sr) => sr?.perf['1W'] ?? null, format: v => fmtPct(v), tone: 'text' },
    { key: 'p1m', label: '1 mois', value: (_s, sr) => sr?.perf['1M'] ?? null, format: v => fmtPct(v), tone: 'text' },
    { key: 'p3m', label: '3 mois', value: (_s, sr) => sr?.perf['3M'] ?? null, format: v => fmtPct(v), tone: 'text' },
    { key: 'p6m', label: '6 mois', value: (_s, sr) => sr?.perf['6M'] ?? null, format: v => fmtPct(v), tone: 'text' },
    { key: 'p1y', label: '1 an glissant', value: (_s, sr) => sr?.perf['1Y'] ?? null, format: v => fmtPct(v), tone: 'chip' },
  ],
  fond: [
    { key: 'avgvol', label: 'Volume moyen (3m)', value: (_s, sr) => sr?.avgVolume3M ?? null, format: v => fmtInt(v), title: 'Titres échangés en moyenne par séance sur les 3 derniers mois' },
    { key: 'cap', label: 'Capitalisation', value: s => capOf(s), format: v => fmtCap(v), title: 'Cours × nombre de titres, en milliards de FCFA' },
    { key: 'ca', label: "Chiffre d'affaires", value: s => revenueOf(s).value, format: v => fmtCap(v), title: "Dernier exercice publié (produit net bancaire pour les banques), en milliards de FCFA" },
    { key: 'pe', label: 'PER', value: s => peOf(s), format: v => fmt1(v), title: 'Cours du jour / bénéfice net par action du dernier exercice' },
    { key: 'div', label: 'Rdt div.', value: s => f0(s)?.dividend_yield ?? null, format: v => fmtPct(v, false), title: 'Dernier dividende / cours du jour' },
  ],
};

interface Props {
  stocks: Stock[];
  total: number;
  series: Record<string, ScreenerSeries> | undefined;
  seriesLoading: boolean;
  view: ScreenerView;
  isInComparison: (s: Stock) => boolean;
  onToggleComparison: (s: Stock) => void;
  isWatched: (symbol: string) => boolean;
  onToggleWatch: (symbol: string) => void;
}

const GRID = 'grid items-center gap-x-3';
const gridStyle = (n: number) => ({ gridTemplateColumns: `minmax(190px,1.6fr) minmax(120px,1fr) 104px repeat(${n}, minmax(${n > 4 ? 92 : 130}px,1fr)) 76px` });

export default function ScreenerTable({ stocks, total, series, seriesLoading, view, isInComparison, onToggleComparison, isWatched, onToggleWatch }: Props) {
  const [sk, setSk] = useState<string>('dv');
  const [dir, setDir] = useState<1 | -1>(-1);
  const cols = COLS[view];

  const sorted = useMemo(() => {
    const getter = (s: Stock): number | string | null => {
      if (sk === 'name') return s.symbol;
      const c = [...COLS.apercu, ...COLS.perf, ...COLS.fond].find(c => c.key === sk);
      return c ? c.value(s, series?.[s.symbol]) : null;
    };
    return [...stocks].sort((a, b) => {
      const wa = isWatched(a.symbol), wb = isWatched(b.symbol);
      if (wa !== wb) return wa ? -1 : 1;
      const va = getter(a), vb = getter(b);
      if (typeof va === 'string' && typeof vb === 'string') return dir * va.localeCompare(vb);
      // Valeurs manquantes toujours en bas
      if (va == null) return 1;
      if (vb == null) return -1;
      return dir * ((va as number) - (vb as number));
    });
  }, [stocks, sk, dir, series, isWatched]);
  const watchedCount = useMemo(() => sorted.filter(s => isWatched(s.symbol)).length, [sorted, isWatched]);

  const sortBy = (key: string) => {
    if (sk === key) setDir(d => (d === 1 ? -1 : 1));
    else { setSk(key); setDir(key === 'name' ? 1 : -1); }
  };
  const arrow = (key: string) => sk === key
    ? (dir < 0 ? <ArrowDown className="w-3 h-3" aria-hidden="true" /> : <ArrowUp className="w-3 h-3" aria-hidden="true" />)
    : null;
  const ariaSort = (key: string) => (sk === key ? (dir < 0 ? 'descending' : 'ascending') : 'none') as 'descending' | 'ascending' | 'none';

  return (
    <div>
      <div className="flex flex-wrap justify-between gap-2 pb-3 text-[13px] text-slate-500">
        <span><strong className="text-navy-700">{sorted.length}</strong> action{sorted.length > 1 ? 's' : ''} affichée{sorted.length > 1 ? 's' : ''} sur {total}</span>
        <span className="hidden sm:inline">Cliquez un en-tête pour trier</span>
      </div>

      <div className="overflow-x-auto">
        <div role="table" aria-label="Actions de la BRVM" className={cols.length > 5 ? 'min-w-[1120px]' : cols.length > 3 ? 'min-w-[1000px]' : 'min-w-[820px]'}>
          {/* En-têtes */}
          <div role="row" style={gridStyle(cols.length)} className={`${GRID} px-3 h-11 border-b-2 border-navy-700 text-[11px] font-bold uppercase tracking-wider text-slate-500`}>
            <button role="columnheader" aria-sort={ariaSort('name')} type="button" onClick={() => sortBy('name')}
              className={`flex items-center gap-1 h-11 text-left uppercase cursor-pointer sticky left-0 bg-slate-50 -ml-3 pl-3 ${sk === 'name' ? 'text-navy-700' : 'hover:text-navy-700'}`}>
              Action {arrow('name')}
            </button>
            <span role="columnheader">Secteur</span>
            <span role="columnheader">1 mois</span>
            {cols.map(c => (
              <button key={c.key} role="columnheader" aria-sort={ariaSort(c.key)} type="button" onClick={() => sortBy(c.key)} title={c.title}
                className={`flex items-center justify-end gap-1 h-11 uppercase cursor-pointer ${sk === c.key ? 'text-navy-700' : 'hover:text-navy-700'}`}>
                {c.label} {arrow(c.key)}
              </button>
            ))}
            <span role="columnheader" className="sr-only">Comparer et suivre</span>
          </div>

          {/* Lignes */}
          {sorted.map((s, idx) => {
            const sr = series?.[s.symbol];
            const pts = sr?.spark['1M'] ?? [];
            const trend = pts.length > 1 ? pts[pts.length - 1] - pts[0] : null;
            const logo = getStockLogo(s.symbol, s.logo_url);
            const comparing = isInComparison(s);
            const watched = isWatched(s.symbol);
            const groupLabel = watchedCount > 0 && watchedCount < sorted.length
              ? (idx === 0 ? `Dans votre watchlist · ${watchedCount}` : idx === watchedCount ? 'Autres titres' : null)
              : null;
            return (
              <div key={s.id} role="rowgroup">
              {groupLabel && (
                <div role="row" className="px-3 pt-3 pb-1.5 border-b border-navy-700/10">
                  <span role="cell" className="sticky left-0 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700">
                    {idx === 0 && <Star className="w-3 h-3 fill-brand-500 text-brand-500" aria-hidden="true" />}{groupLabel}
                  </span>
                </div>
              )}
              <div role="row" style={gridStyle(cols.length)} className={`${GRID} group px-3 min-h-[58px] border-b border-navy-700/10 hover:bg-white transition-colors`}>
                <div role="cell" className="sticky left-0 bg-slate-50 group-hover:bg-white transition-colors -ml-3 pl-3 py-2">
                  <Link to={`/stock/${s.symbol}`} state={s} className="flex items-center gap-3 min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
                    {logo ? (
                      <img src={logo} alt="" loading="lazy" decoding="async" className="w-9 h-9 rounded-lg object-contain bg-white ring-1 ring-navy-700/10 shrink-0" onError={e => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                    ) : (
                      <span className="w-9 h-9 rounded-lg bg-navy-50 text-navy-700 text-[11px] font-extrabold flex items-center justify-center shrink-0">{s.symbol.slice(0, 2)}</span>
                    )}
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-navy-700 group-hover:text-brand-700 transition-colors">{s.symbol}</span>
                      <span className="block text-xs text-slate-500 truncate">{s.company_name}</span>
                    </span>
                  </Link>
                </div>
                <div role="cell" className="text-[13px] text-slate-500 truncate">{sectorLabel(s.sector)}</div>
                <div role="cell">
                  {pts.length > 1 ? (
                    <svg width="96" height="28" viewBox="0 0 96 28" role="img" aria-label={`Tendance sur un mois : ${fmtPct(sr?.perf['1M'])}`}>
                      <path d={sparkPath(pts, 96, 28)} fill="none" stroke={toneStroke(trend)} strokeWidth="1.6" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <span className={`block h-1.5 w-20 rounded-full ${seriesLoading ? 'bg-navy-700/10 animate-pulse' : ''}`} aria-hidden="true" />
                  )}
                </div>
                {cols.map(c => {
                  const v = c.value(s, sr);
                  const pending = v == null && seriesLoading && (view === 'perf' ? c.key !== 'dv' : c.key === 'avgvol');
                  return (
                    <div key={c.key} role="cell" className="text-right text-sm tabular-nums">
                      {pending ? (
                        <span className="inline-block h-3 w-14 rounded bg-navy-700/10 animate-pulse align-middle" aria-hidden="true" />
                      ) : c.tone === 'chip' ? (
                        <span className={`inline-block rounded-md px-2 py-1 font-bold ${toneChip(v)}`}>{c.format(v)}</span>
                      ) : (
                        <span className={c.tone === 'text' ? `font-semibold ${toneText(v)}` : c.key === 'price' ? 'font-bold text-navy-700' : 'text-navy-700'}>{c.format(v)}</span>
                      )}
                    </div>
                  );
                })}
                <div role="cell" className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleComparison(s)}
                    aria-pressed={comparing}
                    aria-label={comparing ? `Retirer ${s.symbol} de la comparaison` : `Ajouter ${s.symbol} à la comparaison`}
                    title={comparing ? 'Retirer de la comparaison' : 'Comparer'}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${comparing ? 'bg-navy-700 text-white' : 'ring-1 ring-navy-700/15 text-slate-500 hover:text-navy-700 hover:ring-navy-700/40'}`}
                  >
                    {comparing ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleWatch(s.symbol)}
                    aria-pressed={watched}
                    aria-label={watched ? `Retirer ${s.symbol} de ma watchlist` : `Ajouter ${s.symbol} à ma watchlist`}
                    title={watched ? 'Dans ma watchlist' : 'Suivre'}
                    className="w-8 h-8 rounded-lg ring-1 ring-navy-700/15 flex items-center justify-center hover:ring-brand-400 transition-colors cursor-pointer"
                  >
                    <Star className={`w-4 h-4 ${watched ? 'fill-brand-500 text-brand-500' : 'text-slate-400'}`} />
                  </button>
                </div>
              </div>
              </div>
            );
          })}

          {sorted.length === 0 && (
            <p className="py-10 text-center text-sm text-slate-500">Aucune action ne correspond à ce filtre.</p>
          )}
        </div>
      </div>
    </div>
  );
}
