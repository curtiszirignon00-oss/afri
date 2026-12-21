// Valorisation automatique « scénario de base » — celle qui alimente le pilier
// fondamental du score de confiance et les feuilles de calcul de l'administration.
//
// Une seule fonction pure, `buildAutoValuation`, sans réglage manuel : les mêmes
// règles s'appliquent aux 48 titres, ce qui rend les notes comparables entre eux.
//
//   - Société avec états financiers détaillés : DCF + DDM (Gordon et deux phases).
//   - Société sans états détaillés            : DDM seul (chiffre d'affaires,
//     résultat net et dividende suffisent).
//   - Banque / établissement financier        : multiples PER et PBR + DDM. Pas de
//     DCF : la dette d'une banque est sa matière première, pas un financement.
//
// L'exercice en cours est estimé depuis la dernière publication intermédiaire
// (médiane de l'historique), puis sert de point de départ et entre dans les
// moyennes de régime des exercices suivants. Sans publication : tendance.

import { computeCostOfCapital } from './cost-of-capital';
import { analyzeCostOfDebt } from './cost-of-debt';
import {
  buildHistoricalSeries,
  cagr,
  estimateCurrentYear,
  median,
  type CurrentYearEstimate,
  type Statement
} from './historicals';
import {
  discountedCashFlow,
  dividendDiscountModel,
  netAssetValue,
  type AncResult,
  type DcfResult,
  type DdmResult
} from './methods';
import { project, type ProjectedYear, type ScenarioDrivers } from './projection';
import type { SectorBetaSheet, ValuationWarning } from './types';

export type AutoProfile = 'CORPORATE' | 'LIGHT' | 'FINANCIAL';

export const AUTO_PROFILE_LABELS: Record<AutoProfile, string> = {
  CORPORATE: 'Société — DCF + DDM',
  LIGHT: 'Société — DDM seul (états détaillés absents)',
  FINANCIAL: 'Banque — PER, PBR et DDM'
};

/** Une ligne de la table annuelle simplifiée (montants en millions, par action en FCFA). */
export type AnnualRow = {
  year: number;
  /** Chiffre d'affaires, ou produit net bancaire pour une banque. */
  revenue: number | null;
  netIncome: number | null;
  equity: number | null;
  eps: number | null;
  dividendPerShare: number | null;
};

export type PeerMultiples = { symbol: string; pe: number | null; pb: number | null; roe: number | null };

export type AutoParams = {
  riskFreeRate: number;
  erp: number;
  crp: number;
  /** Coût de la dette avant impôt de repli, quand la couverture des intérêts manque. */
  costOfDebt: number;
  taxRate: number;
  gTerminal: number;
  gearingTarget: number;
  gearingMaxPlausible: number;
  /** Nombre d'exercices des médianes de ratios. */
  lookback: number;
  /** Fenêtre du taux de croissance annuel moyen. */
  cagrWindow: number;
  horizon: number;
  /** Bornes de la croissance de régime du chiffre d'affaires. */
  growthFloor: number;
  growthCap: number;
  /** Bornes des PER de pairs retenus dans la moyenne. */
  peerPeMin: number;
  peerPeMax: number;

  // --- Règles de fiabilité. Chacune peut être coupée pour mesurer son effet (backtest).
  /** Endettement mesuré sur la capitalisation boursière, pas sur les capitaux propres comptables. */
  gearingOnMarketValue: boolean;
  /** Part du bêta ramenée vers 1 (ajustement de Blume : 1/3). 0 = bêta sectoriel brut. */
  betaShrink: number;
  /** Les investissements rejoignent les amortissements au dernier exercice projeté. */
  capexConverges: boolean;
  /** Minoritaires déduits en quote-part de la valeur, pas à leur valeur comptable. */
  minorityByShare: boolean;
  /** Médiane trop éloignée du dernier exercice : moyenne des deux. */
  medianGuard: boolean;
  /** Ignore les exercices antérieurs à une rupture du chiffre d'affaires (± 40 % en un an). */
  growthBreakDetection: boolean;
  /** Banques : régression PBR–ROE sans valeurs aberrantes, PER écarté si le bénéfice n'est pas représentatif. */
  robustMultiples: boolean;
  /** Décote de holding appliquée aux multiples des pairs (0 = aucune). */
  holdingDiscount: number;
};

export const DEFAULT_AUTO_PARAMS: AutoParams = {
  // Repli Côte d'Ivoire ; le serveur passe la prime du pays du titre (backend/src/config/countryRisk.ts).
  // Taux sans risque FCFA = TPCI 10 ans 5,8 % − écart de défaut ivoirien 2,40 % ; prime mature 4,20 %.
  riskFreeRate: 0.034,
  erp: 0.042,
  crp: 0.0372,
  costOfDebt: 0.075,
  taxRate: 0.25,
  gTerminal: 0.025,
  gearingTarget: 0.3,
  gearingMaxPlausible: 0.6,
  lookback: 5,
  cagrWindow: 5,
  horizon: 6,
  growthFloor: -0.05,
  growthCap: 0.15,
  peerPeMin: 5,
  peerPeMax: 30,
  gearingOnMarketValue: true,
  betaShrink: 1 / 3,
  capexConverges: true,
  minorityByShare: true,
  medianGuard: true,
  growthBreakDetection: true,
  robustMultiples: true,
  holdingDiscount: 0
};

/** Le moteur tel qu'il était avant les règles de fiabilité — sert de témoin au backtest. */
export const LEGACY_AUTO_RULES: Partial<AutoParams> = {
  gearingOnMarketValue: false,
  betaShrink: 0,
  capexConverges: false,
  minorityByShare: false,
  medianGuard: false,
  growthBreakDetection: false,
  robustMultiples: false
};

/** Pondérations de la synthèse, par profil. Une méthode inexploitable cède son poids aux autres. */
export const AUTO_WEIGHTS: Record<AutoProfile, Partial<Record<AutoMethod, number>>> = {
  CORPORATE: { DCF: 0.4, DDM_GORDON: 0.3, DDM_TWO_STAGE: 0.3 },
  LIGHT: { DDM_GORDON: 0.5, DDM_TWO_STAGE: 0.5 },
  FINANCIAL: { PER: 0.4, PBR: 0.4, DDM_GORDON: 0.1, DDM_TWO_STAGE: 0.1 }
};

export type AutoMethod = 'DCF' | 'DDM_GORDON' | 'DDM_TWO_STAGE' | 'PER' | 'PBR';

export const AUTO_METHOD_LABELS: Record<AutoMethod, string> = {
  DCF: 'DCF',
  DDM_GORDON: 'DDM Gordon-Shapiro',
  DDM_TWO_STAGE: 'DDM deux phases',
  PER: 'Multiple PER',
  PBR: 'Multiple PBR'
};

