// backend/src/controllers/watchlist.controller.ts

import { Request, Response, NextFunction } from 'express';
import * as watchlistService from '../services/watchlist.service.prisma';
import { getWatchlistScores } from '../services/watchlist.scores';
import * as xpService from '../services/xp.service';
import * as listsService from '../services/watchlistLists.service';
import { watchlistAllowance } from '../services/planAllowance.service';
import prisma from '../config/prisma';

/** Erreur « métier » (status posé par le service) → réponse JSON, sinon middleware d'erreur. */
function sendError(res: Response, next: NextFunction, error: any) {
  if (error?.status) return res.status(error.status).json({ message: error.message });
  return next(error);
}

// ── Listes (onglets) ─────────────────────────────────────────────────────────
// GET /api/watchlist/lists
export async function getMyLists(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    const [lists, allowance] = await Promise.all([listsService.getLists(userId), watchlistAllowance(userId)]);
    // Au-delà de la formule : listes et titres gardés en base, mais pas affichés
    const shown = allowance.listLimit === null ? lists : lists.slice(0, Math.max(1, allowance.listLimit));
    return res.status(200).json(shown.map(l => ({ ...l, entries: l.entries.filter(e => e.type !== 'stock' || allowance.kept.has(e.ticker)) })));
  } catch (error) { return sendError(res, next, error); }
}

// GET /api/watchlist/my/allowance — ce que la formule garde actif, et ce qui est en pause
export async function getMyAllowance(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    const [allowance, listCount] = await Promise.all([
      watchlistAllowance(userId),
      prisma.watchlist.count({ where: { userId } }),
    ]);
    const hiddenLists = allowance.listLimit === null ? 0 : Math.max(0, listCount - Math.max(1, allowance.listLimit));
    return res.status(200).json({ limit: allowance.limit, listLimit: allowance.listLimit, paused: allowance.paused, hiddenLists });
  } catch (error) { return next(error); }
}

// POST /api/watchlist/lists { name }
export async function createMyList(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    return res.status(201).json(await listsService.createList(userId, req.body.name));
  } catch (error) { return sendError(res, next, error); }
}

// PATCH /api/watchlist/lists/:id { name?, entries?, position? }
export async function updateMyList(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    const { name, entries, position } = req.body;
    return res.status(200).json(await listsService.updateList(userId, req.params.id, { name, entries, position }));
  } catch (error) { return sendError(res, next, error); }
}

// DELETE /api/watchlist/lists/:id
export async function deleteMyList(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    return res.status(200).json(await listsService.deleteList(userId, req.params.id));
  } catch (error) { return sendError(res, next, error); }
}

// POST /api/watchlist/lists/:id/stocks { stockTicker }
export async function addStockToMyList(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    return res.status(200).json(await listsService.addStockToList(userId, req.params.id, req.body.stockTicker));
  } catch (error) { return sendError(res, next, error); }
}

// DELETE /api/watchlist/lists/:id/stocks/:ticker
export async function removeStockFromMyList(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });
    return res.status(200).json(await listsService.removeStockFromList(userId, req.params.id, req.params.ticker));
  } catch (error) { return sendError(res, next, error); }
}

// Controller for GET /api/watchlist/my
export async function getMyWatchlist(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const [watchlistItems, allowance] = await Promise.all([watchlistService.getWatchlistByUserId(userId), watchlistAllowance(userId)]);
    // Tous les titres suivis, ceux au-delà de la formule marqués « en pause »
    return res.status(200).json(watchlistItems.map(i => ({ ...i, paused: !allowance.kept.has(i.stock_ticker) })));

  } catch (error) {
    return next(error);
  }
}

// Controller for POST /api/watchlist/my
export async function addItemToMyWatchlist(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const { stockTicker } = req.body; // Expecting { "stockTicker": "SNTS" } in body
    if (!stockTicker || typeof stockTicker !== 'string') {
        return res.status(400).json({ message: 'Ticker invalide fourni.' });
    }

    // Récupérer le tier d'abonnement de l'utilisateur
    const subscriptionTier = (req.user?.subscriptionTier || 'free') as 'free' | 'premium' | 'pro' | 'max';

    const newItem = await watchlistService.addToWatchlist(userId, stockTicker.toUpperCase(), subscriptionTier);
    return res.status(201).json(newItem); // Return the created/existing item

  } catch (error: any) {
    // Gérer l'erreur de limite atteinte
    if (error.message?.includes('Limite de watchlist atteinte')) {
      return res.status(403).json({ message: error.message });
    }
    return next(error);
  }
}

// Controller for GET /api/watchlist/my/scores
export async function getMyWatchlistScores(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });

    const scores = await getWatchlistScores(userId);
    return res.status(200).json(scores);
  } catch (error) {
    return next(error);
  }
}

// Controller for GET /api/watchlist/my/enriched
export async function getMyWatchlistEnriched(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });

    const enriched = await watchlistService.getWatchlistEnriched(userId);
    return res.status(200).json(enriched);
  } catch (error) {
    return next(error);
  }
}

// Controller for PATCH /api/watchlist/my/:ticker
export async function updateMyWatchlistItem(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Non autorisé' });

    const stockTicker = req.params.ticker;
    const { entry_price, note, tags, flag } = req.body;

    // Fetch current state to detect first-time entry_price set → award XP
    const existing = await watchlistService.getWatchlistItem(userId, stockTicker.toUpperCase());
    const isFirstEntryPrice = entry_price != null && (existing == null || existing.entry_price == null);

    // Clé présente avec null = effacer ; clé absente = ne pas toucher
    const has = (k: string) => Object.prototype.hasOwnProperty.call(req.body, k);
    const updated = await watchlistService.updateWatchlistItem(userId, stockTicker.toUpperCase(), {
      ...(has('entry_price') ? { entry_price: entry_price ?? null } : {}),
      ...(has('note') ? { note: note || null } : {}),
      ...(has('tags') ? { tags: tags ?? [] } : {}),
      ...(has('flag') ? { flag: flag ?? null } : {}),
    });

    // +5 XP for setting an entry price for the first time (Investisseur précis 🎯)
    if (isFirstEntryPrice) {
      try {
        await xpService.addXP(userId, 5, 'watchlist_entry_price', 'Prix d\'entrée défini sur la watchlist — Investisseur précis 🎯');
      } catch { /* XP is non-fatal */ }
    }

    return res.status(200).json(updated);
  } catch (error: any) {
    if (error.message?.includes('non trouvé')) {
      return res.status(404).json({ message: error.message });
    }
    return next(error);
  }
}

// Controller for DELETE /api/watchlist/my/:ticker
export async function removeItemFromMyWatchlist(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Non autorisé' });
    }

    const stockTicker = req.params.ticker; // Get ticker from URL parameter
     if (!stockTicker || typeof stockTicker !== 'string') {
        return res.status(400).json({ message: 'Ticker invalide dans l\'URL.' });
    }

    const result = await watchlistService.removeFromWatchlist(userId, stockTicker.toUpperCase());

    if (result.count === 0) {
        return res.status(404).json({ message: `Ticker ${stockTicker} non trouvé dans la watchlist.` });
    }

    return res.status(204).send(); // 204 No Content for successful deletion

  } catch (error) {
    return next(error);
  }
}