import { Request, Response } from 'express';
import { prisma } from '../config/database';
import { log } from '../config/logger';

interface AuthRequest extends Request {
  user?: { id: string; email: string; name: string; role?: string };
}

const REVIEW_SOURCES = new Set(['home', 'quiz_passed', 'trade']);

// ── Sollicitation d'avis in-app : règles anti-harcèlement ──────────────────
const PROMPT_TRIGGERS = new Set(['quiz_passed', 'trade']);
const MIN_ACCOUNT_AGE_DAYS = 3;   // jamais pendant la 1re session / les premiers jours
const PROMPT_COOLDOWN_DAYS = 21;  // au plus une sollicitation toutes les 3 semaines
const MAX_DISMISSALS = 3;         // au 3e « Plus tard », on n'insiste plus
const MIN_TRADES = 3;             // trigger « trade » : vraie pratique du simulateur
const MIN_COMPLETED_MODULES = 2;  // trigger « quiz_passed » : au moins 2 modules validés
const DAY_MS = 24 * 60 * 60 * 1000;

/** Vérifie si l'utilisateur peut être sollicité maintenant pour ce déclencheur. */
async function isEligibleForPrompt(userId: string, trigger: string): Promise<boolean> {
  const [user, existingReview, prompt] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { created_at: true, role: true } }),
    prisma.review.findFirst({ where: { userId }, select: { id: true } }),
    prisma.reviewPrompt.findUnique({ where: { userId } }),
  ]);

  if (!user || existingReview) return false;
  if (user.role === 'admin') return false;
  if (!user.created_at || Date.now() - user.created_at.getTime() < MIN_ACCOUNT_AGE_DAYS * DAY_MS) return false;
  if (prompt) {
    if (prompt.dismiss_count >= MAX_DISMISSALS) return false;
    if (prompt.last_shown_at && Date.now() - prompt.last_shown_at.getTime() < PROMPT_COOLDOWN_DAYS * DAY_MS) return false;
  }

  if (trigger === 'trade') {
    const trades = await prisma.transaction.count({ where: { portfolio: { userId } } });
    return trades >= MIN_TRADES;
  }
  if (trigger === 'quiz_passed') {
    const modules = await prisma.learningProgress.count({ where: { userId, is_completed: true } });
    return modules >= MIN_COMPLETED_MODULES;
  }
  return false;
}

/**
 * POST /api/reviews/prompt — Le front signale un moment favorable (quiz réussi, trade).
 * Le serveur décide et réserve la sollicitation (cooldown démarré dès l'affichage,
 * ce qui évite aussi les doublons multi-onglets).
 */
export const requestReviewPrompt = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ success: false, message: 'Non authentifié' });

    const trigger = req.body?.trigger;
    if (typeof trigger !== 'string' || !PROMPT_TRIGGERS.has(trigger)) {
      return res.status(400).json({ success: false, message: 'Déclencheur invalide' });
    }

    if (!(await isEligibleForPrompt(userId, trigger))) {
      return res.status(200).json({ success: true, data: { show: false } });
    }

    await prisma.reviewPrompt.upsert({
      where: { userId },
      create: { userId, shown_count: 1, last_shown_at: new Date(), last_trigger: trigger },
      update: { shown_count: { increment: 1 }, last_shown_at: new Date(), last_trigger: trigger },
    });

    return res.status(200).json({ success: true, data: { show: true } });
  } catch (error) {
    log.error('Erreur requestReviewPrompt:', error);
    // En cas d'erreur, on ne sollicite pas : jamais bloquant pour l'utilisateur
    return res.status(200).json({ success: true, data: { show: false } });
  }
};

/**
 * POST /api/reviews/prompt/dismiss — « Plus tard » / fermeture de la carte.
 */
export const dismissReviewPrompt = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ success: false, message: 'Non authentifié' });

    await prisma.reviewPrompt.upsert({
      where: { userId },
      create: { userId, dismiss_count: 1, last_shown_at: new Date() },
      update: { dismiss_count: { increment: 1 } },
    });
    return res.status(200).json({ success: true });
  } catch (error) {
    log.error('Erreur dismissReviewPrompt:', error);
    return res.status(500).json({ success: false, message: 'Erreur serveur' });
  }
};

/**
 * POST /api/reviews — Soumettre un avis (auth requis)
 */
