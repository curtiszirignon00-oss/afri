import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/database';
import { log } from '../config/logger';
import { initiateDeposit, resolveChargeCurrency, UNSUPPORTED_COUNTRY_MESSAGE } from '../services/pawapay.service';
import { getOperatorApproval, isOperatorActive, OPERATOR_INACTIVE_MESSAGE } from '../services/pawapayOperators.service';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';

/** Délai pendant lequel une demande non validée bloque une nouvelle tentative sur le même lien. */
const LINK_LOCK_MS = 10 * 60_000;

// POST /api/payment-links — admin seulement
export async function createPaymentLink(req: Request, res: Response) {
  const { planId, planName, amount, currency = 'XOF', email, firstName, note, expiresInDays = 7 } = req.body;

  if (!planId || !planName || !amount) {
    return res.status(400).json({ message: 'planId, planName et amount sont requis.' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

  const link = await prisma.paymentLink.create({
    data: { token, planId, planName, amount: Number(amount), currency, email, firstName, note, expiresAt },
  });

  const url = `https://www.africbourse.com/pay/${token}`;
  log.info('[PaymentLink] Lien créé', { id: link.id, planId, amount, email, url });

  return res.status(201).json({ url, token, expiresAt });
}

// GET /api/payment-links/:token — public
export async function getPaymentLink(req: Request, res: Response) {
  const { token } = req.params;

  const link = await prisma.paymentLink.findUnique({ where: { token } });

  if (!link) return res.status(404).json({ message: 'Lien introuvable.' });
  if (link.used) return res.status(410).json({ message: 'Ce lien a déjà été utilisé.' });
  if (new Date() > link.expiresAt) return res.status(410).json({ message: 'Ce lien a expiré.' });

  return res.json({
    planId: link.planId,
    planName: link.planName,
    amount: link.amount,
    currency: link.currency,
    email: link.email,
    firstName: link.firstName,
    note: link.note,
    expiresAt: link.expiresAt,
  });
}

// POST /api/payment-links/:token/pay — public (pas d'auth requise)
export async function payViaLink(req: Request, res: Response) {
  const { token } = req.params;
  const { correspondent, phone } = req.body;

  if (!correspondent || !phone) {
    return res.status(400).json({ message: 'correspondent et phone sont requis.' });
  }
  if (typeof phone !== 'string' || !/^\d{8,15}$/.test(phone)) {
    return res.status(400).json({ message: 'Numéro de téléphone invalide.' });
  }
  // Devise déduite du pays de l'opérateur (XOF/XAF) — jamais celle envoyée par le client
  const chargeCurrency = resolveChargeCurrency(correspondent);
  if (!chargeCurrency) {
    return res.status(400).json({ message: UNSUPPORTED_COUNTRY_MESSAGE });
  }

  const link = await prisma.paymentLink.findUnique({ where: { token } });

  if (!link) return res.status(404).json({ message: 'Lien introuvable.' });
  if (link.used) return res.status(410).json({ message: 'Ce lien a déjà été utilisé.' });
  if (new Date() > link.expiresAt) return res.status(410).json({ message: 'Ce lien a expiré.' });

  if (!(await isOperatorActive(correspondent))) {
    return res.status(400).json({ message: OPERATOR_INACTIVE_MESSAGE, error: OPERATOR_INACTIVE_MESSAGE });
  }

  // Une seule demande à la fois : sans quoi deux validations successives débiteraient deux fois
  if (link.depositId) {
    const previous = await prisma.payment.findUnique({ where: { depositId: link.depositId }, select: { status: true, created_at: true } });
    if (previous?.status === 'COMPLETED') return res.status(410).json({ message: 'Ce lien a déjà été utilisé.', error: 'Ce lien a déjà été utilisé.' });
    if (previous?.status === 'PENDING' && Date.now() - previous.created_at.getTime() < LINK_LOCK_MS) {
      const message = 'Un paiement est déjà en cours pour ce lien. Validez-le sur votre téléphone ou réessayez dans quelques minutes.';
      return res.status(409).json({ message, error: message });
    }
  }

  const depositId = crypto.randomUUID();
  const description = `AfriBourse ${link.planName}`.slice(0, 22);
  // Lien en francs CFA (cas normal) : XOF ou XAF selon le pays. Sinon, la devise fixée par l'admin.
  const currency = link.currency === 'XOF' || link.currency === 'XAF' ? chargeCurrency : link.currency;
  const email = link.email?.trim().toLowerCase() || null;

  // Trace en base AVANT l'appel : sans cette ligne, l'encaissement n'était relié à rien
  // (webhook « paiement introuvable », aucune confirmation, absent du tableau de bord).
  const buyer = email ? await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }) : null;
  await prisma.payment.create({
    data: {
      depositId,
      userId: buyer?.id ?? null,
      planId: link.planId,
      planName: link.planName,
      amount: String(link.amount),
      currency,
      correspondent,
      phone,
      status: 'PENDING',
      metadata: {
        paymentLinkToken: token,
        ...(email ? { registrationEmail: email } : {}),
        ...(link.firstName ? { registrationName: link.firstName } : {}),
      },
    },
  });
  await prisma.paymentLink.update({ where: { token }, data: { depositId } });

  let result;
  try {
    result = await initiateDeposit({ depositId, amount: String(link.amount), currency, correspondent, phone, description });
  } catch (err) {
    // Issue inconnue (réseau) : le paiement reste PENDING, le rattrapage le relira chez PawaPay
    log.error('[PaymentLink] Erreur initiation dépôt', { depositId, err: err instanceof Error ? err.message : String(err) });
    const message = 'La demande n’a pas pu être confirmée. Attendez quelques minutes avant de réessayer, pour éviter un double paiement.';
    return res.status(502).json({ message, error: message });
  }

  if (result.status !== 'REJECTED') {
    // Le lien n'est marqué « utilisé » qu'une fois l'argent reçu (processVerifiedDeposit) :
    // un client qui laisse expirer la demande peut réessayer avec le même lien.
    log.info('[PaymentLink] Paiement initié', { depositId, amount: link.amount });
    return res.json({ status: 'ACCEPTED', depositId, approval: await getOperatorApproval(correspondent) });
  }

  const rejCode = result.rejectionReason?.rejectionCode ?? '';
  await prisma.payment.update({ where: { depositId }, data: { status: 'FAILED', failureReason: rejCode || 'REJECTED' } });
  log.warn('[PaymentLink] Paiement refusé', { depositId, rejCode });
  return res.status(422).json({
    status: 'REJECTED',
    reason: result.rejectionReason,
    error: 'Le paiement a été refusé. Vérifiez le numéro et l’opérateur, puis réessayez.',
  });
}
