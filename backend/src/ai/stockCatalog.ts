/**
 * Catalogue des titres cotés pour le plan de données (dataPlan) : symboles et noms usuels,
 * pour reconnaître « Sonatel », « Orange » ou « SGBCI » dans une question. En cache 1 h :
 * la liste des titres change rarement.
 */

import { prisma } from '../config/database';
import { log } from '../config/logger';
import { buildCatalog, type CatalogEntry } from './dataPlan';

const TTL_MS = 60 * 60 * 1000;
let cache: { at: number; catalog: CatalogEntry[] } | null = null;

export async function loadStockCatalog(): Promise<CatalogEntry[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.catalog;
  try {
    const stocks = await prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, company_name: true } });
    cache = { at: Date.now(), catalog: buildCatalog(stocks) };
  } catch (err: any) {
    // Sans catalogue, seuls les symboles inconnus en majuscules déclenchent les outils
    log.warn('[SIMBA-Plan] catalogue des titres indisponible :', err?.message);
    if (!cache) return [];
  }
  return cache!.catalog;
}
