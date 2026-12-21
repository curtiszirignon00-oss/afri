import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/database';
import { log } from '../config/logger';
import {
  initiateDeposit,
  initiateRefund,
  initiatePaymentPageSession,
  getDeposit,
  getRefund,
  resolveChargeCurrency,
  UNSUPPORTED_COUNTRY_MESSAGE,
  type PawaPayDepositCallback,
  type PawaPayRefundCallback,
} from '../services/pawapay.service';
import { getOperatorApproval, isOperatorActive, OPERATOR_INACTIVE_MESSAGE } from '../services/pawapayOperators.service';

const FRONTEND_URL = process.env.FRONTEND_URL ?? 'https://www.africbourse.com';
import { sendWebinarPaymentConfirmEmail, sendInstallmentProgressEmail, sendWebinarConfirmationEmail, sendAnalysisPackConfirmationEmail } from '../services/email.service';
import { buildInstallmentPayUrl } from './installment.controller';
import { CURRENT_COHORT, checkAnalysisSeat } from './webinar.controller';
import {
  ANALYSIS_PACK_ID,
  CURRENT_ANALYSIS_SERIES,
  analysisPackPrice,
  isAnalysisPack,
  type AnalysisPackId,
} from '../config/analysisPacks';
import { RESEARCH_NOTE_PRICE, getSubscriptionOffer, subscriptionsOnSale } from '../config/plans';
import { activateFromPayment, closeRefundedPayment, stableId } from '../services/subscription.service';
import { sendReceipt } from '../services/subscriptionNotices.service';
import { noteForSale, noteIdFromOffer } from '../services/researchNotes.service';
import { buildUserData, sendMetaEvent } from '../services/meta-capi.service';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';

// Anciens plans à accès définitif. Les abonnements (Investisseur, Pro) sont dans config/plans.ts
// et ouvrent une période datée (subscription.service).
const PLAN_TIER_MAP: Record<string, string> = {
  'investisseur-plus': 'premium',
  'pro': 'max',
};

// Pack Parcours — prix officiels (R5: calcul serveur)
const PACK_ID = 'pack-parcours-investisseur';

const COHORT_REG_ID = 'cohorte-juillet-2026';

// Prix par pack (good-better-best) — comptant, plein tarif sur les deux pages webinaires.
// Le paiement en 3 fois est géré par installment.controller (plein tarif + 5 000 de frais).
const PACK_TIER_FULL: Record<string, number> = { starter: 70000, parcours: 100000, investisseur: 150000 };
type PackTier = 'starter' | 'parcours' | 'investisseur';
/** Pack demandé, ou Starter par défaut (même règle que le paiement en 3 fois). */
function resolvePackTier(pack: unknown): PackTier {
  return pack === 'parcours' || pack === 'investisseur' ? pack : 'starter';
}

// Webinaires à l'unité + événements présentiels — prix officiels (source de vérité côté serveur)
export const INDIVIDUAL_WEBINAR_PRICES: Record<string, number> = {
  'webinaire-introduction-bourse': 5000,
  'webinaire-fondamentaux-analyse': 30000,
  'webinaire-analyse-technique': 40000,
  // Présentiel « De curieux à investisseur BRVM » (11 & 12 septembre) — paiement direct
  'presentiel-calavi-benin': 50000,
  'presentiel-ouaga-bf': 50000,
};

// Réconcilie la pré-inscription cohorte (liste d'attente) en "paid" quand le pack est réglé
async function reconcileCohortPreregistration(email: string | undefined | null, depositId: string) {
  if (!email) return;
  try {
    const reg = await prisma.webinarRegistration.findFirst({ where: { webinarId: COHORT_REG_ID, email } });
    if (reg && reg.paymentStatus !== 'paid') {
      await prisma.webinarRegistration.update({
        where: { id: reg.id },
        data: { paymentStatus: 'paid', depositId, paidAt: new Date() },
      });
      log.info('[COHORT] Pré-inscription réconciliée → payée', { email });
    }
  } catch (err) {
    log.error('[COHORT] Échec réconciliation pré-inscription', { err, email });
  }
}

// ============================================================
// Meta API Conversions — évènement Purchase (serveur, source de vérité)
// event_id = depositId → dédupliqué avec un éventuel Purchase navigateur.
// Tolérant aux erreurs : ne bloque jamais le traitement du webhook.
// ============================================================
async function firePurchaseEvent(payment: any) {
  try {
    const meta = (payment.metadata as Record<string, any> | null) ?? {};
    // Le visiteur a refusé les cookies de mesure au moment de payer : rien n'est déclaré à Meta.
    // (Absent = paiement lancé par une ancienne version du site, qui chargeait le Pixel pour tous.)
    if (meta.trackingConsent === false) return;
    let email: string | null = meta.registrationEmail ?? null;
    let firstName: string | null = null;
    let lastName: string | null = null;

    if (payment.userId) {
      const user = await prisma.user.findUnique({
        where: { id: payment.userId },
        select: { email: true, name: true, lastname: true },
      });
      if (user) {
        email = email ?? user.email;
        firstName = user.name ?? null;
        lastName = user.lastname ?? null;
      }
    }

    // Pays déduit du correspondent (suffixe ISO, ex: ORANGE_CI → CI)
    const country = String(payment.correspondent || '').split('_').pop() || null;
    const value = Number(payment.amount);

    const userData = buildUserData({
      email,
      phone: payment.phone,            // numéro Mobile Money
      firstName,
      lastName,
      country: country && country.length === 2 ? country : null,
      externalId: payment.userId ?? null,
    });

    await sendMetaEvent({
      eventName: 'Purchase',
      eventId: payment.depositId,
      actionSource: 'website',
      eventSourceUrl: `${FRONTEND_URL}/paiement/retour`,
      userData,
      customData: {
        currency: payment.currency,
        value: isNaN(value) ? undefined : value,
        content_name: payment.planName,
        content_ids: [payment.planId],
        content_type: 'product',
      },
    });
  } catch (err) {
    log.error('[MetaCAPI] Échec Purchase serveur', { err, depositId: payment?.depositId });
  }
}

