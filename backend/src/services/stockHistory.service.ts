import { log } from '../config/logger';
// backend/src/services/stockHistory.service.ts
// Service pour sauvegarder l'historique quotidien à partir du scraper existant

import prisma from '../config/prisma';
import { adjustHistoryRows } from './splitAdjust.service';
import { scrapeStock, StockData } from './scraping.service';
import { normalizeSymbol } from './stock.service.prisma';
import { isWithinBRVMCollectionWindow, getBRVMPhase, isBRVMTradingDay } from '../config/brvmMarket';

/**
 * Sauvegarde l'historique du jour pour toutes les actions
 * Utilise le scraper existant scrapeStock()
 */
export async function saveCurrentDayHistory() {
  try {
    log.debug('📊 Sauvegarde de l\'historique du jour...');

    // Date d'aujourd'hui à minuit UTC (évite les doublons timezone)
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    // BRVM fermée le week-end et les jours fériés : ne pas dupliquer la bougie
    // de la dernière séance cotée
    if (!isBRVMTradingDay(today)) {
      log.debug('📊 Jour non coté (week-end ou férié) — pas de sauvegarde d\'historique');
      return { success: true, savedCount: 0, errorCount: 0, date: today };
    }

    // Récupérer les données du scraper existant
    const stocks = await scrapeStock();

    // Extrêmes intraday du jour (snapshots toutes les 15 min pendant la séance).
    // Les +Haut/+Bas de la page scrapée ne dépassent JAMAIS l'intervalle
    // [ouverture, dernier] (vérifié : 0/48 lignes) — sans cette fusion, les
    // bougies n'ont aucune mèche.
    const intradayExtremes = new Map<string, { max: number; min: number }>();
    try {
      const grouped = await prisma.intradaySnapshot.groupBy({
        by: ['stock_ticker'],
        where: { timestamp: { gte: today } },
        _max: { price: true },
        _min: { price: true },
      });
      for (const g of grouped) {
        if (g._max.price !== null && g._min.price !== null) {
          intradayExtremes.set(g.stock_ticker, { max: g._max.price, min: g._min.price });
        }
      }
    } catch (err) {
      log.error('⚠️ Extrêmes intraday indisponibles (high/low scrapés seuls):', err);
    }

    let savedCount = 0;
    let errorCount = 0;

    for (const stock of stocks) {
      try {
        // Meme normalisation que saveStocks : l'historique doit etre ecrit sous
        // le symbole canonique, sinon il n'est pas rattache a la bonne fiche
        const symbol = normalizeSymbol(stock.symbol);

        // Vérifier que le stock existe dans la table Stock
        const existingStock = await prisma.stock.findUnique({
          where: { symbol }
        });

        if (!existingStock) {
          log.debug(`⚠️  Stock ${stock.symbol} n'existe pas dans la DB, ignoré`);
          continue;
        }

        // Vérifier que nous avons les données minimales nécessaires
        if (stock.lastPrice === null) {
          log.debug(`⚠️  ${stock.symbol}: pas de prix, ignoré`);
          continue;
        }

        // Utiliser les valeurs disponibles, avec des fallbacks intelligents
        const open = stock.opening ?? stock.lastPrice;
        const close = stock.lastPrice;
        const volume = stock.volume ?? 0;

        // Fusionner les extrêmes intraday : vrais plus hauts/plus bas de séance
        const extremes = intradayExtremes.get(symbol);
        const high = Math.max(stock.high ?? stock.lastPrice, extremes?.max ?? -Infinity, open, close);
        const low = Math.min(stock.low ?? stock.lastPrice, extremes?.min ?? Infinity, open, close);

        // Sauvegarder dans StockHistory avec upsert (évite les doublons)
        await prisma.stockHistory.upsert({
          where: {
            stock_ticker_date: {
              stock_ticker: symbol,
              date: today
            }
          },
          update: {
            open,
            high,
            low,
            close,
            volume
          },
          create: {
            stockId: existingStock.id,
            stock_ticker: symbol,
            date: today,
            open,
            high,
            low,
            close,
            volume
          }
        });

        savedCount++;
        log.debug(`✅ ${symbol}: historique sauvegardé`);

      } catch (stockError) {
        errorCount++;
        log.error(`❌ Erreur pour ${stock.symbol}:`, stockError);
      }
    }

    log.debug(`\n📊 Résumé de sauvegarde:`);
    log.debug(`  ✅ Sauvegardés: ${savedCount}`);
    log.debug(`  ❌ Erreurs: ${errorCount}`);
    log.debug(`  📅 Date: ${today.toISOString().split('T')[0]}`);

    return {
      success: true,
      savedCount,
      errorCount,
      date: today
    };

  } catch (error) {
    log.error('❌ Erreur globale lors de la sauvegarde de l\'historique:', error);
    throw error;
  }
}

