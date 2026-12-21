import { API_BASE_URL, authFetch } from '../config/api';
import type { AutoValuation, AutoValuationInput, AutoValues, MarketMedians, ValuationOverrides, SeasonalityStat, Statement, StatementPeriod } from '../lib/valuation';

export type ValuationSectorBeta = {
  id: string;
  sector: string;
  dataset: 'global' | 'emerging' | 'us' | 'europe' | 'japan';
  beta_unlevered: number;
  beta_unlevered_cash_adj: number | null;
  as_of: string;
  source: string;
};

export type ValuationAssumptionsDto = {
  stock_ticker: string;
  risk_free_rate: number;
  erp: number;
  crp: number;
  cost_of_debt: number;
  tax_rate: number;
  g_terminal: number;
  beta_source: 'BOTTOM_UP' | 'REGRESSION' | 'MANUAL';
  beta_datasets: string[];
  damodaran_sector: string | null;
  beta_unlevered_override: number | null;
  gearing_target: number;
  gearing_max_plausible: number;
  shares_outstanding: number;
  net_debt_override: number | null;
  weight_dcf: number;
  weight_ddm: number;
  weight_anc: number;
  seasonality_stat: SeasonalityStat;
  t1_anchor_weight: number;
  scenarios: unknown;
  prob_pessimistic: number;
  prob_base: number;
  prob_optimistic: number;
};

/** Un etat financier tel que la base le renvoie : postes en snake_case. */
export type FinancialStatementDto = {
  id: string;
  stock_ticker: string;
  year: number;
  period: StatementPeriod;
  source: string | null;
  note: string | null;
} & Record<string, number | string | null>;

export type ValuationInputs = {
  stock: {
    symbol: string;
    companyName: string;
    sector: string | null;
    country: string | null;
    currency: string;
    currentPrice: number;
    sharesOutstanding: number | null;
  };
  statements: FinancialStatementDto[];
  assumptions: ValuationAssumptionsDto | null;
  damodaranSector: string | null;
  sectorBetas: ValuationSectorBeta[];
  countryPremium: { erp: number; crp: number; as_of: string; country?: string; rating?: string; default_spread?: number } | null;
  /** Taux sans risque FCFA (TPCI 10 ans − écart de défaut ivoirien). */
  risklessRate?: number;
  latestVersion: number;
  regression: { beta: number | null; correlation: number | null; points: number; indexName: string };
};

export type SectorComparison = {
  sector: string;
  peerCount: number;
  available: boolean;
  reason: string | null;
  modelledCount?: number;
  medians: { peRatio: number | null; pbRatio: number | null; dividendYield: number | null; upside: number | null } | null;
  peers: {
    symbol: string;
    companyName: string;
    price: number;
    peRatio: number | null;
    pbRatio: number | null;
    dividendYield: number | null;
    intrinsicValue: number | null;
    upside: number | null;
    vsMedian: { pe: number | null; pb: number | null; yield: number | null };
  }[];
};

type ApiEnvelope<T> = { success: boolean; data: T; message?: string; disclaimer?: string };

async function get<T>(path: string): Promise<T> {
  const response = await authFetch(`${API_BASE_URL}${path}`);
  const body = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !body.success) {
    throw new Error(body.message ?? `Echec de la requete ${path}`);
  }
  return body.data;
}

export function fetchValuationInputs(symbol: string): Promise<ValuationInputs> {
  return get<ValuationInputs>(`/valuation/${encodeURIComponent(symbol)}/inputs`);
}

/** Note publique de valorisation : la note de chaque méthode, jamais la valeur. */
export type ValuationScore =
  | { available: false }
  | {
      available: true;
      scores: { dcf: number | null; ddm: number | null; multiples: number | null };
      reliability: 'HAUTE' | 'MOYENNE' | 'FAIBLE';
      computedAt: string;
    };

