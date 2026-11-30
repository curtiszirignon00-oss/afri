/**
 * Routage multi-fournisseurs de SIMBA — Groq + Gemini, tous deux en offre gratuite.
 *
 * Pourquoi : les limites gratuites s'appliquent PAR MODÈLE (Groq : 8 000 tokens/min et
 * 1 000 requêtes/jour). Avant, une limite atteinte faisait attendre l'utilisateur jusqu'à
 * 75 s (le SDK réessayait le même modèle). Ici, chaque appel suit une « chaîne » de routes :
 * à la première limite ou panne, on passe immédiatement à la route suivante, et la route
 * fautive est mise au repos le temps indiqué par le fournisseur.
 *
 * Gemini est appelé par son interface compatible OpenAI à travers le SDK Groq (aucune
 * dépendance ajoutée) : seule l'URL diffère, d'où le `fetch` qui la réécrit.
 */

import Groq from 'groq-sdk';
import type { ChatCompletion } from 'groq-sdk/resources/chat/completions';
import { log } from '../config/logger';
import { recordAIOutcome } from './aiHealth';
import { logModelCall } from './usageLog';

export type ProviderId = 'groq' | 'gemini';

export interface Route {
  provider: ProviderId;
  model: string;
}

export const routeKey = (r: Route) => `${r.provider}:${r.model}`;

// ─── Clients ──────────────────────────────────────────────────────────────────

const REQUEST_TIMEOUT_MS = 60_000;
/**
 * Délai pour OBTENIR le début d'un flux (pas pour le lire en entier). Groq répond d'ordinaire
 * en 1 à 3 s ; certaines requêtes restent pendantes (constaté le 24/11/2026) : au-delà de ce
 * délai on passe au modèle suivant au lieu de faire attendre l'utilisateur 60 s.
 */
const STREAM_OPEN_TIMEOUT_MS = 25_000;
const clients: Partial<Record<ProviderId, Groq | null>> = {};

/** null si la clé du fournisseur n'est pas configurée : la route est alors ignorée. */
function getClient(provider: ProviderId): Groq | null {
  if (provider in clients) return clients[provider] ?? null;

  if (provider === 'groq') {
    const apiKey = process.env.GROQ_API_KEY;
    // maxRetries: 0 — c'est la chaîne qui gère l'échec, pas une nouvelle tentative sur le même modèle
    clients.groq = apiKey ? new Groq({ apiKey, maxRetries: 0, timeout: REQUEST_TIMEOUT_MS }) : null;
  } else {
    const apiKey = process.env.GEMINI_API_KEY;
    clients.gemini = apiKey
      ? new Groq({
          apiKey,
          maxRetries: 0,
          timeout: REQUEST_TIMEOUT_MS,
          baseURL: 'https://generativelanguage.googleapis.com/v1beta',
          // Le SDK appelle …/openai/v1/chat/completions ; Gemini expose …/openai/chat/completions
          fetch: (url: any, init?: any) => fetch(String(url).replace('/openai/v1/', '/openai/'), init),
        })
      : null;
  }
  return clients[provider] ?? null;
}

export function isProviderConfigured(provider: ProviderId): boolean {
  return getClient(provider) !== null;
}

// ─── Mise au repos des routes en limite ou en panne ───────────────────────────

interface Cooldown {
  until: number;
  reason: string;
}

const cooldowns = new Map<string, Cooldown>();
const counters = new Map<string, { ok: number; rateLimited: number; failed: number; lastError?: string }>();

function counter(route: Route) {
  const k = routeKey(route);
  let c = counters.get(k);
  if (!c) { c = { ok: 0, rateLimited: 0, failed: 0 }; counters.set(k, c); }
  return c;
}

function coolingUntil(route: Route, now = Date.now()): number {
  const c = cooldowns.get(routeKey(route));
  return c && c.until > now ? c.until : 0;
}

type Failure = 'rate-limit' | 'model-gone' | 'auth' | 'transient' | 'request';

// ─── Quotas restants annoncés par le fournisseur ──────────────────────────────
// Groq renvoie ses compteurs dans les en-têtes de chaque réponse (requêtes du jour,
// tokens de la minute). Gemini n'en renvoie pas : ses quotas se lisent dans AI Studio.

interface Quota {
  requestsLimit: number | null;
  requestsRemaining: number | null;
  tokensPerMinuteLimit: number | null;
  tokensPerMinuteRemaining: number | null;
  at: number;
}

const quotas = new Map<string, Quota>();

