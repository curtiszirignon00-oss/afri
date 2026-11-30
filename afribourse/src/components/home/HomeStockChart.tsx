// Graphique interactif de la page d'accueil (Top / Flop du jour).
// Chargé à la demande (React.lazy + apparition à l'écran) : la bibliothèque de
// graphiques ne pèse pas sur le premier affichage de l'accueil.
import { useEffect, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  CrosshairMode,
  LineStyle,
  isBusinessDay,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type Time,
} from 'lightweight-charts-line-tools';
import { API_BASE_URL } from '../../config/api';

type Period = '1M' | '3M' | '6M' | '1Y';
type Point = { time: string; value: number };

const PERIODS: { id: Period; label: string; long: string }[] = [
  { id: '1M', label: '1M', long: '1 mois' },
  { id: '3M', label: '3M', long: '3 mois' },
  { id: '6M', label: '6M', long: '6 mois' },
  { id: '1Y', label: '1A', long: '1 an' },
];

const UP = '#059669';   // vert : convention hausse
const DOWN = '#dc2626'; // rouge : convention baisse

// Cache mémoire partagé : changer de période puis revenir ne refait pas l'appel
const cache = new Map<string, Point[]>();

function formatDate(t: Time | string): string {
  let d: Date;
  if (typeof t === 'string') d = new Date(`${t}T00:00:00Z`);
  else if (isBusinessDay(t)) d = new Date(Date.UTC(t.year, t.month - 1, t.day));
  else d = new Date((t as number) * 1000);
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const fmtPrice = (n: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n);
const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2).replace('.', ',')} %`;

export default function HomeStockChart({ symbol, height = 180 }: { symbol: string; height?: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const baseLineRef = useRef<IPriceLine | null>(null);
  const dataRef = useRef<Point[]>([]);

  const [period, setPeriod] = useState<Period>('3M');
  const [data, setData] = useState<Point[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [hover, setHover] = useState<{ date: string; value: number } | null>(null);

  // ── Données : une requête par période, mise en cache ──
  useEffect(() => {
    const key = `${symbol}:${period}`;
    const cached = cache.get(key);
    if (cached) { setData(cached); setLoading(false); return; }
    const ctrl = new AbortController();
    setLoading(true);
    fetch(`${API_BASE_URL}/stocks/${encodeURIComponent(symbol)}/history?period=${period}`, {
      credentials: 'include',
      signal: ctrl.signal,
    })
      .then(r => (r.ok ? r.json() : null))
      .then(res => {
        const pts: Point[] = (res?.data ?? [])
          .filter((d: { date: string; close: number }) => d?.date && Number.isFinite(d.close))
          .map((d: { date: string; close: number }) => ({ time: String(d.date).slice(0, 10), value: d.close }));
        cache.set(key, pts);
        setData(pts);
      })
      .catch(() => { /* requête annulée ou réseau : on garde l'état précédent */ })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [symbol, period]);

  // ── Création du graphique (une fois) ──
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#64748b',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: 'rgba(11,55,92,0.35)', width: 1, style: LineStyle.Dashed, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
      rightPriceScale: { visible: false },
      leftPriceScale: { visible: false },
      timeScale: { visible: false, borderVisible: false },
      // Pas de défilement / zoom : la page doit continuer à défiler normalement sur mobile
      handleScroll: false,
      handleScale: false,
    });

    const series = chart.addAreaSeries({
      lineWidth: 2,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      lastValueVisible: false,
      priceLineVisible: false,
    });

    chart.subscribeCrosshairMove(param => {
      const price = param.seriesPrices.get(series);
      if (!param.time || !param.point || typeof price !== 'number') { setHover(null); return; }
      setHover({ date: formatDate(param.time), value: price });
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      baseLineRef.current = null;
    };
  }, [height]);

  // ── Mise à jour des données + couleur selon la performance de la période ──
  useEffect(() => {
    const series = seriesRef.current;
    if (!series || !data || data.length < 2) return;
    dataRef.current = data;
    const up = data[data.length - 1].value >= data[0].value;
    const color = up ? UP : DOWN;
    series.applyOptions({
      lineColor: color,
      topColor: `${color}33`,
      bottomColor: `${color}00`,
      crosshairMarkerBackgroundColor: color,
    });
    series.setData(data as any);
    if (baseLineRef.current) series.removePriceLine(baseLineRef.current);
    // Ligne de référence : cours au début de la période
    baseLineRef.current = series.createPriceLine({
      price: data[0].value,
      color: 'rgba(11,55,92,0.25)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      lineVisible: true,
      axisLabelVisible: false,
    } as any);
    chartRef.current?.timeScale().fitContent();
  }, [data]);

  const pts = data ?? [];
  const first = pts[0]?.value;
  const last = pts[pts.length - 1]?.value;
  const shown = hover?.value ?? last;
  const perf = first && shown != null ? ((shown - first) / first) * 100 : null;
  const periodLong = PERIODS.find(p => p.id === period)?.long ?? '';
  const empty = !loading && pts.length < 2;

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2 min-h-[28px]">
        <p className="text-xs text-slate-500 tabular-nums truncate" aria-live="polite">
          {hover
            ? <>{hover.date} · <span className="font-semibold text-navy-700">{fmtPrice(hover.value)} FCFA</span></>
            : <>Sur {periodLong}</>}
          {perf != null && (
            <span className={`ml-2 font-bold ${perf >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmtPct(perf)}</span>
          )}
        </p>

        <div role="group" aria-label="Période du graphique" className="flex items-center gap-0.5 shrink-0">
          {PERIODS.map(p => (
            <button
              key={p.id}
              type="button"
              aria-pressed={period === p.id}
              aria-label={`Afficher ${p.long}`}
              onClick={() => setPeriod(p.id)}
              className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                period === p.id ? 'bg-navy-700 text-white' : 'text-slate-500 hover:text-navy-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
        <div ref={containerRef} className="absolute inset-0" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-5 h-5 rounded-full border-2 border-navy-100 border-t-brand-500 animate-spin" />
          </div>
        )}
        {empty && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            Historique indisponible
          </div>
        )}
      </div>
    </div>
  );
}
