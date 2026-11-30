/**
 * Comparateur d'actions : ratios fondamentaux, évolution sur plusieurs exercices et vue d'ensemble
 * par pilier (valorisation, rentabilité, croissance, dividende, solidité).
 *
 * Données : exercices publiés (AnnualFinancials, montants en MILLIONS de FCFA, ratios en %),
 * cours du jour pour les ratios de marché. Les piliers sont RELATIFS aux titres comparés :
 * 100 = meilleur de la sélection, 0 = moins bon. Ce n'est pas une note absolue.
 */
import type { AnnualFinancial } from '../services/stockApi';

export interface FundamentalProfile {
  /** Exercices utilisés, du plus ancien au plus récent */
  years: number[];
  lastYear: number | null;
  // Ratios du dernier exercice (ou au cours du jour)
  per: number | null;
  pb: number | null;
  roe: number | null;
  roa: number | null;
  netMargin: number | null;
  operatingMargin: number | null;
  dividend: number | null;
  dividendYield: number | null;
  /** Part du bénéfice distribuée (%) */
  payout: number | null;
  /** Dettes financières / capitaux propres (%) */
  gearing: number | null;
  /** Capitaux propres / total du bilan (%) */
  equityRatio: number | null;
  revenue: number | null;
  netIncome: number | null;
  // Évolution
  /** Croissance annuelle moyenne (TCAM, %) sur la période disponible */
  revenueCagr: number | null;
  netIncomeCagr: number | null;
  epsCagr: number | null;
  dividendCagr: number | null;
  /** Évolution sur 1 an (dernier exercice vs précédent, %) */
  revenueGrowthLast: number | null;
  netIncomeGrowthLast: number | null;
  epsGrowthLast: number | null;
  dividendGrowthLast: number | null;
  /** Exercice précédent et ses montants (millions FCFA), pour afficher « N-1 → N » */
  prevYear: number | null;
  revenuePrev: number | null;
  netIncomePrev: number | null;
  /** Exercices bénéficiaires / exercices connus */
  profitableYears: number;
  /** Hausses du résultat net d'un exercice à l'autre / comparaisons possibles */
  netIncomeUps: number;
  netIncomeSteps: number;
  /** Séries pour les mini-graphiques (une valeur par exercice, null si absente) */
  series: { revenue: (number | null)[]; netIncome: (number | null)[]; roe: (number | null)[]; dividend: (number | null)[] };
}

const num = (v: number | null | undefined): number | null => (v == null || !Number.isFinite(v) ? null : v);

/** TCAM entre la première et la dernière valeur positive (au moins 2 exercices d'écart) */
export function cagr(points: { year: number; value: number | null }[]): number | null {
  const valid = points.filter(p => p.value !== null && (p.value as number) > 0) as { year: number; value: number }[];
  if (valid.length < 2) return null;
  const first = valid[0];
  const last = valid[valid.length - 1];
  const span = last.year - first.year;
  if (span < 1) return null;
  return (Math.pow(last.value / first.value, 1 / span) - 1) * 100;
}

const growth = (a: number | null, b: number | null) => (a !== null && b !== null && a !== 0 ? ((b - a) / Math.abs(a)) * 100 : null);

export interface MarketInputs {
  price: number | null;
  /** PER au cours du jour (serveur) */
  per: number | null;
  pb: number | null;
  dividendYield: number | null;
  roe: number | null;
}

export function buildProfile(rows: AnnualFinancial[] | undefined, market: MarketInputs): FundamentalProfile {
  const sorted = [...(rows ?? [])].sort((a, b) => a.year - b.year);
  const years = sorted.map(r => r.year);
  const last = [...sorted].reverse().find(r => r.revenue != null || r.net_income != null) ?? null;
  const prev = last ? sorted.filter(r => r.year < last.year).pop() ?? null : null;

  const revenue = num(last?.revenue);
  const netIncome = num(last?.net_income);
  const eps = num(last?.eps);
  const dividend = num(last?.dividend);
  const equity = num(last?.total_capitaux_propres);
  const assets = num(last?.total_actif);
  const debt = num(last?.total_dettes_financieres);

  const series = {
    revenue: sorted.map(r => num(r.revenue)),
    netIncome: sorted.map(r => num(r.net_income)),
    roe: sorted.map(r => num(r.roe)),
    dividend: sorted.map(r => num(r.dividend)),
  };
  const pts = (k: keyof typeof series) => sorted.map((r, i) => ({ year: r.year, value: series[k][i] }));
  const epsPts = sorted.map(r => ({ year: r.year, value: num(r.eps) }));

  const ni = series.netIncome.filter((v): v is number => v !== null);
  let ups = 0;
  for (let i = 1; i < ni.length; i++) if (ni[i] > ni[i - 1]) ups++;

  const price = market.price && market.price > 0 ? market.price : null;
  return {
    years,
    lastYear: last?.year ?? null,
    per: market.per ?? num(last?.pe_ratio),
    pb: market.pb,
    roe: num(last?.roe) ?? market.roe,
    roa: num(last?.roa),
    netMargin: num(last?.net_margin) ?? (revenue && netIncome !== null ? (netIncome / revenue) * 100 : null),
    operatingMargin: num(last?.operating_margin),
    dividend,
    dividendYield: market.dividendYield ?? (dividend !== null && price ? (dividend / price) * 100 : null),
    payout: dividend !== null && eps && eps > 0 ? (dividend / eps) * 100 : null,
    gearing: debt !== null && equity && equity > 0 ? (debt / equity) * 100 : null,
    equityRatio: equity !== null && assets && assets > 0 ? (equity / assets) * 100 : null,
    revenue,
    netIncome,
    revenueCagr: cagr(pts('revenue')),
    netIncomeCagr: cagr(pts('netIncome')),
    epsCagr: cagr(epsPts),
    dividendCagr: cagr(pts('dividend')),
    // Recalculé à partir des montants affichés (cohérent avec eux) ; colonne de la base en secours
    revenueGrowthLast: growth(num(prev?.revenue), revenue) ?? num(last?.revenue_growth),
    netIncomeGrowthLast: growth(num(prev?.net_income), netIncome) ?? num(last?.net_income_growth),
    epsGrowthLast: growth(num(prev?.eps), eps),
    dividendGrowthLast: growth(num(prev?.dividend), dividend),
    prevYear: prev?.year ?? null,
    revenuePrev: num(prev?.revenue),
    netIncomePrev: num(prev?.net_income),
    profitableYears: ni.filter(v => v > 0).length,
    netIncomeUps: ups,
    netIncomeSteps: Math.max(0, ni.length - 1),
    series,
  };
}

