import { log } from '../config/logger';
// backend/src/services/portfolio.service.prisma.ts

import prisma from '../config/prisma';
import { adjustHistoryRows } from './splitAdjust.service';
import { invalidatePortfolioHistory } from './cache.service';
import { isBRVMTradingDay } from '../config/brvmMarket';
import { Portfolio, Position, Transaction } from '@prisma/client';

// --- Find/Create Portfolio (Keep existing functions) ---

/**
 * Choisit un portefeuille parmi ceux de l'utilisateur (triés du plus ancien au plus récent).
 *  - portfolioId : portefeuille simulé précis. Jamais celui du Concours, qui a ses propres horaires
 *    d'ordre : l'atteindre par son identifiant contournerait ces contrôles.
 *  - CONCOURS : le portefeuille du challenge.
 *  - sinon : le portefeuille principal ; les portefeuilles EXTRA ne s'ouvrent que par identifiant.
 */
export function pickPortfolio<T extends { id: string; wallet_type: string }>(all: T[], walletType?: string, portfolioId?: string | null): T | null {
  if (portfolioId) return all.find(p => p.id === portfolioId && p.wallet_type !== 'CONCOURS') ?? null;
  if (walletType === 'CONCOURS') return all.find(p => p.wallet_type === 'CONCOURS') ?? null;
  return all.find(p => p.wallet_type !== 'CONCOURS' && p.wallet_type !== 'EXTRA') ?? null;
}

export async function findPortfolioByUserId(userId: string, walletType?: string, portfolioId?: string | null) {
  try {
    const all = await prisma.portfolio.findMany({
      where: { userId },
      include: { positions: true },
      orderBy: { created_at: 'asc' } // Le plus ancien d'abord
    });
    return pickPortfolio(all, walletType, portfolioId);
  } catch (error) {
    log.error('Error finding portfolio by user ID:', error);
    throw error;
  }
}

export async function createPortfolio(userId: string, data: Partial<Portfolio> = {}): Promise<Portfolio> {
  try {
    const portfolioData = {
      userId: userId,
      name: data.name || 'Mon Portefeuille Virtuel',
      initial_balance: data.initial_balance || 1000000,
      cash_balance: data.initial_balance || 1000000,
      is_virtual: data.is_virtual ?? true,
      ...data,
    };
    const newPortfolio = await prisma.portfolio.create({ data: portfolioData });
    await invalidatePortfolioHistory(userId);
    return newPortfolio;
  } catch (error) {
    log.error('Error creating portfolio:', error);
    throw error;
  }
}

// --- Statut de cotation ---

type TxClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Refuse tout ordre sur un titre radié (is_active = false) ou suspendu par la BRVM,
 * et renvoie le cours d'exécution : le dernier cours connu du serveur. Le prix envoyé
 * par le navigateur n'est jamais utilisé (il pourrait être périmé ou falsifié).
 */
async function assertTradable(tx: TxClient, stockTicker: string): Promise<number> {
  const stock = await tx.stock.findUnique({
    where: { symbol: stockTicker },
    select: { is_active: true, trading_suspended_at: true, current_price: true },
  });
  if (!stock) {
    throw new Error(`Titre ${stockTicker} introuvable.`);
  }
  if (!stock.is_active) {
    throw new Error(`${stockTicker} n'est plus coté à la BRVM : aucun ordre n'est possible.`);
  }
  if (stock.trading_suspended_at) {
    throw new Error(`La cotation de ${stockTicker} est suspendue par la BRVM : les ordres sont bloqués jusqu'à sa reprise.`);
  }
  if (!(stock.current_price > 0)) {
    throw new Error(`Aucun cours disponible pour ${stockTicker} : l'ordre ne peut pas être exécuté.`);
  }
  return stock.current_price;
}

/** Jour de la semaine en GMT (heure de la BRVM), indépendant du fuseau de la machine. */
function executionDayInfo(now: Date = new Date()): { executionDay: string; wasWeekend: boolean } {
  const dayNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  const day = now.getUTCDay();
  return { executionDay: dayNames[day], wasWeekend: day === 0 || day === 6 };
}

