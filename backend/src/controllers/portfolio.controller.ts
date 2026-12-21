import { log } from '../config/logger';
// backend/src/controllers/portfolio.controller.ts

import { Request, Response, NextFunction } from 'express';
import * as portfolioService from '../services/portfolio.service.prisma';
import * as challengeService from '../services/challenge.service';
import * as leaderboardService from '../services/leaderboard.service';
// Import gamification services
import * as xpService from '../services/xp.service';
import * as streakService from '../services/streak.service';
import * as achievementService from '../services/achievement.service';
import * as weeklyChallengeService from '../services/weekly-challenge.service';
import { prisma } from '../config/database';
import { cacheGet, cacheSet, cacheDelete, portfolioHistoryCacheKey } from '../services/cache.service';
// Audit logging
import { limitsFor } from '../services/entitlements.service';
import { portfolioIncluded, simulatedPortfolioOrder } from '../services/planAllowance.service';
import { writeAuditLog, getClientIp, getUserAgent } from '../services/audit.service';

const OBJECT_ID = /^[a-f0-9]{24}$/;
/** Portefeuille simulé visé par son identifiant ; un identifiant mal formé ne correspond à aucun portefeuille. */
const portfolioIdOf = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' && OBJECT_ID.test(value) ? value : '000000000000000000000000';
};

// --- Portfolio Summary for Profile ---

export async function getPortfolioSummary(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorise' });
    }

    const summary = await portfolioService.getPortfolioSummary(userId);
    if (!summary) {
      return res.status(404).json({ success: false, message: 'Portefeuille non trouve' });
    }

    return res.status(200).json({ success: true, data: summary });
  } catch (error) {
    return next(error);
  }
}

// --- Get/Create Portfolio ---

export async function getMyPortfolio(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    // Support pour le multi-wallet (challenge)
    const walletType = req.query.wallet_type as string | undefined;

    const portfolio = await portfolioService.findPortfolioByUserId(userId, walletType, portfolioIdOf(req.query.portfolio_id));
    if (!portfolio) {
      return res.status(404).json({ message: 'Portefeuille non trouvé' });
    }

    // Titres détenus mais radiés de la cote : absents de la liste /stocks (titres actifs
    // seulement). On joint leur dernier cours pour que la position reste visible et
    // comptée dans la valeur totale, comme dans le classement.
    const heldTickers = ((portfolio as any).positions ?? []).map((p: { stock_ticker: string }) => p.stock_ticker);
    const inactive_stocks = heldTickers.length
      ? await prisma.stock.findMany({
          where: { symbol: { in: heldTickers }, is_active: false },
          select: { id: true, symbol: true, company_name: true, sector: true, logo_url: true, current_price: true, previous_close: true, is_active: true },
        })
      : [];

    return res.status(200).json({ ...portfolio, inactive_stocks });

  } catch (error) {
    return next(error);
  }
}

export async function createMyPortfolio(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const existingPortfolio = await portfolioService.findPortfolioByUserId(userId);
    if (existingPortfolio) {
      return res.status(400).json({ message: 'Un portefeuille existe déjà pour cet utilisateur' });
    }

    // Seul le nom vient de la requête : solde de départ, type de portefeuille et
    // propriétaire sont fixés par le serveur (le portefeuille Concours se crée à
    // l'inscription au challenge, pas ici).
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    const newPortfolio = await portfolioService.createPortfolio(userId, rawName ? { name: rawName } : {});
    return res.status(201).json(newPortfolio);

  } catch (error) {
    return next(error);
  }
}

// --- Buy/Sell Actions ---

