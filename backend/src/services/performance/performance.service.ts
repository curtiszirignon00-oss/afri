// Performance face au BRVM Composite et dividendes, pour un portefeuille simulé ou réel.
// Lecture seule. Les calculs sont dans engine.ts.

import prisma from '../../config/prisma';
import { splitDivisorAt } from '../splitAdjust.service';
import { findPortfolioByUserId, getPortfolioHistory } from '../portfolio.service.prisma';
import { findPortfolio as findRealPortfolio } from '../real-portfolio/real-portfolio.service';
import { loadMarketContext, loadStockRefs } from '../real-portfolio/market-data';
import { buildValueSeries, replay } from '../real-portfolio/ledger';
import { toIso } from '../real-portfolio/dates';
import { isBRVMTradingDay } from '../../config/brvmMarket';
import type { LedgerTx, SplitEvent } from '../real-portfolio/types';
import {
  compare, dividendsOn, expectedDividends, indexFromFlows, indexFromTotal, monthsBefore, periods, valueAt,
  type DailyValue, type DividendLine, type DividendRef, type ExpectedDividend, type PerfPeriod, type PerfPoint,
} from './engine';

const COMPOSITE = 'BRVM COMPOSITE';
/** Les dividendes d'avant 2022 ne sont pas encore rapprochés : on ne les compte pas. */
const DIVIDENDS_SINCE = 2022;
const TTL_MS = 10 * 60 * 1000;

type Named<T> = T & { name: string };

export interface PerformanceReport {
  kind: 'simulated' | 'real';
  id: string;
  name: string;
  /** total = espèces et titres ; securities = titres seuls (les espèces passées d'un portefeuille réel sont inconnues) */
  basis: 'total' | 'securities';
  startDate: string | null;
  priceDate: string;
  totalValue: number;
  cash: number;
  costBasis: number;
  series: PerfPoint[];
  periods: PerfPeriod[];
  dividends: {
    since: number;
    received: Named<DividendLine>[];
    receivedTotal: number;
    receivedLast12m: number;
    pending: Named<DividendLine>[];
    expected: Named<ExpectedDividend>[];
    expectedTotal: number;
    /** Dividendes attendus sur douze mois ÷ prix de revient des lignes détenues, en % */
    yieldOnCost: number | null;
  };
  positions: { ticker: string; name: string; sector: string; quantity: number; averageCost: number; lastPrice: number; marketValue: number; gainPct: number; weight: number }[];
}

let compositeCache: { at: number; series: DailyValue[] } | null = null;

/** Composite : historique reconstitué jusqu'à la première séance relevée, puis valeurs officielles. */
export async function compositeSeries(): Promise<DailyValue[]> {
  if (compositeCache && Date.now() - compositeCache.at < TTL_MS) return compositeCache.series;
  const official = await prisma.marketIndexHistory.findMany({
    where: { index_name: COMPOSITE, close: { gt: 0 } }, orderBy: { date: 'asc' }, select: { date: true, close: true },
  });
  const rebuilt = await prisma.reconstructedIndexHistory.findMany({
    where: { index_code: 'MARKET_CAP', value: { gt: 0 }, ...(official[0] ? { date: { lt: official[0].date } } : {}) },
    orderBy: { date: 'asc' }, select: { date: true, value: true },
  });
  const series = [
    ...rebuilt.map(r => ({ date: toIso(r.date), value: r.value })),
    ...official.map(r => ({ date: toIso(r.date), value: r.close })),
  ];
  if (series.length) compositeCache = { at: Date.now(), series };
  return series;
}

/** Dividendes vérifiés des titres ; `adjusted` : montants ramenés à la base de cours actuelle. */
async function loadDividends(tickers: string[], adjusted: boolean): Promise<DividendRef[]> {
  if (!tickers.length) return [];
  const rows = await prisma.corporateAction.findMany({
    where: { stock_ticker: { in: tickers }, type: 'DIVIDEND', verified: true, ex_date: { gte: new Date(Date.UTC(DIVIDENDS_SINCE, 0, 1)) } },
    orderBy: { ex_date: 'asc' },
    select: { stock_ticker: true, fiscal_year: true, ex_date: true, payment_date: true, amount: true },
  });
  return Promise.all(rows.filter(r => (r.amount ?? 0) > 0).map(async r => ({
    ticker: r.stock_ticker,
    fiscalYear: r.fiscal_year,
    exDate: toIso(r.ex_date),
    paymentDate: r.payment_date ? toIso(r.payment_date) : null,
    amount: r.amount! / (adjusted ? await splitDivisorAt(r.stock_ticker, r.ex_date) : 1),
  })));
}

interface Assembled {
  kind: PerformanceReport['kind'];
  id: string;
  name: string;
  basis: PerformanceReport['basis'];
  cash: number;
  txs: LedgerTx[];
  index: DailyValue[];
  splitsOf: (t: string) => SplitEvent[];
  /** Les quantités des opérations sont-elles déjà dans la base de cours actuelle ? */
  currentBase: boolean;
}