// ============================================================
// Paiement échelonné — traitement d'une mensualité confirmée
// ============================================================
async function handleInstallmentCompleted(payment: any, depositId: string, payload: any) {
  await prisma.payment.update({
    where: { depositId },
    data: { status: 'COMPLETED', metadata: mergeMetadata(payment, payload) },
  });

  const meta = payment.metadata as Record<string, any> | null;
  const planId = meta?.installmentPlanId as string | undefined;
  const installmentIndex = Number(meta?.installmentIndex);
  if (!planId || !installmentIndex) return;

  const plan = await prisma.installmentPlan.findUnique({ where: { id: planId } });
  if (!plan) {
    log.warn('[Installment] Plan introuvable pour ce paiement', { depositId, planId });
    return;
  }

  const schedule = (plan.schedule as any[]) ?? [];
  const line = schedule.find((l) => l.index === installmentIndex);
  if (line?.status === 'paid') {
    // Déjà traité (idempotence)
    return;
  }

  const now = new Date();
  const updatedSchedule = schedule.map((l) =>
    l.index === installmentIndex
      ? { ...l, status: 'paid', depositId, paidAt: now.toISOString(), pendingAt: undefined }
      : l,
  );
  const installmentsPaid = updatedSchedule.filter((l) => l.status === 'paid').length;
  const amountPaid = updatedSchedule.filter((l) => l.status === 'paid').reduce((s, l) => s + (l.amount ?? 0), 0);
  const nextLine = updatedSchedule.find((l) => l.status === 'pending');
  const isFinal = installmentsPaid >= plan.installmentsTotal;

  await prisma.installmentPlan.update({
    where: { id: plan.id },
    data: {
      schedule: updatedSchedule as any,
      installmentsPaid,
      amountPaid,
      nextDueAt: nextLine ? new Date(nextLine.dueAt) : null,
      status: isFinal ? 'completed' : 'active',
    },
  });

  // Accès complet dès le 1er paiement
  await prisma.user.update({ where: { id: plan.userId }, data: { isPackParticipant: true } }).catch(() => {});

  const reg = await prisma.webinarRegistration.findFirst({ where: { webinarId: plan.planId, email: plan.email } });
  const firstName = reg?.firstName ?? '';

  if (isFinal) {
    if (reg) {
      await prisma.webinarRegistration.update({
        where: { id: reg.id },
        data: { paymentStatus: 'paid', depositId, paidAt: now },
      });
    }
    // Pack entièrement réglé → confirmation d'inscription (bienvenue + programme)
    sendWebinarConfirmationEmail({
      email: plan.email,
      firstName,
      webinarId: plan.planId,
      earlyBird: false,
      registrationId: reg?.id ?? plan.id,
      pack: reg?.pack ?? undefined,
      amount: plan.totalAmount, // total réellement réglé en 3× (plein tarif + frais)
    }).catch((err) => log.error('[Installment] Échec email confirmation inscription finale', { err, planId }));
    await reconcileCohortPreregistration(plan.email, depositId);
    log.info('[Installment] Plan complété', { planId, totalAmount: plan.totalAmount });
  } else {
    if (reg && reg.paymentStatus !== 'paid') {
      await prisma.webinarRegistration.update({
        where: { id: reg.id },
        data: { paymentStatus: 'partial' },
      });
    }
    if (nextLine) {
      sendInstallmentProgressEmail({
        email: plan.email,
        firstName,
        paidIndex: installmentsPaid,
        total: plan.installmentsTotal,
        amountPaid,
        nextAmount: nextLine.amount,
        nextDueAt: new Date(nextLine.dueAt),
        payUrl: buildInstallmentPayUrl(plan.payToken),
        totalAmount: plan.totalAmount,
        planName: plan.planName,
      }).catch((err) => log.error('[Installment] Échec email progression', { err, planId }));
    }
    log.info('[Installment] Mensualité confirmée', { planId, installmentsPaid, total: plan.installmentsTotal });
  }
}

// ============================================================
// Traitement d'un dépôt VÉRIFIÉ auprès de PawaPay
// Appelé par le webhook, par la consultation de statut (polling du front)
// et par le job de rattrapage : un seul point d'entrée, idempotent.
// ============================================================
const FINAL_STATUSES = new Set(['COMPLETED', 'FAILED']);

/**
 * Réponse PawaPay AJOUTÉE à nos propres métadonnées (inscription, échéance, pack…), jamais à leur place :
 * si le traitement échoue en route et repasse plus tard, il doit retrouver de quoi se terminer.
 */
function mergeMetadata(payment: { metadata?: unknown }, payload: unknown): any {
  const own = payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata) ? payment.metadata : {};
  return { ...own, ...(payload as object) };
}

/**
 * Échec posé par NOUS (le job de rattrapage) quand PawaPay ne connaît toujours pas le dépôt
 * après RECONCILE_GIVE_UP_MS (page Wave abandonnée, initiation jamais arrivée…). Ce n'est pas
 * un verdict de PawaPay : si PawaPay finit par connaître et finaliser le dépôt, il est rouvert.
 */
export const NOT_RECEIVED_REASON = 'NOT_RECEIVED_BY_PAWAPAY';
const RECONCILE_GIVE_UP_MS = 60 * 60_000;

