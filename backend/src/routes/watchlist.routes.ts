// backend/src/routes/watchlist.routes.ts

import { Router } from 'express';
import { auth } from '../middlewares/auth.middleware'; // Protect all watchlist routes
import { planWatchlistList, planWatchlistStock } from '../middlewares/plan.middleware';
import {
    getMyWatchlist,
    getMyWatchlistEnriched,
    getMyWatchlistScores,
    getMyAllowance,
    addItemToMyWatchlist,
    updateMyWatchlistItem,
    removeItemFromMyWatchlist,
    getMyLists,
    createMyList,
    updateMyList,
    deleteMyList,
    addStockToMyList,
    removeStockFromMyList,
} from '../controllers/watchlist.controller';
import {
    validateAddWatchlistItem, validateUpdateWatchlistItem, validateCreateList, validateUpdateList, validateListStock,
} from '../validation/watchlist.validation';

const router = Router();

// All watchlist routes require authentication
router.use(auth);

router.get('/my', getMyWatchlist);                        // GET /api/watchlist/my
router.get('/my/enriched', getMyWatchlistEnriched);       // GET /api/watchlist/my/enriched
router.get('/my/scores', getMyWatchlistScores);
router.get('/my/allowance', getMyAllowance);                // GET /api/watchlist/my/allowance           // GET /api/watchlist/my/scores
router.post('/my', validateAddWatchlistItem, planWatchlistStock, addItemToMyWatchlist);                  // POST /api/watchlist/my
router.patch('/my/:ticker', validateUpdateWatchlistItem, updateMyWatchlistItem);     // PATCH /api/watchlist/my/SNTS
router.delete('/my/:ticker', removeItemFromMyWatchlist);   // DELETE /api/watchlist/my/SNTS

// Listes nommées (onglets), ordre et sections
router.get('/lists', getMyLists);
router.post('/lists', validateCreateList, planWatchlistList, createMyList);
router.patch('/lists/:id', validateUpdateList, updateMyList);
router.delete('/lists/:id', deleteMyList);
router.post('/lists/:id/stocks', validateListStock, planWatchlistStock, addStockToMyList);
router.delete('/lists/:id/stocks/:ticker', removeStockFromMyList);

export default router;