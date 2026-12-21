// backend/src/routes/real-portfolio.routes.ts
// Portefeuille réel importé. Surface séparée du simulateur (/api/portfolios) :
// pas de contrainte d'horaires de cotation (on saisit du passé), pas d'XP.

import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { auth } from '../middlewares/auth.middleware';
import { requireEmailVerifiedForWrite } from '../middlewares/emailVerification.middleware';
import {
  uploadStatement, parseFile, uploadDocument, extractDocument, mapAndValidate, validate, commit, removeTransaction,
  updateCash, updateSettings, removePortfolio, getDashboard, getTransactions, getHistory,
  getDiscovery, postDiscovery, listPortfolios,
} from '../controllers/real-portfolio.controller';
import { getPerformance, getPerformancePdf } from '../controllers/performance.controller';
import { planPerformance, planPerformancePdf, planRealPortfolio, planRealPortfolioWrite } from '../middlewares/plan.middleware';

const router = Router();

// Validation = requêtes lourdes sur l'historique : 60/min par utilisateur.
const realPortfolioLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req),
  message: { message: 'Trop de requêtes. Réessayez dans une minute.' },
});

// Lecture de document par l'IA (appel facturé) : 15 par heure et par utilisateur.
const extractLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => req.user?.id || ipKeyGenerator(req),
  message: { message: 'Limite de lecture de documents atteinte. Réessayez dans une heure ou utilisez la saisie manuelle.' },
});

router.use(auth);

router.get('/', getDashboard);
router.get('/list', listPortfolios);
router.get('/performance', planPerformance, getPerformance('real'));
router.get('/performance.pdf', planPerformancePdf, getPerformancePdf('real'));
router.get('/transactions', getTransactions);
router.get('/history', getHistory);

// Découverte de la fonctionnalité : état du guide et de l'encart « Nouveau »
router.get('/discovery', getDiscovery);
router.post('/discovery', postDiscovery);

router.post('/parse', realPortfolioLimiter, uploadStatement, parseFile);
router.post('/extract', extractLimiter, uploadDocument, extractDocument);
router.post('/map', realPortfolioLimiter, mapAndValidate);
router.post('/validate', realPortfolioLimiter, validate);

router.post('/commit', realPortfolioLimiter, requireEmailVerifiedForWrite, planRealPortfolio, planRealPortfolioWrite, commit);
router.delete('/transactions/:id', realPortfolioLimiter, requireEmailVerifiedForWrite, planRealPortfolioWrite, removeTransaction);
router.put('/cash', requireEmailVerifiedForWrite, planRealPortfolioWrite, updateCash);
router.patch('/', requireEmailVerifiedForWrite, planRealPortfolioWrite, updateSettings);
router.delete('/', requireEmailVerifiedForWrite, removePortfolio);

export default router;
