// Valorisation automatique « scénario de base » — côté serveur.
//
// Le calcul lui-même vit dans afribourse/src/lib/valuation/auto.ts et tourne dans
// le navigateur de l'administrateur (ou dans scripts/runAutoValuations.ts). Ici :
//   - on rassemble les données d'entrée d'un titre, déjà mises en forme pour le moteur ;
//   - on enregistre le résultat comme un ValuationRun publié ;
//   - on sert au public la seule NOTE sur 100 de chaque méthode, jamais la valeur ;
//   - on enregistre les publications intermédiaires (T1, S1, 9M) saisies par l'admin.

import { PLANS, plansEnforced } from '../config/plans';
import { getCurrentPlan, stableId } from './subscription.service';
import { countryKey, DEFAULT_COUNTRY_KEY, resolveCountryPremium, risklessRateFCFA, SOVEREIGN_FCFA_10Y } from '../config/countryRisk';
import prisma from '../config/prisma';
import { Prisma, StatementPeriod } from '@prisma/client';

/** Secteur de la base rangé parmi les établissements financiers (pas de DCF). */
export const FINANCIAL_SECTOR = 'Services Financiers';

/**
 * Fiche sectorielle Damodaran de chaque titre. Le grand secteur de la base est trop
 * large pour le bêta : un distributeur de carburant n'a pas le risque d'un pétrolier
 * intégré, ni un cigarettier celui de l'agroalimentaire. Surchargeable par titre via
 * ValuationAssumptions.damodaran_sector. Les libellés doivent exister dans SectorBeta.
 */
export const TICKER_DAMODARAN_SECTOR: Record<string, string> = {
  ABJC: 'Restaurant/Dining',
  BNBC: 'Retail (Building Supply)',
  CFAC: 'Retail (Automotive)',
  LNBB: 'Hotel/Gaming',
  NEIC: 'Publishing & Newspapers',
  PRSC: 'Retail (Automotive)',
  UNXC: 'Apparel',
  CABC: 'Electrical Equipment',
  FTSC: 'Packaging & Container',
  SDSC: 'Transportation',
  SEMC: 'Packaging & Container',
  SIVC: 'Chemical (Specialty)',
  STAC: 'Engineering/Construction',
  CIEC: 'Power',
  SDCC: 'Utility (Water)',
  NTLC: 'Food Processing',
  PALC: 'Farming/Agriculture',
  SPHC: 'Farming/Agriculture',
  SOGC: 'Farming/Agriculture',
  SCRC: 'Farming/Agriculture',
  SICC: 'Farming/Agriculture',
  SLBC: 'Beverage (Alcoholic)',
  STBC: 'Tobacco',
  UNLC: 'Household Products',
  ONTBF: 'Telecom (Wireless)',
  ORAC: 'Telecom (Wireless)',
  SNTS: 'Telecom (Wireless)',
  SHEC: 'Oil/Gas Distribution',
  TTLC: 'Oil/Gas Distribution',
  TTLS: 'Oil/Gas Distribution',
  SMBC: 'Building Materials',
  SAFC: 'Financial Svcs. (Non-bank & Insurance)'
};
const DEFAULT_FINANCIAL_SECTOR = 'Bank (Money Center)';
const DEFAULT_CORPORATE_SECTOR = 'Total Market (without financials)';

/** Taux d'impôt sur les sociétés par pays de l'UEMOA. */
const COUNTRY_TAX_RATE: Record<string, number> = {
  "cote d'ivoire": 0.25,
  senegal: 0.3,
  'burkina faso': 0.275,
  benin: 0.3,
  mali: 0.3,
  niger: 0.3,
  togo: 0.27
};

const BETA_DATASETS = ['global', 'emerging'];

/**
 * Holdings bancaires panafricaines : le marché les valorise avec une décote sur les
 * multiples des banques d'exploitation (structure de holding, minoritaires, devises).
 * Décote des classeurs de valorisation de référence.
 */
export const HOLDING_DISCOUNT: Record<string, number> = { ETIT: 0.33, ORGT: 0.33 };


