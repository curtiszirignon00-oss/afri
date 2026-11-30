import { describe, it, expect } from 'vitest';
import { buildProfile, cagr, pillarScores, strengths } from '../comparisonFundamentals';
import type { AnnualFinancial } from '../../services/stockApi';

// Données réelles SONATEL (SNTS) 2020–2025, montants en millions de FCFA
const SNTS: AnnualFinancial[] = [
  { y: 2020, rev: 1206086, ni: 201272, eps: 201.272, div: 122.5, roe: 26.87, nm: 16.69, eq: 749177, debt: 350903 },
  { y: 2021, rev: 1334874, ni: 211053.554, eps: 211.05, div: 140, roe: 31.43, nm: 15.81, eq: 671496, debt: 259273 },
  { y: 2022, rev: 1455049, ni: 235974.166, eps: 235.97, div: 150, roe: 31.72, nm: 16.22, eq: 743948, debt: 256647 },
  { y: 2023, rev: 1620701, ni: 279448.007, eps: 279.45, div: 157.5, roe: 31.77, nm: 17.24, eq: 879511, debt: 221263.841 },
  { y: 2024, rev: 1776443, ni: 328750, eps: 328.75, div: 165.5, roe: 31.3, nm: 18.51, eq: 1050347, debt: 326443 },
  { y: 2025, rev: 1923122, ni: 341963, eps: 341.96, div: 174, roe: 29.46, nm: 17.78, eq: 1160715, debt: 303176 },
].reverse().map(r => ({
  id: String(r.y), stock_ticker: 'SNTS', year: r.y, revenue: r.rev, net_income: r.ni, eps: r.eps, dividend: r.div,
  roe: r.roe, net_margin: r.nm, total_capitaux_propres: r.eq, total_dettes_financieres: r.debt, total_actif: r.eq * 3,
}));

describe('profil fondamental', () => {
  const p = buildProfile(SNTS, { price: 2650, per: 7.7, pb: 2.6, dividendYield: null, roe: null });

  it('prend le dernier exercice, quel que soit l\'ordre reçu', () => {
    expect(p.lastYear).toBe(2025);
    expect(p.years).toEqual([2020, 2021, 2022, 2023, 2024, 2025]);
    expect(p.roe).toBe(29.46);
  });
  it('croissance annuelle moyenne sur 5 ans', () => {
    expect(p.revenueCagr).toBeCloseTo((Math.pow(1923122 / 1206086, 1 / 5) - 1) * 100, 9);
    expect(p.dividendCagr).toBeCloseTo((Math.pow(174 / 122.5, 1 / 5) - 1) * 100, 9);
  });
  it('ratios dérivés : rendement, distribution, endettement, fonds propres', () => {
    expect(p.dividendYield).toBeCloseTo(174 / 2650 * 100, 9);
    expect(p.payout).toBeCloseTo(174 / 341.96 * 100, 9);
    expect(p.gearing).toBeCloseTo(303176 / 1160715 * 100, 9);
    expect(p.equityRatio).toBeCloseTo(100 / 3, 9);
  });
  it('dernière croissance recalculée si absente de la base', () => {
    expect(p.netIncomeGrowthLast).toBeCloseTo((341963 - 328750) / 328750 * 100, 9);
  });
  it('évolution sur 1 an : 2024 → 2025, avec les montants des deux exercices', () => {
    expect(p.prevYear).toBe(2024);
    expect(p.revenuePrev).toBe(1776443);
    expect(p.revenueGrowthLast).toBeCloseTo((1923122 / 1776443 - 1) * 100, 9);
    expect(p.epsGrowthLast).toBeCloseTo((341.96 / 328.75 - 1) * 100, 9);
    expect(p.dividendGrowthLast).toBeCloseTo((174 / 165.5 - 1) * 100, 9);
  });
  it('régularité : bénéfices chaque année, 5 hausses sur 5', () => {
    expect(p.profitableYears).toBe(6);
    expect(p.netIncomeUps).toBe(5);
    expect(p.netIncomeSteps).toBe(5);
  });
  it('titre sans données : tout est vide, rien ne plante', () => {
    const e = buildProfile(undefined, { price: 1000, per: null, pb: null, dividendYield: null, roe: null });
    expect(e.lastYear).toBeNull();
    expect(e.revenueCagr).toBeNull();
    expect(e.payout).toBeNull();
  });
});

describe('TCAM', () => {
  it('ignore les valeurs nulles ou négatives aux extrémités', () => {
    expect(cagr([{ year: 2020, value: -5 }, { year: 2021, value: 100 }, { year: 2023, value: 121 }])).toBeCloseTo(10, 9);
    expect(cagr([{ year: 2024, value: 100 }])).toBeNull();
  });
});

describe('piliers relatifs', () => {
  const mk = (per: number, roe: number, rev0: number, rev1: number, yieldPct: number) =>
    buildProfile(
      [
        { id: 'a', stock_ticker: 'X', year: 2021, revenue: rev0, net_income: rev0 / 10, roe, net_margin: 10 },
        { id: 'b', stock_ticker: 'X', year: 2024, revenue: rev1, net_income: rev1 / 10, roe, net_margin: 10 },
      ],
      { price: 1000, per, pb: null, dividendYield: yieldPct, roe: null },
    );
  it('le moins cher a 100 en valorisation, le plus rentable 100 en rentabilité', () => {
    const scores = pillarScores([mk(5, 10, 100, 200, 3), mk(15, 30, 100, 110, 8)]);
    expect(scores[0].valuation).toBe(100);
    expect(scores[1].valuation).toBe(0);
    // ROE meilleur (100) mais marges nettes égales (50 chacun) : moyenne 75
    expect(scores[1].profitability).toBe(75);
    expect(scores[0].profitability).toBe(25);
    expect(scores[0].growth).toBe(100);
    expect(scores[1].dividend).toBe(100);
  });
  it('un seul titre comparable : pas de score', () => {
    expect(pillarScores([mk(5, 10, 100, 200, 3)])[0].valuation).toBeNull();
  });
  it('points forts et faibles', () => {
    expect(strengths({ valuation: 100, profitability: 0, growth: 50, dividend: null, solidity: 80 }))
      .toEqual({ strong: ['valuation', 'solidity'], weak: ['profitability'] });
  });
});