async function assemble(a: Assembled): Promise<PerformanceReport> {
  const tickers = [...new Set(a.txs.map(t => t.ticker))];
  const [composite, refs, dividendRefs] = await Promise.all([compositeSeries(), loadStockRefs(), loadDividends(tickers, a.currentBase)]);
  const refOf = new Map(refs.map(r => [r.symbol, r]));
  const named = <T extends { ticker: string }>(list: T[]): Named<T>[] => list.map(x => ({ ...x, name: refOf.get(x.ticker)?.name ?? x.ticker }));
  const today = toIso(new Date());

  const open = replay(a.txs, a.splitsOf).positions.filter(p => p.quantity > 0);
  const held = new Map(open.map(p => [p.ticker, p.quantity]));
  const heldBefore = (ticker: string, exDate: string) =>
    replay(a.txs.filter(t => t.ticker === ticker && t.date < exDate), a.splitsOf, undefined, exDate).positions[0]?.quantity ?? 0;

  const { received, pending } = dividendsOn(dividendRefs, heldBefore, today);
  // L'estimation porte sur les actions d'aujourd'hui : un dividende antérieur à un fractionnement y est ramené
  const expected = expectedDividends(a.currentBase ? dividendRefs : await loadDividends([...held.keys()], true), held, pending, today);

  const lines = open.map(p => {
    const ref = refOf.get(p.ticker);
    const lastPrice = ref?.lastPrice || p.averageCost;
    return {
      ticker: p.ticker, name: ref?.name ?? p.ticker, sector: ref?.sector ?? 'Autre', quantity: p.quantity, averageCost: p.averageCost, lastPrice,
      marketValue: p.quantity * lastPrice, gainPct: p.averageCost > 0 ? (lastPrice / p.averageCost - 1) * 100 : 0, weight: 0,
    };
  }).sort((x, y) => y.marketValue - x.marketValue);
  const totalValue = a.cash + lines.reduce((s, l) => s + l.marketValue, 0);
  for (const l of lines) l.weight = totalValue > 0 ? (l.marketValue / totalValue) * 100 : 0;
  const costBasis = open.reduce((s, p) => s + p.costBasis, 0);

  const lastIndex = a.index.length - 1;
  const sessions = a.index.filter((p, i) => i === 0 || i === lastIndex || isBRVMTradingDay(new Date(`${p.date}T00:00:00.000Z`)));
  const series = compare(sessions, composite);
  const yearAgo = monthsBefore(today, 12);
  const expectedTotal = expected.reduce((s, d) => s + d.estimate, 0);

  return {
    kind: a.kind, id: a.id, name: a.name, basis: a.basis,
    startDate: series[0]?.date ?? null,
    priceDate: composite[composite.length - 1]?.date ?? today,
    totalValue, cash: a.cash, costBasis,
    series, periods: periods(series),
    dividends: {
      since: DIVIDENDS_SINCE,
      received: named(received),
      receivedTotal: received.reduce((s, d) => s + d.total, 0),
      receivedLast12m: received.filter(d => d.exDate > yearAgo).reduce((s, d) => s + d.total, 0),
      pending: named(pending),
      expected: named(expected),
      expectedTotal,
      yieldOnCost: costBasis > 0 && expectedTotal > 0 ? (expectedTotal / costBasis) * 100 : null,
    },
    positions: lines,
  };
}

/** Portefeuille simulé : quantités et prix sont enregistrés dans la base de cours actuelle. */
export async function simulatedPerformance(userId: string, portfolioId: string): Promise<PerformanceReport | null> {
  const portfolio = await findPortfolioByUserId(userId, undefined, portfolioId);
  if (!portfolio) return null;
  const rows = await prisma.transaction.findMany({
    where: { portfolioId: portfolio.id }, orderBy: { created_at: 'asc' },
    select: { id: true, stock_ticker: true, type: true, quantity: true, price_per_share: true, created_at: true },
  });
  const txs: LedgerTx[] = rows.filter(r => r.created_at).map(r => ({
    id: r.id, ticker: r.stock_ticker, side: r.type === 'SELL' ? 'SELL' : 'BUY', date: toIso(r.created_at!),
    quantity: r.quantity, price: r.price_per_share, fees: 0,
  }));
  // La comparaison commence au premier ordre : avant, le portefeuille n'a rien choisi
  const first = txs[0]?.date;
  const history = first ? await getPortfolioHistory(userId, undefined, portfolio.id) : [];
  const start = first ? history.filter(h => h.date < first).slice(-1) : [];
  const index = indexFromTotal([...start, ...history.filter(h => first !== undefined && h.date >= first)]);
  return assemble({
    kind: 'simulated', id: portfolio.id, name: portfolio.name, basis: 'total', cash: portfolio.cash_balance,
    txs, index, splitsOf: () => [], currentBase: true,
  });
}

/** Portefeuille réel : le registre est dans la base du jour de chaque opération, les fractionnements sont rejoués. */
export async function realPerformance(userId: string, portfolioId?: string | null): Promise<PerformanceReport | null> {
  const portfolio = await findRealPortfolio(userId, portfolioId);
  if (!portfolio) return null;
  const rows = await prisma.realTransaction.findMany({ where: { portfolioId: portfolio.id }, orderBy: [{ trade_date: 'asc' }, { created_at: 'asc' }] });
  const txs: LedgerTx[] = rows.map(t => ({
    id: t.id, ticker: t.stock_ticker, side: t.side as LedgerTx['side'], date: toIso(t.trade_date), quantity: t.quantity, price: t.price, fees: t.fees,
  }));
  const ctx = await loadMarketContext(txs.map(t => ({ ticker: t.ticker, from: t.date })));
  const lastPrice = new Map(ctx.stocks.map(s => [s.symbol, s.lastPrice]));
  const values = txs.length ? buildValueSeries(txs, ctx.bars, ctx.splits, ctx.today, t => lastPrice.get(t) ?? 0) : [];
  const marketPrice = (ticker: string, date: string) =>
    (date === ctx.today && lastPrice.get(ticker)) || valueAt(ctx.bars(ticker).filter(b => b.close > 0).map(b => ({ date: b.date, value: b.close })), date);
  return assemble({
    kind: 'real', id: portfolio.id, name: portfolio.name, basis: 'securities', cash: portfolio.cash?.amount ?? 0,
    txs, index: indexFromFlows(values, txs, marketPrice), splitsOf: ctx.splits, currentBase: false,
  });
}