const STATEMENT_FIELDS: Record<string, string> = {
  revenue: 'revenue',
  depreciation: 'depreciation',
  operating_income: 'operatingIncome',
  financial_income: 'financialIncome',
  interest_expense: 'interestExpense',
  ordinary_income: 'ordinaryIncome',
  hao_income: 'haoIncome',
  income_tax: 'incomeTax',
  net_income: 'netIncome',
  fixed_assets: 'fixedAssets',
  intangible_assets: 'intangibleAssets',
  tangible_assets: 'tangibleAssets',
  inventory: 'inventory',
  receivables: 'receivables',
  other_receivables: 'otherReceivables',
  cash_assets: 'cashAssets',
  equity: 'equity',
  equity_group_share: 'equityGroupShare',
  minority_interests: 'minorityInterests',
  financial_debt_total: 'financialDebtTotal',
  borrowings: 'borrowings',
  trade_payables: 'tradePayables',
  tax_social_payables: 'taxSocialPayables',
  customer_advances: 'customerAdvances',
  cash_liabilities: 'cashLiabilities',
  dividend_per_share: 'dividendPerShare',
  payout_ratio: 'payoutRatio',
  fictitious_assets: 'fictitiousAssets'
};

function toEngineStatement(row: Record<string, unknown>) {
  const out: Record<string, unknown> = { year: row.year, period: row.period };
  for (const [snake, camel] of Object.entries(STATEMENT_FIELDS)) {
    const v = row[snake];
    if (typeof v === 'number' && Number.isFinite(v)) out[camel] = v;
  }
  return out;
}

/**
 * Données d'entrée du moteur pour un titre : `input` est passé tel quel à
 * buildAutoValuation, `context` documente les choix faits ici (fiche sectorielle,
 * pays, replis) pour la feuille de calcul.
 */
