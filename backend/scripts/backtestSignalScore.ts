/**
 * Backtest du score de confiance hybride — lecture seule, aucune écriture.
 *
 *   npx tsx scripts/backtestSignalScore.ts
 *
 * 1. Classement actuel : le score de chaque titre tel que la page /stock l'affiche
 *    (ratios de StockFundamental, notes de valorisation publiées, cours ajustés).
 * 2. Backtest : au début de chaque mois depuis mai 2021, on recalcule le score de chaque
 *    titre avec les mêmes fonctions que la page, en ne voyant que ce qui était connu :
 *      - cours ajustés des fractionnements jusqu'à la veille ;
 *      - comptes de l'exercice N à partir du 1er mai N+1 (ratios recalculés au cours du jour) ;
 *      - valorisations DCF/DDM/multiples rejouées au 1er mai N+1, notes relatives à la
 *        médiane du marché du jour.
 *    On achète au cours de la première séance du mois et on mesure la performance à
 *    1, 3, 6 et 12 mois (dividende de l'exercice précédent ajouté s'il est réputé versé
 *    — 1er juillet — dans la fenêtre), comparée au titre médian du marché.
 *
 * Limites : titres cotés aujourd'hui seulement (pas de titres radiés) ; bêtas, primes et
 * nombre de titres d'aujourd'hui dans les valorisations ; dates de dividende approchées ;
 * cours de clôture sans frais ni contrainte de liquidité, sauf dans la simulation de
 * portefeuille (1 % par sens).
 */
import prisma from '../src/config/prisma';
import { adjustHistoryRows } from '../src/services/splitAdjust.service';
import {
  FINANCIAL_SECTOR,
  getAutoValuationInputs,
  getValuationScore,
  relativeValuationScore
} from '../src/services/valuationAuto.service';
import { buildAutoValuation, type AutoValuationInput } from '../../afribourse/src/lib/valuation/auto';
import {
  calculateSignalScore,
  computeBBPosition,
  computeMADeviation,
  type AnalysisMode,
  type TechnicalScoreInput,
  type FundamentalScoreInput,
  type GrowthScoreInput
} from '../../afribourse/src/utils/signalScore';
import { calculateRSI, calculateMACD, calculateSMA, calculateBollingerBands } from '../../afribourse/src/utils/indicators';

const DAY = 86_400_000;
const MODES: AnalysisMode[] = ['balanced', 'investor', 'dividend', 'trader'];
const MODE_FR: Record<AnalysisMode, string> = { balanced: 'Équilibré', investor: 'Investisseur', dividend: 'Dividendes', trader: 'Trader' };
const HORIZONS = [1, 3, 6, 12];
const COST_PER_SIDE = 0.01;

type Bar = { t: number; close: number; volume: number };
type Annual = { year: number; revenue: number | null; net_income: number | null; eps: number | null; dividend: number | null; total_capitaux_propres: number | null; total_dettes_financieres: number | null; revenue_growth: number | null; net_income_growth: number | null };

// ── statistiques ───────────────────────────────────────────────────────────────
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
function ranks(xs: number[]) {
  const idx = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const r = new Array(xs.length).fill(0);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j += 1;
    for (let k = i; k <= j; k += 1) r[idx[k].i] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function spearman(a: number[], b: number[]) {
  if (a.length < 8) return NaN;
  const ra = ranks(a), rb = ranks(b);
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i += 1) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : NaN;
}
const pc = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)} %` : '—');
const pct0 = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)} %` : '—');
const addMonths = (d: Date, m: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1));

