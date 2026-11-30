import { useMemo, useState } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { AnnualFinancial } from '../../services/stockApi';

interface FinancialChartsProps {
  financials: AnnualFinancial[];
}

/** Famille d'unités : deux familles maximum à la fois (axe gauche + axe droit). */
type Unit = 'amount' | 'perShare' | 'pct' | 'multiple';

type SeriesDef = {
  key: string;
  label: string;
  group: 'Compte de résultat' | 'Bilan' | 'Par action' | 'Ratios';
  unit: Unit;
  color: string;
  get: (f: AnnualFinancial, prev?: AnnualFinancial) => number | null | undefined;
};

const num = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v);
const ratio = (a?: number | null, b?: number | null) => (a == null || b == null || b === 0 ? null : (a / b) * 100);

// Séries : les ratios absents de la base sont dérivés des états financiers publiés (jamais estimés)
const SERIES: SeriesDef[] = [
  { key: 'revenue', label: "Chiffre d'affaires", group: 'Compte de résultat', unit: 'amount', color: '#0B375C', get: f => f.revenue },
  { key: 'net_income', label: 'Résultat net', group: 'Compte de résultat', unit: 'amount', color: '#F48418', get: f => f.net_income },
  { key: 'total_actif', label: 'Total actif', group: 'Bilan', unit: 'amount', color: '#7FA1C4', get: f => f.total_actif },
  { key: 'equity', label: 'Capitaux propres', group: 'Bilan', unit: 'amount', color: '#4F7BA6', get: f => f.total_capitaux_propres },
  { key: 'debt', label: 'Dettes financières', group: 'Bilan', unit: 'amount', color: '#B35609', get: f => f.total_dettes_financieres },
  { key: 'eps', label: 'BNPA', group: 'Par action', unit: 'perShare', color: '#1E5A8A', get: f => f.eps },
  { key: 'dividend', label: 'Dividende / action', group: 'Par action', unit: 'perShare', color: '#D86C0B', get: f => f.dividend },
  { key: 'net_margin', label: 'Marge nette %', group: 'Ratios', unit: 'pct', color: '#059669', get: f => f.net_margin ?? ratio(f.net_income, f.revenue) },
  { key: 'operating_margin', label: "Marge d'exploitation %", group: 'Ratios', unit: 'pct', color: '#0D9488', get: f => f.operating_margin },
  { key: 'roe', label: 'ROE %', group: 'Ratios', unit: 'pct', color: '#7C3AED', get: f => f.roe ?? ratio(f.net_income, f.total_capitaux_propres) },
  { key: 'revenue_growth', label: 'Croissance CA %', group: 'Ratios', unit: 'pct', color: '#DC2626',
    get: (f, p) => f.revenue_growth ?? (p?.revenue && f.revenue != null ? ((f.revenue - p.revenue) / Math.abs(p.revenue)) * 100 : null) },
  { key: 'per', label: 'PER', group: 'Ratios', unit: 'multiple', color: '#64748B', get: f => f.pe_ratio },
];

const GROUPS: SeriesDef['group'][] = ['Compte de résultat', 'Bilan', 'Par action', 'Ratios'];