function captureQuota(route: Route, headers: any): void {
  const num = (name: string): number | null => {
    const raw = headers?.get?.(name) ?? headers?.[name];
    const n = Number(raw);
    return raw != null && Number.isFinite(n) ? n : null;
  };
  const requestsLimit = num('x-ratelimit-limit-requests');
  if (requestsLimit == null) return;
  quotas.set(routeKey(route), {
    requestsLimit,
    requestsRemaining: num('x-ratelimit-remaining-requests'),
    tokensPerMinuteLimit: num('x-ratelimit-limit-tokens'),
    tokensPerMinuteRemaining: num('x-ratelimit-remaining-tokens'),
    at: Date.now(),
  });
}

function classify(err: any): { kind: Failure; cooldownMs: number } {
  const status: number | undefined = err?.status;
  const text = `${err?.error?.error?.code ?? ''} ${err?.code ?? ''} ${err?.message ?? ''}`.toLowerCase();

  if (status === 429) {
    // Durée donnée par le fournisseur ; bornée pour ne pas écarter une route trop longtemps
    const header = Number(err?.headers?.['retry-after'] ?? err?.headers?.get?.('retry-after'));
    const seconds = Number.isFinite(header) && header > 0 ? header : 60;
    return { kind: 'rate-limit', cooldownMs: Math.min(Math.max(seconds, 5), 3600) * 1000 };
  }
  if (/decommission|model_not_found|does not exist|no longer available|not found for api version/.test(text)) {
    return { kind: 'model-gone', cooldownMs: 30 * 60_000 };
  }
  if (status === 401 || status === 403) return { kind: 'auth', cooldownMs: 10 * 60_000 };
  if (!status || status >= 500 || status === 408) return { kind: 'transient', cooldownMs: 30_000 };
  // Autre 4xx (image refusée, appel d'outil mal formé…) : propre à ce modèle, pas de mise au repos
  return { kind: 'request', cooldownMs: 0 };
}

// ─── Adaptation des paramètres à chaque route ─────────────────────────────────

/**
 * Les paramètres de réflexion diffèrent selon le modèle :
 *  - qwen3 (Groq) émet un bloc <think> si on ne le masque pas → reasoning_format: 'hidden'
 *  - gpt-oss (Groq) accepte reasoning_effort ; sa réflexion consomme le quota
 *  - Gemini : rien à ajouter ; `max_completion_tokens` s'y appelle `max_tokens`
 */
export function adaptParams(route: Route, params: Record<string, unknown>): Record<string, unknown> {
  const { reasoning_format: _rf, reasoning_effort, model: _m, max_completion_tokens, ...rest } = params as any;
  const out: Record<string, unknown> = { ...rest, model: route.model };

  if (route.provider === 'groq') {
    if (max_completion_tokens != null) out.max_completion_tokens = max_completion_tokens;
    if (/qwen3|qwq|deepseek-r1/i.test(route.model)) out.reasoning_format = 'hidden';
    if (/gpt-oss/i.test(route.model) && reasoning_effort) out.reasoning_effort = reasoning_effort;
  } else {
    if (max_completion_tokens != null && out.max_tokens == null) out.max_tokens = max_completion_tokens;
    if (out.stream) out.stream_options = { include_usage: true };
  }
  return out;
}

// ─── Exécution d'une chaîne ───────────────────────────────────────────────────

async function runChain<T>(
  routes: Route[],
  source: string,
  call: (client: Groq, route: Route) => Promise<T>,
): Promise<{ result: T; route: Route; attempt: number; startedAt: number }> {
  const now = Date.now();
  const seen = new Set<string>();
  const usable = routes.filter((r) => {
    const k = routeKey(r);
    if (seen.has(k) || !getClient(r.provider)) return false;
    seen.add(k);
    return true;
  });
  if (!usable.length) throw new Error('Aucun fournisseur IA configuré (GROQ_API_KEY / GEMINI_API_KEY).');

  // Routes disponibles d'abord ; si toutes sont au repos, on tente celle qui en sort le plus tôt
  let order = usable.filter((r) => !coolingUntil(r, now));
  if (!order.length) order = [[...usable].sort((a, b) => coolingUntil(a, now) - coolingUntil(b, now))[0]];

  let lastErr: unknown;
  for (const route of order) {
    // Rang dans la chaîne d'origine : > 1 signifie que la réponse est obtenue en relais
    const attempt = usable.findIndex((r) => routeKey(r) === routeKey(route)) + 1;
    const startedAt = Date.now();
    try {
      const result = await call(getClient(route.provider)!, route);
      counter(route).ok++;
      recordAIOutcome(source, true);
      return { result, route, attempt, startedAt };
    } catch (err: any) {
      lastErr = err;
      const { kind, cooldownMs } = classify(err);
      const c = counter(route);
      c.lastError = `${err?.status ?? ''} ${String(err?.message ?? err).slice(0, 160)}`.trim();
      if (kind === 'rate-limit') c.rateLimited++; else c.failed++;
      if (cooldownMs) cooldowns.set(routeKey(route), { until: Date.now() + cooldownMs, reason: kind });
      logModelCall({ source, provider: route.provider, model: route.model, ok: false, failure: kind, attempt, durationMs: Date.now() - startedAt });

      // Une limite atteinte est le fonctionnement normal de l'offre gratuite : pas d'alerte.
      // Un modèle retiré ou une clé refusée demandent une action : alerte, même si le repli réussit.
      if (kind === 'model-gone' || kind === 'auth') recordAIOutcome(`${source} (${routeKey(route)})`, false, err);
      log.warn(`[SIMBA-Route] ${routeKey(route)} indisponible pour « ${source} » (${kind}${cooldownMs ? `, repos ${Math.round(cooldownMs / 1000)} s` : ''}) : ${c.lastError}`);
    }
  }

  recordAIOutcome(source, false, lastErr);
  throw lastErr;
}

