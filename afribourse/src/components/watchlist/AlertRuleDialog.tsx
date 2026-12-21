// Alertes multicritères d'un titre de la watchlist : liste des alertes en place + formulaire
// (jusqu'à 5 conditions, « toutes » ou « au moins une », une fois ou à chaque séance).
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellOff, Check, Loader2, Pencil, Plus, Trash2, X, AlertCircle } from 'lucide-react';
import {
  usePriceAlerts, useCreatePriceAlert, useUpdatePriceAlert, useTogglePriceAlert, useDeletePriceAlert,
} from '../../hooks/usePriceAlerts';
import type { PriceAlert } from '../../types';
import {
  METRIC_META, METRIC_ORDER, PRO_METRICS, MAX_CONDITIONS, conditionMet, conditionsOf, currentValue, describeAlert, describeCondition,
  fmtMetric, ruleMet, suggestValue,
  type AlertCombine, type AlertCondition, type AlertMetric, type AlertOp, type AlertRepeat, type AlertSnapshot,
} from '../../utils/alertRules';
import { usePlan } from '../../hooks/usePlan';
import { openUpgrade } from '../../lib/planGate';

interface Props {
  ticker: string;
  name: string;
  snapshot: AlertSnapshot;
  onClose: () => void;
}

interface Draft { conditions: AlertCondition[]; combine: AlertCombine; repeat: AlertRepeat; label: string; email: boolean; inApp: boolean }

const GROUPS = ['Cours et séance', 'Score et fondamentaux', 'Technique'] as const;
const opLabel = (m: AlertMetric, op: AlertOp) =>
  m === 'simba_change' ? (op === 'gte' ? 'en hausse d’au moins' : 'en baisse d’au moins') : m === 'ma50' || m === 'ma200' ? (op === 'gte' ? 'Cours au-dessus' : 'Cours en dessous') : op === 'gte' ? '≥ supérieur ou égal' : '≤ inférieur ou égal';

function newCondition(metric: AlertMetric, s: AlertSnapshot): AlertCondition {
  const op = METRIC_META[metric].ops[metric === 'price' ? 1 : 0] ?? METRIC_META[metric].ops[0];
  return { metric, op, value: METRIC_META[metric].needsValue ? suggestValue(metric, op, s) : null };
}

function draftFrom(a: PriceAlert | null, s: AlertSnapshot): Draft {
  if (!a) return { conditions: [newCondition('price', s)], combine: 'all', repeat: 'once', label: '', email: true, inApp: true };
  return {
    conditions: conditionsOf(a).map(c => ({ ...c })),
    combine: a.combine === 'any' ? 'any' : 'all',
    repeat: a.repeat === 'session' ? 'session' : 'once',
    label: a.label ?? '',
    email: a.notify_email,
    inApp: a.notify_in_app,
  };
}

const segBtn = (on: boolean) =>
  `flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${on ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`;

