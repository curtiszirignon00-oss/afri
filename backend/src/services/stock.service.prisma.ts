import { log } from '../config/logger';
// backend/src/services/stock.service.prisma.ts

import prisma from "../config/prisma";
import { Prisma } from '@prisma/client';
import { StockData } from "./scraping.service";
import { cacheGet, cacheSet, cacheInvalidatePattern, hashFilters, singleFlight, CACHE_TTL, CACHE_KEYS } from './cache.service';
import { isWithinBRVMCollectionWindow, clampToSessionEnd, sessionChangePercent, withSessionChange } from '../config/brvmMarket';
import { marketCapFCFA } from '../ai/format';
import { computeMarketRatios } from './marketRatios';
import { adjustForSplits, adjustHistoryRows, unadjustHistoryRows } from './splitAdjust.service';
import { perfSince, sessionsOnly, spanStart, sparkSince } from '../utils/periodPerf';
import { computeTechnicals } from '../utils/technicals';

// <-- AJOUT : Mapping des secteurs pour assignation automatique lors du scraping
const SECTOR_MAPPING: Record<string, string> = {
  // === CONSOMMATION DE BASE ===
  'NTLC': 'Consommation de Base',
  'PALC': 'Consommation de Base',
  'SCRC': 'Consommation de Base',
  'SICC': 'Consommation de Base',
  'SLBC': 'Consommation de Base',
  'SOGC': 'Consommation de Base',
  'SPHC': 'Consommation de Base',
  'STBC': 'Consommation de Base',
  'UNLC': 'Consommation de Base',

  // === CONSOMMATION DISCRÉTIONNAIRE ===
  'ABJC': 'Consommation Discrétionnaire',
  'BNBC': 'Consommation Discrétionnaire',
  'CFAC': 'Consommation Discrétionnaire',
  'LNBB': 'Consommation Discrétionnaire',
  'NEIC': 'Consommation Discrétionnaire',
  'PRSC': 'Consommation Discrétionnaire',
  'UNXC': 'Consommation Discrétionnaire',

  // === ENERGIE ===
  'SHEC': 'Energie',
  'SMBC': 'Energie',
  'TTLC': 'Energie',
  'TTLS': 'Energie',

  // === INDUSTRIELS ===
  'CABC': 'Industriels',
  'FTSC': 'Industriels',
  'SDSC': 'Industriels',
  'SVOC': 'Industriels', // MOVIS CI — desactivee en base, mappee pour ne pas alerter a chaque scrape
  'SEMC': 'Industriels',
  'SIVC': 'Industriels',
  'STAC': 'Industriels',

  // === SERVICES FINANCIERS ===
  'BBGC': 'Services Financiers',
  'BICB': 'Services Financiers',
  'BICC': 'Services Financiers',
  'BOAB': 'Services Financiers',
  'BOABF': 'Services Financiers',
  'BOAC': 'Services Financiers',
  'BOAM': 'Services Financiers',
  'BOAN': 'Services Financiers',
  'BOAS': 'Services Financiers',
  'CBIBF': 'Services Financiers',
  'ECOC': 'Services Financiers',
  'ETIT': 'Services Financiers',
  'NSBC': 'Services Financiers',
  'ORGT': 'Services Financiers',
  'SAFC': 'Services Financiers',
  'SGBC': 'Services Financiers',
  'SIBC': 'Services Financiers',

  // === SERVICES PUBLICS ===
  'CIEC': 'Services Publics',
  'SDCC': 'Services Publics',

  // === TÉLÉCOMMUNICATIONS ===
  'ONTBF': 'Télécommunications',
  'ORAC': 'Télécommunications',
  'SNTS': 'Télécommunications',
};

/**
 * Symboles alternatifs -> symbole canonique utilise chez nous.
 *
 * Le scraper deduit le symbole depuis l'URL Sikafinance. Si la source publie une
 * valeur sous un code different du notre, l'upsert (qui matche sur `symbol`)
 * creerait une SECONDE ligne pour la meme societe : deux fiches, deux pages, et
 * les positions des utilisateurs eclatees entre les deux. Cette table normalise
 * le symbole scrape avant tout acces base.
 *
 * BBGC a ete ajoute a la main (admis a la cote le 2026-09-24, non encore publie
 * par la source). A verifier / ajuster des que Sikafinance le cotera.
 */
const SYMBOL_ALIASES: Record<string, string> = {
  // Vide a ce jour : verifie le 2026-09-24 sur les 49 valeurs cotees, tous les
  // codes de la source correspondent aux notres (BBGC inclus). Le garde-fou
  // reste en place pour les prochaines admissions a la cote.
};

export function normalizeSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  return SYMBOL_ALIASES[upper] ?? upper;
}

/**
 * Ecart relatif toléré entre la clôture officielle en base et celle déduite de
 * la variation. La variation publiée est arrondie au centième de % : l'écart dû
 * à l'arrondi reste < 0,01 %. Au-delà, l'historique ne correspond pas à la
 * référence du jour (séance manquante en base, ajustement de cours de référence
 * après dividende ou split) et on garde la valeur déduite.
 */
const PREVIOUS_CLOSE_TOLERANCE = 0.001;

/** Dernière séance officielle strictement antérieure à aujourd'hui (UTC), par titre. */
async function getLastOfficialSessions(): Promise<Map<string, { close: number; volume: number }>> {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  // 15 jours couvrent les ponts et fériés ; au-delà, la valeur déduite prend le relais
  const since = new Date(today.getTime() - 15 * 24 * 60 * 60 * 1000);

  const rows = await prisma.stockHistory.findMany({
    where: { date: { gte: since, lt: today } },
    select: { stock_ticker: true, date: true, close: true, volume: true },
    orderBy: { date: 'desc' },
  });

  const sessions = new Map<string, { close: number; volume: number }>();
  for (const row of rows) {
    if (!sessions.has(row.stock_ticker) && row.close > 0) {
      sessions.set(row.stock_ticker, { close: row.close, volume: row.volume });
    }
  }
  return sessions;
}

