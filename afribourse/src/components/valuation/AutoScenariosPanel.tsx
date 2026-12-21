// Valorisation en trois scénarios (Investisseur) et atelier d'hypothèses (Pro).
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  AUTO_METHOD_LABELS, AUTO_PROFILE_LABELS, NO_OVERRIDES, SCENARIO_IDS, SCENARIO_LABELS, SCENARIO_SHIFT,
  autoGrid, autoSensitivity, buildAutoScenarios, hasOverrides,
  type AutoSensitivityBar, type AutoValuation, type DriverKey, type ParamKey, type ScenarioId, type ValuationOverrides
} from '../../lib/valuation';
import { deleteMyValuation, fetchWorkbench, saveMyValuation, type Workbench } from '../../services/valuationApi';
import { toUserMessage } from '../../lib/userFacingError';
import PlanLock from '../plan/PlanLock';
import InfoTip from '../ui/InfoTip';
import { explainTerm } from './valuationGlossary';
import { formatPercent, formatPerShare, formatUpside } from './ValuationFormat';

type Field =
  | { kind: 'driver'; key: DriverKey; label: string; only?: AutoValuation['profile'] }
  | { kind: 'param'; key: ParamKey; label: string; only?: AutoValuation['profile'] };

const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: 'Activité',
    fields: [
      { kind: 'driver', key: 'revenueGrowthFirst', label: 'Croissance, exercice en cours' },
      { kind: 'driver', key: 'revenueGrowthRest', label: 'Croissance, exercices suivants' },
      { kind: 'driver', key: 'operatingMarginRest', label: 'Marge d’exploitation', only: 'CORPORATE' },
      { kind: 'driver', key: 'netMarginRest', label: 'Marge nette, part du groupe' },
      { kind: 'driver', key: 'payoutRatio', label: 'Taux de distribution' },
      { kind: 'driver', key: 'capexRatio', label: 'Investissements / chiffre d’affaires', only: 'CORPORATE' },
      { kind: 'driver', key: 'workingCapitalRatioTarget', label: 'BFR / chiffre d’affaires', only: 'CORPORATE' }
    ]
  },
  {
    title: 'Rendement exigé',
    fields: [
      { kind: 'param', key: 'riskFreeRate', label: 'Taux sans risque' },
      { kind: 'param', key: 'erp', label: 'Prime de risque du marché' },
      { kind: 'param', key: 'crp', label: 'Prime de risque pays' },
      { kind: 'param', key: 'gTerminal', label: 'Croissance à l’infini' },
      { kind: 'param', key: 'taxRate', label: 'Impôt sur les bénéfices', only: 'CORPORATE' }
    ]
  }
];

const num = 'text-right tabular-nums';
const shownValue = (f: Field, v: AutoValuation): number => (f.kind === 'driver' ? v.drivers[f.key] : v.params[f.key]);

export default function AutoScenariosPanel({ symbol }: { symbol: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['valuation-workbench', symbol], queryFn: () => fetchWorkbench(symbol), staleTime: 10 * 60_000, retry: false
  });
  if (isLoading) {
    return <div className="flex justify-center py-20" role="status" aria-label="Chargement"><Loader2 className="h-6 w-6 animate-spin text-brand-500" /></div>;
  }
  if (error || !data) return <p className="py-16 text-center text-slate-600">La valorisation de {symbol} n’a pas pu être chargée. Réessayez dans un instant.</p>;
  return <Panel key={symbol} symbol={symbol} data={data} />;
}

