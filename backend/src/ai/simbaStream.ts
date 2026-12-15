/**
 * Streaming SIMBA — réponses affichées mot à mot (Server-Sent Events sur POST).
 *
 * Protocole (une ligne `event:` + une ligne `data:` JSON par message) :
 *   status  { label }                 outil en cours (« Consultation des données de SNTS… »)
 *   delta   { text }                  morceau de réponse à ajouter
 *   reset   {}                        texte déjà affiché à effacer (le modèle a finalement appelé un outil)
 *   done    { messageId, toolCallsCount, error? }
 */

import type { Response } from 'express';
import type Groq from 'groq-sdk';
import { log } from '../config/logger';
import { Route, openChainStream, routeKey } from './providers';
import { reasoningEffortFor } from './tokenBudget';
import { ANALYST_TOOLS } from './analystTools';
import { TOOL_EXECUTORS } from '../services/brvmDataService';

// ─── Canal SSE ────────────────────────────────────────────────────────────────

export class SimbaSSE {
  private closed = false;

  constructor(private res: Response) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // désactive le buffering des proxys (nginx / Render)
    res.flushHeaders?.();
    res.on('close', () => { this.closed = true; });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  send(event: 'status' | 'delta' | 'reset' | 'done', data: Record<string, unknown>): void {
    if (this.closed) return;
    this.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // compression() met les réponses en tampon : flush() force l'envoi immédiat
    (this.res as any).flush?.();
  }

  end(): void {
    if (!this.closed) this.res.end();
    this.closed = true;
  }
}

// ─── Exécution des outils BRVM ────────────────────────────────────────────────

const TOOL_LABELS: Record<string, (a: any) => string> = {
  getStockData: (a) => `Consultation des données de ${a?.symbol ?? 'ce titre'}`,
  getPriceHistory: (a) => `Évolution du cours de ${a?.symbol ?? 'ce titre'}`,
  getLiquidity: (a) => (a?.symbol ? `Liquidité de ${a.symbol}` : Array.isArray(a?.symbols) && a.symbols.length ? `Liquidité de ${a.symbols.join(', ')}` : 'Classement de liquidité'),
  compareStocks: (a) => `Comparaison de ${Array.isArray(a?.symbols) ? a.symbols.join(', ') : 'plusieurs titres'}`,
  getSectorBenchmark: (a) => `Comparaison de ${a?.symbol ?? 'ce titre'} à son secteur`,
  getTopPerformers: () => 'Recherche des meilleurs et pires titres BRVM',
  getFinancialHistory: (a) => `Historique financier de ${a?.symbol ?? 'ce titre'}`,
  screenFundamentals: (a) => (Array.isArray(a?.symbols) && a.symbols.length ? `Comptes de ${a.symbols.join(', ')}` : `Tableau des fondamentaux${a?.sector ? ` (${a.sector})` : ''}`),
  getSimbaScore: (a) => (Array.isArray(a?.symbols) && a.symbols.length ? `Score SIMBA de ${a.symbols.join(', ')}` : 'Classement du Score SIMBA'),
};

export function toolStatusLabel(name: string, args: unknown): string {
  return (TOOL_LABELS[name]?.(args) ?? 'Consultation des données BRVM') + '…';
}

export async function executeAnalystTool(name: string, rawArgs: string): Promise<unknown> {
  const toolName = name as keyof typeof TOOL_EXECUTORS;
  let args: any = {};
  try { args = JSON.parse(rawArgs || '{}'); } catch {}
  log.debug(`[SIMBA Tool] ${toolName}(${JSON.stringify(args)})`);
  try {
    if (!TOOL_EXECUTORS[toolName]) return { error: `Outil "${toolName}" non disponible.` };
    return await TOOL_EXECUTORS[toolName](args);
  } catch (err: any) {
    log.error(`[SIMBA Tool Error] ${toolName}:`, err?.message);
    // Jamais le message brut (Prisma…) : le modèle le lisait comme une donnée absente (« N/D »)
    return { error: "Consultation impossible pour le moment (erreur technique). Ne conclus PAS que la donnée "
        + "n'existe pas ou vaut N/D : dis que les données n'ont pas pu être consultées et propose de réessayer." };
  }
}

