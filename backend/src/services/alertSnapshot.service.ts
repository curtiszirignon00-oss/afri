/**
 * Valeurs d'un titre au moment du contrôle des alertes multicritères.
 * Cours, variation et volume : table Stock (relevé de la séance, toutes les 15 min).
 * Indicateurs techniques : screener (/stocks/screener-series, en cache 30 min).
 * Score SIMBA : classement en cache 1 h. PER / rendement : même calcul que la page Marchés.
 */
import prisma from '../config/prisma';
import type { AlertSnapshot } from '../utils/alertRules';
import { getScreenerSeries, type ScreenerSeries } from './stock.service.prisma';
import { computeGScores } from './gscore/gscore.service';
import { computeMarketRatios } from './marketRatios';
import { toResultPublication } from './publications.service';
import { log } from '../config/logger';

const DAY_MS = 86_400_000;

/** Note de chaque titre au dernier relevé hebdomadaire d'au moins trois jours : en deçà, la variation n'a pas de sens. */
export async function previousNotes(tickers: string[]): Promise<Map<string, number>> {
  const last = await prisma.gScoreSnapshot.findFirst({
    where: { date: { lte: new Date(Date.now() - 3 * DAY_MS) } }, orderBy: { date: 'desc' }, select: { date: true },
  });
  if (!last) return new Map();
  const rows = await prisma.gScoreSnapshot.findMany({ where: { date: last.date, stock_ticker: { in: tickers } }, select: { stock_ticker: true, note: true } });
  return new Map(rows.map((r) => [r.stock_ticker, r.note]));
}

/** Dernière publication relevée par titre, si elle est récente (un dépôt ancien retrouvé n'est pas une nouvelle). */
async function latestResults(tickers: string[]): Promise<Map<string, { at: Date; label: string }>> {
  const rows = await prisma.financialPublication.findMany({
    where: { stock_ticker: { in: tickers }, created_at: { gte: new Date(Date.now() - 15 * DAY_MS) }, published_at: { gte: new Date(Date.now() - 45 * DAY_MS) } },
    orderBy: { created_at: 'asc' },
  });
  return new Map(rows.map((r) => [r.stock_ticker, { at: r.created_at, label: toResultPublication(r).periodLabel }]));
}

export async function loadAlertSnapshots(tickers: string[]): Promise<Map<string, AlertSnapshot>> {
  const out = new Map<string, AlertSnapshot>();
  if (tickers.length === 0) return out;

  const [stocks, series, board, before, results] = await Promise.all([
    prisma.stock.findMany({
      where: { symbol: { in: tickers } },
      select: {
        symbol: true, current_price: true, daily_change_percent: true, volume: true,
        fundamentals: { take: 1, orderBy: { year: 'desc' }, select: { eps: true } },
        annualFinancials: { take: 2, orderBy: { year: 'desc' }, select: { eps: true, dividend: true } },
      },
    }),
    getScreenerSeries().catch((e) => { log.error('[alertes] screener indisponible', e); return null; }),
    computeGScores().catch((e) => { log.error('[alertes] Score SIMBA indisponible', e); return null; }),
    previousNotes(tickers).catch((e) => { log.error('[alertes] relevé du score indisponible', e); return new Map<string, number>(); }),
    latestResults(tickers).catch((e) => { log.error('[alertes] publications indisponibles', e); return new Map<string, { at: Date; label: string }>(); }),
  ]);
  const seriesBy = new Map<string, ScreenerSeries>((series?.items ?? []).map((i: ScreenerSeries) => [i.symbol, i]));
  const simbaBy = new Map<string, number>((board?.rows ?? []).map((r) => [r.symbol, r.note]));

  for (const s of stocks) {
    const price = s.current_price > 0 ? s.current_price : null;
    const [latest, previous] = s.annualFinancials;
    const eps = s.fundamentals[0]?.eps ?? latest?.eps ?? null;
    const dividend = latest?.dividend ?? previous?.dividend ?? null;
    const ratios = price ? computeMarketRatios({ price, shares: null, eps, equity: null, dividend }) : null;
    const sr = seriesBy.get(s.symbol);
    const note = simbaBy.get(s.symbol) ?? null, earlier = before.get(s.symbol) ?? null;
    out.set(s.symbol, {
      price,
      change_pct: Number.isFinite(s.daily_change_percent) ? s.daily_change_percent : null,
      volume: Number.isFinite(s.volume) ? s.volume : null,
      avgVolume20: sr?.avgVolume20 ?? null,
      simba: note,
      simba_change: note !== null && earlier !== null ? note - earlier : null,
      results: results.get(s.symbol) ?? null,
      rsi14: sr?.rsi14 ?? null,
      ma50: sr?.ma50 ?? null,
      ma200: sr?.ma200 ?? null,
      per: ratios?.pe_ratio ?? null,
      dividend_yield: ratios?.dividend_yield ?? null,
      // Extrêmes 52 semaines HORS cours du jour (low52/high52 du screener l'incluent)
      prevHigh52: sr?.prevHigh52 ?? null,
      prevLow52: sr?.prevLow52 ?? null,
    });
  }
  return out;
}
