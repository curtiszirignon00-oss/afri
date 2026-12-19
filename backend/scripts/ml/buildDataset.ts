/**
 * Table d'entraînement « point-in-time » (étape 0 du modèle) — lecture seule de la base.
 *
 *   npx tsx scripts/ml/buildDataset.ts            → ml/data/dataset_weekly.csv + dictionnaire + rapport
 *
 * Une ligne par titre et par semaine (dernière séance de la semaine, depuis 2015). Chaque variable
 * n'utilise que ce qui était PUBLIC à cette date :
 *   - cours ajustés jusqu'à la séance t ;
 *   - états financiers dont la date de publication (FinancialPublication, sinon fin de période +
 *     90e centile du délai observé) est ≤ t ;
 *   - valorisations rejouées à la date de publication de chaque exercice ;
 *   - indices reconstruits (calcul causal).
 * Cibles : rendement total (cours + dividendes détachés) de la séance t+1 à t+1+13 / 26 semaines,
 * brut et relatif au titre médian et à l'indice reconstruit.
 * Contrôles d'antériorité : (1) chaque ligne garde la date de la dernière donnée comptable utilisée,
 * vérifiée ≤ t ; (2) pour un échantillon de lignes, les variables de cours sont recalculées sur un
 * historique TRONQUÉ à t et doivent être identiques.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { buildIndices, DAY, keyToTime, loadAvailability, loadBars, loadDividends, withRetry, type Bar } from './lib';
import { FINANCIAL_SECTOR, getAutoValuationInputs, relativeValuationScore } from '../../src/services/valuationAuto.service';
import { buildAutoValuation, type AutoValuationInput } from '../../../afribourse/src/lib/valuation/auto';
import { calculateSignalScore, computeBBPosition, computeMADeviation, type FundamentalScoreInput, type GrowthScoreInput, type TechnicalScoreInput } from '../../../afribourse/src/utils/signalScore';
import { calculateRSI, calculateMACD, calculateSMA, calculateBollingerBands } from '../../../afribourse/src/utils/indicators';

const OUT_DIR = path.join(__dirname, '..', '..', 'ml', 'data');
const START = '2015-01-01';
const H = { h13: 13 * 7 * DAY, h26: 26 * 7 * DAY };
const PERIOD_ORDER: Record<string, number> = { T1: 1, S1: 2, M9: 3, FY: 4 };

type St = Record<string, any> & { stock_ticker: string; year: number; period: string; avail: number; availReal: boolean };

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const div = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && b !== 0 ? a / b : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const std = (xs: number[]) => { if (xs.length < 2) return null; const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };

/** Variables techniques à l'indice i, calculées sur une série (complète ou tronquée). */
function techAt(b: Bar[], i: number, cache?: Map<string, (number | null)[]>) {
  const series = (name: string, f: () => (number | null)[]) => {
    if (cache) { if (!cache.has(name)) cache.set(name, f()); return cache.get(name)!; }
    return f();
  };
  let ptsCache: { time: number; close: number }[] | null = null;
  const ptsOf = () => (ptsCache ??= b.map((x, k) => ({ time: k, close: x.close })));
  const at = (arr: { time: string | number; value: number }[]) => { const o: (number | null)[] = new Array(b.length).fill(null); for (const p of arr) o[p.time as number] = p.value; return o; };
  const rsi = series('rsi', () => at(calculateRSI(ptsOf(), 14)));
  const hist = series('macd', () => at(calculateMACD(ptsOf()).histogram));
  const bb = cache?.get('bbu') ? null : calculateBollingerBands(ptsOf());
  const up = series('bbu', () => at(bb!.upper)), lo = series('bbl', () => at(bb!.lower));
  const ma20 = series('ma20', () => at(calculateSMA(ptsOf(), 20))), ma50 = series('ma50', () => at(calculateSMA(ptsOf(), 50))), ma200 = series('ma200', () => at(calculateSMA(ptsOf(), 200)));
  const c = b[i].close;
  return {
    rsi14: rsi[i], macd_hist_pct: hist[i] != null ? (hist[i]! / c) * 100 : null,
    bb_pos: up[i] != null && lo[i] != null ? computeBBPosition(c, up[i]!, lo[i]!) : null,
    ma20_dev: ma20[i] != null ? computeMADeviation(c, ma20[i]!) : null,
    ma50_dev: ma50[i] != null ? computeMADeviation(c, ma50[i]!) : null,
    ma200_dev: ma200[i] != null ? computeMADeviation(c, ma200[i]!) : null
  };
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('Chargement…');
  const [{ stocks, bars }, dividends, avail] = [await loadBars(), await withRetry('dividendes', loadDividends), await withRetry('publications', loadAvailability)] as const;
  const { indices } = buildIndices(stocks, bars);
  const mkt = indices.find((x) => x.code === 'MARKET_CAP')!;
  const mktIdx = new Map(mkt.days.map((d, i) => [d, i]));
  const mktT = mkt.days.map(keyToTime);
  /** Dernière séance de l'indice ≤ t (-1 si aucune). */
  const mLE = (t: number) => { let lo = 0, hi = mktT.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (mktT[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
  const sectorIx = new Map(indices.filter((x) => x.code.startsWith('SECTOR:')).map((x) => [x.code.slice(7), x]));
  const meta = new Map(stocks.map((s) => [s.symbol, s]));

  // États avec leur date de disponibilité
  const raw = await withRetry('états', () => prisma.financialStatement.findMany());
  const annual = await withRetry('table annuelle', () => prisma.annualFinancials.findMany());
  let fallbackCount = 0;
  const statements = new Map<string, St[]>();
  for (const r of raw) {
    const a = avail.availableAt(r.stock_ticker, r.year, r.period);
    if (!a.real) fallbackCount += 1;
    const list = statements.get(r.stock_ticker) ?? [];
    list.push({ ...(r as any), avail: a.t, availReal: a.real });
    statements.set(r.stock_ticker, list);
  }
  const annualBy = new Map<string, any>(annual.map((a) => [`${a.stock_ticker}|${a.year}`, a]));
  console.log(`${raw.length} états (${fallbackCount} datés par défaut : fin de période + p90 du délai), ${annual.length} lignes annuelles, ${[...dividends.values()].reduce((a, b) => a + b.length, 0)} dividendes`);

  // Valorisations rejouées à la publication de chaque exercice (valeurs par action figées jusqu'au suivant)
  console.log('Valorisations rejouées…');
  const valuations = new Map<string, { from: number; dcf: number | null; ddm: number | null; multiples: number | null }[]>();
  const inputs = new Map<string, any>();
  for (const s of stocks) { try { const i = await withRetry(`valorisation ${s.symbol}`, () => getAutoValuationInputs(s.symbol), 4); if (i) inputs.set(s.symbol, i); } catch { console.log(`  ${s.symbol} : entrées de valorisation indisponibles`); } }
  const priceOn = (symbol: string, t: number) => { const b = bars.get(symbol); if (!b) return null; let lo = 0, hi = b.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 && t - b[ans].t < 15 * DAY ? b[ans].close : null; };
  for (const s of stocks) {
    const base = inputs.get(s.symbol);
    const sts = statements.get(s.symbol) ?? [];
    if (!base) continue;
    const list: { from: number; dcf: number | null; ddm: number | null; multiples: number | null }[] = [];
    for (let year = 2016; year <= 2025; year += 1) {
      const fyAvail = avail.availableAt(s.symbol, year, 'FY').t;
      const price = priceOn(s.symbol, fyAvail);
      if (!price || fyAvail > Date.now()) continue;
      const visible = sts.filter((x) => x.avail <= fyAvail);
      const stIn = (base.input.statements as any[]).filter((x) => visible.some((v) => v.year === x.year && v.period === x.period));
      const anIn = (base.input.annual as any[]).filter((a) => a.year <= year);
      const fy = new Set([...anIn.map((a) => a.year), ...stIn.filter((x) => x.period === 'FY').map((x) => x.year)]);
      if (!fy.has(year) || fy.size < 3) continue;
      const peers = stocks.filter((p) => p.sector === FINANCIAL_SECTOR && p.shares).map((p) => {
        const a = (inputs.get(p.symbol)?.input.annual as any[] | undefined)?.filter((x) => avail.availableAt(p.symbol, x.year, 'FY').t <= fyAvail).sort((x, y) => y.year - x.year)[0];
        const pr = priceOn(p.symbol, fyAvail); const sm = p.shares! / 1e6;
        const eps = a?.netIncome != null ? a.netIncome / sm : null, bv = a?.equity != null ? a.equity / sm : null;
        return { symbol: p.symbol, pe: pr && eps && eps > 0 ? pr / eps : null, pb: pr && bv && bv > 0 ? pr / bv : null, roe: a?.netIncome != null && a?.equity > 0 ? (a.netIncome / a.equity) * 100 : null };
      }).filter((p) => p.pe != null || p.pb != null);
      try {
        const v = buildAutoValuation({ ...(base.input as unknown as AutoValuationInput), statements: stIn, annual: anIn, price, peers, asOfYear: year + 1 });
        list.push({ from: fyAvail, dcf: v.values.dcf, ddm: v.values.ddm, multiples: v.values.multiples });
      } catch { /* non calculable */ }
    }
    valuations.set(s.symbol, list);
  }

  // Dates d'échantillonnage : dernière séance de chaque semaine
  const weekKey = (t: number) => Math.floor((t / DAY + 3) / 7);
  const sampleDays: string[] = [];
  for (let i = 0; i < mkt.days.length; i += 1) {
    const d = mkt.days[i];
    if (d < START) continue;
    const next = mkt.days[i + 1];
    if (!next || weekKey(keyToTime(next)) !== weekKey(keyToTime(d))) sampleDays.push(d);
  }

  type Row = Record<string, string | number | null>;
  const rows: Row[] = [];
  const techCache = new Map<string, Map<string, (number | null)[]>>();
  const idxOf = (b: Bar[], t: number) => { let lo = 0, hi = b.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; };
  const firstAfter = (b: Bar[], t: number) => { let lo = 0, hi = b.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t > t) { ans = m; hi = m - 1; } else lo = m + 1; } return ans; };
  // Dividende supérieur à 25 % du cours au détachement : montant non ajusté ou erroné (SDSC 2016-2017), écarté
  const rejectedDividends: string[] = [];
  for (const [sym, list] of dividends) {
    dividends.set(sym, list.filter((d) => {
      const p = priceOn(sym, d.t);
      // Gardé si ≤ 25 % du cours, ou si le cours a baissé d'autant au détachement (dividende exceptionnel réel)
      const bb = bars.get(sym) ?? [];
      const k = bb.findIndex((x) => x.t >= d.t);
      const drop = k > 0 ? bb[k - 1].close - bb[k].close : 0;
      const ok = !p || d.amount <= 0.25 * p || (drop > 0 && Math.abs(drop / d.amount - 1) < 0.35);
      if (!ok) rejectedDividends.push(`${sym} ${new Date(d.t).toISOString().slice(0, 10)} ${Math.round(d.amount)} F (cours ${Math.round(p!)})`);
      return ok;
    }));
  }
  const divBetween = (sym: string, t0: number, t1: number) => (dividends.get(sym) ?? []).filter((d) => d.t > t0 && d.t <= t1).reduce((a, d) => a + d.amount, 0);
  let leakViolations = 0;

  console.log(`${sampleDays.length} semaines × ${bars.size} titres…`);
  for (const day of sampleDays) {
    const t = keyToTime(day);
    const mi = mktIdx.get(day)!;
    const dayRows: Row[] = [];
    for (const s of stocks) {
      const b = bars.get(s.symbol);
      if (!b) continue;
      const i = idxOf(b, t);
      if (i < 60 || t - b[i].t > 10 * DAY) continue; // historique trop court ou titre suspendu
      const price = b[i].close;
      if (!techCache.has(s.symbol)) techCache.set(s.symbol, new Map());
      const tech = techAt(b, i, techCache.get(s.symbol));

      // Rendements passés, volatilité, liquidité (séances ≤ t)
      const back = (days: number) => { const j = idxOf(b, t - days * DAY); return j >= 0 && j < i ? price / b[j].close - 1 : null; };
      const win = (days: number) => b.slice(Math.max(0, idxOf(b, t - days * DAY) + 1), i + 1);
      const w13 = win(91), w52 = win(365);
      const dr = w13.slice(1).map((x, k) => x.close / w13[k].close - 1);
      const hi52 = Math.max(...w52.map((x) => x.close));
      // Bêta 52 semaines contre l'indice reconstruit (rendements hebdomadaires)
      const weekly: [number, number][] = [];
      for (let k = 52; k >= 1; k -= 1) {
        const ta = t - k * 7 * DAY, tb = t - (k - 1) * 7 * DAY;
        const ja = idxOf(b, ta), jb = idxOf(b, tb), ma = mLE(ta), mb = mLE(tb);
        if (ja >= 0 && jb > ja && ma >= 0 && mb > ma) weekly.push([b[jb].close / b[ja].close - 1, mkt.value[mb] / mkt.value[ma] - 1]);
      }
      let beta: number | null = null;
      if (weekly.length >= 26) { const mx = weekly.reduce((a, x) => a + x[1], 0) / weekly.length, my = weekly.reduce((a, x) => a + x[0], 0) / weekly.length; const cov = weekly.reduce((a, x) => a + (x[0] - my) * (x[1] - mx), 0), vr = weekly.reduce((a, x) => a + (x[1] - mx) ** 2, 0); beta = vr ? cov / vr : null; }
      const mBack = (days: number) => { const j = mLE(t - days * DAY); return j >= 0 ? mkt.value[mi] / mkt.value[j] - 1 : null; };
      const sec = s.sector ? sectorIx.get(s.sector) : undefined;
      // Indices sectoriels : même calendrier que l'indice de marché (buildIndices)
      const sBack = (days: number) => { if (!sec) return null; const j = mLE(t - days * DAY); return j >= 0 && sec.value[j] > 0 ? sec.value[mi] / sec.value[j] - 1 : null; };

      // Comptes publiés à t
      const sts = (statements.get(s.symbol) ?? []).filter((x) => x.avail <= t);
      const fyList = sts.filter((x) => x.period === 'FY').sort((a, z) => a.year - z.year);
      const lastFy = fyList[fyList.length - 1], prevFy = fyList[fyList.length - 2];
      // Table annuelle : exercice N visible à la date de publication de ses comptes
      const anVisible = annual.filter((a) => a.stock_ticker === s.symbol && avail.availableAt(s.symbol, a.year, 'FY').t <= t).sort((a, z) => a.year - z.year);
      const lastAn = anVisible[anVisible.length - 1], prevAn = anVisible[anVisible.length - 2];
      const interim = sts.filter((x) => x.period !== 'FY').sort((a, z) => a.year - z.year || PERIOD_ORDER[a.period] - PERIOD_ORDER[z.period]);
      const lastInt = interim[interim.length - 1];
      const usedAsOf = Math.max(lastFy?.avail ?? 0, lastInt?.avail ?? 0, lastAn ? avail.availableAt(s.symbol, lastAn.year, 'FY').t : 0);
      if (usedAsOf > t) leakViolations += 1;

      const sharesM = s.shares ? s.shares / 1e6 : null;
      const ni = num(lastAn?.net_income) ?? num(lastFy?.net_income);
      const eq = num(lastAn?.total_capitaux_propres) ?? num(lastFy?.equity);
      const rev = num(lastFy?.revenue) ?? num(lastAn?.revenue);
      const prevRev = num(prevFy?.revenue) ?? num(prevAn?.revenue);
      const prevNi = num(prevAn?.net_income) ?? num(prevFy?.net_income);
      const div12 = divBetween(s.symbol, t - 365 * DAY, t);
      // Arrêté intra-annuel : croissance sur la même période de l'exercice précédent
      const samePrev = lastInt ? sts.find((x) => x.year === lastInt.year - 1 && x.period === lastInt.period) : undefined;
      // Exercice implicite par la saisonnalité (clé médiane des années complètes connues à t)
      let impliedRevGrowth: number | null = null;
      if (lastInt && num(lastInt.revenue) != null && !fyList.some((f) => f.year === lastInt.year)) {
        const keys = fyList.map((f) => { const it = sts.find((x) => x.year === f.year && x.period === lastInt.period); return it && num(it.revenue) && num(f.revenue) ? it.revenue / f.revenue : null; }).filter((x): x is number => x != null && x > 0 && x < 1.2);
        const k = median(keys);
        const fyPrev = fyList.find((f) => f.year === lastInt.year - 1);
        if (k && fyPrev && num(fyPrev.revenue)) impliedRevGrowth = lastInt.revenue / k / fyPrev.revenue - 1;
      }

      // Score de confiance actuel, avec les données visibles à t
      const fund: FundamentalScoreInput = {
        peRatio: ni && sharesM ? price / (ni / sharesM) : null,
        pbRatio: eq && eq > 0 && sharesM ? price / (eq / sharesM) : null,
        roe: ni != null && eq && eq > 0 ? (ni / eq) * 100 : null,
        profitMargin: ni != null && rev ? (ni / rev) * 100 : null,
        dividendYield: div12 > 0 ? (div12 / price) * 100 : null,
        debtToEquity: num(lastFy?.financial_debt_total) != null && eq && eq > 0 ? lastFy!.financial_debt_total / eq : null
      };
      const growth: GrowthScoreInput = {
        revenueGrowthPct: rev && prevRev && prevRev > 0 ? (rev / prevRev - 1) * 100 : null,
        netIncomeGrowthPct: ni != null && prevNi && prevNi > 0 ? (ni / prevNi - 1) * 100 : null,
        epsHistory: sharesM ? anVisible.slice(-3).map((a) => (a.net_income != null ? a.net_income / sharesM : null)) : null
      };
      const posVols = b.slice(Math.max(0, i - 60), i).filter((x) => x.volume > 0).map((x) => x.volume);
      const techIn: TechnicalScoreInput = {
        rsi: tech.rsi14, macdHistogramPct: tech.macd_hist_pct, bbPosition: tech.bb_pos,
        priceVsMA20Pct: tech.ma20_dev, priceVsMA50Pct: tech.ma50_dev,
        volumeRatio: b[i].volume > 0 && posVols.length >= 20 ? Math.round((b[i].volume / (posVols.slice(-20).reduce((a, x) => a + x, 0) / 20)) * 100) : null
      };
      const score = calculateSignalScore(techIn, fund, growth, 'balanced');
      const val = (valuations.get(s.symbol) ?? []).filter((v) => v.from <= t).pop();
      const up = (x: number | null | undefined) => (x != null && x > 0 ? x / price - 1 : null);

      // Cibles : de la séance suivant t à t + horizon (rendement total)
      const e = firstAfter(b, t);
      const target = (h: number) => {
        if (e < 0) return null;
        const x = idxOf(b, b[e].t + h);
        if (x <= e || b[e].t + h > b[b.length - 1].t) return null;
        return (b[x].close + divBetween(s.symbol, b[e].t, b[x].t)) / b[e].close - 1;
      };
      const mTarget = (h: number) => {
        const a = mi + 1; if (a >= mktT.length || mktT[a] + h > mktT[mktT.length - 1]) return null;
        const z = mLE(mktT[a] + h);
        return z > a ? mkt.value[z] / mkt.value[a] - 1 : null;
      };

      const st = lastFy ?? ({} as St);
      dayRows.push({
        date: day, symbol: s.symbol, sector: s.sector, country: s.country, is_bank: s.isBank ? 1 : 0,
        price, log_mcap: s.shares ? Math.log(price * s.shares) : null,
        // cours
        ret_4w: back(28), ret_13w: back(91), ret_26w: back(182), ret_52w: back(365),
        ret_52w_ex4w: (() => { const a = back(365), c = back(28); return a != null && c != null ? (1 + a) / (1 + c) - 1 : null; })(),
        vol_13w: dr.length > 10 ? std(dr)! * Math.sqrt(252) : null,
        dd_52w: w52.length ? price / hi52 - 1 : null,
        ...tech,
        zero_vol_share_13w: w13.length ? w13.filter((x) => !(x.volume > 0)).length / w13.length : null,
        log_value_13w: w13.length ? Math.log(1 + w13.reduce((a, x) => a + x.close * x.volume, 0) / w13.length) : null,
        beta_52w: beta,
        rel_mkt_13w: (() => { const a = back(91), m = mBack(91); return a != null && m != null ? (1 + a) / (1 + m) - 1 : null; })(),
        rel_mkt_52w: (() => { const a = back(365), m = mBack(365); return a != null && m != null ? (1 + a) / (1 + m) - 1 : null; })(),
        rel_sector_13w: (() => { const a = back(91), m = sBack(91); return a != null && m != null ? (1 + a) / (1 + m) - 1 : null; })(),
        mkt_ret_13w: mBack(91), mkt_ret_52w: mBack(365),
        // comptes publiés
        fund_asof: usedAsOf ? new Date(usedAsOf).toISOString().slice(0, 10) : null,
        days_since_pub: usedAsOf ? Math.round((t - usedAsOf) / DAY) : null,
        last_fy: lastFy?.year ?? lastAn?.year ?? null,
        pe: fund.peRatio ?? null, pb: fund.pbRatio ?? null, roe: div(ni, eq), net_margin: div(ni, rev),
        op_margin: div(num(st.operating_income), num(st.revenue)), ebe_margin: div(num(st.ebe), num(st.revenue)),
        div_yield_12m: div12 > 0 ? div12 / price : 0,
        net_debt_equity: num(st.financial_debt_total) != null && eq && eq > 0 ? (st.financial_debt_total + (num(st.cash_liabilities) ?? 0) - (num(st.cash_assets) ?? 0)) / eq : null,
        rev_growth: rev && prevRev && prevRev > 0 ? rev / prevRev - 1 : null,
        ni_growth: ni != null && prevNi && prevNi > 0 ? ni / prevNi - 1 : null,
        int_period: lastInt ? PERIOD_ORDER[lastInt.period] : null,
        int_rev_yoy: lastInt && samePrev ? div(num(lastInt.revenue), num(samePrev.revenue)) != null ? lastInt.revenue / samePrev.revenue - 1 : null : null,
        int_ni_yoy: lastInt && samePrev && num(samePrev.net_income) && samePrev.net_income > 0 && num(lastInt.net_income) != null ? lastInt.net_income / samePrev.net_income - 1 : null,
        implied_rev_growth: impliedRevGrowth,
        // banques
        bank_cost_income: s.isBank ? div(num(st.general_expenses) != null ? -st.general_expenses : null, num(st.revenue)) : null,
        bank_cor_pnb: s.isBank ? div(num(st.cost_of_risk) != null ? -st.cost_of_risk : null, num(st.revenue)) : null,
        bank_ltd: s.isBank ? div(num(st.customer_loans), num(st.customer_deposits)) : null,
        // score actuel et valorisation
        score: score.score, score_tech: score.subScores.technical, score_fund: score.subScores.fundamental, score_growth: score.subScores.growth,
        up_dcf: up(val?.dcf), up_ddm: up(val?.ddm), up_mult: up(val?.multiples),
        // Valeur calculée mais négative (actif économique < dette nette) : ce n'est pas une donnée absente
        dcf_neg: val && val.dcf != null && val.dcf <= 0 ? 1 : 0, ddm_neg: val && val.ddm != null && val.ddm <= 0 ? 1 : 0,
        // cibles
        tgt_ret_13w: target(H.h13), tgt_ret_26w: target(H.h26),
        tgt_mkt_13w: mTarget(H.h13), tgt_mkt_26w: mTarget(H.h26)
      });
    }
    // Variables relatives au jour : notes de valorisation (médiane du marché), excès et rangs des cibles
    for (const [k, out] of [['up_dcf', 'note_dcf'], ['up_ddm', 'note_ddm'], ['up_mult', 'note_mult']] as const) {
      const m = median(dayRows.map((r) => r[k] as number | null).filter((x): x is number => x != null));
      for (const r of dayRows) r[out] = dayRows.filter((x) => x[k] != null).length >= 3 ? relativeValuationScore(r[k] as number | null, m) : null;
    }
    for (const h of ['13w', '26w']) {
      const xs = dayRows.map((r) => r[`tgt_ret_${h}`] as number | null).filter((x): x is number => x != null);
      const m = xs.length >= 8 ? median(xs) : null;
      const sorted = [...xs].sort((a, b) => a - b);
      for (const r of dayRows) {
        const v = r[`tgt_ret_${h}`] as number | null;
        r[`tgt_excess_${h}`] = v != null && m != null ? v - m : null;
        r[`tgt_beat_${h}`] = v != null && m != null ? (v > m ? 1 : 0) : null;
        r[`tgt_rank_${h}`] = v != null && sorted.length >= 8 ? (sorted.filter((x) => x < v).length + 0.5) / sorted.length : null;
        const mk = r[`tgt_mkt_${h}`] as number | null;
        r[`tgt_vs_index_${h}`] = v != null && mk != null ? v - mk : null;
      }
    }
    rows.push(...dayRows);
  }

  // Contrôle d'antériorité des variables de cours : recalcul sur historique tronqué à t
  let techChecked = 0, techMismatch = 0;
  const sample = rows.filter((_, k) => k % 97 === 0).slice(0, 300);
  for (const r of sample) {
    const b = bars.get(r.symbol as string)!;
    const t = keyToTime(r.date as string);
    const truncated = b.filter((x) => x.t <= t);
    const tt = techAt(truncated, truncated.length - 1);
    for (const k of ['rsi14', 'macd_hist_pct', 'bb_pos', 'ma20_dev', 'ma50_dev', 'ma200_dev'] as const) {
      techChecked += 1;
      const a = r[k] as number | null, z = tt[k];
      if ((a == null) !== (z == null) || (a != null && z != null && Math.abs(a - z) > 1e-6 * Math.max(1, Math.abs(a)))) techMismatch += 1;
    }
  }

  // Écriture
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => (v == null ? '' : typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '') : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'dataset_weekly.csv'), csv);

  const fill = (c: string) => rows.filter((r) => r[c] != null && r[c] !== '').length / rows.length;
  const report = [
    `Table d'entraînement — construite le ${new Date().toISOString().slice(0, 10)}`,
    `${rows.length} lignes, ${new Set(rows.map((r) => r.symbol)).size} titres, ${sampleDays.length} semaines (${sampleDays[0]} → ${sampleDays[sampleDays.length - 1]})`,
    `Lignes avec cible 13 s : ${rows.filter((r) => r.tgt_ret_13w != null).length} · 26 s : ${rows.filter((r) => r.tgt_ret_26w != null).length}`,
    `États datés par défaut (sans date brvm.org) : ${fallbackCount} / ${raw.length} ; délai retenu (p90, jours) : ${Object.entries(avail.lagP90).map(([k, v]) => `${k} ${Math.round(v / DAY)}`).join(', ')}`,
    `Dividendes écartés (> 25 % du cours au détachement) : ${rejectedDividends.length}${rejectedDividends.length ? ' — ' + rejectedDividends.join(' ; ') : ''}`,
    `CONTRÔLE 1 — donnée comptable postérieure à la date de la ligne : ${leakViolations} (attendu 0)`,
    `CONTRÔLE 2 — variables de cours recalculées sur historique tronqué : ${techMismatch} écart(s) sur ${techChecked} (attendu 0)`,
    '', 'Taux de remplissage :',
    ...cols.map((c) => `  ${c.padEnd(22)} ${(fill(c) * 100).toFixed(0).padStart(3)} %`)
  ].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'build-report.txt'), report);
  console.log(report.split('\n').slice(0, 6).join('\n'));
  console.log(`\nÉcrit : ${path.join(OUT_DIR, 'dataset_weekly.csv')}`);
  await prisma.$disconnect();
})();