export async function buyStock(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const { stockTicker, quantity, walletType, wallet_type, portfolio_id } = req.body;
    const portfolioId = portfolioIdOf(portfolio_id);
    const targetWallet = (walletType || wallet_type || 'SANDBOX') as 'SANDBOX' | 'CONCOURS';

    if (!stockTicker || !quantity || quantity <= 0) {
      return res.status(400).json({ message: 'Données d\'achat invalides (ticker, quantité)' });
    }

    // L'ordre est exécuté au dernier cours du serveur ; le prix envoyé par le client est ignoré
    const result = await portfolioService.buyStock(userId, stockTicker, quantity, targetWallet, portfolioId);
    await cacheDelete(portfolioHistoryCacheKey(userId, targetWallet, portfolioId));
    const pricePerShare = result.transaction.price_per_share;
    // Un portefeuille supplémentaire est un terrain d'essai : ni XP, ni badges, ni défis
    const isExtra = result.portfolio.wallet_type === 'EXTRA';

    // Si wallet CONCOURS, mettre à jour l'éligibilité (unique ticker count)
    if (targetWallet === 'CONCOURS' && !portfolioId) {
      try {
        await challengeService.validateTransaction(userId, stockTicker);
      } catch (err) {
        log.error('Error validating challenge transaction:', err);
        // Non-blocking - ne pas faire échouer l'achat
      }
    }

    // ========== GAMIFICATION TRIGGERS ==========
    let xpGained = 0;
    let bonusXP = 0;
    let newAchievements: string[] = [];

    if (!isExtra) try {
      // 1. Vérifier si c'est la première transaction de l'utilisateur
      const transactionCount = await prisma.transaction.count({
        where: { portfolio: { userId, wallet_type: { not: 'EXTRA' } } }
      });

      if (transactionCount === 1) {
        // Première transaction! +200 XP bonus
        const firstTradeResult = await xpService.addXPForAction(userId, 'FIRST_TRADE');
        bonusXP = firstTradeResult.xp_added;
      }

      // 2. Ajouter XP pour la transaction (+10 XP)
      const xpResult = await xpService.addXPForAction(userId, 'TRADE');
      xpGained = xpResult.xp_added;

      // 3. Enregistrer activité streak
      await streakService.recordActivity(userId, 'transaction');

      // 4. Mettre à jour progression défis hebdomadaires
      await weeklyChallengeService.updateChallengeProgress(userId, 'trade', 1);

      // 5. Vérifier déblocage de badges trading
      const unlockedAchievements = await achievementService.checkTradingAchievements(userId);
      newAchievements = unlockedAchievements.map(a => a.name);

    } catch (gamificationError) {
      log.error('Erreur gamification (buy stock):', gamificationError);
    }
    // ========== FIN GAMIFICATION ==========

    // Audit log - Achat d'action
    await writeAuditLog({
      userId,
      userEmail: req.user?.email,
      action: 'TRADE_BUY',
      resource: `stock:${stockTicker}`,
      details: `Achat de ${quantity} ${stockTicker} a ${pricePerShare} FCFA`,
      metadata: {
        stockTicker,
        quantity,
        pricePerShare,
        totalCost: quantity * pricePerShare,
        walletType: result.portfolio.wallet_type,
      },
      ip: getClientIp(req),
      userAgent: getUserAgent(req),
    });

    return res.status(200).json({
      ...result,
      gamification: {
        xpGained: xpGained + bonusXP,
        bonusXP: bonusXP > 0 ? { reason: 'Première transaction!', amount: bonusXP } : null,
        newAchievements
      }
    });

  } catch (error: any) {
    log.error("Error in buyStock controller:", error);
    return res.status(400).json({ message: error.message || "Erreur lors de l'achat" });
  }
}

export async function sellStock(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const { stockTicker, quantity, walletType, wallet_type, portfolio_id } = req.body;
    const portfolioId = portfolioIdOf(portfolio_id);
    const targetWallet = (walletType || wallet_type || 'SANDBOX') as 'SANDBOX' | 'CONCOURS';

    if (!stockTicker || !quantity || quantity <= 0) {
      return res.status(400).json({ message: 'Données de vente invalides (ticker, quantité)' });
    }

    // L'ordre est exécuté au dernier cours du serveur ; le prix envoyé par le client est ignoré
    const result = await portfolioService.sellStock(userId, stockTicker, quantity, targetWallet, portfolioId);
    await cacheDelete(portfolioHistoryCacheKey(userId, targetWallet, portfolioId));
    const pricePerShare = result.transaction.price_per_share;
    // Un portefeuille supplémentaire est un terrain d'essai : ni XP, ni badges, ni défis
    const isExtra = result.portfolio.wallet_type === 'EXTRA';

    // ========== GAMIFICATION TRIGGERS ==========
    let xpGained = 0;
    let newAchievements: string[] = [];

    if (!isExtra) try {
      // 1. Ajouter XP pour la transaction (+10 XP)
      const xpResult = await xpService.addXPForAction(userId, 'TRADE');
      xpGained = xpResult.xp_added;

      // 2. Enregistrer activité streak
      await streakService.recordActivity(userId, 'transaction');

      // 3. Mettre à jour progression défis hebdomadaires
      await weeklyChallengeService.updateChallengeProgress(userId, 'trade', 1);

      // 4. Vérifier déblocage de badges trading
      const unlockedAchievements = await achievementService.checkTradingAchievements(userId);
      newAchievements = unlockedAchievements.map(a => a.name);

    } catch (gamificationError) {
      log.error('Erreur gamification (sell stock):', gamificationError);
    }
    // ========== FIN GAMIFICATION ==========

    // Audit log - Vente d'action
    await writeAuditLog({
      userId,
      userEmail: req.user?.email,
      action: 'TRADE_SELL',
      resource: `stock:${stockTicker}`,
      details: `Vente de ${quantity} ${stockTicker} a ${pricePerShare} FCFA`,
      metadata: {
        stockTicker,
        quantity,
        pricePerShare,
        totalValue: quantity * pricePerShare,
        walletType: result.portfolio.wallet_type,
      },
      ip: getClientIp(req),
      userAgent: getUserAgent(req),
    });

    return res.status(200).json({
      ...result,
      gamification: {
        xpGained,
        newAchievements
      }
    });

  } catch (error: any) {
    log.error("Error in sellStock controller:", error);
    return res.status(400).json({ message: error.message || "Erreur lors de la vente" });
  }
}

