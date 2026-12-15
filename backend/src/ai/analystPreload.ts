/**
 * Préchargement des données du titre affiché pour SIMBA Analyste.
 *
 * Chaque appel d'outil oblige à renvoyer tout le prompt au modèle une fois de plus (≈ 1 500 tokens
 * et 1 à 3 s par aller-retour). Sur une fiche titre, la plupart des questions portent sur ce titre :
 * les données utiles sont donc injectées d'emblée et la réponse sort en un seul appel. Seuls les
 * blocs retenus par le plan de données (dataPlan) sont chargés, en parallèle :
 *   fiche (≈ 350 tokens) · secteur (≈ 250) · cours (≈ 200 court, ≈ 400 détaillé) ·
 *   liquidité (≈ 120 courte, ≈ 270 détaillée) · comptes (≈ 600) · profil (≈ 150).
 * Mêmes fonctions que les outils : les chiffres préchargés et ceux d'un outil sont identiques.
 */

import { prisma } from '../config/database';
import { log } from '../config/logger';
import { TOOL_EXECUTORS } from '../services/brvmDataService';
import { getLiquidity, getPriceHistory } from './marketData';
import { getFinancialHistory } from './fundamentalsData';
import type { DataPlan } from './dataPlan';

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, s.lastIndexOf(' ', max))}…`);

/** Présentation de l'entreprise : activité, implantation, actionnaires principaux. */
async function loadProfile(ticker: string) {
  const [stock, info, holders] = await Promise.all([
    prisma.stock.findFirst({ where: { symbol: ticker }, select: { company_name: true, sector: true, country: true, description: true, listed_at: true } }),
    prisma.companyInfo.findUnique({ where: { stock_ticker: ticker }, select: { description: true, founded_year: true, headquarters: true, ceo: true, employees: true, industry: true } }),
    prisma.shareholder.findMany({ where: { stock_ticker: ticker }, orderBy: { percentage: 'desc' }, take: 5, select: { name: true, percentage: true } }),
  ]);
  if (!stock) return null;
  const description = stock.description?.trim() || info?.description?.trim();
  return {
    nom: stock.company_name,
    secteur: stock.sector,
    pays: stock.country,
    ...(description ? { activite: clip(description, 700) } : {}),
    ...(info?.industry ? { branche: info.industry } : {}),
    ...(info?.founded_year ? { fondation: info.founded_year } : {}),
    ...(info?.headquarters ? { siege: info.headquarters } : {}),
    ...(info?.ceo ? { dirigeant: info.ceo } : {}),
    ...(info?.employees ? { effectif: info.employees } : {}),
    ...(stock.listed_at ? { cote_depuis: stock.listed_at.toISOString().slice(0, 10) } : {}),
    ...(holders.length ? { actionnaires_principaux: holders.map((h) => `${h.name} ${String(h.percentage).replace('.', ',')} %`) } : {}),
  };
}

type Section = { label: string; tool: string | null; data: unknown };

/**
 * Bloc « données déjà chargées » d'un titre (affiché ou cité), ou null si le plan n'en demande aucune.
 * `toolsOffered` : précise au modèle qu'il est inutile de rappeler un outil pour ces données.
 * `title` : intitulé du bloc (par défaut le symbole), ex. « ORAC (Orange Côte d'Ivoire), TITRE CITÉ… ».
 */
export async function buildPreloadBlock(ticker: string, plan: DataPlan, toolsOffered: boolean, title = ticker): Promise<string | null> {
  const want = (t: DataPlan['preload'][number]) => plan.preload.includes(t);
  const jobs: [string, string | null, Promise<unknown> | null][] = [
    ['Fiche', 'getStockData', want('fiche') ? TOOL_EXECUTORS.getStockData({ symbol: ticker }) : null],
    ['Positionnement sectoriel', 'getSectorBenchmark', want('secteur') ? TOOL_EXECUTORS.getSectorBenchmark({ symbol: ticker }) : null],
    [plan.compact.prix ? 'Cours (résumé)' : 'Évolution du cours', 'getPriceHistory',
      want('prix') ? getPriceHistory({ symbol: ticker, period: plan.pricePeriod, compact: plan.compact.prix && !plan.pricePeriod }) : null],
    [plan.compact.liquidite ? 'Liquidité (résumé)' : 'Liquidité', 'getLiquidity',
      want('liquidite') ? getLiquidity({ symbol: ticker, compact: plan.compact.liquidite }) : null],
    ['Comptes sur 5 exercices', 'getFinancialHistory', want('comptes') ? getFinancialHistory({ symbol: ticker, years: 5 }) : null],
    ['Présentation de l\'entreprise', null, want('profil') ? loadProfile(ticker) : null],
  ];
  const active = jobs.filter(([, , p]) => p);
  if (!active.length) return null;

  const settled = await Promise.allSettled(active.map(([, , p]) => p!));
  const sections: Section[] = [];
  settled.forEach((s, i) => {
    const [label, tool] = active[i];
    if (s.status === 'rejected') { log.warn(`[SIMBA-Analyst] préchargement « ${label} » impossible :`, (s.reason as any)?.message); return; }
    const data: any = s.value;
    if (!data || data.error) return;
    // Le positionnement sectoriel répète symbole / nom / secteur : on ne garde que les écarts
    sections.push({ label, tool, data: tool === 'getSectorBenchmark' ? { pairs: data.sector_peers_count, exercice: data.fundamentals_year, benchmark: data.benchmark } : data });
  });
  if (!sections.length) return null;

  const usedTools = sections.map((s) => s.tool).filter(Boolean);
  return [
    `## DONNÉES DE ${title} DÉJÀ CHARGÉES (base Afribourse, à l'instant)`,
    ...sections.map((s) => `${s.label}${s.tool ? ` (= ${s.tool})` : ''} : ${JSON.stringify(s.data)}`),
    toolsOffered && usedTools.length ? `Données à jour : n'appelle pas ${usedTools.join(' ni ')} pour ${ticker}. Un outil ne sert qu'à ce qu'elles ne contiennent pas.` : null,
  ].filter(Boolean).join('\n');
}