export async function saveStocks(stocksData: StockData[]) {
  try {
    let lastSessions = new Map<string, { close: number; volume: number }>();
    try {
      lastSessions = await getLastOfficialSessions();
    } catch (err) {
      log.error('⚠️ Clôtures officielles indisponibles (previous_close déduit de la variation):', err);
    }

    // Cours d'ouverture : relevé uniquement pendant la séance (fixing de 09h45 → fermeture)
    const now = new Date();
    const inSession = isWithinBRVMCollectionWindow(now);
    const sessionDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    for (const data of stocksData) {
      if (!data.symbol || data.lastPrice === null) continue;

      // Un code alternatif cote source ne doit pas creer un doublon de fiche
      const symbol = normalizeSymbol(data.symbol);

      // Déduit le "previous_close" en inversant la variation.
      // `last - last * pct` est faux : la variation se rapporte au cours de la
      // veille, pas au cours du jour. L'ecart est invisible a +0,5% mais reel
      // des que la valeur bouge (BBGC a +7,48% : 6712 au lieu de 6750).
      const derivedClose = data.change
        ? data.lastPrice / (1 + data.change / 100)
        : data.lastPrice;

      // La variation publiée étant arrondie, la valeur déduite est approchée
      // (STBC le 02/11/2026 : 21499,36 au lieu de 21500). On lui préfère la
      // clôture officielle en base quand elles concordent.
      const lastSession = lastSessions.get(symbol);
      const officialClose = lastSession?.close;
      const previousClose =
        officialClose && Math.abs(officialClose - derivedClose) / officialClose <= PREVIOUS_CLOSE_TOLERANCE
          ? officialClose
          : Math.round(derivedClose);

      // Ouverture officielle du jour (colonne « Ouverture » de la source = fixing de 09h45).
      // La source a ~30 min de retard : jusque vers 10h15 elle affiche encore la ligne de la
      // veille (même dernier cours ET même volume cumulé). Ces relevés périmés sont ignorés,
      // même règle que saveIntradaySnapshots.
      const staleRow = !!lastSession && lastSession.volume > 0
        && (data.volume ?? 0) === lastSession.volume && data.lastPrice === lastSession.close;
      const sessionOpen = inSession && !staleRow && data.opening !== null && data.opening > 0
        ? { open_price: data.opening, open_date: sessionDate }
        : {};

      // <-- AJOUT : Récupérer le secteur depuis le mapping
      const sector = SECTOR_MAPPING[symbol] || null;

      // Une valeur absente du mapping (nouvelle admission a la cote) doit etre
      // signalee : sans secteur elle sort des filtres de /markets.
      if (!sector) {
        log.warn(`⚠️  ${symbol} (${data.name}) n'est pas dans SECTOR_MAPPING — secteur existant conserve`);
      }

      await prisma.stock.upsert({
        where: { symbol },
        update: {
          company_name: data.name,
          current_price: data.lastPrice,
          daily_change_percent: data.change ?? 0,
          volume: data.volume ?? 0,
          previous_close: previousClose,
          // Secteur ecrit uniquement si le mapping le connait : sinon on preserve
          // la valeur en base (sans ce garde-fou, chaque scrape la remettait a null)
          ...(sector ? { sector } : {}),
          ...sessionOpen,
          updated_at: new Date(),
        },
        create: {
          symbol,
          company_name: data.name,
          current_price: data.lastPrice,
          daily_change_percent: data.change ?? 0,
          volume: data.volume ?? 0,
          previous_close: previousClose,
          // volumeXOF = capitaux echanges dans la journee, PAS la capitalisation.
          // On laisse 0 (= inconnu, masque a l'affichage) : calculateAndUpdateDailyRatios
          // le calculera correctement des que les fondamentaux seront saisis.
          market_cap: 0,
          sector: sector, // <-- AJOUT : Assignation du secteur lors de la création
          ...sessionOpen,
        }
      });
    }
    log.debug(`✅ ${stocksData.length} actions traitées par Prisma.`);

    // Invalider le cache des stocks apres mise a jour
    await cacheInvalidatePattern('stocks:*');
    await cacheInvalidatePattern('stock:*');
  } catch (error) {
    log.error('❌ Erreur lors de la sauvegarde Prisma des actions:', error);
    throw error;
  }
}

// Champs des relations renvoyés par GET /api/stocks (lus côté front via screenerUtils,
// ScreenerTable, BRVMMarketMap, StockComparison, watchlistModel). Garder une petite marge.
const LIST_FUNDAMENTAL_FIELDS = [
  'year', 'market_cap', 'shares_outstanding', 'pe_ratio', 'pb_ratio', 'roe', 'roa', 'eps',
  'dividend_yield', 'profit_margin', 'debt_to_equity',
] as const;
const LIST_ANNUAL_FIELDS = ['year', 'revenue', 'net_income', 'eps', 'dividend'] as const;

function pickFields<K extends string>(fields: readonly K[]) {
  return <T extends Record<string, unknown>>(row: T): Partial<Pick<T, Extract<K, keyof T>>> => {
    const out: Record<string, unknown> = {};
    for (const f of fields) if (f in row) out[f] = row[f];
    return out as Partial<Pick<T, Extract<K, keyof T>>>;
  };
}

type StockListFilters = Parameters<typeof computeAllStocks>[0];

/** Liste du screener. Requêtes simultanées sur cache froid : un seul calcul (singleFlight). */
export function getAllStocks(filters: StockListFilters) {
  return singleFlight(CACHE_KEYS.stocks(hashFilters(filters)), () => computeAllStocks(filters));
}