export async function getAutoValuationInputs(symbol: string, now: Date = new Date()) {
  const ticker = symbol.toUpperCase();
  const stock = await prisma.stock.findUnique({ where: { symbol: ticker } });
  if (!stock) return null;

  const isFinancial = stock.sector === FINANCIAL_SECTOR;

  const [statements, annual, assumptions, premiums, financialStocks] = await Promise.all([
    prisma.financialStatement.findMany({ where: { stock_ticker: ticker }, orderBy: [{ year: 'asc' }, { period: 'asc' }] }),
    prisma.annualFinancials.findMany({ where: { stock_ticker: ticker }, orderBy: { year: 'asc' } }),
    prisma.valuationAssumptions.findUnique({ where: { stock_ticker: ticker } }),
    prisma.countryRiskPremium.findMany({ orderBy: { as_of: 'desc' } }),
    isFinancial
      ? prisma.stock.findMany({
          where: { sector: FINANCIAL_SECTOR, is_active: true },
          select: { symbol: true, current_price: true, shares_outstanding: true }
        })
      : Promise.resolve([])
  ]);

  const notes: string[] = [];

  // --- Fiche sectorielle
  const damodaranSector =
    assumptions?.damodaran_sector ??
    TICKER_DAMODARAN_SECTOR[ticker] ??
    (isFinancial ? DEFAULT_FINANCIAL_SECTOR : DEFAULT_CORPORATE_SECTOR);
  if (!assumptions?.damodaran_sector && !TICKER_DAMODARAN_SECTOR[ticker] && !isFinancial) {
    notes.push(`Aucune fiche sectorielle attribuée à ${ticker} : moyenne du marché retenue.`);
  }
  const betaRows = await prisma.sectorBeta.findMany({
    where: { sector: damodaranSector, dataset: { in: BETA_DATASETS } },
    orderBy: { as_of: 'desc' }
  });
  const latestBySet = new Map<string, (typeof betaRows)[number]>();
  for (const b of betaRows) if (!latestBySet.has(b.dataset)) latestBySet.set(b.dataset, b);
  const sheets = [...latestBySet.values()];
  if (sheets.length === 0) notes.push(`Fiche Damodaran « ${damodaranSector} » introuvable en base.`);
  const levered = sheets.map((s) => s.beta).filter((b): b is number => typeof b === 'number');

  // --- Pays : prime de risque (marché mature + pays du titre), taux sans risque FCFA et impôt
  const key = countryKey(stock.country) || DEFAULT_COUNTRY_KEY;
  const premium = resolveCountryPremium(stock.country, premiums);
  if (premium.fallbackToDefault) notes.push(`Pas de prime de risque pour ${stock.country ?? 'ce pays'} : celle de la Côte d'Ivoire est appliquée.`);
  const riskless = risklessRateFCFA(premiums);
  notes.push(`Coût des fonds propres : taux sans risque FCFA ${(riskless * 100).toFixed(2)} % (TPCI 10 ans ${(SOVEREIGN_FCFA_10Y * 100).toFixed(1)} % − écart de défaut ivoirien) + β × (prime mature ${(premium.erp * 100).toFixed(2)} % + prime ${premium.country} ${(premium.crp * 100).toFixed(2)} %, note ${premium.rating}) — Damodaran ${premium.asOf}.`);
  const taxRate = COUNTRY_TAX_RATE[key] ?? COUNTRY_TAX_RATE[DEFAULT_COUNTRY_KEY];

  // --- Pairs financiers : multiples recalculés sur le cours du jour
  let peers: { symbol: string; pe: number | null; pb: number | null; roe: number | null }[] = [];
  if (isFinancial) {
    const peerAnnual = await prisma.annualFinancials.findMany({
      where: { stock_ticker: { in: financialStocks.map((s) => s.symbol) } },
      orderBy: { year: 'desc' }
    });
    const latest = new Map<string, (typeof peerAnnual)[number]>();
    for (const a of peerAnnual) if (!latest.has(a.stock_ticker) && a.net_income != null) latest.set(a.stock_ticker, a);
    peers = financialStocks.map((s) => {
      const a = latest.get(s.symbol);
      const sharesM = s.shares_outstanding ? s.shares_outstanding / 1_000_000 : null;
      const eps = a?.net_income != null && sharesM ? a.net_income / sharesM : null;
      const bvps = a?.total_capitaux_propres != null && sharesM ? a.total_capitaux_propres / sharesM : null;
      return {
        symbol: s.symbol,
        pe: eps !== null && eps > 0 && s.current_price > 0 ? s.current_price / eps : null,
        pb: bvps !== null && bvps > 0 && s.current_price > 0 ? s.current_price / bvps : null,
        roe:
          a?.net_income != null && a.total_capitaux_propres != null && a.total_capitaux_propres > 0
            ? (a.net_income / a.total_capitaux_propres) * 100
            : null
      };
    });
  }

  const params: Record<string, number> = { taxRate };
  if (HOLDING_DISCOUNT[ticker]) {
    params.holdingDiscount = HOLDING_DISCOUNT[ticker];
    notes.push(`Holding : décote de ${Math.round(HOLDING_DISCOUNT[ticker] * 100)} % appliquée aux multiples des pairs.`);
  }
  params.riskFreeRate = riskless;
  params.erp = premium.erp;
  params.crp = premium.crp;
  // Hypothèses enregistrées pour le titre : elles priment sur les valeurs générales.
  if (assumptions) {
    params.riskFreeRate = assumptions.risk_free_rate;
    params.erp = assumptions.erp;
    params.crp = assumptions.crp;
    params.costOfDebt = assumptions.cost_of_debt;
    params.taxRate = assumptions.tax_rate;
    params.gTerminal = assumptions.g_terminal;
    params.gearingTarget = assumptions.gearing_target;
    params.gearingMaxPlausible = assumptions.gearing_max_plausible;
    notes.push('Hypothèses propres au titre enregistrées : elles remplacent les valeurs générales.');
  }

  return {
    stock: {
      symbol: stock.symbol,
      companyName: stock.company_name,
      sector: stock.sector,
      country: stock.country,
      currentPrice: stock.current_price,
      sharesOutstanding: stock.shares_outstanding
    },
    context: {
      damodaranSector,
      premiumCountry: premium.country,
      premiumAsOf: premium.asOf,
      betaAsOf: sheets[0]?.as_of ?? null,
      notes
    },
    /** Lignes brutes des publications intermédiaires, pour la grille de saisie. */
    interimRows: statements
      .filter((s) => s.period !== 'FY')
      .map((s) => ({
        year: s.year,
        period: s.period,
        revenue: s.revenue,
        operating_income: s.operating_income,
        net_income: s.net_income,
        source: s.source,
        updated_at: s.updated_at
      })),
    input: {
      symbol: stock.symbol,
      isFinancial,
      statements: statements.map((s) => toEngineStatement(s as unknown as Record<string, unknown>)),
      annual: annual.map((a) => ({
        year: a.year,
        revenue: a.revenue,
        netIncome: a.net_income,
        equity: a.total_capitaux_propres,
        eps: a.eps,
        dividendPerShare: a.dividend
      })),
      sharesOutstanding: stock.shares_outstanding ?? 0,
      price: stock.current_price > 0 ? stock.current_price : null,
      sectorSheets: sheets.map((s) => ({
        dataset: s.dataset,
        sector: s.sector,
        betaUnlevered: s.beta_unlevered,
        asOf: s.as_of.toISOString()
      })),
      sectorLeveredBeta: levered.length ? levered.reduce((a, b) => a + b, 0) / levered.length : null,
      peers,
      params,
      asOfYear: now.getUTCFullYear()
    }
  };
}

// --- Enregistrement ------------------------------------------------------------

export type AutoRunPayload = {
  /** Résultat complet de buildAutoValuation : c'est la feuille de calcul archivée. */
  valuation: Record<string, unknown>;
  /** Fiche sectorielle, pays de la prime et replis appliqués au moment du calcul. */
  context?: { damodaranSector?: string; premiumCountry?: string | null; notes?: string[] };
};

