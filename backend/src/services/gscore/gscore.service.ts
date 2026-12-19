/**
 * Score SIMBA (ex-« classement G ») — score de confiance validé hors échantillon (backend/ml/, nov. 2026).
 *
 * Note ABSOLUE : chaque variable est placée dans la distribution de tous les titres BRVM sur les
 * 3 dernières années (src/data/gscore-reference.json, régénéré par ml/export_gscore_track.py), et
 * non parmi les titres du jour : la note d'un titre ne dépend pas des autres titres de la semaine.
 * Quatre composantes à poids égaux (position −0,5 … +0,5 ; donnée absente = neutre) :
 *   1. Fondamentaux   : pilier fondamental (PER, PBR, ROE, marge, rendement, dette) ;
 *   2. Valorisation   : notes relatives DCF, DDM et multiples ;
 *   3. Derniers résultats : croissance du CA et du résultat net du dernier arrêté sur la même
 *      période N−1, et croissance de l'exercice implicite (cumul ÷ clé médiane de saisonnalité) ;
 *   4. Tendance       : performance du cours sur 6 mois.
 * Note publiée (0-100) = centile de la moyenne dans sa propre distribution des 3 dernières années.
 * Mêmes variables que la table d'entraînement (backend/scripts/ml/buildDataset.ts).
 */
import prisma from '../../config/prisma';
import { adjustHistoryRows, splitDivisorAt } from '../splitAdjust.service';
import { getAllValuationScores } from '../valuationAuto.service';
import { fundamentalPillarScore } from './fundamentalPillar';
import trackRecord from '../../data/gscore-track-record.json';
import reference from '../../data/gscore-reference.json';

type RefKey = 'score_fund' | 'note_dcf' | 'note_ddm' | 'note_mult' | 'int_ni_yoy' | 'int_rev_yoy' | 'implied_rev_growth' | 'ret_26w';
/** Part des situations de référence ≤ v (quantiles 0, 0,5 %, … 100 %, interpolation linéaire). */
function refPct(q: number[], v: number): number {
  if (v <= q[0]) return 0;
  if (v >= q[q.length - 1]) return 1;
  let lo = 0, hi = q.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (q[m] <= v) lo = m; else hi = m; }
  const frac = q[hi] > q[lo] ? (v - q[lo]) / (q[hi] - q[lo]) : 0;
  return (lo + frac) / (q.length - 1);
}
/** Position absolue centrée (−0,5 … +0,5) ; absente → null. */
const absPos = (key: RefKey, v: number | null) => (v == null ? null : refPct((reference.quantiles as Record<RefKey, number[]>)[key], v) - 0.5);
/** Moyenne des seules valeurs présentes ; null si aucune. */
const meanPresent = (xs: (number | null)[]) => { const p = xs.filter((x): x is number => x != null); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null; };

const DAY = 86_400_000;
const CACHE_TTL = 60 * 60 * 1000;
const PERIOD_ORDER: Record<string, number> = { T1: 1, S1: 2, M9: 3, FY: 4 };
const PERIOD_LABEL: Record<string, string> = { T1: '1er trimestre', S1: '1er semestre', M9: '9 mois', FY: 'exercice' };

export type GLevel = 'très favorable' | 'favorable' | 'neutre' | 'défavorable' | 'très défavorable';
export const levelOf = (note: number): GLevel =>
  note >= 80 ? 'très favorable' : note >= 60 ? 'favorable' : note >= 40 ? 'neutre' : note >= 20 ? 'défavorable' : 'très défavorable';

export interface GScoreRow {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  note: number;        // centile de G, 0-100
  level: GLevel;
  rank: number;        // 1 = meilleur
  universe: number;
  components: {
    fondamentaux: { percentile: number | null; pillar: number | null; ratios: { pe: number | null; pb: number | null; roe: number | null; netMargin: number | null; dividendYield: number | null; debtToEquity: number | null }; lastYear: number | null };
    valorisation: { percentile: number | null; notes: { dcf: number | null; ddm: number | null; multiples: number | null } };
    resultats: { percentile: number | null; period: string | null; revenueYoY: number | null; netIncomeYoY: number | null; impliedRevenueGrowth: number | null };
    tendance: { percentile: number | null; return6m: number | null };
  };
  reliability: { lastPublication: string | null; lastPublicationTitle: string | null; daysSincePublication: number | null; missing: string[]; zeroVolumeShare3m: number | null; warnings: string[] };
}
export interface GScoreBoard { asOf: string; universe: number; referenceWindow: { from: string; to: string }; rows: GScoreRow[] }

