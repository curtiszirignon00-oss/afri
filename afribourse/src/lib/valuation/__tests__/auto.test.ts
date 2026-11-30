import { describe, expect, it } from 'vitest';
import { buildAutoValuation, valuationScore, relativeValuationScore, LEGACY_AUTO_RULES, type AutoValuationInput } from '../auto';
import { estimateCurrentYear, type Statement } from '../historicals';

const fyRow = (year: number, revenue: number, netIncome: number): Statement => ({ year, period: 'FY', revenue, netIncome });

describe("estimation de l'exercice en cours", () => {
  const base: Statement[] = [
    fyRow(2023, 1000, 100),
    fyRow(2024, 1100, 120),
    fyRow(2025, 1200, 130),
    { year: 2023, period: 'S1', revenue: 450 },
    { year: 2024, period: 'S1', revenue: 550 },
    { year: 2025, period: 'S1', revenue: 480 },
    { year: 2024, period: 'M9', revenue: 800 },
    { year: 2025, period: 'M9', revenue: 900 }
  ];

  it('neuf mois connus : ajoute le quatrieme trimestre median, en proportion des neuf mois', () => {
    const est = estimateCurrentYear([...base, { year: 2026, period: 'M9', revenue: 990 }], 'revenue', 2026);
    // T4/9M : 2024 = 300/800 = 0,375 ; 2025 = 300/900 = 0,3333 -> mediane 0,35417
    expect(est.method).toBe('M9_PLUS_T4');
    expect(est.coefficient).toBeCloseTo((0.375 + 1 / 3) / 2, 6);
    expect(est.value).toBeCloseTo(990 * (1 + (0.375 + 1 / 3) / 2), 4);
    expect(est.sampleYears).toEqual([2024, 2025]);
  });

  it('semestre connu : divise par la part mediane du semestre', () => {
    const est = estimateCurrentYear([...base, { year: 2026, period: 'S1', revenue: 520 }], 'revenue', 2026);
    // S1/FY : 0,45 ; 0,5 ; 0,4 -> mediane 0,45
    expect(est.method).toBe('S1_COEFFICIENT');
    expect(est.coefficient).toBeCloseTo(0.45, 6);
    expect(est.value).toBeCloseTo(520 / 0.45, 4);
  });

  it('prefere les neuf mois au semestre quand les deux existent', () => {
    const est = estimateCurrentYear(
      [...base, { year: 2026, period: 'S1', revenue: 520 }, { year: 2026, period: 'M9', revenue: 990 }],
      'revenue',
      2026
    );
    expect(est.method).toBe('M9_PLUS_T4');
  });

  it('sans historique comparable : aucune estimation, la tendance prend le relais', () => {
    const est = estimateCurrentYear([...base, { year: 2026, period: 'T1', revenue: 300 }], 'revenue', 2026);
    expect(est.method).toBeNull();
    expect(est.value).toBeNull();
    expect(est.lastPeriod).toBe('T1');
  });

  it("ignore les exercices ou l'agregat est negatif", () => {
    const rows: Statement[] = [
      fyRow(2024, 1000, -50),
      fyRow(2025, 1100, 110),
      { year: 2024, period: 'S1', netIncome: 20 },
      { year: 2025, period: 'S1', netIncome: 44 },
      { year: 2026, period: 'S1', netIncome: 50 }
    ];
    const est = estimateCurrentYear(rows, 'netIncome', 2026);
    expect(est.sampleYears).toEqual([2025]);
    expect(est.value).toBeCloseTo(50 / 0.4, 6);
  });
});

describe('note de valorisation', () => {
  it('vaut 50 quand la valeur egale le cours, et rien sans valeur positive', () => {
    expect(valuationScore(1000, 1000)).toBe(50);
    expect(valuationScore(1700, 1000)).toBe(92);
    expect(valuationScore(400, 1000)).toBe(8);
    expect(valuationScore(-200, 1000)).toBeNull();
    expect(valuationScore(null, 1000)).toBeNull();
    expect(valuationScore(1000, 0)).toBeNull();
  });
});