type AutoResults = {
  auto: true;
  profile: string;
  basis: string;
  reliability: { level: string; reasons: string[] };
  sharesOutstanding: number;
  lastFiscalYear: number;
  values: Record<string, number | null>;
};

const VALUE_KEYS = ['dcf', 'ddmGordon', 'ddmTwoStage', 'ddm', 'per', 'pbr', 'multiples', 'anc', 'weighted'];

/** Enregistre une valorisation automatique comme run publié (version suivante du titre). */
export async function saveAutoRun(symbol: string, payload: AutoRunPayload, createdBy?: string) {
  const ticker = symbol.toUpperCase();
  const v = payload?.valuation as Record<string, any> | undefined;
  if (!v || typeof v !== 'object' || v.symbol !== ticker) throw new Error('Valorisation absente ou attachée à un autre titre');
  if (!v.values || typeof v.values !== 'object') throw new Error('Valeurs par méthode absentes');
  if (!(typeof v.sharesOutstanding === 'number' && v.sharesOutstanding > 0)) throw new Error('Nombre de titres absent');

  const stock = await prisma.stock.findUnique({ where: { symbol: ticker } });
  if (!stock) throw new Error(`Action ${ticker} inconnue`);

  const values: Record<string, number | null> = {};
  for (const k of VALUE_KEYS) {
    const x = v.values[k];
    values[k] = typeof x === 'number' && Number.isFinite(x) ? x : null;
  }
  const results: AutoResults = {
    auto: true,
    profile: String(v.profile),
    basis: String(v.basisLabel ?? ''),
    reliability: {
      level: String(v.reliability?.level ?? 'FAIBLE'),
      reasons: Array.isArray(v.reliability?.reasons) ? v.reliability.reasons.map(String) : []
    },
    sharesOutstanding: v.sharesOutstanding,
    lastFiscalYear: Number(v.lastFiscalYear),
    values
  };

  const last = await prisma.valuationRun.findFirst({
    where: { stock_ticker: ticker },
    orderBy: { version: 'desc' },
    select: { version: true }
  });

  return prisma.valuationRun.create({
    data: {
      stock_ticker: ticker,
      version: (last?.version ?? 0) + 1,
      assumptions_snapshot: {
        params: v.params ?? {},
        capital: v.capital ?? {},
        context: {
          damodaranSector: String(payload.context?.damodaranSector ?? ''),
          premiumCountry: payload.context?.premiumCountry ?? null,
          notes: Array.isArray(payload.context?.notes) ? payload.context!.notes!.map(String) : []
        }
      } as Prisma.InputJsonValue,
      projection_snapshot: v as Prisma.InputJsonValue,
      results: results as unknown as Prisma.InputJsonValue,
      diagnostics: { warnings: v.warnings ?? [], trace: v.trace ?? [] } as Prisma.InputJsonValue,
      price_at_run: stock.current_price,
      sector: stock.sector,
      is_published: true,
      created_by: createdBy
    }
  }).finally(() => {
    // Un nouveau calcul déplace la médiane du marché : les notes de tous les titres changent.
    marketCache = null;
    boardCache = null;
  });
}

function asAutoResults(results: unknown): AutoResults | null {
  const r = results as AutoResults | null;
  return r && r.auto === true && r.values && typeof r.values === 'object' ? r : null;
}

/** Dernière valorisation automatique publiée d'un titre. */
export async function getLatestAutoRun(symbol: string) {
  const runs = await prisma.valuationRun.findMany({
    where: { stock_ticker: symbol.toUpperCase(), is_published: true },
    orderBy: { version: 'desc' },
    take: 5
  });
  return runs.find((r) => asAutoResults(r.results)) ?? null;
}

/** Paliers d'abonnement qui ouvrent les feuilles de valorisation. */
const PREMIUM_TIERS = ['investisseur-plus', 'premium', 'pro', 'max'];

/**
 * L'utilisateur peut-il consulter les feuilles de valorisation ? Administrateur,
 * abonné, ou essai gratuit en cours. Le palier est relu en base : le middleware
 * d'authentification ne le transmet pas tel quel.
 */