/**
 * Vrai si l'instant donné est dans la fenêtre de collecte BRVM :
 * jour de cotation (lun–ven, hors férié), du fixing d'ouverture (09h45 UTC) à
 * la fermeture + marge (15h15 UTC). Voir config/brvmMarket.ts.
 */
export function isWithinBRVMTradingHours(date: Date = new Date()): boolean {
  return isWithinBRVMCollectionWindow(date);
}

/**
 * Sauvegarde un snapshot intraday (prix + volume cumulé) pour chaque action.
 * Appelé par le cron de scraping toutes les 15 min ; les snapshots sont ensuite
 * agrégés en bougies 15 min / 1 h par getIntradayHourly().
 *
 * Ne fait rien hors de la fenêtre de collecte : week-end, jour férié,
 * pré-ouverture (aucune transaction) et après clôture. Aucune bougie n'est donc
 * créée en dehors des plages de cotation réelles.
 */
export async function saveIntradaySnapshots(stocks: StockData[]) {
  const now = new Date();
  if (!isWithinBRVMCollectionWindow(now)) {
    const phase = getBRVMPhase(now);
    log.debug(`📸 Snapshot ignoré — hors fenêtre de collecte (${phase.label}, ${now.toISOString()})`);
    return { success: true, savedCount: 0, skipped: `hors fenêtre de collecte (${phase.label})` };
  }

  try {
    // En début de séance (09h45, 10h00…), la page source affiche encore la
    // clôture ET le volume cumulé de la séance précédente tant qu'elle n'est
    // pas rafraîchie. Ces relevés périmés créaient une fausse mèche vers la
    // veille (géante le jour d'un fractionnement) : on les écarte.
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const prevSession = await previousSessionByTicker(today);

    // Un seul relevé par titre et par quart d'heure : l'heure est ramenée au début
    // du créneau (10h15m45 → 10h15), et un titre déjà relevé sur ce créneau est
    // ignoré. Deux planificateurs actifs en même temps (cron interne + appel
    // externe, ou un second serveur) ne peuvent donc plus doubler les relevés.
    const SLOT_MS = 15 * 60 * 1000;
    const slot = new Date(Math.floor(now.getTime() / SLOT_MS) * SLOT_MS);
    const alreadySaved = new Set(
      (await prisma.intradaySnapshot.findMany({
        where: { timestamp: { gte: slot, lt: new Date(slot.getTime() + SLOT_MS) } },
        select: { stock_ticker: true },
      })).map(r => r.stock_ticker),
    );
    const seenInBatch = new Set<string>();

    const snapshots = stocks
      .filter(s => s.symbol && s.lastPrice !== null)
      .map(s => ({
        // meme symbole canonique que l'historique quotidien
        stock_ticker: normalizeSymbol(s.symbol),
        timestamp: slot,
        price: s.lastPrice as number,
        volume: s.volume ?? 0,
      }))
      .filter(s => {
        if (alreadySaved.has(s.stock_ticker) || seenInBatch.has(s.stock_ticker)) return false;
        seenInBatch.add(s.stock_ticker);
        const prev = prevSession.get(s.stock_ticker);
        return !(prev && prev.volume > 0 && s.volume === prev.volume && s.price === prev.close);
      });

    if (snapshots.length === 0) {
      return { success: true, savedCount: 0 };
    }

    try {
      await prisma.intradaySnapshot.createMany({ data: snapshots });
    } catch (e) {
      // Index unique (titre, créneau) : un planificateur concurrent a écrit le même
      // créneau entre la lecture et l'écriture. Le relevé existe déjà, rien n'est perdu.
      if ((e as { code?: string })?.code === 'P2002') {
        log.debug('📸 Créneau intraday déjà enregistré par un autre planificateur');
        return { success: true, savedCount: 0 };
      }
      throw e;
    }
    log.debug(`📸 ${snapshots.length} snapshots intraday sauvegardés (${now.toISOString()})`);
    return { success: true, savedCount: snapshots.length };
  } catch (error) {
    log.error('❌ Erreur sauvegarde snapshots intraday:', error);
    throw error;
  }
}

