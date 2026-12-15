/**
 * Modèles IA de SIMBA — source de vérité unique.
 *
 *  - SIMBA Analyste       → modèle de raisonnement (tool-calling BRVM, analyses de titres)
 *  - SIMBA Coach éducatif → tuteur, coach, concepts, quiz, portefeuille
 *
 * Chaque usage suit une CHAÎNE de routes (cf. providers.ts) : le premier modèle est le
 * meilleur pour la tâche, les suivants prennent le relais dès qu'une limite gratuite est
 * atteinte ou qu'un modèle tombe. Tout est surchargeable via .env sans redéploiement de code.
 */

import type Groq from 'groq-sdk';
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
} from 'groq-sdk/resources/chat/completions';
import { Route, completeChain, routeKey } from './providers';

export const SIMBA_ANALYST_MODEL =
  process.env.SIMBA_ANALYST_MODEL || 'openai/gpt-oss-120b';

export const SIMBA_COACH_MODEL =
  process.env.SIMBA_COACH_MODEL || 'qwen/qwen3.8-27b';

/** Modèle de secours du Coach (tuteur) si le modèle principal est indisponible */
export const SIMBA_COACH_FALLBACK_MODEL =
  process.env.SIMBA_COACH_FALLBACK_MODEL || 'openai/gpt-oss-20b';

/** Modèle de secours si le modèle analyste est indisponible / déprécié côté Groq */
export const SIMBA_ANALYST_FALLBACK_MODEL =
  process.env.SIMBA_ANALYST_FALLBACK_MODEL || 'qwen/qwen3.8-27b';

/** Modèle rapide pour les textes courts (question Pulse, résumé watchlist) */
export const SIMBA_FAST_MODEL =
  process.env.GROQ_MODEL_FAST || 'openai/gpt-oss-20b';

/** Deuxième fournisseur gratuit (clé GEMINI_API_KEY) : relais quand Groq est en limite */
export const SIMBA_GEMINI_MODEL =
  process.env.SIMBA_GEMINI_MODEL || 'gemini-3.5-flash-lite';

// ─── Chaînes de routes ────────────────────────────────────────────────────────

const groqRoute = (model: string): Route => ({ provider: 'groq', model });
const ANALYST = groqRoute(SIMBA_ANALYST_MODEL);
const ANALYST_FALLBACK = groqRoute(SIMBA_ANALYST_FALLBACK_MODEL);
const COACH = groqRoute(SIMBA_COACH_MODEL);
const COACH_FALLBACK = groqRoute(SIMBA_COACH_FALLBACK_MODEL);
const FAST = groqRoute(SIMBA_FAST_MODEL);
const GEMINI: Route = { provider: 'gemini', model: SIMBA_GEMINI_MODEL };

function dedupe(routes: Route[]): Route[] {
  const seen = new Set<string>();
  return routes.filter((r) => (seen.has(routeKey(r)) ? false : (seen.add(routeKey(r)), true)));
}

export const CHAINS = {
  /** Analyses, diagnostics, comparaisons : le meilleur modèle, puis des relais de qualité décroissante */
  // qwen en DERNIER : testé le 15/12/2026 sur les questions de fondamentaux, il n'appelle pas les
  // outils et invente des tableaux entiers (faux tickers, CA de SONATEL à 493 Mds au lieu de 1 923).
  // gpt-oss-20b et Gemini, eux, consultent les outils. qwen ne sert que si tout le reste est indisponible.
  analysis: dedupe([ANALYST, FAST, GEMINI, ANALYST_FALLBACK]),
  /** Questions courtes : même premier modèle (réflexion réduite), mais relais rapides d'abord */
  simple: dedupe([ANALYST, FAST, GEMINI, ANALYST_FALLBACK]),
  /** Tuteur pédagogique */
  tutor: dedupe([COACH, GEMINI, COACH_FALLBACK, ANALYST]),
  /** Textes courts générés en tâche de fond */
  short: dedupe([FAST, GEMINI, COACH]),
  /**
   * Données réelles de l'utilisateur (portefeuille importé, relevés SGI) : Groq uniquement.
   * L'offre gratuite de Gemini peut réutiliser les contenus envoyés ; on n'y envoie donc
   * ni relevé ni portefeuille réel.
   */
  private: dedupe([ANALYST, ANALYST_FALLBACK, FAST]),
} satisfies Record<string, Route[]>;