export async function processVerifiedDeposit(
  depositId: string,
  verified: PawaPayDepositCallback,
): Promise<'processed' | 'already' | 'not-final' | 'not-found'> {
  const payment = await prisma.payment.findUnique({ where: { depositId } });
  if (!payment) return 'not-found';
  const reopenable = payment.status === 'FAILED' && payment.failureReason === NOT_RECEIVED_REASON;
  if (FINAL_STATUSES.has(payment.status) && !reopenable) return 'already';

  const status = verified.status;
  if (!FINAL_STATUSES.has(status)) return 'not-final';
  const payload = verified;

  if (reopenable) {
    // PawaPay a finalement reçu ce dépôt : on annule notre échec « jamais reçu » et on le traite normalement
    const reopened = await prisma.payment.updateMany({
      where: { depositId, status: 'FAILED', failureReason: NOT_RECEIVED_REASON },
      data: { status: 'PENDING', failureReason: null },
    });
    if (reopened.count === 0) return 'already';
    log.warn('[PawaPay] Dépôt marqué « jamais reçu » finalement connu de PawaPay — rouvert', { depositId, status });
  }

  if (status === 'FAILED') {
    await prisma.payment.updateMany({
      where: { depositId, status: 'PENDING' },
      data: {
        status: 'FAILED',
        failureReason: payload.failureReason?.failureCode ?? 'UNKNOWN',
        metadata: mergeMetadata(payment, payload),
      },
    });
    log.info('[PawaPay] Dépôt échoué', { depositId, reason: payload.failureReason?.failureCode });
    return 'processed';
  }

  // COMPLETED : le montant réellement encaissé doit couvrir le prix enregistré
  const paid = Number(payload.depositedAmount ?? payload.requestedAmount);
  const expected = Number(payment.amount);
  if (!Number.isFinite(paid) || paid < expected || (payload.currency && payload.currency !== payment.currency)) {
    await prisma.payment.updateMany({
      where: { depositId, status: 'PENDING' },
      data: { status: 'FAILED', failureReason: 'AMOUNT_MISMATCH', metadata: mergeMetadata(payment, payload) },
    });
    log.error('[PawaPay] Montant encaissé incohérent — accès NON accordé', {
      depositId, paid, expected, currency: payload.currency, expectedCurrency: payment.currency,
    });
    return 'processed';
  }

  // Verrou atomique : webhook, polling et job peuvent arriver en même temps
  const claim = await prisma.payment.updateMany({
    where: { depositId, status: 'PENDING' },
    data: { status: 'COMPLETED', metadata: mergeMetadata(payment, payload) },
  });
  if (claim.count === 0) return 'already';

  try {
    const linkToken = (payment.metadata as any)?.paymentLinkToken;
    if (typeof linkToken === 'string') {
      await prisma.paymentLink.updateMany({ where: { token: linkToken }, data: { used: true, usedAt: new Date(), depositId } });
    }
    // Meta API Conversions — Purchase (serveur). Couvre abonnements, échelonné et webinaires/pack.
    void firePurchaseEvent(payment);

        const tier = PLAN_TIER_MAP[payment.planId];

        if (getSubscriptionOffer(payment.planId)) {
          await activateFromPayment(payment);
          void sendReceipt(stableId(`subscription:${payment.depositId}`));
          if (payment.userPromoId) {
            await prisma.userPromo.update({ where: { id: payment.userPromoId }, data: { usedCount: { increment: 1 } } });
          }
        } else if (tier && payment.userId) {
          // Plan d'abonnement → mettre à jour le tier en transaction atomique
          const ops: any[] = [
            prisma.payment.update({
              where: { depositId },
              data: { status: 'COMPLETED', metadata: mergeMetadata(payment, payload) },
            }),
            prisma.user.update({
              where: { id: payment.userId },
              data: { subscriptionTier: tier },
            }),
          ];

          // Incrémenter l'usage de la promo si ce paiement en bénéficiait
          if (payment.userPromoId) {
            ops.push(
              prisma.userPromo.update({
                where: { id: payment.userPromoId },
                data: { usedCount: { increment: 1 } },
              })
            );
          }

          await prisma.$transaction(ops);
          log.info('[PawaPay] Abonnement activé', { depositId, userId: payment.userId, tier, promoUsed: !!payment.userPromoId });
        } else if (noteIdFromOffer(payment.planId)) {
          // Note de recherche : le paiement COMPLETED suffit à ouvrir l'accès (researchNotes.service)
          log.info('[PawaPay] Note de recherche achetée', { depositId, userId: payment.userId, planId: payment.planId });
        } else if ((payment.metadata as any)?.installmentPlanId) {
          // ── Paiement échelonné : progression d'une mensualité ──────────────
          await handleInstallmentCompleted(payment, depositId, payload);
        } else {
          // Webinaire ou pack → marquer le paiement COMPLETED + lier l'inscription
          await prisma.payment.update({
            where: { depositId },
            data: { status: 'COMPLETED', metadata: mergeMetadata(payment, payload) },
          });

          // Trouver l'inscription et la marquer comme payée
          const meta = payment.metadata as Record<string, string> | null;
          const registrationEmail = meta?.registrationEmail;
          const where = registrationEmail
            ? { webinarId: payment.planId, email: registrationEmail }
            : payment.userId
              ? { webinarId: payment.planId, userId: payment.userId }
              : null;

          if (where) {
            let reg = await prisma.webinarRegistration.findFirst({ where });
            // Filet de sécurité : aucun inscrit trouvé mais paiement pack reçu (ex: acheteur sans compte
            // dont la pré-inscription a échoué) → on crée l'inscription à partir des métadonnées du paiement.
            if (!reg && registrationEmail && (payment.planId === PACK_ID || payment.planId === ANALYSIS_PACK_ID || INDIVIDUAL_WEBINAR_PRICES[payment.planId])) {
              const isPackReg = payment.planId === PACK_ID;
              const isAnalysisReg = payment.planId === ANALYSIS_PACK_ID;
              reg = await prisma.webinarRegistration.create({
                data: {
                  webinarId: payment.planId,
                  type: isAnalysisReg ? 'analyses' : isPackReg ? 'pack' : 'webinar',
                  firstName: meta?.registrationName ?? null,
                  email: registrationEmail,
                  phone: payment.phone || null,
                  userId: payment.userId ?? null,
                  paymentStatus: 'pending',
                  pack: isPackReg && ['starter', 'parcours', 'investisseur'].includes(meta?.pack as string)
                    ? (meta?.pack as string)
                    : isAnalysisReg && isAnalysisPack(meta?.pack)
                      ? (meta?.pack as string)
                      : null,
                  variant: meta?.variant === 'budget' ? 'budget' : null,
                  cohort: isAnalysisReg ? CURRENT_ANALYSIS_SERIES : meta?.variant === 'budget' ? CURRENT_COHORT : null,
                },
              });
              log.info('[PawaPay] Inscription créée depuis le paiement (filet de sécurité)', { depositId, planId: payment.planId, email: registrationEmail });
            }
            if (reg) {
              await prisma.webinarRegistration.update({
                where: { id: reg.id },
                data: { paymentStatus: 'paid', depositId, paidAt: new Date() },
              });

              // Après paiement → email de CONFIRMATION D'INSCRIPTION (bienvenue + programme complet)
              if (payment.planId === ANALYSIS_PACK_ID) {
                // Étagère 2 — packs d'analyses : email de confirmation dédié
                sendAnalysisPackConfirmationEmail({
                  email: reg.email,
                  firstName: reg.firstName ?? '',
                  pack: (reg.pack ?? (meta?.pack as string)) as AnalysisPackId,
                  amount: Number(payment.amount) || undefined,
                }).catch((err) => log.error('[ANALYSES] Échec email confirmation pack analyses', { err, depositId }));
              } else if (payment.planId === PACK_ID) {
                sendWebinarConfirmationEmail({
                  email: reg.email,
                  firstName: reg.firstName ?? '',
                  webinarId: reg.webinarId,
                  earlyBird: false,
                  registrationId: reg.id,
                  pack: reg.pack ?? undefined,
                  amount: Number(payment.amount) || undefined, // montant réellement payé (full/promo/budget)
                }).catch((err) => log.error('[PawaPay] Échec email confirmation inscription', { err, depositId }));
              } else {
                sendWebinarPaymentConfirmEmail({
                  email: reg.email,
                  firstName: reg.firstName ?? '',
                  webinarId: reg.webinarId,
                  amount: payment.amount,
                  currency: payment.currency,
                }).catch((err) => log.error('[PawaPay] Échec email confirmation paiement', { err, depositId }));
              }

              // Réconcilier la pré-inscription cohorte (si la personne s'était pré-inscrite)
              if (payment.planId === PACK_ID) {
                await reconcileCohortPreregistration(reg.email, depositId);
              }

              // ── Logique parrainage Pack Parcours ──────────────────────────
              if (payment.planId === PACK_ID) {
                // 1. Marquer l'acheteur comme participant au pack
                if (payment.userId) {
                  await prisma.user.update({
                    where: { id: payment.userId },
                    data: { isPackParticipant: true },
                  }).catch(() => {});
                }

                // 2. Traitement du code ambassadeur utilisé
                const usedCode = reg.referralCode ?? (payment.metadata as Record<string, string> | null)?.referralCode;
                if (usedCode) {
                  try {
                    const refCode = await prisma.packReferralCode.findUnique({ where: { code: usedCode } });
                    if (refCode && refCode.status === 'active') {
                      // R1 — Anti auto-parrainage
                      if (payment.userId && refCode.referrerId === payment.userId) {
                        log.warn('[REFERRAL] Auto-parrainage bloqué', { userId: payment.userId, code: usedCode });
                      } else {
                        // R2 — Un seul parrainage par email
                        const alreadyUsed = await prisma.packReferral.findFirst({
                          where: { refereeEmail: reg.email, discountApplied: true },
                        });
                        if (!alreadyUsed) {
                          await prisma.packReferral.create({
                            data: {
                              referralCodeId: refCode.id,
                              referrerId: refCode.referrerId,
                              refereeEmail: reg.email,
                              status: 'purchased',
                              discountApplied: true,
                              bonusGrantedAt: new Date(),
                              purchasedAt: new Date(),
                            },
                          });
                          // Incrémenter compteurs du code
                          await prisma.packReferralCode.update({
                            where: { id: refCode.id },
                            data: { totalPurchases: { increment: 1 }, bonusMonthsEarned: { increment: 1 } },
                          });
                          // Créditer le parrain
                          await prisma.user.update({
                            where: { id: refCode.referrerId },
                            data: { bonusAccompagnementMonths: { increment: 1 } },
                          });
                          log.info('[REFERRAL] Parrainage confirmé — +1 mois accompagnement crédité', {
                            referrerId: refCode.referrerId, code: usedCode, refereeEmail: reg.email,
                          });
                        }
                      }
                    }
                  } catch (err) {
                    log.error('[REFERRAL] Erreur traitement parrainage', { err, code: usedCode, depositId });
                  }
                }
              }
            }
          }

          log.info('[PawaPay] Paiement webinaire confirmé', { depositId, planId: payment.planId });
        }
  } catch (err) {
    // Échec en cours de route : on rend le paiement à nouveau traitable (PawaPay / le job réessaieront)
    await prisma.payment.update({ where: { depositId }, data: { status: 'PENDING' } }).catch(() => {});
    throw err;
  }
  return 'processed';
}

