// src/components/markets/ComparisonChart.tsx
// Évolution comparée : variation en % depuis le début de la période (0 % au départ), ce qui
// rend comparables des titres à 4 000 F et à 37 000 F ; bascule possible vers les cours en FCFA.
import { useMemo, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';
import { useStockHistory } from '../../hooks/useStockHistory';
import PeriodSelector, { type ComparisonPeriod } from './PeriodSelector';
import type { Stock } from '../../hooks/useApi';
import { fmtInt, fmtPct } from './screenerUtils';

/** Couleurs des séries : bleu marine et orange du logo d'abord, puis teintes dérivées. */
export const COMPARISON_COLORS = ['#0B375C', '#F48418', '#4F7BA6', '#8C430B', '#64748B', '#D86C0B'];

interface ComparisonChartProps {
    stocks: Stock[];
    period: ComparisonPeriod;
    onPeriodChange: (period: ComparisonPeriod) => void;
}

export default function ComparisonChart({ stocks, period, onPeriodChange }: ComparisonChartProps) {
    const symbols = stocks.map(s => s.symbol);
    const { data, isLoading, error } = useStockHistory(symbols, period);

    /** Variation en % depuis le début de la période (par défaut) ou cours bruts en FCFA */
    const [mode, setMode] = useState<'pct' | 'price'>('pct');

    // Variation : (cours / premier cours connu − 1) × 100 ; le cours est gardé pour l'infobulle
    const { rows, perf } = useMemo(() => {
        const first: Record<string, number> = {};
        const last: Record<string, number> = {};
        const out = (data ?? []).map(row => {
            const r: Record<string, number | string> = { date: row.date };
            for (const sym of symbols) {
                const v = Number(row[sym]);
                if (!isFinite(v) || v <= 0) continue;
                if (first[sym] == null) first[sym] = v;
                last[sym] = v;
                r[sym] = Math.round((v / first[sym] - 1) * 10000) / 100;
                r[`${sym}__price`] = v;
            }
            return r;
        });
        const p: Record<string, number | null> = {};
        for (const sym of symbols) p[sym] = first[sym] && last[sym] ? (last[sym] / first[sym] - 1) * 100 : null;
        return { rows: out, perf: p };
    }, [data, symbols.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

    const formatX = (value: string) => {
        const d = new Date(value);
        return period >= 365
            ? d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' })
            : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    };

    return (
        <div className="px-5 sm:px-6 py-5">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
                <div>
                    <h3 className="text-base font-extrabold text-navy-700">Évolution comparée</h3>
                    <p className="text-xs text-slate-500">
                        {mode === 'pct' ? 'Variation depuis le début de la période' : 'Cours en FCFA'} · cours ajustés des fractionnements
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg ring-1 ring-navy-700/15 p-0.5" role="group" aria-label="Unité">
                        {([['pct', 'Variation (%)'], ['price', 'Cours (FCFA)']] as const).map(([k, l]) => (
                            <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k}
                                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${mode === k ? 'bg-navy-700 text-white' : 'text-slate-600 hover:text-navy-700'}`}>
                                {l}
                            </button>
                        ))}
                    </div>
                    <PeriodSelector selected={period} onChange={onPeriodChange} />
                </div>
            </div>

            {isLoading ? (
                <div className="flex items-center justify-center h-72" role="status">
                    <div className="animate-spin rounded-full h-10 w-10 border-[3px] border-navy-100 border-t-brand-500" />
                </div>
            ) : error ? (
                <p className="h-72 flex items-center justify-center text-sm text-red-600">Impossible de charger l'historique.</p>
            ) : rows.length === 0 ? (
                <p className="h-72 flex items-center justify-center text-sm text-slate-500">Pas d'historique pour cette période.</p>
            ) : (
                <>
                    <ResponsiveContainer width="100%" height={320}>
                        <LineChart data={rows} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                            <CartesianGrid stroke="#E2E8F0" vertical={false} />
                            <XAxis dataKey="date" tickFormatter={formatX} stroke="#94A3B8" tick={{ fontSize: 11 }} minTickGap={28} />
                            <YAxis
                                stroke="#94A3B8" tick={{ fontSize: 11 }} domain={['auto', 'auto']} width={mode === 'pct' ? 52 : 60}
                                tickFormatter={(v: number) => (mode === 'pct' ? `${v > 0 ? '+' : ''}${Math.round(v)} %` : fmtInt(v))}
                            />
                            {mode === 'pct' && <ReferenceLine y={0} stroke="#0B375C" strokeOpacity={0.35} strokeDasharray="4 4" />}
                            <Tooltip
                                contentStyle={{ backgroundColor: '#fff', border: '1px solid rgba(11,55,92,0.12)', borderRadius: 10, padding: '10px 12px', fontSize: 12 }}
                                labelFormatter={(label) => new Date(label as string).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                                formatter={((_value: unknown, name: unknown, item: { payload?: Record<string, number> }) => {
                                    const sym = String(name);
                                    const price = item?.payload?.[`${sym}__price`];
                                    const pct = item?.payload?.[sym];
                                    return [`${fmtPct(pct)} · ${fmtInt(price)} FCFA`, sym];
                                }) as any}
                            />
                            {stocks.map((s, i) => (
                                <Line key={s.id} type="monotone" dataKey={mode === 'pct' ? s.symbol : `${s.symbol}__price`} name={s.symbol} stroke={COMPARISON_COLORS[i % COMPARISON_COLORS.length]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls />
                            ))}
                        </LineChart>
                    </ResponsiveContainer>

                    <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                        {stocks.map((s, i) => (
                            <li key={s.id} className="flex items-center gap-2 text-sm">
                                <span className="h-0.5 w-4 rounded-full" style={{ background: COMPARISON_COLORS[i % COMPARISON_COLORS.length] }} aria-hidden="true" />
                                <span className="font-bold text-navy-700">{s.symbol}</span>
                                <span className={`font-semibold tabular-nums ${perf[s.symbol] == null ? 'text-slate-400' : perf[s.symbol]! >= 0 ? 'text-green-700' : 'text-red-600'}`}>
                                    {fmtPct(perf[s.symbol])}
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}