export type ChainName = keyof typeof CHAINS;

/** Chaîne pour un appel qui nomme son modèle : ce modèle d'abord, puis les relais habituels. */
export function chainFor(model: string, opts: { privateData?: boolean } = {}): Route[] {
  const relays = opts.privateData ? [COACH, FAST, ANALYST] : [GEMINI, COACH, FAST, ANALYST];
  return dedupe([groqRoute(model), ...relays]);
}

// ─── Paramètres de réflexion ──────────────────────────────────────────────────

/** Modèles de raisonnement qui émettent un bloc <think> si on ne le masque pas (gpt-oss renvoie déjà un contenu propre) */
export function isReasoningModel(model: string): boolean {
  return /deepseek-r1|qwq|qwen3/i.test(model);
}

/**
 * `reasoning_format: 'hidden'` retire la chaîne de pensée de la réponse.
 * Conservé pour les appelants existants : providers.adaptParams l'applique désormais
 * automatiquement à chaque route.
 */
export function reasoningParams(model: string): Record<string, unknown> {
  return isReasoningModel(model) ? { reasoning_format: 'hidden' } : {};
}

/**
 * Paramètres pour les textes courts (question Pulse, résumé watchlist).
 * gpt-oss raisonne avant d'écrire et sa réflexion consomme max_tokens : avec 120-200
 * tokens, la réponse sortait vide ou coupée en pleine phrase. Réflexion minimale ici.
 */
export function shortTextParams(model: string): Record<string, unknown> {
  return /gpt-oss/i.test(model) ? { reasoning_effort: 'low' } : reasoningParams(model);
}

// ─── Appels non diffusés ──────────────────────────────────────────────────────

/**
 * Appel pour SIMBA Analyste (analyse rapide, anciennes routes) : chaîne « analysis ».
 * Le paramètre `_groq` est conservé pour les appelants existants ; les clients sont
 * désormais gérés par providers.ts.
 */
export async function createAnalystCompletion(
  _groq: Groq | null,
  params: Omit<ChatCompletionCreateParamsNonStreaming, 'model'>,
  source = 'analyst',
): Promise<ChatCompletion> {
  const { completion } = await completeChain(CHAINS.analysis, params as Record<string, unknown>, source);
  return completion;
}

/**
 * Appel instrumenté : le modèle demandé d'abord, puis les relais si sa limite est atteinte
 * ou s'il est en panne. Succès et échecs alimentent la surveillance (aiHealth.ts).
 * `privateData: true` écarte Gemini (données réelles de l'utilisateur).
 */
export async function trackedCompletion(
  _groq: Groq | null,
  params: ChatCompletionCreateParamsNonStreaming,
  source: string,
  opts: { privateData?: boolean } = {},
): Promise<ChatCompletion> {
  const { completion } = await completeChain(chainFor(params.model, opts), params as unknown as Record<string, unknown>, source);
  return completion;
}

/** Tokens consommés par un appel (null si non renvoyé par le provider). */
export function tokensOf(completion: ChatCompletion | null | undefined): number | null {
  return completion?.usage?.total_tokens ?? null;
}

/** Filet de sécurité : retire tout bloc de réflexion résiduel (<think> de qwen, <thought> de Gemma) */
export function stripReasoning(text: string): string {
  return text.replace(/<(think|thought)>[\s\S]*?(<\/\1>|$)/gi, '').trim();
}
