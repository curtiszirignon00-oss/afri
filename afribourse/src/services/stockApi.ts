import { API_BASE_URL, authFetch } from '../config/api';

export type Period = '1D' | '5D' | '1W' | '1M' | '3M' | '6M' | '1Y' | '5Y' | 'ALL';

export type StockHistoryData = {
  id: string;
  stock_ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** Fractionnement d'action (1 ancienne = ratio nouvelles), ajusté côté backend. */
/** Opération sur titres (fractionnement, attribution gratuite, DPS) — parity : libellé officiel */
export type StockSplit = { ex_date: string; ratio: number; type?: string; parity?: string | null };

export type StockHistoryResponse = {
  symbol: string;
  period: Period;
  /** false : cours bruts tels que cotés ; true : ajustés aux fractionnements */
  adjusted?: boolean;
  splits?: StockSplit[];
  data: StockHistoryData[];
};

export type StockFundamental = {
  id: string;
  stock_ticker: string;
  market_cap?: number | null;
  pe_ratio?: number | null;
  pb_ratio?: number | null;
  dividend_yield?: number | null;
  ex_dividend_date?: string | null;
  roe?: number | null;
  roa?: number | null;
  profit_margin?: number | null;
  debt_to_equity?: number | null;
  revenue?: number | null;
  net_income?: number | null;
  ebitda?: number | null;
  free_cash_flow?: number | null;
  shares_outstanding?: number | null;
  year?: number | null;
  eps?: number | null;
  book_value?: number | null;
  net_profit?: number | null;
};

export type CompanyInfo = {
  id?: string;
  stock_ticker: string;
  description?: string | null;
  website?: string | null;
  employees?: number | null;
  founded_year?: number | null;
  headquarters?: string | null;
  ceo?: string | null;
  industry?: string | null;
  indices?: string[];
};

export type StockNewsItem = {
  id: string;
  stock_ticker: string;
  title: string;
  summary?: string | null;
  source: string;
  url?: string | null;
  published_at: string;
};

export type Shareholder = {
  id: string;
  stock_ticker: string;
  name: string;
  percentage: number;
  is_public: boolean;
};

export type AnnualFinancial = {
  id: string;
  stock_ticker: string;
  year: number;
  revenue?: number | null;
  revenue_growth?: number | null;
  net_income?: number | null;
  net_income_growth?: number | null;
  eps?: number | null;
  pe_ratio?: number | null;
  dividend?: number | null;
  // Rentabilité (en %)
  roe?: number | null;
  roa?: number | null;
  net_margin?: number | null;
  operating_margin?: number | null;
  // Bilan (millions FCFA)
  total_actif?: number | null;
  total_capitaux_propres?: number | null;
  total_dettes_financieres?: number | null;
};

export type AnnualFinancialsResponse = {
  symbol: string;
  years: number;
  data: AnnualFinancial[];
};

/**
 * Récupère l'historique de prix d'une action
 */
export async function fetchStockHistory(
  symbol: string,
  period: Period = '1Y',
  adjusted: boolean = true
): Promise<StockHistoryResponse> {
  const response = await authFetch(
    `${API_BASE_URL}/stocks/${symbol}/history?period=${period}${adjusted ? '' : '&adjusted=false'}`,
    { credentials: 'include' }
  );

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération de l'historique: ${response.statusText}`);
  }

  return response.json();
}

export type IntradayCandle = {
  time: number; // timestamp Unix (secondes) du début du bucket UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** Taille des bougies intraday agrégées côté backend. */
export type IntradayInterval = '15m' | '1h';

export type IntradayHistoryResponse = {
  symbol: string;
  days: number;
  interval: IntradayInterval;
  data: IntradayCandle[];
};

/**
 * Récupère les bougies intraday d'une action (agrégées côté backend à partir
 * des snapshots du scraper — vide tant que la collecte n'a pas commencé).
 * Le backend plafonne `days` à 400 (rétention des snapshots).
 */
export async function fetchIntradayHistory(
  symbol: string,
  days: number = 30,
  interval: IntradayInterval = '1h',
  adjusted: boolean = true
): Promise<IntradayHistoryResponse> {
  const response = await authFetch(
    `${API_BASE_URL}/stocks/${symbol}/intraday?days=${days}&interval=${interval}${adjusted ? '' : '&adjusted=false'}`,
    { credentials: 'include' }
  );

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération de l'intraday: ${response.statusText}`);
  }

  return response.json();
}