export type AutoValuationInput = {
  symbol: string;
  /** Banque, assurance, établissement financier : pas de DCF. */
  isFinancial: boolean;
  /** États financiers détaillés (annuels et intermédiaires), en millions de FCFA. */
  statements: Statement[];
  /** Table annuelle simplifiée — seule source des banques, complément des autres. */
  annual: AnnualRow[];
  /** Nombre réel de titres. */
  sharesOutstanding: number;
  price: number | null;
  /** Fiches Damodaran du secteur (bêta désendetté). */
  sectorSheets: SectorBetaSheet[];
  /** Bêta sectoriel réendetté moyen — utilisé tel quel pour une banque. */
  sectorLeveredBeta: number | null;
  /** Multiples de marché des autres établissements financiers cotés. */
  peers: PeerMultiples[];
  params?: Partial<AutoParams>;
  /** Réglages d'un scénario ou d'un abonné, appliqués après le calcul des hypothèses de base. */
  adjust?: { drivers?: Partial<ScenarioDrivers>; multipleFactor?: number };
  /** Année civile du calcul, pour signaler un dernier exercice trop ancien. */
  asOfYear: number;
};

export type TraceLine = {
  key: string;
  label: string;
  value: number | null;
  unit: 'pct' | 'amount' | 'ratio' | 'fcfa';
  /** D'où vient la valeur : la règle et l'échantillon. */
  basis: string;
};

export type AutoEstimate = CurrentYearEstimate & {
  /** Valeur retenue pour l'exercice en cours (publication intermédiaire ou repli). */
  retained: number | null;
  source: 'INTERIM' | 'FALLBACK';
  fallbackBasis: string | null;
};

export type AutoHistoryRow = {
  year: number;
  estimated: boolean;
  revenue: number | null;
  revenueGrowth: number | null;
  operatingIncome: number | null;
  operatingMargin: number | null;
  netIncome: number | null;
  netMargin: number | null;
  eps: number | null;
  dividendPerShare: number | null;
  payoutRatio: number | null;
};

export type AutoMultiples = {
  peerPeMean: number | null;
  peersUsedForPe: string[];
  eps: number | null;
  perValuePerShare: number | null;
  /** Pourquoi le PER n'est pas retenu, le cas échéant. */
  perReason: string | null;
  /** PBR justifié = constante + pente × ROE (%), régression sur les pairs. */
  regression: { intercept: number; slope: number; points: number; r2: number } | null;
  /** Décote de holding appliquée aux multiples des pairs. */
  holdingDiscount: number;
  peerPbMean: number | null;
  roe: number | null;
  justifiedPb: number | null;
  pbBasis: string;
  bookValuePerShare: number | null;
  pbrValuePerShare: number | null;
};

export type AutoSynthesisComponent = {
  method: AutoMethod;
  label: string;
  valuePerShare: number | null;
  baseWeight: number;
  /** Poids effectif après retrait des méthodes inexploitables. */
  weight: number;
  used: boolean;
  reason: string | null;
};

export type AutoValues = {
  dcf: number | null;
  ddmGordon: number | null;
  ddmTwoStage: number | null;
  /** Moyenne des deux DDM — la valeur notée dans le score. */
  ddm: number | null;
  per: number | null;
  pbr: number | null;
  /** Moyenne PER / PBR — la valeur notée dans le score des banques. */
  multiples: number | null;
  anc: number | null;
  weighted: number | null;
};

export type AutoValuation = {
  symbol: string;
  profile: AutoProfile;
  lastFiscalYear: number;
  currentYear: number;
  sharesOutstanding: number;
  params: AutoParams;
  estimates: { revenue: AutoEstimate; operatingIncome: AutoEstimate | null; netIncome: AutoEstimate };
  /** Publication intermédiaire ayant ancré le chiffre d'affaires, ou « tendance ». */
  basisLabel: string;
  trace: TraceLine[];
  capital: {
    riskFreeRate: number;
    erp: number;
    crp: number;
    betaUnlevered: number | null;
    betaLevered: number;
    betaBasis: string;
    gearing: number | null;
    gearingBasis: string;
    costOfDebtPreTax: number | null;
    costOfDebtBasis: string;
    taxRate: number;
    costOfEquity: number;
    wacc: number | null;
  };
  history: AutoHistoryRow[];
  drivers: ScenarioDrivers;
  projection: ProjectedYear[];
  netDebt: number | null;
  minorityInterests: number;
  minorityBasis: string;
  dcf: DcfResult | null;
  ddm: DdmResult | null;
  anc: AncResult | null;
  multiples: AutoMultiples | null;
  synthesis: AutoSynthesisComponent[];
  values: AutoValues;
  price: number | null;
  upside: number | null;
  warnings: ValuationWarning[];
  reliability: { level: 'HAUTE' | 'MOYENNE' | 'FAIBLE'; reasons: string[] };
};

const num = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

const pct = (x: number) => `${(x * 100).toFixed(1)} %`;

function mean(xs: number[]): number | null {
  return xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Les états détaillés suffisent-ils à un DCF ? Trois exercices avec exploitation et bilan. */
function hasDetailedStatements(statements: Statement[]): boolean {
  const usable = statements.filter(
    (s) =>
      s.period === 'FY' &&
      num(s.revenue) !== null &&
      num(s.operatingIncome) !== null &&
      num(s.equity) !== null &&
      num(s.receivables) !== null
  );
  return usable.length >= 3;
}

/** Table annuelle simplifiée -> états du moteur (exercices complets seulement). */
function annualToStatements(annual: AnnualRow[]): Statement[] {
  return annual.map((a) => ({
    year: a.year,
    period: 'FY' as const,
    revenue: a.revenue,
    netIncome: a.netIncome,
    equity: a.equity,
    dividendPerShare: a.dividendPerShare
  }));
}

/** Régression linéaire simple y = a + b x. */
function linearRegression(points: { x: number; y: number }[]): { intercept: number; slope: number } | null {
  const count = points.length;
  if (count < 2) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / count;
  const my = points.reduce((a, p) => a + p.y, 0) / count;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) * (p.x - mx);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { intercept: my - slope * mx, slope };
}

function rSquared(points: { x: number; y: number }[], fit: { intercept: number; slope: number }): number {
  const my = points.reduce((a, p) => a + p.y, 0) / points.length;
  let res = 0;
  let tot = 0;
  for (const p of points) {
    res += Math.pow(p.y - (fit.intercept + fit.slope * p.x), 2);
    tot += Math.pow(p.y - my, 2);
  }
  return tot === 0 ? 0 : 1 - res / tot;
}

/**
 * Régression PBR–ROE robuste : on retire une fois les points dont l'écart à la
 * droite dépasse 1,5 écart-type (un établissement décoté pour une raison propre
 * ne doit pas faire pivoter la droite de tout le secteur), puis on réajuste.
 */
