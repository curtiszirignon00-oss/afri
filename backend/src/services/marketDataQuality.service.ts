// Contrôle automatique des données de marché après la clôture.
//
// Lancé une fois la bougie du jour enregistrée (18h00 GMT). Il ne corrige rien : il
// signale ce qu'un humain doit regarder, dans les logs et par une notification aux
// administrateurs. Les anomalies de ce type passaient inaperçues jusqu'à l'audit de
// novembre 2026 (bougies incohérentes, séances manquantes, titres sans relevé).

import prisma from '../config/prisma';
import { log } from '../config/logger';
import { isBRVMTradingDay } from '../config/brvmMarket';
import { adjustHistoryRows } from './splitAdjust.service';
import { createNotification } from './notification.service';

/** Limite de variation quotidienne de la BRVM, avec une petite marge d'arrondi. */
const MAX_DAILY_MOVE_PERCENT = 7.5;
const MOVE_TOLERANCE = 0.05;

export interface MarketDataIssue {
  kind: 'missing_candle' | 'incoherent_candle' | 'excess_move' | 'no_intraday' | 'copied_session' | 'index_missing';
  ticker: string;
  detail: string;
}

export interface MarketDataReport {
  date: string;
  checked: number;
  issues: MarketDataIssue[];
  skipped?: string;
}

export async function checkMarketDataQuality(day: Date = new Date()): Promise<MarketDataReport> {
  const session = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
  const date = session.toISOString().slice(0, 10);
  if (!isBRVMTradingDay(session)) return { date, checked: 0, issues: [], skipped: 'jour sans cotation' };

  const nextDay = new Date(session.getTime() + 86_400_000);
  const [stocks, recent, intraday, indices, indexRows] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, trading_suspended_at: true } }),
    prisma.stockHistory.findMany({
      where: { date: { gte: new Date(session.getTime() - 15 * 86_400_000), lt: nextDay } },
      orderBy: { date: 'asc' },
      select: { stock_ticker: true, date: true, open: true, high: true, low: true, close: true, volume: true },
    }),
    prisma.intradaySnapshot.findMany({ where: { timestamp: { gte: session, lt: nextDay } }, select: { stock_ticker: true }, distinct: ['stock_ticker'] }),
    prisma.marketIndex.findMany({ select: { index_name: true } }),
    prisma.marketIndexHistory.findMany({ where: { date: { gte: session, lt: nextDay } }, select: { index_name: true } }),
  ]);

  // Cours ajustés : un fractionnement du jour n'est pas une anomalie de variation
  const adjusted = await adjustHistoryRows(recent);
  const byTicker = new Map<string, typeof adjusted>();
  for (const r of adjusted) { const l = byTicker.get(r.stock_ticker) ?? []; l.push(r); byTicker.set(r.stock_ticker, l); }
  const withIntraday = new Set(intraday.map(r => r.stock_ticker));

  const issues: MarketDataIssue[] = [];
  let copied = 0;
  for (const s of stocks) {
    const suspended = !!s.trading_suspended_at;
    const rows = byTicker.get(s.symbol) ?? [];
    const today = rows.find(r => r.date.getTime() === session.getTime());
    const previous = [...rows].reverse().find(r => r.date.getTime() < session.getTime());

    if (!today) {
      if (!suspended) issues.push({ kind: 'missing_candle', ticker: s.symbol, detail: 'aucune bougie enregistrée pour la séance' });
      continue;
    }
    if (!(today.open > 0 && today.high > 0 && today.low > 0 && today.close > 0)
      || today.high < Math.max(today.open, today.close) || today.low > Math.min(today.open, today.close)) {
      issues.push({ kind: 'incoherent_candle', ticker: s.symbol, detail: `O ${today.open} H ${today.high} B ${today.low} C ${today.close}` });
    }
    if (previous && previous.close > 0) {
      const move = (today.close / previous.close - 1) * 100;
      if (Math.abs(move) > MAX_DAILY_MOVE_PERCENT + MOVE_TOLERANCE) {
        issues.push({ kind: 'excess_move', ticker: s.symbol, detail: `${previous.close} → ${today.close} (${move > 0 ? '+' : ''}${move.toFixed(1)} %)` });
      }
      if (today.volume > 0 && today.volume === previous.volume && today.close === previous.close && today.open === previous.open) copied++;
    }
    if (!suspended && !withIntraday.has(s.symbol)) {
      issues.push({ kind: 'no_intraday', ticker: s.symbol, detail: 'aucun relevé intraday pendant la séance' });
    }
  }

  // Tout le marché identique à la veille, volume compris : la source n'a pas été mise à
  // jour, ou c'est un jour férié absent de BRVM_HOLIDAYS.
  const quoted = stocks.length - issues.filter(i => i.kind === 'missing_candle').length;
  if (quoted > 0 && copied / quoted >= 0.8) {
    issues.push({ kind: 'copied_session', ticker: '*', detail: `${copied} titres sur ${quoted} identiques à la séance précédente — jour férié à ajouter à BRVM_HOLIDAYS ?` });
  }

  const savedIndices = new Set(indexRows.map(r => r.index_name));
  const missingIndices = indices.filter(i => !savedIndices.has(i.index_name)).map(i => i.index_name);
  if (missingIndices.length) {
    issues.push({ kind: 'index_missing', ticker: '*', detail: `indices sans valeur du jour : ${missingIndices.join(', ')}` });
  }

  return { date, checked: stocks.length, issues };
}

