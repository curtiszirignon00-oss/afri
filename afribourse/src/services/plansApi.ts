// Formules d'abonnement : la grille (prix, limites) vient du serveur, jamais recopiée ici.
import { API_BASE_URL, authFetch } from '../config/api';
import type { PlanId } from '../lib/planGate';

export type { PlanId };
export type BillingPeriod = 'mensuel' | 'annuel';

/** Miroir des types de backend/src/config/plans.ts ; null = illimité */
export interface PlanLimits {
  fundamentalsYears: number | null;
  excelExport: boolean;
  score: 'note' | 'detail' | 'ranking';
  scoreFilters: boolean;
  valuation: 'verdict' | 'scenarios' | 'editable';
  compareStocks: number | null;
  compareScoreAndValuation: boolean;
  watchlistStocks: number | null;
  watchlistLists: number | null;
  watchlistScoreColumn: boolean;
  watchlistValuationColumn: boolean;
  activeAlerts: number | null;
  scoreAlerts: boolean;
  resultsAlerts: boolean;
  simbaQuestionsPerWeek: number | null;
  simbaTokensPerMonth: number | null;
  simbaPortfolios: boolean;
  simbaWeeklyReport: boolean;
  simulatedPortfolios: number | null;
  simulatedCustomAmount: boolean;
  realPortfolios: number | null;
  dividendsAndPerformance: boolean;
  pdfReport: boolean;
  researchNotes: 'unit' | 'included' | 'early';
  timeMachineScenarios: number | null;
}

export interface Plan { id: PlanId; name: string; rank: number; prices: Record<BillingPeriod, number> | null; limits: PlanLimits }

export interface PlansInfo {
  onSale: boolean;
  enforced: boolean;
  graceDays: number;
  researchNotePrice: number;
  /** Droits appliqués à un visiteur non connecté */
  visitorLimits: PlanLimits;
  plans: Plan[];
}

export interface SimbaUsage {
  questions: number;
  questionLimit: number | null;
  tokens: number;
  tokenLimit: number | null;
  resetsAt: string;
}

export interface MySubscription {
  plan: PlanId;
  endsAt: string | null;
  inGrace: boolean;
  enforced: boolean;
  onSale: boolean;
  limits: PlanLimits;
  simba: SimbaUsage;
}

async function read<T>(path: string): Promise<T> {
  const res = await authFetch(`${API_BASE_URL}${path}`);
  if (!res.ok) throw Object.assign(new Error('Formules indisponibles'), { status: res.status });
  return (await res.json()).data as T;
}

export const fetchPlans = () => read<PlansInfo>('/subscriptions/plans');
export const fetchMySubscription = () => read<MySubscription>('/subscriptions/me');

// ─── Mon abonnement ───────────────────────────────────────────────────────────

export interface SubscriptionPeriodRow {
  id: string; plan: PlanId; period: BillingPeriod; source: 'payment' | 'admin'; status: 'active' | 'converted' | 'refunded';
  startsAt: string; endsAt: string; bonusDays: number; paidAmount: number; depositId: string | null; created_at: string;
}
/** Miroir de backend/src/services/simbaWeekly/content.ts */
export interface WeeklyReport {
  from: string; to: string; compositePct: number | null; commentary: string | null;
  portfolios: { id: string; name: string; kind: 'simulated' | 'real'; totalValue: number; weekPct: number | null; lines: { ticker: string; name: string; weight: number; weekPct: number | null }[] }[];
  scores: { ticker: string; name: string; before: number; now: number }[];
  results: { ticker: string; name: string; label: string; date: string; url: string | null }[];
  dividends: { ticker: string; name: string; exDate: string; amount: number }[];
}
export interface SubscriptionHistory { periods: SubscriptionPeriodRow[]; reports: { id: string; week: string; content: WeeklyReport }[]; weeklyReportEmail: boolean }

async function send<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await authFetch(`${API_BASE_URL}${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(json?.message ?? 'L’opération n’a pas abouti. Réessayez.'), { status: res.status });
  return json?.data as T;
}

export const fetchSubscriptionHistory = () => read<SubscriptionHistory>('/subscriptions/me/history');
export const setWeeklyReportEmail = (enabled: boolean) => send<{ weeklyReportEmail: boolean }>('PATCH', '/subscriptions/me/weekly-report', { enabled });

// ─── Administration ───────────────────────────────────────────────────────────

export interface SubscribersOverview {
  onSale: boolean; enforced: boolean; lapsed: number;
  subscribers: { userId: string; name: string; email: string; plan: PlanId; endsAt: string | null; inGrace: boolean; paid: boolean }[];
  sales: { month: number; monthCount: number; total: number; totalCount: number };
  recent: (Omit<SubscriptionPeriodRow, 'bonusDays' | 'depositId'> & { name: string; email: string; note: string | null })[];
}
export const fetchSubscribers = () => read<SubscribersOverview>('/subscriptions/subscribers');
export const fetchObservations = () => read<{ features: { feature: string; users: number; hits: number }[] }>('/subscriptions/observations?days=14');
export const grantSubscription = (body: { email: string; plan: string; days: number; note: string }) => send<{ startsAt: string; endsAt: string }>('POST', '/subscriptions/grants', body);
export const endGrant = (id: string) => send<void>('DELETE', `/subscriptions/grants/${id}`);
