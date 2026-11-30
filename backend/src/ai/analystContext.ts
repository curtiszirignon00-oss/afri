/**
 * Prompt système de SIMBA Analyste — assemblé au même endroit pour le chat et pour le jeu
 * d'évaluation, afin qu'ils ne puissent pas diverger.
 *
 * Contenu chargé en parallèle pour le titre affiché :
 *   - situation de l'utilisateur sur le titre (portefeuille affiché / autre portefeuille) ;
 *   - fiche et positionnement sectoriel (évite un aller-retour d'outil) ;
 *   - Score SIMBA officiel, méthode comprise.
 */

import { log } from '../config/logger';
import { buildAnalystPrompt } from './systemPrompt';
import { buildAnalystUserBlock, type AdvisorWalletType } from './portfolioAdvisor';
import { buildPreloadedStockBlock } from './analystPreload';
import { buildSimbaScoreBlock, isScoreQuestion } from './simbaScoreContext';

export async function buildAnalystSystemPrompt(
  userId: string | null,
  ticker: string | null,
  wallet: AdvisorWalletType = 'SANDBOX',
  /** Question et historique : la méthode du score n'est envoyée que si la question porte dessus */
  turn: { question?: string; history?: { role: string; content: string }[] } = {},
): Promise<string> {
  if (!ticker) return buildAnalystPrompt(null);

  const [userBlock, preloaded, scoreBlock] = await Promise.all([
    userId
      ? buildAnalystUserBlock(userId, ticker, wallet).catch((err) => {
          log.error('[SIMBA-Analyst] situation portefeuille illisible :', err?.message);
          return `## SITUATION DE L'UTILISATEUR SUR ${ticker}\n- Données de portefeuille temporairement indisponibles : si l'utilisateur demande ce qu'il détient, réponds que tu ne peux pas le vérifier pour le moment.`;
        })
      : null,
    buildPreloadedStockBlock(ticker),
    buildSimbaScoreBlock(ticker, turn.question == null || isScoreQuestion(turn.question, turn.history)).catch((err) => {
      log.error('[SIMBA-Analyst] Score SIMBA indisponible :', err?.message);
      return `## SCORE SIMBA DE ${ticker}\n- Score temporairement indisponible : si on te le demande, dis que tu ne peux pas le consulter pour le moment, sans donner de note.`;
    }),
  ]);

  return buildAnalystPrompt(ticker, scoreBlock, userBlock, preloaded);
}
