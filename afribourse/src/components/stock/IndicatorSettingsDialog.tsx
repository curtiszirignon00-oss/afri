// Fenêtre de réglages d'un indicateur : chaque modification s'applique tout de suite au graphique.
import { useEffect, useState } from 'react';
import { X as XClose, RotateCcw } from 'lucide-react';
import {
  INDICATOR_BY_ID, resolveParams, defaultParams, type IndicatorParams,
} from '../../utils/indicatorRegistry';

/**
 * Champ numérique : on garde ce que l'utilisateur tape (« 1 » avant « 14 ») et on n'applique
 * que les valeurs valides ; en quittant le champ, il affiche la valeur réellement retenue (bornée).
 */
function NumberField({ value, integer, min, max, step, onCommit }: {
  value: number; integer: boolean; min?: number; max?: number; step: number; onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setDraft(String(value)); }, [value, focused]);
  return (
    <input
      type="number"
      inputMode={integer ? 'numeric' : 'decimal'}
      value={draft}
      min={min}
      max={max}
      step={step}
      onFocus={() => setFocused(true)}
      onBlur={() => { setFocused(false); setDraft(String(value)); }}
      onChange={e => {
        setDraft(e.target.value);
        const num = Number(e.target.value.replace(',', '.'));
        if (e.target.value !== '' && Number.isFinite(num)) onCommit(e.target.value);
      }}
      className="h-10 w-24 rounded-lg border border-navy-700/15 px-2 text-right text-sm tabular-nums text-navy-900 focus:outline-none focus:border-brand-500"
    />
  );
}

interface Props {
  indicatorId: string;
  saved?: IndicatorParams;
  onChange: (params: IndicatorParams) => void;
  onClose: () => void;
}

export default function IndicatorSettingsDialog({ indicatorId, saved, onChange, onClose }: Props) {
  const def = INDICATOR_BY_ID[indicatorId];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!def) return null;
  const params = resolveParams(def, saved);
  const isDefault = JSON.stringify(params) === JSON.stringify(defaultParams(def));

  const set = (key: string, value: string) => {
    const p = def.params.find(x => x.key === key);
    if (!p) return;
    // Champ numérique vidé en cours de saisie : on attend une valeur avant d'appliquer
    if (p.kind !== 'select' && (value === '' || value === '-')) return;
    onChange(resolveParams(def, { ...params, [key]: p.kind === 'select' ? value : Number(value.replace(',', '.')) }));
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-navy-900/60 p-0 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="indicator-settings-title"
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700">Réglages</p>
            <h3 id="indicator-settings-title" className="text-lg font-extrabold text-navy-700">{def.name}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="p-1 rounded text-slate-400 hover:text-navy-700">
            <XClose className="w-5 h-5" />
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-600">{def.description}</p>

        <div className="mt-4 divide-y divide-navy-700/10 border-y border-navy-700/10">
          {def.params.map(p => (
            <label key={p.key} className="flex items-center justify-between gap-4 py-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-navy-700">{p.label}</span>
                {p.hint && <span className="block text-xs text-slate-500">{p.hint}</span>}
              </span>
              {p.kind === 'select' ? (
                <select
                  value={String(params[p.key])}
                  onChange={e => set(p.key, e.target.value)}
                  className="h-10 max-w-[60%] rounded-lg border border-navy-700/15 bg-white px-2 text-sm text-navy-900 focus:outline-none focus:border-brand-500"
                >
                  {p.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <NumberField
                  value={Number(params[p.key])}
                  integer={p.kind === 'int'}
                  min={p.min}
                  max={p.max}
                  step={p.step ?? (p.kind === 'int' ? 1 : 0.1)}
                  onCommit={v => set(p.key, v)}
                />
              )}
            </label>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onChange(defaultParams(def))}
            disabled={isDefault}
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-sm font-semibold text-slate-600 hover:text-navy-700 disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" /> Valeurs par défaut
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-lg bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white transition-colors"
          >
            Terminé
          </button>
        </div>
      </div>
    </div>
  );
}
