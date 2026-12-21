/**
 * Données fondamentales pour SIMBA — historique d'un titre et tableau de toutes les valeurs.
 *
 * Sources (montants en MILLIONS de FCFA en base, formatés ici) :
 *  - AnnualFinancials : une ligne par titre et par exercice (CA ou PNB pour les banques,
 *    RN PART DU GROUPE, croissances, ROE, ROA, marges, capitaux propres, dettes). Croissances
 *    stockées vérifiées le 15/12/2026 : 0 écart sur 359 recalculs.
 *  - FinancialStatement : arrêtés intermédiaires (T1, S1, 9 mois). Son résultat net d'exercice
 *    est CONSOLIDÉ (minoritaires inclus) : on ne l'utilise jamais à la place du RN part du groupe
 *    (SNTS 2025 : 413 588 M consolidé contre 341 963 M part du groupe).
 *
 * Ratios « au cours du jour » calculés comme le Score SIMBA et la fiche du titre : par action
 * au nombre d'actions actuel (donc comparables malgré les fractionnements).
 */

import { prisma } from '../config/database';
import { simbaAccess } from './simbaAccess';
import { fmtMillionsFCFA, plausibleRatio } from './format';

const CACHE_TTL_MS = 10 * 60 * 1000;
const PERIOD_ORDER: Record<string, number> = { T1: 1, S1: 2, M9: 3, FY: 4 };
const PERIOD_LABEL: Record<string, string> = { T1: '1er trimestre', S1: '1er semestre', M9: '9 mois', FY: 'exercice' };

interface AnnualRow {
  year: number;
  revenue: number | null;
  revenueGrowth: number | null;
  netIncome: number | null;
  netIncomeGrowth: number | null;
  roe: number | null;
  roa: number | null;
  netMargin: number | null;
  operatingMargin: number | null;
  costRatio: number | null;
  equity: number | null;
  debt: number | null;
  totalAssets: number | null;
}

interface Interim {
  label: string;           // « 1er semestre 2026 »
  revenue: number | null;
  revenuePrev: number | null;
  netIncome: number | null;
  netIncomePrev: number | null;
}

interface Company {
  symbol: string;
  name: string;
  sector: string | null;
  isBank: boolean;
  price: number | null;
  shares: number | null;   // nombre d'actions actuel
  annual: AnnualRow[];     // trié par année croissante
  interim: Interim | null; // dernier arrêté intermédiaire publié
}

let cache: { at: number; companies: Map<string, Company> } | null = null;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const growth = (cur: number | null, prev: number | null) =>
  cur != null && prev != null && prev > 0 ? (cur / prev - 1) * 100 : null;
const cagr = (last: number | null, first: number | null, years: number) =>
  last != null && first != null && first > 0 && last > 0 && years > 0 ? ((last / first) ** (1 / years) - 1) * 100 : null;

