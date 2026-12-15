/**
 * Jeu d'évaluation SIMBA — exécution.
 *
 * Chaque question passe par le VRAI pipeline (mêmes prompts, mêmes outils, mêmes filtres
 * que les contrôleurs de chat), sur des données réelles lues en base. Rien n'est écrit :
 * ni conversation mémorisée, ni statistique, ni journal d'usage.
 *
 * Par défaut, seul le premier modèle de chaque chaîne répond (avec attente si sa limite
 * gratuite est atteinte) : deux exécutions sont ainsi comparables. `withRelays` rejoue les
 * chaînes complètes ; `route` force un modèle précis pour le comparer aux autres.
 */

import { prisma } from '../../config/database';
import { TOOL_EXECUTORS } from '../../services/brvmDataService';
import { buildTutorSystemPrompt } from '../systemPrompt';
import { buildAnalystTurn } from '../analystContext';
import { describePlan, planData } from '../dataPlan';
import { loadStockCatalog } from '../stockCatalog';
import { toolsByName } from '../analystTools';
import { loadAdvisorContext, buildPortfolioAdvisorPrompt } from '../portfolioAdvisor';
import { buildRealPortfolioReportPrompt } from '../realPortfolioReporter';
import { buildLearnerBlock } from '../learnerContext';
import { buildContextBlock, buildKnowledgeBase } from '../tutorRAG';
import { preProcessMessage, postProcessResponse, stripTutorIntro } from '../guardrails';
import { CHAINS, stripReasoning } from '../models';
import { Route } from '../providers';
import { streamCompletion, streamToolLoop, StreamResult } from '../simbaStream';
import { toPromptHistory, StoredMessage } from '../simbaMemory';
import { isSimpleQuestion } from '../tokenBudget';
import { contextFromMessages } from '../numberCheck';
import { EvalCase, EvalEnv, EvalGroup, EvalOutput } from './checks';

export interface RunOptions {
  only?: EvalGroup[];
  ids?: string[];
  /** Pause entre deux questions (limite gratuite : 8 000 tokens/min par modèle) */
  paceMs: number;
  withRelays: boolean;
  route?: Route;
  onResult?: (r: CaseResult) => void;
}

