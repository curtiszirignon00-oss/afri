// Légende des indicateurs affichés, sous la légende des cours : nom + réglages, ⚙ et ✕ (comme TradingView).
import { Settings2, X as XClose } from 'lucide-react';
import { INDICATOR_BY_ID, resolveParams, type IndicatorParams } from '../../utils/indicatorRegistry';

export type IndicatorReadout = Record<string, { label: string; color: string; value: number | null }[]>;

/** Valeur lisible : 2 décimales pour les oscillateurs, entiers pour les cours, k / M / Md pour les volumes */
function formatValue(v: number): string {
  const a = Math.abs(v);
  const fr = (x: number, d: number) => x.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (a >= 1e9) return `${fr(v / 1e9, 2)} Md`;
  if (a >= 1e6) return `${fr(v / 1e6, 2)} M`;
  if (a >= 1e4) return fr(v, 0);
  return fr(v, 2);
}

interface Props {
  active: string[];
  /** Valeurs à la séance survolée (sinon la dernière) */
  values?: IndicatorReadout;
  settings: Record<string, IndicatorParams>;
  theme: 'light' | 'dark';
  onOpenSettings: (id: string) => void;
  onRemove: (id: string) => void;
}

export default function IndicatorLegend({ active, values, settings, theme, onOpenSettings, onRemove }: Props) {
  const defs = active.map(id => INDICATOR_BY_ID[id]).filter(Boolean);
  if (defs.length === 0) return null;
  const dark = theme === 'dark';
  return (
    <ul className="flex flex-col items-start gap-0.5" aria-label="Indicateurs affichés">
      {defs.map(def => {
        const params = resolveParams(def, settings[def.id]);
        return (
          <li
            key={def.id}
            className={`group pointer-events-auto flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] sm:text-xs ${
              dark ? 'bg-slate-800/70 text-slate-200' : 'bg-white/75 text-slate-700'
            }`}
          >
            <span className="flex items-center gap-0.5" aria-hidden="true">
              {def.outputs.slice(0, 3).map(o => (
                <span key={o.key} className="h-2 w-2 rounded-full" style={{ background: o.color }} />
              ))}
            </span>
            {/* Décimales à la française : « Seuils ± 7,5 % » */}
            <span className="font-semibold tabular-nums">{def.short(params).replace(/(\d)\.(\d)/g, '$1,$2')}</span>
            {(values?.[def.id] ?? []).filter(v => v.value !== null).slice(0, 4).map(v => (
              <span key={v.label} className="tabular-nums font-medium" style={{ color: v.color }} title={v.label}>
                {formatValue(v.value as number)}
              </span>
            ))}
            {def.params.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenSettings(def.id)}
                aria-label={`Réglages de ${def.name}`}
                title="Réglages"
                className="p-0.5 rounded text-slate-400 hover:text-navy-700"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onRemove(def.id)}
              aria-label={`Retirer ${def.name}`}
              title="Retirer du graphique"
              className="p-0.5 rounded text-slate-400 hover:text-red-600"
            >
              <XClose className="w-3.5 h-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