export async function hasValuationAccess(userId: string | undefined | null): Promise<boolean> {
  if (!userId) return false;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, subscriptionTier: true } });
  if (!user) return false;
  if (user.role === 'admin') return true;
  const { plan } = await getCurrentPlan({ id: userId, role: user.role });
  if (PLANS[plan].limits.valuation !== 'verdict') return true;
  // Offres appliquées : seul l'abonnement compte, les anciens paliers et essais ne donnent plus rien
  if (plansEnforced()) return false;
  if (PREMIUM_TIERS.includes(user.subscriptionTier)) return true;
  const trial = await prisma.freeTrial.findFirst({
    where: { userId, claimed: true },
    orderBy: { expiresAt: 'desc' },
    select: { expiresAt: true }
  });
  return Boolean(trial?.expiresAt && new Date() < trial.expiresAt);
}

/** Feuille de calcul publiée d'un titre : le dernier calcul archivé, tel quel. */
export async function getPublishedSheet(symbol: string) {
  const ticker = symbol.toUpperCase();
  const [stock, run] = await Promise.all([
    prisma.stock.findUnique({ where: { symbol: ticker } }),
    getLatestAutoRun(ticker)
  ]);
  if (!stock) return null;
  const snapshot = (run?.assumptions_snapshot ?? null) as { context?: { damodaranSector?: string; premiumCountry?: string | null; notes?: string[] } } | null;
  return {
    stock: {
      symbol: stock.symbol,
      companyName: stock.company_name,
      sector: stock.sector,
      country: stock.country,
      currentPrice: stock.current_price,
      sharesOutstanding: stock.shares_outstanding
    },
    context: {
      damodaranSector: snapshot?.context?.damodaranSector ?? '',
      premiumCountry: snapshot?.context?.premiumCountry ?? null,
      notes: snapshot?.context?.notes ?? []
    },
    run: run
      ? { version: run.version, computedAt: run.created_at, priceAtRun: run.price_at_run, valuation: run.projection_snapshot }
      : null,
    marketMedians: await getMarketMedians()
  };
}

/**
 * Note sur 100 d'une valeur face au cours. Même barème que `valuationScore` dans
 * afribourse/src/lib/valuation/auto.ts — les deux doivent rester identiques.
 */
export function valuationScore(valuePerShare: number | null | undefined, price: number | null | undefined): number | null {
  if (typeof valuePerShare !== 'number' || !Number.isFinite(valuePerShare) || valuePerShare <= 0) return null;
  if (typeof price !== 'number' || !(price > 0)) return null;
  const upside = (valuePerShare / price - 1) * 100;
  if (upside >= 60) return 92;
  if (upside >= 40) return 85;
  if (upside >= 25) return 76;
  if (upside >= 15) return 68;
  if (upside >= 5) return 58;
  if (upside >= -5) return 50;
  if (upside >= -15) return 42;
  if (upside >= -25) return 33;
  if (upside >= -40) return 22;
  if (upside >= -55) return 14;
  return 8;
}

/**
 * Un fractionnement survenu après le calcul change le nombre de titres : la valeur
 * par action enregistrée est ramenée au nombre de titres actuel.
 */
function shareAdjust(results: AutoResults, currentShares: number | null): number {
  return currentShares && currentShares > 0 && results.sharesOutstanding > 0
    ? results.sharesOutstanding / currentShares
    : 1;
}

/** Potentiel médian du marché, par méthode, au cours du jour. */
export type MarketMedians = { dcf: number | null; ddm: number | null; multiples: number | null; titles: number };

/**
 * Note RELATIVE : le potentiel du titre rapporté au potentiel médian du marché pour la
 * même méthode. 50 = dans la médiane. Le niveau absolu d'un potentiel dépend surtout
 * du coût des fonds propres, commun à tous les titres (avec la prime pays, presque tous
 * les DDM ressortent sous le cours) ; le backtest 2020-2025 montre que c'est l'écart
 * entre titres qui annonce la performance suivante, pas le niveau. Même règle que
 * `relativeValuationScore` dans afribourse/src/lib/valuation/auto.ts.
 */
export function relativeValuationScore(upside: number | null | undefined, marketMedianUpside: number | null | undefined): number | null {
  if (typeof upside !== 'number' || !Number.isFinite(upside) || upside <= -1) return null;
  if (typeof marketMedianUpside !== 'number' || !Number.isFinite(marketMedianUpside) || marketMedianUpside <= -1) return null;
  return valuationScore((1 + upside) / (1 + marketMedianUpside), 1);
}

const METHOD_KEYS = ['dcf', 'ddm', 'multiples'] as const;

function upsidesOf(results: AutoResults, price: number, currentShares: number | null) {
  const k = shareAdjust(results, currentShares);
  const up = (key: string) => {
    const v = results.values[key];
    return v != null && v > 0 && price > 0 ? (v * k) / price - 1 : null;
  };
  return { dcf: up('dcf'), ddm: up('ddm'), multiples: up('multiples') };
}

