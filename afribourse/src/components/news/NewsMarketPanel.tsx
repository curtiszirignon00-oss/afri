// Panneau de droite de /news : marchés BRVM (indices / actions) + accès rapide à SIMBA.
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Loader2 } from 'lucide-react';
import { apiFetch, useStocks } from '../../hooks/useApi';

type IndexItem = { index_name: string; value: number; daily_change_percent: number; perf: Record<string, number | null> };
type Point = { date: string; close: number };

const INDEX_LABELS: Record<string, string> = {
  'BRVM COMPOSITE': 'BRVM Composite',
  'BRVM 30': 'BRVM 30',
  'BRVM - PRESTIGE': 'BRVM Prestige',
  'BRVM - PRINCIPAL': 'BRVM Principal',
  'BRVM - SERVICES FINANCIERS': 'Services financiers',
  'BRVM - TELECOMMUNICATIONS': 'Télécoms',
  'BRVM - CONSOMMATION DE BASE': 'Conso. de base',
  'BRVM - CONSOMMATION DISCRETIONNAIRE': 'Conso. discrét.',
  'BRVM - INDUSTRIELS': 'Industriels',
  'BRVM - ENERGIE': 'Énergie',
  'BRVM - SERVICES PUBLICS': 'Services publics',
};
const INDEX_ORDER = Object.keys(INDEX_LABELS);

const PERIODS = [
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: '1Y', label: '1A' },
  { value: 'ALL', label: 'Max' },
];

const fmt = (v: number, d = 2) => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const tone = (v: number) => (v > 0 ? 'text-green-700' : v < 0 ? 'text-red-600' : 'text-slate-500');

/** Courbe en aire, légère (SVG), avec lecture au survol. */
function AreaChart({ points, loading }: { points: Point[]; loading: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 320, H = 150, PAD_R = 44, PAD_B = 18;

  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const vals = points.map(p => p.close);
    const min = Math.min(...vals), max = Math.max(...vals);
    const range = max - min || 1;
    const x = (i: number) => (i / (points.length - 1)) * (W - PAD_R);
    const y = (v: number) => 6 + (1 - (v - min) / range) * (H - PAD_B - 12);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(' ');
    const area = `${line} L${x(points.length - 1).toFixed(1)},${H - PAD_B} L0,${H - PAD_B} Z`;
    const up = vals[vals.length - 1] >= vals[0];
    return { min, max, x, y, line, area, up };
  }, [points]);

  if (loading) return <div className="h-[150px] flex items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>;
  if (!geo) return <div className="h-[150px] flex items-center justify-center text-xs text-slate-400">Historique indisponible</div>;

  const color = geo.up ? '#059669' : '#DC2626';
  const first = points[0], last = points[points.length - 1];
  const h = hover != null ? points[hover] : null;
  const dateLabel = (d: string) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const rel = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(points.length - 1, Math.round((rel / (W - PAD_R)) * (points.length - 1)))));
  };

  return (
    <div className="relative">
      <div className="h-5 text-xs text-slate-600">
        {h && <span><span className="font-semibold text-navy-700 tabular-nums">{fmt(h.close)}</span> · {dateLabel(h.date)}</span>}
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto touch-none" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Évolution sur la période">
        <defs>
          <linearGradient id="newsArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.18" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[geo.max, (geo.max + geo.min) / 2, geo.min].map((v, i) => (
          <g key={i}>
            <line x1="0" x2={W - PAD_R} y1={geo.y(v)} y2={geo.y(v)} stroke="rgba(11,55,92,0.07)" />
            <text x={W - PAD_R + 4} y={geo.y(v) + 3} fontSize="9" fill="#94A3B8">{fmt(v, v >= 1000 ? 0 : 2)}</text>
          </g>
        ))}
        <path d={geo.area} fill="url(#newsArea)" />
        <path d={geo.line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
        {hover != null && (
          <>
            <line x1={geo.x(hover)} x2={geo.x(hover)} y1="0" y2={H - PAD_B} stroke="#0B375C" strokeDasharray="3 3" strokeOpacity="0.4" />
            <circle cx={geo.x(hover)} cy={geo.y(points[hover].close)} r="3" fill={color} stroke="#fff" strokeWidth="1.5" />
          </>
        )}
        <text x="0" y={H - 4} fontSize="9" fill="#94A3B8">{dateLabel(first.date)}</text>
        <text x={W - PAD_R} y={H - 4} fontSize="9" fill="#94A3B8" textAnchor="end">{dateLabel(last.date)}</text>
      </svg>
    </div>
  );
}