// ─── Vue d'ensemble : piliers relatifs ───────────────────────────────────────

export type PillarId = 'valuation' | 'profitability' | 'growth' | 'dividend' | 'solidity';

export const PILLARS: { id: PillarId; label: string; hint: string }[] = [
  { id: 'valuation', label: 'Valorisation', hint: 'PER et P/B les plus bas' },
  { id: 'profitability', label: 'Rentabilité', hint: 'ROE et marge nette' },
  { id: 'growth', label: 'Croissance', hint: 'Croissance annuelle du CA et du résultat' },
  { id: 'dividend', label: 'Dividende', hint: 'Rendement et progression du dividende' },
  { id: 'solidity', label: 'Solidité', hint: 'Endettement, fonds propres, régularité des bénéfices' },
];

type Criterion = { value: (p: FundamentalProfile) => number | null; better: 'high' | 'low' };

const CRITERIA: Record<PillarId, Criterion[]> = {
  // PER / P/B négatifs (pertes) exclus du classement
  valuation: [
    { value: p => (p.per && p.per > 0 ? p.per : null), better: 'low' },
    { value: p => (p.pb && p.pb > 0 ? p.pb : null), better: 'low' },
  ],
  profitability: [{ value: p => p.roe, better: 'high' }, { value: p => p.netMargin, better: 'high' }],
  growth: [{ value: p => p.revenueCagr, better: 'high' }, { value: p => p.netIncomeCagr, better: 'high' }],
  dividend: [{ value: p => p.dividendYield, better: 'high' }, { value: p => p.dividendCagr, better: 'high' }],
  solidity: [
    { value: p => p.gearing, better: 'low' },
    { value: p => p.equityRatio, better: 'high' },
    { value: p => (p.years.length ? (p.profitableYears / Math.max(1, p.series.netIncome.filter(v => v !== null).length)) * 100 : null), better: 'high' },
  ],
};

/**
 * Score de 0 à 100 par pilier pour chaque titre : moyenne de ses rangs sur les critères du pilier
 * (100 = meilleur de la sélection). null si moins de 2 titres comparables sur ce pilier.
 */
export function pillarScores(profiles: FundamentalProfile[]): Record<PillarId, number | null>[] {
  const out = profiles.map(() => ({}) as Record<PillarId, number | null>);
  for (const pillar of PILLARS) {
    const sums = profiles.map(() => ({ total: 0, n: 0 }));
    for (const c of CRITERIA[pillar.id]) {
      const vals = profiles.map(p => c.value(p));
      const present = vals.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null && Number.isFinite(x.v));
      if (present.length < 2) continue;
      const sortedVals = present.map(x => x.v).sort((a, b) => a - b);
      for (const { v, i } of present) {
        // Rang moyen en cas d'égalité, ramené à 0–100
        const lo = sortedVals.indexOf(v);
        const hi = sortedVals.lastIndexOf(v);
        const rank = (lo + hi) / 2 / (sortedVals.length - 1);
        sums[i].total += (c.better === 'high' ? rank : 1 - rank) * 100;
        sums[i].n += 1;
      }
    }
    sums.forEach((s, i) => { out[i][pillar.id] = s.n > 0 ? s.total / s.n : null; });
  }
  return out;
}

/** Points forts / points faibles d'un titre dans la sélection */
export function strengths(scores: Record<PillarId, number | null>): { strong: PillarId[]; weak: PillarId[] } {
  const strong: PillarId[] = [];
  const weak: PillarId[] = [];
  for (const p of PILLARS) {
    const s = scores[p.id];
    if (s === null) continue;
    if (s >= 75) strong.push(p.id);
    else if (s <= 25) weak.push(p.id);
  }
  return { strong, weak };
}
