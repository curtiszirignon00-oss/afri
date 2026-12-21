import { log } from '../config/logger';

const PAWAPAY_API_URL = process.env.PAWAPAY_API_URL ?? 'https://api.pawapay.io';
const PAWAPAY_API_TOKEN = process.env.PAWAPAY_API_TOKEN ?? '';

// Vérification d'initialisation : sans token, tous les paiements échoueraient en silence (401)
if (!PAWAPAY_API_TOKEN) {
  log.error('[PawaPay] PAWAPAY_API_TOKEN absent — aucun paiement Mobile Money ne pourra aboutir');
} else {
  log.info(`[PawaPay] Initialisé — ${PAWAPAY_API_URL.includes('sandbox') ? 'SANDBOX (test)' : 'PRODUCTION'} (${PAWAPAY_API_URL})`);
}

export function isPawaPayConfigured(): boolean {
  return Boolean(PAWAPAY_API_TOKEN);
}

export interface PawaPayDepositRequest {
  depositId: string;      // UUID v4 unique généré côté AfriBourse
  amount: string;         // Ex: "9900"
  currency: string;       // "XOF"
  correspondent: string;  // "ORANGE_MONEY_BF", "MTN_MOMO_BJ", etc.
  phone: string;          // MSISDN sans "+", ex: "22670000000"
  description: string;    // Ex: "AfriBourse Investisseur+"
}

export interface PawaPayRefundRequest {
  refundId: string;   // UUID v4 unique généré côté AfriBourse
  depositId: string;  // UUID du dépôt original
  amount: string;
  description?: string;
}

export interface PawaPayDepositResponse {
  depositId: string;
  status: 'ACCEPTED' | 'REJECTED' | string;
  created: string;
  rejectionReason?: { rejectionCode: string; rejectionMessage: string };
}

export interface PawaPayRefundResponse {
  refundId: string;
  status: 'ACCEPTED' | 'REJECTED' | string;
  created: string;
  rejectionReason?: { rejectionCode: string; rejectionMessage: string };
}

export interface PawaPayDepositCallback {
  depositId: string;
  status: 'COMPLETED' | 'FAILED' | string;
  requestedAmount: string;
  depositedAmount?: string;
  currency: string;
  correspondent: string;
  payer: { type: string; address: { value: string } };
  customerTimestamp: string;
  created: string;
  depositedTimestamp?: string;
  respondedTimestamp?: string;
  failureReason?: { failureCode: string; failureMessage: string };
  metadata?: Record<string, string>[];
}

export interface PawaPayRefundCallback {
  refundId: string;
  depositId: string;
  status: 'COMPLETED' | 'FAILED' | string;
  amount: string;
  currency: string;
  created: string;
  respondedTimestamp?: string;
  failureReason?: { failureCode: string; failureMessage: string };
}

/**
 * Libellé accepté par PawaPay : 4 à 22 caractères, lettres sans accent, chiffres et espaces.
 * « AfriBourse Investisseur+ » était refusé à cause du « + » (PARAMETER_INVALID).
 */
export function toStatementText(raw: string): string {
  const clean = raw
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22)
    .trim();
  return clean.length >= 4 ? clean : 'AfriBourse';
}

/**
 * Initie un dépôt Mobile Money via l'API PawaPay.
 * Auth : Bearer token uniquement (clé privée optionnelle — non activée).
 */
export async function initiateDeposit(
  params: PawaPayDepositRequest,
): Promise<PawaPayDepositResponse> {
  const body = JSON.stringify({
    depositId: params.depositId,
    amount: params.amount,
    currency: params.currency,
    correspondent: params.correspondent,
    payer: {
      type: 'MSISDN',
      address: { value: params.phone },
    },
    customerTimestamp: new Date().toISOString(),
    statementDescription: toStatementText(params.description),
  });

  const response = await fetch(`${PAWAPAY_API_URL}/deposits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PAWAPAY_API_TOKEN}`,
    },
    body,
  });

  if (!response.ok) {
    const errorText = await response.text();
    log.error('[PawaPay] Erreur initiation dépôt', { status: response.status, body: errorText });
    throw new Error(`PawaPay deposit error: ${response.status} — ${errorText}`);
  }

  return response.json() as Promise<PawaPayDepositResponse>;
}

