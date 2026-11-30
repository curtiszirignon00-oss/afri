import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';
import logger from '../config/logger';
import {
  sendWebinarConfirmationEmail,
  sendWebinarZoomLinkEmail,
  sendCohortPreregistrationEmail,
  sendAnalysisPackReservationEmail,
} from '../services/email.service';
import {
  ANALYSIS_PACK_ID,
  ANALYSIS_PACK_IDS,
  ANALYSIS_SEAT_LIMIT,
  CURRENT_ANALYSIS_SERIES,
  ANALYSIS_SOCIAL_PROOF_SEED,
  type AnalysisPackId,
} from '../config/analysisPacks';

// Identifiant de la cohorte courante (pré-inscriptions liste d'attente)
const COHORT_ID = 'cohorte-juillet-2026';

const PACK_WEBINAR_ID = 'pack-parcours-investisseur';

// Cohorte "budget" DÉCEMBRE (page /webinaires-eco, début samedi 12/12/2026) : 20 places max par pack.
export const BUDGET_SEAT_LIMIT = 20;
// Cohorte courante : seules les pré-inscriptions rattachées à ce tag comptent.
// Pour repartir de 0 sur une future cohorte : changer ce tag (l'historique est conservé).
export const CURRENT_COHORT = 'dec-2026';
// Filet : les pré-inscriptions prises depuis l'ouverture de cette cohorte mais enregistrées
// avant l'introduction du tag (cohort = null) restent comptées.
const COHORT_OPENED_AT = new Date('2026-11-10T00:00:00Z');
const currentCohortWhere = {
  OR: [
    { cohort: CURRENT_COHORT },
    { cohort: null, created_at: { gte: COHORT_OPENED_AT } },
  ],
};

/** Places prises pour un pack d'analyses (étagère 2) sur la série courante.
 *  Comme pour la cohorte budget : toute réservation occupe une place, payée ou non. */
async function getAnalysisReserved(pack: AnalysisPackId): Promise<number> {
  const count = await prisma.webinarRegistration.count({
    where: {
      webinarId: ANALYSIS_PACK_ID,
      pack,
      cohort: CURRENT_ANALYSIS_SERIES,
    },
  });
  return Math.min(ANALYSIS_SEAT_LIMIT, count + (ANALYSIS_SOCIAL_PROOF_SEED[pack] ?? 0));
}

/** Refuse la place si le pack d'analyses est complet. Retourne un message d'erreur, ou null. */
export async function checkAnalysisSeat(pack: AnalysisPackId, email?: string | null): Promise<string | null> {
  if (email) {
    const own = await prisma.webinarRegistration.findFirst({
      where: { webinarId: ANALYSIS_PACK_ID, email, pack, cohort: CURRENT_ANALYSIS_SERIES },
    });
    if (own) return null; // la personne occupe déjà cette place
  }
  const reserved = await getAnalysisReserved(pack);
  return reserved >= ANALYSIS_SEAT_LIMIT
    ? 'Ce pack d’analyses est complet — plus de place sur cette série.'
    : null;
}

// Événements présentiels : 20 places max par ville (comptées sur les PAIEMENTS effectifs)
export const PRESENTIEL_LIMIT = 20;
const PRESENTIEL_IDS = ['presentiel-calavi-benin', 'presentiel-ouaga-bf'];

// Places restantes fixées à la main au 30/11/2026 (Starter 2, Parcours 4, Investisseur 9).
// À partir de SEATS_LEFT_SET_AT, chaque nouvelle réservation du pack en retire une ; à 0 le pack
// est complet (affichage ET refus côté serveur). Pour revenir au comptage réel (20 − réservations),
// vider SEATS_LEFT_AT.
const SEATS_LEFT_SET_AT = new Date('2026-11-30T18:45:00Z');
const SEATS_LEFT_AT: Record<string, number> = {
  starter: 2,
  parcours: 4,
  investisseur: 9,
};

/** Places prises pour un pack sur la cohorte courante : TOUTE pré-inscription compte,
 *  qu'elle soit payée ou non (la réservation occupe la place dès l'enregistrement). */
