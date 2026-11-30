/**
 * Analyst Tools — Définitions des 5 outils function-calling pour SIMBA Analyste
 * Compatible avec l'API Groq (format OpenAI tool_calls)
 *
 * Ce schéma est renvoyé au modèle à CHAQUE tour de la boucle d'outils : descriptions
 * volontairement courtes (≈ 2× moins de tokens qu'avant). Les prompts système ne
 * redécrivent plus les outils.
 */
import type Groq from 'groq-sdk';

const PERIODS = ['1W', '1M', '3M', '6M', '1Y', '3Y', '5Y'];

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
      name: 'getHistoricalPerformance',
      description: "Performance d'un titre sur une période : cours début/fin, variation %, plus haut/bas, écart avec le BRVM Composite.",
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string' },
          period: { type: 'string', enum: PERIODS },
        },
        required: ['symbol', 'period'],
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
            type: 'array',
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
          period: { type: 'string', enum: ['1W', '1M', '3M', '6M', '1Y'] },
          sector: { type: 'string', description: 'ex. Services Financiers' },
          limit: { type: 'integer', description: 'défaut 5, max 10' },
          direction: { type: 'string', enum: ['top', 'bottom'] },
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
          symbols: { type: 'array', items: { type: 'string' }, description: 'Titres à consulter ; vide = classement' },
          ranking: { type: 'string', enum: ['top', 'bottom'], description: 'Classement : mieux ou moins bien notés' },
          limit: { type: 'integer', description: 'défaut 5, max 10' },
          sector: { type: 'string', description: 'Filtrer le classement par secteur' },
        },
      },
    },
  },
] as const;

export type AnalystToolName =
  | 'getStockData'
  | 'getHistoricalPerformance'
  | 'compareStocks'
  | 'getSectorBenchmark'
  | 'getTopPerformers'
  | 'getSimbaScore';