function robustRegression(points: { x: number; y: number }[]) {
  const first = linearRegression(points);
  if (!first) return null;
  const residuals = points.map((p) => p.y - (first.intercept + first.slope * p.x));
  const sd = Math.sqrt(residuals.reduce((a, r) => a + r * r, 0) / points.length);
  const kept = sd > 0 ? points.filter((_, i) => Math.abs(residuals[i]) <= 1.5 * sd) : points;
  const fit = kept.length >= 5 ? linearRegression(kept) : first;
  if (!fit) return null;
  const used = kept.length >= 5 ? kept : points;
  return { ...fit, points: used.length, r2: rSquared(used, fit) };
}

export function buildAutoValuation(input: AutoValuationInput): AutoValuation {
  const params: AutoParams = { ...DEFAULT_AUTO_PARAMS, ...(input.params ?? {}) };
  const warnings: ValuationWarning[] = [];
  const trace: TraceLine[] = [];
  const reasons: string[] = [];

  if (!(input.sharesOutstanding > 0)) throw new Error('Nombre de titres inconnu');
  const sharesM = input.sharesOutstanding / 1_000_000;

  const profile: AutoProfile = input.isFinancial
    ? 'FINANCIAL'
    : hasDetailedStatements(input.statements)
      ? 'CORPORATE'
      : 'LIGHT';

  const annualByYear = new Map(input.annual.map((a) => [a.year, a]));

  // --- Jeu d'états de travail --------------------------------------------------
  // Société détaillée : ses états. Sinon : la table annuelle, complétée des
  // publications intermédiaires (chiffre d'affaires / PNB et résultat net).
  let statements: Statement[];
  if (profile === 'CORPORATE') {
    statements = input.statements;
  } else {
    const interim = input.statements.filter((s) => s.period !== 'FY');
    const annualYears = new Set(input.annual.map((a) => a.year));
    // Un exercice présent seulement dans les états détaillés reste utilisable.
    const extraFy = input.statements.filter((s) => s.period === 'FY' && !annualYears.has(s.year));
    statements = [...annualToStatements(input.annual), ...extraFy, ...interim];
  }

  const fy = statements
    .filter((s) => s.period === 'FY' && num(s.revenue) !== null)
    .sort((a, b) => a.year - b.year);
  if (fy.length === 0) throw new Error('Aucun exercice annuel exploitable');

  const last = fy[fy.length - 1];
  const lastFiscalYear = last.year;
  const currentYear = lastFiscalYear + 1;
  const lastRevenue = num(last.revenue)!;

  if (lastFiscalYear < input.asOfYear - 1) {
    reasons.push(`dernier exercice publié : ${lastFiscalYear}`);
    warnings.push({
      code: 'STALE_FISCAL_YEAR',
      severity: 'warning',
      message: `Le dernier exercice en base est ${lastFiscalYear} : la valorisation repose sur des comptes anciens.`
    });
  }
  if (fy.length < 4) reasons.push(`${fy.length} exercice(s) seulement`);

  // --- Historique des ratios ---------------------------------------------------
  const detailed = profile === 'CORPORATE' ? buildHistoricalSeries(statements, params.taxRate) : [];
  const detailedByYear = new Map(detailed.map((h) => [h.year, h]));

  // Part du groupe : les états détaillés portent le résultat consolidé, la table
  // annuelle celui qui revient à l'actionnaire (base du BNPA publié).
  let groupShare = 1;
  if (profile === 'CORPORATE') {
    const annualNi = num(annualByYear.get(lastFiscalYear)?.netIncome);
    const statementNi = num(last.netIncome);
    if (annualNi !== null && statementNi !== null && statementNi > 0 && annualNi > 0) {
      const ratio = annualNi / statementNi;
      if (ratio >= 0.5 && ratio < 0.995) groupShare = ratio;
    }
  }

  const epsOf = (year: number, netIncome: number | null): number | null => {
    const published = num(annualByYear.get(year)?.eps);
    if (published !== null) return published;
    return netIncome !== null ? (netIncome * groupShare) / sharesM : null;
  };

  const history: AutoHistoryRow[] = fy.map((s, i) => {
    const revenue = num(s.revenue);
    const prevRevenue = i > 0 ? num(fy[i - 1].revenue) : null;
    const operatingIncome = num(s.operatingIncome);
    const netIncome = num(s.netIncome);
    const eps = epsOf(s.year, netIncome);
    // Dividende et BNPA de la table annuelle d'abord : ils sont publiés sur la même
    // base de titres. Le dividende des états détaillés peut dater d'avant un
    // fractionnement (SONATEL) et donnerait un taux de distribution absurde.
    const annualRow = annualByYear.get(s.year);
    const annualDps = num(annualRow?.dividendPerShare);
    const dividendPerShare = annualDps ?? num(s.dividendPerShare);
    let payoutRatio =
      dividendPerShare !== null && eps !== null && eps > 0 ? dividendPerShare / eps : num(s.payoutRatio);
    // Au-delà de trois fois le résultat, c'est une incohérence de base, pas une politique.
    if (payoutRatio !== null && payoutRatio > 3) payoutRatio = num(s.payoutRatio);
    return {
      year: s.year,
      estimated: false,
      revenue,
      revenueGrowth: revenue !== null && prevRevenue ? revenue / prevRevenue - 1 : null,
      operatingIncome,
      operatingMargin: operatingIncome !== null && revenue ? operatingIncome / revenue : null,
      netIncome,
      netMargin: netIncome !== null && revenue ? netIncome / revenue : null,
      eps,
      dividendPerShare,
      payoutRatio
    };
  });

  const recent = history.slice(-params.lookback);
  const medianOf = (rows: AutoHistoryRow[], pick: (r: AutoHistoryRow) => number | null) =>
    median(rows.map(pick).filter((x): x is number => x !== null));
  const spanOf = (rows: AutoHistoryRow[]) =>
    rows.length === 0 ? '' : rows.length === 1 ? `${rows[0].year}` : `${rows[0].year}-${rows[rows.length - 1].year}`;

  // --- Exercice en cours -------------------------------------------------------
  // Une variation de plus de 40 % du chiffre d'affaires en un an signale un changement
  // de périmètre ou de présentation comptable (CIE après la fin de sa concession) :
  // la tendance ne se mesure qu'à partir de la rupture.
  const afterBreak = (rows: AutoHistoryRow[]): AutoHistoryRow[] => {
    const xs = rows.filter((r) => r.revenue !== null && r.revenue > 0);
    if (!params.growthBreakDetection) return xs;
    let start = 0;
    for (let i = 1; i < xs.length; i += 1) {
      if (Math.abs(xs[i].revenue! / xs[i - 1].revenue! - 1) > 0.4) start = i;
    }
    return xs.slice(start);
  };
  const breakNote = (rows: AutoHistoryRow[], all: AutoHistoryRow[]) =>
    rows.length < all.filter((r) => r.revenue !== null && r.revenue > 0).length ? ', exercices antérieurs à la rupture du chiffre d\'affaires écartés' : '';

  const histGrowthAll = history.slice(-(params.cagrWindow + 1));
  const histGrowthRows = afterBreak(histGrowthAll);
  const trendGrowthRaw = cagr(histGrowthRows.map((r) => r.revenue!));
  const trendGrowth = clamp(trendGrowthRaw ?? params.gTerminal, params.growthFloor, params.growthCap);

  const revenueEst = estimateCurrentYear(statements, 'revenue', currentYear);
  const revenueRetained = revenueEst.value ?? lastRevenue * (1 + trendGrowth);
  const revenueEstimate: AutoEstimate = {
    ...revenueEst,
    retained: revenueRetained,
    source: revenueEst.value !== null ? 'INTERIM' : 'FALLBACK',
    fallbackBasis:
      revenueEst.value !== null
        ? null
        : `${lastFiscalYear} × (1 + ${pct(trendGrowth)}) — taux de croissance annuel moyen ${spanOf(histGrowthRows)}${breakNote(histGrowthRows, histGrowthAll)}` +
          (trendGrowthRaw !== null && trendGrowthRaw !== trendGrowth ? `, borné (brut ${pct(trendGrowthRaw)})` : '')
  };

  // Garde-fou : une médiane sur cinq ans ignore une rupture récente (banque dont le
  // résultat s'effondre, société qui se redresse). Quand le dernier exercice s'en
  // écarte trop, on retient la moyenne des deux et on le dit.
  const guarded = (
    rows: AutoHistoryRow[],
    pick: (r: AutoHistoryRow) => number | null,
    absTolerance: number,
    cap?: number
  ): { value: number | null; note: string } => {
    const med = medianOf(rows, pick);
    const lastRow = [...rows].reverse().find((r) => pick(r) !== null);
    let lastValue = lastRow ? pick(lastRow) : null;
    if (lastValue !== null && cap !== undefined) lastValue = Math.min(cap, lastValue);
    if (!params.medianGuard || med === null || lastValue === null || lastRow === undefined) return { value: med, note: '' };
    if (Math.abs(lastValue - med) <= Math.max(absTolerance, Math.abs(med) * 0.35)) return { value: med, note: '' };
    return {
      value: (med + lastValue) / 2,
      note: ` — moyenne de la médiane (${pct(med)}) et de ${lastRow.year}${lastRow.estimated ? ' estimé' : ''} (${pct(lastValue)}), trop éloignés`
    };
  };

  const netMarginHist = guarded(recent, (r) => r.netMargin, 0.03);
  const opMarginHist = guarded(recent, (r) => r.operatingMargin, 0.03);
  const medianNetMarginHist = netMarginHist.value;
  const medianOpMarginHist = opMarginHist.value;

  const estimateWithMargin = (
    aggregate: 'operatingIncome' | 'netIncome',
    margin: number | null,
    marginLabel: string
  ): AutoEstimate => {
    const est = estimateCurrentYear(statements, aggregate, currentYear);
    if (est.value !== null) return { ...est, retained: est.value, source: 'INTERIM', fallbackBasis: null };
    return {
      ...est,
      retained: margin !== null ? revenueRetained * margin : null,
      source: 'FALLBACK',
      fallbackBasis:
        margin !== null
          ? `chiffre d'affaires ${currentYear} estimé × ${marginLabel} de régime (${pct(margin)})`
          : 'aucune marge historique'
    };
  };

  const operatingEstimate =
    profile === 'CORPORATE' ? estimateWithMargin('operatingIncome', medianOpMarginHist, "marge d'exploitation") : null;
  const netEstimate = estimateWithMargin('netIncome', medianNetMarginHist, 'marge nette');

  // L'exercice estimé entre dans l'historique : il pèse dans les moyennes de régime
  // quand il vient d'une publication, c'est tout l'intérêt des données intermédiaires.
  const estimatedRow: AutoHistoryRow = {
    year: currentYear,
    estimated: true,
    revenue: revenueRetained,
    revenueGrowth: lastRevenue ? revenueRetained / lastRevenue - 1 : null,
    operatingIncome: operatingEstimate?.retained ?? null,
    operatingMargin:
      operatingEstimate?.retained != null && revenueRetained ? operatingEstimate.retained / revenueRetained : null,
    netIncome: netEstimate.retained,
    netMargin: netEstimate.retained !== null && revenueRetained ? netEstimate.retained / revenueRetained : null,
    eps: netEstimate.retained !== null ? (netEstimate.retained * groupShare) / sharesM : null,
    dividendPerShare: null,
    payoutRatio: null
  };

  const interimDriven = revenueEstimate.source === 'INTERIM';
  // Fenêtre de régime : les derniers exercices, exercice en cours compris s'il est
  // ancré sur une publication.
  const regimeRows = interimDriven ? [...history, estimatedRow].slice(-params.lookback) : recent;
  const regimeGrowthAll = interimDriven
    ? [...history, estimatedRow].slice(-(params.cagrWindow + 1))
    : history.slice(-(params.cagrWindow + 1));
  const regimeGrowthRows = afterBreak(regimeGrowthAll);
  const regimeGrowthRaw = cagr(regimeGrowthRows.map((r) => r.revenue!));
  const regimeGrowth = clamp(regimeGrowthRaw ?? params.gTerminal, params.growthFloor, params.growthCap);

  const opMarginRegime =
    interimDriven && operatingEstimate?.source === 'INTERIM' ? guarded(regimeRows, (r) => r.operatingMargin, 0.03) : opMarginHist;
  const netMarginRegime =
    interimDriven && netEstimate.source === 'INTERIM' ? guarded(regimeRows, (r) => r.netMargin, 0.03) : netMarginHist;
  const opMarginRest = opMarginRegime.value ?? 0;
  let netMarginRest = netMarginRegime.value ?? 0;
  let netMarginNote = netMarginRegime.note;

  // Une marge nette durablement supérieure à la marge d'exploitation ne vient que
  // d'éléments exceptionnels (plus-values de cession) : on ne la perpétue pas.
  if (params.medianGuard && profile === 'CORPORATE' && netMarginRest > Math.max(0, opMarginRest)) {
    netMarginNote += ` — plafonnée à la marge d'exploitation (historique ${pct(netMarginRest)}, porté par des éléments exceptionnels)`;
    netMarginRest = Math.max(0, opMarginRest);
  }

  const payoutRows = recent.filter((r) => r.eps !== null && r.eps > 0);
  const payoutGuarded = guarded(payoutRows, (r) => r.payoutRatio, 0.15, 1);
  const payoutRaw = payoutGuarded.value;
  const payout = clamp(payoutRaw ?? 0, 0, 1);
  if (payoutRaw !== null && payoutRaw > 1) {
    warnings.push({
      code: 'PAYOUT_CAPPED',
      severity: 'info',
      message: `Taux de distribution médian de ${pct(payoutRaw)} ramené à 100 % : un dividende supérieur au résultat ne se perpétue pas.`
    });
  }

  const medRatio = (pick: (h: (typeof detailed)[number]) => number | null) =>
    median(detailed.slice(-params.lookback).map(pick).filter((x): x is number => x !== null));
  const depreciationRatio = profile === 'CORPORATE' ? Math.max(0, medRatio((h) => h.depreciationRatio) ?? 0) : 0;
  const capexRatioRaw = profile === 'CORPORATE' ? medRatio((h) => h.capexRatio) : null;
  const capexRatio = Math.max(0, capexRatioRaw ?? depreciationRatio);
  const wcRatioTarget = profile === 'CORPORATE' ? (medRatio((h) => h.workingCapitalRatio) ?? 0) : 0;
  const lastDetailed = detailedByYear.get(lastFiscalYear);
  // En régime de croisière on investit ce qu'on amortit. Prolonger à l'infini un
  // cycle d'investissement (ou de sous-investissement) fausse la valeur terminale.
  const capexConverging =
    params.capexConverges && profile === 'CORPORATE' && capexRatioRaw !== null && depreciationRatio > 0 &&
    Math.abs(capexRatio - depreciationRatio) > 0.002;

  if (profile === 'CORPORATE' && capexRatioRaw === null) {
    reasons.push('investissements non reconstituables');
    warnings.push({
      code: 'CAPEX_ASSUMED_EQUAL_DEPRECIATION',
      severity: 'warning',
      message:
        "Amortissements ou immobilisations non renseignés : les investissements sont supposés égaux aux amortissements."
    });
  }

  const drivers: ScenarioDrivers = {
    revenueGrowthFirst: lastRevenue ? revenueRetained / lastRevenue - 1 : 0,
    revenueGrowthRest: regimeGrowth,
    revenueGrowthTerminal: params.gTerminal,
    operatingMarginFirst: estimatedRow.operatingMargin ?? opMarginRest,
    operatingMarginRest: opMarginRest,
    depreciationRatio,
    capexRatio,
    workingCapitalRatioTarget: wcRatioTarget,
    workingCapitalConvergenceYears: 4,
    // Le résultat projeté est celui qui revient à l'actionnaire (part du groupe).
    netMarginFirst: (netEstimate.source === 'INTERIM' ? (estimatedRow.netMargin ?? netMarginRest) : netMarginRest) * groupShare,
    netMarginRest: netMarginRest * groupShare,
    payoutRatio: payout,
    gTerminal: params.gTerminal,
    ...(input.adjust?.drivers ?? {})
  };
  const multipleFactor = input.adjust?.multipleFactor ?? 1;

  const regimeSpan = spanOf(regimeRows);
  trace.push(
    {
      key: 'revenueCurrent',
      label: `Chiffre d'affaires ${currentYear} estimé`,
      value: revenueRetained,
      unit: 'amount',
      basis: revenueEstimate.source === 'INTERIM' ? revenueEstimate.explanation : revenueEstimate.fallbackBasis!
    },
    {
      key: 'revenueGrowthRest',
      label: `Croissance ${currentYear + 1}, puis convergence vers ${pct(params.gTerminal)}`,
      value: regimeGrowth,
      unit: 'pct',
      basis:
        `taux de croissance annuel moyen ${spanOf(regimeGrowthRows)}` +
        (interimDriven ? `, ${currentYear} estimé compris` : '') +
        breakNote(regimeGrowthRows, regimeGrowthAll) +
        (regimeGrowthRaw !== null && regimeGrowthRaw !== regimeGrowth
          ? ` — borné entre ${pct(params.growthFloor)} et ${pct(params.growthCap)} (brut ${pct(regimeGrowthRaw)})`
          : '')
    }
  );
  if (profile === 'CORPORATE') {
    trace.push(
      {
        key: 'operatingCurrent',
        label: `Résultat d'exploitation ${currentYear} estimé`,
        value: operatingEstimate!.retained,
        unit: 'amount',
        basis: operatingEstimate!.source === 'INTERIM' ? operatingEstimate!.explanation : operatingEstimate!.fallbackBasis!
      },
      {
        key: 'operatingMarginRest',
        label: "Marge d'exploitation de régime",
        value: opMarginRest,
        unit: 'pct',
        basis: `médiane ${operatingEstimate!.source === 'INTERIM' ? regimeSpan : spanOf(recent)}${opMarginRegime.note}`
      },
      {
        key: 'depreciationRatio',
        label: 'Amortissements / chiffre d\'affaires',
        value: depreciationRatio,
        unit: 'pct',
        basis: `médiane ${spanOf(recent)}`
      },
      {
        key: 'capexRatio',
        label: 'Investissements / chiffre d\'affaires',
        value: capexRatio,
        unit: 'pct',
        basis:
          capexRatioRaw === null
            ? 'égal aux amortissements, faute de données'
            : `médiane ${spanOf(recent)}` +
              (capexConverging ? `, puis convergence vers les amortissements (${pct(depreciationRatio)}) au dernier exercice` : '')
      },
      {
        key: 'wcRatio',
        label: 'BFR / chiffre d\'affaires cible',
        value: wcRatioTarget,
        unit: 'pct',
        basis: `médiane ${spanOf(recent)}, atteinte en 4 exercices`
      }
    );
  }
  trace.push(
    {
      key: 'netCurrent',
      label: `Résultat net ${currentYear} estimé`,
      value: netEstimate.retained,
      unit: 'amount',
      basis: netEstimate.source === 'INTERIM' ? netEstimate.explanation : netEstimate.fallbackBasis!
    },
    {
      key: 'netMarginRest',
      label: 'Marge nette de régime',
      value: netMarginRest,
      unit: 'pct',
      basis: `médiane ${netEstimate.source === 'INTERIM' ? regimeSpan : spanOf(recent)}${netMarginNote}`
    }
  );
  if (groupShare !== 1) {
    trace.push({
      key: 'groupShare',
      label: 'Part du groupe dans le résultat net',
      value: groupShare,
      unit: 'pct',
      basis: `résultat part du groupe ÷ résultat consolidé ${lastFiscalYear}`
    });
  }
  trace.push({
    key: 'payout',
    label: 'Taux de distribution',
    value: payout,
    unit: 'pct',
    basis:
      payoutRaw === null
        ? 'aucun dividende exploitable sur la période'
        : `médiane ${spanOf(recent)}${payoutGuarded.note}${payoutRaw > 1 ? ` (${pct(payoutRaw)} ramené à 100 %)` : ''}`
  });

  // --- Coût du capital ---------------------------------------------------------
  const netDebt = profile === 'CORPORATE' ? (lastDetailed?.netDebt ?? null) : null;
  const lastEquity = num(last.equity) ?? num(annualByYear.get(lastFiscalYear)?.equity);
  const sheetsBeta = mean(input.sectorSheets.map((s) => s.betaUnlevered));
  const sheetNames = input.sectorSheets.length
    ? `${input.sectorSheets[0].sector} (${input.sectorSheets.map((s) => s.dataset).join(' + ')})`
    : null;

  let capital: AutoValuation['capital'];
  const totalPremium = params.erp + params.crp;
  const shrinkNote =
    params.betaShrink > 0 ? `, ramené pour ${pct(params.betaShrink)} vers 1 (un bêta sectoriel mondial s'applique mal tel quel à une société locale)` : '';
  // Structure financière en valeur de marché : c'est le poids réel de la dette dans
  // le financement. Les capitaux propres comptables d'un titre qui cote plusieurs
  // fois son actif net exagèrent l'endettement, donc le bêta et le coût du capital.
  const marketCap = input.price && input.price > 0 ? input.price * sharesM : null;
  const gearingEquity = params.gearingOnMarketValue && marketCap !== null ? marketCap : lastEquity;

  if (profile !== 'CORPORATE') {
    // Banque : la dette est une matière première, on ne réendette pas. Société sans
    // bilan détaillé : l'endettement est inconnu, on prend le bêta moyen du secteur
    // plutôt que de supposer une structure financière.
    const sectorBeta = input.sectorLeveredBeta ?? sheetsBeta ?? 1;
    const beta = sectorBeta * (1 - params.betaShrink) + params.betaShrink;
    if (input.sectorLeveredBeta === null) reasons.push('bêta sectoriel absent');
    const why = profile === 'FINANCIAL' ? 'pas de réendettement pour une banque' : 'endettement du titre inconnu';
    const na = profile === 'FINANCIAL' ? 'sans objet pour une banque' : 'bilan détaillé absent';
    capital = {
      riskFreeRate: params.riskFreeRate,
      erp: params.erp,
      crp: params.crp,
      betaUnlevered: null,
      betaLevered: beta,
      betaBasis: sheetNames
        ? `bêta sectoriel ${sheetNames} de ${sectorBeta.toFixed(2)}, sans réendettement (${why})${shrinkNote}`
        : 'aucune fiche sectorielle : bêta de 1',
      gearing: null,
      gearingBasis: na,
      costOfDebtPreTax: null,
      costOfDebtBasis: na,
      taxRate: params.taxRate,
      costOfEquity: params.riskFreeRate + beta * totalPremium,
      wacc: null
    };
  } else {
    const lastStatement = last;
    const debt = analyzeCostOfDebt({
      riskFreeRate: params.riskFreeRate,
      taxRate: params.taxRate,
      ebit: num(lastStatement.operatingIncome),
      interestExpense: num(lastStatement.interestExpense),
      grossDebt: num(lastStatement.financialDebtTotal),
      fallbackPreTax: params.costOfDebt
    });
    if (input.sectorSheets.length === 0) reasons.push('bêta sectoriel absent');
    const cc = computeCostOfCapital({
      riskFreeRate: params.riskFreeRate,
      erp: params.erp,
      crp: params.crp,
      costOfDebt: debt.retainedPreTax,
      taxRate: params.taxRate,
      betaSource: 'BOTTOM_UP',
      sectorSheets: input.sectorSheets,
      betaUnleveredOverride: input.sectorSheets.length === 0 ? 1 : undefined,
      netDebt: netDebt ?? undefined,
      equity: gearingEquity ?? undefined,
      gearingTarget: params.gearingTarget,
      gearingMaxPlausible: params.gearingMaxPlausible
    });
    const betaAdjusted = cc.betaLevered * (1 - params.betaShrink) + params.betaShrink;
    const costOfEquity = params.riskFreeRate + betaAdjusted * totalPremium;
    const wacc = costOfEquity * (1 - cc.gearing) + cc.costOfDebtAfterTax * cc.gearing;
    const equityLabel = gearingEquity === marketCap && marketCap !== null ? 'capitalisation boursière' : `capitaux propres ${lastFiscalYear}`;
    const gearingBasis: Record<typeof cc.gearingOrigin, string> = {
      OBSERVED: `dette nette ${lastFiscalYear} ÷ (dette nette + ${equityLabel})`,
      NET_CASH_ZERO: 'trésorerie nette positive : aucun endettement retenu',
      TARGET_FALLBACK_IMPLAUSIBLE: `endettement observé de ${cc.gearingObserved !== null ? pct(cc.gearingObserved) : '—'} hors plage : cible de ${pct(params.gearingTarget)}`,
      TARGET_FALLBACK_MISSING_DATA: `dette nette inconnue : cible de ${pct(params.gearingTarget)}`
    };
    capital = {
      riskFreeRate: params.riskFreeRate,
      erp: params.erp,
      crp: params.crp,
      betaUnlevered: cc.betaUnlevered,
      betaLevered: betaAdjusted,
      betaBasis: sheetNames
        ? `bêta désendetté ${sheetNames}, réendetté (Hamada) à ${cc.betaLevered.toFixed(2)}${shrinkNote}`
        : 'aucune fiche sectorielle : bêta de 1',
      gearing: cc.gearing,
      gearingBasis: gearingBasis[cc.gearingOrigin],
      costOfDebtPreTax: debt.retainedPreTax,
      costOfDebtBasis:
        debt.source === 'SYNTHETIC'
          ? `taux sans risque + écart de notation ${debt.rating} (couverture des intérêts ${debt.interestCoverage?.toFixed(1)}×)`
          : 'taux de repli, charges d\'intérêts non renseignées',
      taxRate: params.taxRate,
      costOfEquity,
      wacc
    };
  }

  // --- Projection --------------------------------------------------------------
  const projectionInput = {
    firstYear: currentYear,
    horizon: params.horizon,
    lastRevenue,
    lastWorkingCapital: lastDetailed?.workingCapital ?? 0,
    lastWorkingCapitalRatio: lastDetailed?.workingCapitalRatio ?? wcRatioTarget,
    taxRate: params.taxRate,
    sharesOutstanding: sharesM,
    drivers
  };
  let projection = project(projectionInput);
  if (capexConverging && params.horizon > 1) {
    const capex: Record<number, number> = {};
    for (const y of projection.years) {
      const ratio = drivers.capexRatio + ((depreciationRatio - drivers.capexRatio) * y.offset) / (params.horizon - 1);
      capex[y.year] = y.revenue.value * ratio;
    }
    projection = project({ ...projectionInput, overrides: { capex } });
  }
  if (profile === 'CORPORATE') warnings.push(...projection.warnings);

  // --- Méthodes ----------------------------------------------------------------
  let minorityInterests = profile === 'CORPORATE' ? (lastDetailed?.minorityInterests ?? 0) : 0;
  let minorityBasis = minorityInterests ? `valeur comptable ${lastFiscalYear}` : '';

  let dcf: DcfResult | null = null;
  if (profile === 'CORPORATE' && capital.wacc !== null && capital.wacc > params.gTerminal) {
    const dcfInput = {
      years: projection.years,
      valuationYear: currentYear,
      wacc: capital.wacc,
      gTerminal: params.gTerminal,
      netDebt: netDebt ?? 0,
      sharesOutstanding: sharesM,
      minorityInterests
    };
    dcf = discountedCashFlow(dcfInput);
    // Les minoritaires détiennent une part des flux, pas une somme figée au bilan :
    // on leur attribue la même part de la valeur que du résultat.
    if (params.minorityByShare && groupShare < 1) {
      const beforeMinorities = dcf.enterpriseValue - dcf.netDebt;
      if (beforeMinorities > 0) {
        minorityInterests = beforeMinorities * (1 - groupShare);
        minorityBasis = `${pct(1 - groupShare)} de la valeur des fonds propres (leur part du résultat ${lastFiscalYear})`;
        dcf = discountedCashFlow({ ...dcfInput, minorityInterests });
      }
    }
    warnings.push(...dcf.warnings);
    if (netDebt === null) reasons.push('dette nette inconnue');
  }

  let ddm: DdmResult | null = null;
  if (capital.costOfEquity > params.gTerminal) {
    ddm = dividendDiscountModel({
      years: projection.years,
      valuationYear: currentYear,
      costOfEquity: capital.costOfEquity,
      gTerminal: params.gTerminal
    });
  }
  const ddmUsable = ddm !== null && ddm.expectedDividend > 0;

  const ancEquity =
    (profile === 'CORPORATE' ? (lastDetailed?.equityGroupShare ?? null) : null) ?? lastEquity;
  const anc =
    ancEquity !== null
      ? netAssetValue({ equity: ancEquity, sharesOutstanding: sharesM, price: input.price })
      : null;

  let multiples: AutoMultiples | null = null;
  if (profile === 'FINANCIAL') {
    const peers = input.peers.filter((p) => p.symbol !== input.symbol);
    const keep = (1 - params.holdingDiscount) * multipleFactor;
    const pePeers = peers.filter(
      (p) => p.pe !== null && p.pe >= params.peerPeMin && p.pe <= params.peerPeMax
    );
    const rawPeMean = mean(pePeers.map((p) => p.pe!));
    const peerPeMean = rawPeMean !== null ? rawPeMean * keep : null;
    const lastNetIncome = num(last.netIncome);
    const eps = lastNetIncome !== null ? lastNetIncome / sharesM : null;
    // Un bénéfice effondré (ou une perte) n'est pas une base de multiple : le PER du
    // titre lui-même sort alors de la plage retenue pour ses pairs.
    const ownPe = eps !== null && eps > 0 && input.price ? input.price / eps : null;
    let perReason: string | null = null;
    if (eps === null || eps <= 0) perReason = 'résultat négatif ou absent';
    else if (peerPeMean === null) perReason = 'aucun pair exploitable';
    else if (params.robustMultiples && ownPe !== null && ownPe > params.peerPeMax)
      perReason = `bénéfice ${lastFiscalYear} non représentatif (le titre cote ${ownPe.toFixed(0)} fois ce bénéfice)`;
    const perValuePerShare = perReason === null ? peerPeMean! * eps! : null;

    const pbPeers = params.robustMultiples
      ? peers.filter((p) => p.pb !== null && p.roe !== null && p.pb >= 0.5 && p.pb <= 8 && p.roe >= 5 && p.roe <= 45)
      : peers.filter((p) => p.pb !== null && p.roe !== null && p.pb > 0 && p.pb < 15 && p.roe > 0 && p.roe < 60);
    const points = pbPeers.map((p) => ({ x: p.roe!, y: p.pb! }));
    const plain = pbPeers.length >= 5 ? linearRegression(points) : null;
    const reg = params.robustMultiples
      ? pbPeers.length >= 6
        ? robustRegression(points)
        : null
      : plain
        ? { ...plain, points: points.length, r2: rSquared(points, plain) }
        : null;
    const peerPbMean = params.robustMultiples ? median(pbPeers.map((p) => p.pb!)) : mean(pbPeers.map((p) => p.pb!));
    const roe = lastNetIncome !== null && lastEquity !== null && lastEquity > 0 ? (lastNetIncome / lastEquity) * 100 : null;
    const bookValuePerShare = lastEquity !== null && lastEquity > 0 ? lastEquity / sharesM : null;

    let justifiedPb: number | null = null;
    let pbBasis = 'pairs insuffisants';
    // La droite n'est retenue que si elle explique quelque chose : pente positive et,
    // en mode robuste, au moins 20 % de la dispersion des PBR.
    const regressionUsable = reg !== null && reg.slope > 0 && (!params.robustMultiples || reg.r2 >= 0.2);
    if (regressionUsable && roe !== null) {
      // Le ROE du titre est borné à la plage observée chez les pairs : on n'extrapole pas la droite.
      const xs = pbPeers.map((p) => p.roe!);
      const roeUsed = params.robustMultiples ? clamp(roe, Math.min(...xs), Math.max(...xs)) : roe;
      justifiedPb = Math.max(0.3, reg!.intercept + reg!.slope * roeUsed);
      pbBasis =
        `régression PBR–ROE sur ${reg!.points} établissements : ${reg!.intercept.toFixed(2)} + ${reg!.slope.toFixed(3)} × ROE` +
        ` (R² ${reg!.r2.toFixed(2)})` +
        (roeUsed !== roe ? `, ROE borné à ${roeUsed.toFixed(1)} %` : '');
    } else if (peerPbMean !== null) {
      justifiedPb = peerPbMean;
      pbBasis = `PBR ${params.robustMultiples ? 'médian' : 'moyen'} de ${pbPeers.length} établissements (la régression PBR–ROE n'explique pas les écarts)`;
    }
    if (justifiedPb !== null) justifiedPb *= keep;
    if (justifiedPb !== null && params.holdingDiscount > 0) {
      pbBasis += `, décote de holding de ${pct(params.holdingDiscount)}`;
    }

    multiples = {
      peerPeMean,
      peersUsedForPe: pePeers.map((p) => p.symbol),
      eps,
      perValuePerShare,
      perReason,
      regression: reg,
      holdingDiscount: params.holdingDiscount,
      peerPbMean,
      roe,
      justifiedPb,
      pbBasis,
      bookValuePerShare,
      pbrValuePerShare: justifiedPb !== null && bookValuePerShare !== null ? justifiedPb * bookValuePerShare : null
    };
  }

  // --- Synthèse ----------------------------------------------------------------
  const candidates: Record<AutoMethod, { value: number | null; reason: string | null }> = {
    DCF: {
      value: dcf ? dcf.valuePerShare : null,
      reason: !dcf ? 'non calculable' : dcf.valuePerShare <= 0 ? 'valeur négative : la dette nette dépasse la valeur des flux' : null
    },
    DDM_GORDON: {
      value: ddm ? ddm.gordonValuePerShare : null,
      reason: !ddm ? 'non calculable' : !ddmUsable ? 'aucun dividende projeté' : null
    },
    DDM_TWO_STAGE: {
      value: ddm ? ddm.twoStageValuePerShare : null,
      reason: !ddm ? 'non calculable' : !ddmUsable ? 'aucun dividende projeté' : null
    },
    PER: {
      value: multiples?.perValuePerShare ?? null,
      reason: multiples?.perValuePerShare == null ? (multiples?.perReason ?? 'non calculable') : null
    },
    PBR: {
      value: multiples?.pbrValuePerShare ?? null,
      reason: multiples?.pbrValuePerShare == null ? 'capitaux propres ou pairs absents' : null
    }
  };

  const baseWeights = AUTO_WEIGHTS[profile];
  const methods = Object.keys(baseWeights) as AutoMethod[];
  const usable = (m: AutoMethod) => candidates[m].reason === null && candidates[m].value !== null && candidates[m].value! > 0;
  const usedWeight = methods.filter(usable).reduce((a, m) => a + (baseWeights[m] ?? 0), 0);

  const synthesis: AutoSynthesisComponent[] = methods.map((m) => ({
    method: m,
    label: AUTO_METHOD_LABELS[m],
    valuePerShare: candidates[m].value,
    baseWeight: baseWeights[m] ?? 0,
    weight: usable(m) && usedWeight > 0 ? (baseWeights[m] ?? 0) / usedWeight : 0,
    used: usable(m),
    reason: candidates[m].reason
  }));
  const weighted =
    usedWeight > 0 ? synthesis.reduce((a, c) => a + (c.used ? c.valuePerShare! * c.weight : 0), 0) : null;

  const positive = (v: number | null | undefined) => (typeof v === 'number' && v > 0 ? v : null);
  const avg = (a: number | null, b: number | null) => (a !== null && b !== null ? (a + b) / 2 : (a ?? b));

  const values: AutoValues = {
    dcf: dcf ? dcf.valuePerShare : null,
    ddmGordon: ddmUsable ? ddm!.gordonValuePerShare : null,
    ddmTwoStage: ddmUsable ? ddm!.twoStageValuePerShare : null,
    ddm: ddmUsable ? (ddm!.gordonValuePerShare + ddm!.twoStageValuePerShare) / 2 : null,
    per: positive(multiples?.perValuePerShare),
    pbr: positive(multiples?.pbrValuePerShare),
    multiples: avg(positive(multiples?.perValuePerShare), positive(multiples?.pbrValuePerShare)),
    anc: anc ? anc.valuePerShare : null,
    weighted
  };

  if (synthesis.some((c) => !c.used)) {
    const dropped = synthesis.filter((c) => !c.used).map((c) => `${c.label} (${c.reason})`);
    warnings.push({
      code: 'METHOD_EXCLUDED',
      severity: 'warning',
      message: `Méthode(s) écartée(s) de la synthèse : ${dropped.join(' ; ')}. Leur poids est réparti sur les autres.`
    });
  }

  // --- Fiabilité ---------------------------------------------------------------
  if (profile === 'LIGHT') reasons.push('états financiers détaillés absents : DDM seul');
  if (!interimDriven) reasons.push('aucune publication intermédiaire exploitable');
  if (weighted === null) reasons.push('aucune méthode exploitable');
  const severe =
    weighted === null || lastFiscalYear < input.asOfYear - 1 || fy.length < 3 || synthesis.filter((c) => c.used).length === 0;
  const level: AutoValuation['reliability']['level'] = severe
    ? 'FAIBLE'
    : reasons.length === 0
      ? 'HAUTE'
      : reasons.length <= 1 && profile !== 'LIGHT'
        ? 'MOYENNE'
        : profile === 'LIGHT' || reasons.length >= 3
          ? 'FAIBLE'
          : 'MOYENNE';

  const periodLabel: Record<string, string> = { M9_PLUS_T4: '9 mois', S1_COEFFICIENT: 'semestre', T1_COEFFICIENT: '1er trimestre' };
  const basisLabel = revenueEstimate.method ? `${periodLabel[revenueEstimate.method]} ${currentYear}` : 'tendance';

  return {
    symbol: input.symbol,
    profile,
    lastFiscalYear,
    currentYear,
    sharesOutstanding: input.sharesOutstanding,
    params,
    estimates: { revenue: revenueEstimate, operatingIncome: operatingEstimate, netIncome: netEstimate },
    basisLabel,
    trace,
    capital,
    history: [...history, estimatedRow],
    drivers,
    projection: projection.years,
    netDebt,
    minorityInterests,
    minorityBasis,
    dcf,
    ddm,
    anc,
    multiples,
    synthesis,
    values,
    price: input.price,
    upside: weighted !== null && input.price ? weighted / input.price - 1 : null,
    warnings,
    reliability: { level, reasons }
  };
}