export default function NewsMarketPanel({ onAskSimba, focusTickers = [], focusTitle }: {
  onAskSimba: () => void;
  /** Actions citées par l'article à la une : affichées en premier et sélectionnées par défaut */
  focusTickers?: string[];
  focusTitle?: string;
}) {
  const [tabChoice, setTab] = useState<'indices' | 'actions' | null>(null);
  const [period, setPeriod] = useState('3M');
  const [selIndex, setSelIndex] = useState('BRVM COMPOSITE');
  const [selStock, setSelStock] = useState<string | null>(null);

  const { data: screener } = useQuery({
    queryKey: ['indices-screener'],
    queryFn: () => apiFetch<{ as_of: string; items: IndexItem[] }>('/indices/screener'),
    staleTime: 5 * 60_000,
  });
  const indices = useMemo(() => {
    const by = new Map((screener?.items ?? []).map(i => [i.index_name, i]));
    return INDEX_ORDER.map(n => by.get(n)).filter((i): i is IndexItem => !!i).slice(0, 8);
  }, [screener]);

  const { data: stocks = [] } = useStocks({});
  // Actions liées à l'article à la une, puis (si besoin) les plus grosses capitalisations
  const related = useMemo(() => {
    const by = new Map(stocks.map(s => [s.symbol, s]));
    return [...new Set(focusTickers)].map(t => by.get(t)).filter((s): s is NonNullable<typeof s> => !!s);
  }, [stocks, focusTickers]);
  const bigCaps = useMemo(() => {
    const taken = new Set(related.map(s => s.symbol));
    const fill = [...stocks].filter(s => !taken.has(s.symbol)).sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
    return [...related, ...fill].slice(0, Math.max(8, related.length));
  }, [stocks, related]);
  const relatedSet = useMemo(() => new Set(related.map(s => s.symbol)), [related]);
  // Onglet par défaut : Actions si l'article à la une cite des actions, sinon Indices
  const tab = tabChoice ?? (related.length > 0 ? 'actions' : 'indices');
  const stockSym = selStock && bigCaps.some(s => s.symbol === selStock) ? selStock : bigCaps[0]?.symbol ?? null;

  const { data: history = [], isLoading: histLoading } = useQuery({
    queryKey: ['news-panel-history', tab, tab === 'indices' ? selIndex : stockSym, period],
    enabled: tab === 'indices' || !!stockSym,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Point[]> => {
      if (tab === 'indices') {
        const r = await apiFetch<{ data: { date: string; close: number }[] }>(`/indices/history/${encodeURIComponent(selIndex)}?period=${period}`);
        return (r.data ?? []).map(d => ({ date: d.date, close: d.close }));
      }
      const r = await apiFetch<{ data: { date: string; close: number }[] }>(`/stocks/${encodeURIComponent(stockSym!)}/history?period=${period}`);
      return (r.data ?? []).map(d => ({ date: d.date, close: d.close }));
    },
  });
  const cleanHistory = useMemo(
    () => history.filter(p => p.close > 0).sort((a, b) => a.date.localeCompare(b.date)),
    [history],
  );

  const tabBtn = (key: 'indices' | 'actions', label: string) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      aria-pressed={tab === key}
      className={`pb-2 text-sm font-semibold border-b-2 transition-colors ${tab === key ? 'border-brand-500 text-navy-700' : 'border-transparent text-slate-500 hover:text-navy-700'}`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex">
      {/* Contenu marchés */}
      <div className="flex-1 min-w-0 pr-4">
        <div className="flex gap-5 border-b border-navy-700/10">
          {tabBtn('indices', 'Indices')}
          {tabBtn('actions', 'Actions')}
        </div>

        {tab === 'actions' && related.length > 0 && (
          <p className="mt-3 text-xs text-slate-500 line-clamp-2">
            <span className="font-semibold text-brand-700">Liées à l'article à la une</span>
            {focusTitle ? ` · ${focusTitle}` : ''}
          </p>
        )}

        <div className="flex gap-1 mt-3" role="group" aria-label="Période">
          {PERIODS.map(p => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPeriod(p.value)}
              aria-pressed={period === p.value}
              className={`px-2 py-1 rounded text-xs font-semibold ${period === p.value ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-500 hover:text-navy-700'}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mt-2">
          <AreaChart points={cleanHistory} loading={histLoading} />
        </div>

        <ul className="mt-2 divide-y divide-navy-700/[0.07]">
          {tab === 'indices'
            ? indices.map(i => {
                const active = i.index_name === selIndex;
                return (
                  <li key={i.index_name}>
                    <button
                      type="button"
                      onClick={() => setSelIndex(i.index_name)}
                      aria-pressed={active}
                      className={`w-full grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-2 text-left text-[13px] rounded ${active ? 'bg-navy-700/[0.06]' : 'hover:bg-navy-700/[0.03]'}`}
                    >
                      <span className="truncate font-semibold text-navy-700">{INDEX_LABELS[i.index_name] ?? i.index_name}</span>
                      <span className="tabular-nums text-slate-700">{fmt(i.value)}</span>
                      <span className={`w-14 text-right tabular-nums font-semibold ${tone(i.daily_change_percent)}`}>
                        {i.daily_change_percent > 0 ? '+' : ''}{fmt(i.daily_change_percent)} %
                      </span>
                    </button>
                  </li>
                );
              })
            : bigCaps.map(s => {
                const active = s.symbol === stockSym;
                return (
                  <li key={s.symbol}>
                    <button
                      type="button"
                      onClick={() => setSelStock(s.symbol)}
                      aria-pressed={active}
                      className={`w-full grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-2 text-left text-[13px] rounded ${active ? 'bg-navy-700/[0.06]' : 'hover:bg-navy-700/[0.03]'}`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-semibold text-navy-700">
                          {s.symbol}
                          {relatedSet.has(s.symbol) && <span className="h-1.5 w-1.5 rounded-full bg-brand-500" title="Citée dans l'article à la une" />}
                        </span>
                        <span className="block truncate text-[11px] text-slate-500">{s.company_name}</span>
                      </span>
                      <span className="tabular-nums text-slate-700">{fmt(s.current_price, 0)}</span>
                      <span className={`w-14 text-right tabular-nums font-semibold ${tone(s.daily_change_percent)}`}>
                        {s.daily_change_percent > 0 ? '+' : ''}{fmt(s.daily_change_percent)} %
                      </span>
                    </button>
                  </li>
                );
              })}
        </ul>

        <Link
          to={tab === 'indices' ? '/indices' : stockSym ? `/stock/${stockSym}` : '/markets'}
          className="mt-3 inline-block text-xs font-semibold text-navy-700 hover:text-brand-700 underline underline-offset-2"
        >
          {tab === 'indices' ? 'Tous les indices' : stockSym ? `Voir la page ${stockSym}` : 'Tous les marchés'}
        </Link>
      </div>

      {/* Rail : Marchés + Demander à SIMBA */}
      <nav aria-label="Outils" className="w-[76px] shrink-0 border-l border-navy-700/10 flex flex-col items-center gap-5 pt-1">
        <span className="flex flex-col items-center gap-1 text-[11px] font-semibold text-navy-700" aria-current="true">
          <BarChart3 className="h-6 w-6 text-brand-600" aria-hidden="true" />
          Marchés
        </span>
        <button type="button" onClick={onAskSimba} className="group flex flex-col items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-navy-700 text-center leading-tight">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-navy-700 text-sm font-black text-white group-hover:bg-navy-800 transition-colors" aria-hidden="true">
            S
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
          </span>
          Demander à SIMBA
        </button>
      </nav>
    </div>
  );
}