async function computeAllStocks(filters: {
  searchTerm?: string,
  sector?: string,
  sortBy?: string,
  minMarketCap?: number,
  maxMarketCap?: number,
  minPE?: number,
  maxPE?: number,
  minDividend?: number,
  maxDividend?: number
}) {
  try {
    const { searchTerm, sector, sortBy, minMarketCap, maxMarketCap, minPE, maxPE, minDividend, maxDividend } = filters;

    // Cache: verifier le cache
    const cacheKey = CACHE_KEYS.stocks(hashFilters(filters));
    // Variation du jour nulle les jours sans cotation — appliquée à la sortie, pas dans le cache
    const cached = await cacheGet<any[]>(cacheKey);
    if (cached) return cached.map(s => withSessionChange(s));

    // Build WHERE clause dynamically
    const whereClause: Prisma.StockWhereInput = {
      is_active: true, // Always filter for active stocks
    };
    if (searchTerm) {
      whereClause.OR = [ // Search in symbol OR company name
        { symbol: { contains: searchTerm, mode: 'insensitive' } },
        { company_name: { contains: searchTerm, mode: 'insensitive' } },
      ];
    }
    if (sector && sector !== 'all') {
      whereClause.sector = sector;
    }

    // Le filtre de capitalisation est appliqué plus bas, sur cours × nombre de titres :
    // la colonne stock.market_cap n'est pas fiable (anciens capitaux échangés).

    // Fetch stocks with fundamentals and annual financials
    const stocks = await prisma.stock.findMany({
      where: whereClause,
      include: {
        fundamentals: {
          take: 1,
          orderBy: { year: 'desc' }
        },
        annualFinancials: {
          orderBy: { year: 'desc' },
          take: 2 // le dernier exercice, et le précédent pour le repli du dividende
        }
      }
    });

    // Calculate P/E ratio and dividend yield for each stock
    const stocksWithCalculations = stocks.map(stock => {
      // Même moteur et mêmes entrées que le calcul quotidien de la fiche titre
      // (services/daily-ratios.service.ts) : PER plafonné, dividende de l'exercice
      // précédent tant que celui du dernier exercice n'est pas connu.
      const [latestFinancial, previousFinancial] = stock.annualFinancials;
      const eps = stock.fundamentals[0]?.eps ?? latestFinancial?.eps ?? null;
      const dividend = latestFinancial?.dividend ?? previousFinancial?.dividend ?? null;
      const live = stock.current_price > 0
        ? computeMarketRatios({ price: stock.current_price, shares: null, eps, equity: null, dividend })
        : null;
      const pe_ratio = live?.pe_ratio ?? null;
      const dividend_yield = live?.dividend_yield ?? null;

      // Capitalisation en FCFA : cours × titres (même règle que la carte de marché).
      // 0 = inconnue (masquée à l'affichage).
      const fund = stock.fundamentals[0];
      const market_cap = marketCapFCFA(
        stock.current_price,
        fund?.shares_outstanding ?? stock.shares_outstanding,
        fund?.market_cap,
      ) ?? 0;

      return {
        ...stock,
        // La liste n'a besoin que de quelques champs des fondamentaux et des comptes annuels
        // (screener, cartes, carte de marché, comparateur, watchlist) : les lignes complètes
        // représentaient la moitié du poids de la réponse.
        fundamentals: stock.fundamentals.map(pickFields(LIST_FUNDAMENTAL_FIELDS)),
        annualFinancials: stock.annualFinancials.map(pickFields(LIST_ANNUAL_FIELDS)),
        market_cap,
        pe_ratio,
        dividend_yield
      };
    });

    // Apply market cap, P/E and dividend filters
    let filteredStocks = stocksWithCalculations;

    // Un titre sans capitalisation connue ne satisfait aucune borne
    if (minMarketCap !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.market_cap > 0 && s.market_cap >= minMarketCap);
    }
    if (maxMarketCap !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.market_cap > 0 && s.market_cap <= maxMarketCap);
    }

    if (minPE !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.pe_ratio !== null && s.pe_ratio >= minPE);
    }
    if (maxPE !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.pe_ratio !== null && s.pe_ratio <= maxPE);
    }
    if (minDividend !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.dividend_yield !== null && s.dividend_yield >= minDividend);
    }
    if (maxDividend !== undefined) {
      filteredStocks = filteredStocks.filter(s => s.dividend_yield !== null && s.dividend_yield <= maxDividend);
    }

    // Sort by P/E or dividend if requested
    if (sortBy === 'pe') {
      filteredStocks.sort((a, b) => {
        if (a.pe_ratio === null) return 1;
        if (b.pe_ratio === null) return -1;
        return a.pe_ratio - b.pe_ratio;
      });
    } else if (sortBy === 'dividend') {
      filteredStocks.sort((a, b) => {
        if (a.dividend_yield === null) return 1;
        if (b.dividend_yield === null) return -1;
        return b.dividend_yield - a.dividend_yield; // Descending order for dividend
      });
    } else {
      // Apply original sorting
      switch (sortBy) {
        case 'change':
          filteredStocks.sort((a, b) => b.daily_change_percent - a.daily_change_percent);
          break;
        case 'price':
          filteredStocks.sort((a, b) => b.current_price - a.current_price);
          break;
        case 'volume':
          filteredStocks.sort((a, b) => b.volume - a.volume);
          break;
        case 'name':
          filteredStocks.sort((a, b) => a.company_name.localeCompare(b.company_name));
          break;
      }
    }

    // Cache: stocker le resultat (TTL 1h)
    await cacheSet(cacheKey, filteredStocks, CACHE_TTL.STOCKS);

    return filteredStocks.map(s => withSessionChange(s));
  } catch (error) {
    log.error('❌ Erreur lors de la récupération Prisma des actions:', error);
    throw error;
  }
}

