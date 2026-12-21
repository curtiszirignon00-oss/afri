// Filtres du Score SIMBA (formule Pro) : note et composantes minimales, tri au choix.
import type { GScoreRow } from '../../services/gscoreApi';

const FIELDS = [
  { key: 'note', label: 'Score SIMBA', of: (r: GScoreRow) => r.note },
  { key: 'fondamentaux', label: 'Fondamentaux', of: (r: GScoreRow) => r.components?.fondamentaux.percentile ?? null },
  { key: 'valorisation', label: 'Valorisation', of: (r: GScoreRow) => r.components?.valorisation.percentile ?? null },
  { key: 'resultats', label: 'Derniers résultats', of: (r: GScoreRow) => r.components?.resultats.percentile ?? null },
  { key: 'tendance', label: 'Tendance 6 mois', of: (r: GScoreRow) => r.components?.tendance.percentile ?? null },
] as const;

type Field = (typeof FIELDS)[number]['key'];
export interface ScoreFilterState { min: Partial<Record<Field, number>>; sort: Field }
export const EMPTY_SCORE_FILTERS: ScoreFilterState = { min: {}, sort: 'note' };

/** Une composante absente ne satisfait jamais un minimum : on ne présume pas de la donnée. */
export function applyScoreFilters(rows: GScoreRow[], f: ScoreFilterState): GScoreRow[] {
  const kept = rows.filter((r) => FIELDS.every(({ key, of }) => { const min = f.min[key] ?? 0; return min === 0 || (of(r) ?? -1) >= min; }));
  if (f.sort === 'note') return kept; // ordre du serveur : le classement
  const of = FIELDS.find((x) => x.key === f.sort)!.of;
  return [...kept].sort((a, b) => (of(b) ?? -1) - (of(a) ?? -1));
}

export function ScoreFilters({ value, onChange, count, total }: { value: ScoreFilterState; onChange: (v: ScoreFilterState) => void; count: number; total: number }) {
  const active = Object.values(value.min).some((v) => v) || value.sort !== 'note';
  return (
    <div className="mb-4 rounded-xl border border-navy-700/10 bg-slate-50 p-4">
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
        {FIELDS.map(({ key, label }) => (
          <label key={key} className="block text-xs font-semibold text-navy-700">
            <span className="flex justify-between"><span>{label}</span><span className="tabular-nums text-slate-500">{value.min[key] ? `${value.min[key]} et plus` : 'toutes'}</span></span>
            <input type="range" min={0} max={90} step={5} value={value.min[key] ?? 0}
              onChange={(e) => onChange({ ...value, min: { ...value.min, [key]: Number(e.target.value) } })}
              className="mt-2 w-full accent-brand-500" />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
        <label>Trier par{' '}
          <select value={value.sort} onChange={(e) => onChange({ ...value, sort: e.target.value as Field })} className="ml-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
            {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        <span className="tabular-nums" aria-live="polite">{count} titre{count > 1 ? 's' : ''} sur {total}</span>
        {active && <button type="button" onClick={() => onChange(EMPTY_SCORE_FILTERS)} className="font-semibold text-navy-700 underline">Effacer les filtres</button>}
      </div>
    </div>
  );
}