const KIND_LABEL: Record<MarketDataIssue['kind'], string> = {
  missing_candle: 'Bougie manquante',
  incoherent_candle: 'Bougie incohérente',
  excess_move: 'Variation au-delà de 7,5 %',
  no_intraday: 'Sans relevé intraday',
  copied_session: 'Séance recopiée',
  index_missing: 'Indice manquant',
};

/** Lance le contrôle, journalise le résultat et prévient les administrateurs s'il y a des anomalies. */
export async function runDailyMarketDataCheck(day: Date = new Date()): Promise<MarketDataReport> {
  const report = await checkMarketDataQuality(day);
  if (report.skipped) return report;

  if (report.issues.length === 0) {
    log.info(`[QUALITÉ MARCHÉ] ${report.date} : ${report.checked} titres contrôlés, aucune anomalie.`);
    return report;
  }

  const byKind = new Map<MarketDataIssue['kind'], MarketDataIssue[]>();
  for (const i of report.issues) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i]);
  const lines = [...byKind].map(([kind, list]) =>
    `${KIND_LABEL[kind]} (${list.length}) : ${list.slice(0, 12).map(i => (i.ticker === '*' ? i.detail : `${i.ticker} ${i.detail}`)).join(' ; ')}${list.length > 12 ? ' …' : ''}`);
  log.warn(`[QUALITÉ MARCHÉ] ${report.date} : ${report.issues.length} anomalie(s)\n  ${lines.join('\n  ')}`);

  try {
    const title = `Données de marché du ${report.date.split('-').reverse().join('/')} : ${report.issues.length} anomalie(s)`;
    // Le contrôle peut être lancé deux fois le même soir (cron interne + appel externe) :
    // une seule notification par séance.
    const alreadySent = await prisma.notification.findFirst({
      where: { type: 'SYSTEM', title: { startsWith: `Données de marché du ${report.date.split('-').reverse().join('/')}` } },
      select: { id: true },
    });
    if (alreadySent) return report;

    const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
    const summary = [...byKind].map(([kind, list]) => `${KIND_LABEL[kind]} : ${list.length}`).join(' · ');
    await Promise.all(admins.map(a => createNotification({
      userId: a.id,
      type: 'SYSTEM',
      title,
      message: summary,
      metadata: { kind: 'market_data_quality', date: report.date, issues: report.issues.slice(0, 100) },
    } as Parameters<typeof createNotification>[0])));
  } catch (err) {
    log.error('[QUALITÉ MARCHÉ] Notification aux administrateurs impossible :', err);
  }
  return report;
}