export async function fetchValuationScore(symbol: string): Promise<ValuationScore> {
  const response = await fetch(`${API_BASE_URL}/valuation/${encodeURIComponent(symbol)}/score`);
  const body = (await response.json()) as ApiEnvelope<ValuationScore>;
  if (!response.ok || !body.success) return { available: false };
  return body.data;
}

export function fetchSectorComparison(sector: string): Promise<SectorComparison> {
  return get<SectorComparison>(`/valuation/sector/${encodeURIComponent(sector)}`);
}

/**
 * Convertit les postes snake_case de la base vers le type Statement du moteur.
 * C'est la seule frontiere de nommage du projet : le moteur reste en camelCase et
 * ignore tout ce qui vient de Prisma.
 */
const STATEMENT_FIELD_MAP: Record<string, keyof Statement> = {
  revenue: 'revenue',
  depreciation: 'depreciation',
  operating_income: 'operatingIncome',
  financial_income: 'financialIncome',
  ordinary_income: 'ordinaryIncome',
  hao_income: 'haoIncome',
  income_tax: 'incomeTax',
  net_income: 'netIncome',
  fixed_assets: 'fixedAssets',
  intangible_assets: 'intangibleAssets',
  tangible_assets: 'tangibleAssets',
  inventory: 'inventory',
  receivables: 'receivables',
  other_receivables: 'otherReceivables',
  cash_assets: 'cashAssets',
  equity: 'equity',
  equity_group_share: 'equityGroupShare',
  minority_interests: 'minorityInterests',
  interest_expense: 'interestExpense',
  financial_debt_total: 'financialDebtTotal',
  borrowings: 'borrowings',
  trade_payables: 'tradePayables',
  tax_social_payables: 'taxSocialPayables',
  customer_advances: 'customerAdvances',
  cash_liabilities: 'cashLiabilities',
  dividend_per_share: 'dividendPerShare',
  payout_ratio: 'payoutRatio',
  fictitious_assets: 'fictitiousAssets'
};

export function toStatements(dtos: FinancialStatementDto[]): Statement[] {
  return dtos.map((dto) => {
    const out: Statement = { year: dto.year, period: dto.period };
    for (const [snake, camel] of Object.entries(STATEMENT_FIELD_MAP)) {
      const value = dto[snake];
      if (typeof value === 'number' && Number.isFinite(value)) {
        (out as unknown as Record<string, number>)[camel] = value;
      }
    }
    return out;
  });
}

// ---------------------------------------------------------------------------
// Valorisation automatique — administration
// ---------------------------------------------------------------------------


export type AutoOverviewRow = {
  symbol: string;
  companyName: string;
  sector: string | null;
  price: number;
  lastInterim: { year: number; period: 'T1' | 'S1' | 'M9' } | null;
  run: {
    version: number;
    computedAt: string;
    priceAtRun: number | null;
    profile: AutoValuation['profile'];
    basis: string;
    reliability: AutoValuation['reliability'];
    lastFiscalYear: number;
    values: AutoValues;
    upside: number | null;
    scores: { dcf: number | null; ddm: number | null; multiples: number | null };
  } | null;
};

export type InterimRow = {
  year: number;
  period: 'T1' | 'S1' | 'M9';
  revenue: number | null;
  operating_income: number | null;
  net_income: number | null;
  source: string | null;
  updated_at: string;
};

export type AutoSheet = {
  stock: {
    symbol: string;
    companyName: string;
    sector: string | null;
    country: string | null;
    currentPrice: number;
    sharesOutstanding: number | null;
  };
  context: {
    damodaranSector: string;
    premiumCountry: string | null;
    premiumAsOf: string | null;
    betaAsOf: string | null;
    notes: string[];
  };
  interimRows: InterimRow[];
  input: AutoValuationInput;
  run: { version: number; computedAt: string; priceAtRun: number | null; valuation: AutoValuation } | null;
  /** Potentiels médians du marché, par méthode : base des notes relatives. */
  marketMedians: MarketMedians;
};

