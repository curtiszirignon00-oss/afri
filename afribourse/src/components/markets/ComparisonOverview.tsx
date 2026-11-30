// Comparateur — vue d'ensemble : radar des cinq piliers et points forts / faibles de chaque titre.
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { ThumbsUp, ThumbsDown, Info } from 'lucide-react';
import type { Stock } from '../../hooks/useApi';
import { COMPARISON_COLORS } from './ComparisonChart';
import {
  PILLARS, strengths, type FundamentalProfile, type PillarId,
} from '../../utils/comparisonFundamentals';
import { fmt1, fmtCap, fmtPct } from './screenerUtils';

interface Props {
  stocks: Stock[];
  profiles: FundamentalProfile[];
  scores: Record<PillarId, number | null>[];
  loading: boolean;
}

const PILLAR_LABEL = Object.fromEntries(PILLARS.map(p => [p.id, p.label])) as Record<PillarId, string>;

/** Mini-courbe d'une série annuelle (résultat net) */
function MiniTrend({ values, color }: { values: (number | null)[]; color: string }) {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return <span className="text-xs text-slate-400">—</span>;
  const min = Math.min(...pts.map(p => p.v), 0);
  const max = Math.max(...pts.map(p => p.v));
  const W = 120, H = 32;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * (W - 4) + 2;
  const y = (v: number) => H - 3 - ((v - min) / (max - min || 1)) * (H - 6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-[120px] h-8" aria-hidden="true">
      {min < 0 && <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#cbd5e1" strokeDasharray="2 2" />}
      <polyline points={pts.map(p => `${x(p.i)},${y(p.v)}`).join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      {pts.map(p => <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="2" fill={color} />)}
    </svg>
  );
}

export default function ComparisonOverview({ stocks, profiles, scores, loading }: Props) {
  const ready = !loading && stocks.length >= 2;
  const radarData = PILLARS.map(p => ({
    pillar: p.label,
    ...Object.fromEntries(stocks.map((s, i) => [s.symbol, scores[i]?.[p.id] ?? 0])),
  }));
  const anyScore = scores.some(sc => PILLARS.some(p => sc[p.id] !== null));
  const mixesBanks = stocks.some(s => (s.sector ?? '').includes('Financ')) && stocks.some(s => !(s.sector ?? '').includes('Financ'));

  return (
    <div className="px-5 sm:px-6 py-5 space-y-6">
      {stocks.length < 2 ? (
        <p className="text-sm text-slate-500">Ajoutez au moins une deuxième action pour obtenir la vue d'ensemble.</p>
      ) : loading ? (
        <p className="text-sm text-slate-500">Chargement des comptes publiés…</p>
      ) : !anyScore ? (
        <p className="text-sm text-slate-500">Les comptes publiés de ces titres ne permettent pas encore de les comparer.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-start">
          {/* Radar */}
          <figure className="lg:sticky lg:top-0 bg-white">
            <div className="h-72 sm:h-80">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData} outerRadius="72%">
                  <PolarGrid stroke="#e2e8f0" />
                  <PolarAngleAxis dataKey="pillar" tick={{ fill: '#0B375C', fontSize: 12, fontWeight: 600 }} />
                  <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                  {stocks.map((s, i) => (
                    <Radar
                      key={s.id}
                      name={s.symbol}
                      dataKey={s.symbol}
                      stroke={COMPARISON_COLORS[i % COMPARISON_COLORS.length]}
                      fill={COMPARISON_COLORS[i % COMPARISON_COLORS.length]}
                      fillOpacity={0.12}
                      strokeWidth={2}
                    />
                  ))}
                  <Tooltip formatter={(v) => `${Math.round(Number(v))} / 100`} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
            <figcaption className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs font-semibold text-navy-700">
              {stocks.map((s, i) => (
                <span key={s.id} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: COMPARISON_COLORS[i % COMPARISON_COLORS.length] }} aria-hidden="true" />
                  {s.symbol}
                </span>
              ))}
            </figcaption>
          </figure>

          {/* Fiche par titre */}
          <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
            {stocks.map((s, i) => {
              const p = profiles[i];
              const { strong, weak } = strengths(scores[i]);
              const color = COMPARISON_COLORS[i % COMPARISON_COLORS.length];
              return (
                <li key={s.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-extrabold text-navy-700">
                        <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: color }} aria-hidden="true" />
                        {s.symbol}
                        <span className="font-normal text-slate-500 truncate">{s.company_name}</span>
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {strong.map(id => (
                          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700">
                            <ThumbsUp className="w-3 h-3" aria-hidden="true" /> {PILLAR_LABEL[id]}
                          </span>
                        ))}
                        {weak.map(id => (
                          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                            <ThumbsDown className="w-3 h-3" aria-hidden="true" /> {PILLAR_LABEL[id]}
                          </span>
                        ))}
                        {strong.length === 0 && weak.length === 0 && (
                          <span className="text-[11px] text-slate-500">Dans la moyenne de la sélection</span>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <MiniTrend values={p.series.netIncome} color={color} />
                      <p className="text-[11px] text-slate-500">
                        Résultat net {p.years.length > 1 ? `${p.years[0]}–${p.years[p.years.length - 1]}` : ''}
                      </p>
                    </div>
                  </div>
                  {/* Évolution sur 1 an : chiffre d'affaires et résultat net */}
                  {p.lastYear !== null ? (
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      {([["Chiffre d'affaires", p.revenue, p.revenueGrowthLast], ['Résultat net', p.netIncome, p.netIncomeGrowthLast]] as const).map(([label, v, g]) => (
                        <div key={label}>
                          <dt className="text-slate-500">{label} {p.lastYear}</dt>
                          <dd className="tabular-nums">
                            <strong className="text-navy-700">{v !== null ? fmtCap(v * 1e6) : '—'}</strong>
                            {g !== null && <span className={`ml-1.5 font-semibold ${g >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmtPct(g)} sur 1 an</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">Pas de compte publié</p>
                  )}
                  {/* Ratios clés */}
                  <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                    {([['PER', p.per, 'x'], ['ROE', p.roe, '%'], ['ROA', p.roa, '%'], ['Marge nette', p.netMargin, '%'], ['Rendement', p.dividendYield, '%']] as const).map(([k, v, unit]) => (
                      <span key={k}>{k} <strong className="text-navy-700">{v === null ? '—' : unit === 'x' ? fmt1(v) : fmtPct(v, false)}</strong></span>
                    ))}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {ready && anyScore && (
        <div className="space-y-1.5 text-xs text-slate-500">
          <p className="flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
            <span>
              Notes <strong>relatives à cette sélection</strong> : 100 = meilleur des titres comparés, 0 = moins bon. Ajouter ou retirer un titre change les notes.
              {' '}{PILLARS.map(p => `${p.label} (${p.hint})`).join(' · ')}.
            </span>
          </p>
          {mixesBanks && (
            <p className="flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
              <span>Banques et entreprises non financières : marges et endettement ne se lisent pas de la même façon ; comparez de préférence des titres d'un même secteur.</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
