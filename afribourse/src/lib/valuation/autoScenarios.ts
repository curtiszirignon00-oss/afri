// Trois scénarios et sensibilité, avec le moteur automatique (tous les titres, banques comprises).
//
// Le scénario de base est EXACTEMENT la valorisation publiée. Les deux autres déplacent les
// hypothèses d'exploitation autour de lui ; le coût du capital reste commun, le risque n'étant
// porté qu'une fois, par le taux d'actualisation.

import { buildAutoValuation, type AutoValuation, type AutoValuationInput } from './auto';
import type { ScenarioDrivers } from './projection';
import type { ScenarioId } from './types';

export const PARAM_KEYS = ['riskFreeRate', 'erp', 'crp', 'costOfDebt', 'taxRate', 'gTerminal'] as const;
export const DRIVER_KEYS = [
  'revenueGrowthFirst', 'revenueGrowthRest', 'operatingMarginRest', 'netMarginRest', 'payoutRatio', 'capexRatio', 'workingCapitalRatioTarget'
] as const;
export type ParamKey = (typeof PARAM_KEYS)[number];
export type DriverKey = (typeof DRIVER_KEYS)[number];

/** Réglages de l'abonné, en valeur absolue (0,08 = 8 %). Vide = hypothèses d'AfriBourse. */
export interface ValuationOverrides {
  params: Partial<Record<ParamKey, number>>;
  drivers: Partial<Record<DriverKey, number>>;
  multipleFactor?: number;
}
export const NO_OVERRIDES: ValuationOverrides = { params: {}, drivers: {} };
export const hasOverrides = (o: ValuationOverrides) =>
  Object.keys(o.params).length > 0 || Object.keys(o.drivers).length > 0 || o.multipleFactor !== undefined;

/** Écart de chaque scénario au cas de base : points de croissance, part relative des marges et des multiples. */
export const SCENARIO_SHIFT = { growth: 0.02, margin: 0.1, multiple: 0.1 } as const;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number')) as T;

export function runWithOverrides(input: AutoValuationInput, o: ValuationOverrides): AutoValuation {
  return buildAutoValuation({
    ...input,
    params: { ...input.params, ...defined(o.params) },
    adjust: { drivers: defined(o.drivers), multipleFactor: o.multipleFactor }
  });
}

/** Réglages d'un scénario, construits sur les hypothèses de son cas de base. */
function shifted(base: ScenarioDrivers, o: ValuationOverrides, sign: 1 | -1): ValuationOverrides {
  // Une marge négative s'améliore en remontant vers zéro, pas en se multipliant
  const margin = (x: number) => x + sign * SCENARIO_SHIFT.margin * Math.abs(x);
  return {
    params: o.params,
    drivers: {
      ...o.drivers,
      revenueGrowthRest: base.revenueGrowthRest + sign * SCENARIO_SHIFT.growth,
      operatingMarginRest: margin(base.operatingMarginRest),
      netMarginRest: margin(base.netMarginRest)
    },
    multipleFactor: (o.multipleFactor ?? 1) * (1 + sign * SCENARIO_SHIFT.multiple)
  };
}

export type ScenarioValuations = Record<ScenarioId, AutoValuation>;

export function buildAutoScenarios(input: AutoValuationInput, o: ValuationOverrides = NO_OVERRIDES): ScenarioValuations {
  const base = runWithOverrides(input, o);
  return {
    pessimistic: runWithOverrides(input, shifted(base.drivers, o, -1)),
    base,
    optimistic: runWithOverrides(input, shifted(base.drivers, o, 1))
  };
}

export interface AutoSensitivityBar { key: string; label: string; shock: string; low: number; high: number; swing: number }

/** De combien la valeur de synthèse bouge quand une seule hypothèse change. Trié par effet. */
export function autoSensitivity(input: AutoValuationInput, base: AutoValuation, o: ValuationOverrides = NO_OVERRIDES): AutoSensitivityBar[] {
  const d = base.drivers;
  const p = base.params;
  const param = (k: ParamKey, v: number): ValuationOverrides => ({ ...o, params: { ...o.params, [k]: v } });
  const driver = (patch: ValuationOverrides['drivers']): ValuationOverrides => ({ ...o, drivers: { ...o.drivers, ...patch } });
  const margins = (f: number) => driver({ operatingMarginRest: d.operatingMarginRest * f, netMarginRest: d.netMarginRest * f });
  const growth = (x: number) => driver({ revenueGrowthRest: d.revenueGrowthRest + x });
  const payout = (x: number) => driver({ payoutRatio: clamp(d.payoutRatio + x, 0, 1) });

  const shocks: { key: string; label: string; shock: string; a: ValuationOverrides; b: ValuationOverrides }[] = [
    // Le taux sans risque, et non une prime : le choc est le même quel que soit le bêta
    { key: 'cost', label: 'Rendement exigé', shock: '± 1 pt', a: param('riskFreeRate', p.riskFreeRate + 0.01), b: param('riskFreeRate', p.riskFreeRate - 0.01) },
    { key: 'g', label: 'Croissance à l’infini', shock: '± 0,5 pt', a: param('gTerminal', p.gTerminal - 0.005), b: param('gTerminal', p.gTerminal + 0.005) },
    { key: 'growth', label: 'Croissance de l’activité', shock: '± 2 pts', a: growth(-0.02), b: growth(0.02) },
    { key: 'margin', label: 'Marges', shock: '± 10 %', a: margins(0.9), b: margins(1.1) },
    { key: 'payout', label: 'Part du bénéfice distribuée', shock: '± 10 pts', a: payout(-0.1), b: payout(0.1) }
  ];
  if (base.profile === 'CORPORATE') {
    shocks.push({ key: 'capex', label: 'Investissements', shock: '± 10 %', a: driver({ capexRatio: d.capexRatio * 1.1 }), b: driver({ capexRatio: d.capexRatio * 0.9 }) });
  }
  if (base.profile === 'FINANCIAL') {
    const f = o.multipleFactor ?? 1;
    shocks.push({ key: 'multiple', label: 'Multiples des banques comparables', shock: '± 10 %', a: { ...o, multipleFactor: f * 0.9 }, b: { ...o, multipleFactor: f * 1.1 } });
  }

  return shocks
    .flatMap(({ a, b, key, label, shock }): AutoSensitivityBar[] => {
      const x = runWithOverrides(input, a).values.weighted;
      const y = runWithOverrides(input, b).values.weighted;
      if (x === null || y === null || x === y) return [];
      return [{ key, label, shock, low: Math.min(x, y), high: Math.max(x, y), swing: Math.abs(x - y) }];
    })
    .sort((x, y) => y.swing - x.swing);
}

const STEPS = [-0.01, -0.005, 0, 0.005, 0.01];

/** Valeur de synthèse selon le rendement exigé (colonnes) et la croissance à l'infini (lignes). */
export function autoGrid(input: AutoValuationInput, base: AutoValuation, o: ValuationOverrides = NO_OVERRIDES) {
  const at = (k: number, g: number) => runWithOverrides(input, {
    ...o, params: { ...o.params, riskFreeRate: base.params.riskFreeRate + k, gTerminal: base.params.gTerminal + g }
  });
  return {
    costs: STEPS.map((k) => base.capital.costOfEquity + k),
    growths: STEPS.map((g) => base.params.gTerminal + g),
    values: STEPS.map((g) => STEPS.map((k) => at(k, g).values.weighted))
  };
}