async function send<T>(path: string, method: 'POST' | 'PUT', payload: unknown): Promise<T> {
  const response = await authFetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const body = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !body.success) throw new Error(body.message ?? `Echec de la requete ${path}`);
  return body.data;
}

export function fetchAutoOverview(): Promise<AutoOverviewRow[]> {
  return get<AutoOverviewRow[]>('/valuation/admin/overview');
}

export function fetchAutoSheet(symbol: string): Promise<AutoSheet> {
  return get<AutoSheet>(`/valuation/admin/${encodeURIComponent(symbol)}/auto`);
}

/** Archive et publie un calcul : c'est lui qui alimente la note du score. */
export function publishAutoValuation(symbol: string, valuation: AutoValuation, context: AutoSheet['context']) {
  return send<{ version: number; computedAt: string }>(
    `/valuation/admin/${encodeURIComponent(symbol)}/auto`,
    'POST',
    { valuation, context }
  );
}

/** Feuille de calcul publiée, pour un abonné. */
export type PublishedSheet = Pick<AutoSheet, 'stock' | 'run' | 'marketMedians'> & {
  context: { damodaranSector: string; premiumCountry: string | null; notes: string[] };
};

export function fetchPublishedSheet(symbol: string): Promise<PublishedSheet> {
  return get<PublishedSheet>(`/valuation/${encodeURIComponent(symbol)}/sheet`);
}

export function saveInterimStatement(
  symbol: string,
  line: { year: number; period: 'T1' | 'S1' | 'M9'; revenue?: number | null; operating_income?: number | null; net_income?: number | null; source?: string | null }
) {
  return send<unknown>(`/valuation/admin/${encodeURIComponent(symbol)}/interim`, 'PUT', line);
}

// ---------------------------------------------------------------------------
// Valorisation selon la formule : verdict, scénarios, hypothèses personnelles
// ---------------------------------------------------------------------------

export type Verdict = 'under' | 'fair' | 'over';
export type ValuationSummary = {
  available: boolean;
  access: 'verdict' | 'scenarios' | 'editable';
  verdict: Verdict | null;
  reliability?: 'HAUTE' | 'MOYENNE' | 'FAIBLE';
  computedAt?: string;
  /** À partir de la formule Investisseur */
  value?: number | null;
  upside?: number | null;
};
export type ValuationBoardRow = { symbol: string; value: number | null; upside: number | null; verdict: Verdict | null; reliability: string; computedAt: string };
export type MyValuation = { overrides: ValuationOverrides; updatedAt: string };
export type Workbench = Pick<AutoSheet, 'stock' | 'context' | 'input'> & { editable: boolean; mine: MyValuation | null };

export const VERDICT_LABEL: Record<Verdict, string> = {
  under: 'Sous-évaluée selon le modèle',
  fair: 'Proche de sa valeur estimée',
  over: 'Surévaluée selon le modèle'
};
export const VERDICT_STYLE: Record<Verdict, string> = {
  under: 'bg-emerald-50 text-emerald-800', fair: 'bg-slate-100 text-slate-700', over: 'bg-orange-50 text-orange-800'
};

export const fetchValuationSummary = (symbol: string) => get<ValuationSummary>(`/valuation/${encodeURIComponent(symbol)}/summary`);
export const fetchValuationBoard = () => get<{ allowed: boolean; rows: ValuationBoardRow[] }>('/valuation/board');
export const fetchWorkbench = (symbol: string) => get<Workbench>(`/valuation/${encodeURIComponent(symbol)}/workbench`);
export const saveMyValuation = (symbol: string, o: ValuationOverrides) => send<MyValuation>(`/valuation/${encodeURIComponent(symbol)}/mine`, 'PUT', o);
export async function deleteMyValuation(symbol: string): Promise<void> {
  const r = await authFetch(`${API_BASE_URL}/valuation/${encodeURIComponent(symbol)}/mine`, { method: 'DELETE' });
  if (!r.ok) throw new Error('Vos hypothèses n’ont pas pu être effacées.');
}
