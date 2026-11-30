import { log } from '../config/logger';
// backend/src/services/index.service.ts

import prisma from '../config/prisma';
import { IndexData, scrapeIndex } from './scraping.service';
import { MarketIndex } from '@prisma/client';
import { isBRVMTradingDay, sessionChangePercent, withSessionChange } from '../config/brvmMarket';

// Indices de l'ancienne nomenclature sectorielle BRVM : la source les publie encore,
// figés à leur dernière valeur. Ils ne sont plus enregistrés (supprimés le 13/11/2026).
const RETIRED_INDICES: ReadonlySet<string> = new Set([
  'BRVM - AGRICULTURE',
  'BRVM - AUTRES SECTEURS',
  'BRVM - DISTRIBUTION',
  'BRVM - FINANCE',
  'BRVM - INDUSTRIE',
  'BRVM - TRANSPORT',
]);

/** Au-delà, une « variation du jour » d'indice est une erreur de lecture (le plafond est de ±7,5 % par titre). */
const MAX_INDEX_DAILY_CHANGE = 20;

/**
 * Variation du jour d'un indice, en %, calculée depuis la clôture de la séance précédente en base.
 * Depuis le 18/11/2026, la colonne « variation » de la source contient un niveau d'indice
 * (+230 % affiché) : on ne s'y fie plus que faute d'historique, et seulement si elle est plausible.
 */
async function trustedChangePercent(name: string, close: number, scraped: number | null, sessionDay: Date): Promise<number> {
  const prev = await prisma.marketIndexHistory.findFirst({
    where: { index_name: name, date: { lt: sessionDay } },
    orderBy: { date: 'desc' },
    select: { close: true, date: true }
  });
  if (prev && prev.close > 0 && sessionDay.getTime() - prev.date.getTime() <= 10 * 86_400_000) {
    return Math.round((close / prev.close - 1) * 10_000) / 100;
  }
  return scraped != null && Math.abs(scraped) <= MAX_INDEX_DAILY_CHANGE ? scraped : 0;
}