// ─── Boucle tool-calling en streaming ─────────────────────────────────────────

/**
 * Total de tokens annoncé par un morceau du flux. Groq l'envoie une fois, à la fin ;
 * Gemini envoie un total cumulé à chaque morceau : on garde donc la dernière valeur
 * du flux, sans additionner.
 */
function usageTotal(chunk: any): number | null {
  const total = (chunk?.x_groq?.usage ?? chunk?.usage)?.total_tokens;
  return typeof total === 'number' && total > 0 ? total : null;
}

interface ToolCallDraft {
  id: string;
  name: string;
  args: string;
  extra?: unknown;
}

/**
 * Reconstitue les appels d'outils à partir des morceaux du flux.
 * Groq numérote chaque appel (`index`) et l'envoie en plusieurs morceaux ; Gemini envoie
 * chaque appel entier, sans numéro : sans `index`, un nouvel identifiant = un nouvel appel.
 */
function accumulateToolCall(calls: ToolCallDraft[], tc: any): void {
  let slot: ToolCallDraft | undefined;
  if (typeof tc.index === 'number') {
    slot = (calls[tc.index] ??= { id: '', name: '', args: '' });
  } else {
    const last = calls[calls.length - 1];
    const startsNewCall = !last || (tc.id && last.id && tc.id !== last.id) || (!tc.id && tc.function?.name);
    slot = startsNewCall ? (calls[calls.length] = { id: '', name: '', args: '' }) : last;
  }
  if (tc.id) slot.id = tc.id;
  if (tc.function?.name) slot.name += tc.function.name;
  if (tc.function?.arguments) slot.args += tc.function.arguments;
  if (tc.extra_content) slot.extra = tc.extra_content;
}

export interface StreamResult {
  text: string;
  toolCallsCount: number;
  tokensUsed: number;
  /** Route qui a produit la réponse finale, ex. « groq:openai/gpt-oss-120b » */
  route?: string;
  /** Le client s'est déconnecté (rafraîchissement, fermeture) : génération interrompue */
  aborted?: boolean;
}

interface StreamOpts {
  /** Chaîne de routes (cf. models.CHAINS) : la première disponible répond */
  routes: Route[];
  maxTokens: number;
  source: string;
  temperature?: number;
  /** Arrête la génération dès que le client n'écoute plus (évite tokens perdus et mémoire incohérente) */
  shouldStop?: () => boolean;
  /** Question de l'utilisateur : sert à doser la réflexion du modèle (tokenBudget) */
  question?: string;
  /** Outils proposés (plan de données) ; absent = tous ; [] = aucun, réponse en un seul appel */
  tools?: Groq.Chat.Completions.ChatCompletionTool[];
}

interface StreamCallbacks {
  onDelta: (text: string) => void;
  onStatus?: (label: string) => void;
  onReset?: () => void;
}

/**
 * Le modèle a tenté d'appeler un outil qui ne lui était pas proposé : Groq interrompt la réponse
 * (« tool_use_failed » / « not in request.tools »).
 */
const isUnofferedToolCall = (err: any) =>
  /tool_use_failed|tool call validation|not in request\.tools|attempted to call tool|which was not/i.test(
    `${err?.error?.error?.code ?? err?.code ?? ''} ${err?.message ?? ''}`);

/**
 * Fait dialoguer le modèle avec les outils BRVM ; seule la réponse finale est
 * diffusée mot à mot. `messages` est complété en place (tool calls + résultats).
 */