export default function AlertRuleDialog({ ticker, name, snapshot, onClose }: Props) {
  const { data: all = [], isLoading } = usePriceAlerts();
  const alerts = useMemo(() => all.filter(a => a.stock_ticker === ticker), [all, ticker]);
  const createMut = useCreatePriceAlert();
  const updateMut = useUpdatePriceAlert();
  const toggleMut = useTogglePriceAlert();
  const deleteMut = useDeletePriceAlert();

  const [editing, setEditing] = useState<PriceAlert | null>(null);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(null, snapshot));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const setCond = (i: number, patch: Partial<AlertCondition>) =>
    setDraft(d => ({ ...d, conditions: d.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const { limits } = usePlan();
  const locked = (m: AlertMetric) => Boolean(limits) && PRO_METRICS.includes(m) && !(m === 'results' ? limits!.resultsAlerts : limits!.scoreAlerts);
  const changeMetric = (i: number, metric: AlertMetric) => {
    if (locked(metric)) {
      openUpgrade({
        feature: metric === 'results' ? 'alerts.results' : 'alerts.score', requiredPlan: 'pro',
        message: metric === 'results' ? `Soyez prévenu dès que ${ticker} publie ses résultats.` : `Soyez prévenu quand le Score SIMBA de ${ticker} change.`,
      });
      return;
    }
    setDraft(d => ({ ...d, conditions: d.conditions.map((c, j) => (j === i ? newCondition(metric, snapshot) : c)) }));
  };
  const changeOp = (i: number, op: AlertOp) => {
    const c = draft.conditions[i];
    setCond(i, { op, ...(METRIC_META[c.metric].needsValue && (c.metric === 'simba' || c.metric === 'rsi14' || c.metric === 'change_pct') ? { value: suggestValue(c.metric, op, snapshot) } : {}) });
  };
  const addCond = () => {
    const used = new Set(draft.conditions.map(c => c.metric));
    const next = METRIC_ORDER.find(m => !used.has(m) && !locked(m)) ?? 'change_pct';
    setDraft(d => ({ ...d, conditions: [...d.conditions, newCondition(next, snapshot)] }));
  };

  const invalid = draft.conditions.some(c => METRIC_META[c.metric].needsValue && (c.value == null || !isFinite(c.value)));
  const metNow = !invalid && ruleMet(draft.conditions, draft.combine, snapshot);
  const pending = createMut.isPending || updateMut.isPending;

  const resetForm = () => { setEditing(null); setDraft(draftFrom(null, snapshot)); };
  const submit = () => {
    if (invalid) return;
    const payload = {
      stockTicker: ticker,
      conditions: draft.conditions.map(c => ({ metric: c.metric, op: c.op, ...(METRIC_META[c.metric].needsValue ? { value: Number(c.value) } : {}) })),
      combine: draft.combine,
      repeat: draft.repeat,
      label: draft.label.trim() || null,
      notifyEmail: draft.email,
      notifyInApp: draft.inApp,
    };
    if (editing) updateMut.mutate({ alertId: editing.id, payload }, { onSuccess: resetForm });
    else createMut.mutate(payload, { onSuccess: resetForm });
  };

  const active = alerts.filter(a => a.is_active).length;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-navy-900/60 backdrop-blur-sm sm:px-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="alert-dialog-title"
        className="bg-white w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl shadow-2xl">
        {/* En-tête */}
        <div className="sticky top-0 z-10 bg-white flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 border-b border-navy-700/10">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-brand-700">
              <Bell className="w-3.5 h-3.5" aria-hidden="true" /> Alertes · {active} active{active > 1 ? 's' : ''}
            </p>
            <h2 id="alert-dialog-title" className="mt-1 text-xl font-extrabold text-navy-700 truncate">{ticker} <span className="font-semibold text-slate-500 text-base">{name}</span></h2>
          </div>
          <button onClick={onClose} className="p-2 -mr-2 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>

        <div className="px-5 sm:px-6 py-5 space-y-6">
          {/* Alertes en place */}
          {isLoading ? (
            <div className="flex justify-center py-3"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
          ) : alerts.length > 0 && (
            <section aria-label="Alertes en place">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Alertes en place</h3>
              <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                {alerts.map(a => (
                  <li key={a.id} className={`flex items-start gap-3 py-3 ${editing?.id === a.id ? 'bg-brand-50/60 -mx-2 px-2 rounded' : ''}`}>
                    <span className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${a.is_active ? 'bg-brand-50 text-brand-700' : 'bg-navy-700/[0.05] text-slate-400'}`}>
                      {a.is_active ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                    </span>
                    <div className="flex-1 min-w-0">
                      {a.label && <p className="text-xs font-bold text-navy-700">{a.label}</p>}
                      <p className={`text-sm ${a.is_active ? 'text-navy-700' : 'text-slate-400'}`}>{describeAlert(a)}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {a.alert_type === 'MULTI' && a.repeat === 'session' ? 'À chaque séance' : 'Une seule fois'}
                        {a.notify_email ? ' · e-mail' : ''}{a.notify_in_app ? ' · notification' : ''}
                        {a.triggered_at ? ` · déclenchée le ${new Date(a.triggered_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : ''}
                      </p>
                      {a.is_active && a.paused && (
                        <p className="mt-1 text-[11px] font-semibold text-brand-700">En pause : au-delà de votre formule. Désactivez une autre alerte ou changez de formule pour la relancer.</p>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button onClick={() => toggleMut.mutate({ alertId: a.id, isActive: !a.is_active })} disabled={toggleMut.isPending}
                        className="px-2 py-1 rounded-md text-xs font-semibold text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.05]">
                        {a.is_active ? 'Pause' : 'Réactiver'}
                      </button>
                      <button onClick={() => { setEditing(a); setDraft(draftFrom(a, snapshot)); }} className="p-1.5 rounded-md text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]" aria-label="Modifier l'alerte" title="Modifier">
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button onClick={() => { if (editing?.id === a.id) resetForm(); deleteMut.mutate(a.id); }} disabled={deleteMut.isPending}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50" aria-label="Supprimer l'alerte" title="Supprimer">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Formulaire */}
          <section aria-label={editing ? "Modifier l'alerte" : 'Nouvelle alerte'}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-extrabold text-navy-700">{editing ? "Modifier l'alerte" : 'Nouvelle alerte'}</h3>
              {editing && <button onClick={resetForm} className="text-xs font-semibold text-slate-500 hover:text-navy-700">Annuler la modification</button>}
            </div>

            <ol className="space-y-3">
              {draft.conditions.map((c, i) => {
                const m = METRIC_META[c.metric];
                const ok = invalid ? null : conditionMet(c, snapshot);
                const cur = currentValue(c.metric, snapshot);
                return (
                  <li key={i} className="rounded-xl border border-navy-700/10 p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        {i === 0 ? 'Condition' : draft.combine === 'any' ? 'Ou' : 'Et'}
                      </span>
                      {draft.conditions.length > 1 && (
                        <button onClick={() => setDraft(d => ({ ...d, conditions: d.conditions.filter((_, j) => j !== i) }))}
                          className="p-1 rounded text-slate-400 hover:text-red-600" aria-label={`Retirer la condition ${i + 1}`}><X className="w-4 h-4" /></button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr_1fr] gap-2">
                      <select value={c.metric} onChange={e => changeMetric(i, e.target.value as AlertMetric)} aria-label="Critère"
                        className="h-10 rounded-lg border border-navy-700/15 bg-white px-2 text-sm text-navy-700 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
                        {GROUPS.map(g => (
                          <optgroup key={g} label={g}>
                            {METRIC_ORDER.filter(x => METRIC_META[x].group === g).map(x => <option key={x} value={x}>{METRIC_META[x].short}{locked(x) ? ' (Pro)' : ''}</option>)}
                          </optgroup>
                        ))}
                      </select>
                      {m.ops.length > 1 ? (
                        <select value={c.op} onChange={e => changeOp(i, e.target.value as AlertOp)} aria-label="Comparaison"
                          className="h-10 rounded-lg border border-navy-700/15 bg-white px-2 text-sm text-navy-700 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500">
                          {m.ops.map(op => <option key={op} value={op}>{opLabel(c.metric, op)}</option>)}
                        </select>
                      ) : (
                        <span className="h-10 flex items-center px-2 text-sm text-slate-500">{m.needsValue ? opLabel(c.metric, c.op) : ''}</span>
                      )}
                      {m.needsValue ? (
                        <label className="h-10 flex items-center gap-2 rounded-lg border border-navy-700/15 bg-white px-3 focus-within:ring-2 focus-within:ring-brand-500/30 focus-within:border-brand-500">
                          <input type="number" inputMode="decimal" step={m.step} min={m.min} max={m.max} value={c.value ?? ''}
                            onChange={e => setCond(i, { value: e.target.value === '' ? null : Number(e.target.value) })}
                            aria-label={`Seuil ${m.label}`} className="w-full min-w-0 outline-none bg-transparent text-sm text-navy-700 tabular-nums" />
                          {m.unit && <span className="text-xs text-slate-400 shrink-0">{m.unit}</span>}
                        </label>
                      ) : <span className="hidden sm:block" />}
                    </div>
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      {m.needsValue && c.metric !== 'simba_change' || c.metric === 'ma50' || c.metric === 'ma200' || c.metric === 'high52' || c.metric === 'low52' ? <span>Actuellement : <strong className="text-navy-700 tabular-nums">{fmtMetric(c.metric, cur)}</strong>
                        {(c.metric === 'ma50' || c.metric === 'ma200') && <> · moyenne <strong className="text-navy-700 tabular-nums">{fmtMetric(c.metric, c.metric === 'ma50' ? snapshot.ma50 : snapshot.ma200)}</strong></>}
                        {c.metric === 'high52' && <> · plus haut <strong className="text-navy-700 tabular-nums">{fmtMetric('price', snapshot.prevHigh52)}</strong></>}
                        {c.metric === 'low52' && <> · plus bas <strong className="text-navy-700 tabular-nums">{fmtMetric('price', snapshot.prevLow52)}</strong></>}
                      </span> : null}
                      {ok === true && <span className="font-bold text-emerald-700">déjà remplie</span>}
                      {ok === null && !invalid && cur === null && !PRO_METRICS.includes(c.metric) && <span className="text-slate-400">donnée indisponible pour l’instant</span>}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">{m.help}</p>
                  </li>
                );
              })}
            </ol>

            {draft.conditions.length < MAX_CONDITIONS && (
              <button onClick={addCond} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700">
                <Plus className="w-4 h-4" /> Ajouter une condition
              </button>
            )}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {draft.conditions.length > 1 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Déclencher quand</p>
                  <div className="flex rounded-lg bg-navy-700/[0.05] p-1" role="radiogroup" aria-label="Combinaison des conditions">
                    <button role="radio" aria-checked={draft.combine === 'all'} onClick={() => setDraft(d => ({ ...d, combine: 'all' }))} className={segBtn(draft.combine === 'all')}>Toutes sont vraies</button>
                    <button role="radio" aria-checked={draft.combine === 'any'} onClick={() => setDraft(d => ({ ...d, combine: 'any' }))} className={segBtn(draft.combine === 'any')}>Au moins une</button>
                  </div>
                </div>
              )}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Fréquence</p>
                <div className="flex rounded-lg bg-navy-700/[0.05] p-1" role="radiogroup" aria-label="Fréquence">
                  <button role="radio" aria-checked={draft.repeat === 'once'} onClick={() => setDraft(d => ({ ...d, repeat: 'once' }))} className={segBtn(draft.repeat === 'once')}>Une seule fois</button>
                  <button role="radio" aria-checked={draft.repeat === 'session'} onClick={() => setDraft(d => ({ ...d, repeat: 'session' }))} className={segBtn(draft.repeat === 'session')}>À chaque séance</button>
                </div>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Nom de l'alerte (facultatif)</span>
                <input value={draft.label} onChange={e => setDraft(d => ({ ...d, label: e.target.value }))} maxLength={80} placeholder="ex. : Point d'entrée Sonatel"
                  className="mt-1.5 w-full h-10 rounded-lg border border-navy-700/15 px-3 text-sm text-navy-700 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500" />
              </label>
              <div className="flex gap-4 h-10 items-center">
                <label className="inline-flex items-center gap-2 text-sm text-navy-700"><input type="checkbox" checked={draft.inApp} onChange={e => setDraft(d => ({ ...d, inApp: e.target.checked }))} className="accent-brand-500 w-4 h-4" /> Notification</label>
                <label className="inline-flex items-center gap-2 text-sm text-navy-700"><input type="checkbox" checked={draft.email} onChange={e => setDraft(d => ({ ...d, email: e.target.checked }))} className="accent-brand-500 w-4 h-4" /> E-mail</label>
              </div>
            </div>

            {/* Résumé */}
            <div className="mt-5 rounded-xl bg-navy-700/[0.04] px-4 py-3 text-sm text-navy-700">
              <p>
                <strong>Vous serez prévenu {draft.repeat === 'session' ? 'à chaque séance (une fois par jour au plus)' : 'une seule fois'}</strong> quand :{' '}
                {draft.conditions.map(describeCondition).join(draft.combine === 'any' ? ' ou ' : ' et ')}.
              </p>
              {metNow && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs text-brand-700">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                  Cette règle est déjà vraie : elle se déclenchera au prochain relevé de séance.
                </p>
              )}
              {!draft.inApp && !draft.email && <p className="mt-1.5 text-xs text-red-600">Choisissez au moins un moyen d’être prévenu.</p>}
            </div>
            <p className="mt-2 text-[11px] text-slate-400">{draft.conditions.some(c => c.metric === 'results') ? 'Publications relevées à 12h30 et 18h00 GMT les jours ouvrés. ' : ''}Cours contrôlés toutes les 15 minutes pendant la séance BRVM (09h45 – 15h15 GMT). Information, pas un conseil en investissement.</p>
          </section>
        </div>

        <div className="sticky bottom-0 bg-white flex gap-3 px-5 sm:px-6 py-4 border-t border-navy-700/10">
          <button onClick={onClose} className="flex-1 sm:flex-none sm:px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-500 hover:text-navy-700">Fermer</button>
          <button onClick={submit} disabled={invalid || pending || (!draft.inApp && !draft.email)}
            className="flex-1 py-2.5 rounded-xl bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white disabled:opacity-50 flex items-center justify-center gap-2 transition-colors">
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {editing ? 'Enregistrer' : "Créer l'alerte"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
