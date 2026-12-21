// backend/src/controllers/stock.controller.ts

import { Response, Request, NextFunction } from "express";
import * as stockService from "../services/stock.service.prisma"; // <-- On utilise le service Prisma
import { parsePagination } from '../utils/pagination.util';
import { getSplitsFor } from '../services/splitAdjust.service';
import { getDividendEvents } from '../services/dividends.service';
import { getResultPublications } from '../services/publications.service';
import { limitsFor } from '../services/entitlements.service';
import { buildStatementsWorkbook } from '../services/statementsExport.service';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';

// Pour la route: GET /api/stocks
export async function getStocks(req: Request, res: Response, next: NextFunction) {
  try {
    // Extract filters from query parameters
    const filters = {
        searchTerm: req.query.search as string | undefined,
        sector: req.query.sector as string | undefined,
        sortBy: req.query.sort as string | undefined,
        // New multi-criteria filters
        minMarketCap: req.query.minMarketCap ? parseFloat(req.query.minMarketCap as string) : undefined,
        maxMarketCap: req.query.maxMarketCap ? parseFloat(req.query.maxMarketCap as string) : undefined,
        minPE: req.query.minPE ? parseFloat(req.query.minPE as string) : undefined,
        maxPE: req.query.maxPE ? parseFloat(req.query.maxPE as string) : undefined,
        minDividend: req.query.minDividend ? parseFloat(req.query.minDividend as string) : undefined,
        maxDividend: req.query.maxDividend ? parseFloat(req.query.maxDividend as string) : undefined,
    };

    const stocks = await stockService.getAllStocks(filters);
    return res.status(200).json(stocks);
  } catch (error) {
    return next(error);
  }
}

// ... getStock (no change needed) ...

// Pour la route: GET /api/stocks/:symbol
export async function getStock(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const stock = await stockService.getStockBySymbol(symbol);

    if (!stock) {
        return res.status(404).json({ message: "Action non trouvée" });
    }
    return res.status(200).json(stock);
  } catch (error) {
    return next(error);
  }
}

// ========================================
// NOUVEAUX CONTRÔLEURS POUR STOCK DETAILS
// ========================================