async function loadCompanies(): Promise<Map<string, Company>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.companies;

  const [stocks, annual, statements] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, company_name: true, sector: true, current_price: true, shares_outstanding: true } }),
    prisma.annualFinancials.findMany(),
    prisma.financialStatement.findMany({
      select: { stock_ticker: true, year: true, period: true, revenue: true, net_income: true, interest_income: true },
    }),
  ]);

  const companies = new Map<string, Company>();
  for (const s of stocks) {
    const rows = annual
      .filter((a) => a.stock_ticker === s.symbol)
      .sort((a, b) => a.year - b.year)
      .map<AnnualRow>((a) => ({
        year: a.year,
        revenue: num(a.revenue),
        revenueGrowth: num(a.revenue_growth),
        netIncome: num(a.net_income),
        netIncomeGrowth: num(a.net_income_growth),
        roe: num(a.roe),
        roa: num(a.roa),
        netMargin: num(a.net_margin),
        operatingMargin: num(a.operating_margin),
        costRatio: num(a.cost_ratio),
        equity: num(a.total_capitaux_propres),
        debt: num(a.total_dettes_financieres),
        totalAssets: num(a.total_actif),
      }));

    const own = statements.filter((x) => x.stock_ticker === s.symbol);
    // Dernier arrêté intermédiaire, s'il n'existe pas encore d'exercice complet pour cette année
    const interims = own
      .filter((x) => x.period !== 'FY' && !rows.some((r) => r.year === x.year))
      .sort((a, b) => a.year - b.year || PERIOD_ORDER[a.period] - PERIOD_ORDER[b.period]);
    const last = interims[interims.length - 1];
    const prev = last ? own.find((x) => x.year === last.year - 1 && x.period === last.period) : undefined;

    companies.set(s.symbol, {
      symbol: s.symbol,
      name: s.company_name,
      sector: s.sector,
      isBank: own.some((x) => x.interest_income != null),
      price: s.current_price > 0 ? s.current_price : null,
      shares: num(s.shares_outstanding),
      annual: rows,
      interim: last ? {
        label: `${PERIOD_LABEL[last.period]} ${last.year}`,
        revenue: num(last.revenue),
        revenuePrev: num(prev?.revenue),
        netIncome: num(last.net_income),
        netIncomePrev: num(prev?.net_income),
      } : null,
    });
  }

  cache = { at: Date.now(), companies };
  return companies;
}

// ─── Indicateurs dérivés ──────────────────────────────────────────────────────

interface Metrics {
  year: number | null;
  revenue: number | null;
  netIncome: number | null;
  prevRevenue: number | null;
  prevNetIncome: number | null;
  revenueGrowth: number | null;
  netIncomeGrowth: number | null;
  revenueCagr3: number | null;
  netIncomeCagr3: number | null;
  netMargin: number | null;
  roe: number | null;
  per: number | null;
  pb: number | null;
  debtToEquity: number | null;
}

function metricsOf(c: Company, year?: number): Metrics {
  const rows = c.annual;
  const idx = year != null ? rows.findIndex((r) => r.year === year) : rows.length - 1;
  const r = idx >= 0 ? rows[idx] : undefined;
  const back3 = idx >= 3 ? rows[idx - 3] : undefined;
  const sharesM = c.shares ? c.shares / 1e6 : null;
  // Ratios de marché au cours du jour : seulement pour le dernier exercice
  const latest = idx === rows.length - 1;
  const per = latest && c.price && r?.netIncome && r.netIncome > 0 && sharesM ? c.price / (r.netIncome / sharesM) : null;
  const pb = latest && c.price && r?.equity && r.equity > 0 && sharesM ? c.price / (r.equity / sharesM) : null;
  return {
    year: r?.year ?? null,
    revenue: r?.revenue ?? null,
    netIncome: r?.netIncome ?? null,
    prevRevenue: idx > 0 ? rows[idx - 1].revenue : null,
    prevNetIncome: idx > 0 ? rows[idx - 1].netIncome : null,
    revenueGrowth: r?.revenueGrowth ?? growth(r?.revenue ?? null, idx > 0 ? rows[idx - 1].revenue : null),
    netIncomeGrowth: r?.netIncomeGrowth ?? growth(r?.netIncome ?? null, idx > 0 ? rows[idx - 1].netIncome : null),
    revenueCagr3: back3 && r ? cagr(r.revenue, back3.revenue, r.year - back3.year) : null,
    netIncomeCagr3: back3 && r ? cagr(r.netIncome, back3.netIncome, r.year - back3.year) : null,
    netMargin: plausibleRatio('profit_margin', r?.netMargin ?? (r?.netIncome != null && r?.revenue ? (r.netIncome / r.revenue) * 100 : null)),
    roe: plausibleRatio('roe', r?.roe ?? (r?.netIncome != null && r?.equity && r.equity > 0 ? (r.netIncome / r.equity) * 100 : null)),
    per: plausibleRatio('pe_ratio', per),
    pb: plausibleRatio('pb_ratio', pb),
    debtToEquity: plausibleRatio('debt_to_equity', r?.debt != null && r?.equity && r.equity > 0 ? r.debt / r.equity : null),
  };
}