/**
 * Clôture et volume de la dernière séance enregistrée avant `today`, par titre.
 * Les dates d'historique peuvent être stockées à 22h/23h UTC la veille : la
 * borne recule donc de 3 h pour ne pas prendre la séance du jour.
 */
async function previousSessionByTicker(today: Date) {
  const rows = await prisma.stockHistory.findMany({
    where: {
      date: {
        lt: new Date(today.getTime() - 3 * 3600 * 1000),
        gte: new Date(today.getTime() - 15 * 86400 * 1000),
      },
    },
    orderBy: { date: 'desc' },
    select: { stock_ticker: true, close: true, volume: true },
  });
  const map = new Map<string, { close: number; volume: number }>();
  for (const r of rows) {
    if (!map.has(r.stock_ticker)) map.set(r.stock_ticker, { close: r.close, volume: r.volume });
  }
  return map;
}

/**
 * Purge les snapshots intraday plus vieux que `days` jours (par défaut 400).
 */
export async function purgeOldIntradaySnapshots(days: number = 400) {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  const result = await prisma.intradaySnapshot.deleteMany({
    where: { timestamp: { lt: cutoff } },
  });
  log.debug(`🧹 Purge intraday: ${result.count} snapshots supprimés (avant ${cutoff.toISOString()})`);
  return result.count;
}

/**
 * Sauvegarde l'historique pour une action spécifique
 * Utile pour mise à jour manuelle
 */
export async function saveStockHistory(symbol: string, date: Date, data: {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}) {
  try {
    // Vérifier que le stock existe
    const stock = await prisma.stock.findUnique({
      where: { symbol }
    });

    if (!stock) {
      throw new Error(`Stock ${symbol} n'existe pas`);
    }

    // Normaliser la date (minuit UTC)
    const normalizedDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

    // Sauvegarder avec upsert
    const history = await prisma.stockHistory.upsert({
      where: {
        stock_ticker_date: {
          stock_ticker: symbol,
          date: normalizedDate
        }
      },
      update: {
        ...data
      },
      create: {
        stockId: stock.id,
        stock_ticker: symbol,
        date: normalizedDate,
        ...data
      }
    });

    log.debug(`✅ Historique sauvegardé pour ${symbol} le ${normalizedDate.toISOString().split('T')[0]}`);
    return history;

  } catch (error) {
    log.error(`❌ Erreur sauvegarde historique ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère l'historique pour une action
 * (Wrapper pour utiliser depuis les jobs)
 */
export async function getStockHistoryData(symbol: string, days: number = 30) {
  try {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    startDate.setHours(0, 0, 0, 0);

    const history = await prisma.stockHistory.findMany({
      where: {
        stock_ticker: symbol,
        date: {
          gte: startDate
        }
      },
      orderBy: {
        date: 'asc'
      }
    });

    return adjustHistoryRows(history);

  } catch (error) {
    log.error(`❌ Erreur récupération historique ${symbol}:`, error);
    throw error;
  }
}