// Pour la route: GET /api/stocks/:symbol/history?period=1Y
export async function getStockHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const period = (req.query.period as '1D' | '5D' | '1M' | '3M' | '6M' | '1Y' | 'ALL') || '1Y';

    // ?adjusted=false : cours bruts, sans ajustement aux fractionnements
    const adjusted = req.query.adjusted !== 'false';

    const [history, splits] = await Promise.all([
      stockService.getStockHistory(symbol, period, adjusted),
      getSplitsFor(symbol),
    ]);

    return res.status(200).json({
      symbol,
      period,
      adjusted,
      splits,
      data: history
    });
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/intraday?days=30&interval=1h
export async function getStockIntraday(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    // Plafond aligne sur la retention des snapshots (voir purgeOldIntradaySnapshots)
    const days = Math.min(400, Math.max(1, parseInt(req.query.days as string) || 30));
    const interval = req.query.interval === '15m' ? '15m' : '1h';
    const adjusted = req.query.adjusted !== 'false';

    const data = await stockService.getIntradayHourly(symbol, days, interval, adjusted);

    return res.status(200).json({ symbol, days, interval, adjusted, data });
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/dividends?adjusted=false
// Dividendes datés (annonce, détachement, paiement), montants nets après IRVM.
export async function getStockDividends(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    // ?adjusted=false : montants tels que versés, sans ajustement aux fractionnements
    const adjusted = req.query.adjusted !== 'false';
    const [dividends, splits] = await Promise.all([
      getDividendEvents(symbol, adjusted),
      getSplitsFor(symbol),
    ]);
    // Données publiées quelques fois par an : un cache court suffit
    res.set('Cache-Control', 'public, max-age=600');
    return res.status(200).json({ symbol, adjusted, splits, dividends });
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/publications
// Publications de résultats (première publication de chaque période, d'après brvm.org).
export async function getStockPublications(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const publications = await getResultPublications(symbol);
    res.set('Cache-Control', 'public, max-age=600');
    return res.status(200).json({ symbol, publications });
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/52week
export async function getStock52Week(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await stockService.get52WeekHighLow(symbol);
    return res.status(200).json({ symbol, ...data });
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/fundamentals
export async function getStockFundamentals(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const fundamentals = await stockService.getStockFundamentals(symbol);

    if (!fundamentals) {
      return res.status(404).json({ message: "Données fondamentales non disponibles" });
    }

    return res.status(200).json(fundamentals);
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/company
export async function getCompanyInfo(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const companyInfo = await stockService.getCompanyInfo(symbol);

    if (!companyInfo) {
      return res.status(404).json({ message: "Informations sur la compagnie non disponibles" });
    }

    return res.status(200).json(companyInfo);
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/news?limit=10
export async function getStockNews(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const limit = parsePagination(req.query.limit, undefined, 10).limit;

    const news = await stockService.getStockNews(symbol, limit);

    return res.status(200).json(news);
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/shareholders
export async function getShareholders(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const shareholders = await stockService.getShareholders(symbol);

    return res.status(200).json(shareholders);
  } catch (error) {
    return next(error);
  }
}

// Pour la route: GET /api/stocks/:symbol/financials?years=5
export async function getAnnualFinancials(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const asked = Math.min(60, Math.max(1, parseInt(req.query.years as string) || 5));
    const { fundamentalsYears } = await limitsFor(req.user);
    const yearsBack = fundamentalsYears === null ? asked : Math.min(asked, fundamentalsYears);

    const financials = await stockService.getAnnualFinancials(symbol, yearsBack);

    return res.status(200).json({
      symbol,
      years: financials.length,
      /** Profondeur incluse dans la formule ; null = tout l'historique */
      maxYears: fundamentalsYears,
      data: financials
    });
  } catch (error) {
    return next(error);
  }
}
/** GET /api/stocks/:symbol/statements — états détaillés (exercices + arrêtés intra-annuels). */
export async function getDetailedStatements(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const [data, { fundamentalsYears }] = await Promise.all([stockService.getDetailedStatements(symbol), limitsFor(req.user)]);
    // La profondeur d'historique dépend de la formule : pas de cache partagé
    res.setHeader('Cache-Control', 'private, no-cache');
    const { statements, hiddenYears } = stockService.limitStatementYears(data.statements, fundamentalsYears);
    return res.status(200).json({ symbol, isBank: data.isBank, statements, hiddenYears });
  } catch (error) {
    return next(error);
  }
}

/** GET /api/stocks/:symbol/export.xlsx — comptes complets du titre (formule Pro, contrôlée sur la route). */
export async function exportStatements(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const symbol = String(req.params.symbol).toUpperCase();
    const file = await buildStatementsWorkbook(symbol);
    if (!file) return res.status(404).json({ message: 'Aucun compte publié pour ce titre.' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="AfriBourse_${symbol.replace(/[^A-Z0-9]/g, '')}_comptes.xlsx"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file);
  } catch (error) {
    return next(error);
  }
}

export async function getMarketPeriodChanges(req: Request, res: Response, next: NextFunction) {
  try {
    const period = req.query.period ?? '1W';
    if (!stockService.isMarketMapPeriod(period) || period === '1D') {
      return res.status(400).json({ message: `Period must be one of ${stockService.MARKET_MAP_PERIODS.slice(1).join(', ')}` });
    }
    const changes = await stockService.getMarketPeriodChanges(period);
    return res.status(200).json(changes);
  } catch (error) {
    return next(error);
  }
}

export async function getMarketMap(req: Request, res: Response, next: NextFunction) {
  try {
    const period = req.query.period ?? '1D';
    if (!stockService.isMarketMapPeriod(period)) {
      return res.status(400).json({ message: `Period must be one of ${stockService.MARKET_MAP_PERIODS.join(', ')}` });
    }
    const data = await stockService.getMarketMapData(period);
    return res.status(200).json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getScreenerSeries(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await stockService.getScreenerSeries();
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getComparisonHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const symbols = (req.query.symbols as string)?.split(',');
    const period = parseInt(req.query.period as string) || 30;
    if (!symbols || symbols.length === 0) return res.status(400).json({ success: false, message: 'Symbols required' });
    if (![7, 30, 90, 180, 365, 1095, 1825].includes(period)) return res.status(400).json({ success: false, message: 'Invalid period' });
    const history = await stockService.getHistoryForComparison(symbols, period);
    return res.status(200).json({ success: true, data: history });
  } catch (error) {
    return next(error);
  }
}