function Panel({ symbol, data }: { symbol: string; data: Workbench }) {
  const queryClient = useQueryClient();
  const saved = data.mine?.overrides ?? NO_OVERRIDES;
  const [draft, setDraft] = useState<ValuationOverrides>(saved);
  const applied = useDeferredValue(draft);
  const [tab, setTab] = useState<ScenarioId>('base');

  const result = useMemo(() => {
    try {
      const reference = buildAutoScenarios(data.input).base;
      const scenarios = buildAutoScenarios(data.input, applied);
      return {
        reference, scenarios,
        bars: data.editable ? autoSensitivity(data.input, scenarios.base, applied) : [],
        grid: data.editable ? autoGrid(data.input, scenarios.base, applied) : null
      };
    } catch { return null; }
  }, [data.input, data.editable, applied]);

  const setMine = (mine: Workbench['mine']) =>
    queryClient.setQueryData<Workbench>(['valuation-workbench', symbol], (w) => (w ? { ...w, mine } : w));
  const save = useMutation({
    mutationFn: () => saveMyValuation(symbol, draft),
    onSuccess: (mine) => { setMine(mine); setDraft(mine.overrides); toast.success('Vos hypothèses sont enregistrées'); },
    onError: (e) => toast.error(toUserMessage(e, 'Vos hypothèses n’ont pas pu être enregistrées.'))
  });
  const reset = useMutation({
    mutationFn: () => (data.mine ? deleteMyValuation(symbol) : Promise.resolve()),
    onSuccess: () => { setMine(null); setDraft(NO_OVERRIDES); },
    onError: (e) => toast.error(toUserMessage(e, 'Vos hypothèses n’ont pas pu être effacées.'))
  });

  const resetButton = (hasOverrides(draft) || data.mine) && (
    <button type="button" onClick={() => reset.mutate()} disabled={reset.isPending}
      className="inline-flex items-center gap-1.5 rounded-lg border border-navy-700/15 px-3 py-2 text-sm font-semibold text-navy-700 transition-colors hover:border-brand-500">
      <RotateCcw className="h-4 w-4" aria-hidden="true" /> Revenir aux hypothèses AfriBourse
    </button>
  );

  if (!result || result.scenarios.base.values.weighted === null) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center text-slate-600">
        <p>{hasOverrides(draft)
          ? 'Aucune valeur calculable avec ces hypothèses : le rendement exigé doit rester supérieur à la croissance à l’infini.'
          : 'Les comptes publiés ne suffisent pas pour valoriser ce titre.'}</p>
        {resetButton}
      </div>
    );
  }

  const { reference, scenarios, bars, grid } = result;
  const base = scenarios.base;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const price = data.input.price;
  const componentOf = (s: ScenarioId, method: string) => scenarios[s].synthesis.find((x) => x.method === method);
  const methods = base.synthesis.filter((c) => SCENARIO_IDS.some((s) => componentOf(s, c.method)?.used));

  return (
    <div className="space-y-12">
      <section aria-labelledby="scenarios-title">
        <h2 id="scenarios-title" className="text-xl font-extrabold text-navy-700">Trois scénarios</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Le scénario de base prolonge les comptes publiés. Les deux autres déplacent la croissance de {SCENARIO_SHIFT.growth * 100} points par an
          et les marges de {SCENARIO_SHIFT.margin * 100} %{base.profile === 'FINANCIAL' ? ', ainsi que les multiples des banques comparables de 10 %' : ''}.
          {hasOverrides(applied) && <b className="text-navy-700"> Vos hypothèses sont appliquées.</b>}
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b-2 border-navy-700">
                <th className="py-2 text-left"><span className="sr-only">Méthode</span></th>
                {SCENARIO_IDS.map((s) => <th key={s} scope="col" className={`px-2 py-2 font-semibold text-navy-700 ${num}`}>{SCENARIO_LABELS[s]}</th>)}
              </tr>
            </thead>
            <tbody>
              {methods.map((c) => (
                <tr key={c.method} className="border-b border-navy-700/[0.08] text-slate-700">
                  <th scope="row" className="px-2 py-2.5 text-left font-medium">{AUTO_METHOD_LABELS[c.method]}{c.used && <span className="ml-1.5 text-xs font-normal text-slate-400">poids {Math.round(c.weight * 100)} %</span>}</th>
                  {SCENARIO_IDS.map((s) => {
                    const x = componentOf(s, c.method);
                    return <td key={s} className={`px-2 py-2.5 ${num}`}>{x?.used ? formatPerShare(x.valuePerShare) : '—'}</td>;
                  })}
                </tr>
              ))}
              <tr className="bg-navy-50 text-base font-extrabold text-navy-700">
                <th scope="row" className="px-2 py-3 text-left">Valeur estimée</th>
                {SCENARIO_IDS.map((s) => <td key={s} className={`px-2 py-3 ${num}`}>{formatPerShare(scenarios[s].values.weighted)}</td>)}
              </tr>
              <tr>
                <th scope="row" className="px-2 py-2.5 text-left font-medium text-slate-600">Écart au cours{price ? ` (${formatPerShare(price)})` : ''}</th>
                {SCENARIO_IDS.map((s) => {
                  const u = formatUpside(scenarios[s].upside);
                  return <td key={s} className={`px-2 py-2.5 font-bold ${num} ${u.className}`}>{u.text}</td>;
                })}
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          {AUTO_PROFILE_LABELS[base.profile]} · dernier exercice {base.lastFiscalYear} · exercice {base.currentYear} estimé sur : {base.basisLabel}.
          Fourchette issue d’hypothèses explicites ; elle ne constitue ni un cours cible ni une recommandation d’investissement.
        </p>
      </section>

      <section aria-labelledby="hypotheses-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="hypotheses-title" className="text-xl font-extrabold text-navy-700">Hypothèses</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              {data.editable
                ? 'Modifiez une hypothèse du scénario de base : les trois scénarios se recalculent aussitôt. Vos réglages restent privés et ne changent pas le Score SIMBA.'
                : 'Chaque hypothèse est déduite des comptes publiés de la société.'}
            </p>
          </div>
          {data.editable ? (
            <div className="flex flex-wrap gap-2">
              {resetButton}
              <button type="button" onClick={() => save.mutate()} disabled={!dirty || save.isPending}
                className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white disabled:bg-slate-200 disabled:text-slate-500">
                {save.isPending ? 'Enregistrement…' : 'Enregistrer mes hypothèses'}
              </button>
            </div>
          ) : (
            <div className="flex gap-1.5" role="group" aria-label="Scénario affiché">
              {SCENARIO_IDS.map((s) => (
                <button key={s} type="button" aria-pressed={tab === s} onClick={() => setTab(s)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${tab === s ? 'bg-navy-700 text-white' : 'bg-slate-100 text-navy-700'}`}>{SCENARIO_LABELS[s]}</button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-5 grid gap-x-12 gap-y-8 md:grid-cols-2">
          {GROUPS.map((g) => (
            <div key={g.title}>
              <h3 className="border-b border-navy-700/10 pb-2 text-sm font-bold text-navy-700">{g.title}</h3>
              <ul>
                {g.fields.filter((f) => !f.only || f.only === base.profile).map((f) => (
                  <AssumptionRow key={f.key} field={f} original={shownValue(f, reference)} current={shownValue(f, data.editable ? base : scenarios[tab])}
                    draft={draft} onChange={data.editable ? setDraft : undefined} />
                ))}
                {g.title === 'Rendement exigé' && (
                  <li className="flex items-center justify-between gap-4 py-2.5 text-sm font-bold text-navy-700">
                    <span>Rendement exigé des actionnaires</span><span className="tabular-nums">{formatPercent(base.capital.costOfEquity, 1)}</span>
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
        {!data.editable && (
          <PlanLock feature="valuation.edit" requiredPlan="pro" title="Testez vos propres hypothèses" className="mt-8">
            Changez la croissance, les marges ou le rendement exigé, mesurez l’effet de chacun et enregistrez votre valorisation de {symbol}.
          </PlanLock>
        )}
      </section>

      {grid && (
        <section aria-labelledby="sensibilite-title">
          <h2 id="sensibilite-title" className="text-xl font-extrabold text-navy-700">Ce qui fait bouger la valeur</h2>
          <p className="mt-1 text-sm text-slate-600">Une seule hypothèse change à la fois, autour de {formatPerShare(base.values.weighted)}.</p>
          <Bars bars={bars} base={base.values.weighted!} />
          <h3 className="mt-10 text-sm font-bold text-navy-700">Valeur selon le rendement exigé (colonnes) et la croissance à l’infini (lignes)</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-[480px] text-sm">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-2 pr-4"><span className="sr-only">Croissance à l’infini</span></th>
                  {grid.costs.map((c) => <th key={c} scope="col" className={`px-3 py-2 font-medium ${num}`}>{formatPercent(c, 1)}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.values.map((row, i) => (
                  <tr key={grid.growths[i]} className="border-t border-navy-700/[0.08]">
                    <th scope="row" className={`py-2 pr-4 font-medium text-slate-500 ${num}`}>{formatPercent(grid.growths[i], 1)}</th>
                    {row.map((v, j) => (
                      <td key={j} className={`px-3 py-2 ${num} ${i === 2 && j === 2 ? 'bg-brand-50 font-extrabold text-navy-700' : 'text-slate-700'}`}>{formatPerShare(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function AssumptionRow({ field, original, current, draft, onChange }: {
  field: Field; original: number; current: number; draft: ValuationOverrides; onChange?: (o: ValuationOverrides) => void;
}) {
  const bag = field.kind === 'driver' ? 'drivers' : 'params';
  const override = (draft[bag] as Record<string, number | undefined>)[field.key];
  const [text, setText] = useState<string | null>(null);
  // Un retour aux hypothèses d'origine efface la saisie en cours
  useEffect(() => { if (override === undefined) setText(null); }, [override]);
  const help = explainTerm(field.label);

  const commit = (raw: string) => {
    setText(raw);
    const bagCopy = { ...(draft[bag] as Record<string, number>) };
    const v = Number(raw.replace(',', '.').replace(/\s|%/g, '')) / 100;
    if (raw.trim() === '' || !Number.isFinite(v)) return;
    bagCopy[field.key] = Math.max(-1, Math.min(1, v));
    onChange?.({ ...draft, [bag]: bagCopy });
  };

  return (
    <li className="flex items-center justify-between gap-4 border-b border-navy-700/[0.06] py-2 text-sm">
      <span className="flex items-center gap-1 text-slate-700">{field.label}{help && <InfoTip label={field.label}>{help}</InfoTip>}</span>
      {onChange ? (
        <span className="flex items-center gap-2">
          {override !== undefined && <span className="text-xs tabular-nums text-slate-400">AfriBourse : {formatPercent(original, 1)}</span>}
          <span className={`flex items-center rounded-lg border px-2 focus-within:ring-2 focus-within:ring-brand-400 ${override !== undefined ? 'border-brand-500 bg-brand-50' : 'border-navy-700/15 bg-white'}`}>
            <input inputMode="decimal" aria-label={`${field.label}, en pourcentage`} value={text ?? (current * 100).toFixed(1).replace('.', ',')}
              onChange={(e) => commit(e.target.value)} onBlur={() => setText(null)}
              className="w-16 bg-transparent py-1.5 text-right font-semibold tabular-nums text-navy-700 outline-none" />
            <span className="pl-1 text-slate-400" aria-hidden="true">%</span>
          </span>
        </span>
      ) : <span className="font-semibold tabular-nums text-navy-700">{formatPercent(current, 1)}</span>}
    </li>
  );
}

function Bars({ bars, base }: { bars: AutoSensitivityBar[]; base: number }) {
  const all = [base, ...bars.flatMap((b) => [b.low, b.high])];
  const min = Math.min(...all), span = Math.max(...all) - min || 1;
  const at = (v: number) => ((v - min) / span) * 100;
  return (
    <ul className="mt-5 space-y-4">
      {bars.map((b) => (
        <li key={b.key}>
          <p className="mb-1 flex flex-wrap justify-between gap-x-4 text-sm">
            <span className="font-medium text-slate-700">{b.label} <span className="text-xs font-normal text-slate-400">{b.shock}</span></span>
            <span className="tabular-nums text-slate-600">{formatPerShare(b.low)} à {formatPerShare(b.high)}</span>
          </p>
          <div className="relative h-4 rounded bg-slate-100" aria-hidden="true">
            <div className="absolute inset-y-0 rounded bg-navy-300" style={{ left: `${at(b.low)}%`, width: `${Math.max(0.5, at(b.high) - at(b.low))}%` }} />
            <div className="absolute inset-y-0 w-0.5 bg-brand-500" style={{ left: `${at(base)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
