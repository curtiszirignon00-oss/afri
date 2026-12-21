// backend/src/routes/portfolio.routes.ts

import { Router } from 'express';
import { auth } from '../middlewares/auth.middleware';
import { requireEmailVerifiedForWrite } from '../middlewares/emailVerification.middleware';
import { validateTradingHours } from '../middleware/challenge.middleware';
import { tradingLimiter } from '../middleware/rateLimiter';
import {
    getMyPortfolio,
    createMyPortfolio,
    buyStock,
    sellStock,
    getPortfolioHistory,
    getPortfolioTransactions,
    getPortfolioSummary,
    getMyRank,
    listPortfolios,
    createExtraPortfolio,
    renamePortfolio,
    deleteExtraPortfolio
} from '../controllers/portfolio.controller';
import { validateBuyStock, validateSellStock } from '../validation/portfolio.validation';
import { getPerformance, getPerformancePdf } from '../controllers/performance.controller';
import { planPerformance, planPerformancePdf, planSimulatedOrder, planSimulatedPortfolio } from '../middlewares/plan.middleware';

const router = Router();

router.get('/summary', auth, getPortfolioSummary); // Summary for profile display
router.get('/my', auth, getMyPortfolio);
router.post('/my', auth, createMyPortfolio);
router.get('/my/history', auth, getPortfolioHistory);
router.get('/my/rank', auth, getMyRank);
// Trading routes avec rate limiting (30 transactions/min max)
router.post('/my/buy', auth, requireEmailVerifiedForWrite, tradingLimiter, validateTradingHours, validateBuyStock, planSimulatedOrder, buyStock);
router.post('/my/sell', auth, requireEmailVerifiedForWrite, tradingLimiter, validateTradingHours, validateSellStock, planSimulatedOrder, sellStock);
router.get('/my/transactions', auth, getPortfolioTransactions);

// Portefeuilles simulés supplémentaires (formules payantes), avec un montant de départ libre
router.get('/all', auth, listPortfolios);
router.post('/extra', auth, requireEmailVerifiedForWrite, tradingLimiter, planSimulatedPortfolio, createExtraPortfolio);
router.patch('/:id', auth, renamePortfolio);
router.delete('/:id', auth, deleteExtraPortfolio);

// Dividendes et performance face au BRVM Composite ; rapport PDF
router.get('/:id/performance', auth, planPerformance, getPerformance('simulated'));
router.get('/:id/performance.pdf', auth, planPerformancePdf, getPerformancePdf('simulated'));

export default router;
