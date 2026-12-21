import { log } from '../config/logger';
// backend/src/services/watchlist.service.prisma.ts

import prisma from '../config/prisma';
import { WatchlistItem } from '@prisma/client';
import { appendToFirstList, removeFromAllLists } from './watchlistLists.service';
import { adjustHistoryRows } from './splitAdjust.service';
import { watchlistAllowance } from './planAllowance.service';

const WATCHLIST_LIMITS: Record<string, number> = {
  free: Infinity,
  premium: Infinity,
  pro: Infinity,
  max: Infinity,
};

// Get all watchlist items for a specific user
export async function getWatchlistByUserId(userId: string): Promise<WatchlistItem[]> {
  try {
    const watchlistItems = await prisma.watchlistItem.findMany({
      where: {
        userId: userId,
      },
      orderBy: { // Optional: order alphabetically by ticker
        stock_ticker: 'asc',
      },
    });
    return watchlistItems;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération de la watchlist pour l'utilisateur ${userId}:`, error);
    throw error;
  }
}

// Add a stock ticker to a user's watchlist
export async function addToWatchlist(
  userId: string,
  stockTicker: string,
  userSubscriptionTier: 'free' | 'premium' | 'pro' | 'max' = 'free'
): Promise<WatchlistItem> {
  try {
    // First, check if the item already exists to avoid duplicates
    const existingItem = await prisma.watchlistItem.findFirst({
      where: {
        userId: userId,
        stock_ticker: stockTicker,
      },
    });

    if (existingItem) {
      // If it exists, just return the existing item
      return existingItem;
    }

    // Vérifier la limite de watchlist pour l'utilisateur
    const existingCount = await prisma.watchlistItem.count({
      where: {
        userId: userId,
      },
    });

    const limit = WATCHLIST_LIMITS[userSubscriptionTier] ?? WATCHLIST_LIMITS.free;
    if (existingCount >= limit) {
      throw new Error(
        `Limite de watchlist atteinte (${limit}). Passez à un plan supérieur pour ajouter plus d'actions.`
      );
    }

    // If it doesn't exist, create it
    const newItem = await prisma.watchlistItem.create({
      data: {
        userId: userId,
        stock_ticker: stockTicker,
      },
    });
    // Rangé dans la première liste (onglet) de l'utilisateur
    await appendToFirstList(userId, stockTicker).catch(err => log.error('appendToFirstList', err));
    return newItem;
  } catch (error) {
    log.error(`❌ Erreur lors de l'ajout de ${stockTicker} à la watchlist pour ${userId}:`, error);
    throw error;
  }
}

// Get a single watchlist item
export async function getWatchlistItem(userId: string, stockTicker: string): Promise<WatchlistItem | null> {
  return prisma.watchlistItem.findFirst({
    where: { userId, stock_ticker: stockTicker },
  });
}

// Update a watchlist item (entry_price, note, tags)
export async function updateWatchlistItem(
  userId: string,
  stockTicker: string,
  data: { entry_price?: number | null; note?: string | null; tags?: string[]; flag?: string | null }
): Promise<WatchlistItem> {
  try {
    const item = await prisma.watchlistItem.findFirst({
      where: { userId, stock_ticker: stockTicker },
    });
    if (!item) throw new Error(`Ticker ${stockTicker} non trouvé dans la watchlist.`);

    const updated = await prisma.watchlistItem.update({
      where: { id: item.id },
      data,
    });
    return updated;
  } catch (error) {
    log.error(`❌ Erreur updateWatchlistItem ${stockTicker}:`, error);
    throw error;
  }
}