/** Dividende daté (GET /stocks/:symbol/dividends) — montants nets après IRVM */
export type DividendEvent = {
  fiscalYear: number | null;
  /** Publication de l'avis BRVM : repère « A » du graphique ; null si inconnue */
  announceDate: string | null;
  /** Première séance ex-dividende : repère « D » du graphique */
  exDate: string;
  paymentDate: string | null;
  /** Net par action, ajusté des fractionnements si demandé */
  amount: number | null;
  grossAmount: number | null;
  taxRate: number | null;
  splitDivisor: number;
  status: 'annonce' | 'detache' | 'verse';
  verified: boolean;
  avisUrl: string | null;
};

export type DividendsResponse = {
  symbol: string;
  adjusted: boolean;
  splits: StockSplit[];
  dividends: DividendEvent[];
};

/** Dividendes datés d'une action (annonce, détachement, paiement), du plus ancien au plus récent */
export async function fetchStockDividends(symbol: string, adjusted: boolean = true): Promise<DividendsResponse> {
  const response = await authFetch(
    `${API_BASE_URL}/stocks/${symbol}/dividends${adjusted ? '' : '?adjusted=false'}`,
    { credentials: 'include' }
  );
  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des dividendes: ${response.statusText}`);
  }
  return response.json();
}

/** Publication de résultats (GET /stocks/:symbol/publications) : première publication d'une période */
export type ResultPublication = {
  fiscalYear: number;
  /** ANNUEL | T1 | S1 | T3 | T4 | T2 | S2 */
  period: string;
  /** Texte du repère : « R » (résultats annuels) ou la période (« T1 », « S1 »…) */
  label: string;
  /** « 1er semestre 2026 », « Résultats annuels 2025 » */
  periodLabel: string;
  publishedAt: string;
  docType: string;
  title: string;
  url: string;
};

export async function fetchStockPublications(symbol: string): Promise<{ symbol: string; publications: ResultPublication[] }> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/publications`, { credentials: 'include' });
  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des publications: ${response.statusText}`);
  }
  return response.json();
}

export type Stock52WeekData = {
  symbol: string;
  high52w: number | null;
  low52w: number | null;
};

/**
 * Récupère le plus haut et le plus bas sur 52 semaines
 */
export async function fetchStock52Week(symbol: string): Promise<Stock52WeekData> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/52week`, {
    credentials: 'include'
  });
  if (!response.ok) {
    throw new Error(`Erreur 52 semaines: ${response.statusText}`);
  }
  return response.json();
}

/**
 * Récupère les données fondamentales d'une action
 */
export async function fetchStockFundamentals(symbol: string): Promise<StockFundamental | null> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/fundamentals`, {
    credentials: 'include'
  });

  if (response.status === 404) {
    return null; // Pas de données fondamentales disponibles
  }

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des fondamentaux: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Récupère les informations sur la compagnie
 */
export async function fetchCompanyInfo(symbol: string): Promise<CompanyInfo | null> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/company`, {
    credentials: 'include'
  });

  if (response.status === 404) {
    return null; // Pas d'infos disponibles
  }

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des infos de la compagnie: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Récupère les actualités liées à une action
 */
