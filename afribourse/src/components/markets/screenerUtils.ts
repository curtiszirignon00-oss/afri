// Utilitaires partagés par le screener (tableau à vues), le mur de cartes et le comparateur.
import { useQuery } from '@tanstack/react-query';
import { apiFetch, type Stock } from '../../hooks/useApi';

// ── Données de performance (GET /api/stocks/screener-series) ────────────────
export type ScreenerSpan = '1W' | '1M' | '3M' | '6M' | '1Y';
export interface ScreenerSeries {
  symbol: string;
  perf: Record<ScreenerSpan, number | null>;
  low52: number | null;
  high52: number | null;
  avgVolume3M?: number | null;
  spark: Record<'1W' | '1M' | '3M' | '1Y', number[]>;
  // Ajoutés en nov. 2026 (absents tant que le serveur n'est pas redéployé)
  perfYTD?: number | null;
  rsi14?: number | null;
  ma50?: number | null;
  ma200?: number | null;
  avgVolume20?: number | null;
  prevHigh52?: number | null;
  prevLow52?: number | null;
}

export function useScreenerSeries() {
  return useQuery({
    queryKey: ['screener-series'],
    queryFn: async () => {
      const data = await apiFetch<{ as_of: string; items: ScreenerSeries[] }>('/stocks/screener-series');
      return Object.fromEntries((data.items ?? []).map(i => [i.symbol, i])) as Record<string, ScreenerSeries>;
    },
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });
}

// ── Valeurs dérivées ─────────────────────────────────────────────────────────
/** Capitalisation en FCFA : cours × titres (fiable) ; sinon market_cap stocké (unités variables). */
export function capOf(s: Stock): number | null {
  const f = s.fundamentals?.[0];
  const shares = f?.shares_outstanding ?? s.shares_outstanding;
  if (s.current_price > 0 && shares && shares > 0) return s.current_price * shares;
  const raw = f?.market_cap ?? s.market_cap;
  if (raw && raw > 0) return raw < 1e9 ? raw * 1e6 : raw;
  return null;
}

/** PER : celui recalculé au cours du jour par le serveur, sinon celui des fondamentaux. */
export function peOf(s: Stock): number | null {
  const v = s.pe_ratio ?? s.fundamentals?.[0]?.pe_ratio ?? null;
  return v != null && isFinite(v) && v > 0 ? v : null;
}

/** Chiffre d'affaires du dernier exercice, en FCFA (stocké en millions). */
export function revenueOf(s: Stock): { value: number | null; year: number | null } {
  const af = s.annualFinancials?.[0];
  return af?.revenue != null && af.revenue > 0 ? { value: af.revenue * 1e6, year: af.year } : { value: null, year: af?.year ?? null };
}

// ── Formats (français) ───────────────────────────────────────────────────────
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtInt = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : nf0.format(v));
export const fmt1 = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : nf1.format(v));
export const fmt2 = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : nf2.format(v));
export const fmtPct = (v: number | null | undefined, signed = true) =>
  v == null || !isFinite(v) ? '—' : `${signed && v > 0 ? '+' : v < 0 ? '−' : ''}${nf2.format(Math.abs(v))} %`;
/** Capitalisation en milliards de FCFA (« Mds »). */
export const fmtCap = (v: number | null | undefined) => {
  if (v == null || !isFinite(v)) return '—';
  const mds = v / 1e9;
  return `${mds >= 100 ? nf0.format(mds) : nf1.format(mds)} Mds`;
};

/** Vert / rouge : convention de lecture hausse / baisse (conservée hors charte). */
export const toneText = (v: number | null | undefined) =>
  v == null || v === 0 ? 'text-slate-500' : v > 0 ? 'text-emerald-700' : 'text-red-600';
export const toneChip = (v: number | null | undefined) =>
  v == null || v === 0 ? 'bg-slate-100 text-slate-600' : v > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600';
export const toneStroke = (v: number | null | undefined) => (v == null || v >= 0 ? '#047857' : '#DC2626');
export const toneFill = (v: number | null | undefined) => (v == null || v >= 0 ? 'rgba(4,120,87,0.10)' : 'rgba(220,38,38,0.10)');

// ── Mini-courbes SVG ─────────────────────────────────────────────────────────
export function sparkPath(values: number[], w: number, h: number, pad = 3): string {
  if (!values || values.length < 2) return '';
  const mn = Math.min(...values), mx = Math.max(...values), d = mx - mn || 1;
  const step = w / (values.length - 1);
  return values.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${(h - pad - ((v - mn) / d) * (h - pad * 2)).toFixed(1)}`).join('');
}

// ── Libellés ─────────────────────────────────────────────────────────────────
/** Noms d'indices en base → libellés affichés. */
export const INDEX_LABEL: Record<string, string> = {
  'BRVM COMPOSITE': 'BRVM Composite',
  'BRVM 30': 'BRVM 30',
  'BRVM - PRESTIGE': 'BRVM Prestige',
};
export const INDEX_ORDER = ['BRVM COMPOSITE', 'BRVM 30', 'BRVM - PRESTIGE'];

/** Secteurs (libellés en base) → libellés courts pour les puces. */
export const SECTOR_SHORT: Record<string, string> = {
  'Télécommunications': 'Télécoms',
  'Services Financiers': 'Finance',
  'Consommation de Base': 'Conso. de base',
  'Consommation Discrétionnaire': 'Conso. discrétionnaire',
  'Industriels': 'Industriels',
  'Energie': 'Énergie',
  'Services Publics': 'Services publics',
};
export const sectorLabel = (s: string | null | undefined) => (s ? SECTOR_SHORT[s] ?? s : 'Autres');