// --- TODO: Add functions for positions and transactions ---
// export async function getPortfolioPositions(...) {}
// export async function getPortfolioTransactions(...) {}
// Add this function to portfolio.controller.ts

// Controller for GET /api/portfolios/my/rank
export async function getMyRank(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const walletType = (req.query.wallet_type as string) || 'SANDBOX';

    let rankInfo;
    if (walletType === 'CONCOURS') {
      rankInfo = await leaderboardService.getUserRank(userId);
    } else {
      rankInfo = await leaderboardService.getSandboxUserRank(userId);
    }

    return res.status(200).json(rankInfo);
  } catch (error) {
    return next(error);
  }
}

// Controller for GET /api/portfolios/my/history
export async function getPortfolioHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    // Support pour le multi-wallet
    const walletType = req.query.wallet_type as string | undefined;

    // Courbe recalculée au plus une fois par quart d'heure (rythme des relevés de cours) ;
    // le cache est vidé par tout ce qui modifie le portefeuille (invalidatePortfolioHistory).
    const portfolioId = portfolioIdOf(req.query.portfolio_id);
    const cacheKey = portfolioHistoryCacheKey(userId, walletType, portfolioId);
    const cached = await cacheGet<{ date: string; value: number }[]>(cacheKey);
    if (cached && cached.length > 0) return res.status(200).json(cached);

    const historyData = await portfolioService.getPortfolioHistory(userId, walletType, portfolioId);
    // Pas de cache pour une courbe vide (portefeuille pas encore créé, ex. avant l'inscription au challenge)
    if (Array.isArray(historyData) && historyData.length > 0) await cacheSet(cacheKey, historyData, 900);
    return res.status(200).json(historyData);

  } catch (error) {
    return next(error);
  }
}
export async function getPortfolioTransactions(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    // Support pour le multi-wallet
    const walletType = req.query.wallet_type as string | undefined;

    // Find the portfolio first to get its ID
    const portfolio = await portfolioService.findPortfolioByUserId(userId, walletType, portfolioIdOf(req.query.portfolio_id));
    if (!portfolio) {
      return res.status(404).json({ message: 'Portefeuille non trouvé' });
    }

    // Fetch transactions using the portfolio ID
    const transactions = await portfolioService.getTransactionsByPortfolioId(portfolio.id);
    return res.status(200).json(transactions);

  } catch (error) {
    return next(error);
  }
}

// ─── Portefeuilles simulés multiples ─────────────────────────────────────────

const cleanName = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 60) : '');

/** GET /api/portfolios/all — portefeuilles simulés + nombre permis par la formule. */
export async function listPortfolios(req: Request, res: Response, next: NextFunction) {
  try {
    const [portfolios, limits, order] = await Promise.all([
      portfolioService.listSimulatedPortfolios(req.user!.id),
      limitsFor(req.user),
      simulatedPortfolioOrder(req.user!.id),
    ]);
    // Au-delà de la formule (fin d'abonnement) : consultable, mais plus d'ordres
    const withLock = portfolios.map(p => ({ ...p, locked: !portfolioIncluded(order.indexOf(p.id), limits.simulatedPortfolios) }));
    return res.status(200).json({ portfolios: withLock, max: limits.simulatedPortfolios, customAmount: limits.simulatedCustomAmount });
  } catch (error) {
    return next(error);
  }
}

/** POST /api/portfolios/extra { name, amount } — la formule est vérifiée par planSimulatedPortfolio. */
export async function createExtraPortfolio(req: Request, res: Response, next: NextFunction) {
  try {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ message: 'Donnez un nom à ce portefeuille.' });
    const amount = portfolioService.customAmount(req.body?.amount);
    if (amount === null) {
      return res.status(400).json({ message: 'Le montant de départ doit être compris entre 10 000 et 1 000 000 000 FCFA.' });
    }
    return res.status(201).json(await portfolioService.createExtraPortfolio(req.user!.id, name, amount));
  } catch (error) {
    return next(error);
  }
}

export async function renamePortfolio(req: Request, res: Response, next: NextFunction) {
  try {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ message: 'Donnez un nom à ce portefeuille.' });
    const done = OBJECT_ID.test(String(req.params.id)) && await portfolioService.renamePortfolio(req.user!.id, String(req.params.id), name);
    return done ? res.status(200).json({ name }) : res.status(404).json({ message: 'Portefeuille introuvable.' });
  } catch (error) {
    return next(error);
  }
}

export async function deleteExtraPortfolio(req: Request, res: Response, next: NextFunction) {
  try {
    const id = String(req.params.id);
    const done = OBJECT_ID.test(id) && await portfolioService.deleteExtraPortfolio(req.user!.id, id);
    if (!done) return res.status(404).json({ message: 'Portefeuille introuvable. Le portefeuille principal ne peut pas être supprimé.' });
    await cacheDelete(portfolioHistoryCacheKey(req.user!.id, undefined, id));
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}