/** Potentiel médian du marché, par méthode — base des notes relatives. */
export type MarketMedians = { dcf: number | null; ddm: number | null; multiples: number | null; titles: number };

/**
 * Note affichée dans le score : potentiel du titre rapporté au potentiel médian du
 * marché pour la même méthode (50 = dans la médiane). Le backtest 2020-2025 a montré
 * que la note absolue ne rangeait pas les titres dans le bon ordre — son niveau dépend
 * surtout du coût des fonds propres, commun à tous —, alors que la note relative
 * sépare les titres qui ont fait mieux que le marché de ceux qui ont fait moins bien.
 */
export function relativeValuationScore(
  upside: number | null | undefined,
  marketMedianUpside: number | null | undefined
): number | null {
  if (typeof upside !== 'number' || !Number.isFinite(upside) || upside <= -1) return null;
  if (typeof marketMedianUpside !== 'number' || !Number.isFinite(marketMedianUpside) || marketMedianUpside <= -1) return null;
  return valuationScore((1 + upside) / (1 + marketMedianUpside), 1);
}

/** Notes relatives d'une valorisation, au cours donné. */
export function relativeScores(
  values: Pick<AutoValues, 'dcf' | 'ddm' | 'multiples'>,
  price: number | null,
  medians: MarketMedians | null | undefined
) {
  const up = (v: number | null) => (v !== null && v > 0 && price && price > 0 ? v / price - 1 : null);
  return {
    dcf: relativeValuationScore(up(values.dcf), medians?.dcf),
    ddm: relativeValuationScore(up(values.ddm), medians?.ddm),
    multiples: relativeValuationScore(up(values.multiples), medians?.multiples)
  };
}

/**
 * Note sur 100 d'une valeur intrinsèque face au cours : 50 quand la valeur égale
 * le cours, au-dessus quand le titre cote sous sa valeur. Paliers volontairement
 * larges — la note situe le titre, elle ne permet pas de retrouver un cours cible.
 */
export function valuationScore(valuePerShare: number | null | undefined, price: number | null | undefined): number | null {
  if (typeof valuePerShare !== 'number' || !Number.isFinite(valuePerShare) || valuePerShare <= 0) return null;
  if (typeof price !== 'number' || !(price > 0)) return null;
  const upside = (valuePerShare / price - 1) * 100;
  if (upside >= 60) return 92;
  if (upside >= 40) return 85;
  if (upside >= 25) return 76;
  if (upside >= 15) return 68;
  if (upside >= 5) return 58;
  if (upside >= -5) return 50;
  if (upside >= -15) return 42;
  if (upside >= -25) return 33;
  if (upside >= -40) return 22;
  if (upside >= -55) return 14;
  return 8;
}