/**
 * Initie un remboursement via l'API PawaPay.
 */
export async function initiateRefund(
  params: PawaPayRefundRequest,
): Promise<PawaPayRefundResponse> {
  const body = JSON.stringify({
    refundId: params.refundId,
    depositId: params.depositId,
    amount: params.amount,
    ...(params.description ? { statementDescription: toStatementText(params.description) } : {}),
  });

  const response = await fetch(`${PAWAPAY_API_URL}/refunds`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PAWAPAY_API_TOKEN}`,
    },
    body,
  });

  if (!response.ok) {
    const errorText = await response.text();
    log.error('[PawaPay] Erreur initiation remboursement', { status: response.status, body: errorText });
    throw new Error(`PawaPay refund error: ${response.status} — ${errorText}`);
  }

  return response.json() as Promise<PawaPayRefundResponse>;
}

// ─── Payment Page (widget) — utilisé pour Wave (pas dispo en dépôt direct) ─────

export interface PawaPayPaymentPageRequest {
  depositId: string;       // UUID — devient l'ID du dépôt
  returnUrl: string;       // URL de retour après paiement
  amount?: string;         // ex "35000" (string, sans zéro non significatif)
  country?: string;        // ISO 3166-1 alpha-3, ex "CIV"
  reason?: string;         // <= 50 car. — affiché au client
  statementDescription?: string; // 4-22 car. alphanum + espaces
  language?: 'EN' | 'FR';
}

export interface PawaPayPaymentPageResponse {
  redirectUrl: string;
}

/**
 * Crée une session Payment Page PawaPay et renvoie l'URL de redirection.
 * La complétion arrive ensuite via le webhook /deposits classique (même depositId).
 */
export async function initiatePaymentPageSession(
  params: PawaPayPaymentPageRequest,
): Promise<PawaPayPaymentPageResponse> {
  const body = JSON.stringify({
    depositId: params.depositId,
    returnUrl: safeReturnUrl(params.returnUrl),
    ...(params.amount ? { amount: params.amount } : {}),
    ...(params.country ? { country: params.country } : {}),
    ...(params.reason ? { reason: params.reason } : {}),
    ...(params.statementDescription ? { statementDescription: toStatementText(params.statementDescription) } : {}),
    language: params.language ?? 'FR',
  });

  const response = await fetch(`${PAWAPAY_API_URL}/v1/widget/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PAWAPAY_API_TOKEN}`,
    },
    body,
  });

  if (!response.ok) {
    const errorText = await response.text();
    log.error('[PawaPay] Erreur création session Payment Page', { status: response.status, body: errorText });
    throw new Error(`PawaPay payment page error: ${response.status} — ${errorText}`);
  }

  return response.json() as Promise<PawaPayPaymentPageResponse>;
}

// ─── Vérification d'un dépôt (source de vérité) ──────────────────────────────

/**
 * Lit l'état réel d'un dépôt chez PawaPay (GET /deposits/{depositId}).
 * Le corps d'un webhook n'est JAMAIS cru sur parole : n'importe qui peut appeler
 * l'URL du webhook. On n'accorde un accès qu'après cette vérification.
 * Renvoie null si PawaPay ne connaît pas ce dépôt ; lève une erreur si l'API est injoignable.
 */
export async function getDeposit(depositId: string): Promise<PawaPayDepositCallback | null> {
  const response = await fetch(`${PAWAPAY_API_URL}/deposits/${encodeURIComponent(depositId)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${PAWAPAY_API_TOKEN}` },
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    const errorText = await response.text();
    log.error('[PawaPay] Erreur lecture dépôt', { status: response.status, body: errorText, depositId });
    throw new Error(`PawaPay get deposit error: ${response.status}`);
  }

  // L'API v1 renvoie un tableau (vide si inconnu)
  const data = (await response.json()) as PawaPayDepositCallback[] | PawaPayDepositCallback;
  const deposit = Array.isArray(data) ? data[0] : data;
  return deposit && deposit.depositId ? deposit : null;
}

/**
 * Lit l'état réel d'un remboursement chez PawaPay (GET /refunds/{refundId}).
 * Même principe que getDeposit : le corps du webhook n'est jamais cru sur parole.
 * Renvoie null si PawaPay ne connaît pas ce remboursement ; lève une erreur si l'API est injoignable.
 */
export async function getRefund(refundId: string): Promise<PawaPayRefundCallback | null> {
  const response = await fetch(`${PAWAPAY_API_URL}/refunds/${encodeURIComponent(refundId)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${PAWAPAY_API_TOKEN}` },
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    const errorText = await response.text();
    log.error('[PawaPay] Erreur lecture remboursement', { status: response.status, body: errorText, refundId });
    throw new Error(`PawaPay get refund error: ${response.status}`);
  }

  const data = (await response.json()) as PawaPayRefundCallback[] | PawaPayRefundCallback;
  const refund = Array.isArray(data) ? data[0] : data;
  return refund && refund.refundId ? refund : null;
}

// ─── URL de retour après paiement ─────────────────────────────────────────────
// Le navigateur propose l'URL de retour (il connaît son domaine : www, sans www, local…).
// On ne l'accepte que si elle pointe vers l'un de NOS sites ; sinon, retour par défaut.
// Sans ce contrôle, un lien de paiement pourrait renvoyer l'acheteur vers un site tiers.
const DEFAULT_RETURN_URL = `${(process.env.FRONTEND_URL ?? 'https://www.africbourse.com').replace(/\/+$/, '')}/paiement/retour`;

function allowedReturnOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const raw of [process.env.FRONTEND_URL, ...(process.env.CORS_ORIGIN ?? '').split(',')]) {
    const value = (raw ?? '').trim();
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // entrée mal formée : ignorée
    }
  }
  return origins;
}

export function safeReturnUrl(candidate: unknown): string {
  if (typeof candidate !== 'string' || candidate.length > 500) return DEFAULT_RETURN_URL;
  try {
    const url = new URL(candidate);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      && allowedReturnOrigins().has(url.origin)) {
      return url.toString();
    }
  } catch {
    // pas une URL absolue
  }
  return DEFAULT_RETURN_URL;
}

// ─── Devise de facturation ────────────────────────────────────────────────────
// Tous les prix sont en francs CFA. La devise n'est JAMAIS prise chez le client : elle est
// déduite du pays de l'opérateur (suffixe du correspondent, ex. ORANGE_CIV → CIV).
// XOF (UEMOA) et XAF (CEMAC) ont la même valeur : le montant affiché reste le même.
// Les autres devises (GHS, UGX, RWF…) ne sont pas encore acceptées : facturer le même
// chiffre dans une autre monnaie reviendrait à vendre à un tout autre prix.
const COUNTRY_CHARGE_CURRENCY: Record<string, 'XOF' | 'XAF'> = {
  CIV: 'XOF', SEN: 'XOF', BFA: 'XOF', MLI: 'XOF', BEN: 'XOF', TGO: 'XOF', NER: 'XOF',
  CMR: 'XAF', COG: 'XAF', GAB: 'XAF',
};

export const UNSUPPORTED_COUNTRY_MESSAGE =
  "Le paiement en ligne n'est pas encore disponible dans ce pays. Contactez-nous pour régler votre commande.";

/** Devise à facturer pour un correspondent PawaPay, ou null si le pays n'est pas accepté. */
export function resolveChargeCurrency(correspondent: unknown): 'XOF' | 'XAF' | null {
  if (typeof correspondent !== 'string') return null;
  const country = correspondent.trim().toUpperCase().split('_').pop() ?? '';
  return COUNTRY_CHARGE_CURRENCY[country] ?? null;
}
