// Portefeuilles simulés multiples, et performance (simulé ou réel) face au BRVM Composite.
import { API_BASE_URL, authFetch } from '../config/api';

export interface SimulatedPortfolio {
  id: string;
  name: string;
  isMain: boolean;
  createdAt: string | null;
  initialBalance: number;
  cashBalance: number;
  totalValue: number;
  gainLossPercent: number;
  positionsCount: number;
  /** Au-delà de la formule (fin d'abonnement) : consultable, plus d'ordres */
  locked?: boolean;
}
export interface SimulatedPortfolioList {
  portfolios: SimulatedPortfolio[];
  /** Nombre permis par la formule ; null = illimité */
  max: number | null;
  customAmount: boolean;
}

export type PortfolioKind = 'simulated' | 'real';
export interface PerfPoint { date: string; portfolio: number; composite: number | null }
export interface PerfPeriod { key: string; label: string; portfolio: number | null; composite: number | null; gap: number | null }
export interface DividendLine { ticker: string; name: string; fiscalYear: number | null; exDate: string; paymentDate: string | null; amount: number; quantity: number; total: number }
export interface ExpectedDividend { ticker: string; name: string; quantity: number; lastAmount: number; lastExDate: string; estimate: number; around: string }
export interface PerformancePosition { ticker: string; name: string; sector: string; quantity: number; averageCost: number; lastPrice: number; marketValue: number; gainPct: number; weight: number }

export interface PerformanceReport {
  kind: PortfolioKind;
  id: string;
  name: string;
  basis: 'total' | 'securities';
  startDate: string | null;
  priceDate: string;
  totalValue: number;
  cash: number;
  costBasis: number;
  series: PerfPoint[];
  periods: PerfPeriod[];
  dividends: {
    since: number;
    received: DividendLine[];
    receivedTotal: number;
    receivedLast12m: number;
    pending: DividendLine[];
    expected: ExpectedDividend[];
    expectedTotal: number;
    yieldOnCost: number | null;
  };
  positions: PerformancePosition[];
}

/** Le message du serveur, avec le statut : 403 = fonction d'une formule supérieure. */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(`${API_BASE_URL}${path}`, init && { ...init, headers: { 'Content-Type': 'application/json' } });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || 'Action impossible pour le moment.'), { status: res.status });
  return data as T;
}

export const fetchSimulatedPortfolios = () => call<SimulatedPortfolioList>('/portfolios/all');
export const createSimulatedPortfolio = (body: { name: string; amount: number }) =>
  call<{ id: string }>('/portfolios/extra', { method: 'POST', body: JSON.stringify(body) });
export const renameSimulatedPortfolio = (id: string, name: string) => call(`/portfolios/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
export const deleteSimulatedPortfolio = (id: string) => call<void>(`/portfolios/${id}`, { method: 'DELETE' });

export const placeOrder = (side: 'buy' | 'sell', body: { portfolio_id: string; stockTicker: string; quantity: number }) =>
  call<{ transaction: { price_per_share: number } }>(`/portfolios/my/${side}`, { method: 'POST', body: JSON.stringify(body) });

const performancePath = (kind: PortfolioKind, id: string, suffix = '') =>
  kind === 'simulated' ? `/portfolios/${id}/performance${suffix}` : `/real-portfolio/performance${suffix}?portfolioId=${id}`;

export const fetchPerformance = (kind: PortfolioKind, id: string) => call<PerformanceReport>(performancePath(kind, id));

/** Rapport PDF (formule Pro) : déclenche le téléchargement. */
export async function downloadPerformancePdf(kind: PortfolioKind, id: string): Promise<void> {
  const res = await authFetch(`${API_BASE_URL}${performancePath(kind, id, '.pdf')}`);
  if (!res.ok) throw Object.assign(new Error('Rapport indisponible'), { status: res.status });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'rapport-portefeuille.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
