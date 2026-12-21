import { log } from '../config/logger';
import { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/database';
import { GRACE_DAYS, PERIOD_DAYS, PLANS, RESEARCH_NOTE_PRICE, effectiveLimits, plansEnforced, subscriptionsOnSale } from '../config/plans';
import { endAdminGrant, getCurrentPlan, grantPeriod, planStatus } from '../services/subscription.service';
import { listWeeklyReports } from '../services/simbaWeekly/simbaWeekly.service';
import { getClientIp, getUserAgent, writeAuditLog } from '../services/audit.service';
import { limitsFor } from '../services/entitlements.service';
import { getSimbaUsage } from '../services/simbaQuota.service';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';

interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    name: string;
  };
}

/**
 * Logger une intention d'abonnement
 */
export const logSubscriptionIntent = async (req: AuthRequest, res: Response) => {
  try {
    const { planId, planName, price, feature, source, paymentMethod } = req.body;
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Utilisateur non authentifié',
      });
    }

    if (!planId || !planName || !price) {
      return res.status(400).json({
        success: false,
        message: 'Données manquantes (planId, planName, price)',
      });
    }

    // Liste d'attente Premium (abonnement indisponible) : une seule inscription par utilisateur
    if (source === 'waitlist') {
      const existing = await prisma.subscriptionIntent.findFirst({
        where: { userId, source: 'waitlist' },
      });
      if (existing) {
        return res.status(200).json({ success: true, message: 'Déjà inscrit', alreadyRegistered: true, data: existing });
      }
    }

    // Créer l'intention d'abonnement
    const intent = await prisma.subscriptionIntent.create({
      data: {
        planId,
        planName,
        price,
        feature: feature || null,
        source: source || 'unknown',
        paymentMethod: paymentMethod || null,
        userId,
      },
    });

    log.debug(`📊 Nouvelle intention d'abonnement: ${planName} par user ${userId}`);

    return res.status(201).json({
      success: true,
      message: 'Intention enregistrée',
      data: intent,
    });
  } catch (error) {
    log.error('Erreur lors de l\'enregistrement de l\'intention:', error);
    return res.status(500).json({
      success: false,
      message: 'Erreur serveur',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

/**
 * Obtenir les statistiques des intentions d'abonnement (admin)
 */
export const getSubscriptionStats = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;

    // Vérifier que l'utilisateur est admin
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (!user || user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Accès refusé. Admin uniquement.',
      });
    }

    // Statistiques globales
    const totalIntents = await prisma.subscriptionIntent.count();

    const intentsByPlan = await prisma.subscriptionIntent.groupBy({
      by: ['planId'],
      _count: {
        id: true,
      },
    });

    const intentsByFeature = await prisma.subscriptionIntent.groupBy({
      by: ['feature'],
      _count: {
        id: true,
      },
      where: {
        feature: {
          not: null,
        },
      },
    });

    const intentsBySource = await prisma.subscriptionIntent.groupBy({
      by: ['source'],
      _count: {
        id: true,
      },
    });

    // Utilisateurs uniques qui ont exprimé une intention
    const uniqueUsers = await prisma.subscriptionIntent.findMany({
      select: {
        userId: true,
      },
      distinct: ['userId'],
    });

    // Dernières intentions
    const recentIntents = await prisma.subscriptionIntent.findMany({
      take: 20,
      orderBy: {
        created_at: 'desc',
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            lastname: true,
            email: true,
          },
        },
      },
    });

    // Intentions par jour (7 derniers jours)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const intentsByDay = await prisma.subscriptionIntent.findMany({
      where: {
        created_at: {
          gte: sevenDaysAgo,
        },
      },
      orderBy: {
        created_at: 'asc',
      },
      select: {
        created_at: true,
        planId: true,
      },
    });

    return res.status(200).json({
      success: true,
      data: {
        totalIntents,
        uniqueUsers: uniqueUsers.length,
        intentsByPlan: intentsByPlan.map((item) => ({
          planId: item.planId,
          count: item._count.id,
        })),
        intentsByFeature: intentsByFeature.map((item) => ({
          feature: item.feature,
          count: item._count.id,
        })),
        intentsBySource: intentsBySource.map((item) => ({
          source: item.source,
          count: item._count.id,
        })),
        recentIntents,
        intentsByDay,
      },
    });
  } catch (error) {
    log.error('Erreur lors de la récupération des stats:', error);
    return res.status(500).json({
      success: false,
      message: 'Erreur serveur',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

/**
 * Obtenir les intentions d'un utilisateur spécifique
 */
export const getUserIntents = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Utilisateur non authentifié',
      });
    }

    const intents = await prisma.subscriptionIntent.findMany({
      where: {
        userId,
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    return res.status(200).json({
      success: true,
      data: intents,
    });
  } catch (error) {
    log.error('Erreur lors de la récupération des intentions utilisateur:', error);
    return res.status(500).json({
      success: false,
      message: 'Erreur serveur',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

/** Grille des offres (publique) : prix et limites, source unique pour le site. */
export const getPlans = (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      onSale: subscriptionsOnSale(),
      enforced: plansEnforced(),
      graceDays: GRACE_DAYS,
      researchNotePrice: RESEARCH_NOTE_PRICE,
      visitorLimits: effectiveLimits('free'),
      plans: Object.values(PLANS).sort((a, b) => a.rank - b.rank),
    },
  });
};

/** Formule en cours et consommation SIMBA de l'utilisateur connecté. */
export const getMySubscription = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const [current, simba, limits] = await Promise.all([getCurrentPlan(req.user), getSimbaUsage(req.user), limitsFor(req.user)]);
    return res.json({
      success: true,
      data: {
        plan: current.plan, endsAt: current.endsAt, inGrace: current.inGrace,
        enforced: plansEnforced(), onSale: subscriptionsOnSale(),
        // Droits réellement appliqués (mode observation compris), et non ceux de la grille
        limits, simba,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Admin : limites qui auraient bloqué (mode observation) ou ont bloqué, par fonction. ?days=14 */
export const getPlanObservations = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 14));
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const [rows, active] = await Promise.all([
      prisma.planObservation.findMany({ where: { day: { gte: since } }, select: { feature: true, userId: true, hits: true, plan: true } }),
      prisma.subscription.findMany({
        where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
        select: { plan: true, userId: true },
      }),
    ]);
    const features = new Map<string, { users: Set<string>; hits: number }>();
    for (const r of rows) {
      const f = features.get(r.feature) ?? { users: new Set<string>(), hits: 0 };
      f.users.add(r.userId);
      f.hits += r.hits;
      features.set(r.feature, f);
    }
    return res.json({
      success: true,
      data: {
        days, enforced: plansEnforced(), onSale: subscriptionsOnSale(),
        usersConcerned: new Set(rows.map((r) => r.userId)).size,
        features: [...features].map(([feature, f]) => ({ feature, users: f.users.size, hits: f.hits })).sort((a, b) => b.users - a.users),
        activeSubscribers: {
          investisseur: new Set(active.filter((a) => a.plan === 'investisseur').map((a) => a.userId)).size,
          pro: new Set(active.filter((a) => a.plan === 'pro').map((a) => a.userId)).size,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};

/** Achats et rapports hebdomadaires de l'utilisateur connecté. */
export const getMyHistory = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const [periods, reports, prefs] = await Promise.all([
      prisma.subscription.findMany({
        where: { userId: req.user.id }, orderBy: { created_at: 'desc' }, take: 50,
        select: { id: true, plan: true, period: true, source: true, status: true, startsAt: true, endsAt: true, bonusDays: true, paidAmount: true, depositId: true, created_at: true },
      }),
      listWeeklyReports(req.user.id),
      prisma.investorProfile.findUnique({ where: { user_id: req.user.id }, select: { weekly_digest: true } }),
    ]);
    return res.json({ success: true, data: { periods, reports, weeklyReportEmail: prefs?.weekly_digest !== false } });
  } catch (error) {
    return next(error);
  }
};

export const setWeeklyReportEmail = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ success: false, message: 'Réglage invalide' });
    await prisma.investorProfile.upsert({
      where: { user_id: req.user.id }, create: { user_id: req.user.id, weekly_digest: enabled }, update: { weekly_digest: enabled },
    });
    return res.json({ success: true, data: { weeklyReportEmail: enabled } });
  } catch (error) {
    return next(error);
  }
};