let cache: { at: number; board: GScoreBoard } | null = null;
export function invalidateGScoreCache() { cache = null; }

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const toPercentile = (r: number, present: boolean) => (present ? Math.round((r + 0.5) * 100) : null);

export async function computeGScores(force = false): Promise<GScoreBoard> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) return cache.board;
  const since = new Date(Date.now() - 420 * DAY);
  const [stocks, history, annual, statements, pubs, divs, valuation] = await Promise.all([
    prisma.stock.findMany({ where: { is_active: true }, select: { symbol: true, company_name: true, sector: true, shares_outstanding: true } }),
    prisma.stockHistory.findMany({ where: { date: { gte: since } }, orderBy: { date: 'asc' }, select: { stock_ticker: true, date: true, close: true, volume: true } }),
    prisma.annualFinancials.findMany({ select: { stock_ticker: true, year: true, revenue: true, net_income: true, total_capitaux_propres: true } }),
    prisma.financialStatement.findMany({ select: { stock_ticker: true, year: true, period: true, revenue: true, net_income: true, equity: true, financial_debt_total: true } }),
    prisma.financialPublication.findMany({ orderBy: { published_at: 'desc' }, select: { stock_ticker: true, published_at: true, title: true } }),
    prisma.corporateAction.findMany({ where: { type: 'DIVIDEND', ex_date: { gte: new Date(Date.now() - 365 * DAY) }, amount: { gt: 0 } }, select: { stock_ticker: true, ex_date: true, amount: true } }),
    getAllValuationScores()
  ]);
  const adj = await adjustHistoryRows(history);
  const bars = new Map<string, { t: number; close: number; volume: number }[]>();
  for (const h of adj) {
    if (!(h.close > 0)) continue;
    const l = bars.get(h.stock_ticker) ?? [];
    l.push({ t: h.date.getTime(), close: h.close, volume: h.volume ?? 0 });
    bars.set(h.stock_ticker, l);
  }
  const lastSession = Math.max(...[...bars.values()].map((b) => b[b.length - 1].t));
  const divBy = new Map<string, number>();
  for (const d of divs) divBy.set(d.stock_ticker, (divBy.get(d.stock_ticker) ?? 0) + d.amount! / (await splitDivisorAt(d.stock_ticker, d.ex_date)));
  const lastPub = new Map<string, { at: Date; title: string }>();
  for (const p of pubs) if (!lastPub.has(p.stock_ticker)) lastPub.set(p.stock_ticker, { at: p.published_at, title: p.title });

  type Raw = { s: (typeof stocks)[number]; price: number; fund: number | null; ratios: GScoreRow['components']['fondamentaux']['ratios']; lastYear: number | null;
    notes: { dcf: number | null; ddm: number | null; multiples: number | null }; dcfNegative: boolean; period: string | null; revYoY: number | null; niYoY: number | null; implied: number | null; ret6m: number | null; zeroVol: number | null };
  const raws: Raw[] = [];
  for (const s of stocks) {
    const b = bars.get(s.symbol);
    // Même univers que le test : historique suffisant, titre coté dans les 10 derniers jours
    if (!b || b.length < 60 || lastSession - b[b.length - 1].t > 10 * DAY) continue;
    const price = b[b.length - 1].close;
    const sharesM = s.shares_outstanding ? s.shares_outstanding / 1e6 : null;
    const fy = statements.filter((x) => x.stock_ticker === s.symbol && x.period === 'FY').sort((a, z) => a.year - z.year);
    const an = annual.filter((x) => x.stock_ticker === s.symbol).sort((a, z) => a.year - z.year);
    const lastFy = fy[fy.length - 1], prevFy = fy[fy.length - 2], lastAn = an[an.length - 1], prevAn = an[an.length - 2];
    const ni = num(lastAn?.net_income) ?? num(lastFy?.net_income);
    const eq = num(lastAn?.total_capitaux_propres) ?? num(lastFy?.equity);
    const rev = num(lastFy?.revenue) ?? num(lastAn?.revenue);
    const div12 = divBy.get(s.symbol) ?? 0;
    const ratios = {
      pe: ni && sharesM ? price / (ni / sharesM) : null,
      pb: eq && eq > 0 && sharesM ? price / (eq / sharesM) : null,
      roe: ni != null && eq && eq > 0 ? (ni / eq) * 100 : null,
      netMargin: ni != null && rev ? (ni / rev) * 100 : null,
      dividendYield: div12 > 0 ? (div12 / price) * 100 : null,
      debtToEquity: num(lastFy?.financial_debt_total) != null && eq && eq > 0 ? lastFy!.financial_debt_total! / eq : null
    };
    const fund = fundamentalPillarScore({ peRatio: ratios.pe, pbRatio: ratios.pb, roe: ratios.roe, profitMargin: ratios.netMargin, dividendYield: ratios.dividendYield, debtToEquity: ratios.debtToEquity });
    // Derniers résultats publiés
    const sts = statements.filter((x) => x.stock_ticker === s.symbol);
    const interim = sts.filter((x) => x.period !== 'FY').sort((a, z) => a.year - z.year || PERIOD_ORDER[a.period] - PERIOD_ORDER[z.period]);
    const li = interim[interim.length - 1];
    const prevSame = li ? sts.find((x) => x.year === li.year - 1 && x.period === li.period) : undefined;
    let implied: number | null = null;
    if (li && num(li.revenue) != null && !fy.some((f) => f.year === li.year)) {
      const keys = fy.map((f) => { const it = sts.find((x) => x.year === f.year && x.period === li.period); return it && num(it.revenue) && num(f.revenue) ? it.revenue! / f.revenue! : null; })
        .filter((x): x is number => x != null && x > 0 && x < 1.2);
      const k = median(keys), fyPrev = fy.find((f) => f.year === li.year - 1);
      if (k && fyPrev && num(fyPrev.revenue)) implied = li.revenue! / k / fyPrev.revenue! - 1;
    }
    const j = (() => { let lo = 0, hi = b.length - 1, ans = -1; const t = b[b.length - 1].t - 182 * DAY; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; })();
    const w3 = b.filter((x) => x.t > b[b.length - 1].t - 91 * DAY);
    raws.push({
      s, price, fund, ratios, lastYear: lastAn?.year ?? lastFy?.year ?? null,
      notes: (() => { const v = valuation.get(s.symbol); return { dcf: v?.dcf ?? null, ddm: v?.ddm ?? null, multiples: v?.multiples ?? null }; })(),
      dcfNegative: valuation.get(s.symbol)?.dcfNegative ?? false,
      period: li ? `${PERIOD_LABEL[li.period]} ${li.year}` : null,
      revYoY: li && prevSame && num(prevSame.revenue) && num(li.revenue) != null ? li.revenue! / prevSame.revenue! - 1 : null,
      niYoY: li && prevSame && num(prevSame.net_income) && prevSame.net_income! > 0 && num(li.net_income) != null ? li.net_income! / prevSame.net_income! - 1 : null,
      implied,
      ret6m: j >= 0 ? price / b[j].close - 1 : null,
      zeroVol: w3.length ? w3.filter((x) => !(x.volume > 0)).length / w3.length : null
    });
  }

  // Positions ABSOLUES : contre les 3 dernières années de tout le marché, pas contre les titres du jour.
  // Données absentes (méthode V2, backend/ml/missing_data_test.py, déc. 2026) : chaque composante est la
  // moyenne de ses seuls sous-critères présents (une banque n'est pas pénalisée faute de DCF) ; le score
  // est la somme des composantes présentes divisée par (nombre présent + 1) — une composante neutre
  // fictive ramène vers 50 les titres peu documentés. Même formule que ml/export_gscore_track.py.
  const blocks = raws.map((r) => ({
    fond: absPos('score_fund', r.fund),
    valo: meanPresent([absPos('note_dcf', r.notes.dcf), absPos('note_ddm', r.notes.ddm), absPos('note_mult', r.notes.multiples)]),
    res: meanPresent([absPos('int_ni_yoy', r.niYoY), absPos('int_rev_yoy', r.revYoY), absPos('implied_rev_growth', r.implied)]),
    mom: absPos('ret_26w', r.ret6m)
  }));
  const g = blocks.map((x) => { const p = [x.fond, x.valo, x.res, x.mom].filter((v): v is number => v != null); return p.reduce((a, b) => a + b, 0) / (p.length + 1); });
  const notes = g.map((x) => Math.max(0, Math.min(100, Math.round(refPct(reference.gQuantiles, x) * 100))));
  const has = {
    fond: blocks.map((x) => x.fond != null), valo: blocks.map((x) => x.valo != null),
    res: blocks.map((x) => x.res != null), mom: blocks.map((x) => x.mom != null)
  };
  const pct = (vals: (number | null)[]) => vals.map((v) => (v == null ? null : toPercentile(v, true)));
  const pFond = pct(blocks.map((x) => x.fond)), pValo = pct(blocks.map((x) => x.valo));
  const pRes = pct(blocks.map((x) => x.res)), pMom = pct(blocks.map((x) => x.mom));

  const rows: GScoreRow[] = raws.map((r, i) => {
    const note = notes[i];
    const pub = lastPub.get(r.s.symbol);
    const missing = [!has.fond[i] && 'fondamentaux', !has.valo[i] && 'valorisation', !has.res[i] && 'derniers résultats', !has.mom[i] && 'tendance'].filter(Boolean) as string[];
    const days = pub ? Math.round((Date.now() - pub.at.getTime()) / DAY) : null;
    const warnings: string[] = [];
    if (missing.length) warnings.push(`note sur ${4 - missing.length} composante(s) sur 4, ramenée vers 50 faute de données : ${missing.join(', ')} absent(s)`);
    if (r.dcfNegative) warnings.push(`DCF négatif (valeur d'entreprise inférieure à la dette nette) : non utilisé dans la note`);
    if (r.zeroVol != null && r.zeroVol > 0.3) warnings.push(`titre peu liquide : aucun échange sur ${Math.round(r.zeroVol * 100)} % des séances des 3 derniers mois`);
    if (days != null && days > 200) warnings.push(`dernière publication il y a ${days} jours`);
    return {
      symbol: r.s.symbol, name: r.s.company_name, sector: r.s.sector, price: r.price, note, level: levelOf(note), rank: 0, universe: raws.length,
      components: {
        fondamentaux: { percentile: pFond[i], pillar: r.fund, ratios: r.ratios, lastYear: r.lastYear },
        valorisation: { percentile: pValo[i], notes: r.notes },
        resultats: { percentile: pRes[i], period: r.period, revenueYoY: r.revYoY, netIncomeYoY: r.niYoY, impliedRevenueGrowth: r.implied },
        tendance: { percentile: pMom[i], return6m: r.ret6m }
      },
      reliability: { lastPublication: pub ? pub.at.toISOString().slice(0, 10) : null, lastPublicationTitle: pub?.title ?? null, daysSincePublication: days, missing, zeroVolumeShare3m: r.zeroVol, warnings }
    };
  });
  const gBy = new Map(raws.map((r, i) => [r.s.symbol, g[i]]));
  rows.sort((a, z) => gBy.get(z.symbol)! - gBy.get(a.symbol)! || a.symbol.localeCompare(z.symbol));
  rows.forEach((r, i) => { r.rank = i + 1; });
  const board = { asOf: new Date(lastSession).toISOString().slice(0, 10), universe: rows.length, referenceWindow: reference.window, rows };
  cache = { at: Date.now(), board };
  return board;
}

