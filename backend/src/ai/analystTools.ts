/**
 * Analyst Tools — définitions des outils (function calling) de SIMBA Analyste et Conseiller
 * Compatible avec l'API Groq (format OpenAI tool_calls)
 *
 * Ce schéma est renvoyé au modèle à CHAQUE tour de la boucle d'outils : descriptions
 * volontairement courtes (≈ 2× moins de tokens qu'avant). Les prompts système ne
 * redécrivent plus les outils.
 */
import type Groq from 'groq-sdk';

const PRICE_PERIODS = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'MAX', null];

// Paramètres facultatifs typés [type, 'null'] : les modèles envoient parfois null pour un filtre
// inutilisé, et Groq rejette alors l'appel entier (constaté le 15/12/2026 avec gpt-oss-20b).
export const ANALYST_TOOLS: Groq.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'getStockData',
      description: "Fiche d'un titre BRVM : cours, capitalisation, PER, P/B, BPA, ROE, ROA, marge, dette, chiffre d'affaires, résultat net, dividende.",
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string', description: 'Symbole BRVM, ex. SNTS' } },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getPriceHistory',
      description: "Évolution du cours d'un titre ou d'un indice (BRVM COMPOSITE, BRVM 30…) : performances de 1 semaine à 5 ans, écart avec le BRVM Composite, plus haut/bas 52 semaines, volatilité, plus forte baisse, moyennes mobiles, années civiles ; avec period ou since, série de cours détaillée.",
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string', description: 'Symbole BRVM ou nom d\'indice' },
          period: { type: ['string', 'null'], enum: PRICE_PERIODS, description: 'Période à détailler (série de cours)' },
          since: { type: ['string', 'null'], description: 'Date de début AAAA-MM-JJ, à la place de period' },
        },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getLiquidity',
      description: "Liquidité : valeur et volume échangés par séance (1, 3, 12 mois), séances sans échange, rotation du capital, rang sur le marché ; pour un titre, plusieurs titres, ou classement des plus / moins liquides.",
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: ['string', 'null'] },
          symbols: { type: ['array', 'null'], items: { type: 'string' }, description: 'Comparer plusieurs titres' },
          ranking: { type: ['string', 'null'], enum: ['most', 'least', null], description: 'Classement si aucun titre' },
          sector: { type: ['string', 'null'] },
          limit: { type: ['integer', 'null'], description: 'défaut 10' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compareStocks',
      description: 'Compare plusieurs titres côte à côte (un seul appel pour toute comparaison).',
      parameters: {
        type: 'object',
        properties: {
          symbols: { type: 'array', items: { type: 'string' } },
          metrics: {
            type: ['array', 'null'],
            description: 'Optionnel : toutes les métriques par défaut.',
            items: {
              type: 'string',
              enum: ['pe_ratio', 'pb_ratio', 'roe', 'roa', 'profit_margin', 'dividend_yield', 'debt_to_equity', 'eps', 'market_cap'],
            },
          },
        },
        required: ['symbols'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getSectorBenchmark',
      description: "Ratios d'un titre comparés à la médiane de son secteur (sur/sous-évaluation relative).",
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string' } },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getTopPerformers',
      description: 'Meilleures ou pires performances BRVM sur une période, filtre secteur optionnel.',
      parameters: {
        type: 'object',
        properties: {
          period: { type: 'string', enum: ['1W', '1M', '3M', '6M', 'YTD', '1Y'] },
          sector: { type: ['string', 'null'], description: 'ex. Services Financiers' },
          limit: { type: ['integer', 'null'], description: 'défaut 5, max 10' },
          direction: { type: ['string', 'null'], enum: ['top', 'bottom', null] },
        },
        required: ['period'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getSimbaScore',
      description: "Score SIMBA officiel (note /100, niveau, rang, composantes) d'un ou plusieurs titres, ou classement des mieux / moins bien notés. Inutile pour le titre affiché : son score est déjà fourni.",
      parameters: {
        type: 'object',
        properties: {
          symbols: { type: ['array', 'null'], items: { type: 'string' }, description: 'Titres à consulter ; vide = classement' },
          ranking: { type: ['string', 'null'], enum: ['top', 'bottom', null], description: 'Classement : mieux ou moins bien notés' },
          limit: { type: ['integer', 'null'], description: 'défaut 5, max 10' },
          sector: { type: ['string', 'null'], description: 'Filtrer le classement par secteur' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getFinancialHistory',
      description: "Historique d'un titre sur plusieurs exercices : CA (PNB pour les banques), RN part du groupe, croissances, marges, ROE, ROA, capitaux propres, dettes, croissance moyenne sur 3 ans, PER et P/B au cours du jour, et dernier arrêté intermédiaire (T1, S1, 9 mois) comparé à l'an passé.",
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string' },
          years: { type: ['integer', 'null'], description: 'Nombre d\'exercices, défaut 5, max 12' },
        },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'screenFundamentals',
      description: "Tableau des fondamentaux de toutes les valeurs (ou d'un secteur, ou d'une liste) trié par un critère : CA, RN, croissances, marge, ROE, PER, P/B, dette. Pour classer, filtrer ou comparer plusieurs titres sur leurs comptes.",
      parameters: {
        type: 'object',
        properties: {
          sort_by: { type: ['string', 'null'], enum: ['ca', 'rn', 'croissance_ca', 'croissance_rn', 'croissance_ca_3ans', 'croissance_rn_3ans', 'marge_nette', 'roe', 'per', 'p_b', 'dette_fonds_propres', null] },
          order: { type: ['string', 'null'], enum: ['desc', 'asc', null], description: 'desc par défaut' },
          sector: { type: ['string', 'null'], description: 'ex. Services Financiers' },
          symbols: { type: ['array', 'null'], items: { type: 'string' }, description: 'Limiter à ces titres' },
          year: { type: ['integer', 'null'], description: 'Exercice ; défaut : dernier publié' },
          limit: { type: ['integer', 'null'], description: 'défaut 10, max 48' },
        },
      },
    },
  },
] as const;

export type AnalystToolName =
  | 'getStockData'
  | 'getPriceHistory'
  | 'getLiquidity'
  | 'compareStocks'
  | 'getSectorBenchmark'
  | 'getTopPerformers'
  | 'getSimbaScore'
  | 'getFinancialHistory'
  | 'screenFundamentals';

export const ALL_ANALYST_TOOL_NAMES = ANALYST_TOOLS.map((t) => t.function.name as AnalystToolName);

/**
 * Sous-ensemble des outils, dans l'ordre de la liste complète. Chaque outil proposé est renvoyé
 * au modèle à chaque tour : n'offrir que ceux dont la question peut avoir besoin allège la requête
 * et évite les consultations inutiles.
 */
export function toolsByName(names: readonly AnalystToolName[]): Groq.Chat.Completions.ChatCompletionTool[] {
  const wanted = new Set(names);
  return ANALYST_TOOLS.filter((t) => wanted.has(t.function.name as AnalystToolName));
}
