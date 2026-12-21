/**
 * Ce qui dépasse la formule d'un compte (titres suivis, alertes, portefeuilles) n'est jamais supprimé :
 * les plus anciens restent actifs dans la limite, le reste est mis en pause et revient tout seul
 * avec un abonnement, ou quand l'utilisateur retire un élément actif.
 * Le calcul se fait à la lecture : il suit aussi la fin d'un abonnement, sans tâche de nettoyage.
 */
import prisma from '../config/prisma';
import { limitsFor, roomFor } from './entitlements.service';
import { pickPortfolio } from './portfolio.service.prisma';
import type { PlanLimits } from '../config/plans';

/** Droits d'un compte connu par son id (le rôle admin est relu). */
export async function limitsForUserId(userId: string): Promise<PlanLimits> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
  return limitsFor(user ?? { id: userId });
}

/** Les `limit` premiers d'une liste déjà triée restent actifs, les suivants sont en pause. */
export function splitAtLimit<T>(ordered: T[], limit: number | null): { kept: T[]; paused: T[] } {
  if (limit === null || ordered.length <= limit) return { kept: ordered, paused: [] };
  return { kept: ordered.slice(0, limit), paused: ordered.slice(limit) };
}

// ─── Watchlist ────────────────────────────────────────────────────────────────

export interface WatchlistAllowance {
  limit: number | null;
  listLimit: number | null;
  kept: Set<string>;
  paused: string[];
}

/** Titres suivis : les plus anciens restent, dans la limite de la formule. */
export async function watchlistAllowance(userId: string): Promise<WatchlistAllowance> {
  const [items, limits] = await Promise.all([
    prisma.watchlistItem.findMany({ where: { userId }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }], select: { stock_ticker: true } }),
    limitsForUserId(userId),
  ]);
  const { kept, paused } = splitAtLimit(items.map((i) => i.stock_ticker), limits.watchlistStocks);
  return { limit: limits.watchlistStocks, listLimit: limits.watchlistLists, kept: new Set(kept), paused };
}

// ─── Alertes ──────────────────────────────────────────────────────────────────

type AlertLike = { id: string; userId: string; created_at: Date; conditions?: unknown; user?: { id: string; role?: string | null } | null };

const proMetrics = (a: AlertLike) => {
  const metrics = (Array.isArray(a.conditions) ? a.conditions : []).map((c: any) => c?.metric);
  return { score: metrics.includes('simba') || metrics.includes('simba_change'), results: metrics.includes('results') };
};

/** Une alerte sur le score ou les résultats n'agit qu'avec la formule qui la comprend. */
export function alertKindIncluded(a: AlertLike, limits: PlanLimits): boolean {
  const { score, results } = proMetrics(a);
  return (!score || limits.scoreAlerts) && (!results || limits.resultsAlerts);
}

/**
 * Alertes actives de plusieurs comptes → celles qui comptent vraiment : par compte, les plus anciennes
 * dans la limite de la formule, et seulement les types d'alerte qu'elle comprend.
 */
export async function alertsWithinPlan<T extends AlertLike>(activeAlerts: T[]): Promise<T[]> {
  const byUser = new Map<string, T[]>();
  for (const a of activeAlerts) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
  const out: T[] = [];
  for (const [userId, alerts] of byUser) {
    const limits = await limitsFor(alerts[0].user ?? { id: userId });
    const ordered = [...alerts].sort((x, y) => x.created_at.getTime() - y.created_at.getTime() || x.id.localeCompare(y.id));
    out.push(...splitAtLimit(ordered, limits.activeAlerts).kept.filter((a) => alertKindIncluded(a, limits)));
  }
  return out;
}

/** Ids des alertes actives d'un compte mises en pause par sa formule. */
export async function pausedAlertIds(user: { id: string; role?: string | null }): Promise<Set<string>> {
  const active = await prisma.priceAlert.findMany({
    where: { userId: user.id, is_active: true },
    select: { id: true, userId: true, created_at: true, conditions: true },
  });
  const kept = new Set((await alertsWithinPlan(active.map((a) => ({ ...a, user })))).map((a) => a.id));
  return new Set(active.filter((a) => !kept.has(a.id)).map((a) => a.id));
}

// ─── Portefeuilles ────────────────────────────────────────────────────────────

/** Portefeuilles simulés dans l'ordre de la formule : le principal, puis les autres du plus ancien au plus récent. */
export async function simulatedPortfolioOrder(userId: string): Promise<string[]> {
  const all = await prisma.portfolio.findMany({
    where: { userId, wallet_type: { not: 'CONCOURS' } },
    select: { id: true, wallet_type: true, created_at: true },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  const main = pickPortfolio(all);
  return [...(main ? [main.id] : []), ...all.filter((p) => p.wallet_type === 'EXTRA' && p.id !== main?.id).map((p) => p.id)];
}

/** Portefeuilles réels du plus ancien au plus récent (le plus ancien est celui ouvert par défaut). */
export async function realPortfolioOrder(userId: string): Promise<string[]> {
  const rows = await prisma.realPortfolio.findMany({ where: { userId }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }], select: { id: true } });
  return rows.map((r) => r.id);
}

/** Le portefeuille de rang `rank` (0 = principal) est-il dans la limite ? */
export const portfolioIncluded = (rank: number, limit: number | null) => rank < 0 || roomFor(limit, rank);