export async function getStockBySymbol(symbol: string) {
  try {
    const stock = await prisma.stock.findUnique({
      where: { symbol },
    });
    return stock ? withSessionChange(stock) : stock;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération de ${symbol}:`, error);
    throw error;
  }
}

export async function getTopStocks(limit: number = 6) {
  try {
    const stocks = await prisma.stock.findMany({
      where: { is_active: true },
      orderBy: {
        daily_change_percent: 'desc',
      },
      take: limit,
    });
    return stocks.map(s => withSessionChange(s));
  } catch (error) {
    log.error('❌ Erreur lors de la récupération des top stocks:', error);
    throw error;
  }
}

/** Plus fortes baisses du jour (le « flop » de la page d'accueil). */
export async function getFlopStocks(limit: number = 1) {
  try {
    const stocks = await prisma.stock.findMany({
      where: { is_active: true },
      orderBy: { daily_change_percent: 'asc' },
      take: limit,
    });
    return stocks.map(s => withSessionChange(s));
  } catch (error) {
    log.error('❌ Erreur lors de la récupération des flop stocks:', error);
    throw error;
  }
}

// ========================================
// NOUVELLES FONCTIONS POUR STOCK DETAILS
// ========================================

/**
 * Récupère l'historique des prix d'une action
 * @param symbol - Le symbole de l'action (ex: SLBC)
 * @param period - Période: '1M' | '3M' | '6M' | '1Y' | 'ALL'
 */
/**
 * Bougie journalière de la séance en cours, agrégée depuis les snapshots intraday.
 *
 * La bougie du jour n'est écrite en base qu'à 18h00 (cron saveCurrentDayHistory).
 * Sans ce calcul, de l'ouverture jusqu'à 18h le graphique J1 n'avait pas de
 * bougie du jour : le front la fabriquait avec la clôture de la veille et le
 * cours courant, sans plus haut ni plus bas de séance — un décrochage intraday
 * (ex. SNTS 41 880 → 39 995 → 41 745) était visible en H1 mais pas en J1.
 *
 * Mêmes conventions que getIntradayHourly() : snapshots hors séance écartés,
 * volume = dernier cumul du jour. Ouverture = cours d'ouverture officiel du jour
 * (fixing de 09h45, relevé par saveStocks) ; à défaut, premier prix observé — la
 * source ayant ~30 min de retard, ce premier relevé date de 10h15 et peut s'écarter
 * du fixing. La bougie officielle de 18h00 utilise la même ouverture.
 */
export async function getLiveSessionBar(symbol: string, now: Date = new Date()) {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [rawSnapshots, stock] = await Promise.all([
    prisma.intradaySnapshot.findMany({
      where: { stock_ticker: symbol, timestamp: { gte: dayStart, lte: now } },
      orderBy: { timestamp: 'asc' },
    }),
    prisma.stock.findUnique({ where: { symbol }, select: { open_price: true, open_date: true } }),
  ]);
  const snapshots = rawSnapshots.filter(s => isWithinBRVMCollectionWindow(s.timestamp));
  if (snapshots.length === 0) return null;

  const prices = snapshots.map(s => s.price);
  const officialOpen = stock?.open_price && stock.open_price > 0
    && stock.open_date?.getTime() === dayStart.getTime()
    ? stock.open_price
    : null;
  const open = officialOpen ?? prices[0];
  return {
    dateKey: dayStart.toISOString().slice(0, 10),
    open,
    high: Math.max(open, ...prices),
    low: Math.min(open, ...prices),
    close: prices[prices.length - 1],
    volume: snapshots[snapshots.length - 1].volume,
  };
}

export async function getStockHistory(
  symbol: string,
  period: '1D' | '5D' | '1M' | '3M' | '6M' | '1Y' | 'ALL' = '1Y',
  /** false : cours bruts tels que cotés, sans ajustement aux fractionnements */
  adjusted = true
) {
  try {
    // Calculer la date de début selon la période
    const now = new Date();
    let startDate: Date;

    switch (period) {
      case '1D':
        // J-7 calendaires pour garantir au moins 2 séances (weekends/fériés)
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 7));
        break;
      case '5D':
        // J-14 calendaires ≈ 5-10 séances de cotation
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 14));
        break;
      case '1M':
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, now.getUTCDate()));
        break;
      case '3M':
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, now.getUTCDate()));
        break;
      case '6M':
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, now.getUTCDate()));
        break;
      case '1Y':
        startDate = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()));
        break;
      case 'ALL':
        startDate = new Date(0);
        break;
      default:
        startDate = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()));
    }

    const rawHistory = await prisma.stockHistory.findMany({
      where: {
        stock_ticker: symbol,
        date: {
          gte: startDate,
          lte: now // Ne jamais retourner de dates futures
        }
      },
      orderBy: {
        date: 'asc'
      }
    });
    // Ajusté : base actuelle de titres. Brut : cours tels que cotés à l'époque (les opérations
    // dont l'historique est déjà ajusté en base sont défaites).
    const history = adjusted ? await adjustHistoryRows(rawHistory) : await unadjustHistoryRows(rawHistory);

    // Normaliser les dates et dédupliquer
    // Les imports Excel ont créé des dates à 22:00/23:00 UTC (timezone locale)
    // On normalise en prenant la date calendaire locale (jour suivant pour 22:00/23:00 UTC)
    const dateMap = new Map<string, typeof history[0]>();

    for (const record of history) {
      const utcHours = record.date.getUTCHours();
      let dateKey: string;

      if (utcHours >= 22) {
        // 22:00 ou 23:00 UTC = lendemain en timezone locale (UTC+1/+2)
        const nextDay = new Date(record.date);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        dateKey = `${nextDay.getUTCFullYear()}-${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDay.getUTCDate()).padStart(2, '0')}`;
      } else {
        dateKey = `${record.date.getUTCFullYear()}-${String(record.date.getUTCMonth() + 1).padStart(2, '0')}-${String(record.date.getUTCDate()).padStart(2, '0')}`;
      }

      // Garder l'entree la plus recente (la plus precise, souvent du scraper)
      if (!dateMap.has(dateKey) || record.date > dateMap.get(dateKey)!.date) {
        dateMap.set(dateKey, record);
      }
    }

    // Séance en cours : bougie provisoire tirée de l'intraday tant que la
    // bougie officielle de 18h00 n'existe pas ; si elle existe déjà, on
    // s'assure seulement qu'elle couvre les extrêmes de séance.
    try {
      const live = await getLiveSessionBar(symbol, now);
      if (live) {
        const existing = dateMap.get(live.dateKey);
        if (existing) {
          dateMap.set(live.dateKey, {
            ...existing,
            high: Math.max(existing.high, live.high),
            low: Math.min(existing.low, live.low),
          });
        } else {
          dateMap.set(live.dateKey, {
            id: `live-${symbol}-${live.dateKey}`,
            stock_ticker: symbol,
            date: new Date(live.dateKey + 'T00:00:00.000Z'),
            open: live.open,
            high: live.high,
            low: live.low,
            close: live.close,
            volume: live.volume,
            created_at: now,
            stockId: history[history.length - 1]?.stockId ?? '',
          } as typeof history[0]);
        }
      }
    } catch (err) {
      // L'historique reste servi même si l'intraday est indisponible
      log.error(`⚠️ Bougie de séance indisponible pour ${symbol}:`, err);
    }

    // Retourner avec des dates normalisées (YYYY-MM-DD à minuit UTC)
    return Array.from(dateMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, record]) => ({
        ...record,
        date: new Date(dateKey + 'T00:00:00.000Z')
      }));
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération de l'historique de ${symbol}:`, error);
    throw error;
  }
}

export type IntradayInterval = '15m' | '1h';

/** Taille du bucket d'agrégation, en secondes. */
const INTRADAY_BUCKET_SECONDS: Record<IntradayInterval, number> = {
  '15m': 15 * 60,
  '1h': 60 * 60,
};

/**
 * Écarte les premiers relevés d'une séance qui recopient le dernier relevé de
 * la séance précédente (même prix ET même volume cumulé) : la page source n'est
 * pas encore rafraîchie à l'ouverture. Sans ce filtre, la première bougie part
 * de la clôture de la veille (mèche fantôme, géante le jour d'un fractionnement).
 * Comparaison sur les cours BRUTS, avant ajustement aux fractionnements.
 */