// ── indicateurs techniques, causaux, calculés une fois par titre ──────────────
function technicalSeries(bars: Bar[]): TechnicalScoreInput[] {
  const pts = bars.map((b, i) => ({ time: i, close: b.close }));
  const at = (arr: { time: string | number; value: number }[]) => {
    const out: (number | null)[] = new Array(bars.length).fill(null);
    for (const p of arr) out[p.time as number] = p.value;
    return out;
  };
  const rsi = at(calculateRSI(pts, 14));
  const hist = at(calculateMACD(pts).histogram);
  const bb = calculateBollingerBands(pts);
  const up = at(bb.upper), lo = at(bb.lower);
  const ma20 = at(calculateSMA(pts, 20)), ma50 = at(calculateSMA(pts, 50));
  const posVols: number[] = [];
  return bars.map((b, i) => {
    // Volume relatif comme la page : dernière séance traitée / moyenne des 20 séances traitées précédentes
    let volumeRatio: number | null = null;
    if (b.volume > 0) {
      if (posVols.length >= 20) {
        const avg = posVols.slice(-20).reduce((a, c) => a + c, 0) / 20;
        volumeRatio = avg > 0 ? Math.round((b.volume / avg) * 100) : null;
      }
      posVols.push(b.volume);
    }
    const close = b.close;
    return {
      rsi: rsi[i],
      macdHistogram: hist[i],
      macdHistogramPct: hist[i] != null && close > 0 ? (hist[i]! / close) * 100 : null,
      bbPosition: up[i] != null && lo[i] != null ? computeBBPosition(close, up[i]!, lo[i]!) : null,
      priceVsMA20Pct: ma20[i] != null ? computeMADeviation(close, ma20[i]!) : null,
      priceVsMA50Pct: ma50[i] != null ? computeMADeviation(close, ma50[i]!) : null,
      volumeRatio
    };
  });
}

/** Ratios de l'exercice N recalculés au cours donné (montants en millions, titres réels). */
function pointInTimeInputs(annual: Annual[], year: number, price: number, shares: number) {
  const a = annual.find((x) => x.year === year);
  if (!a) return null;
  const prev = annual.find((x) => x.year === year - 1);
  const sharesM = shares / 1e6;
  const eps = a.net_income != null && sharesM ? a.net_income / sharesM : a.eps;
  const bvps = a.total_capitaux_propres != null && a.total_capitaux_propres > 0 && sharesM ? a.total_capitaux_propres / sharesM : null;
  const growthOf = (cur: number | null, old: number | null | undefined, stored: number | null) =>
    cur != null && old != null && old > 0 ? (cur / old - 1) * 100 : stored;
  const fund: FundamentalScoreInput = {
    peRatio: eps != null && eps !== 0 ? price / eps : null,
    pbRatio: bvps ? price / bvps : null,
    roe: a.net_income != null && bvps ? (a.net_income / a.total_capitaux_propres!) * 100 : null,
    profitMargin: a.net_income != null && a.revenue ? (a.net_income / a.revenue) * 100 : null,
    dividendYield: a.dividend != null && a.dividend >= 0 && a.dividend < price * 0.3 ? (a.dividend / price) * 100 : null,
    debtToEquity: a.total_dettes_financieres != null && bvps ? a.total_dettes_financieres / a.total_capitaux_propres! : null
  };
  const epsOf = (y: number) => { const r = annual.find((x) => x.year === y); return r?.net_income != null && sharesM ? r.net_income / sharesM : r?.eps ?? null; };
  const epsHist = [epsOf(year - 2), epsOf(year - 1), epsOf(year)].filter((x, i, arr) => i >= arr.findIndex((v) => v != null));
  const growth: GrowthScoreInput = {
    revenueGrowthPct: growthOf(a.revenue, prev?.revenue, a.revenue_growth),
    netIncomeGrowthPct: growthOf(a.net_income, prev?.net_income, a.net_income_growth),
    epsHistory: epsHist.length >= 2 ? epsHist : null
  };
  return { fund, growth };
}

type Obs = {
  symbol: string; date: number;
  score: Record<AnalysisMode, number>; scoreV1: Record<AnalysisMode, number>;
  tech: number | null; fund: number | null; growth: number | null;
  ret: Record<number, number | null>;
};