/** Lance l'appel en récupérant aussi les en-têtes (quotas restants). */
async function createWithQuota<T>(client: Groq, route: Route, params: Record<string, unknown>): Promise<T> {
  const options = params.stream ? { timeout: STREAM_OPEN_TIMEOUT_MS } : undefined;
  const { data, response } = await (client.chat.completions.create(params as any, options) as any).withResponse();
  captureQuota(route, response?.headers);
  return data as T;
}

/** Appel simple (non diffusé) sur la première route disponible de la chaîne. */
export async function completeChain(
  routes: Route[],
  params: Record<string, unknown>,
  source: string,
): Promise<{ completion: ChatCompletion; route: Route }> {
  const { result, route, attempt, startedAt } = await runChain(routes, source, (client, r) =>
    createWithQuota<ChatCompletion>(client, r, adaptParams(r, { ...params, stream: false })));
  logModelCall({
    source, provider: route.provider, model: route.model, ok: true, attempt,
    tokens: result.usage?.total_tokens ?? 0, durationMs: Date.now() - startedAt,
  });
  return { completion: result, route };
}

/**
 * Ouvre un flux (réponse mot à mot) sur la première route disponible de la chaîne.
 * Le nombre de tokens n'est connu qu'à la fin du flux : l'appelant le transmet via
 * `report`, qui écrit la ligne du journal (une seule fois).
 */
export async function openChainStream(
  routes: Route[],
  params: Record<string, unknown>,
  source: string,
): Promise<{ stream: AsyncIterable<any>; route: Route; report: (tokens: number) => void }> {
  const { result, route, attempt, startedAt } = await runChain(routes, source, (client, r) =>
    createWithQuota<AsyncIterable<any>>(client, r, adaptParams(r, { ...params, stream: true })));
  let reported = false;
  const report = (tokens: number) => {
    if (reported) return;
    reported = true;
    logModelCall({ source, provider: route.provider, model: route.model, ok: true, attempt, tokens, durationMs: Date.now() - startedAt });
  };
  return { stream: result, route, report };
}

// ─── État du routage (tableau de bord admin) ──────────────────────────────────

export function getRouterState() {
  const now = Date.now();
  return {
    providers: { groq: isProviderConfigured('groq'), gemini: isProviderConfigured('gemini') },
    routes: [...counters.entries()].map(([key, c]) => {
      const cd = cooldowns.get(key);
      const q = quotas.get(key);
      return {
        route: key,
        ...c,
        restingSeconds: cd && cd.until > now ? Math.ceil((cd.until - now) / 1000) : 0,
        restingReason: cd && cd.until > now ? cd.reason : null,
        // Dernier état annoncé par le fournisseur (Groq uniquement) ; `quotaAgeSeconds` dit de quand il date
        quota: q ? {
          requestsLimit: q.requestsLimit, requestsRemaining: q.requestsRemaining,
          tokensPerMinuteLimit: q.tokensPerMinuteLimit, tokensPerMinuteRemaining: q.tokensPerMinuteRemaining,
          quotaAgeSeconds: Math.round((now - q.at) / 1000),
        } : null,
      };
    }),
  };
}

/** Réservé aux tests : remet à zéro repos et compteurs. */
export function resetRouterState(): void {
  cooldowns.clear();
  counters.clear();
  quotas.clear();
}