export async function streamToolLoop(
  messages: any[],
  opts: StreamOpts,
  cb: StreamCallbacks,
): Promise<StreamResult> {
  const MAX_ITER = 4; // 3 tours d'outils + la réponse : au-delà, la question est à reformuler
  let toolCallsCount = 0;
  let tokensUsed = 0;
  const reasoning_effort = reasoningEffortFor(opts.question);
  let tools = opts.tools ?? ANALYST_TOOLS;
  let widened = false;

  for (let iter = 0; iter < MAX_ITER; iter++) {
    if (opts.shouldStop?.()) return { text: '', toolCallsCount, tokensUsed, aborted: true };
    const { stream, route, report } = await openChainStream(opts.routes, {
      messages,
      // Sans outil proposé, ni `tools` ni `tool_choice` : la réponse sort en un seul appel
      ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
      max_tokens: opts.maxTokens,
      temperature: opts.temperature ?? 0.5,
      reasoning_effort,
    }, opts.source);
    const routeName = routeKey(route);

    let content = '';
    let streamTokens = 0;
    const calls: ToolCallDraft[] = [];

    try {
      for await (const chunk of stream) {
        if (opts.shouldStop?.()) { report(streamTokens); return { text: content, toolCallsCount, tokensUsed: tokensUsed + streamTokens, aborted: true }; }
        const choice = chunk.choices?.[0];
        const delta = choice?.delta;
        if (delta?.content) {
          content += delta.content;
          cb.onDelta(delta.content);
        }
        for (const tc of delta?.tool_calls ?? []) accumulateToolCall(calls, tc);
        streamTokens = usageTotal(chunk) ?? streamTokens;
      }
    } catch (err: any) {
      // Filet de sécurité du plan de données : le modèle voulait un outil non proposé.
      // On efface le brouillon et on rejoue ce tour une fois avec tous les outils.
      if (!widened && tools !== ANALYST_TOOLS && isUnofferedToolCall(err)) {
        widened = true;
        tools = ANALYST_TOOLS;
        report(streamTokens);
        log.warn(`[SIMBA-Plan] outil non proposé demandé par ${routeName} (« ${(opts.question ?? '').slice(0, 60)} ») : nouveau tour avec tous les outils`);
        if (content) cb.onReset?.();
        iter--;
        continue;
      }
      throw err;
    }
    tokensUsed += streamTokens;
    report(streamTokens);

    const toolCalls = calls.filter((c) => c && c.name);
    toolCalls.forEach((c, i) => { if (!c.id) c.id = `call_${iter}_${i}`; });
    if (!toolCalls.length) return { text: content, toolCallsCount, tokensUsed, route: routeName };

    // Le modèle a commencé à écrire puis appelle un outil : on efface ce brouillon
    if (content) cb.onReset?.();

    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.args },
        // Gemini exige de recevoir en retour la signature jointe à son appel d'outil
        ...(c.extra ? { extra_content: c.extra } : {}),
      })),
    });
    toolCallsCount += toolCalls.length;

    await Promise.all(toolCalls.map(async (c) => {
      let parsed: unknown = {};
      try { parsed = JSON.parse(c.args || '{}'); } catch {}
      cb.onStatus?.(toolStatusLabel(c.name, parsed));
      const result = await executeAnalystTool(c.name, c.args);
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
    }));
  }

  return { text: '', toolCallsCount, tokensUsed };
}

/** Complétion simple (sans outils) diffusée mot à mot. */
export async function streamCompletion(
  messages: any[],
  opts: StreamOpts,
  onDelta: (text: string) => void,
): Promise<StreamResult> {
  const { stream, route, report } = await openChainStream(opts.routes, {
    messages,
    max_tokens: opts.maxTokens,
    temperature: opts.temperature ?? 0.6,
    reasoning_effort: reasoningEffortFor(opts.question),
  }, opts.source);

  let text = '';
  let tokensUsed = 0;
  for await (const chunk of stream) {
    if (opts.shouldStop?.()) { report(tokensUsed); return { text, toolCallsCount: 0, tokensUsed, route: routeKey(route), aborted: true }; }
    const piece = chunk.choices?.[0]?.delta?.content;
    if (piece) { text += piece; onDelta(piece); }
    tokensUsed = usageTotal(chunk) ?? tokensUsed;
  }
  report(tokensUsed);
  return { text, toolCallsCount: 0, tokensUsed, route: routeKey(route) };
}