// Watchlist enrichie : cours du jour, variation (vs clôture de la veille), plus haut / plus bas
// de la séance, volume et plus-value depuis le prix d'entrée.
export async function getWatchlistEnriched(userId: string): Promise<any[]> {
  try {
    const [all, allowance] = await Promise.all([
      prisma.watchlistItem.findMany({ where: { userId }, orderBy: { stock_ticker: 'asc' } }),
      watchlistAllowance(userId),
    ]);
    // Titres au-delà de la formule : gardés, mais ni affichés ni repris dans les résumés
    const items = all.filter(i => allowance.kept.has(i.stock_ticker));
    const tickers = items.map(i => i.stock_ticker);
    if (tickers.length === 0) return [];

    const todayStart = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const [stocks, snaps, lastRows] = await Promise.all([
      prisma.stock.findMany({
        where: { symbol: { in: tickers } },
        select: {
          symbol: true, company_name: true, sector: true, logo_url: true, current_price: true, previous_close: true,
          daily_change_percent: true, volume: true, open_price: true, open_date: true, shares_outstanding: true,
        },
      }),
      prisma.intradaySnapshot.findMany({
        where: { stock_ticker: { in: tickers }, timestamp: { gte: todayStart } },
        select: { stock_ticker: true, price: true },
      }),
      prisma.stockHistory.findMany({
        where: { stock_ticker: { in: tickers } },
        orderBy: { date: 'desc' },
        distinct: ['stock_ticker'],
        select: { stock_ticker: true, date: true, high: true, low: true, close: true, volume: true },
      }),
    ]);
    const stockBy = new Map(stocks.map(s => [s.symbol, s]));
    const intraday = new Map<string, number[]>();
    for (const sn of snaps) if (sn.price > 0) intraday.set(sn.stock_ticker, [...(intraday.get(sn.stock_ticker) ?? []), sn.price]);
    const lastBy = new Map((await adjustHistoryRows(lastRows)).map(r => [r.stock_ticker, r]));

    return items.map(item => {
      const s = stockBy.get(item.stock_ticker);
      const last = lastBy.get(item.stock_ticker);
      const currentPrice = s && s.current_price > 0 ? s.current_price : last?.close ?? null;
      const prev = s && s.previous_close > 0 ? s.previous_close : null;
      // Plus haut / plus bas : relevés de la séance du jour (+ ouverture et cours actuel),
      // sinon la dernière séance enregistrée.
      const pts = [...(intraday.get(item.stock_ticker) ?? [])];
      if (pts.length && s?.open_price && s.open_date && s.open_date >= todayStart) pts.push(s.open_price);
      if (pts.length && currentPrice) pts.push(currentPrice);
      const fromToday = pts.length > 0;
      const dayHigh = fromToday ? Math.max(...pts) : last && last.high > 0 ? last.high : null;
      const dayLow = fromToday ? Math.min(...pts) : last && last.low > 0 ? last.low : null;
      const pnl = item.entry_price && currentPrice ? ((currentPrice - item.entry_price) / item.entry_price) * 100 : null;
      return {
        ...item,
        company_name: s?.company_name ?? null,
        sector: s?.sector ?? null,
        logo_url: s?.logo_url ?? null,
        current_price: currentPrice,
        previous_close: prev,
        change_abs: currentPrice != null && prev != null ? currentPrice - prev : null,
        change_pct: s && Number.isFinite(s.daily_change_percent) ? s.daily_change_percent : null,
        volume: s?.volume ?? last?.volume ?? null,
        day_high: dayHigh,
        day_low: dayLow,
        session_date: fromToday ? todayStart.toISOString().slice(0, 10) : last ? last.date.toISOString().slice(0, 10) : null,
        market_cap: currentPrice && s?.shares_outstanding ? currentPrice * s.shares_outstanding : null,
        pnl_pct: pnl,
      };
    });
  } catch (error) {
    log.error(`❌ Erreur getWatchlistEnriched:`, error);
    throw error;
  }
}

// Remove a stock ticker from a user's watchlist
export async function removeFromWatchlist(userId: string, stockTicker: string): Promise<{ count: number }> {
    try {
        // DeleteMany returns a count of deleted records
        const deleteResult = await prisma.watchlistItem.deleteMany({
            where: {
                userId: userId,
                stock_ticker: stockTicker,
            },
        });
        await removeFromAllLists(userId, stockTicker).catch(err => log.error('removeFromAllLists', err));
        
        if (deleteResult.count === 0) {
           // Optional: You could throw an error if the item wasn't found
           // throw new Error(`Ticker ${stockTicker} non trouvé dans la watchlist.`);
        }

        return deleteResult; // { count: 1 } if successful, { count: 0 } if not found
    } catch (error) {
        log.error(`❌ Erreur lors de la suppression de ${stockTicker} de la watchlist pour ${userId}:`, error);
        throw error;
    }
}