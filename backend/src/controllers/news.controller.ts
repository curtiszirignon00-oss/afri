// backend/src/controllers/news.controller.ts
import { Request, Response, NextFunction } from 'express';
import * as newsService from '../services/news.service.prisma';

export async function getLatestArticle(req: Request, res: Response, next: NextFunction) {
  try {
    const article = await newsService.getLatestNewsArticle();
    if (!article) return res.status(404).json({ message: "Aucun article trouvé." });
    return res.status(200).json(article);
  } catch (error) {
    return next(error);
  }
}

export async function getRecentArticles(req: Request, res: Response, next: NextFunction) {
  try {
    const limit    = Math.min(parseInt(String(req.query.limit ?? '8'), 10) || 8, 50);
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const ticker   = typeof req.query.ticker === 'string' ? req.query.ticker : undefined;
    // ?light=1 : version liste (sans texte intégral), mise en cache
    const light = req.query.light === '1' || req.query.light === 'true';
    const articles = light
      ? await newsService.getRecentNewsLight(limit, category, ticker)
      : await newsService.getRecentNews(limit, category, ticker);
    return res.status(200).json(articles);
  } catch (error) {
    return next(error);
  }
}

export async function getArticleBySlug(req: Request, res: Response, next: NextFunction) {
  try {
    const { slug } = req.params;
    const article = await newsService.getNewsBySlug(slug, (req as any).user ?? null);
    if (!article) return res.status(404).json({ message: 'Article introuvable.' });
    // Réponse différente selon le lecteur : jamais gardée dans un cache partagé
    if (article.note) res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(article);
  } catch (error) {
    return next(error);
  }
}