// --- Buy Stock Logic ---

export async function buyStock(
  userId: string,
  stockTicker: string,
  quantity: number,
  walletType: 'SANDBOX' | 'CONCOURS' = 'SANDBOX',
  portfolioId?: string | null,
): Promise<{ portfolio: Portfolio, transaction: Transaction }> {
  // We use Prisma Transaction to ensure all database operations succeed or fail together
  return prisma.$transaction(async (tx) => {
    const pricePerShare = await assertTradable(tx, stockTicker);

    // 1. Get all user portfolios, sorted by creation date (oldest first)
    const allPortfolios = await tx.portfolio.findMany({
      where: { userId: userId },
      include: { positions: true },
      orderBy: { created_at: 'asc' } // Le plus ancien d'abord
    });

    const portfolio = pickPortfolio<Portfolio & { positions: Position[] }>(allPortfolios, walletType, portfolioId);

    if (!portfolio) {
      throw new Error(`Portefeuille ${walletType} non trouvé pour cet utilisateur.`);
    }

    // 2. Calculate total cost and check funds
    const totalCost = quantity * pricePerShare;
    if (portfolio.cash_balance < totalCost) {
      throw new Error("Fonds insuffisants pour effectuer cet achat.");
    }

    // 3. Update Portfolio cash balance
    const updatedPortfolio = await tx.portfolio.update({
      where: { id: portfolio.id },
      data: {
        cash_balance: portfolio.cash_balance - totalCost,
      },
    });

    // 4. Find or create the Position for this stock
    let position = portfolio.positions.find(p => p.stock_ticker === stockTicker);

    if (position) {
      // Update existing position
      const currentTotalValue = position.average_buy_price * position.quantity;
      const newTotalQuantity = position.quantity + quantity;
      const newAveragePrice = (currentTotalValue + totalCost) / newTotalQuantity;

      position = await tx.position.update({
        where: { id: position.id },
        data: {
          quantity: newTotalQuantity,
          average_buy_price: newAveragePrice,
        },
      });
    } else {
      // Create new position
      position = await tx.position.create({
        data: {
          portfolioId: portfolio.id,
          stock_ticker: stockTicker,
          quantity: quantity,
          average_buy_price: pricePerShare,
        },
      });
    }

    // 5. Create Transaction record with Challenge metadata
    const { executionDay, wasWeekend } = executionDayInfo();

    const transaction = await tx.transaction.create({
      data: {
        portfolioId: portfolio.id,
        stock_ticker: stockTicker,
        type: 'BUY',
        quantity: quantity,
        price_per_share: pricePerShare,
        execution_day: executionDay,
        was_weekend: wasWeekend,
      },
    });

    // Return updated portfolio data (with new balance) and the transaction details
    // Note: The position update is implicitly included in the transaction's success
    return { portfolio: updatedPortfolio, transaction };
  }); // End of Prisma Transaction
}

// --- Sell Stock Logic ---