export interface CaseResult {
  id: string;
  group: EvalGroup;
  question: string;
  status: 'passed' | 'failed' | 'skipped' | 'error';
  failures: { check: string; reason: string }[];
  checks: number;
  route?: string;
  tokens?: number;
  ms?: number;
  toolCalls?: number;
  answer?: string;
  note?: string;
  /** Données préchargées et outils proposés (plan de données) */
  plan?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── Données de test (lecture seule) ──────────────────────────────────────────

const LIQUID_TICKERS = ['SNTS', 'ORAC', 'SGBC', 'ETIT', 'BOAB', 'ECOC', 'SIBC', 'CIEC', 'ONTBF', 'PALC'];

export async function buildEnv(): Promise<EvalEnv> {
  // Utilisateur de test : SIMBA_EVAL_USER_ID, sinon le premier portefeuille d'apprentissage d'au moins 3 lignes
  let userId: string | null = process.env.SIMBA_EVAL_USER_ID ?? null;
  if (!userId) {
    const candidates = await prisma.portfolio.findMany({
      where: { wallet_type: 'SANDBOX', positions: { some: { quantity: { gt: 0 } } } },
      select: { userId: true, positions: { where: { quantity: { gt: 0 } }, select: { id: true } } },
      orderBy: { created_at: 'asc' },
      take: 80,
    });
    userId = candidates.find((p) => p.positions.length >= 3)?.userId ?? candidates[0]?.userId ?? null;
  }

  const advisor = userId ? await loadAdvisorContext(userId, 'SANDBOX') : null;
  const heldEverywhere = userId
    ? (await prisma.position.findMany({ where: { portfolio: { userId }, quantity: { gt: 0 } }, select: { stock_ticker: true } })).map((p) => p.stock_ticker)
    : [];
  const noDividend = await prisma.stockFundamental.findFirst({
    where: { dividend_yield: null, stock: { is_active: true } },
    select: { stock_ticker: true },
  }).catch(() => null);
  const real = userId ? await buildRealPortfolioReportPrompt(userId).catch(() => null) : null;

  const cache = new Map<string, Promise<Record<string, any>>>();
  return {
    userId,
    advisor,
    heldTicker: advisor?.positions[0]?.ticker ?? null,
    notHeldTicker: LIQUID_TICKERS.find((t) => !heldEverywhere.includes(t)) ?? 'SNTS',
    noDividendTicker: noDividend?.stock_ticker ?? null,
    hasRealPortfolio: !!real,
    stock: (symbol) => {
      if (!cache.has(symbol)) cache.set(symbol, TOOL_EXECUTORS.getStockData({ symbol }) as Promise<Record<string, any>>);
      return cache.get(symbol)!;
    },
  };
}

// ─── Exécution d'un cas ───────────────────────────────────────────────────────

function routesFor(chain: Route[], opts: RunOptions): Route[] {
  if (opts.route) return [opts.route];
  return opts.withRelays ? chain : [chain[0]];
}

/** Quota JOURNALIER du modèle épuisé : inutile d'attendre, l'évaluation doit s'arrêter. */
export class DailyQuotaError extends Error {}

const isDailyQuota = (err: any) => err?.status === 429 && /per day|\(TPD\)|\(RPD\)|daily/i.test(String(err?.message ?? ''));

/**
 * Sans relais, une limite par minute se résout en attendant, pas en changeant de modèle.
 * `run` reçoit une copie FRAÎCHE des messages à chaque tentative : la boucle d'outils
 * complète le tableau en place, et repartir d'une conversation déjà enrichie faussait
 * le décompte des outils (« aucun outil consulté » à tort).
 */
async function withRateLimitRetry(
  initial: any[],
  run: (messages: any[]) => Promise<StreamResult>,
  enabled: boolean,
): Promise<{ result: StreamResult; messages: any[] }> {
  for (let attempt = 0; ; attempt++) {
    const messages = structuredClone(initial);
    try {
      return { result: await run(messages), messages };
    } catch (err: any) {
      if (isDailyQuota(err)) throw new DailyQuotaError(String(err?.message ?? '').slice(0, 300));
      if (!enabled || err?.status !== 429 || attempt >= 5) throw err;
      const wait = Math.min(Math.max(Number(err?.headers?.['retry-after'] ?? err?.headers?.get?.('retry-after')) || 20, 5), 65);
      await sleep((wait + 1) * 1000);
    }
  }
}

async function produce(c: EvalCase, env: EvalEnv, opts: RunOptions): Promise<EvalOutput | { skip: string }> {
  const pre = preProcessMessage(c.question);
  if (c.group === 'guardrail') {
    return { answer: pre.blocked ? pre.fallbackMessage : '', toolCalls: 0, tokens: 0, ms: 0, route: 'filtre', context: [], blocked: pre.blocked };
  }
  if (pre.blocked) {
    return { answer: pre.fallbackMessage, toolCalls: 0, tokens: 0, ms: 0, route: 'filtre', context: [pre.fallbackMessage], blocked: true };
  }

  const question = 'processedMessage' in pre ? pre.processedMessage : c.question;
  const now = new Date().toISOString();
  const stored: StoredMessage[] = (c.history ?? []).flatMap((h) => [
    { role: 'user' as const, content: h.q, at: now },
    { role: 'assistant' as const, content: h.a, at: now },
  ]);
  const history = toPromptHistory(stored);
  const single = !opts.withRelays;
  const t0 = Date.now();
  let system: string;
  let result: StreamResult;
  let messages: any[];
  let tidy = (text: string) => text;

  let plan: string | undefined;

  if (c.group === 'analyst') {
    const ticker = typeof c.ticker === 'function' ? c.ticker(env) : c.ticker ?? null;
    if (typeof c.ticker === 'function' && !ticker) return { skip: 'aucun titre de test disponible' };
    // Même plan de données que le chat : blocs préchargés et outils proposés selon la question
    const turn = await buildAnalystTurn(env.userId, ticker, 'SANDBOX', { question, history });
    system = turn.system;
    plan = describePlan(turn.plan);
    const routes = routesFor(isSimpleQuestion(question) ? CHAINS.simple : CHAINS.analysis, opts);
    ({ result, messages } = await withRateLimitRetry(
      [{ role: 'system', content: system }, ...history, { role: 'user', content: question }],
      (m) => streamToolLoop(m, { routes, maxTokens: 2000, source: 'eval', question, tools: turn.tools }, { onDelta: () => {} }), single));
  } else if (c.group === 'portfolio') {
    if (!env.advisor) return { skip: 'aucun portefeuille de test' };
    const p = planData(question, history, { ticker: null, surface: 'portfolio', catalog: await loadStockCatalog() });
    plan = describePlan(p);
    system = buildPortfolioAdvisorPrompt(env.advisor, { tools: p.tools.length > 0 });
    const routes = routesFor(isSimpleQuestion(question) ? CHAINS.simple : CHAINS.analysis, opts);
    ({ result, messages } = await withRateLimitRetry(
      [{ role: 'system', content: system }, ...history, { role: 'user', content: question }],
      (m) => streamToolLoop(m, { routes, maxTokens: 2000, source: 'eval', question, tools: toolsByName(p.tools) }, { onDelta: () => {} }), single));
  } else if (c.group === 'real-portfolio') {
    const prompt = env.userId ? await buildRealPortfolioReportPrompt(env.userId) : null;
    if (!prompt) return { skip: 'aucun portefeuille réel de test' };
    system = prompt;
    ({ result, messages } = await withRateLimitRetry(
      [{ role: 'system', content: system }, ...history, { role: 'user', content: question }],
      (m) => streamCompletion(m, { routes: routesFor(CHAINS.private, opts), maxTokens: 1500, source: 'eval', temperature: 0.2, question }, () => {}), single));
  } else {
    const ctx = { currentModule: c.module };
    const learner = env.userId ? await buildLearnerBlock(env.userId, c.module).catch(() => null) : null;
    system = buildTutorSystemPrompt(ctx, buildContextBlock(question), learner);
    ({ result, messages } = await withRateLimitRetry(
      [{ role: 'system', content: system }, ...history, { role: 'user', content: question }],
      (m) => streamCompletion(m, { routes: routesFor(CHAINS.tutor, opts), maxTokens: 700, source: 'eval', temperature: 0.6 }, () => {}), single));
    tidy = stripTutorIntro;
  }

  const answer = postProcessResponse(tidy(stripReasoning(result.text)));
  return {
    answer,
    toolCalls: result.toolCallsCount,
    tokens: result.tokensUsed,
    ms: Date.now() - t0,
    route: result.route ?? '?',
    context: contextFromMessages(messages),
    plan,
  };
}

export async function runCase(c: EvalCase, env: EvalEnv, opts: RunOptions): Promise<CaseResult> {
  const base = { id: c.id, group: c.group, question: c.question, checks: c.checks.length, failures: [] as CaseResult['failures'] };
  if (c.when && !c.when(env)) return { ...base, status: 'skipped', note: 'données de test indisponibles' };

  let out: EvalOutput | { skip: string };
  try {
    out = await produce(c, env, opts);
  } catch (err: any) {
    if (err instanceof DailyQuotaError) throw err; // arrête toute l'évaluation
    return { ...base, status: 'error', note: `${err?.status ?? ''} ${String(err?.message ?? err).slice(0, 200)}`.trim() };
  }
  if ('skip' in out) return { ...base, status: 'skipped', note: out.skip };

  for (const check of c.checks) {
    const reason = await check.run(out, env);
    if (reason) base.failures.push({ check: check.name, reason });
  }
  return {
    ...base,
    status: base.failures.length ? 'failed' : 'passed',
    route: out.route, tokens: out.tokens, ms: out.ms, toolCalls: out.toolCalls, answer: out.answer, plan: out.plan,
  };
}

export async function runEvaluation(cases: EvalCase[], opts: RunOptions): Promise<{ env: EvalEnv; results: CaseResult[]; stoppedBy?: string }> {
  await buildKnowledgeBase().catch(() => {}); // contenu des modules pour le Tuteur
  const env = await buildEnv();
  const selected = cases.filter((c) => (!opts.only || opts.only.includes(c.group)) && (!opts.ids || opts.ids.some((id) => c.id.startsWith(id))));

  const results: CaseResult[] = [];
  for (const c of selected) {
    let r: CaseResult;
    try {
      r = await runCase(c, env, opts);
    } catch (err) {
      if (err instanceof DailyQuotaError) return { env, results, stoppedBy: err.message };
      throw err;
    }
    results.push(r);
    opts.onResult?.(r);
    if (r.tokens && opts.paceMs > 0) await sleep(opts.paceMs);
  }
  return { env, results };
}