export async function fetchStockNews(
  symbol: string,
  limit: number = 10
): Promise<StockNewsItem[]> {
  const response = await authFetch(
    `${API_BASE_URL}/stocks/${symbol}/news?limit=${limit}`,
    { credentials: 'include' }
  );

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des actualités: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Récupère les actionnaires d'une action
 */
export async function fetchShareholders(symbol: string): Promise<Shareholder[]> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/shareholders`, {
    credentials: 'include'
  });

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des actionnaires: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Récupère les données financières annuelles d'une action
 */
/** Ligne d'états détaillés (millions FCFA). Banques : charges au signe publié (négatives). */
export type DetailedStatement = {
  stock_ticker: string;
  year: number;
  period: 'FY' | 'T1' | 'S1' | 'M9';
  source?: string | null;
} & Partial<Record<DetailedStatementField, number | null>>;

export type DetailedStatementField =
  | 'revenue' | 'value_added' | 'ebe' | 'depreciation' | 'operating_income' | 'financial_income'
  | 'ordinary_income' | 'hao_income' | 'income_tax' | 'net_income'
  | 'fixed_assets' | 'intangible_assets' | 'tangible_assets' | 'financial_assets' | 'current_assets'
  | 'inventory' | 'receivables' | 'cash_assets' | 'total_assets'
  | 'equity' | 'equity_group_share' | 'minority_interests' | 'financial_debt_total' | 'borrowings'
  | 'current_liabilities' | 'trade_payables' | 'customer_advances' | 'tax_social_payables' | 'cash_liabilities'
  | 'interest_income' | 'interest_charges' | 'commission_income' | 'commission_charges' | 'general_expenses'
  | 'cost_of_risk' | 'pretax_income' | 'central_bank_cash' | 'government_securities' | 'interbank_assets'
  | 'customer_loans' | 'interbank_liabilities' | 'customer_deposits' | 'subordinated_debt';

export interface DetailedStatementsResponse {
  symbol: string;
  isBank: boolean;
  statements: DetailedStatement[];
  /** Exercices plus anciens réservés à la formule Investisseur */
  hiddenYears?: number;
}

export async function fetchDetailedStatements(symbol: string): Promise<DetailedStatementsResponse> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/statements`, { credentials: 'include' });
  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des états détaillés: ${response.statusText}`);
  }
  return response.json();
}

/** Export Excel des comptes (formule Pro) : déclenche le téléchargement. */
export async function downloadStatements(symbol: string): Promise<void> {
  const response = await authFetch(`${API_BASE_URL}/stocks/${symbol}/export.xlsx`);
  if (!response.ok) throw Object.assign(new Error('Export impossible'), { status: response.status });
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `${symbol}-comptes-africbourse.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function fetchAnnualFinancials(
  symbol: string,
  years: number = 5
): Promise<AnnualFinancialsResponse> {
  const response = await authFetch(
    `${API_BASE_URL}/stocks/${symbol}/financials?years=${years}`,
    { credentials: 'include' }
  );

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération des données financières: ${response.statusText}`);
  }

  return response.json();
}

// ========================================
// PRICE ALERTS API
// ========================================

import {
  PriceAlert,
  PriceAlertNotification,
  CreatePriceAlertPayload,
  UpdatePriceAlertPayload
} from '../types';

/**
 * Récupère toutes les alertes de l'utilisateur ou celles d'un ticker spécifique
 */
export async function fetchPriceAlerts(stockTicker?: string): Promise<PriceAlert[]> {
  const url = stockTicker
    ? `${API_BASE_URL}/price-alerts?stockTicker=${stockTicker}`
    : `${API_BASE_URL}/price-alerts`;

  const response = await authFetch(url, {
    credentials: 'include'
  });

  if (!response.ok) {
    const err = new Error(`Erreur lors de la récupération des alertes: ${response.statusText}`);
    (err as any).status = response.status;
    throw err;
  }

  return response.json();
}

/**
 * Crée une nouvelle alerte de prix
 */
export async function createPriceAlert(payload: CreatePriceAlertPayload): Promise<PriceAlert> {
  const response = await authFetch(`${API_BASE_URL}/price-alerts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    credentials: 'include',
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || `Erreur lors de la création de l'alerte: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Met à jour une alerte de prix existante
 */
export async function updatePriceAlert(
  alertId: string,
  payload: UpdatePriceAlertPayload
): Promise<PriceAlert> {
  const response = await authFetch(`${API_BASE_URL}/price-alerts/${alertId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json'
    },
    credentials: 'include',
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || `Erreur lors de la mise à jour de l'alerte: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Active ou désactive une alerte de prix
 */
export async function togglePriceAlert(alertId: string, isActive: boolean): Promise<PriceAlert> {
  const response = await authFetch(`${API_BASE_URL}/price-alerts/${alertId}/toggle`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json'
    },
    credentials: 'include',
    body: JSON.stringify({ isActive })
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || `Erreur lors du changement de statut de l'alerte: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Supprime une alerte de prix
 */
export async function deletePriceAlert(alertId: string): Promise<void> {
  const response = await authFetch(`${API_BASE_URL}/price-alerts/${alertId}`, {
    method: 'DELETE',
    credentials: 'include'
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || `Erreur lors de la suppression de l'alerte: ${response.statusText}`);
  }
}

/**
 * Récupère l'historique des notifications d'une alerte
 */
export async function fetchAlertNotifications(alertId: string): Promise<PriceAlertNotification[]> {
  const response = await authFetch(`${API_BASE_URL}/price-alerts/${alertId}/notifications`, {
    credentials: 'include'
  });

  if (!response.ok) {
    throw new Error(`Erreur lors de la récupération de l'historique: ${response.statusText}`);
  }

  return response.json();
}