function dropStaleOpeningSnapshots<T extends { timestamp: Date; price: number; volume: number }>(snaps: T[]): T[] {
  const out: T[] = [];
  let dayKey = '';
  let prevDayLast: T | null = null;
  let lastOfDay: T | null = null;
  let stillOpening = false;
  for (const s of snaps) {
    const key = s.timestamp.toISOString().slice(0, 10);
    if (key !== dayKey) {
      prevDayLast = lastOfDay;
      dayKey = key;
      stillOpening = true;
    }
    lastOfDay = s;
    if (stillOpening && prevDayLast && prevDayLast.volume > 0 &&
        s.price === prevDayLast.price && s.volume === prevDayLast.volume) {
      continue;
    }
    stillOpening = false;
    out.push(s);
  }
  return out;
}

/**
 * Agrège les snapshots intraday en bougies de 15 min ou 1 h.
 * @param symbol - Symbole de l'action (ex: SLBC)
 * @param days - Nombre de jours calendaires à couvrir (défaut 30)
 * @param interval - Taille des bougies ('15m' ou '1h', défaut '1h')
 * @returns Bougies { time: Unix s (début du bucket UTC), open, high, low, close, volume }
 *
 * Deux calibrages importants :
 *
 * 1. Les snapshots hors séance sont écartés (week-end, férié, pré-ouverture,
 *    après-clôture). Cela nettoie aussi à la lecture les données déjà
 *    collectées avant le recalibrage de la fenêtre.
 *
 * 2. L'ouverture d'une bougie est chaînée sur la clôture de la bougie
 *    précédente de la MÊME séance. La source n'est rafraîchie que toutes les
 *    15 min : en bougies de 15 min chaque bucket ne contient qu'un seul
 *    snapshot, donc open = high = low = close et toutes les bougies seraient
 *    des doji plats. Le chaînage rend le corps des bougies visible et la série
 *    continue (pas de trou entre deux bougies consécutives). La première
 *    bougie de la séance garde son propre prix en ouverture : c'est le fixing
 *    d'ouverture de 09h45.
 *
 * Le volume des snapshots est le volume CUMULÉ du jour : le volume d'une bougie
 * est donc la différence entre le dernier cumul du bucket et celui du bucket
 * précédent du même jour (premier bucket du jour = cumul tel quel).
 */
/** Écarte les relevés intraday incohérents avec la séance (> ±50 % du prix médian du jour). */
function dropIntradayOutliers<T extends { timestamp: Date; price: number }>(snaps: T[]): T[] {
  const byDay = new Map<string, number[]>();
  for (const s of snaps) {
    const k = s.timestamp.toISOString().slice(0, 10);
    const list = byDay.get(k) ?? [];
    list.push(s.price);
    byDay.set(k, list);
  }
  const median = new Map<string, number>();
  for (const [k, prices] of byDay) {
    const sorted = [...prices].sort((a, b) => a - b);
    median.set(k, sorted[Math.floor(sorted.length / 2)]);
  }
  return snaps.filter(s => {
    const m = median.get(s.timestamp.toISOString().slice(0, 10));
    return !m || (s.price > 0 && s.price <= m * 1.5 && s.price >= m / 1.5);
  });
}