describe('note relative au marche', () => {
  it('vaut 50 dans la mediane, quel que soit le niveau absolu du potentiel', () => {
    expect(relativeValuationScore(-0.35, -0.35)).toBe(50);
    // -10 % quand le marche est a -35 % : 38 % au-dessus de la mediane
    expect(relativeValuationScore(-0.1, -0.35)).toBe(76);
    expect(relativeValuationScore(-0.6, -0.35)).toBe(22);
    expect(relativeValuationScore(0.2, null)).toBeNull();
    expect(relativeValuationScore(-1, -0.2)).toBeNull();
  });
});

describe('valorisation automatique', () => {
  const annual = [2021, 2022, 2023, 2024, 2025].map((year, i) => ({
    year,
    revenue: 1000 * Math.pow(1.05, i),
    netIncome: 100 * Math.pow(1.05, i),
    equity: 600 + 20 * i,
    eps: 100 * Math.pow(1.05, i),
    dividendPerShare: 60 * Math.pow(1.05, i)
  }));
  const common = {
    statements: [] as Statement[],
    annual,
    sharesOutstanding: 1_000_000,
    price: 1000,
    sectorSheets: [],
    sectorLeveredBeta: 0.6,
    asOfYear: 2026
  };

  it('societe sans etats detailles : DDM seul, moitie Gordon moitie deux phases', () => {
    const v = buildAutoValuation({ ...common, symbol: 'XXXC', isFinancial: false, peers: [] } as AutoValuationInput);
    expect(v.profile).toBe('LIGHT');
    expect(v.values.dcf).toBeNull();
    expect(v.drivers.payoutRatio).toBeCloseTo(0.6, 6);
    expect(v.synthesis.map((c) => [c.method, c.weight])).toEqual([
      ['DDM_GORDON', 0.5],
      ['DDM_TWO_STAGE', 0.5]
    ]);
    expect(v.values.weighted).toBeCloseTo((v.values.ddmGordon! + v.values.ddmTwoStage!) / 2, 6);
    // Beta sectoriel 0,6 ramene pour un tiers vers 1 : 0,7333
    expect(v.capital.betaLevered).toBeCloseTo(0.6 * (2 / 3) + 1 / 3, 6);
    // Ke = taux sans risque FCFA 3,4 % + β × (prime mature 4,2 % + prime pays CI 3,72 %), sans double comptage
    expect(v.capital.costOfEquity).toBeCloseTo(0.034 + (0.6 * (2 / 3) + 1 / 3) * (0.042 + 0.0372), 6);
    expect(v.basisLabel).toBe('tendance');
  });

  it('banque : PER et PBR des pairs a 40 % chacun, DDM a 10 % + 10 %', () => {
    const peers = [
      { symbol: 'AAAC', pe: 10, pb: 2.0, roe: 15 },
      { symbol: 'BBBC', pe: 12, pb: 2.6, roe: 18 },
      { symbol: 'CCCC', pe: 14, pb: 3.2, roe: 21 },
      { symbol: 'DDDC', pe: 16, pb: 3.8, roe: 24 },
      { symbol: 'EEEC', pe: 18, pb: 4.4, roe: 27 },
      { symbol: 'GGGC', pe: 14, pb: 5.0, roe: 30 },
      { symbol: 'FFFC', pe: 250, pb: 1.0, roe: 1 }, // PER aberrant : hors moyenne
      { symbol: 'BANK', pe: 5, pb: 9, roe: 50 } // le titre lui-meme : exclu
    ];
    const v = buildAutoValuation({ ...common, symbol: 'BANK', isFinancial: true, peers } as AutoValuationInput);
    expect(v.profile).toBe('FINANCIAL');
    expect(v.multiples!.peerPeMean).toBeCloseTo(14, 6);
    expect(v.multiples!.peersUsedForPe).not.toContain('BANK');
    expect(v.values.per).toBeCloseTo(14 * v.multiples!.eps!, 4);
    // Les six pairs sont alignes sur PBR = 0,2 x ROE - 1 : la droite est retrouvee.
    expect(v.multiples!.regression!.slope).toBeCloseTo(0.2, 6);
    expect(v.multiples!.regression!.r2).toBeCloseTo(1, 6);
    expect(v.synthesis.map((c) => c.weight)).toEqual([0.4, 0.4, 0.1, 0.1]);
    expect(v.values.dcf).toBeNull();
  });

  it("une publication de l'exercice en cours ancre la projection et entre dans le regime", () => {
    const statements: Statement[] = [
      { year: 2025, period: 'M9', revenue: annual[4].revenue * 0.75, netIncome: annual[4].netIncome * 0.75 },
      { year: 2026, period: 'M9', revenue: annual[4].revenue * 0.75 * 1.2, netIncome: annual[4].netIncome * 0.75 * 1.2 }
    ];
    const v = buildAutoValuation({ ...common, statements, symbol: 'XXXC', isFinancial: false, peers: [] } as AutoValuationInput);
    expect(v.estimates.revenue.method).toBe('M9_PLUS_T4');
    expect(v.drivers.revenueGrowthFirst).toBeCloseTo(0.2, 6);
    expect(v.basisLabel).toBe('9 mois 2026');
    // Le regime integre 2026 estime : il depasse le rythme historique de 5 %.
    expect(v.drivers.revenueGrowthRest).toBeGreaterThan(0.05);
  });

  it('un resultat negatif ne produit ni DDM ni valeur de synthese', () => {
    const losing = annual.map((a) => ({ ...a, netIncome: -50, eps: -50, dividendPerShare: 0 }));
    const v = buildAutoValuation({ ...common, annual: losing, symbol: 'XXXC', isFinancial: false, peers: [] } as AutoValuationInput);
    expect(v.values.ddm).toBeNull();
    expect(v.values.weighted).toBeNull();
    expect(v.reliability.level).toBe('FAIBLE');
  });

  it('garde-fou : une marge qui s effondre le dernier exercice est moyennee avec la mediane', () => {
    const collapsing = annual.map((a, i) => (i === 4 ? { ...a, netIncome: a.revenue * 0.01, eps: a.revenue * 0.01 } : a));
    const guarded = buildAutoValuation({ ...common, annual: collapsing, symbol: 'XXXC', isFinancial: false, peers: [] } as AutoValuationInput);
    const legacy = buildAutoValuation({
      ...common, annual: collapsing, symbol: 'XXXC', isFinancial: false, peers: [], params: LEGACY_AUTO_RULES
    } as AutoValuationInput);
    expect(legacy.drivers.netMarginRest).toBeCloseTo(0.1, 6); // mediane seule
    expect(guarded.drivers.netMarginRest).toBeCloseTo((0.1 + 0.01) / 2, 6);
  });

  it('banque : le PER n est pas applique a un benefice effondre, la decote de holding reduit les multiples', () => {
    const peers = [10, 12, 14, 16, 18, 14].map((pe, i) => ({ symbol: `P${i}XC`, pe, pb: 0.2 * (15 + 3 * i) - 1, roe: 15 + 3 * i }));
    const weak = annual.map((a, i) => (i === 4 ? { ...a, netIncome: 2, eps: 2 } : a));
    const v = buildAutoValuation({ ...common, annual: weak, symbol: 'BANK', isFinancial: true, peers } as AutoValuationInput);
    expect(v.values.per).toBeNull(); // le titre cote 500 fois son benefice
    expect(v.multiples!.perReason).toContain('non représentatif');

    const plain = buildAutoValuation({ ...common, symbol: 'BANK', isFinancial: true, peers } as AutoValuationInput);
    const holding = buildAutoValuation({
      ...common, symbol: 'BANK', isFinancial: true, peers, params: { holdingDiscount: 0.33 }
    } as AutoValuationInput);
    expect(holding.values.per!).toBeCloseTo(plain.values.per! * 0.67, 6);
    expect(holding.values.pbr!).toBeCloseTo(plain.values.pbr! * 0.67, 6);
  });

  it('une rupture du chiffre d affaires borne la fenetre de tendance', () => {
    const broken = [
      { year: 2021, revenue: 5000 }, { year: 2022, revenue: 5200 }, { year: 2023, revenue: 2000 },
      { year: 2024, revenue: 2100 }, { year: 2025, revenue: 2205 }
    ].map((a) => ({ ...a, netIncome: a.revenue * 0.1, equity: 600, eps: a.revenue * 0.1, dividendPerShare: a.revenue * 0.05 }));
    const v = buildAutoValuation({ ...common, annual: broken, symbol: 'XXXC', isFinancial: false, peers: [] } as AutoValuationInput);
    expect(v.drivers.revenueGrowthRest).toBeCloseTo(0.05, 6); // 2023-2025 seulement
  });
});