function scoresOf(results: AutoResults, price: number, currentShares: number | null, medians: MarketMedians) {
  const u = upsidesOf(results, price, currentShares);
  return {
    dcf: relativeValuationScore(u.dcf, medians.dcf),
    ddm: relativeValuationScore(u.ddm, medians.ddm),
    multiples: relativeValuationScore(u.multiples, medians.multiples)
  };
}

function medianOf(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Une méthode n'a de médiane qu'à partir de trois titres : en dessous, pas de note. */
const MIN_TITLES_FOR_MEDIAN = 3;
const MARKET_TTL_MS = 10 * 60 * 1000;
let marketCache: { at: number; medians: MarketMedians } | null = null;

/** Potentiels médians du marché, recalculés au cours du jour (mis en cache 10 minutes). */
export async function getMarketMedians(): Promise<MarketMedians> {
  if (marketCache && Date.now() - marketCache.at < MARKET_TTL_MS) return marketCache.medians;
  const [stocks, runs] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, current_price: true, shares_outstanding: true } }),
    prisma.valuationRun.findMany({
      where: { is_published: true },
      orderBy: { version: 'desc' },
      select: { stock_ticker: true, results: true }
    })
  ]);
  const latest = new Map<string, AutoResults>();
  for (const r of runs) {
    const res = asAutoResults(r.results);
    if (res && !latest.has(r.stock_ticker)) latest.set(r.stock_ticker, res);
  }
  const lists: Record<(typeof METHOD_KEYS)[number], number[]> = { dcf: [], ddm: [], multiples: [] };
  for (const s of stocks) {
    const res = latest.get(s.symbol);
    if (!res) continue;
    const u = upsidesOf(res, s.current_price, s.shares_outstanding);
    for (const k of METHOD_KEYS) if (u[k] !== null) lists[k].push(u[k]!);
  }
  const med = (xs: number[]) => (xs.length >= MIN_TITLES_FOR_MEDIAN ? medianOf(xs) : null);
  const medians: MarketMedians = { dcf: med(lists.dcf), ddm: med(lists.ddm), multiples: med(lists.multiples), titles: latest.size };
  marketCache = { at: Date.now(), medians };
  return medians;
}

/**
 * Notes relatives DCF / DDM / multiples de tous les titres actifs, en deux requêtes
 * (classement G : il faut la note de chaque titre au même instant).
 */
export async function getAllValuationScores(): Promise<Map<string, { dcf: number | null; ddm: number | null; multiples: number | null; dcfNegative: boolean }>> {
  const [stocks, runs, medians] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, current_price: true, shares_outstanding: true } }),
    prisma.valuationRun.findMany({ where: { is_published: true }, orderBy: { version: 'desc' }, select: { stock_ticker: true, results: true } }),
    getMarketMedians()
  ]);
  const latest = new Map<string, AutoResults>();
  for (const r of runs) {
    const res = asAutoResults(r.results);
    if (res && !latest.has(r.stock_ticker)) latest.set(r.stock_ticker, res);
  }
  const out = new Map<string, { dcf: number | null; ddm: number | null; multiples: number | null; dcfNegative: boolean }>();
  for (const s of stocks) {
    const res = latest.get(s.symbol);
    // dcfNegative : DCF calculé mais négatif (actif économique < dette nette) — pas de note, mais à signaler
    if (res && s.current_price > 0) out.set(s.symbol, { ...scoresOf(res, s.current_price, s.shares_outstanding, medians), dcfNegative: res.values.dcf != null && res.values.dcf <= 0 });
  }
  return out;
}

/**
 * Ce que voit le public : la note de chaque méthode, la date du calcul et le niveau
 * de fiabilité. Ni valeur par action, ni potentiel, ni hypothèse.
 */
export async function getValuationScore(symbol: string) {
  const ticker = symbol.toUpperCase();
  const [stock, run] = await Promise.all([
    prisma.stock.findUnique({ where: { symbol: ticker }, select: { current_price: true, shares_outstanding: true } }),
    getLatestAutoRun(ticker)
  ]);
  const results = run ? asAutoResults(run.results) : null;
  if (!stock || !run || !results) return { available: false as const };
  const medians = await getMarketMedians();

  return {
    available: true as const,
    scores: scoresOf(results, stock.current_price, stock.shares_outstanding, medians),
    reliability: results.reliability.level,
    computedAt: run.created_at
  };
}