export function getTrackRecord() {
  return trackRecord;
}

/** Instantané hebdomadaire (suivi en direct) : une ligne par titre et par séance, jamais réécrite. */
export async function saveGScoreSnapshot() {
  const board = await computeGScores(true);
  const date = new Date(`${board.asOf}T00:00:00Z`);
  const exists = await prisma.gScoreSnapshot.count({ where: { date } });
  if (exists) return { saved: 0, date: board.asOf, skipped: true };
  await prisma.gScoreSnapshot.createMany({
    data: board.rows.map((r) => ({ date, stock_ticker: r.symbol, note: r.note, rank: r.rank, level: r.level, price: r.price, components: r.components as any }))
  });
  return { saved: board.rows.length, date: board.asOf, skipped: false };
}

/**
 * Suivi en direct : pour chaque instantané, performance (cours) depuis ce jour des 10 premiers
 * contre l'ensemble des titres classés. C'est la seule mesure qui ne peut pas avoir été ajustée
 * après coup.
 */
export async function getLiveTrack() {
  const snaps = await prisma.gScoreSnapshot.findMany({ orderBy: { date: 'asc' }, select: { date: true, stock_ticker: true, rank: true, price: true } });
  if (!snaps.length) return { since: null, points: [] as unknown[] };
  const board = await computeGScores();
  const now = new Map(board.rows.map((r) => [r.symbol, r.price]));
  const byDate = new Map<string, typeof snaps>();
  for (const s of snaps) { const k = s.date.toISOString().slice(0, 10); byDate.set(k, [...(byDate.get(k) ?? []), s]); }
  const points = [...byDate.entries()].map(([date, list]) => {
    const ret = (l: typeof snaps) => { const xs = l.map((x) => (now.get(x.stock_ticker) ? now.get(x.stock_ticker)! / x.price - 1 : null)).filter((x): x is number => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
    const top = list.filter((x) => x.rank <= 10);
    return { date, top10: top.map((x) => x.stock_ticker), top10Return: ret(top), allReturn: ret(list) };
  });
  return { since: points[0].date, points };
}
