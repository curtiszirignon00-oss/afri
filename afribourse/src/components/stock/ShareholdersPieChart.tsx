import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { Shareholder } from '../../services/stockApi';

// Palette du logo (bleu marine, orange) + nuances neutres lisibles sur fond blanc
const COLORS = ['#0B375C', '#F48418', '#4F7BA6', '#B35609', '#7FA1C4', '#94A3B8', '#FBBF77', '#1E5A8A'];

interface ShareholdersPieChartProps {
  shareholders: Shareholder[];
}

/** Structure de propriété compacte : petit anneau + liste des actionnaires. */
export function ShareholdersPieChart({ shareholders }: ShareholdersPieChartProps) {
  if (!shareholders || shareholders.length === 0) return null;

  const sorted = [...shareholders].sort((a, b) => b.percentage - a.percentage);
  const total = sorted.reduce((s, sh) => s + (sh.percentage || 0), 0);
  const data = sorted.map(sh => ({ name: sh.name, value: sh.percentage, is_public: sh.is_public }));
  // Part non détaillée (flottant non ventilé)
  if (total < 99.5) data.push({ name: 'Autres', value: 100 - total, is_public: false });

  const CustomTooltip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    return (
      <div className="bg-white ring-1 ring-navy-700/10 rounded-lg px-3 py-2 border border-navy-700/10">
        <p className="text-xs font-semibold text-navy-700">{payload[0].name}</p>
        <p className="text-xs text-slate-600">{Number(payload[0].value).toFixed(2)} %</p>
      </div>
    );
  };

  return (
    <div className="flex items-center gap-5">
      <div className="relative w-28 h-28 flex-shrink-0" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" innerRadius={34} outerRadius={54} paddingAngle={1} stroke="none" isAnimationActive={false}>
              {data.map((entry, i) => (
                <Cell key={i} fill={entry.name === 'Autres' ? '#E2E8F0' : COLORS[i % COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-sm font-extrabold text-navy-700 leading-none">{sorted.length}</span>
          <span className="text-[10px] text-slate-500">action.</span>
        </div>
      </div>

      <ul className="flex-1 min-w-0 space-y-1.5">
        {sorted.map((sh, i) => (
          <li key={sh.id ?? sh.name} className="flex items-center gap-2 text-[13px]">
            <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
            <span className="text-slate-700 truncate" title={sh.name}>{sh.name}</span>
            {sh.is_public && (
              <span className="flex-shrink-0 text-[10px] font-semibold uppercase tracking-wide text-brand-700 bg-brand-50 px-1.5 py-0.5 rounded">
                Public
              </span>
            )}
            <span className="ml-auto pl-2 font-semibold text-navy-700 tabular-nums">{sh.percentage.toFixed(1)} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
