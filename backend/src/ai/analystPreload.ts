/**
 * Préchargement des données du titre affiché pour SIMBA Analyste.
 *
 * Chaque appel d'outil oblige à renvoyer tout le prompt au modèle une fois de plus
 * (≈ 1 500 tokens par aller-retour). Sur une fiche titre, la quasi-totalité des questions
 * portent sur ce titre : sa fiche et son positionnement sectoriel sont donc injectés
 * d'emblée (≈ 500 tokens), et la réponse sort en un seul appel. Les outils restent
 * disponibles pour les autres titres, l'historique et les classements.
 */

import { log } from '../config/logger';
import { TOOL_EXECUTORS } from '../services/brvmDataService';

export async function buildPreloadedStockBlock(ticker: string): Promise<string | null> {
  try {
    const [stock, benchmark]: any[] = await Promise.all([
      TOOL_EXECUTORS.getStockData({ symbol: ticker }),
      TOOL_EXECUTORS.getSectorBenchmark({ symbol: ticker }),
    ]);
    if (!stock || stock.error) return null;

    // Le benchmark répète symbole / nom / secteur : on ne garde que les écarts
    const sector = benchmark && !benchmark.error
      ? { sector_peers_count: benchmark.sector_peers_count, benchmark: benchmark.benchmark }
      : null;

    return `## DONNÉES DE ${ticker} DÉJÀ CHARGÉES (base Afribourse, à l'instant)
Fiche (résultat de getStockData) : ${JSON.stringify(stock)}
${sector ? `Positionnement sectoriel (résultat de getSectorBenchmark) : ${JSON.stringify(sector)}` : 'Positionnement sectoriel : non disponible.'}
N'appelle PAS getStockData ni getSectorBenchmark pour ${ticker} : ces données sont à jour. Utilise un outil uniquement pour un autre titre, une performance historique, une comparaison ou un classement.`;
  } catch (err: any) {
    // Sans préchargement, le modèle passera simplement par les outils
    log.warn('[SIMBA-Analyst] préchargement impossible :', err?.message);
    return null;
  }
}
