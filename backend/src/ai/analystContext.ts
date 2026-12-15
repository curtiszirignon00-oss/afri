/**
 * Tour de SIMBA Analyste — prompt système et outils, assemblés au même endroit pour le chat et
 * pour le jeu d'évaluation, afin qu'ils ne puissent pas diverger.
 *
 * Le plan de données (dataPlan) décide, d'après la question, ce qu'il faut charger pour le titre
 * affiché — fiche, secteur, Score SIMBA, cours, liquidité, comptes, profil, situation de
 * l'utilisateur — et pour les titres cités, puis quels outils proposer. Les blocs retenus sont
 * chargés en parallèle.
 */

import type Groq from 'groq-sdk';
import { log } from '../config/logger';
import { buildAnalystPrompt } from './systemPrompt';
import { buildAnalystUserBlock, type AdvisorWalletType } from './portfolioAdvisor';
import { buildPreloadBlock } from './analystPreload';
import { buildSimbaScoreBlock } from './simbaScoreContext';
import { toolsByName } from './analystTools';
import { describePlan, fullPlan, planData, type CatalogEntry, type DataPlan } from './dataPlan';
import { loadStockCatalog } from './stockCatalog';

export interface AnalystTurn {
  system: string;
  /** Outils proposés au modèle ([] = aucun : la réponse sort en un seul appel) */
  tools: Groq.Chat.Completions.ChatCompletionTool[];
  plan: DataPlan;
}

export async function buildAnalystTurn(
  userId: string | null,
  ticker: string | null,
  wallet: AdvisorWalletType = 'SANDBOX',
  turn: { question?: string; history?: { role: string; content: string }[] } = {},
): Promise<AnalystTurn> {
  // Question inconnue (ancienne route) : tout charger, tout proposer
  const catalog = turn.question == null ? [] : await loadStockCatalog();
  const plan = turn.question == null
    ? fullPlan('route sans question')
    : planData(turn.question, turn.history ?? [], { ticker, surface: 'analyst', catalog });
  const tools = toolsByName(plan.tools);
  log.debug(`[SIMBA-Plan] analyste ${ticker ?? '(général)'} « ${(turn.question ?? '').slice(0, 60)} » → ${describePlan(plan)} (${plan.reasons.join(' ; ')})`);

  if (plan.mode === 'conversation') {
    return { system: buildAnalystPrompt(ticker, null, null, null, { conversation: true }), tools, plan };
  }
  // Titres cités : leurs blocs préchargés (deux au plus), sinon au moins la correspondance nom → symbole
  const nameOf = (symbol: string) => catalog.find((e) => e.symbol === symbol)?.name;
  const preloadedOthers = plan.otherPreload.length ? plan.otherStocks.slice(0, 2) : [];
  const othersJob = Promise.all(preloadedOthers.map((s) =>
    buildPreloadBlock(s, { ...plan, preload: plan.otherPreload }, tools.length > 0,
      `${s}${nameOf(s) ? ` (${nameOf(s)})` : ''}, TITRE CITÉ DANS LA QUESTION`).catch((err) => {
      log.warn(`[SIMBA-Analyst] préchargement de ${s} impossible :`, err?.message);
      return null;
    })));
  const cited = citedStocksBlock(plan.otherStocks.filter((s) => !preloadedOthers.includes(s)), catalog);
  const join = (blocks: (string | null)[]) => blocks.filter(Boolean).join('\n\n') || null;

  if (!ticker) {
    const others = await othersJob;
    return { system: buildAnalystPrompt(null, null, null, join([cited, ...others]), { tools: plan.tools }), tools, plan };
  }

  const want = (t: DataPlan['preload'][number]) => plan.preload.includes(t);
  const [userBlock, preloaded, scoreBlock, others] = await Promise.all([
    want('portefeuille') && userId
      ? buildAnalystUserBlock(userId, ticker, wallet).catch((err) => {
          log.error('[SIMBA-Analyst] situation portefeuille illisible :', err?.message);
          return `## SITUATION DE L'UTILISATEUR SUR ${ticker}\n- Données de portefeuille temporairement indisponibles : si l'utilisateur demande ce qu'il détient, réponds que tu ne peux pas le vérifier pour le moment.`;
        })
      : null,
    buildPreloadBlock(ticker, plan, tools.length > 0).catch((err) => {
      log.warn('[SIMBA-Analyst] préchargement impossible :', err?.message);
      return null;
    }),
    want('score')
      ? buildSimbaScoreBlock(ticker, plan.scoreMethod).catch((err) => {
          log.error('[SIMBA-Analyst] Score SIMBA indisponible :', err?.message);
          return `## SCORE SIMBA DE ${ticker}\n- Score temporairement indisponible : si on te le demande, dis que tu ne peux pas le consulter pour le moment, sans donner de note.`;
        })
      : null,
    othersJob,
  ]);

  return { system: buildAnalystPrompt(ticker, scoreBlock, userBlock, join([preloaded, cited, ...others]), { tools: plan.tools }), tools, plan };
}

/** « Orange CI » = ORAC : nom officiel des titres cités, pour que les outils reçoivent le bon symbole. */
function citedStocksBlock(symbols: string[], catalog: CatalogEntry[]): string | null {
  if (!symbols.length) return null;
  const lines = symbols.map((s) => {
    const name = catalog.find((e) => e.symbol === s)?.name;
    return `- ${s}${name ? ` : ${name}` : ''}`;
  });
  return `## TITRES CITÉS DANS LA QUESTION (symboles à utiliser dans les outils)\n${lines.join('\n')}`;
}

/** Prompt seul, pour l'ancienne route non diffusée (qui propose toujours tous les outils). */
export async function buildAnalystSystemPrompt(
  userId: string | null,
  ticker: string | null,
  wallet: AdvisorWalletType = 'SANDBOX',
): Promise<string> {
  return (await buildAnalystTurn(userId, ticker, wallet)).system;
}
