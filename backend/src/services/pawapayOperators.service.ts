// Opérateurs réellement actifs sur NOTRE compte PawaPay, et façon dont le client valide.
//
// Deux pièges découverts le 20/12/2026 en relisant les échecs de paiement :
//  - Orange et MTN en Côte d'Ivoire, Orange et Free au Sénégal n'affichent pas toujours de demande
//    de PIN : le client doit composer un code (#120#, *133#…). Le site lui disait d'attendre, et le
//    paiement expirait (15 des 16 échecs PAYMENT_NOT_APPROVED venaient d'Orange CI).
//  - des opérateurs non activés étaient proposés : refus systématique (DEPOSITS_NOT_ALLOWED).
//
// Tout vient de GET /v2/active-conf. Si PawaPay ne répond pas, on ne bloque rien : codes de secours.

import { log } from '../config/logger';

export interface OperatorApproval {
  /** 'manual' : composer un code ; 'prompt' : demande de PIN automatique ; 'redirect' : page Wave */
  mode: 'manual' | 'prompt' | 'redirect';
  /** Étapes à suivre sur le téléphone (mode manual) */
  steps: string[];
}

const FALLBACK_STEPS: Record<string, string[]> = {
  ORANGE_CIV: ['Composez #120#', 'Entrez le code PIN'],
  MTN_MOMO_CIV: ['Composez *133#', 'Sélectionnez 1 - Valider retrait et paiement', 'Sélectionnez 1 - Sélectionnez votre transaction en attente', 'Entrez le code PIN'],
  ORANGE_SEN: ['Composez #144#', 'Entrez le code PIN'],
  FREE_SEN: ['Composez #150#', 'Entrez le code PIN'],
};

const TTL_MS = 30 * 60_000;
const RETRY_MS = 60_000;
let cache: { at: number; operators: Map<string, OperatorApproval> | null } | null = null;
let inflight: Promise<Map<string, OperatorApproval> | null> | null = null;

/** Lecture tolérante de la configuration : opérateur → mode de validation (dépôts ouverts seulement). */
export function parseActiveConf(conf: any): Map<string, OperatorApproval> {
  const out = new Map<string, OperatorApproval>();
  for (const country of conf?.countries ?? []) {
    for (const p of country?.providers ?? []) {
      for (const cur of p?.currencies ?? []) {
        const d = cur?.operationTypes?.DEPOSIT;
        if (!p?.provider || !d || d.status === 'CLOSED') continue;
        const channel = d.pinPromptInstructions?.channels?.find((c: any) => c?.type === 'USSD') ?? d.pinPromptInstructions?.channels?.[0];
        const steps = (channel?.instructions?.fr ?? [])
          .map((s: any) => s?.text)
          .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0);
        out.set(p.provider, d.authType === 'REDIRECT_AUTH'
          ? { mode: 'redirect', steps: [] }
          : d.pinPrompt === 'MANUAL'
            ? { mode: 'manual', steps: steps.length ? steps : FALLBACK_STEPS[p.provider] ?? [] }
            : { mode: 'prompt', steps: [] });
      }
    }
  }
  return out;
}

async function load(): Promise<Map<string, OperatorApproval> | null> {
  const url = process.env.PAWAPAY_API_URL ?? 'https://api.pawapay.io';
  const token = process.env.PAWAPAY_API_TOKEN;
  if (!token || process.env.NODE_ENV === 'test') return null;
  try {
    const res = await fetch(`${url}/v2/active-conf?operationType=DEPOSIT`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parseActiveConf(await res.json());
    return parsed.size > 0 ? parsed : null;
  } catch (err) {
    log.warn('[PawaPay] Configuration des opérateurs illisible — codes de secours utilisés', { err: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

async function activeOperators(): Promise<Map<string, OperatorApproval> | null> {
  const ttl = cache?.operators ? TTL_MS : RETRY_MS;
  if (cache && Date.now() - cache.at < ttl) return cache.operators;
  inflight ??= load()
    .then((operators) => {
      // Échec de lecture : on garde la dernière configuration connue
      cache = { at: Date.now(), operators: operators ?? cache?.operators ?? null };
      return cache.operators;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

/** Faux uniquement si PawaPay a répondu et que l'opérateur n'y figure pas (dans le doute : vrai). */
export async function isOperatorActive(correspondent: string): Promise<boolean> {
  const ops = await activeOperators();
  return ops ? ops.has(correspondent.trim().toUpperCase()) : true;
}

export async function getOperatorApproval(correspondent: string): Promise<OperatorApproval> {
  const key = correspondent.trim().toUpperCase();
  const ops = await activeOperators();
  const known = ops?.get(key);
  if (known) return known;
  if (key.startsWith('WAVE')) return { mode: 'redirect', steps: [] };
  return FALLBACK_STEPS[key] ? { mode: 'manual', steps: FALLBACK_STEPS[key] } : { mode: 'prompt', steps: [] };
}

export const OPERATOR_INACTIVE_MESSAGE =
  "Cet opérateur n'est pas disponible pour le moment. Choisissez un autre moyen de paiement ou contactez-nous.";