/** Vue d'ensemble de l'administration : un rang par titre actif. */
export async function listAutoOverview() {
  const [stocks, runs, interim, medians] = await Promise.all([
    prisma.stock.findMany({
      where: { is_active: true },
      select: { symbol: true, company_name: true, sector: true, current_price: true, shares_outstanding: true },
      orderBy: { symbol: 'asc' }
    }),
    prisma.valuationRun.findMany({
      where: { is_published: true },
      orderBy: { version: 'desc' },
      select: { stock_ticker: true, version: true, results: true, created_at: true, price_at_run: true }
    }),
    prisma.financialStatement.findMany({
      where: { period: { not: StatementPeriod.FY } },
      select: { stock_ticker: true, year: true, period: true },
      orderBy: [{ year: 'desc' }]
    }),
    getMarketMedians()
  ]);

  const runByTicker = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!runByTicker.has(r.stock_ticker) && asAutoResults(r.results)) runByTicker.set(r.stock_ticker, r);

  const order: Record<string, number> = { M9: 3, S1: 2, T1: 1 };
  const lastInterim = new Map<string, { year: number; period: string }>();
  for (const s of interim) {
    const cur = lastInterim.get(s.stock_ticker);
    if (!cur || s.year > cur.year || (s.year === cur.year && order[s.period] > order[cur.period])) {
      lastInterim.set(s.stock_ticker, { year: s.year, period: s.period });
    }
  }

  return stocks.map((s) => {
    const run = runByTicker.get(s.symbol);
    const results = run ? asAutoResults(run.results) : null;
    const k = results ? shareAdjust(results, s.shares_outstanding) : 1;
    const values = results
      ? Object.fromEntries(Object.entries(results.values).map(([key, v]) => [key, v != null ? v * k : null]))
      : null;
    const weighted = values?.weighted ?? null;
    return {
      symbol: s.symbol,
      companyName: s.company_name,
      sector: s.sector,
      price: s.current_price,
      lastInterim: lastInterim.get(s.symbol) ?? null,
      run: run && results
        ? {
            version: run.version,
            computedAt: run.created_at,
            priceAtRun: run.price_at_run,
            profile: results.profile,
            basis: results.basis,
            reliability: results.reliability,
            lastFiscalYear: results.lastFiscalYear,
            values,
            upside: weighted !== null && s.current_price > 0 ? weighted / s.current_price - 1 : null,
            scores: scoresOf(results, s.current_price, s.shares_outstanding, medians)
          }
        : null
    };
  });
}

// --- Publications intermédiaires -----------------------------------------------

const INTERIM_NUMERIC_FIELDS = ['revenue', 'operating_income', 'net_income'] as const;

export type InterimInput = {
  year: number;
  period: string;
  revenue?: number | null;
  operating_income?: number | null;
  net_income?: number | null;
  source?: string | null;
};

/**
 * Crée ou met à jour une publication intermédiaire (T1, S1, 9M), montants en
 * millions de FCFA, cumulés depuis le début de l'exercice. Une ligne existante
 * n'est jamais supprimée (elle peut porter d'autres postes) ; une ligne entièrement
 * vide n'est pas créée.
 */
export async function upsertInterimStatement(symbol: string, body: InterimInput) {
  const ticker = symbol.toUpperCase();
  const stock = await prisma.stock.findUnique({ where: { symbol: ticker }, select: { id: true } });
  if (!stock) throw new Error(`Action ${ticker} inconnue`);

  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2010 || year > 2100) throw new Error('Exercice invalide');
  if (!['T1', 'S1', 'M9'].includes(body.period)) throw new Error('Période invalide : T1, S1 ou M9');
  const period = body.period as StatementPeriod;

  const data: Record<string, number | null | string> = {};
  for (const f of INTERIM_NUMERIC_FIELDS) {
    const v = body[f];
    if (v === undefined) continue;
    if (v !== null && !(typeof v === 'number' && Number.isFinite(v))) throw new Error(`Montant invalide : ${f}`);
    data[f] = v;
  }
  if (typeof body.source === 'string') data.source = body.source.trim().slice(0, 200) || null;

  const key = { stock_ticker_year_period: { stock_ticker: ticker, year, period } };
  const existing = await prisma.financialStatement.findUnique({ where: key });
  const merged = { ...(existing ?? {}), ...data } as Record<string, unknown>;
  const empty = INTERIM_NUMERIC_FIELDS.every((f) => merged[f] == null);

  if (empty && !existing) return null;
  return prisma.financialStatement.upsert({
    where: key,
    create: { stock_ticker: ticker, year, period, ...data },
    update: data
  });
}

// --- Verdict, tableau des titres et valorisation personnelle -------------------