export const createReview = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ success: false, message: 'Non authentifié' });

    const { rating, text } = req.body;
    const source = typeof req.body.source === 'string' && REVIEW_SOURCES.has(req.body.source) ? req.body.source : 'home';
    // Consentement explicite uniquement depuis la sollicitation in-app ; le bouton
    // de la page d'accueil (« Partagez votre expérience ») reste au statut historique (null).
    const publicConsent: boolean | null =
      typeof req.body.publicConsent === 'boolean' ? req.body.publicConsent : null;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, message: 'Note invalide (1 à 5)' });
    }
    if (!text || text.trim().length === 0) {
      return res.status(400).json({ success: false, message: 'Texte requis' });
    }
    if (text.trim().length > 200) {
      return res.status(400).json({ success: false, message: 'Texte trop long (200 caractères max)' });
    }

    // Un seul avis par utilisateur — upsert
    const existing = await prisma.review.findFirst({ where: { userId } });
    let review;
    if (existing) {
      review = await prisma.review.update({
        where: { id: existing.id },
        data: { rating: parseInt(rating), text: text.trim(), status: 'pending', source, public_consent: publicConsent },
      });
    } else {
      review = await prisma.review.create({
        data: { userId, rating: parseInt(rating), text: text.trim(), source, public_consent: publicConsent },
      });
    }

    return res.status(201).json({ success: true, data: review });
  } catch (error) {
    log.error('Erreur createReview:', error);
    return res.status(500).json({ success: false, message: 'Erreur serveur' });
  }
};

/**
 * GET /api/reviews/published — Avis publiés (public)
 */
export const getPublishedReviews = async (_req: Request, res: Response) => {
  try {
    const rows = await prisma.review.findMany({
      where: { status: 'published' },
      select: {
        id: true,
        rating: true,
        text: true,
        created_at: true,
        public_consent: true,
        user: { select: { name: true, lastname: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });

    // Filet de sécurité : jamais d'avis privé, et nom réduit à « Prénom I. »
    const reviews = rows
      .filter((r) => r.public_consent !== false)
      .map(({ public_consent: _c, user, ...r }) => ({
        ...r,
        user: {
          name: user?.name ?? '',
          lastname: user?.lastname ? `${user.lastname.trim().charAt(0).toUpperCase()}.` : '',
        },
      }));

    const total = reviews.length;
    const avgRating =
      total > 0
        ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / total) * 10) / 10
        : 0;

    return res.status(200).json({ success: true, data: { reviews, total, avgRating } });
  } catch (error) {
    log.error('Erreur getPublishedReviews:', error);
    return res.status(500).json({ success: false, message: 'Erreur serveur' });
  }
};

/**
 * GET /api/reviews — Tous les avis (admin)
 */
export const getAllReviews = async (req: AuthRequest, res: Response) => {
  try {
    const admin = await prisma.user.findUnique({
      where: { id: req.user?.id },
      select: { role: true },
    });
    if (!admin || admin.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin uniquement' });
    }

    const status = (req.query.status as string) || 'pending';
    const reviews = await prisma.review.findMany({
      where: status === 'all' ? {} : { status },
      select: {
        id: true,
        rating: true,
        text: true,
        status: true,
        source: true,
        public_consent: true,
        created_at: true,
        user: { select: { id: true, name: true, lastname: true, email: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    return res.status(200).json({ success: true, data: reviews });
  } catch (error) {
    log.error('Erreur getAllReviews:', error);
    return res.status(500).json({ success: false, message: 'Erreur serveur' });
  }
};

/**
 * PATCH /api/reviews/:id/status — Publier ou rejeter un avis (admin)
 */
export const updateReviewStatus = async (req: AuthRequest, res: Response) => {
  try {
    const admin = await prisma.user.findUnique({
      where: { id: req.user?.id },
      select: { role: true },
    });
    if (!admin || admin.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin uniquement' });
    }

    const { id } = req.params;
    const { status } = req.body;

    if (!['published', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Statut invalide' });
    }

    if (status === 'published') {
      const target = await prisma.review.findUnique({ where: { id }, select: { public_consent: true } });
      if (target?.public_consent === false) {
        return res.status(400).json({
          success: false,
          message: "L'auteur n'a pas autorisé l'affichage public de cet avis",
        });
      }
    }

    const review = await prisma.review.update({
      where: { id },
      data: { status },
    });

    return res.status(200).json({ success: true, data: review });
  } catch (error) {
    log.error('Erreur updateReviewStatus:', error);
    return res.status(500).json({ success: false, message: 'Erreur serveur' });
  }
};