const sessionDayUTC = (d: Date = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export async function saveIndices(indicesData: IndexData[]) {
  try {
    const today = sessionDayUTC();
    for (const data of indicesData) {
      if (!data.name || data.lastValue === null || RETIRED_INDICES.has(data.name)) continue;
      const change = await trustedChangePercent(data.name, data.lastValue, data.change, today);

      await prisma.marketIndex.upsert({
        where: { index_name: data.name }, // Notre schéma utilise "index_name"
        update: {
          index_value: data.lastValue,
          daily_change_percent: change,
          date: new Date(),
        },
        create: {
          index_name: data.name,
          index_value: data.lastValue,
          daily_change_percent: change,
          date: new Date(),
        }
      });
    }
    log.debug(`✅ ${indicesData.length} indices traités par Prisma.`);
  } catch (error) {
    log.error('❌ Erreur lors de la sauvegarde Prisma des indices:', error);
    throw error;
  }
}

const EXCLUDED_INDICES = ['SIKA TOTAL RETURN', 'IKAFINANCE'];

export async function getAllIndices() {
  try {
    const indices = await prisma.marketIndex.findMany({
      where: {
        index_name: {
          notIn: EXCLUDED_INDICES,
        }
      }
    });
    return indices.map(i => withSessionChange(i));
  } catch (error) {
    log.error('❌ Erreur lors de la récupération Prisma des indices:', error);
    throw error;
  }
}
// Get latest main indices (BRVM 30 and BRVM COMPOSITE only)
export async function getLatestIndices(limit: number = 3): Promise<MarketIndex[]> {
    try {
        const indices = await prisma.marketIndex.findMany({
            where: {
                index_name: {
                    in: ['BRVM COMPOSITE', 'BRVM 30', 'BRVM - PRESTIGE'] // Indices principaux affichés (nom exact en base)
                }
            },
            orderBy: {
                date: 'desc', // Order by date to get latest first
            },
            take: limit, // Take the specified number
        });
        return indices.map(i => withSessionChange(i));
    } catch (error) {
        log.error("❌ Error fetching latest indices:", error);
        throw error;
    }
}

/**
 * Sauvegarde l'historique du jour pour tous les indices
 * Appelé à 18h après clôture BRVM (même pattern que saveCurrentDayHistory pour les stocks)
 */
export async function saveCurrentDayIndexHistory() {
    try {
        log.debug('📊 Sauvegarde de l\'historique des indices du jour...');

        // Date de la séance à minuit GMT, indépendante du fuseau de la machine
        const now = new Date();
        const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

        // BRVM fermée le week-end et les jours fériés : pas de ligne recopiée
        if (!isBRVMTradingDay(today)) {
            log.debug('📊 Jour non coté (week-end ou férié) — pas de sauvegarde des indices');
            return { success: true, savedCount: 0, errorCount: 0, date: today };
        }

        const indices = await scrapeIndex();

        let savedCount = 0;
        let errorCount = 0;

        log.debug(`📋 ${indices.length} indices récupérés du scraper`);
        indices.forEach(d => log.debug(`   → "${d.name}" | lastValue=${d.lastValue} | open=${d.opening} | high=${d.high} | low=${d.low} | change=${d.change}`));

        for (const data of indices) {
            try {
                if (!data.name || data.lastValue === null || RETIRED_INDICES.has(data.name)) {
                    log.debug(`⏭️  Ignoré (nom vide ou valeur nulle): "${data.name}"`);
                    continue;
                }

                const change = await trustedChangePercent(data.name, data.lastValue, data.change, today);

                // Upsert dans MarketIndex pour s'assurer que l'entrée existe
                const marketIndex = await prisma.marketIndex.upsert({
                    where: { index_name: data.name },
                    update: {
                        index_value: data.lastValue,
                        daily_change_percent: change,
                        date: new Date(),
                    },
                    create: {
                        index_name: data.name,
                        index_value: data.lastValue,
                        daily_change_percent: change,
                        date: new Date(),
                    }
                });

                const open = data.opening ?? data.lastValue;
                const high = data.high ?? data.lastValue;
                const low = data.low ?? data.lastValue;
                const close = data.lastValue;

                await prisma.marketIndexHistory.upsert({
                    where: {
                        index_name_date: {
                            index_name: data.name,
                            date: today
                        }
                    },
                    update: {
                        open,
                        high,
                        low,
                        close,
                        daily_change_percent: change,
                    },
                    create: {
                        marketIndexId: marketIndex.id,
                        index_name: data.name,
                        date: today,
                        open,
                        high,
                        low,
                        close,
                        daily_change_percent: change,
                    }
                });

                savedCount++;
            } catch (err) {
                errorCount++;
                log.error(`❌ Erreur pour l'index ${data.name}:`, err);
            }
        }

        log.debug(`📊 Historique indices - Sauvegardés: ${savedCount}, Erreurs: ${errorCount}`);
        return { success: true, savedCount, errorCount, date: today };
    } catch (error) {
        log.error('❌ Erreur lors de la sauvegarde de l\'historique des indices:', error);
        throw error;
    }
}

/**
 * Récupère l'historique d'un indice par nom et période
 */
export async function getIndexHistory(indexName: string, period?: string) {
    try {
        let dateFilter: Date | undefined;

        if (period) {
            const now = new Date();
            switch (period) {
                case '1M':
                    dateFilter = new Date(now.setMonth(now.getMonth() - 1));
                    break;
                case '3M':
                    dateFilter = new Date(now.setMonth(now.getMonth() - 3));
                    break;
                case '6M':
                    dateFilter = new Date(now.setMonth(now.getMonth() - 6));
                    break;
                case '1Y':
                    dateFilter = new Date(now.setFullYear(now.getFullYear() - 1));
                    break;
                case 'ALL':
                default:
                    dateFilter = undefined;
                    break;
            }
        }

        const history = await prisma.marketIndexHistory.findMany({
            where: {
                index_name: indexName,
                ...(dateFilter ? { date: { gte: dateFilter } } : {}),
            },
            orderBy: { date: 'asc' },
        });

        return history;
    } catch (error) {
        log.error(`❌ Error fetching index history for ${indexName}:`, error);
        throw error;
    }
}
// ========================================
// SCREENER DES INDICES — performances glissantes + mini-courbes (page /indices)
// ========================================
import { cacheGet, cacheSet } from './cache.service';
import { perfSince, sessionsOnly, spanStart, sparkSince } from '../utils/periodPerf';

export interface IndexScreenerItem {
    index_name: string;
    value: number;
    daily_change_percent: number;
    date: string;
    perf: { '1W': number | null; '1M': number | null; '3M': number | null; YTD: number | null; '1Y': number | null };
    low52: number | null;
    high52: number | null;
    history_since: string | null;   // début de l'historique disponible
    spark: { '1M': number[]; '1Y': number[] };
}

export async function getIndicesScreener(): Promise<{ as_of: string; items: IndexScreenerItem[] }> {
    const cacheKey = 'indices:screener:v2';
    const cached = await cacheGet<{ as_of: string; items: IndexScreenerItem[] }>(cacheKey);
    if (cached) return cached;

    const indices = await prisma.marketIndex.findMany({ orderBy: { index_name: 'asc' } });
    const since = new Date(Date.now() - 400 * 86_400_000);
    const rows = await prisma.marketIndexHistory.findMany({
        where: { index_name: { in: indices.map(i => i.index_name) }, date: { gte: since }, close: { gt: 0 } },
        orderBy: { date: 'asc' },
        select: { index_name: true, date: true, close: true },
    });
    const byName = new Map<string, { date: Date; close: number }[]>();
    for (const r of sessionsOnly(rows)) {
        const list = byName.get(r.index_name) ?? [];
        list.push({ date: r.date, close: r.close });
        byName.set(r.index_name, list);
    }

    const now = new Date();
    const items: IndexScreenerItem[] = indices.map(idx => {
        const hist = byName.get(idx.index_name) ?? [];
        const cur = idx.index_value > 0 ? idx.index_value : hist[hist.length - 1]?.close ?? null;
        const yearStart = spanStart('1Y', now);
        const year = hist.filter(h => h.date >= yearStart).map(h => h.close).concat(cur ? [cur] : []);
        return {
            index_name: idx.index_name,
            value: idx.index_value,
            daily_change_percent: sessionChangePercent(idx.daily_change_percent, now),
            date: idx.date.toISOString(),
            history_since: hist[0]?.date.toISOString() ?? null,
            perf: {
                '1W': perfSince(hist, cur, spanStart('1W', now)),
                '1M': perfSince(hist, cur, spanStart('1M', now)),
                '3M': perfSince(hist, cur, spanStart('3M', now)),
                YTD: perfSince(hist, cur, spanStart('YTD', now)),
                '1Y': perfSince(hist, cur, yearStart),
            },
            low52: year.length ? Math.min(...year) : null,
            high52: year.length ? Math.max(...year) : null,
            spark: { '1M': sparkSince(hist, spanStart('1M', now), cur), '1Y': sparkSince(hist, yearStart, cur) },
        };
    });

    const data = { as_of: new Date().toISOString(), items };
    await cacheSet(cacheKey, data, 1800);
    return data;
}