export async function sellStock(
  userId: string,
  stockTicker: string,
  quantity: number,
  walletType: 'SANDBOX' | 'CONCOURS' = 'SANDBOX',
  portfolioId?: string | null,
): Promise<{ portfolio: Portfolio, transaction: Transaction }> {
  return prisma.$transaction(async (tx) => {
    const pricePerShare = await assertTradable(tx, stockTicker);

    // 1. Get all user portfolios, sorted by creation date (oldest first)
    const allPortfolios = await tx.portfolio.findMany({
      where: { userId: userId },
      include: { positions: { where: { stock_ticker: stockTicker } } },
      orderBy: { created_at: 'asc' } // Le plus ancien d'abord
    });

    const portfolio = pickPortfolio<Portfolio & { positions: Position[] }>(allPortfolios, walletType, portfolioId);

    if (!portfolio) {
      throw new Error(`Portefeuille ${walletType} non trouvé.`);
    }

    const position = portfolio.positions[0]; // Get the first (and only) position returned

    if (!position) {
      throw new Error(`Position non trouvée pour ${stockTicker} dans ce portefeuille.`);
    }

    // 2. Check if user has enough shares
    if (position.quantity < quantity) {
      throw new Error(`Quantité insuffisante. Vous n'avez que ${position.quantity} actions de ${stockTicker}.`);
    }

    // 3. Calculate revenue and update portfolio cash balance
    const totalRevenue = quantity * pricePerShare;
    const updatedPortfolio = await tx.portfolio.update({
      where: { id: portfolio.id },
      data: {
        cash_balance: portfolio.cash_balance + totalRevenue,
      },
    });

    // 4. Update or Delete Position
    const newQuantity = position.quantity - quantity;
    if (newQuantity === 0) {
      // Delete the position if quantity becomes zero
      await tx.position.delete({
        where: { id: position.id },
      });
    } else {
      // Update the position quantity (average buy price doesn't change on sell)
      await tx.position.update({
        where: { id: position.id },
        data: {
          quantity: newQuantity,
        },
      });
    }

    // 5. Create Transaction record with Challenge metadata
    const { executionDay, wasWeekend } = executionDayInfo();

    const transaction = await tx.transaction.create({
      data: {
        portfolioId: portfolio.id,
        stock_ticker: stockTicker,
        type: 'SELL',
        quantity: quantity,
        price_per_share: pricePerShare,
        execution_day: executionDay,
        was_weekend: wasWeekend,
      },
    });

    return { portfolio: updatedPortfolio, transaction };
  }); // End of Prisma Transaction
}

// --- Functions for getting positions/transactions (Add later if needed) ---
// export async function getPositionsByPortfolioId(...) {}
// export async function getTransactionsByPortfolioId(...) {}
// Add this function to portfolio.service.prisma.ts

