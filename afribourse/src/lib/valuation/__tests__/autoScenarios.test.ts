import { describe, expect, it } from 'vitest';
import { buildAutoValuation, type AutoValuationInput } from '../auto';
import { NO_OVERRIDES, autoSensitivity, buildAutoScenarios, runWithOverrides } from '../autoScenarios';

const annual = [2021, 2022, 2023, 2024, 2025].map((year, i) => ({
  year, revenue: 1000 * 1.05 ** i, netIncome: 100 * 1.05 ** i, equity: 600 + 20 * i, eps: 100 * 1.05 ** i, dividendPerShare: 60 * 1.05 ** i,
}));
const peers = ['A', 'B', 'C', 'D', 'E', 'F'].map((s, i) => ({ symbol: s, pe: 10 + 2 * i, pb: 2 + 0.6 * i, roe: 15 + 3 * i }));
const common = { statements: [], annual, sharesOutstanding: 1_000_000, price: 1000, sectorSheets: [], sectorLeveredBeta: 0.6, asOfYear: 2026 };
const inputs: [string, AutoValuationInput][] = [
  ['société', { ...common, symbol: 'XXXC', isFinancial: false, peers: [] } as unknown as AutoValuationInput],
  ['banque', { ...common, symbol: 'BANK', isFinancial: true, peers } as unknown as AutoValuationInput],
];

describe.each(inputs)('scénarios : %s', (_name, input) => {
  const published = buildAutoValuation(input);
  it('sans réglage, le cas de base est exactement la valorisation publiée', () => {
    expect(runWithOverrides(input, NO_OVERRIDES).values).toEqual(published.values);
    expect(buildAutoScenarios(input).base.values.weighted).toBe(published.values.weighted);
  });
  it('pessimiste < base < optimiste', () => {
    const s = buildAutoScenarios(input);
    expect(s.pessimistic.values.weighted!).toBeLessThan(s.base.values.weighted!);
    expect(s.optimistic.values.weighted!).toBeGreaterThan(s.base.values.weighted!);
  });
  it('sensibilité : triée par effet, sans valeur impossible', () => {
    const bars = autoSensitivity(input, published);
    expect(bars.length).toBeGreaterThan(0);
    expect(bars.every((b) => Number.isFinite(b.low) && Number.isFinite(b.high))).toBe(true);
    expect(bars.map((b) => b.swing)).toEqual([...bars.map((b) => b.swing)].sort((a, b) => b - a));
  });
});

it('banque : les multiples suivent leur coefficient', () => {
  const input = inputs[1][1];
  const base = buildAutoValuation(input), higher = runWithOverrides(input, { ...NO_OVERRIDES, multipleFactor: 1.1 });
  expect(higher.values.per! / base.values.per!).toBeCloseTo(1.1, 6);
});