/** Admin : abonnés, chiffre d'affaires, échéances proches et derniers achats. */
export const getSubscribers = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const rows = await prisma.subscription.findMany({
      orderBy: { created_at: 'desc' }, include: { user: { select: { name: true, lastname: true, email: true } } },
    });
    const byUser = new Map<string, typeof rows>();
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
    const subscribers = [...byUser.values()].flatMap((periods) => {
      const status = planStatus(periods, now);
      const user = periods[0].user;
      return status.plan === 'free' ? [] : [{
        userId: periods[0].userId, name: [user.name, user.lastname].filter(Boolean).join(' '), email: user.email, plan: status.plan, endsAt: status.endsAt,
        inGrace: status.inGrace, paid: periods.some((p) => p.source === 'payment' && p.status !== 'refunded'),
      }];
    }).sort((a, b) => (a.endsAt?.getTime() ?? 0) - (b.endsAt?.getTime() ?? 0));
    const sales = rows.filter((r) => r.source === 'payment' && r.status !== 'refunded');
    const sum = (list: typeof rows) => list.reduce((t, r) => t + r.paidAmount, 0);
    const month = sales.filter((r) => r.created_at >= monthStart);
    return res.json({
      success: true,
      data: {
        onSale: subscriptionsOnSale(), enforced: plansEnforced(), subscribers,
        sales: { month: sum(month), monthCount: month.length, total: sum(sales), totalCount: sales.length },
        // Clients dont le dernier accès payé est terminé, sans renouvellement
        lapsed: [...byUser.values()].filter((p) => p.some((x) => x.source === 'payment' && x.status === 'active') && planStatus(p, now).plan === 'free').length,
        recent: rows.slice(0, 30).map((r) => ({
          id: r.id, name: [r.user.name, r.user.lastname].filter(Boolean).join(' '), email: r.user.email, plan: r.plan, period: r.period, source: r.source, status: r.status,
          paidAmount: r.paidAmount, startsAt: r.startsAt, endsAt: r.endsAt, note: r.note, created_at: r.created_at,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const audit = (req: AuthenticatedRequest, details: string, resource: string) => writeAuditLog({
  userId: req.user.id, userEmail: req.user.email, userRole: 'admin', action: 'ADMIN_ACTION', resource, details, ip: getClientIp(req), userAgent: getUserAgent(req),
});

/** Admin : ouvrir un accès à la main (geste commercial, paiement reçu autrement). */
export const grantSubscription = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { email, plan, days, note } = req.body ?? {};
    const length = Number(days);
    if (typeof email !== 'string' || (plan !== 'investisseur' && plan !== 'pro') || !Number.isInteger(length) || length < 1 || length > PERIOD_DAYS.annuel) {
      return res.status(400).json({ success: false, message: 'Indiquez un e-mail, une formule et une durée de 1 à 365 jours.' });
    }
    const user = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } }, select: { id: true } });
    if (!user) return res.status(404).json({ success: false, message: 'Aucun compte avec cet e-mail.' });
    const period = await grantPeriod(user.id, plan, length, typeof note === 'string' ? note.trim().slice(0, 200) || null : null);
    await audit(req, `Accès ${plan} offert pour ${length} jours`, `subscription:${period.id}`);
    return res.status(201).json({ success: true, data: { startsAt: period.startsAt, endsAt: period.endsAt } });
  } catch (error) {
    return next(error);
  }
};

/** Admin : retirer un accès ouvert à la main. Un accès payé se ferme par remboursement. */
export const endGrant = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id) || !(await endAdminGrant(req.params.id))) return res.status(404).json({ success: false, message: 'Accès offert introuvable.' });
    await audit(req, 'Accès offert retiré', `subscription:${req.params.id}`);
    return res.json({ success: true });
  } catch (error) {
    return next(error);
  }
};
