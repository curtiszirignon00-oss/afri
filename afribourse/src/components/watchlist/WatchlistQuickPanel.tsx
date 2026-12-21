// Panneau de détails rapide (modèle TradingView) : au clic sur une ligne de la watchlist,
// graphique interactif, Score SIMBA, chiffres clés, alertes et dernières actualités du titre,
// sans quitter la page.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight, Bell, ExternalLink, Newspaper, Pencil, StickyNote, X } from 'lucide-react';
import { BRVM_NEWS_META } from 'virtual:brvm-news-meta';
import { useStockHistory } from '../../hooks/useStockHistory';
import { useStockNews } from '../../hooks/useStockDetails';
import type { ComparisonPeriod } from '../markets/PeriodSelector';
import { fmt1, fmtCap, fmtInt, fmtPct, capOf, toneText } from '../markets/screenerUtils';
import { LEVEL_STYLE, positionColor } from '../../services/gscoreApi';
import { getStockLogo } from '../../utils/stockLogos';
import type { PriceAlert } from '../../types';
import { describeAlert } from '../../utils/alertRules';
import {
  chgAbsOf, chgPctOf, flagHex, logoOf, nameOf, priceOf, rangePos, sectorOf, snapshotOf, volumeOf, type WRow,
} from './watchlistModel';

interface Props {
  row: WRow;
  alerts: PriceAlert[];
  onClose: () => void;
  onOpenAlerts: () => void;
  onEdit: () => void;
}

const PERIODS: { id: ComparisonPeriod; label: string }[] = [
  { id: 30, label: '1M' }, { id: 90, label: '3M' }, { id: 180, label: '6M' }, { id: 365, label: '1A' },
];
const dateFr = (d: string, long = false) =>
  new Date(d).toLocaleDateString('fr-FR', long ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });

function Fig({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-sm font-bold tabular-nums ${tone ?? 'text-navy-700'}`}>{value}</dd>
    </div>
  );
}

export default function WatchlistQuickPanel({ row, alerts, onClose, onOpenAlerts, onEdit }: Props) {
  const t = row.ticker;
  const [period, setPeriod] = useState<ComparisonPeriod>(90);
  const { data: hist = [], isLoading: histLoading } = useStockHistory([t], period);
  const { data: news = [] } = useStockNews(t, 3);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const points = useMemo(() => hist
    .map(p => ({ date: p.date, v: typeof p[t] === 'number' ? (p[t] as number) : parseFloat(String(p[t])) }))
    .filter(p => isFinite(p.v)), [hist, t]);
  const first = points[0]?.v, last = points[points.length - 1]?.v;
  const periodPerf = first && last ? (last / first - 1) * 100 : null;
  const up = (periodPerf ?? 0) >= 0;
  const stroke = up ? '#047857' : '#DC2626';

  const articles = useMemo(() => BRVM_NEWS_META
    .filter(a => a.tickers?.some((x: { ticker: string }) => x.ticker === t))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 3), [t]);

  const price = priceOf(row), chg = chgPctOf(row), chgAbs = chgAbsOf(row);
  const snap = snapshotOf(row);
  const g = row.g;
  const logo = getStockLogo(t, logoOf(row));
  const pos = rangePos(row);
  const flag = flagHex(row.item?.flag);
  const activeAlerts = alerts.filter(a => a.is_active);

  return (
    <>
      <div className="fixed inset-0 z-[55] bg-navy-900/40 lg:bg-transparent" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-label={`Détails ${t}`}
        className="fixed z-[56] inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl lg:rounded-none lg:inset-x-auto lg:right-0 lg:top-0 lg:bottom-0 lg:max-h-none lg:w-[420px] bg-white shadow-2xl lg:border-l border-navy-700/10 overflow-y-auto overscroll-contain">
        {/* En-tête */}
        <div className="sticky top-0 z-10 bg-white px-5 pt-4 pb-3 border-b border-navy-700/10">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-navy-700/15 lg:hidden" aria-hidden="true" />
          <div className="flex items-start gap-3">
            {logo ? <img src={logo} alt="" loading="lazy" decoding="async" className="w-10 h-10 rounded-lg object-contain bg-white ring-1 ring-navy-700/10 shrink-0" onError={e => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
              : <span className="w-10 h-10 rounded-lg bg-navy-50 text-navy-700 text-xs font-extrabold flex items-center justify-center shrink-0">{t.slice(0, 2)}</span>}
            <div className="flex-1 min-w-0">
              <p className="flex items-center gap-1.5 text-lg font-extrabold text-navy-700">
                {t}{flag && <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: flag }} aria-label="Drapeau" />}
              </p>
              <p className="text-xs text-slate-500 truncate">{nameOf(row)}{sectorOf(row) ? ` · ${sectorOf(row)}` : ''}</p>
            </div>
            <button onClick={onClose} className="p-2 -mr-2 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]" aria-label="Fermer le panneau"><X className="w-5 h-5" /></button>
          </div>
          <div className="mt-3 flex items-end justify-between gap-3">
            <div>
              <p className="text-2xl font-extrabold text-navy-700 tabular-nums leading-none">{fmtInt(price)} <span className="text-sm font-semibold text-slate-400">FCFA</span></p>
              <p className={`mt-1 text-sm font-bold tabular-nums ${toneText(chg)}`}>
                {chgAbs != null && `${chgAbs > 0 ? '+' : chgAbs < 0 ? '−' : ''}${fmtInt(Math.abs(chgAbs))} `}({fmtPct(chg)}) <span className="font-normal text-slate-400">aujourd'hui</span>
              </p>
            </div>
            <Link to={`/stock/${t}`} className="inline-flex items-center gap-1 text-xs font-bold text-navy-700 hover:text-brand-700">
              Fiche complète <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <div className="px-5 py-4 space-y-6">
          {/* Graphique */}
          <section aria-label="Graphique">
            <div className="flex items-center justify-between mb-2">
              <span className={`text-xs font-bold tabular-nums ${toneText(periodPerf)}`}>{periodPerf != null ? `${fmtPct(periodPerf)} sur la période` : ''}</span>
              <div className="inline-flex rounded-lg bg-navy-700/[0.05] p-0.5" role="tablist" aria-label="Période">
                {PERIODS.map(p => (
                  <button key={p.id} role="tab" aria-selected={period === p.id} onClick={() => setPeriod(p.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${period === p.id ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="h-44">
              {points.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={points} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                    <defs>
                      <linearGradient id={`qp-${t}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={stroke} stopOpacity={0.18} />
                        <stop offset="95%" stopColor={stroke} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="date" hide />
                    <YAxis domain={['auto', 'auto']} hide />
                    <Tooltip
                      cursor={{ stroke: '#0B375C', strokeOpacity: 0.25 }}
                      contentStyle={{ borderRadius: 8, border: '1px solid rgba(11,55,92,0.12)', fontSize: 12 }}
                      labelFormatter={l => dateFr(String(l), true)}
                      formatter={v => [`${fmtInt(Number(v))} FCFA`, 'Clôture']}
                    />
                    <Area type="monotone" dataKey="v" stroke={stroke} strokeWidth={1.8} fill={`url(#qp-${t})`} dot={false} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className={`h-full rounded-lg ${histLoading ? 'bg-navy-700/[0.05] animate-pulse' : 'flex items-center justify-center text-xs text-slate-400'}`}>
                  {!histLoading && 'Historique indisponible'}
                </div>
              )}
            </div>
          </section>

          {/* Séance et chiffres clés */}
          <dl className="grid grid-cols-3 gap-x-4 gap-y-3 pb-5 border-b border-navy-700/10">
            <Fig label="Plus haut" value={fmtInt(row.item?.day_high)} />
            <Fig label="Plus bas" value={fmtInt(row.item?.day_low)} />
            <Fig label="Volume" value={fmtInt(volumeOf(row))} />
            <Fig label="PER" value={fmt1(snap.per)} />
            <Fig label="Rdt div." value={fmtPct(snap.dividend_yield, false)} />
            <Fig label="Capitalisation" value={fmtCap((row.stock ? capOf(row.stock) : null) ?? row.item?.market_cap ?? null)} />
            <Fig label="RSI 14" value={snap.rsi14 != null ? String(Math.round(snap.rsi14)) : '—'} />
            <Fig label="1 an" value={fmtPct(row.series?.perf['1Y'])} tone={toneText(row.series?.perf['1Y'])} />
            <Fig label="Position 52 sem." value={pos != null ? `${Math.round(pos * 100)} %` : '—'} />
          </dl>
          {row.item?.session_date && <p className="-mt-4 text-[11px] text-slate-400">Plus haut / plus bas : séance du {dateFr(row.item.session_date, true)}</p>}

          {/* Score SIMBA */}
          <section aria-label="Score SIMBA" className="pb-5 border-b border-navy-700/10">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-navy-700">Score SIMBA</h3>
              <Link to="/score-simba" className="text-xs font-semibold text-slate-500 hover:text-brand-700">Comprendre le score</Link>
            </div>
            {g ? (
              <>
                <div className="mt-2 flex items-center gap-3">
                  <span className="text-3xl font-extrabold text-navy-700 tabular-nums">{g.note}<span className="text-sm text-slate-400">/100</span></span>
                  <span className={`text-xs font-bold px-2 py-1 rounded-full ${LEVEL_STYLE[g.level].chip}`}>{g.level}</span>
                  {g.rank != null && <span className="ml-auto text-[11px] text-slate-400">{g.rank}ᵉ sur {g.universe}</span>}
                </div>
                {g.components ? <ul className="mt-3 space-y-1.5">
                  {([
                    ['Fondamentaux', g.components.fondamentaux.percentile],
                    ['Valorisation', g.components.valorisation.percentile],
                    ['Derniers résultats', g.components.resultats.percentile],
                    ['Tendance', g.components.tendance.percentile],
                  ] as const).map(([label, p]) => (
                    <li key={label} className="flex items-center gap-2 text-xs">
                      <span className="w-32 text-slate-500">{label}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-navy-700/10 overflow-hidden">
                        {p != null && <span className="block h-full rounded-full" style={{ width: `${p}%`, backgroundColor: positionColor(p) }} />}
                      </span>
                      <span className="w-7 text-right tabular-nums text-navy-700">{p ?? '—'}</span>
                    </li>
                  ))}
                </ul> : <p className="mt-2 text-xs text-slate-500">Le détail des quatre composantes est inclus dans la formule Investisseur.</p>}
                {g.reliability && g.reliability.warnings.length > 0 && <p className="mt-2 text-[11px] text-slate-400">{g.reliability.warnings[0]}</p>}
              </>
            ) : <p className="mt-2 text-xs text-slate-500">Pas de Score SIMBA pour ce titre (historique ou données insuffisants).</p>}
          </section>

          {/* Alertes */}
          <section aria-label="Alertes" className="pb-5 border-b border-navy-700/10">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-navy-700">Alertes</h3>
              <button onClick={onOpenAlerts} className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700 hover:text-brand-800">
                <Bell className="w-3.5 h-3.5" aria-hidden="true" /> {activeAlerts.length ? 'Gérer' : 'Créer une alerte'}
              </button>
            </div>
            {activeAlerts.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {activeAlerts.slice(0, 4).map(a => <li key={a.id} className="text-xs text-navy-700">• {a.label ? <strong>{a.label} : </strong> : null}{describeAlert(a)}</li>)}
              </ul>
            ) : <p className="mt-1 text-xs text-slate-500">Aucune alerte active. Combinez cours, volume, Score SIMBA ou RSI pour être prévenu au bon moment.</p>}
          </section>

          {/* Note */}
          <section aria-label="Note personnelle" className="pb-5 border-b border-navy-700/10">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-navy-700">Ma note</h3>
              <button onClick={onEdit} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700"><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Modifier</button>
            </div>
            {row.item?.note || row.item?.tags?.length || row.item?.entry_price ? (
              <div className="mt-1.5 space-y-1 text-xs text-slate-600">
                {row.item?.entry_price != null && <p>Prix d'entrée : <strong className="text-navy-700 tabular-nums">{fmtInt(row.item.entry_price)} FCFA</strong>{row.item.pnl_pct != null && <span className={`ml-1 font-bold ${toneText(row.item.pnl_pct)}`}>({fmtPct(row.item.pnl_pct)})</span>}</p>}
                {row.item?.note && <p className="flex gap-1.5"><StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-300" aria-hidden="true" />{row.item.note}</p>}
                {!!row.item?.tags?.length && <p className="text-navy-700">{row.item.tags.map(x => `#${x}`).join(' ')}</p>}
              </div>
            ) : <p className="mt-1 text-xs text-slate-500">Notez pourquoi vous suivez ce titre et votre prix d'entrée.</p>}
          </section>

          {/* Actualités */}
          <section aria-label="Actualités">
            <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-navy-700"><Newspaper className="w-4 h-4" aria-hidden="true" /> Dernières actualités</h3>
            {articles.length === 0 && news.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">Aucune actualité récente sur ce titre.</p>
            ) : (
              <ul className="mt-2 divide-y divide-navy-700/10">
                {articles.map(a => (
                  <li key={a.id} className="py-2.5">
                    <Link to={`/news/${a.id}`} className="group block">
                      <p className="text-sm font-semibold text-navy-700 group-hover:text-brand-700 leading-snug">{a.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{a.category} · {dateFr(a.publishedAt)}</p>
                    </Link>
                  </li>
                ))}
                {news.slice(0, Math.max(0, 4 - articles.length)).map(n => {
                  const safe = n.url && /^https?:\/\//i.test(n.url) ? n.url : null;
                  const body = (
                    <>
                      <p className="text-sm font-semibold text-navy-700 group-hover:text-brand-700 leading-snug">{n.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{n.source}{n.published_at ? ` · ${dateFr(n.published_at)}` : ''}</p>
                    </>
                  );
                  return (
                    <li key={`n-${n.id}`} className="py-2.5">
                      {safe ? <a href={safe} target="_blank" rel="noopener noreferrer" className="group block">{body}</a> : body}
                    </li>
                  );
                })}
              </ul>
            )}
            <Link to={`/stock/${t}`} className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-navy-700 hover:text-brand-700">
              Analyse complète, graphique et ordres <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </section>
        </div>
      </aside>
    </>
  );
}