export type Verdict = 'under' | 'fair' | 'over';
/** En deçà de 15 % d'écart, le modèle n'est pas assez précis pour trancher. */
const VERDICT_MARGIN = 0.15;
export const verdictOf = (upside: number | null): Verdict | null =>
  upside === null ? null : upside >= VERDICT_MARGIN ? 'under' : upside <= -VERDICT_MARGIN ? 'over' : 'fair';

export interface ValuationBoardRow {
  symbol: string;
  value: number | null;
  upside: number | null;
  verdict: Verdict | null;
  reliability: string;
  computedAt: Date;
}

let boardCache: { at: number; rows: ValuationBoardRow[] } | null = null;

/** Valeur de synthèse de chaque titre actif, au cours et au nombre de titres du jour (cache 5 min). */
export async function getValuationBoard(): Promise<ValuationBoardRow[]> {
  if (boardCache && Date.now() - boardCache.at < 5 * 60 * 1000) return boardCache.rows;
  const [stocks, runs] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, current_price: true, shares_outstanding: true } }),
    prisma.valuationRun.findMany({
      where: { is_published: true }, orderBy: { version: 'desc' }, select: { stock_ticker: true, results: true, created_at: true }
    })
  ]);
  const latest = new Map<string, { res: AutoResults; at: Date }>();
  for (const r of runs) {
    const res = asAutoResults(r.results);
    if (res && !latest.has(r.stock_ticker)) latest.set(r.stock_ticker, { res, at: r.created_at });
  }
  const rows = stocks.flatMap((s): ValuationBoardRow[] => {
    const run = latest.get(s.symbol);
    if (!run) return [];
    const raw = run.res.values.weighted;
    const value = raw != null && raw > 0 ? raw * shareAdjust(run.res, s.shares_outstanding) : null;
    const upside = value !== null && s.current_price > 0 ? value / s.current_price - 1 : null;
    return [{ symbol: s.symbol, value, upside, verdict: verdictOf(upside), reliability: run.res.reliability.level, computedAt: run.at }];
  });
  boardCache = { at: Date.now(), rows };
  return rows;
}

/** Réglages qu'un abonné Pro peut enregistrer : ratios du modèle, en valeur absolue (0,08 = 8 %). */
const PARAM_KEYS = ['riskFreeRate', 'erp', 'crp', 'costOfDebt', 'taxRate', 'gTerminal'] as const;
const DRIVER_KEYS = [
  'revenueGrowthFirst', 'revenueGrowthRest', 'operatingMarginRest', 'netMarginRest', 'payoutRatio', 'capexRatio', 'workingCapitalRatioTarget'
] as const;

export interface ValuationOverrides { params: Record<string, number>; drivers: Record<string, number>; multipleFactor?: number }

/** Ne garde que les réglages connus et plausibles : ce JSON est rejoué tel quel par le moteur. */
export function cleanOverrides(body: any): ValuationOverrides {
  const pick = (src: any, keys: readonly string[]) =>
    Object.fromEntries(keys.flatMap((k) => {
      const v = src?.[k];
      return typeof v === 'number' && Number.isFinite(v) && v >= -1 && v <= 1 ? [[k, v]] : [];
    }));
  const out: ValuationOverrides = { params: pick(body?.params, PARAM_KEYS), drivers: pick(body?.drivers, DRIVER_KEYS) };
  const f = body?.multipleFactor;
  if (typeof f === 'number' && f >= 0.2 && f <= 3) out.multipleFactor = f;
  return out;
}

const mineId = (userId: string, ticker: string) => stableId(`valuation:${userId}:${ticker}`);

export async function getUserValuation(userId: string, symbol: string) {
  const row = await prisma.userValuation.findUnique({ where: { id: mineId(userId, symbol.toUpperCase()) } });
  return row ? { overrides: row.overrides as unknown as ValuationOverrides, updatedAt: row.updatedAt } : null;
}

/** Enregistrée pour l'abonné seul : n'alimente ni la valeur publiée, ni le Score SIMBA. */
export async function saveUserValuation(userId: string, symbol: string, body: unknown) {
  const ticker = symbol.toUpperCase();
  if (!(await prisma.stock.findUnique({ where: { symbol: ticker }, select: { id: true } }))) return null;
  const overrides = cleanOverrides(body);
  const json = overrides as unknown as Prisma.InputJsonValue;
  const id = mineId(userId, ticker);
  const row = await prisma.userValuation.upsert({
    where: { id }, create: { id, userId, stock_ticker: ticker, overrides: json }, update: { overrides: json }
  });
  return { overrides, updatedAt: row.updatedAt };
}

export async function deleteUserValuation(userId: string, symbol: string) {
  await prisma.userValuation.deleteMany({ where: { id: mineId(userId, symbol.toUpperCase()) } });
}