/**
 * Relit un dépôt chez PawaPay et le traite s'il est finalisé.
 * Sert de filet quand le webhook n'arrive pas (réseau, URL mal configurée…).
 */
export async function reconcileDeposit(depositId: string): Promise<string> {
  const verified = await getDeposit(depositId);
  if (!verified) return 'unknown-at-pawapay';
  return processVerifiedDeposit(depositId, verified);
}

/**
 * Rattrapage : dépôts restés PENDING entre 3 minutes et 48 h (webhook manqué, onglet fermé…).
 * Parcourt TOUTE la file (du plus récent au plus ancien, par pages), pas seulement 100 lignes.
 * Un dépôt que PawaPay ne connaît toujours pas après 1 h est marqué FAILED (NOT_RECEIVED_REASON)
 * pour qu'il quitte la file ; il sera rouvert si PawaPay le finalise malgré tout.
 */
let reconcileRunning = false;
const RECONCILE_PAGE = 100;
const RECONCILE_MAX_PER_RUN = 2000;

export async function reconcilePendingDeposits(): Promise<{ checked: number; processed: number; expired: number }> {
  if (reconcileRunning) return { checked: 0, processed: 0, expired: 0 }; // passage précédent encore en cours
  reconcileRunning = true;
  try {
    const now = Date.now();
    const where = {
      status: 'PENDING',
      created_at: { lte: new Date(now - 3 * 60_000), gte: new Date(now - 48 * 3600_000) },
    };
    let checked = 0;
    let processed = 0;
    let expired = 0;
    let cursor: string | undefined;
    while (checked < RECONCILE_MAX_PER_RUN) {
      const page = await prisma.payment.findMany({
        where,
        select: { id: true, depositId: true, created_at: true },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: RECONCILE_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;

      for (const { depositId, created_at } of page) {
        checked++;
        try {
          const outcome = await reconcileDeposit(depositId);
          if (outcome === 'processed') processed++;
          else if (outcome === 'unknown-at-pawapay' && now - created_at.getTime() > RECONCILE_GIVE_UP_MS) {
            const res = await prisma.payment.updateMany({
              where: { depositId, status: 'PENDING' },
              data: { status: 'FAILED', failureReason: NOT_RECEIVED_REASON },
            });
            expired += res.count;
          }
        } catch (err) {
          log.warn('[PawaPay] Rattrapage impossible pour ce dépôt', { depositId, err: err instanceof Error ? err.message : String(err) });
        }
      }
      if (page.length < RECONCILE_PAGE) break;
    }
    if (processed || expired) log.info('[PawaPay] Rattrapage', { processed, expired, checked });
    if (checked >= RECONCILE_MAX_PER_RUN) log.warn('[PawaPay] Rattrapage : plafond atteint, suite au prochain passage', { checked });
    return { checked, processed, expired };
  } finally {
    reconcileRunning = false;
  }
}

// ============================================================
// WEBHOOK — Deposit callback
// POST /api/pawapay/webhook/deposit
// L'URL est publique : le corps reçu ne sert qu'à connaître le depositId.
// Le statut et le montant sont RELUS chez PawaPay avant toute activation.
// ============================================================
export async function handleDepositCallback(req: Request, res: Response) {
  const depositId = (req.body as Partial<PawaPayDepositCallback> | undefined)?.depositId;
  if (!depositId || typeof depositId !== 'string') {
    return res.status(400).json({ error: 'Payload invalide' });
  }

  log.info('[PawaPay] Callback dépôt reçu', { depositId, claimedStatus: (req.body as any)?.status });

  let verified: PawaPayDepositCallback | null;
  try {
    verified = await getDeposit(depositId);
  } catch (error) {
    log.error('[PawaPay] Vérification du dépôt impossible — PawaPay réessaiera', { depositId, error });
    return res.status(500).json({ error: 'Vérification impossible' });
  }

  if (!verified) {
    log.warn('[PawaPay] Callback pour un dépôt inconnu de PawaPay — ignoré (appel suspect ?)', { depositId });
    return res.status(200).json({ received: true });
  }

  try {
    const outcome = await processVerifiedDeposit(depositId, verified);
    if (outcome === 'not-found') log.warn('[PawaPay] Paiement introuvable pour ce depositId', { depositId });
    return res.status(200).json({ received: true });
  } catch (error) {
    log.error('[PawaPay] Erreur traitement callback dépôt', { error, depositId });
    // Répondre 500 pour que PawaPay réessaie
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

/** Abonnement intégralement remboursé → accès fermé. Un remboursement partiel ne change rien. */
async function closeIfFullyRefunded(paymentId: string): Promise<void> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment || !getSubscriptionOffer(payment.planId)) return;
  const refunds = await prisma.refund.findMany({ where: { paymentId, status: 'COMPLETED' }, select: { amount: true } });
  const total = refunds.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  if (total >= Number(payment.amount)) await closeRefundedPayment(payment.depositId);
}

// ============================================================
// WEBHOOK — Refund callback
// POST /api/pawapay/webhook/refund
// ============================================================
export async function handleRefundCallback(req: Request, res: Response) {
  const refundId = (req.body as Partial<PawaPayRefundCallback> | undefined)?.refundId;

  if (!refundId || typeof refundId !== 'string') {
    return res.status(400).json({ error: 'Payload invalide' });
  }

  log.info('[PawaPay] Callback remboursement reçu', { refundId, claimedStatus: (req.body as any)?.status });

  // L'URL est publique : le corps reçu ne sert qu'à connaître le refundId.
  // Le statut est RELU chez PawaPay avant toute mise à jour.
  let payload: PawaPayRefundCallback | null;
  try {
    payload = await getRefund(refundId);
  } catch (error) {
    log.error('[PawaPay] Vérification du remboursement impossible — PawaPay réessaiera', { refundId, error });
    return res.status(500).json({ error: 'Vérification impossible' });
  }
  if (!payload) {
    log.warn('[PawaPay] Callback pour un remboursement inconnu de PawaPay — ignoré (appel suspect ?)', { refundId });
    return res.status(200).json({ received: true });
  }
  const status = payload.status;
  if (status !== 'COMPLETED' && status !== 'FAILED') {
    // Pas encore finalisé chez PawaPay : rien à enregistrer pour l'instant
    return res.status(200).json({ received: true });
  }

  try {
    const refund = await prisma.refund.findUnique({ where: { refundId } });

    if (!refund) {
      log.warn('[PawaPay] Remboursement introuvable', { refundId });
      return res.status(200).json({ received: true });
    }

    if (refund.status === 'COMPLETED' || refund.status === 'FAILED') {
      return res.status(200).json({ received: true });
    }

    const newStatus = status === 'COMPLETED' ? 'COMPLETED' : 'FAILED';

    await prisma.refund.update({
      where: { refundId },
      data: {
        status: newStatus,
        metadata: payload as any,
      },
    });

    if (newStatus === 'COMPLETED') await closeIfFullyRefunded(refund.paymentId);

    log.info('[PawaPay] Remboursement mis à jour', { refundId, status: newStatus });
    return res.status(200).json({ received: true });
  } catch (error) {
    log.error('[PawaPay] Erreur traitement callback remboursement', { error, refundId });
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

// ============================================================
// Initier un dépôt (appelé par le frontend authentifié)
// POST /api/pawapay/deposit
// ============================================================
export async function createDeposit(req: AuthenticatedRequest, res: Response) {
  const userId = req.user?.id ?? null;

  const { planId, correspondent, phone, registrationEmail, registrationName, referralCode } = req.body;
  let { planName } = req.body;
  // `variant: 'budget'` identifie seulement la page d'origine (/webinaires-eco) pour le
  // comptage des places — il n'a plus d'effet sur le prix.
  const isBudgetVariant = req.body.variant === 'budget';

  // Wave passe par la Payment Page hébergée : le numéro y est saisi par le client,
  // il n'est donc pas requis côté API.
  const isWavePayment = String(correspondent ?? '').toUpperCase().startsWith('WAVE');

  if (!planId || !planName || !correspondent || (!phone && !isWavePayment)) {
    return res.status(400).json({ error: 'Champs manquants' });
  }
  if (typeof planId !== 'string' || typeof planName !== 'string' || typeof correspondent !== 'string') {
    return res.status(400).json({ error: 'Champs invalides' });
  }

  // Devise déduite du pays de l'opérateur — jamais celle envoyée par le client
  const currency = resolveChargeCurrency(correspondent);
  if (!currency) {
    return res.status(400).json({ error: UNSUPPORTED_COUNTRY_MESSAGE });
  }

  if (!(await isOperatorActive(correspondent))) {
    log.warn('[PawaPay] Dépôt refusé — opérateur inactif sur notre compte', { correspondent, planId });
    return res.status(400).json({ error: OPERATOR_INACTIVE_MESSAGE });
  }

  // Vérifier que le numéro est numérique et > 8 chiffres (sauf Wave : numéro saisi sur la page Wave)
  if (!isWavePayment && !/^\d{8,15}$/.test(phone)) {
    return res.status(400).json({ error: 'Numéro de téléphone invalide' });
  }

  // Déterminer le montant : appliquer la promo si l'utilisateur en a une valide
  let finalAmount: number | null = null;
  let activePromoId: string | null = null;

  const subscriptionOffer = getSubscriptionOffer(planId);
  if (subscriptionOffer) {
    if (!subscriptionsOnSale()) return res.status(403).json({ error: 'Les paiements sont momentanément suspendus. Réessayez un peu plus tard.' });
    if (!userId) return res.status(401).json({ error: 'Connectez-vous pour vous abonner.' });
  }
  const officialPrice = subscriptionOffer?.price;
  if (officialPrice) {
    // Plan d'abonnement connu : on ignore le montant frontend et on applique le prix officiel (+ promo éventuelle)
    const promo = userId ? await prisma.userPromo.findFirst({
      where: { userId, planId, expiresAt: { gt: new Date() } },
    }) : null;

    if (promo && promo.usedCount < promo.maxUses) {
      finalAmount = Math.round(officialPrice * (1 - promo.discountPercent / 100));
      activePromoId = promo.id;
      log.info('[Promo] Réduction appliquée', { userId, planId, discountPercent: promo.discountPercent, finalAmount });
    } else {
      finalAmount = officialPrice;
    }
  } else if (planId === PACK_ID) {
    // R5 — Pack Parcours : montant toujours calculé côté serveur = plein tarif du pack demandé.
    // Un code ambassadeur ne réduit PAS le prix : il reste noté dans les métadonnées et sert
    // uniquement, une fois le paiement confirmé, à créditer le mois bonus du parrain.
    finalAmount = PACK_TIER_FULL[resolvePackTier(req.body.pack)];
  } else if (planId === ANALYSIS_PACK_ID) {
    // Étagère 2 — packs d'analyses : prix toujours calculé côté serveur
    // (tarif de lancement tant que l'offre court, plein tarif ensuite).
    if (!isAnalysisPack(req.body.pack)) {
      return res.status(400).json({ error: 'Pack d’analyses invalide' });
    }
    const analysisTier = req.body.pack as AnalysisPackId;
    const seatError = await checkAnalysisSeat(analysisTier, registrationEmail ? String(registrationEmail).trim().toLowerCase() : null);
    if (seatError) return res.status(409).json({ error: seatError });
    finalAmount = analysisPackPrice(analysisTier);
  } else if (INDIVIDUAL_WEBINAR_PRICES[planId]) {
    // Webinaire à l'unité : prix fixé côté serveur
    finalAmount = INDIVIDUAL_WEBINAR_PRICES[planId];
  } else if (noteIdFromOffer(planId)) {
    // Note de recherche à l'unité : prix et titre fixés côté serveur
    if (!subscriptionsOnSale()) return res.status(403).json({ error: 'Les paiements sont momentanément suspendus. Réessayez un peu plus tard.' });
    if (!req.user) return res.status(401).json({ error: 'Connectez-vous pour acheter cette note.' });
    const note = await noteForSale(noteIdFromOffer(planId)!, req.user);
    if ('error' in note) return res.status(note.status).json({ error: note.error });
    finalAmount = RESEARCH_NOTE_PRICE;
    planName = `Note de recherche : ${note.title}`;
  } else {
    // Offre absente du catalogue serveur : refusée. Le montant n'est jamais pris chez le client
    // (pour un montant sur mesure, l'admin crée un lien de paiement).
    log.warn('[PawaPay] Dépôt refusé — offre inconnue', { planId, userId });
    return res.status(400).json({ error: "Cette offre n'est plus disponible." });
  }

  // Présentiel : refuser si l'événement est complet (20 places payées)
  if (String(planId).startsWith('presentiel-')) {
    const paidCount = await prisma.webinarRegistration.count({ where: { webinarId: planId, paymentStatus: 'paid' } });
    if (paidCount >= 20) {
      return res.status(409).json({ error: 'Cet événement est complet — les 20 places sont prises.' });
    }
  }

  // Pack cohorte OU webinaire à l'unité : enregistrer/compléter l'inscrit dès la tentative de
  // paiement (garantit que TOUTE tentative apparaît au dashboard, avec nom/email/tel même sans compte).
  if ((planId === PACK_ID || planId === ANALYSIS_PACK_ID || INDIVIDUAL_WEBINAR_PRICES[planId]) && registrationEmail) {
    try {
      const isPack = planId === PACK_ID;
      const isAnalysisOrder = planId === ANALYSIS_PACK_ID;
      const regEmail = String(registrationEmail).trim().toLowerCase();
      const regTier = isPack
        ? resolvePackTier(req.body.pack)
        : isAnalysisOrder && isAnalysisPack(req.body.pack)
          ? String(req.body.pack)
          : null;
      const regName = registrationName ? String(registrationName).trim() : null;
      const existingReg = await prisma.webinarRegistration.findFirst({ where: { webinarId: planId, email: regEmail } });
      if (!existingReg) {
        await prisma.webinarRegistration.create({
          data: {
            webinarId: planId,
            type: isAnalysisOrder ? 'analyses' : isPack ? 'pack' : 'webinar',
            firstName: regName,
            email: regEmail,
            phone: phone ?? null,
            userId,
            paymentStatus: 'pending',
            pack: regTier,
            variant: isBudgetVariant ? 'budget' : null,
            cohort: isAnalysisOrder ? CURRENT_ANALYSIS_SERIES : isBudgetVariant ? CURRENT_COHORT : null,
          },
        });
      } else {
        // Compléter les infos manquantes sans écraser un statut déjà payé
        await prisma.webinarRegistration.update({
          where: { id: existingReg.id },
          data: {
            firstName: existingReg.firstName ?? regName,
            phone: existingReg.phone ?? phone ?? null,
            pack: existingReg.pack ?? regTier,
            userId: existingReg.userId ?? userId,
            variant: existingReg.variant ?? (isBudgetVariant ? 'budget' : null),
            cohort: isAnalysisOrder ? CURRENT_ANALYSIS_SERIES : isBudgetVariant ? CURRENT_COHORT : existingReg.cohort,
          },
        });
      }
    } catch (e) {
      log.warn('[PawaPay] Échec enregistrement inscrit pack (non bloquant)', { err: e instanceof Error ? e.message : String(e) });
    }
  }

  // Description max 22 caractères (limite PawaPay)
  const description = `AfriBourse ${planName}`.slice(0, 22);

  const depositId = crypto.randomUUID();

  // Wave n'est pas disponible en dépôt direct → on passe par la Payment Page (redirection)
  const isWave = String(correspondent).toUpperCase().startsWith('WAVE');

  try {
    // Créer le paiement en base avant d'appeler PawaPay (traçabilité)
    await prisma.payment.create({
      data: {
        depositId,
        userId,
        planId,
        planName,
        amount: String(finalAmount),
        currency,
        correspondent,
        phone: phone ?? '',
        status: 'PENDING',
        userPromoId: activePromoId ?? undefined,
        metadata: (registrationEmail || registrationName || referralCode || isBudgetVariant || planId === PACK_ID || (planId === ANALYSIS_PACK_ID && req.body.pack) || typeof req.body.trackingConsent === 'boolean') ? {
          ...(typeof req.body.trackingConsent === 'boolean' ? { trackingConsent: req.body.trackingConsent } : {}),
          ...(registrationEmail && typeof registrationEmail === 'string' ? { registrationEmail } : {}),
          ...(registrationName ? { registrationName: String(registrationName).trim() } : {}),
          ...(referralCode && typeof referralCode === 'string' ? { referralCode: referralCode.toUpperCase().slice(0, 40) } : {}),
          ...(planId === PACK_ID ? { pack: resolvePackTier(req.body.pack) } : {}),
          ...(planId === ANALYSIS_PACK_ID && isAnalysisPack(req.body.pack) ? { pack: String(req.body.pack) } : {}),
          ...(isBudgetVariant ? { variant: 'budget' } : {}),
        } : undefined,
      },
    });

    if (isWave) {
      const country = String(correspondent).split('_').pop() || undefined;
      const returnUrl = (req.body.returnUrl as string) || `${FRONTEND_URL}/paiement/retour`;
      try {
        const session = await initiatePaymentPageSession({
          depositId,
          returnUrl,
          amount: String(finalAmount),
          country,
          // Titre d'article libre (guillemets, symboles…) : libellé neutre pour la page Wave
          reason: noteIdFromOffer(planId) ? 'Note de recherche AfriBourse' : planName.slice(0, 50),
          statementDescription: description,
          language: 'FR',
        });
        return res.status(201).json({ success: true, depositId, paymentPage: true, redirectUrl: session.redirectUrl });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        await prisma.payment.update({ where: { depositId }, data: { status: 'FAILED', failureReason: 'WAVE_SESSION_ERROR' } }).catch(() => {});
        log.error('[PawaPay] Échec session Wave', { err: detail, depositId });
        return res.status(502).json({ success: false, error: "Impossible d'initier le paiement Wave. Réessayez.", detail });
      }
    }

    const result = await initiateDeposit({
      depositId,
      amount: String(finalAmount),
      currency,
      correspondent,
      phone,
      description,
    });

    if (result.status === 'REJECTED') {
      await prisma.payment.update({
        where: { depositId },
        data: { status: 'FAILED', failureReason: result.rejectionReason?.rejectionCode },
      });
      log.warn('[PawaPay] Dépôt rejeté', { depositId, rejectionReason: result.rejectionReason });
      return res.status(422).json({
        success: false,
        error: 'Dépôt refusé par PawaPay',
        reason: result.rejectionReason,
      });
    }

    return res.status(201).json({
      success: true,
      depositId,
      status: result.status,
      message: 'Veuillez confirmer le paiement sur votre téléphone.',
      // Ce que le client doit faire sur son téléphone (composer #120#…, ou attendre la demande de PIN)
      approval: await getOperatorApproval(correspondent),
    });
  } catch (error) {
    log.error('[PawaPay] Erreur création dépôt', { error, userId, planId });
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}

// ============================================================
// Initier un remboursement (admin uniquement)
// POST /api/pawapay/refund
// ============================================================
export async function createRefund(req: AuthenticatedRequest, res: Response) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Accès refusé' });
  }

  const { depositId, amount, reason } = req.body;

  if (!depositId || !amount) {
    return res.status(400).json({ error: 'depositId et amount requis' });
  }

  const payment = await prisma.payment.findUnique({ where: { depositId } });
  if (!payment) return res.status(404).json({ error: 'Paiement introuvable' });
  if (payment.status !== 'COMPLETED') {
    return res.status(422).json({ error: 'Seul un paiement COMPLETED peut être remboursé' });
  }

  const refundId = crypto.randomUUID();

  try {
    await prisma.refund.create({
      data: {
        refundId,
        paymentId: payment.id,
        amount: String(amount),
        currency: payment.currency,
        status: 'PENDING',
        reason: reason ?? null,
      },
    });

    const result = await initiateRefund({ refundId, depositId, amount: String(amount) });

    if (result.status === 'REJECTED') {
      await prisma.refund.update({
        where: { refundId },
        data: { status: 'FAILED' },
      });
      return res.status(422).json({ error: 'Remboursement refusé', reason: result.rejectionReason });
    }

    return res.status(201).json({ success: true, refundId, status: result.status });
  } catch (error) {
    log.error('[PawaPay] Erreur création remboursement', { error, depositId });
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}

// ============================================================
// Statut d'un paiement (frontend)
// GET /api/pawapay/deposit/:depositId/status
// ============================================================
const lastReconcileAt = new Map<string, number>();

export async function getDepositStatus(req: AuthenticatedRequest, res: Response) {
  const userId = req.user?.id;
  const { depositId } = req.params;

  const payment = await prisma.payment.findUnique({ where: { depositId } });

  if (!payment) return res.status(404).json({ error: 'Paiement introuvable' });
  // Un utilisateur connecté ne peut consulter que ses propres paiements.
  // Les paiements anonymes (payment.userId=null) sont accessibles via depositId (UUID secret).
  // Échéance ou lien de paiement : page ouverte par lien, souvent sans être connecté — même règle.
  const ownMeta = (payment.metadata as Record<string, unknown> | null) ?? {};
  const openedByLink = Boolean(ownMeta.installmentPlanId || ownMeta.paymentLinkToken);
  if (payment.userId !== null && !openedByLink && req.user?.role !== 'admin' && payment.userId !== userId) {
    return res.status(403).json({ error: 'Accès refusé' });
  }

  // Webhook en retard ou perdu : passé 20 s, on interroge PawaPay (au plus toutes les 15 s par dépôt)
  let status = payment.status;
  let failureReason = payment.failureReason;
  const awaitingPawaPay = status === 'PENDING' || (status === 'FAILED' && payment.failureReason === NOT_RECEIVED_REASON);
  if (awaitingPawaPay && Date.now() - payment.created_at.getTime() > 20_000) {
    const last = lastReconcileAt.get(depositId) ?? 0;
    if (Date.now() - last > 15_000) {
      lastReconcileAt.set(depositId, Date.now());
      if (lastReconcileAt.size > 5000) lastReconcileAt.clear();
      try {
        await reconcileDeposit(depositId);
        const fresh = await prisma.payment.findUnique({ where: { depositId }, select: { status: true, failureReason: true } });
        status = fresh?.status ?? status;
        failureReason = fresh ? fresh.failureReason : failureReason;
      } catch (err) {
        log.warn('[PawaPay] Vérification de statut impossible', { depositId, err: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  return res.json({
    depositId: payment.depositId,
    status,
    failureReason: status === 'FAILED' ? failureReason : null,
    planId: payment.planId,
    amount: payment.amount,
    currency: payment.currency,
    created_at: payment.created_at,
  });
}
