// backend/src/routes/stock.routes.ts

import { Router } from "express";
import {
  getStocks,
  getStock,
  getStockHistory,
  getStockIntraday,
  getStockDividends,
  getStockPublications,
  getStock52Week,
  getStockFundamentals,
  getCompanyInfo,
  getStockNews,
  getShareholders,
  getAnnualFinancials,
  getDetailedStatements,
  exportStatements,
  getComparisonHistory,
  getMarketPeriodChanges,
  getMarketMap,
  getScreenerSeries
} from "../controllers/stock.controller";

import { auth, optionalAuth } from "../middlewares/auth.middleware";
import { planStatementsExport } from "../middlewares/plan.middleware";

const router = Router();

router.get('/', getStocks);                      // Route pour lister toutes les actions
router.get('/comparison-history', getComparisonHistory); // Route pour historique de comparaison
router.get('/period-changes', getMarketPeriodChanges);   // GET /api/stocks/period-changes?period=1W|1M|… (ancien format)
router.get('/market-map', getMarketMap);
router.get('/screener-series', getScreenerSeries);           // GET /api/stocks/screener-series — perfs 1S→1A + mini-courbes (page Marchés)                 // GET /api/stocks/market-map?period=1D|1W|1M|3M|6M|YTD|1Y|3Y|5Y
router.get('/:symbol', getStock);                // Route pour voir une action par son symbole

// ========================================
// NOUVELLES ROUTES POUR STOCK DETAILS
// ========================================
router.get('/:symbol/history', getStockHistory);           // GET /api/stocks/:symbol/history?period=1Y
router.get('/:symbol/dividends', getStockDividends);         // GET /api/stocks/:symbol/dividends?adjusted=false
router.get('/:symbol/publications', getStockPublications);   // GET /api/stocks/:symbol/publications
router.get('/:symbol/intraday', getStockIntraday);         // GET /api/stocks/:symbol/intraday?days=30&interval=1h|15m
router.get('/:symbol/52week', getStock52Week);             // GET /api/stocks/:symbol/52week
router.get('/:symbol/fundamentals', getStockFundamentals); // GET /api/stocks/:symbol/fundamentals
router.get('/:symbol/company', getCompanyInfo);            // GET /api/stocks/:symbol/company
router.get('/:symbol/news', getStockNews);                 // GET /api/stocks/:symbol/news?limit=10
router.get('/:symbol/shareholders', getShareholders);      // GET /api/stocks/:symbol/shareholders
router.get('/:symbol/financials', optionalAuth, getAnnualFinancials);    // GET /api/stocks/:symbol/financials?years=5
router.get('/:symbol/export.xlsx', auth, planStatementsExport, exportStatements);
router.get('/:symbol/statements', optionalAuth, getDetailedStatements);  // GET /api/stocks/:symbol/statements (exercices + arrêtés intra)

export default router;