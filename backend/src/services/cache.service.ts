import { log } from '../config/logger';
import { getRedisClient } from '../config/redis';

// TTLs en secondes
export const CACHE_TTL = {
  STOCKS: 900,             // 15 minutes (aligné avec le cron de scraping)
  STOCK_DETAIL: 900,       // 15 minutes
  LEADERBOARD: 300,        // 5 minutes
  CHALLENGE_STATS: 600,    // 10 minutes
  LEARNING_MODULES: 86400, // 24 heures
  LEARNING_MODULE: 86400,  // 24 heures
  PROFILE: 600,            // 10 minutes
  NEWS: 1800,              // 30 minutes
} as const;

// Generateurs de cles
export const CACHE_KEYS = {
  stocks: (filtersHash: string) => `stocks:list:${filtersHash}`,
  stockDetail: (symbol: string) => `stock:${symbol}`,
  leaderboard: (limit: number) => `leaderboard:${limit}`,
  userRank: (userId: string) => `leaderboard:user:${userId}`,
  challengeStats: () => `challenge:stats`,
  learningModules: (difficulty: string) => `learning:modules:${difficulty || 'all'}`,
  learningModule: (slug: string) => `learning:module:${slug}`,
  profile: (userId: string) => `profile:${userId}`,
  news: (page: number) => `news:page:${page}`,
} as const;

// ─── Cache en mémoire du processus (données de marché publiques) ────────────
// Le serveur tourne sur une seule instance : garder ici les réponses lourdes et identiques
// pour tous (liste du screener, carte de marché, séries) évite de les recalculer à chaque
// visite, même quand Redis est désactivé, et évite l'aller-retour réseau vers Upstash.
// Limité aux clés `stocks:` : elles sont vidées à chaque relevé de cours
// (cacheInvalidatePattern('stocks:*')), donc la fraîcheur affichée ne change pas.
// Stocké en JSON pour rendre une copie neuve à chaque lecture (comme Redis) : un appelant
// qui modifie le résultat ne peut pas altérer le cache.
const MEMORY_PREFIXES = ['stocks:'];
const MEMORY_MAX_ENTRIES = 200;
const memory = new Map<string, { json: string; expiresAt: number }>();

const memoryEligible = (key: string) => MEMORY_PREFIXES.some((p) => key.startsWith(p));

function memoryGet<T>(key: string): T | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return JSON.parse(hit.json) as T;
}

function memorySet(key: string, value: unknown, ttlSeconds: number): void {
  if (!memoryEligible(key) || ttlSeconds <= 0) return;
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    return;
  }
  if (json === undefined) return;
  memory.delete(key); // réinsertion en fin d'ordre (éviction de la plus ancienne)
  memory.set(key, { json, expiresAt: Date.now() + ttlSeconds * 1000 });
  while (memory.size > MEMORY_MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
}

/** Motif façon Redis (`*` et `?`) appliqué aux clés en mémoire. */
function memoryInvalidatePattern(pattern: string): void {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  for (const key of [...memory.keys()]) if (re.test(key)) memory.delete(key);
}

/**
 * Un seul calcul à la fois par clé : les requêtes qui arrivent pendant qu'un calcul lourd
 * est en cours (cache froid, juste après un relevé de cours) attendent son résultat au lieu
 * de relancer chacune les mêmes requêtes en base.
 */
const inFlight = new Map<string, Promise<unknown>>();
export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = fn().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/**
 * Recuperer une valeur du cache. Retourne null si miss ou cache desactive.
 */
export async function cacheGet<T>(key: string): Promise<T | null> {
  const local = memoryGet<T>(key);
  if (local !== null) return local;

  const redis = getRedisClient();
  if (!redis) return null;

  try {
    const cached = await redis.get<T>(key);
    if (cached !== null && cached !== undefined) {
      return cached;
    }
    return null;
  } catch (error) {
    log.error(`[Cache] Erreur GET ${key}:`, error);
    return null;
  }
}

/**
 * Stocker une valeur dans le cache avec TTL.
 */
export async function cacheSet<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
  memorySet(key, value, ttlSeconds);

  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch (error) {
    log.error(`[Cache] Erreur SET ${key}:`, error);
  }
}

/**
 * Supprimer une cle du cache.
 */
export async function cacheDelete(key: string): Promise<void> {
  memory.delete(key);

  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.del(key);
  } catch (error) {
    log.error(`[Cache] Erreur DELETE ${key}:`, error);
  }
}

/** Courbe de valeur du portefeuille (GET /api/portfolios/my/history), par portefeuille. */
export const portfolioHistoryCacheKey = (userId: string, walletType?: string, portfolioId?: string | null) =>
  `portfolio:history:${userId}:${portfolioId || (walletType === 'CONCOURS' ? 'CONCOURS' : 'SANDBOX')}`;

/**
 * Vide la courbe en cache des deux portefeuilles de l'utilisateur. À appeler par tout ce qui
 * change le cash, le capital de départ, les positions ou l'existence d'un portefeuille.
 */
export async function invalidatePortfolioHistory(userId: string): Promise<void> {
  await Promise.all([
    cacheDelete(portfolioHistoryCacheKey(userId, 'SANDBOX')),
    cacheDelete(portfolioHistoryCacheKey(userId, 'CONCOURS')),
  ]);
}

/**
 * Invalider toutes les cles correspondant a un pattern.
 * Utilise SCAN pour eviter le blocage.
 */
export async function cacheInvalidatePattern(pattern: string): Promise<void> {
  memoryInvalidatePattern(pattern);

  const redis = getRedisClient();
  if (!redis) return;

  try {
    let cursor = 0;
    do {
      const result = await redis.scan(cursor, { match: pattern, count: 100 });
      cursor = parseInt(result[0], 10);
      const keys = result[1];
      if (keys.length > 0) {
        await Promise.all(keys.map((key) => redis.del(key)));
      }
    } while (cursor !== 0);
  } catch (error) {
    log.error(`[Cache] Erreur INVALIDATE ${pattern}:`, error);
  }
}

/**
 * Genere un hash deterministe pour un objet de filtres (pour les cles de cache).
 */
export function hashFilters(filters: Record<string, any>): string {
  const sorted = Object.keys(filters)
    .sort()
    .reduce((acc, key) => {
      if (filters[key] !== undefined && filters[key] !== null) {
        acc[key] = filters[key];
      }
      return acc;
    }, {} as Record<string, any>);
  return Buffer.from(JSON.stringify(sorted)).toString('base64url');
}