const p1 = (v: number | null) => (v == null ? 'N/D' : Number(v.toFixed(1)));
const x2 = (v: number | null) => (v == null ? 'N/D' : Number(v.toFixed(2)));
const money = (v: number | null) => (v == null ? 'N/D' : fmtMillionsFCFA(v));
const revenueLabel = (c: Company) => (c.isBank ? 'PNB' : 'CA');

// ─── Outil 1 : historique d'un titre ──────────────────────────────────────────

export async function getFinancialHistory({ symbol, years }: { symbol: string; years?: number }) {
  const sym = String(symbol ?? '').toUpperCase();
  const c = (await loadCompanies()).get(sym);
  if (!c) return { error: `Titre "${sym}" introuvable parmi les valeurs cotées.` };
  if (!c.annual.length) return { symbol: sym, name: c.name, error: 'Aucun exercice annuel en base pour ce titre.' };

  const n = Math.min(Math.max(Math.round(years ?? 5), 1), simbaAccess().fundamentalsYears ?? 12);
  const rows = c.annual.slice(-n);
  const last = metricsOf(c);
  const it = c.interim;

  return {
    symbol: sym,
    name: c.name,
    sector: c.sector,
    notes: `${revenueLabel(c)} = ${c.isBank ? 'produit net bancaire' : "chiffre d'affaires"} ; RN = résultat net part du groupe ; croissances en % sur un an ; montants déjà formatés.`,
    exercices: rows.map((r) => ({
      annee: r.year,
      [revenueLabel(c)]: money(r.revenue),
      [`croissance_${revenueLabel(c).toLowerCase()}_pct`]: p1(r.revenueGrowth),
      RN: money(r.netIncome),
      croissance_rn_pct: p1(r.netIncomeGrowth),
      marge_nette_pct: p1(plausibleRatio('profit_margin', r.netMargin)),
      roe_pct: p1(plausibleRatio('roe', r.roe)),
      roa_pct: p1(plausibleRatio('roa', r.roa)),
      ...(c.isBank ? { coefficient_exploitation_pct: p1(r.costRatio) } : { marge_operationnelle_pct: p1(r.operatingMargin) }),
      capitaux_propres: money(r.equity),
      dettes_financieres: money(r.debt),
    })),
    croissance_annuelle_moyenne_3_ans: { ca_pct: p1(last.revenueCagr3), rn_pct: p1(last.netIncomeCagr3) },
    au_cours_du_jour: { per: x2(last.per), p_b: x2(last.pb), dette_fonds_propres: x2(last.debtToEquity), exercice: last.year },
    dernier_arrete_intermediaire: it ? {
      periode: it.label,
      [revenueLabel(c)]: money(it.revenue),
      [`${revenueLabel(c)}_meme_periode_an_passe`]: money(it.revenuePrev),
      [`croissance_${revenueLabel(c).toLowerCase()}_pct`]: p1(growth(it.revenue, it.revenuePrev)),
      RN: money(it.netIncome),
      RN_meme_periode_an_passe: money(it.netIncomePrev),
      croissance_rn_pct: p1(growth(it.netIncome, it.netIncomePrev)),
      note: 'RN intermédiaire tel que publié (souvent consolidé) ; non comparable au RN part du groupe annuel.',
    } : 'aucun arrêté intermédiaire postérieur au dernier exercice',
  };
}

// ─── Outil 2 : tableau de toutes les valeurs ──────────────────────────────────

const SORT_KEYS = {
  ca: 'revenue',
  rn: 'netIncome',
  croissance_ca: 'revenueGrowth',
  croissance_rn: 'netIncomeGrowth',
  croissance_ca_3ans: 'revenueCagr3',
  croissance_rn_3ans: 'netIncomeCagr3',
  marge_nette: 'netMargin',
  roe: 'roe',
  per: 'per',
  p_b: 'pb',
  dette_fonds_propres: 'debtToEquity',
} as const satisfies Record<string, keyof Metrics>;