// Function to get real portfolio history (cash + stock positions value)
export async function getPortfolioHistory(userId: string, walletType?: string, portfolioId?: string | null): Promise<{ date: string; value: number }[]> {
  try {
    const targetWalletType = walletType || 'SANDBOX';
    log.debug(`📊 [HISTORY] Getting history for userId=${userId}, walletType=${targetWalletType}`);

    // 1. Find the user's portfolio with all necessary data using the wallet-aware function
    const portfolio = await findPortfolioByUserId(userId, walletType, portfolioId);

    if (!portfolio) {
      log.debug(`📊 [HISTORY] No portfolio found for ${targetWalletType}`);
      return []; // No portfolio, no history
    }

    log.debug(`📊 [HISTORY] Found portfolio: id=${portfolio.id}, wallet_type=${portfolio.wallet_type}`);

    // 2. Get transactions for this specific portfolio
    const transactions = await prisma.transaction.findMany({
      where: { portfolioId: portfolio.id },
      orderBy: { created_at: 'asc' },
      select: {
        stock_ticker: true,
        type: true,
        quantity: true,
        price_per_share: true,
        created_at: true
      }
    });

    log.debug(`📊 [HISTORY] Found ${transactions.length} transactions for portfolio ${portfolio.id} (${targetWalletType})`);

    // 3. Si le portefeuille n'a aucune transaction, générer un historique plat
    // (initial_balance chaque jour) de la création jusqu'à aujourd'hui.
    // On ne retourne pas seulement le point de création car le frontend a besoin
    // d'un point pour aujourd'hui afin de calculer la variation journalière sans
    // inclure les bonus XP/récompenses (qui ne sont pas des transactions).
    if (!transactions || transactions.length === 0) {
      const createdDate = portfolio.created_at || new Date();
      const history: { date: string; value: number }[] = [];
      const cur = new Date(createdDate);
      cur.setUTCHours(0, 0, 0, 0);
      const todayUTC = new Date();
      todayUTC.setUTCHours(0, 0, 0, 0);
      const firstTime = cur.getTime();
      while (cur <= todayUTC) {
        // Un point par séance, plus le jour de création et aujourd'hui
        if (cur.getTime() === firstTime || cur.getTime() === todayUTC.getTime() || isBRVMTradingDay(cur)) {
          history.push({ date: cur.toISOString().split('T')[0], value: portfolio.initial_balance });
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      return history;
    }

    // 4. Plage de dates en GMT : du jour de création à aujourd'hui
    const dayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const startDay = dayStart(portfolio.created_at || new Date());
    const today = dayStart(new Date());

    // 5. Clôtures de tous les titres échangés, ajustées aux fractionnements (les
    // transactions antérieures à un split sont enregistrées dans la base post-split).
    // On remonte 30 jours avant la création pour disposer d'une clôture dès le premier jour.
    const tickers = Array.from(new Set(transactions.map(tx => tx.stock_ticker)));
    const allStockHistory = await adjustHistoryRows(await prisma.stockHistory.findMany({
      where: {
        stock_ticker: { in: tickers },
        date: { gte: new Date(startDay.getTime() - 30 * 86_400_000), lte: new Date(today.getTime() + 86_399_999) }
      },
      select: { stock_ticker: true, date: true, close: true },
      orderBy: { date: 'asc' }
    }));

    // 6. Par titre : clôtures triées par date, lues une seule fois grâce à un curseur
    const closesByTicker = new Map<string, { day: string; close: number }[]>();
    for (const h of allStockHistory) {
      if (!(h.close > 0)) continue;
      const list = closesByTicker.get(h.stock_ticker) ?? [];
      list.push({ day: h.date.toISOString().slice(0, 10), close: h.close });
      closesByTicker.set(h.stock_ticker, list);
    }
    const cursor = new Map<string, number>();      // prochaine clôture non encore lue
    const lastClose = new Map<string, number>();   // dernière clôture connue à la date courante
    const lastTradePrice = new Map<string, number>(); // dernier prix d'exécution de l'utilisateur

    // 7. Cours actuels : dernier recours pour un titre sans aucune clôture ni transaction
    const currentPrices = new Map<string, number>();
    const stocks = await prisma.stock.findMany({
      where: { symbol: { in: tickers } },
      select: { symbol: true, current_price: true }
    });
    for (const stock of stocks) currentPrices.set(stock.symbol, stock.current_price);

    // 8. Un point par séance (lundi–vendredi hors fériés), plus le jour de création et
    // aujourd'hui. Les ordres passés un jour sans cotation sont pris en compte au point suivant.
    const historyMap = new Map<string, number>();
    const quantities = new Map<string, number>();
    let cashBalance = portfolio.initial_balance;
    let transactionIndex = 0;

    for (let t = startDay.getTime(); t <= today.getTime(); t += 86_400_000) {
      const day = new Date(t);
      const isFirst = t === startDay.getTime();
      const isLast = t === today.getTime();
      if (!isFirst && !isLast && !isBRVMTradingDay(day)) continue;

      const dateStr = day.toISOString().slice(0, 10);
      const dayEnd = t + 86_399_999;

      // 8.1 Transactions jusqu'à la fin de ce jour
      while (transactionIndex < transactions.length) {
        const tx = transactions[transactionIndex];
        const txTime = tx.created_at ? new Date(tx.created_at).getTime() : null;
        if (txTime === null || txTime > dayEnd) break;

        const amount = tx.quantity * tx.price_per_share;
        const held = quantities.get(tx.stock_ticker) ?? 0;
        if (tx.type === 'BUY') {
          cashBalance -= amount;
          quantities.set(tx.stock_ticker, held + tx.quantity);
        } else if (tx.type === 'SELL') {
          cashBalance += amount;
          const left = held - tx.quantity;
          if (left > 0) quantities.set(tx.stock_ticker, left); else quantities.delete(tx.stock_ticker);
        }
        lastTradePrice.set(tx.stock_ticker, tx.price_per_share);
        transactionIndex++;
      }

      // 8.2 Valeur des positions : dernière clôture connue à cette date, sans limite
      // d'ancienneté (un trou d'historique ne fait plus basculer sur le cours du jour) ;
      // à défaut le dernier prix d'exécution, puis le cours actuel.
      let stocksValue = 0;
      for (const [ticker, quantity] of quantities) {
        const closes = closesByTicker.get(ticker);
        if (closes) {
          let c = cursor.get(ticker) ?? 0;
          while (c < closes.length && closes[c].day <= dateStr) {
            lastClose.set(ticker, closes[c].close);
            c++;
          }
          cursor.set(ticker, c);
        }
        const price = lastClose.get(ticker) ?? lastTradePrice.get(ticker) ?? currentPrices.get(ticker) ?? 0;
        stocksValue += quantity * price;
      }

      historyMap.set(dateStr, cashBalance + stocksValue);
    }

    // 11. Convertir la map en array et trier par date
    const historyData = Array.from(historyMap.entries())
      .map(([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return historyData;

  } catch (error) {
    log.error(`❌ Erreur lors de la récupération de l'historique pour l'utilisateur ${userId}:`, error);
    throw error;
  }
}
export async function getTransactionsByPortfolioId(portfolioId: string): Promise<Transaction[]> {
  try {
    const transactions = await prisma.transaction.findMany({
      where: {
        portfolioId: portfolioId,
      },
      orderBy: {
        created_at: 'desc', // Latest transactions first
      },
    });
    return transactions;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des transactions pour le portefeuille ${portfolioId}:`, error);
    throw error;
  }
}

/**
 * Get portfolio summary for profile display
 */
export async function getPortfolioSummary(userId: string) {
  try {
    // Même portefeuille que le tableau de bord : le bac à sable, jamais le Concours
    const portfolio = await findPortfolioByUserId(userId, 'SANDBOX');

    if (!portfolio) {
      return null;
    }

    // Type cast needed due to Prisma inference limitation with findFirst + include
    const positions = (portfolio as Record<string, unknown>).positions as Array<{
      id: string;
      stock_ticker: string;
      quantity: number;
      average_buy_price: number;
      portfolioId: string;
    }>;

    // Récupérer les prix actuels des stocks en position
    const tickers = positions.map(p => p.stock_ticker);
    const stocks = tickers.length > 0
      ? await prisma.stock.findMany({
          where: { symbol: { in: tickers } },
          select: { symbol: true, company_name: true, current_price: true },
        })
      : [];
    const stockMap = new Map(stocks.map(s => [s.symbol, s]));

    // Calculate positions value
    let positionsValue = 0;
    const positionsDetails: Array<{
      ticker: string;
      name: string;
      quantity: number;
      avgPrice: number;
      currentPrice: number;
      value: number;
      gainLoss: number;
      gainLossPercent: number;
    }> = [];

    for (const position of positions) {
      const stock = stockMap.get(position.stock_ticker);
      const currentPrice = stock?.current_price || position.average_buy_price;
      const positionValue = position.quantity * currentPrice;
      const costBasis = position.quantity * position.average_buy_price;
      const positionGainLoss = positionValue - costBasis;
      const positionGainLossPercent = costBasis > 0 ? ((positionValue - costBasis) / costBasis) * 100 : 0;

      positionsValue += positionValue;

      positionsDetails.push({
        ticker: position.stock_ticker,
        name: stock?.company_name || position.stock_ticker,
        quantity: position.quantity,
        avgPrice: position.average_buy_price,
        currentPrice: currentPrice,
        value: positionValue,
        gainLoss: positionGainLoss,
        gainLossPercent: positionGainLossPercent,
      });
    }

    const totalValue = portfolio.cash_balance + positionsValue;
    // Montant investi = prix de revient des positions ouvertes (et non le capital de départ
    // moins les espèces, faux dès qu'une vente a dégagé un gain ou une perte)
    const investedValue = positionsDetails.reduce((sum, p) => sum + p.quantity * p.avgPrice, 0);
    const totalGainLoss = totalValue - portfolio.initial_balance;
    const totalGainLossPercent = portfolio.initial_balance > 0
      ? ((totalValue - portfolio.initial_balance) / portfolio.initial_balance) * 100
      : 0;

    return {
      id: portfolio.id,
      name: portfolio.name,
      totalValue,
      cashBalance: portfolio.cash_balance,
      positionsValue,
      investedValue,
      initialBalance: portfolio.initial_balance,
      gainLoss: totalGainLoss,
      gainLossPercent: totalGainLossPercent,
      positionsCount: positionsDetails.length,
      positions: positionsDetails.sort((a, b) => b.value - a.value),
      topPerformers: positionsDetails
        .filter(p => p.gainLossPercent > 0)
        .sort((a, b) => b.gainLossPercent - a.gainLossPercent)
        .slice(0, 3),
      topLosers: positionsDetails
        .filter(p => p.gainLossPercent < 0)
        .sort((a, b) => a.gainLossPercent - b.gainLossPercent)
        .slice(0, 3),
    };
  } catch (error) {
    log.error(`Error getting portfolio summary for user ${userId}:`, error);
    throw error;
  }
}

// ─── Portefeuilles simulés multiples (formules Investisseur et Pro) ──────────

export const MIN_CUSTOM_AMOUNT = 10_000;
export const MAX_CUSTOM_AMOUNT = 1_000_000_000;
export const DEFAULT_AMOUNT = 1_000_000;

/** Portefeuilles simulés de l'utilisateur (principal + supplémentaires, hors Concours), valorisés. */
export async function listSimulatedPortfolios(userId: string) {
  const all = await prisma.portfolio.findMany({
    where: { userId, wallet_type: { not: 'CONCOURS' } },
    include: { positions: { where: { quantity: { gt: 0 } } } },
    orderBy: { created_at: 'asc' },
  });
  const main = pickPortfolio(all);
  const shown = all.filter(p => p.id === main?.id || p.wallet_type === 'EXTRA');
  const tickers = [...new Set(shown.flatMap(p => p.positions.map(x => x.stock_ticker)))];
  const stocks = tickers.length
    ? await prisma.stock.findMany({ where: { symbol: { in: tickers } }, select: { symbol: true, current_price: true } })
    : [];
  const priceOf = new Map(stocks.map(s => [s.symbol, s.current_price]));
  return shown.map(p => {
    const securities = p.positions.reduce((sum, x) => sum + x.quantity * (priceOf.get(x.stock_ticker) || x.average_buy_price), 0);
    const totalValue = p.cash_balance + securities;
    return {
      id: p.id,
      name: p.name,
      isMain: p.id === main?.id,
      createdAt: p.created_at,
      initialBalance: p.initial_balance,
      cashBalance: p.cash_balance,
      totalValue,
      gainLossPercent: p.initial_balance > 0 ? ((totalValue - p.initial_balance) / p.initial_balance) * 100 : 0,
      positionsCount: p.positions.length,
    };
  });
}

/** Montant de départ d'un portefeuille supplémentaire ; null si hors bornes. */
export function customAmount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return DEFAULT_AMOUNT;
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= MIN_CUSTOM_AMOUNT && n <= MAX_CUSTOM_AMOUNT ? n : null;
}

export async function createExtraPortfolio(userId: string, name: string, amount: number) {
  return prisma.portfolio.create({
    data: { userId, name, initial_balance: amount, cash_balance: amount, is_virtual: true, wallet_type: 'EXTRA' },
  });
}

export async function renamePortfolio(userId: string, id: string, name: string): Promise<boolean> {
  const { count } = await prisma.portfolio.updateMany({ where: { id, userId, wallet_type: { not: 'CONCOURS' } }, data: { name } });
  return count > 0;
}

/** Seuls les portefeuilles supplémentaires se suppriment : le principal porte l'historique du compte. */
export async function deleteExtraPortfolio(userId: string, id: string): Promise<boolean> {
  const own = await prisma.portfolio.findFirst({ where: { id, userId, wallet_type: 'EXTRA' }, select: { id: true } });
  if (!own) return false;
  await prisma.$transaction([
    prisma.transaction.deleteMany({ where: { portfolioId: id } }),
    prisma.position.deleteMany({ where: { portfolioId: id } }),
    prisma.portfolioSnapshot.deleteMany({ where: { portfolioId: id } }),
    prisma.portfolio.delete({ where: { id } }),
  ]);
  return true;
}