// Montants en millions de FCFA
const fmtAmount = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: a >= 10_000 ? 0 : 1 }).format(v / 1_000)} Md`;
  return `${new Intl.NumberFormat('fr-FR').format(Math.round(v))} M`;
};
const fmt: Record<Unit, (v: number) => string> = {
  amount: fmtAmount,
  perShare: v => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(v)} F`,
  pct: v => `${v.toFixed(Math.abs(v) < 10 ? 1 : 0)} %`,
  multiple: v => `${v.toFixed(1)}x`,
};
const fmtFull: Record<Unit, (v: number) => string> = {
  amount: v => `${fmtAmount(v)} FCFA`,
  perShare: v => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(v)} FCFA`,
  pct: v => `${v.toFixed(2)} %`,
  multiple: v => `${v.toFixed(2)}x`,
};

export function FinancialCharts({ financials }: FinancialChartsProps) {
  const [selected, setSelected] = useState<string[]>(['revenue', 'net_income', 'net_margin']);
  const [base100, setBase100] = useState(false);

  const sorted = useMemo(() => [...(financials || [])].sort((a, b) => a.year - b.year), [financials]);

  // Valeurs brutes par année + séries disponibles (au moins une valeur)
  const { rows, available } = useMemo(() => {
    const rows = sorted.map((f, i) => {
      const row: Record<string, number | null> = { year: f.year };
      for (const s of SERIES) row[s.key] = num(s.get(f, i > 0 ? sorted[i - 1] : undefined));
      return row;
    });
    const available = new Set(SERIES.filter(s => rows.some(r => r[s.key] != null)).map(s => s.key));
    return { rows, available };
  }, [sorted]);

  if (sorted.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">Aucune donnée financière disponible pour les graphiques</p>;
  }

  const active = SERIES.filter(s => selected.includes(s.key) && available.has(s.key));
  const units = Array.from(new Set(active.map(s => s.unit)));
  const leftUnit = units[0];
  const rightUnit = units[1];

  const canSelect = (s: SeriesDef) => {
    if (!available.has(s.key)) return false;
    if (selected.includes(s.key) || base100) return true;
    return units.length < 2 || units.includes(s.unit);
  };

  const toggle = (s: SeriesDef) => {
    if (selected.includes(s.key)) setSelected(selected.filter(k => k !== s.key));
    else if (canSelect(s)) setSelected([...selected, s.key]);
  };

  const toggleBase100 = () => {
    if (base100) {
      // Retour aux unités : on ne garde que les deux premières familles
      const keep: Unit[] = [];
      setSelected(selected.filter(k => {
        const u = SERIES.find(s => s.key === k)?.unit;
        if (!u) return false;
        if (keep.includes(u)) return true;
        if (keep.length < 2) { keep.push(u); return true; }
        return false;
      }));
    }
    setBase100(!base100);
  };

  // Base 100 : chaque série rapportée à sa première valeur non nulle
  const data = base100
    ? rows.map(r => {
        const out: Record<string, number | null> = { year: r.year };
        for (const s of active) {
          const first = rows.find(x => x[s.key] != null && x[s.key] !== 0)?.[s.key];
          out[s.key] = r[s.key] == null || !first ? null : (r[s.key]! / Math.abs(first)) * 100;
        }
        return out;
      })
    : rows;

  const axisFor = (s: SeriesDef) => (base100 || s.unit === leftUnit ? 'left' : 'right');
  const tickStyle = { fontSize: 12, fill: '#64748B' };

  const TooltipBox = ({ active: on, payload, label }: any) => {
    if (!on || !payload?.length) return null;
    return (
      <div className="rounded-lg bg-white px-3 py-2 ring-1 ring-navy-700/10 border border-navy-700/10">
        <p className="mb-1 text-xs font-bold text-navy-700">{label}</p>
        {payload.map((p: any) => {
          const s = SERIES.find(x => x.key === p.dataKey);
          if (!s || p.value == null) return null;
          const raw = rows.find(r => r.year === label)?.[s.key];
          return (
            <p key={s.key} className="flex items-center gap-2 text-xs text-slate-700">
              <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
              {s.label}
              <span className="ml-auto pl-3 font-semibold tabular-nums text-navy-700">
                {base100 ? `${p.value.toFixed(0)}` : fmtFull[s.unit](p.value)}
                {base100 && raw != null && <span className="ml-1 font-normal text-slate-500">({fmtFull[s.unit](raw)})</span>}
              </span>
            </p>
          );
        })}
      </div>
    );
  };

  return (
    <div>
      <div className="mb-1 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-extrabold text-navy-700">Graphiques d'évolution</h3>
          <p className="text-[13px] text-slate-500">
            Combinez jusqu'à deux familles d'unités (montants, %, FCFA/action…) : les axes se placent seuls. Pour tout combiner, activez « Base 100 ».
          </p>
        </div>
        <button
          type="button"
          onClick={toggleBase100}
          aria-pressed={base100}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${
            base100 ? 'bg-navy-700 text-white' : 'text-navy-700 ring-1 ring-navy-700/15 hover:bg-navy-700/[0.04]'
          }`}
        >
          Base 100
        </button>
      </div>

      {/* Sélecteur de séries */}
      <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_auto] lg:justify-start">
        {GROUPS.map(g => (
          <div key={g} className={g === 'Ratios' ? 'lg:col-span-3' : ''}>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">{g}</p>
            <div className="flex flex-wrap gap-1.5">
              {SERIES.filter(s => s.group === g).map(s => {
                const on = selected.includes(s.key) && available.has(s.key);
                const enabled = canSelect(s);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={on}
                    disabled={!enabled}
                    onClick={() => toggle(s)}
                    title={!available.has(s.key) ? 'Donnée non publiée pour ce titre' : !enabled ? 'Deux familles d’unités au maximum — activez « Base 100 » pour combiner' : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                      on
                        ? 'bg-navy-700/[0.07] text-navy-700 ring-1 ring-navy-700/30'
                        : enabled
                          ? 'text-slate-600 ring-1 ring-navy-700/10 hover:text-navy-700 hover:ring-navy-700/25'
                          : 'cursor-not-allowed text-slate-300 ring-1 ring-slate-100'
                    }`}
                  >
                    <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: on ? s.color : enabled ? '#CBD5E1' : '#E2E8F0' }} aria-hidden="true" />
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Graphique */}
      <div className="mt-5">
        {active.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-500">Sélectionnez au moins une série.</p>
        ) : (
          <ResponsiveContainer width="100%" height={340}>
            <ComposedChart data={data} margin={{ top: 8, right: rightUnit && !base100 ? 4 : 16, left: 4, bottom: 0 }} barGap={4}>
              <CartesianGrid vertical={false} stroke="rgba(11,55,92,0.07)" />
              <XAxis dataKey="year" tick={tickStyle} axisLine={{ stroke: 'rgba(11,55,92,0.15)' }} tickLine={false} />
              <YAxis
                yAxisId="left"
                tick={tickStyle}
                axisLine={false}
                tickLine={false}
                width={64}
                tickFormatter={v => (base100 ? `${v}` : fmt[leftUnit](v))}
              />
              {rightUnit && !base100 && (
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={tickStyle}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                  tickFormatter={v => fmt[rightUnit](v)}
                />
              )}
              {base100 && <ReferenceLine yAxisId="left" y={100} stroke="#94A3B8" strokeDasharray="4 4" />}
              <Tooltip content={<TooltipBox />} cursor={{ fill: 'rgba(11,55,92,0.04)' }} />
              <Legend
                iconSize={10}
                wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                formatter={(value: string) => <span className="text-slate-600">{value}</span>}
              />
              {active.map(s =>
                !base100 && s.unit === 'amount' ? (
                  <Bar
                    key={s.key}
                    yAxisId={axisFor(s)}
                    dataKey={s.key}
                    name={s.label}
                    fill={s.color}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                    isAnimationActive={false}
                  />
                ) : (
                  <Line
                    key={s.key}
                    yAxisId={axisFor(s)}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={s.color}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#fff', strokeWidth: 2 }}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                ),
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <p className="mt-3 text-xs text-slate-500">
        Séries issues des états financiers publiés (une valeur manquante laisse un trou, rien n'est estimé). Marge nette = résultat net / CA ; ROE = résultat net / capitaux propres
        {base100 ? ' ; en base 100, chaque série est rapportée à sa première année disponible.' : '.'}
      </p>
    </div>
  );
}