(async () => {
  const stocks = await prisma.stock.findMany({
    where: { is_active: true },
    select: { symbol: true, sector: true, shares_outstanding: true },
    orderBy: { symbol: 'asc' }
  });

  const bars = new Map<string, Bar[]>();
  const tech = new Map<string, TechnicalScoreInput[]>();
  const annuals = new Map<string, Annual[]>();
  for (const s of stocks) {
    const h = await adjustHistoryRows(
      await prisma.stockHistory.findMany({
        where: { stock_ticker: s.symbol },
        orderBy: { date: 'asc' },
        select: { stock_ticker: true, date: true, close: true, volume: true }
      })
    );
    const b = h.filter((r) => r.close > 0).map((r) => ({ t: r.date.getTime(), close: r.close, volume: r.volume }));
    bars.set(s.symbol, b);
    tech.set(s.symbol, technicalSeries(b));
    annuals.set(s.symbol, (await prisma.annualFinancials.findMany({ where: { stock_ticker: s.symbol }, orderBy: { year: 'asc' } })) as Annual[]);
  }
  const shares = new Map(stocks.map((s) => [s.symbol, s.shares_outstanding ?? 0]));

  /** Dernière séance strictement avant t (indice), si elle date de moins de `maxAge` jours. */
  const lastBefore = (b: Bar[], t: number, maxAge = 10) => {
    let lo = 0, hi = b.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t < t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans >= 0 && t - b[ans].t <= maxAge * DAY ? ans : -1;
  };
  const firstFrom = (b: Bar[], t: number, maxAge = 15) => {
    let lo = 0, hi = b.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t >= t) { ans = m; hi = m - 1; } else lo = m + 1; }
    return ans >= 0 && b[ans].t - t <= maxAge * DAY ? ans : -1;
  };

  // ═════════════════════════ 1. CLASSEMENT ACTUEL ═════════════════════════
  const fundRows = await prisma.stockFundamental.findMany();
  const fundBy = new Map(fundRows.map((f) => [f.stock_ticker, f]));
  const live: { symbol: string; scores: Record<AnalysisMode, number>; zone: string; t: number | null; f: number | null; g: number | null; notes: string; rel: number }[] = [];
  for (const s of stocks) {
    const b = bars.get(s.symbol)!;
    if (b.length < 30) continue;
    const f = fundBy.get(s.symbol);
    const v = await getValuationScore(s.symbol);
    const notes = v.available ? v.scores : null;
    const fund: FundamentalScoreInput = {
      peRatio: f?.pe_ratio ?? null, pbRatio: f?.pb_ratio ?? null, roe: f?.roe ?? null,
      profitMargin: f?.profit_margin ?? null, dividendYield: f?.dividend_yield ?? null, debtToEquity: f?.debt_to_equity ?? null,
      dcfScore: notes?.dcf ?? null, ddmScore: notes?.ddm ?? null, multiplesScore: notes?.multiples ?? null
    };
    const an = [...annuals.get(s.symbol)!].sort((x, y) => y.year - x.year);
    const epsHist = an.slice(0, 3).reverse().map((x) => x.eps ?? null);
    const growth: GrowthScoreInput = an.length
      ? { revenueGrowthPct: an[0].revenue_growth ?? null, netIncomeGrowthPct: an[0].net_income_growth ?? null, epsHistory: epsHist.length >= 2 ? epsHist : null }
      : {};
    const ti = tech.get(s.symbol)![b.length - 1];
    const scores = {} as Record<AnalysisMode, number>;
    const res = calculateSignalScore(ti, fund, growth, 'balanced');
    for (const m of MODES) scores[m] = calculateSignalScore(ti, fund, growth, m).score;
    live.push({
      symbol: s.symbol, scores, zone: res.zone,
      t: res.subScores.technical, f: res.subScores.fundamental, g: res.subScores.growth,
      notes: notes ? [notes.dcf, notes.ddm, notes.multiples].map((x) => x ?? '—').join('/') : '—',
      rel: res.reliability.coefficient
    });
  }
  const lastDate = new Date(Math.max(...[...bars.values()].map((b) => (b.length ? b[b.length - 1].t : 0))));
  console.log(`\n1. CLASSEMENT ACTUEL (séance du ${lastDate.toISOString().slice(0, 10)}, mode Équilibré, comme la page)`);
  console.log('   Rang Titre  Score  Zone           Tech  Fond  Croiss  Notes DCF/DDM/Mult  Fiab.  Investisseur  Dividendes  Trader');
  live.sort((a, b) => b.scores.balanced - a.scores.balanced);
  live.forEach((r, i) => {
    if (i >= 15) return;
    console.log(`   ${String(i + 1).padStart(3)}  ${r.symbol.padEnd(6)} ${String(r.scores.balanced).padStart(4)}   ${r.zone.padEnd(14)} ${String(r.t ?? '—').padStart(4)}  ${String(r.f ?? '—').padStart(4)}  ${String(r.g ?? '—').padStart(5)}   ${r.notes.padEnd(18)} ${r.rel.toFixed(2)}   ${String(r.scores.investor).padStart(8)}   ${String(r.scores.dividend).padStart(8)}   ${String(r.scores.trader).padStart(6)}`);
  });
  const zoneCount = live.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.zone]: (acc[r.zone] ?? 0) + 1 }), {});
  console.log('   Répartition : ' + Object.entries(zoneCount).map(([k, v]) => `${k} ${v}`).join(' · '));
  for (const m of ['investor', 'dividend'] as AnalysisMode[]) {
    const top = [...live].sort((a, b) => b.scores[m] - a.scores[m]).slice(0, 8);
    console.log(`   Top 8 ${MODE_FR[m]} : ` + top.map((r) => `${r.symbol} ${r.scores[m]}`).join(' · '));
  }

  // ═════════════════════════ 2. BACKTEST ═════════════════════════
  // Valorisations rejouées au 1er mai N+1 (comme backtestAutoValuations.ts)
  const inputs = new Map<string, NonNullable<Awaited<ReturnType<typeof getAutoValuationInputs>>>>();
  for (const s of stocks) { const i = await getAutoValuationInputs(s.symbol); if (i) inputs.set(s.symbol, i); }
  const valuations = new Map<string, { dcf: number | null; ddm: number | null; multiples: number | null }>(); // clé `${symbol}:${N}`
  for (let year = 2020; year <= 2025; year += 1) {
    const at = Date.UTC(year + 1, 4, 1);
    const p0 = new Map<string, number>();
    for (const s of stocks) { const b = bars.get(s.symbol)!; const i = firstFrom(b, at, 45); if (i >= 0) p0.set(s.symbol, b[i].close); }
    const peers = stocks.filter((s) => s.sector === FINANCIAL_SECTOR && p0.has(s.symbol)).map((s) => {
      const a = (inputs.get(s.symbol)?.input.annual as any[] | undefined)?.find((x) => x.year === year);
      const sharesM = (s.shares_outstanding ?? 0) / 1e6;
      const price = p0.get(s.symbol)!;
      const eps = a?.netIncome != null && sharesM ? a.netIncome / sharesM : null;
      const bv = a?.equity != null && sharesM ? a.equity / sharesM : null;
      return { symbol: s.symbol, pe: eps && eps > 0 ? price / eps : null, pb: bv && bv > 0 ? price / bv : null, roe: a?.netIncome != null && a?.equity > 0 ? (a.netIncome / a.equity) * 100 : null };
    });
    for (const s of stocks) {
      const base = inputs.get(s.symbol); const price = p0.get(s.symbol);
      if (!base || !price) continue;
      const annual = (base.input.annual as any[]).filter((a) => a.year <= year);
      const statements = (base.input.statements as any[]).filter((st) => st.period === 'FY' && st.year <= year);
      const fy = new Set([...annual.map((a) => a.year), ...statements.map((st) => st.year)]);
      if (!fy.has(year) || fy.size < 3) continue;
      try {
        const v = buildAutoValuation({ ...(base.input as unknown as AutoValuationInput), statements, annual, price, peers, asOfYear: year + 1 });
        valuations.set(`${s.symbol}:${year}`, { dcf: v.values.dcf, ddm: v.values.ddm, multiples: v.values.multiples });
      } catch { /* non calculable */ }
    }
  }

  const dates: Date[] = [];
  for (let d = new Date(Date.UTC(2021, 4, 1)); d <= lastDate; d = addMonths(d, 1)) dates.push(d);
  const obs: Obs[] = [];
  for (const D of dates) {
    const T = D.getTime();
    const fy = D.getUTCMonth() >= 4 ? D.getUTCFullYear() - 1 : D.getUTCFullYear() - 2; // dernier exercice publié
    // 1er passage : cours, entrées et potentiels ; 2e passage : notes relatives à la médiane du jour
    const pre: { symbol: string; price: number; idx: number; fund: FundamentalScoreInput; growth: GrowthScoreInput; up: { dcf: number | null; ddm: number | null; multiples: number | null } }[] = [];
    for (const s of stocks) {
      const b = bars.get(s.symbol)!;
      const i = lastBefore(b, T);
      if (i < 60) continue;
      const price = b[i].close;
      const pit = pointInTimeInputs(annuals.get(s.symbol)!, fy, price, shares.get(s.symbol)!) ?? { fund: {}, growth: {} };
      const val = valuations.get(`${s.symbol}:${fy}`);
      const u = (x: number | null | undefined) => (x != null && x > 0 ? x / price - 1 : null);
      pre.push({ symbol: s.symbol, price, idx: i, fund: pit.fund, growth: pit.growth, up: { dcf: u(val?.dcf), ddm: u(val?.ddm), multiples: u(val?.multiples) } });
    }
    const med = (k: 'dcf' | 'ddm' | 'multiples') => { const xs = pre.map((p) => p.up[k]).filter((x): x is number => x != null); return xs.length >= 3 ? median(xs) : null; };
    const M = { dcf: med('dcf'), ddm: med('ddm'), multiples: med('multiples') };
    for (const p of pre) {
      const b = bars.get(p.symbol)!;
      const ti = tech.get(p.symbol)![p.idx];
      const fundV2: FundamentalScoreInput = {
        ...p.fund,
        dcfScore: relativeValuationScore(p.up.dcf, M.dcf),
        ddmScore: relativeValuationScore(p.up.ddm, M.ddm),
        multiplesScore: relativeValuationScore(p.up.multiples, M.multiples)
      };
      const score = {} as Record<AnalysisMode, number>, scoreV1 = {} as Record<AnalysisMode, number>;
      for (const m of MODES) {
        score[m] = calculateSignalScore(ti, fundV2, p.growth, m).score;
        scoreV1[m] = calculateSignalScore(ti, p.fund, p.growth, m).score;
      }
      const r = calculateSignalScore(ti, fundV2, p.growth, 'balanced');
      // Achat à la première séance du mois, revente à la première séance du mois + h
      const e = firstFrom(b, T);
      const ret: Record<number, number | null> = {};
      for (const h of HORIZONS) {
        ret[h] = null;
        if (e < 0) continue;
        const x = firstFrom(b, addMonths(D, h).getTime());
        if (x < 0 || x <= e) continue;
        let div = 0;
        for (let y = new Date(b[e].t).getUTCFullYear(); y <= new Date(b[x].t).getUTCFullYear(); y += 1) {
          const pay = Date.UTC(y, 6, 1);
          if (pay > b[e].t && pay <= b[x].t) {
            const dps = annuals.get(p.symbol)!.find((a) => a.year === y - 1)?.dividend ?? 0;
            if (dps > 0 && dps < b[e].close * 0.3) div += dps;
          }
        }
        ret[h] = (b[x].close + div) / b[e].close - 1;
      }
      obs.push({ symbol: p.symbol, date: T, score, scoreV1, tech: r.subScores.technical, fund: r.subScores.fundamental, growth: r.subScores.growth, ret });
    }
  }

  // Marché : titre médian (pour l'excès) et moyenne équipondérée (pour le portefeuille), par date et horizon
  const byDate = new Map<number, Obs[]>();
  for (const o of obs) byDate.set(o.date, [...(byDate.get(o.date) ?? []), o]);
  const mktMed = new Map<string, number>(), mktMean = new Map<string, number>();
  for (const [d, O] of byDate) for (const h of HORIZONS) {
    const xs = O.map((o) => o.ret[h]).filter((x): x is number => x != null);
    if (xs.length >= 8) { mktMed.set(`${d}:${h}`, median(xs)); mktMean.set(`${d}:${h}`, mean(xs)); }
  }
  const excess = (o: Obs, h: number) => { const m = mktMed.get(`${o.date}:${h}`); return o.ret[h] != null && m != null ? o.ret[h]! - m : null; };

  console.log(`\n2. BACKTEST — ${dates.length} dates mensuelles (${dates[0].toISOString().slice(0, 7)} → ${dates[dates.length - 1].toISOString().slice(0, 7)}), ${obs.length} observations titre × mois`);

  const ZONES: [string, (s: number) => boolean][] = [
    ['Achat Fort (≥75)', (s) => s >= 75],
    ['Signal Achat (60-74)', (s) => s >= 60 && s < 75],
    ['Neutre (41-59)', (s) => s > 40 && s < 60],
    ['Vente (≤40)', (s) => s <= 40]
  ];
  const zoneTable = (label: string, key: (o: Obs) => number) => {
    console.log(`\n   ${label}`);
    console.log('   Zone                   Signaux  Épisodes | ' + HORIZONS.map((h) => `${h} m : gagnant / bat marché / excès méd.`.padEnd(36)).join(''));
    for (const [z, inZone] of ZONES) {
      const O = obs.filter((o) => inZone(key(o)));
      // épisode : le titre entre dans la zone (il n'y était pas le mois précédent)
      const episodes = O.filter((o) => { const prev = obs.find((p) => p.symbol === o.symbol && p.date === addMonths(new Date(o.date), -1).getTime()); return !prev || !inZone(key(prev)); }).length;
      const cells = HORIZONS.map((h) => {
        const R = O.filter((o) => o.ret[h] != null);
        if (R.length < 5) return '—'.padEnd(36);
        const win = R.filter((o) => o.ret[h]! > 0).length / R.length;
        const ex = R.map((o) => excess(o, h)).filter((x): x is number => x != null);
        const beat = ex.filter((x) => x > 0).length / ex.length;
        return `${pct0(win).padStart(5)} / ${pct0(beat).padStart(5)} / ${pc(median(ex)).padStart(8)} (${R.length})`.padEnd(36);
      });
      console.log(`   ${z.padEnd(22)} ${String(O.length).padStart(6)}  ${String(episodes).padStart(7)}  | ${cells.join('')}`);
    }
    const allR = obs.filter((o) => o.ret[12] != null);
    console.log(`   (Tous titres, 12 m : ${pct0(allR.filter((o) => o.ret[12]! > 0).length / allR.length)} gagnants — c'est la base de comparaison.)`);
  };
  zoneTable('2a. Score Équilibré actuel (avec DCF/DDM)', (o) => o.score.balanced);
  zoneTable('2b. Score Investisseur (avec DCF/DDM)', (o) => o.score.investor);
  zoneTable('2c. Score Équilibré SANS les notes de valorisation (ancien score)', (o) => o.scoreV1.balanced);

  // Bonnes affaires : signaux d'achat (≥ 60) suivis 12 mois
  console.log('\n3. « BONNES AFFAIRES » — chaque nouveau signal d\'achat (score ≥ 60, titre absent de la zone le mois précédent), suivi 12 mois');
  for (const [label, key] of [['Équilibré', (o: Obs) => o.score.balanced], ['Investisseur', (o: Obs) => o.score.investor], ['Dividendes', (o: Obs) => o.score.dividend], ['Trader', (o: Obs) => o.score.trader], ['Équilibré sans valo', (o: Obs) => o.scoreV1.balanced]] as [string, (o: Obs) => number][]) {
    const entries = obs.filter((o) => {
      if (key(o) < 60 || o.ret[12] == null) return false;
      const prev = obs.find((p) => p.symbol === o.symbol && p.date === addMonths(new Date(o.date), -1).getTime());
      return !prev || key(prev) < 60;
    });
    if (!entries.length) { console.log(`   ${label.padEnd(20)} aucun signal`); continue; }
    const r = entries.map((o) => o.ret[12]!);
    const ex = entries.map((o) => excess(o, 12)).filter((x): x is number => x != null);
    const good = r.filter((x) => x > 0.1).length, pos = r.filter((x) => x > 0).length, bad = r.filter((x) => x < -0.1).length;
    console.log(`   ${label.padEnd(20)} ${String(entries.length).padStart(4)} signaux : ${pos} gagnants (${pct0(pos / r.length)}), dont ${good} à plus de +10 % · ${bad} pertes de plus de 10 % · ${pct0(ex.filter((x) => x > 0).length / ex.length)} battent le titre médian · perf. médiane ${pc(median(r))}, excès médian ${pc(median(ex))}`);
  }

  // Pouvoir prédictif (corrélation de rangs mensuelle score / excès suivant)
  console.log('\n4. POUVOIR PRÉDICTIF — corrélation de rangs (Spearman) entre le score du mois et la performance relative suivante');
  console.log('   (moyenne des corrélations mensuelles ; t = moyenne / écart-type × √mois ; |t| > 2 ≈ significatif)');
  const ic = (key: (o: Obs) => number | null, h: number) => {
    const xs: number[] = [];
    for (const [, O] of byDate) {
      const P = O.filter((o) => key(o) != null && excess(o, h) != null);
      const c = spearman(P.map((o) => key(o)!), P.map((o) => excess(o, h)!));
      if (Number.isFinite(c)) xs.push(c);
    }
    return { m: mean(xs), t: (mean(xs) / sd(xs)) * Math.sqrt(xs.length), n: xs.length };
  };
  console.log('   Signal                          ' + HORIZONS.map((h) => `${h} m`.padStart(16)).join(''));
  for (const [label, key] of [
    ['Score Équilibré', (o: Obs) => o.score.balanced], ['Score Investisseur', (o: Obs) => o.score.investor],
    ['Score Dividendes', (o: Obs) => o.score.dividend], ['Score Trader', (o: Obs) => o.score.trader],
    ['Équilibré sans valo', (o: Obs) => o.scoreV1.balanced],
    ['Pilier technique', (o: Obs) => o.tech], ['Pilier fondamental', (o: Obs) => o.fund], ['Pilier croissance', (o: Obs) => o.growth]
  ] as [string, (o: Obs) => number | null][]) {
    console.log(`   ${label.padEnd(30)} ` + HORIZONS.map((h) => { const r = ic(key, h); return `${r.m >= 0 ? '+' : ''}${r.m.toFixed(3)} (t ${r.t.toFixed(1)})`.padStart(16); }).join(''));
  }

  // Portefeuille : chaque mois, les K meilleurs scores, équipondérés, revus tous les mois
  console.log(`\n5. PORTEFEUILLE — chaque mois on achète les K meilleurs scores (équipondérés), revus le mois suivant ; frais ${COST_PER_SIDE * 100} % par sens`);
  const sim = (key: (o: Obs) => number, K: number, minScore = 0, every = 1) => {
    let nav = 1, navGross = 1, peak = 1, dd = 0, beat = 0, n = 0, held = new Set<string>();
    let mkt = 1, mPeak = 1, mDd = 0;
    for (const [d, O] of [...byDate].sort((a, b) => a[0] - b[0])) {
      const m = mktMean.get(`${d}:1`);
      if (m == null) continue;
      // Revue tous les `every` mois ; entre deux revues on garde les mêmes titres
      const keep = n % every !== 0;
      const cands = keep
        ? O.filter((o) => held.has(o.symbol) && o.ret[1] != null)
        : O.filter((o) => o.ret[1] != null && key(o) >= minScore).sort((a, b) => key(b) - key(a)).slice(0, K);
      const r = cands.length ? mean(cands.map((o) => o.ret[1]!)) * (cands.length / K) : 0; // part non investie en liquidités
      const next = keep ? held : new Set(cands.map((o) => o.symbol));
      const changed = [...next].filter((s) => !held.has(s)).length + [...held].filter((s) => !next.has(s)).length;
      const turnover = changed / K; // somme des achats et ventes, en part du portefeuille
      held = next;
      navGross *= 1 + r;
      nav *= (1 + r) * (1 - turnover * COST_PER_SIDE);
      mkt *= 1 + m;
      mPeak = Math.max(mPeak, mkt); mDd = Math.min(mDd, mkt / mPeak - 1);
      peak = Math.max(peak, nav); dd = Math.min(dd, nav / peak - 1);
      if (r > m) beat += 1;
      n += 1;
    }
    const yrs = n / 12;
    return { nav, navGross, mkt, cagr: nav ** (1 / yrs) - 1, mktCagr: mkt ** (1 / yrs) - 1, dd, mDd, beat: beat / n, n };
  };
  const mk = sim(() => 0, 1000);
  console.log(`   Marché équipondéré (tous les titres) : ${pc(mk.mkt - 1)} au total, ${pc(mk.mktCagr)} par an sur ${mk.n} mois, baisse maximale ${pc(mk.mDd)} (sans frais : un fonds indiciel en a peu)`);
  console.log('   Stratégie                                   Total net   Par an   Total brut   Max. baisse   Mois > marché');
  for (const [label, key, K, min, every] of [
    ['Top 5 Équilibré', (o: Obs) => o.score.balanced, 5, 0],
    ['Top 10 Équilibré', (o: Obs) => o.score.balanced, 10, 0],
    ['Top 5 Investisseur', (o: Obs) => o.score.investor, 5, 0],
    ['Top 10 Investisseur', (o: Obs) => o.score.investor, 10, 0],
    ['Top 10 Investisseur, revu chaque trimestre', (o: Obs) => o.score.investor, 10, 0, 3],
    ['Top 10 Investisseur, revu chaque semestre', (o: Obs) => o.score.investor, 10, 0, 6],
    ['Top 5 Dividendes', (o: Obs) => o.score.dividend, 5, 0],
    ['Top 10 Dividendes, revu chaque trimestre', (o: Obs) => o.score.dividend, 10, 0, 3],
    ['Top 5 Trader', (o: Obs) => o.score.trader, 5, 0],
    ['Signaux ≥ 60 Équilibré (max 10, sinon cash)', (o: Obs) => o.score.balanced, 10, 60],
    ['Top 5 Équilibré sans valo', (o: Obs) => o.scoreV1.balanced, 5, 0],
    ['Top 5 pilier fondamental seul', (o: Obs) => o.fund ?? 0, 5, 0],
    ['Top 5 pilier technique seul', (o: Obs) => o.tech ?? 0, 5, 0],
    ['Top 10 pilier fondamental, revu chaque trimestre', (o: Obs) => o.fund ?? 0, 10, 0, 3]
  ] as [string, (o: Obs) => number, number, number, number?][]) {
    const r = sim(key, K, min, every ?? 1);
    console.log(`   ${label.padEnd(44)} ${pc(r.nav - 1).padStart(9)} ${pc(r.cagr).padStart(9)} ${pc(r.navGross - 1).padStart(11)} ${pc(r.dd).padStart(12)} ${pct0(r.beat).padStart(12)}`);
  }

  // Résultats par année (score Équilibré, 12 m)
  console.log('\n6. PAR ANNÉE D\'ENTRÉE — score Équilibré ≥ 60 contre le reste, performance à 12 mois (médiane)');
  for (let y = 2021; y <= lastDate.getUTCFullYear(); y += 1) {
    const O = obs.filter((o) => new Date(o.date).getUTCFullYear() === y && o.ret[12] != null);
    if (O.length < 10) continue;
    const buy = O.filter((o) => o.score.balanced >= 60), rest = O.filter((o) => o.score.balanced < 60);
    console.log(`   ${y} : achat ${pc(median(buy.map((o) => o.ret[12]!)))} (${buy.length}) · reste ${pc(median(rest.map((o) => o.ret[12]!)))} (${rest.length})`);
  }

  await prisma.$disconnect();
})();
