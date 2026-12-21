// src/services/realPortfolioApi.ts
// Client du portefeuille réel importé (/api/real-portfolio).
// Distinct du simulateur : aucune donnée réelle ne transite par /portfolios.

import { API_BASE_URL, authFetch } from '../config/api';

// ─── Portefeuille affiché ─────────────────────────────────────────────────
// Un seul portefeuille réel est ouvert à la fois ; toutes les requêtes portent sur lui.
// null = le plus ancien (le seul, pour la plupart des utilisateurs).
const SELECTED_KEY = 'afribourse:real-portfolio:selected';
let selected: string | null = null;
try { selected = localStorage.getItem(SELECTED_KEY); } catch { /* stockage indisponible */ }
const listeners = new Set<() => void>();

export const getSelectedRealPortfolio = () => selected;
export function selectRealPortfolio(id: string | null) {
  if (selected === id) return;
  selected = id;
  try { if (id) localStorage.setItem(SELECTED_KEY, id); else localStorage.removeItem(SELECTED_KEY); } catch { /* idem */ }
  listeners.forEach((l) => l());
}
export function subscribeRealPortfolio(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export interface RealPortfolioSummary { id: string; name: string; broker: string | null; createdAt: string; /** Au-delà de la formule : consultable, plus modifiable */ locked?: boolean }

export type TxSide = 'OPENING' | 'BUY' | 'SELL';
export type ImportMode = 'SNAPSHOT' | 'TRANSACTIONS';
export type RowStatus = 'VALID' | 'WARNING' | 'BLOCKING';
export type MappedField = 'ticker' | 'date' | 'side' | 'quantity' | 'price' | 'fees' | 'amount';
export type ColumnMapping = Partial<Record<MappedField, string>>;

export interface DraftRow {
  rowId: string;
  ticker: string;
  side: TxSide;
  date: string;
  quantity: number | null;
  price: number | null;
  fees?: number | null;
  existingId?: string;
  splitAdjusted?: boolean;
  originalQuantity?: number | null;
  originalPrice?: number | null;
  note?: string | null;
}

export interface FixSuggestion {
  label: string;
  patch: Partial<Pick<DraftRow, 'ticker' | 'date' | 'quantity' | 'price'>>;
  splitAdjusted?: boolean;
}

export interface Issue {
  code: string;
  severity: 'WARNING' | 'BLOCKING';
  field?: keyof DraftRow;
  message: string;
  fixes?: FixSuggestion[];
}

export interface RowResult {
  rowId: string;
  status: RowStatus;
  resolvedTicker: string | null;
  issues: Issue[];
}

export interface ValidationReport {
  rows: RowResult[];
  checks: Issue[];
  summary: { valid: number; warning: number; blocking: number };
  canCommit: boolean;
}

export interface ParsedTable {
  parserId: string;
  source: 'CSV' | 'XLSX' | 'DOCUMENT';
  headers: string[];
  rows: Record<string, unknown>[];
  suggestedMapping: ColumnMapping;
  suggestedMode: ImportMode;
  fileName: string;
  /** Document lu par l'IA : date d'arrêté et solde espèces s'ils figurent sur le relevé. */
  detectedDate?: string | null;
  detectedCash?: number | null;
}

export type ImportSource = 'MANUAL' | 'CSV' | 'XLSX' | 'DOCUMENT';

export interface RealPositionLine {
  ticker: string;
  name: string;
  sector: string;
  quantity: number;
  averageCost: number;
  costBasis: number;
  lastPrice: number;
  previousClose: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPct: number;
  dayChange: number;
  dayChangePct: number;
  realizedPnl: number;
  dividends: number;
  firstDate: string;
  weight: number;
}

export interface RealDashboard {
  portfolio: { id: string; name: string; broker: string | null; importMode: ImportMode; declaredCapital: number | null; createdAt: string };
  cash: { amount: number; asOf: string | null };
  totals: {
    totalValue: number;
    securitiesValue: number;
    costBasis: number;
    unrealizedPnl: number;
    unrealizedPct: number;
    realizedPnl: number;
    dividends: number;
    dayChange: number;
    dayChangePct: number;
    positionsCount: number;
    topWeight: number;
    herfindahl: number;
  };
  positions: RealPositionLine[];
  allocationBySector: { name: string; value: number; weight: number }[];
  transactionsCount: number;
  flaggedCount: number;
  firstTradeDate: string | null;
  priceDate: string;
}

export interface RealTransaction {
  id: string;
  ticker: string;
  side: TxSide;
  date: string;
  quantity: number;
  price: number;
  fees: number;
  source: string;
  status: 'VALID' | 'WARNING';
  flags: { code: string; severity: string; message: string }[] | null;
  splitAdjusted: boolean;
  note: string | null;
}

export interface HistoryPoint { date: string; value: number; invested: number }

export type DiscoveryEvent = 'guide_seen' | 'guide_completed' | 'banner_dismissed';
export interface DiscoveryState {
  /** new = compte créé après le lancement de la fonctionnalité. */
  audience: 'new' | 'existing';
  hasPortfolio: boolean;
  guideSeen: boolean;
  guideCompleted: boolean;
  bannerDismissed: boolean;
}

export class RealPortfolioApiError extends Error {
  constructor(public status: number, message: string, public report?: ValidationReport) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const query = selected && !path.startsWith('/discovery') && path !== '/list' ? `?portfolioId=${selected}` : '';
  const res = await authFetch(`${API_BASE_URL}/real-portfolio${path}${query}`, {
    ...init,
    headers: isForm ? init.headers : { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = res.status === 429 ? 'Trop de requêtes, réessayez dans une minute.' : data.message || data.error || `Erreur ${res.status}`;
    throw new RealPortfolioApiError(res.status, msg, data.report);
  }
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const realPortfolioApi = {
  /** null si l'utilisateur n'a pas encore de portefeuille réel. */
  async getDashboard(): Promise<RealDashboard | null> {
    try {
      return await call<RealDashboard>('');
    } catch (e) {
      if (e instanceof RealPortfolioApiError && e.status === 404) {
        // Portefeuille supprimé, ou choisi avec un autre compte : on revient au premier
        if (selected) { selectRealPortfolio(null); return realPortfolioApi.getDashboard(); }
        return null;
      }
      throw e;
    }
  },
  list: () => call<{ portfolios: RealPortfolioSummary[]; max: number | null }>('/list'),
  getHistory: () => call<{ points: HistoryPoint[]; cash: number }>('/history'),
  getTransactions: () => call<RealTransaction[]>('/transactions'),

  parseFile(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return call<ParsedTable>('/parse', { method: 'POST', body: fd });
  },
  /** Capture, photo ou PDF de relevé lu par l'IA → même tableau que parseFile. */
  extractDocument(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    return call<ParsedTable>('/extract', { method: 'POST', body: fd });
  },
  mapRows: (body: { rows: Record<string, unknown>[]; mapping: ColumnMapping; mode: ImportMode; snapshotDate?: string; newPortfolio?: boolean }) =>
    call<{ rows: DraftRow[]; report: ValidationReport }>('/map', json('POST', body)),
  validate: (body: { rows: DraftRow[]; mode?: ImportMode; declaredCapital?: number | null; cash?: number | null; replaceOpenings?: boolean; deletedIds?: string[]; newPortfolio?: boolean }) =>
    call<ValidationReport>('/validate', json('POST', body)),
  commit: (body: {
    rows: DraftRow[]; mode?: ImportMode; declaredCapital?: number | null; cash?: number | null; replaceOpenings?: boolean;
    source?: ImportSource; fileName?: string | null; name?: string; broker?: string | null; newPortfolio?: boolean;
  }) => call<{ portfolioId: string; report: ValidationReport }>('/commit', json('POST', body)),
  deleteTransaction: (id: string) => call<{ report: ValidationReport }>(`/transactions/${id}`, { method: 'DELETE' }),
  updateCash: (amount: number) => call('/cash', json('PUT', { amount })),
  updateSettings: (body: { name?: string; broker?: string | null; declaredCapital?: number | null }) => call('', json('PATCH', body)),
  deletePortfolio: () => call<void>('', { method: 'DELETE' }),

  getDiscovery: () => call<DiscoveryState>('/discovery'),
  recordDiscovery: (event: DiscoveryEvent) => call<DiscoveryState>('/discovery', json('POST', { event })),
};