export async function getBudgetReserved(tier: string): Promise<number> {
  const where = {
    webinarId: PACK_WEBINAR_ID,
    pack: tier,
    variant: 'budget',
    ...currentCohortWhere,
  };
  const leftAtSet = SEATS_LEFT_AT[tier];
  if (leftAtSet != null) {
    const since = await prisma.webinarRegistration.count({
      where: { ...where, created_at: { gte: SEATS_LEFT_SET_AT } },
    });
    return Math.min(BUDGET_SEAT_LIMIT, BUDGET_SEAT_LIMIT - leftAtSet + since);
  }
  const count = await prisma.webinarRegistration.count({ where });
  return Math.min(BUDGET_SEAT_LIMIT, count);
}

/** Places occupées pour un événement présentiel = PAIEMENTS confirmés. */
export async function getPresentielReserved(eventId: string): Promise<number> {
  const count = await prisma.webinarRegistration.count({
    where: { webinarId: eventId, paymentStatus: 'paid' },
  });
  return Math.min(PRESENTIEL_LIMIT, count);
}

// GET /api/webinars/cohort-seats — places restantes (packs budget + événements présentiels)
export async function getCohortSeats(_req: Request, res: Response, next: NextFunction) {
  try {
    const data: Record<string, { reserved: number; limit: number; soldOut: boolean }> = {};
    for (const t of ['starter', 'parcours', 'investisseur']) {
      const reserved = await getBudgetReserved(t);
      data[t] = { reserved, limit: BUDGET_SEAT_LIMIT, soldOut: reserved >= BUDGET_SEAT_LIMIT };
    }
    for (const t of ANALYSIS_PACK_IDS) {
      const reserved = await getAnalysisReserved(t);
      data[`analyses-${t}`] = { reserved, limit: ANALYSIS_SEAT_LIMIT, soldOut: reserved >= ANALYSIS_SEAT_LIMIT };
    }
    for (const id of PRESENTIEL_IDS) {
      const reserved = await getPresentielReserved(id);
      data[id] = { reserved, limit: PRESENTIEL_LIMIT, soldOut: reserved >= PRESENTIEL_LIMIT };
    }
    return res.status(200).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function preregisterWebinar(req: Request, res: Response, next: NextFunction) {
  try {
    const { webinarId, name, firstName, lastName, email, phone, type, earlyBird, referralCode, pack, variant } = req.body;
    const userId = (req as any).user?.id ?? null;
    const isAnalysis = webinarId === ANALYSIS_PACK_ID;
    const allowedPacks = isAnalysis ? (ANALYSIS_PACK_IDS as string[]) : ['starter', 'parcours', 'investisseur'];
    const resolvedPack = allowedPacks.includes(pack) ? pack : null;
    const isBudget = variant === 'budget';

    if (!webinarId || !email) {
      return res.status(400).json({ message: 'webinarId et email sont requis.' });
    }
    if (typeof webinarId !== 'string' || typeof email !== 'string' || webinarId.length > 100 || email.length > 254) {
      return res.status(400).json({ message: 'webinarId ou email invalide.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: "Format d'email invalide." });
    }

    // Support both "name" (single field from frontend) and "firstName"/"lastName"
    const resolvedFirstName = firstName ?? name ?? null;
    const resolvedLastName = lastName ?? null;

    const existing = await prisma.webinarRegistration.findFirst({
      where: { webinarId, email },
    });

    // Étagère 2 (analyses) : refuser si le pack est complet sur la série courante
    if (isAnalysis) {
      if (!resolvedPack) {
        return res.status(400).json({ message: 'Pack d’analyses invalide.' });
      }
      const seatError = await checkAnalysisSeat(resolvedPack as AnalysisPackId, email);
      if (seatError) return res.status(409).json({ message: seatError });
    }

    // Cohorte budget : refuser si le pack est complet — sauf si cette personne occupe déjà
    // une place de ce pack sur la cohorte courante (mise à jour de sa propre pré-inscription).
    if (isBudget && resolvedPack) {
      const alreadyCounted = existing?.variant === 'budget'
        && existing?.pack === resolvedPack
        && (existing?.cohort === CURRENT_COHORT
          || (existing?.cohort == null && existing.created_at >= COHORT_OPENED_AT));
      if (!alreadyCounted) {
        const reserved = await getBudgetReserved(resolvedPack);
        if (reserved >= BUDGET_SEAT_LIMIT) {
          return res.status(409).json({ message: 'Cohorte complète pour ce pack — plus de place disponible.' });
        }
      }
    }

    let registration;
    if (existing) {
      // Toujours conserver la personne au dashboard : on met à jour sa pré-inscription
      // (pack/variant/coordonnées) sans écraser un paiement déjà effectué.
      registration = await prisma.webinarRegistration.update({
        where: { id: existing.id },
        data: {
          firstName: resolvedFirstName ?? existing.firstName,
          lastName: resolvedLastName ?? existing.lastName,
          phone: phone ?? existing.phone,
          userId: userId ?? existing.userId,
          pack: resolvedPack ?? existing.pack,
          variant: isBudget ? 'budget' : existing.variant,
          // Rattache la personne à la cohorte/série courante → sa place est comptée dès la réservation
          cohort: isAnalysis ? CURRENT_ANALYSIS_SERIES : isBudget ? CURRENT_COHORT : existing.cohort,
        },
      });
      logger.info({ webinarId, email, userId }, '[WEBINAR] Préinscription mise à jour (déjà existante)');
    } else {
      registration = await prisma.webinarRegistration.create({
        data: {
          webinarId,
          type: type ?? 'webinar',
          firstName: resolvedFirstName,
          lastName: resolvedLastName,
          email,
          phone: phone ?? null,
          earlyBird: earlyBird ?? false,
          userId,
          referralCode: referralCode ?? null,
          pack: resolvedPack,
          variant: isBudget ? 'budget' : null,
          cohort: isAnalysis ? CURRENT_ANALYSIS_SERIES : isBudget ? CURRENT_COHORT : null,
        },
      });
      logger.info({ webinarId, type: type ?? 'webinar', email, userId }, '[WEBINAR] Préinscription créée');
    }

    // Email de PRÉ-INSCRIPTION (avant paiement) — uniquement pour le Pack cohorte.
    // Pour les webinaires à l'unité, l'email de confirmation est envoyé après paiement (webhook).
    // On ne renvoie pas ce mail à quelqu'un ayant déjà payé.
    // Étagère 2 (analyses) : email de réservation dédié
    if (isAnalysis && existing?.paymentStatus !== 'paid') {
      sendAnalysisPackReservationEmail({
        email,
        firstName: resolvedFirstName || '',
        pack: resolvedPack as AnalysisPackId,
      }).catch((err) => logger.error({ err, email }, '[ANALYSES] Échec envoi email réservation'));
    }

    const isPackPreregistration = !isAnalysis
      && (webinarId === 'pack-parcours-investisseur' || resolvedPack !== null);
    if (isPackPreregistration && existing?.paymentStatus !== 'paid') {
      sendCohortPreregistrationEmail({
        email,
        firstName: resolvedFirstName || '',
        pack: resolvedPack,
        variant: variant === 'budget' ? 'budget' : null,
      }).catch((err) => logger.error({ err, email, webinarId }, '[WEBINAR] Échec envoi email pré-inscription'));
    }

    return res.status(201).json({
      message: 'Préinscription enregistrée avec succès !',
      data: registration,
    });
  } catch (error) {
    return next(error);
  }
}

// Pré-inscription gratuite (liste d'attente) à la cohorte juillet — sans paiement
export async function cohortPreregister(req: Request, res: Response, next: NextFunction) {
  try {
    const { name, firstName, lastName, email, phone, pack } = req.body;
    const userId = (req as any).user?.id ?? null;

    if (!email) return res.status(400).json({ message: 'Email requis.' });
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) return res.status(400).json({ message: "Format d'email invalide." });
    if (!phone) return res.status(400).json({ message: 'Numéro WhatsApp requis.' });

    const resolvedFirstName = firstName ?? name ?? null;
    const resolvedPack = ['starter', 'parcours', 'investisseur'].includes(pack) ? pack : null;

    const existing = await prisma.webinarRegistration.findFirst({
      where: { webinarId: COHORT_ID, email },
    });
    if (existing) {
      // Mettre à jour le pack choisi si fourni (le lead peut préciser son choix en revenant)
      if (resolvedPack && existing.pack !== resolvedPack) {
        await prisma.webinarRegistration.update({ where: { id: existing.id }, data: { pack: resolvedPack } });
      }
      return res.status(200).json({ message: 'Vous êtes déjà pré-inscrit(e) à la cohorte.', data: existing });
    }

    const registration = await prisma.webinarRegistration.create({
      data: {
        webinarId: COHORT_ID,
        type: 'cohort',
        firstName: resolvedFirstName,
        lastName: lastName ?? null,
        email,
        phone: phone ?? null,
        earlyBird: false,
        userId,
        paymentStatus: 'pending',
        pack: resolvedPack,
      },
    });

    logger.info({ email, userId }, '[WEBINAR] Pré-inscription cohorte créée');

    sendCohortPreregistrationEmail({ email, firstName: resolvedFirstName || '', pack: resolvedPack })
      .catch((err) => logger.error({ err, email }, '[WEBINAR] Échec email pré-inscription cohorte'));

    return res.status(201).json({ message: 'Pré-inscription enregistrée avec succès !', data: registration });
  } catch (error) {
    return next(error);
  }
}

export async function getWebinarCounts(_req: Request, res: Response, next: NextFunction) {
  try {
    const rows = await prisma.webinarRegistration.groupBy({
      by: ['webinarId'],
      _count: { id: true },
    });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.webinarId] = r._count.id;
    return res.status(200).json({ data: counts });
  } catch (error) {
    return next(error);
  }
}

export async function getWebinarRegistrations(req: Request, res: Response, next: NextFunction) {
  try {
    const { webinarId } = req.query;
    const where = webinarId ? { webinarId: String(webinarId) } : {};

    const registrations = await prisma.webinarRegistration.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    // Enrichir avec l'état des plans de paiement échelonné (nb payé / restant)
    const emails = Array.from(new Set(registrations.map((r) => r.email).filter(Boolean)));
    const plans = emails.length
      ? await prisma.installmentPlan.findMany({ where: { email: { in: emails } } })
      : [];
    // Un plan par email (le plus récent en priorité)
    const planByEmail = new Map<string, (typeof plans)[number]>();
    for (const p of plans) {
      const prev = planByEmail.get(p.email);
      if (!prev || new Date(p.createdAt) > new Date(prev.createdAt)) planByEmail.set(p.email, p);
    }

    const data = registrations.map((r) => {
      const plan = planByEmail.get(r.email);
      const installment = plan
        ? {
            paid: plan.installmentsPaid,
            total: plan.installmentsTotal,
            remaining: Math.max(0, plan.installmentsTotal - plan.installmentsPaid),
            amountPaid: plan.amountPaid,
            totalAmount: plan.totalAmount,
            currency: plan.currency,
            nextDueAt: plan.nextDueAt,
            status: plan.status,
          }
        : null;
      return { ...r, installment };
    });

    return res.status(200).json({ data, total: data.length });
  } catch (error) {
    return next(error);
  }
}

// POST /api/webinars/send-zoom-link — admin : envoyer le lien Zoom aux inscrits payés
export async function sendZoomLinkToRegistrants(req: Request, res: Response, next: NextFunction) {
  try {
    const { webinarId, zoomUrl, sessionDate } = req.body;
    if (!webinarId || !zoomUrl || !sessionDate) {
      return res.status(400).json({ message: 'webinarId, zoomUrl et sessionDate sont requis.' });
    }

    const registrations = await prisma.webinarRegistration.findMany({
      where: { webinarId, paymentStatus: 'paid' },
    });

    if (registrations.length === 0) {
      return res.status(200).json({ message: 'Aucun inscrit payé pour ce webinaire.', sent: 0 });
    }

    let sent = 0;
    let failed = 0;
    for (const reg of registrations) {
      try {
        await sendWebinarZoomLinkEmail({
          email: reg.email,
          firstName: reg.firstName ?? '',
          webinarId,
          zoomUrl,
          sessionDate,
        });
        sent++;
      } catch {
        failed++;
        logger.error({ email: reg.email, webinarId }, '[WEBINAR] Échec envoi lien Zoom');
      }
    }

    logger.info({ webinarId, sent, failed }, '[WEBINAR] Campagne lien Zoom terminée');
    return res.status(200).json({ sent, failed, total: registrations.length });
  } catch (error) {
    return next(error);
  }
}

// GET /api/webinars/stats — admin : stats de conversion paiement
export async function getWebinarPaymentStats(_req: Request, res: Response, next: NextFunction) {
  try {
    const rows = await prisma.webinarRegistration.groupBy({
      by: ['webinarId', 'paymentStatus'],
      _count: { id: true },
    });

    const stats: Record<string, { total: number; paid: number; pending: number }> = {};
    for (const r of rows) {
      if (!stats[r.webinarId]) stats[r.webinarId] = { total: 0, paid: 0, pending: 0 };
      stats[r.webinarId].total += r._count.id;
      if (r.paymentStatus === 'paid') stats[r.webinarId].paid += r._count.id;
      else stats[r.webinarId].pending += r._count.id;
    }

    return res.status(200).json({ data: stats });
  } catch (error) {
    return next(error);
  }
}
