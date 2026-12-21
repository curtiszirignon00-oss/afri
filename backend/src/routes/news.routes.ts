// backend/src/routes/news.routes.ts
import { Router } from 'express';
import { getLatestArticle, getRecentArticles, getArticleBySlug } from '../controllers/news.controller';
import { auth, optionalAuth } from '../middlewares/auth.middleware';
import { getInterestPoll, saveInterestVotes, MAX_INTEREST_VOTES } from '../services/news-interest.service';

const router = Router();

router.get('/',       getRecentArticles); // GET /api/news?limit=8&category=...
router.get('/latest', getLatestArticle);  // GET /api/news/latest

// Sondage « Quelle action vous intéresse ? » (barre latérale de /news)
router.get('/interest', optionalAuth, async (req: any, res, next) => {
  try { res.json(await getInterestPoll(req.user?.id ?? null)); } catch (e) { next(e); }
});
router.post('/interest', auth, async (req: any, res, next) => {
  try {
    const tickers = Array.isArray(req.body?.tickers) ? req.body.tickers : [];
    if (tickers.length > MAX_INTEREST_VOTES) return res.status(400).json({ message: `${MAX_INTEREST_VOTES} actions maximum.` });
    const saved = await saveInterestVotes(req.user.id, tickers, req.body?.sessionId);
    res.json({ tickers: saved });
  } catch (e) { next(e); }
});

// optionalAuth : une note de recherche n'est envoyée en entier qu'aux lecteurs qui y ont droit
router.get('/:slug', optionalAuth, getArticleBySlug);  // GET /api/news/:slug — must be last

export default router;