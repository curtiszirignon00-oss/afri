// Screener BRVM — mur de mini-graphiques (modèle « TradingView »).
// Chaque carte : tendance sur la période, performance, position dans la plage 52 semaines.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Plus } from 'lucide-react';
import type { Stock } from '../../hooks/useApi';
import { getStockLogo } from '../../utils/stockLogos';
import {
  capOf, fmtInt, fmtPct, sectorLabel, sparkPath, toneChip, toneFill, toneStroke, toneText,
  type ScreenerSeries,
} from './screenerUtils';

type Period = '1W' | '1M' | '3M' | '1Y';
const PERIODS: { key: Period; label: string; long: string }[] = [
  { key: '1W', label: '1S', long: '1 semaine' },
  { key: '1M', label: '1M', long: '1 mois' },
  { key: '3M', label: '3M', long: '3 mois' },
  { key: '1Y', label: '1A', long: '1 an glissant' },
];
type SortKey = 'perf' | 'cap' | 'name';

interface Props {
  stocks: Stock[];
  series: Record<string, ScreenerSeries> | undefined;
  seriesLoading: boolean;
  isInComparison: (s: Stock) => boolean;
  onToggleComparison: (s: Stock) => void;
}

export default function StockCardsWall({ stocks, series, seriesLoading, isInComparison, onToggleComparison }: Props) {
  const [period, setPeriod] = useState<Period>('1M');
  const [sortKey, setSortKey] = useState<SortKey>('perf');
  const [grouped, setGrouped] = useState(true);
  const periodLong = PERIODS.find(p => p.key === period)!.long;

  const cards = useMemo(() => stocks.map(s => {
    const sr = series?.[s.symbol];
    const pts = sr?.spark[period] ?? [];
    const perf = sr?.perf[period] ?? null;
    return { s, sr, pts, perf };
  }), [stocks, series, period]);

  const sections = useMemo(() => {
    const sorter = (a: typeof cards[number], b: typeof cards[number]) => {
      if (sortKey === 'name') return a.s.symbol.localeCompare(b.s.symbol);
      if (sortKey === 'cap') return (capOf(b.s) ?? 0) - (capOf(a.s) ?? 0);
      return (b.perf ?? -Infinity) - (a.perf ?? -Infinity);
    };
    const make = (title: string, list: typeof cards) => {
      const withPerf = list.filter(c => c.perf != null);
      const avg = withPerf.length ? withPerf.reduce((t, c) => t + (c.perf as number), 0) / withPerf.length : null;
      return { title, list: [...list].sort(sorter), avg };
    };
    if (!grouped) return [make('Toutes les actions', cards)];
    const bySector = new Map<string, typeof cards>();
    for (const c of cards) {
      const k = sectorLabel(c.s.sector);
      bySector.set(k, [...(bySector.get(k) ?? []), c]);
    }
    return [...bySector.entries()].sort((a, b) => b[1].length - a[1].length).map(([t, l]) => make(t, l));
  }, [cards, grouped, sortKey]);

  return (
    <div className="space-y-8">
      {/* Barre de réglages */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white ring-1 ring-navy-700/10 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[13px] font-semibold text-slate-500">Période</span>
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Période">
            {PERIODS.map(p => (
              <button key={p.key} type="button" aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}
                className={`min-w-[48px] h-9 px-3 rounded-md text-sm font-bold transition cursor-pointer ${period === p.key ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-slate-500">Trier par</span>
          {([['perf', 'Performance'], ['cap', 'Capitalisation'], ['name', 'Nom']] as [SortKey, string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={sortKey === k} onClick={() => setSortKey(k)}
              className={`h-9 px-3.5 rounded-full text-[13px] font-semibold transition cursor-pointer ${sortKey === k ? 'bg-navy-700 text-white' : 'bg-white text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40'}`}>
              {l}
            </button>
          ))}
          <button type="button" role="switch" aria-checked={grouped} onClick={() => setGrouped(g => !g)}
            className="flex items-center gap-2 h-9 px-3.5 rounded-lg text-[13px] font-semibold text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40 cursor-pointer">
            <span className={`relative inline-block w-[30px] h-[18px] rounded-full transition-colors ${grouped ? 'bg-brand-500' : 'bg-slate-300'}`}>
              <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-all ${grouped ? 'left-[14px]' : 'left-[2px]'}`} />
            </span>
            Grouper par secteur
          </button>
        </div>
      </div>

      {sections.map(sec => (
        <section key={sec.title} aria-label={sec.title} className="space-y-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-navy-700/10 pb-2.5">
            <div className="flex items-baseline gap-3">
              <h2 className="text-xl font-extrabold text-navy-700">{sec.title}</h2>
              <span className="text-[13px] text-slate-500">{sec.list.length} action{sec.list.length > 1 ? 's' : ''}</span>
            </div>
            {sec.avg != null && (
              <p className="text-[13px] text-slate-500">Moyenne {periodLong} : <strong className={toneText(sec.avg)}>{fmtPct(sec.avg)}</strong></p>
            )}
          </div>

          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3.5">
            {sec.list.map(({ s, sr, pts, perf }) => {
              const logo = getStockLogo(s.symbol, s.logo_url);
              const line = sparkPath(pts, 260, 64);
              const lo = sr?.low52, hi = sr?.high52;
              const pos = lo != null && hi != null && hi > lo ? Math.max(0, Math.min(100, ((s.current_price - lo) / (hi - lo)) * 100)) : null;
              const comparing = isInComparison(s);
              return (
                <article key={s.id} className="group relative flex flex-col gap-3 rounded-xl bg-white ring-1 ring-navy-700/10 p-4 transition hover:ring-navy-700/25 hover:shadow-lg hover:shadow-navy-900/5">
                  <div className="flex justify-between gap-2.5">
                    <div className="flex gap-2.5 min-w-0">
                      {logo ? (
                        <img src={logo} alt="" loading="lazy" decoding="async" className="w-[34px] h-[34px] rounded-lg object-contain bg-white ring-1 ring-navy-700/10 shrink-0" onError={e => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                      ) : (
                        <span className="w-[34px] h-[34px] rounded-lg bg-navy-50 text-navy-700 text-[11px] font-extrabold flex items-center justify-center shrink-0">{s.symbol.slice(0, 2)}</span>
                      )}
                      <div className="min-w-0">
                        {/* Lien étiré : toute la carte ouvre la fiche */}
                        <Link to={`/stock/${s.symbol}`} state={s} className="block text-[15px] font-extrabold text-navy-700 group-hover:text-brand-700 transition-colors after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-400">
                          {s.symbol}
                        </Link>
                        <p className="text-xs text-slate-500 truncate">{s.company_name}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-base font-extrabold text-navy-700 tabular-nums">{fmtInt(s.current_price)} <span className="text-[11px] font-semibold text-slate-500">F</span></p>
                      {perf != null ? (
                        <span className={`inline-block mt-0.5 rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums ${toneChip(perf)}`}>{fmtPct(perf)}</span>
                      ) : seriesLoading ? (
                        <span className="inline-block mt-1 h-4 w-14 rounded bg-navy-700/10 animate-pulse" aria-hidden="true" />
                      ) : null}
                    </div>
                  </div>

                  {pts.length > 1 ? (
                    <svg width="100%" height="64" viewBox="0 0 260 64" preserveAspectRatio="none" role="img" aria-label={`Tendance sur ${periodLong} : ${fmtPct(perf)}`}>
                      <path d={`${line}L260 64L0 64Z`} fill={toneFill(perf)} />
                      <path d={line} fill="none" stroke={toneStroke(perf)} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                  ) : (
                    <div className={`h-16 rounded-lg ${seriesLoading ? 'bg-navy-700/[0.05] animate-pulse' : 'bg-slate-50'}`} aria-hidden="true" />
                  )}

                  {pos != null && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>Bas 52 s. {fmtInt(lo)}</span><span>Haut {fmtInt(hi)}</span>
                      </div>
                      <div className="relative h-1.5 rounded-full bg-slate-200" aria-label={`Position dans la plage 52 semaines : ${Math.round(pos)} %`} role="img">
                        <span className="absolute -top-[3px] h-3 w-3 -ml-1.5 rounded-full bg-navy-700 ring-2 ring-white" style={{ left: `${pos}%` }} />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 border-t border-navy-700/[0.07] pt-2.5 text-xs text-slate-500">
                    <span>Jour <strong className={toneText(s.daily_change_percent)}>{fmtPct(s.daily_change_percent)}</strong></span>
                    <span>Vol. <strong className="text-navy-700">{fmtInt(s.volume)}</strong></span>
                    <button
                      type="button"
                      onClick={() => onToggleComparison(s)}
                      aria-pressed={comparing}
                      aria-label={comparing ? `Retirer ${s.symbol} de la comparaison` : `Comparer ${s.symbol}`}
                      className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors cursor-pointer ${comparing ? 'bg-navy-700 text-white' : 'text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40'}`}
                    >
                      {comparing ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} Comparer
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <p className="text-xs text-slate-500">Performances en glissement (1A = 12 mois glissants, pas depuis le 1er janvier). Cours ajustés des fractionnements.</p>
    </div>
  );
}