export type FundamentalSortKey = keyof typeof SORT_KEYS;
export const FUNDAMENTAL_SORT_KEYS = Object.keys(SORT_KEYS) as FundamentalSortKey[];

export async function screenFundamentals(args: {
  sort_by?: FundamentalSortKey;
  order?: 'desc' | 'asc';
  sector?: string;
  symbols?: string[];
  year?: number;
  limit?: number;
}) {
  const companies = [...(await loadCompanies()).values()];
  const sortBy: FundamentalSortKey = args.sort_by && args.sort_by in SORT_KEYS ? args.sort_by : 'rn';
  const order = args.order === 'asc' ? 'asc' : 'desc';
  const wanted = args.symbols?.length ? new Set(args.symbols.map((s) => String(s).toUpperCase())) : null;
  const sector = args.sector?.trim().toLowerCase();

  const pool = companies
    .filter((c) => (!wanted || wanted.has(c.symbol)) && (!sector || (c.sector ?? '').toLowerCase().includes(sector)))
    .map((c) => ({ c, m: metricsOf(c, args.year) }))
    .filter(({ m }) => m.year != null);

  const key = SORT_KEYS[sortBy];
  const ranked = pool.filter(({ m }) => m[key] != null);
  ranked.sort((a, b) => (order === 'desc' ? (b.m[key] as number) - (a.m[key] as number) : (a.m[key] as number) - (b.m[key] as number)));
  const limit = Math.min(Math.max(Math.round(args.limit ?? (wanted ? wanted.size : 10)), 1), 48);
  // Classement par croissance : la base de comparaison est fournie, car une forte hausse sur un
  // montant minuscule ne veut rien dire (BNBC : RN de 7 M à 22 M FCFA = +205 %).
  const growthSort = sortBy.startsWith('croissance');
  const notFound = wanted ? [...wanted].filter((s) => !companies.some((c) => c.symbol === s)) : [];

  return {
    tri: `${sortBy} (${order === 'desc' ? 'décroissant' : 'croissant'})`,
    exercice: args.year ?? 'dernier publié par chaque titre',
    titres_classes: ranked.length,
    titres_sans_cette_donnee: pool.length - ranked.length,
    notes: "CA = chiffre d'affaires (PNB pour les banques) ; RN = résultat net part du groupe ; croissances en % sur un an ; « 3 ans » = croissance annuelle moyenne ; PER et P/B au cours du jour (dernier exercice uniquement)." + (growthSort ? " Une forte croissance partant d'un montant très faible (voir la base de l'exercice précédent) est peu significative : signale-le." : ''),
    ...(notFound.length ? { introuvables: notFound } : {}),
    lignes: ranked.slice(0, limit).map(({ c, m }, i) => ({
      rang: i + 1,
      symbol: c.symbol,
      nom: c.name,
      secteur: c.sector,
      exercice: m.year,
      [c.isBank ? 'PNB' : 'CA']: money(m.revenue),
      RN: money(m.netIncome),
      croissance_ca_pct: p1(m.revenueGrowth),
      croissance_rn_pct: p1(m.netIncomeGrowth),
      ...(growthSort ? { CA_exercice_precedent: money(m.prevRevenue), RN_exercice_precedent: money(m.prevNetIncome) } : {}),
      croissance_ca_3ans_pct: p1(m.revenueCagr3),
      croissance_rn_3ans_pct: p1(m.netIncomeCagr3),
      marge_nette_pct: p1(m.netMargin),
      roe_pct: p1(m.roe),
      per: x2(m.per),
      p_b: x2(m.pb),
      dette_fonds_propres: x2(m.debtToEquity),
    })),
  };
}

/** Réservé aux tests et au rafraîchissement après import de données. */
export function invalidateFundamentalsCache(): void {
  cache = null;
}