export async function getIntradayHourly(
  symbol: string,
  days: number = 30,
  interval: IntradayInterval = '1h',
  /** false : cours bruts tels que cotés, sans ajustement aux fractionnements */
  adjusted = true
) {
  try {
    const bucketSeconds = INTRADAY_BUCKET_SECONDS[interval] ?? INTRADAY_BUCKET_SECONDS['1h'];
    const startDate = new Date();
    startDate.setUTCDate(startDate.getUTCDate() - days);

    const rawSnapshots = await prisma.intradaySnapshot.findMany({
      where: {
        stock_ticker: symbol,
        timestamp: { gte: startDate },
      },
      orderBy: { timestamp: 'asc' },
    });

    // Ne garder que les snapshots pris pendant une séance de cotation réelle
    const inSession = dropStaleOpeningSnapshots(
      rawSnapshots.filter(s => isWithinBRVMCollectionWindow(s.timestamp))
    );
    const adjustedSnaps = adjusted ? await adjustForSplits(inSession, s => s.stock_ticker, s => s.timestamp) : inSession;
    // Relevés aberrants : le jour d'un fractionnement, la source publie parfois encore l'ancien
    // cours pendant les premiers relevés (SNTS le 26/10/2026 : 43 850 au lieu de 4 710).
    // La BRVM plafonne la variation journalière à ±7,5 % : un écart de plus de 50 % avec le
    // prix médian de la séance est forcément une erreur → on l'écarte.
    const snapshots = dropIntradayOutliers(adjustedSnaps);

    if (snapshots.length === 0) return [];

    // Grouper par bucket (clé = timestamp Unix du début de bucket UTC).
    // Le snapshot de clôture, pris dans la marge d'après-fermeture, est replié
    // dans la dernière tranche cotée au lieu d'ouvrir une bougie après 15h00.
    const buckets = new Map<number, typeof snapshots>();
    for (const snap of snapshots) {
      const effective = clampToSessionEnd(snap.timestamp);
      const bucketStart = Math.floor(effective.getTime() / 1000 / bucketSeconds) * bucketSeconds;
      if (!buckets.has(bucketStart)) buckets.set(bucketStart, []);
      buckets.get(bucketStart)!.push(snap);
    }

    const candles: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];
    // Dernier volume cumulé vu, par jour (clé YYYY-MM-DD)
    let prevDayKey = '';
    let prevCumulVolume = 0;
    // Clôture de la bougie précédente, pour chaîner l'ouverture
    let prevClose: number | null = null;

    for (const [time, snaps] of Array.from(buckets.entries()).sort(([a], [b]) => a - b)) {
      const prices = snaps.map(s => s.price);
      const lastCumul = snaps[snaps.length - 1].volume;
      const dayKey = new Date(time * 1000).toISOString().slice(0, 10);
      const sameSession = dayKey === prevDayKey;

      const volume = sameSession
        ? Math.max(0, lastCumul - prevCumulVolume)
        : lastCumul;

      // Chaînage intra-séance : l'ouverture reprend la clôture précédente.
      // Nouvelle séance → le premier prix observé EST l'ouverture (fixing 09h45).
      const open = sameSession && prevClose !== null ? prevClose : prices[0];
      const close = prices[prices.length - 1];

      candles.push({
        time,
        open,
        // L'ouverture chaînée fait partie de l'amplitude de la bougie
        high: Math.max(open, ...prices),
        low: Math.min(open, ...prices),
        close,
        volume,
      });

      prevDayKey = dayKey;
      prevCumulVolume = lastCumul;
      prevClose = close;
    }

    return candles;
  } catch (error) {
    log.error(`❌ Erreur lors de l'agrégation intraday de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Calcule le plus haut et le plus bas sur 52 semaines (365 jours calendaires)
 * à partir de l'historique des prix
 */
export async function get52WeekHighLow(symbol: string): Promise<{ high52w: number | null; low52w: number | null }> {
  try {
    // Même règle que le screener et les cartes de /markets (getScreenerSeries) :
    // clôtures des séances des 12 derniers mois, ajustées aux fractionnements, plus le
    // cours du jour. Les hauts/bas des bougies ne sont pas utilisés : une partie de
    // l'historique n'en a pas de fiables.
    const now = new Date();
    const yearStart = spanStart('1Y', now);

    const [stock, rawRows] = await Promise.all([
      prisma.stock.findUnique({ where: { symbol }, select: { current_price: true } }),
      prisma.stockHistory.findMany({
        where: { stock_ticker: symbol, date: { gte: yearStart, lte: now }, close: { gt: 0 } },
        select: { stock_ticker: true, date: true, close: true },
      }),
    ]);
    const closes = sessionsOnly(await adjustHistoryRows(rawRows)).map(r => r.close);
    if (stock && stock.current_price > 0) closes.push(stock.current_price);

    return {
      high52w: closes.length ? Math.max(...closes) : null,
      low52w: closes.length ? Math.min(...closes) : null
    };
  } catch (error) {
    log.error(`❌ Erreur lors du calcul 52 semaines de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère les données fondamentales d'une action
 * @param symbol - Le symbole de l'action
 */
export async function getStockFundamentals(symbol: string) {
  try {
    const fundamentals = await prisma.stockFundamental.findUnique({
      where: { stock_ticker: symbol }
    });
    return fundamentals;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des fondamentaux de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère les informations sur la compagnie
 * @param symbol - Le symbole de l'action
 */
export async function getCompanyInfo(symbol: string) {
  try {
    const [companyInfo, memberships] = await Promise.all([
      prisma.companyInfo.findUnique({ where: { stock_ticker: symbol } }),
      prisma.stockIndexMembership.findMany({
        where: { stock_ticker: symbol },
        select: { index_name: true },
        orderBy: { index_name: 'asc' }
      })
    ]);
    if (!companyInfo && memberships.length === 0) return null;
    return {
      ...(companyInfo ?? { stock_ticker: symbol }),
      indices: memberships.map((m: { index_name: string }) => m.index_name)
    };
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des infos de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère les actualités liées à une action
 * @param symbol - Le symbole de l'action
 * @param limit - Nombre d'actualités à retourner
 */
export async function getStockNews(symbol: string, limit: number = 10) {
  try {
    const news = await prisma.stockNews.findMany({
      where: { stock_ticker: symbol },
      orderBy: { published_at: 'desc' },
      take: limit
    });
    return news;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des news de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère les actionnaires d'une action
 * @param symbol - Le symbole de l'action
 */
export async function getShareholders(symbol: string) {
  try {
    const shareholders = await prisma.shareholder.findMany({
      where: { stock_ticker: symbol },
      orderBy: { percentage: 'desc' }
    });
    return shareholders;
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des actionnaires de ${symbol}:`, error);
    throw error;
  }
}

/**
 * Récupère les données financières annuelles d'une action
 * @param symbol - Le symbole de l'action
 * @param yearsBack - Nombre d'années à retourner (par défaut 5)
 */
export async function getAnnualFinancials(symbol: string, yearsBack: number = 5) {
  try {
    // On prend les N derniers exercices REELLEMENT disponibles plutot qu'une fenetre
    // calculee sur l'annee civile : les comptes de l'exercice en cours ne sont pas
    // encore publies, et l'ancienne borne (currentYear - yearsBack + 1) faisait
    // perdre une annee d'historique.
    const financials = await prisma.annualFinancials.findMany({
      where: { stock_ticker: symbol },
      orderBy: { year: 'desc' },
      take: yearsBack
    });
    return financials.reverse();
  } catch (error) {
    log.error(`❌ Erreur lors de la récupération des données financières de ${symbol}:`, error);
    throw error;
  }
}
/**
 * États financiers détaillés (FinancialStatement) d'un titre : exercices et arrêtés
 * intra-annuels (T1, S1, 9 mois), comptes publiés. Les notes de traçabilité internes
 * ne sont pas servies.
 */
export async function getDetailedStatements(symbol: string) {
  const [stock, rows] = await Promise.all([
    prisma.stock.findUnique({ where: { symbol }, select: { sector: true } }),
    prisma.financialStatement.findMany({
      where: { stock_ticker: symbol },
      orderBy: [{ year: 'asc' }, { period: 'asc' }],
      omit: { note: true, created_at: true, id: true }
    })
  ]);
  return {
    isBank: (stock?.sector ?? '').includes('Financ'),
    statements: rows
  };
}

/** Garde les N derniers exercices annuels et les arrêtés de la même période ; dit combien sont masqués. */
export function limitStatementYears<T extends { year: number; period: string }>(rows: T[], years: number | null) {
  if (years === null) return { statements: rows, hiddenYears: 0 };
  const fy = [...new Set(rows.filter((r) => r.period === 'FY').map((r) => r.year))].sort((a, b) => b - a);
  if (fy.length <= years) return { statements: rows, hiddenYears: 0 };
  const from = fy[years - 1];
  return { statements: rows.filter((r) => r.year >= from), hiddenYears: fy.length - years };
}

// ─── Carte de marché : variations par période ────────────────────────────────

export const MARKET_MAP_PERIODS = ['1D', '1W', '1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'] as const;
export type MarketMapPeriod = typeof MARKET_MAP_PERIODS[number];

export function isMarketMapPeriod(v: unknown): v is MarketMapPeriod {
  return typeof v === 'string' && (MARKET_MAP_PERIODS as readonly string[]).includes(v);
}

export interface MarketMapItem {
  symbol: string;
  change_percent: number | null; // null = historique insuffisant (pas 0 : un titre inchangé n'est pas un titre inconnu)
  base_price: number | null;     // cours de référence, ajusté des splits vérifiés
  base_date: string | null;      // YYYY-MM-DD de la clôture de référence
  current_price: number;
  market_cap: number | null;     // FCFA, cours × nombre de titres
  adjusted: boolean;             // un split / une attribution vérifié(e) a été appliqué(e)
  suspect: boolean;              // écart de cours anormal sans opération référencée
}

export interface MarketMapData {
  period: MarketMapPeriod;
  reference_date: string | null;
  as_of: string | null;
  items: MarketMapItem[];
}

const DAY_MS = 86_400_000;
const SPLIT_TYPES = ['SPLIT', 'REVERSE_SPLIT', 'BONUS'];

function utcMidnight(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Recule de n mois civils ; le jour est borné au dernier jour du mois cible (31 mars − 1 M → 28/29 févr.). */
function subMonthsUTC(d: Date, n: number): Date {
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), lastDay)));
}

/**
 * Date de référence d'une période. La variation se mesure contre la dernière
 * clôture connue À cette date (incluse) : prendre la première séance qui suit
 * ferait perdre le mouvement de cette séance.
 */
export function periodReferenceDate(period: Exclude<MarketMapPeriod, '1D'>, now = new Date()): Date {
  const today = utcMidnight(now);
  switch (period) {
    case '1W':  return new Date(today.getTime() - 7 * DAY_MS);
    case '1M':  return subMonthsUTC(today, 1);
    case '3M':  return subMonthsUTC(today, 3);
    case '6M':  return subMonthsUTC(today, 6);
    case 'YTD': return new Date(Date.UTC(today.getUTCFullYear() - 1, 11, 31));
    case '1Y':  return subMonthsUTC(today, 12);
    case '3Y':  return subMonthsUTC(today, 36);
    case '5Y':  return subMonthsUTC(today, 60);
  }
}

/**
 * Variation de chaque action sur la période + capitalisation fiable.
 *
 * - 1D : variation officielle du jour (daily_change_percent), comme le reste du site.
 * - Autres : cours actuel vs dernière clôture ≤ date de référence, cherchée dans une
 *   fenêtre bornée (jours fériés, séances manquantes). Au-delà, ou si le titre n'était
 *   pas encore coté : change_percent = null.
 * - Les cours de référence antérieurs à un split / une attribution vérifié(e) sont
 *   divisés par le ratio (même règle que le moteur du portefeuille réel).
 */
export function getMarketMapData(period: MarketMapPeriod): Promise<MarketMapData> {
  return singleFlight(`stocks:market-map:${period}`, () => computeMarketMapData(period));
}

async function computeMarketMapData(period: MarketMapPeriod): Promise<MarketMapData> {
  const cacheKey = `stocks:market-map:${period}`;
  const cached = await cacheGet<MarketMapData>(cacheKey);
  if (cached) return cached;

  const stocks = await prisma.stock.findMany({
    where: { is_active: true },
    select: {
      symbol: true, current_price: true, previous_close: true, daily_change_percent: true,
      shares_outstanding: true, updated_at: true,
      fundamentals: { select: { shares_outstanding: true, market_cap: true }, take: 1 },
    },
  });
  const symbols = stocks.map(s => s.symbol);

  const asOf = stocks.reduce<Date | null>(
    (max, s) => (s.updated_at && (!max || s.updated_at > max) ? s.updated_at : max), null,
  );

  const capOf = (s: typeof stocks[number]) => {
    const fund = s.fundamentals[0];
    return marketCapFCFA(s.current_price, fund?.shares_outstanding ?? s.shares_outstanding, fund?.market_cap);
  };

  let data: MarketMapData;

  if (period === '1D') {
    data = {
      period,
      reference_date: null,
      as_of: asOf?.toISOString() ?? null,
      items: stocks.map(s => ({
        symbol: s.symbol,
        change_percent: s.current_price > 0 ? sessionChangePercent(s.daily_change_percent) : null,
        base_price: s.previous_close > 0 ? s.previous_close : null,
        base_date: null,
        current_price: s.current_price,
        market_cap: capOf(s),
        adjusted: false,
        suspect: false,
      })),
    };
  } else {
    const now = new Date();
    const ref = periodReferenceDate(period, now);
    const spanDays = (utcMidnight(now).getTime() - ref.getTime()) / DAY_MS;
    const toleranceDays = Math.max(10, Math.min(31, Math.round(spanDays * 0.1)));

    const [rows, actions] = await Promise.all([
      prisma.stockHistory.findMany({
        where: {
          stock_ticker: { in: symbols },
          date: { gte: new Date(ref.getTime() - toleranceDays * DAY_MS), lt: new Date(ref.getTime() + DAY_MS) },
          close: { gt: 0 },
        },
        orderBy: { date: 'desc' },
        select: { stock_ticker: true, date: true, close: true },
      }),
      prisma.corporateAction.findMany({
        // history_adjusted : l'historique est déjà dans la base post-split, ne pas rediviser
        where: { stock_ticker: { in: symbols }, verified: true, type: { in: SPLIT_TYPES }, ex_date: { lte: now }, history_adjusted: { not: true } },
        select: { stock_ticker: true, ex_date: true, ratio: true },
      }),
    ]);

    // Tri décroissant → la première ligne rencontrée est la dernière clôture ≤ référence
    const base = new Map<string, { date: Date; close: number }>();
    for (const r of rows) if (!base.has(r.stock_ticker)) base.set(r.stock_ticker, { date: r.date, close: r.close });

    data = {
      period,
      reference_date: ref.toISOString().slice(0, 10),
      as_of: asOf?.toISOString() ?? null,
      items: stocks.map(s => {
        const b = base.get(s.symbol);
        const cap = capOf(s);
        if (!b || !(s.current_price > 0)) {
          return {
            symbol: s.symbol, change_percent: null, base_price: null, base_date: null,
            current_price: s.current_price, market_cap: cap, adjusted: false, suspect: false,
          };
        }
        const factor = actions
          .filter(a => a.stock_ticker === s.symbol && a.ratio && a.ratio > 0 && a.ex_date > b.date)
          .reduce((f, a) => f * (a.ratio as number), 1);
        const basePrice = b.close / factor;
        const growth = s.current_price / basePrice;
        return {
          symbol: s.symbol,
          change_percent: Math.round((growth - 1) * 10_000) / 100,
          base_price: Math.round(basePrice * 100) / 100,
          base_date: b.date.toISOString().slice(0, 10),
          current_price: s.current_price,
          market_cap: cap,
          adjusted: factor !== 1,
          // Division / multiplication du cours par ~3+ sans opération vérifiée : split probable non référencé
          suspect: factor === 1 && (growth < 0.35 || growth > 4),
        };
      }),
    };
  }

  await cacheSet(cacheKey, data, CACHE_TTL.STOCKS);
  return data;
}

/** Ancien format (tableau symbol / change_percent) conservé pour les clients déjà déployés. */
export async function getMarketPeriodChanges(period: Exclude<MarketMapPeriod, '1D'>) {
  const { items } = await getMarketMapData(period);
  return items.map(({ symbol, change_percent }) => ({ symbol, change_percent }));
}

export async function getHistoryForComparison(symbols: string[], period: number) {
  try {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - period);
    const history = await adjustHistoryRows(await prisma.stockHistory.findMany({
      where: { stock_ticker: { in: symbols }, date: { gte: startDate } },
      orderBy: { date: 'asc' },
      select: { stock_ticker: true, date: true, close: true }
    }));
    const groupedByDate: Record<string, any> = {};
    history.forEach(record => {
      const dateKey = record.date.toISOString().split('T')[0];
      if (!groupedByDate[dateKey]) groupedByDate[dateKey] = { date: dateKey };
      groupedByDate[dateKey][record.stock_ticker] = record.close;
    });
    const sorted = Object.values(groupedByDate).sort(
      (a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    // Thin data for large periods to cap at ~150 points
    const MAX_POINTS = 150;
    if (sorted.length > MAX_POINTS) {
      const step = Math.ceil(sorted.length / MAX_POINTS);
      return sorted.filter((_: any, i: number) => i % step === 0 || i === sorted.length - 1);
    }
    return sorted;
  } catch (error) {
    log.error('Erreur historique:', error);
    throw error;
  }
}

// ========================================
// SCREENER — performances glissantes + mini-courbes pour toutes les actions
// (page Marchés : vues « Performance » et « Cartes »). Une seule requête, en cache.
// ========================================

export type ScreenerSpan = '1W' | '1M' | '3M' | '6M' | '1Y';
export interface ScreenerSeries {
  symbol: string;
  perf: Record<ScreenerSpan, number | null>;   // en %, glissant en séances
  low52: number | null;
  high52: number | null;
  avgVolume3M: number | null;                   // volume moyen des 63 dernières séances
  spark: Record<'1W' | '1M' | '3M' | '1Y', number[]>; // cours de clôture, ≤ 48 points
  perfYTD: number | null;                       // depuis la clôture de fin d'année précédente
  // Indicateurs techniques au cours du jour (watchlist, vue « Technique », alertes)
  rsi14: number | null;
  ma50: number | null;
  ma200: number | null;
  avgVolume20: number | null;                   // volume moyen des 20 séances précédentes
  prevHigh52: number | null;                    // plus haut / bas 52 sem. hors cours du jour
  prevLow52: number | null;
}

export function getScreenerSeries(): Promise<{ as_of: string; items: ScreenerSeries[] }> {
  return singleFlight('stocks:screener-series', computeScreenerSeries);
}

async function computeScreenerSeries(): Promise<{ as_of: string; items: ScreenerSeries[] }> {
  const cacheKey = 'stocks:screener-series:v4';
  const cached = await cacheGet<{ as_of: string; items: ScreenerSeries[] }>(cacheKey);
  if (cached) return cached;

  const stocks = await prisma.stock.findMany({
    where: { is_active: true },
    select: { symbol: true, current_price: true, volume: true, updated_at: true },
  });
  const symbols = stocks.map(s => s.symbol);
  // 420 jours calendaires ≈ 290 séances : assez pour la moyenne mobile 200 séances
  const since = new Date(Date.now() - 420 * DAY_MS);

  const rows = await adjustHistoryRows(await prisma.stockHistory.findMany({
    where: { stock_ticker: { in: symbols }, date: { gte: since }, close: { gt: 0 } },
    orderBy: { date: 'asc' },
    select: { stock_ticker: true, date: true, close: true, volume: true },
  }));

  const byTicker = new Map<string, { date: Date; close: number; volume: number }[]>();
  for (const r of sessionsOnly(rows)) {
    const list = byTicker.get(r.stock_ticker) ?? [];
    list.push({ date: r.date, close: r.close, volume: r.volume ?? 0 });
    byTicker.set(r.stock_ticker, list);
  }

  const now = new Date();
  const items: ScreenerSeries[] = stocks.map(s => {
    const hist = byTicker.get(s.symbol) ?? [];
    const current = s.current_price > 0 ? s.current_price : hist[hist.length - 1]?.close ?? null;
    const ref = now;
    const perf = {
      '1W': perfSince(hist, current, spanStart('1W', ref)),
      '1M': perfSince(hist, current, spanStart('1M', ref)),
      '3M': perfSince(hist, current, spanStart('3M', ref)),
      '6M': perfSince(hist, current, spanStart('6M', ref)),
      '1Y': perfSince(hist, current, spanStart('1Y', ref)),
    } as Record<ScreenerSpan, number | null>;
    const yearStart = spanStart('1Y', ref);
    const year = hist.filter(h => h.date >= yearStart).map(h => h.close).concat(current ? [current] : []);
    const vols = hist.filter(h => h.date >= spanStart('3M', ref)).map(h => h.volume).filter(v => v >= 0);
    // Clôtures + cours du jour (remplace la ligne du jour si elle existe déjà)
    const closes = hist.map(h => h.close);
    const volumes = hist.map(h => h.volume);
    const last = hist[hist.length - 1];
    const lastIsToday = !!last && last.date.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
    if (current) {
      if (lastIsToday) { closes[closes.length - 1] = current; volumes[volumes.length - 1] = s.volume || last.volume; }
      else { closes.push(current); volumes.push(s.volume || 0); }
    }
    const yearCount = hist.filter(h => h.date >= yearStart).length + (current && !lastIsToday ? 1 : 0);
    const tech = computeTechnicals(closes, volumes, yearCount);
    return {
      symbol: s.symbol,
      perf,
      low52: year.length ? Math.min(...year) : null,
      high52: year.length ? Math.max(...year) : null,
      avgVolume3M: vols.length ? Math.round(vols.reduce((t, v) => t + v, 0) / vols.length) : null,
      spark: {
        '1W': sparkSince(hist, spanStart('1W', ref), current),
        '1M': sparkSince(hist, spanStart('1M', ref), current),
        '3M': sparkSince(hist, spanStart('3M', ref), current),
        '1Y': sparkSince(hist, yearStart, current),
      },
      perfYTD: perfSince(hist, current, spanStart('YTD', ref)),
      rsi14: tech.rsi14 != null ? Math.round(tech.rsi14 * 10) / 10 : null,
      ma50: tech.ma50,
      ma200: tech.ma200,
      avgVolume20: tech.avgVolume20 != null ? Math.round(tech.avgVolume20) : null,
      prevHigh52: tech.prevHigh52,
      prevLow52: tech.prevLow52,
    };
  });

  const data = { as_of: new Date().toISOString(), items };
  await cacheSet(cacheKey, data, 1800);
  return data;
}
