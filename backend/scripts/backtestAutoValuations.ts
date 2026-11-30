/**
 * Backtest de la valorisation automatique — lecture seule, aucune écriture.
 *
 *   npx tsx scripts/backtestAutoValuations.ts            → synthèse
 *   npx tsx scripts/backtestAutoValuations.ts --detail   → une ligne par titre et par année
 *
 * Pour chaque exercice N, on rejoue le moteur comme au 1er mai N+1 : seuls les comptes
 * jusqu'à N sont visibles, le cours est celui du 1er mai N+1. On mesure ensuite :
 *   1. la prévision : chiffre d'affaires et résultat net N+1 estimés contre publiés ;
 *   2. le signal : le potentiel calculé annonçait-il la performance des 12 mois suivants
 *      (cours + dividende de l'exercice N) ?
 * Deux versions sont comparées : le moteur actuel et le « témoin » sans les règles de
 * fiabilité (LEGACY_AUTO_RULES).
 *
 * Limites à garder en tête : fiches Damodaran, primes de risque et nombre de titres
 * d'aujourd'hui (pas ceux de l'époque) ; aucune publication intermédiaire rejouée ;
 * 48 titres et cinq années, donc peu de points — une tendance, pas une preuve.
 */
import prisma from '../src/config/prisma';
import { adjustHistoryRows } from '../src/services/splitAdjust.service';
import { FINANCIAL_SECTOR, getAutoValuationInputs, valuationScore } from '../src/services/valuationAuto.service';
import { buildAutoValuation, LEGACY_AUTO_RULES, type AutoValuationInput } from '../../afribourse/src/lib/valuation/auto';

const detail = process.argv.includes('--detail');
/** --ablation : coupe chaque règle de fiabilité une à une pour mesurer son apport. */
const ablation = process.argv.includes('--ablation');
const RULES = ['gearingOnMarketValue', 'betaShrink', 'capexConverges', 'minorityByShare', 'medianGuard', 'growthBreakDetection', 'robustMultiples'] as const;
const VARIANTS: [string, Record<string, unknown>][] = [
  ['actuel', {}],
  ['témoin', LEGACY_AUTO_RULES as Record<string, unknown>],
  ...(ablation ? RULES.map((r) => [`sans ${r}`, { [r]: r === 'betaShrink' ? 0 : false }] as [string, Record<string, unknown>]) : [])
];
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025];
const DAY = 86_400_000;

type Row = {
  symbol: string; year: number; variant: string; profile: string;
  upside: number | null; ret: number | null; horizonMonths: number;
  scoreDcf: number | null; scoreDdm: number | null; scoreMult: number | null;
  revErr: number | null; niErr: number | null;
  ddmUpside: number | null; dcfUpside: number | null; multUpside: number | null;
};

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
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
  if (a.length < 5) return NaN;
  const ra = ranks(a), rb = ranks(b);
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i += 1) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : NaN;
}
const pc = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} %` : '—');
const n2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '—');

(async () => {
  const stocks = await prisma.stock.findMany({
    where: { is_active: true },
    select: { symbol: true, sector: true, shares_outstanding: true },
    orderBy: { symbol: 'asc' }
  });

  // Cours ajustés des fractionnements, par titre
  const closes = new Map<string, { t: number; close: number }[]>();
  for (const s of stocks) {
    const h = await adjustHistoryRows(
      await prisma.stockHistory.findMany({
        where: { stock_ticker: s.symbol },
        orderBy: { date: 'asc' },
        select: { stock_ticker: true, date: true, close: true }
      })
    );
    closes.set(s.symbol, h.filter((r) => r.close > 0).map((r) => ({ t: r.date.getTime(), close: r.close })));
  }
  /** Premier cours à partir de la date, dans les 45 jours ; sinon aucun. */
  const priceAt = (symbol: string, date: Date): number | null => {
    const h = closes.get(symbol) ?? [];
    const t = date.getTime();
    const row = h.find((r) => r.t >= t && r.t <= t + 45 * DAY);
    return row ? row.close : null;
  };
  const lastPrice = (symbol: string) => {
    const h = closes.get(symbol) ?? [];
    return h.length ? h[h.length - 1] : null;
  };

  const inputs = new Map<string, NonNullable<Awaited<ReturnType<typeof getAutoValuationInputs>>>>();
  for (const s of stocks) {
    const i = await getAutoValuationInputs(s.symbol);
    if (i) inputs.set(s.symbol, i);
  }

  const rows: Row[] = [];
  for (const year of YEARS) {
    const start = new Date(Date.UTC(year + 1, 4, 1));
    const end = new Date(Date.UTC(year + 2, 4, 1));
    const p0 = new Map<string, number>();
    for (const s of stocks) { const p = priceAt(s.symbol, start); if (p) p0.set(s.symbol, p); }

    // Multiples des pairs financiers à la date du calcul
    const peers = stocks
      .filter((s) => s.sector === FINANCIAL_SECTOR && p0.has(s.symbol))
      .map((s) => {
        const a = (inputs.get(s.symbol)?.input.annual as any[] | undefined)?.find((x) => x.year === year);
        const sharesM = (s.shares_outstanding ?? 0) / 1e6;
        const price = p0.get(s.symbol)!;
        const eps = a?.netIncome != null && sharesM ? a.netIncome / sharesM : null;
        const bv = a?.equity != null && sharesM ? a.equity / sharesM : null;
        return {
          symbol: s.symbol,
          pe: eps && eps > 0 ? price / eps : null,
          pb: bv && bv > 0 ? price / bv : null,
          roe: a?.netIncome != null && a?.equity > 0 ? (a.netIncome / a.equity) * 100 : null
        };
      });

    for (const s of stocks) {
      const base = inputs.get(s.symbol);
      const price = p0.get(s.symbol);
      if (!base || !price) continue;
      const annual = (base.input.annual as any[]).filter((a) => a.year <= year);
      const statements = (base.input.statements as any[]).filter((st) => st.period === 'FY' && st.year <= year);
      const fyYears = new Set([...annual.map((a) => a.year), ...statements.map((st) => st.year)]);
      if (!fyYears.has(year) || fyYears.size < 3) continue; // comptes N absents ou historique trop court

      // Performance : cours + dividende de l'exercice N (versé dans les mois qui suivent)
      let p1 = priceAt(s.symbol, end);
      let horizonMonths = 12;
      if (!p1 && end.getTime() > Date.now()) {
        const lp = lastPrice(s.symbol);
        if (lp && lp.t > start.getTime() + 90 * DAY) { p1 = lp.close; horizonMonths = Math.round((lp.t - start.getTime()) / (30.4 * DAY)); }
      }
      const dps = (base.input.annual as any[]).find((a) => a.year === year)?.dividendPerShare ?? 0;
      const ret = p1 ? (p1 + (dps > 0 && dps < price ? dps : 0)) / price - 1 : null;

      const actual = (base.input.annual as any[]).find((a) => a.year === year + 1);
      const actualSt = (base.input.statements as any[]).find((st) => st.period === 'FY' && st.year === year + 1);

      for (const [variant, extra] of VARIANTS) {
        try {
          const v = buildAutoValuation({
            ...(base.input as unknown as AutoValuationInput),
            statements, annual, price, peers,
            asOfYear: year + 1,
            params: { ...(base.input.params as object), ...extra }
          });
          // Référence de comparaison : la même source que celle que le moteur a projetée
          const refRev = v.profile === 'CORPORATE' ? actualSt?.revenue : actual?.revenue;
          const refNi = v.profile === 'CORPORATE' ? actualSt?.netIncome : actual?.netIncome;
          const estRev = v.estimates.revenue.retained;
          const estNi = v.estimates.netIncome.retained;
          const up = (x: number | null) => (x != null && x > 0 ? x / price - 1 : null);
          rows.push({
            symbol: s.symbol, year, variant, profile: v.profile,
            upside: v.upside, ret, horizonMonths,
            scoreDcf: valuationScore(v.values.dcf, price), scoreDdm: valuationScore(v.values.ddm, price), scoreMult: valuationScore(v.values.multiples, price),
            revErr: refRev > 0 && estRev != null ? estRev / refRev - 1 : null,
            niErr: refNi > 0 && estNi != null && estNi > 0 ? estNi / refNi - 1 : null,
            dcfUpside: up(v.values.dcf), ddmUpside: up(v.values.ddm), multUpside: up(v.values.multiples)
          });
        } catch { /* titre non calculable cette année-là */ }
      }
    }
  }

  if (detail) {
    console.log('Année Titre  Profil     Potentiel   Perf. suivante  Notes DCF/DDM/Mult  Err CA   Err RN');
    for (const r of rows.filter((x) => x.variant === 'actuel')) {
      console.log(`${r.year}  ${r.symbol.padEnd(6)} ${r.profile.padEnd(10)} ${pc(r.upside ?? NaN).padStart(9)}  ${pc(r.ret ?? NaN).padStart(9)} (${r.horizonMonths} m)  ${[r.scoreDcf, r.scoreDdm, r.scoreMult].map((x) => x ?? '—').join('/').padEnd(12)} ${pc(r.revErr ?? NaN).padStart(8)} ${pc(r.niErr ?? NaN).padStart(8)}`);
    }
  }

  // Tableau compact : une ligne par variante
  const complete = (R: Row[]) => R.filter((r) => r.ret != null && r.horizonMonths === 12);
  const pooledCorr = (R: Row[], key: 'upside' | 'dcfUpside' | 'ddmUpside' | 'multUpside') => {
    const pts: { u: number; r: number }[] = [];
    for (const year of YEARS) {
      const Y = complete(R).filter((r) => r.year === year && r[key] != null);
      if (Y.length < 5) continue;
      const med = median(Y.map((r) => r.ret!));
      for (const r of Y) pts.push({ u: r[key]!, r: r.ret! - med });
    }
    return spearman(pts.map((x) => x.u), pts.map((x) => x.r));
  };
  const spread = (R: Row[]) => {
    const xs: number[] = [];
    for (const year of YEARS) {
      const Y = complete(R).filter((r) => r.year === year && r.upside != null).sort((a, b) => b.upside! - a.upside!);
      if (Y.length < 6) continue;
      const k = Math.floor(Y.length / 3);
      xs.push(mean(Y.slice(0, k).map((r) => r.ret!)) - mean(Y.slice(-k).map((r) => r.ret!)));
    }
    return median(xs);
  };
  console.log('\nVariante                       Synthèse   DCF    DDM   Mult.  Écart tiers (méd.)  Err. CA  Err. RN');
  for (const [variant] of VARIANTS) {
    const R = rows.filter((r) => r.variant === variant);
    const re = R.map((r) => r.revErr).filter((x): x is number => x != null).map(Math.abs);
    const ne = R.map((r) => r.niErr).filter((x): x is number => x != null).map(Math.abs);
    console.log(`${variant.padEnd(30)} ${n2(pooledCorr(R, 'upside')).padStart(6)} ${n2(pooledCorr(R, 'dcfUpside')).padStart(6)} ${n2(pooledCorr(R, 'ddmUpside')).padStart(6)} ${n2(pooledCorr(R, 'multUpside')).padStart(6)}  ${pc(spread(R)).padStart(12)}        ${pc(median(re)).replace('+', '').padStart(7)} ${pc(median(ne)).replace('+', '').padStart(7)}`);
  }
  if (ablation) { await prisma.$disconnect(); return; }

  for (const variant of ['actuel', 'témoin']) {
    const R = rows.filter((r) => r.variant === variant);
    console.log(`\n================ ${variant.toUpperCase()} ================`);

    console.log('\n1. Prévision de l\'exercice suivant (sans publication intermédiaire)');
    for (const prof of ['CORPORATE', 'LIGHT', 'FINANCIAL', 'TOUS']) {
      const P = R.filter((r) => prof === 'TOUS' || r.profile === prof);
      const re = P.map((r) => r.revErr).filter((x): x is number => x != null);
      const ne = P.map((r) => r.niErr).filter((x): x is number => x != null);
      console.log(`  ${prof.padEnd(10)} chiffre d'affaires : écart médian ${pc(median(re.map(Math.abs))).replace('+', '')}, biais ${pc(median(re))} (${re.length}) | résultat net : écart médian ${pc(median(ne.map(Math.abs))).replace('+', '')}, biais ${pc(median(ne))} (${ne.length})`);
    }

    console.log('\n2. Le potentiel annonçait-il la performance suivante ? (12 mois, dividende compris)');
    console.log('  Exercice  Titres  Potentiel médian  Perf. médiane  Corrél. rangs  Tiers haut   Tiers bas   Écart');
    const pooled: { u: number; r: number }[] = [];
    for (const year of YEARS) {
      const Y = R.filter((r) => r.year === year && r.upside != null && r.ret != null);
      if (Y.length < 6) continue;
      const sorted = [...Y].sort((a, b) => b.upside! - a.upside!);
      const k = Math.max(2, Math.floor(sorted.length / 3));
      const top = mean(sorted.slice(0, k).map((r) => r.ret!));
      const bottom = mean(sorted.slice(-k).map((r) => r.ret!));
      const partial = Y[0].horizonMonths !== 12 ? ` (${Y[0].horizonMonths} mois)` : '';
      console.log(`  ${year}      ${String(Y.length).padStart(4)}    ${pc(median(Y.map((r) => r.upside!))).padStart(9)}      ${pc(median(Y.map((r) => r.ret!))).padStart(9)}      ${n2(spearman(Y.map((r) => r.upside!), Y.map((r) => r.ret!))).padStart(6)}      ${pc(top).padStart(9)}  ${pc(bottom).padStart(9)}  ${pc(top - bottom).padStart(9)}${partial}`);
      // Mise en commun : performance relative à la médiane de l'année, pour neutraliser le marché
      const med = median(Y.map((r) => r.ret!));
      if (Y[0].horizonMonths === 12) for (const r of Y) pooled.push({ u: r.upside!, r: r.ret! - med });
    }
    console.log(`  Ensemble (performance relative à la médiane de l'année, ${pooled.length} points) : corrélation de rangs ${n2(spearman(pooled.map((x) => x.u), pooled.map((x) => x.r)))}`);

    console.log('\n3. Par méthode : corrélation de rangs potentiel / performance relative, années complètes');
    for (const [label, key] of [['DCF', 'dcfUpside'], ['DDM', 'ddmUpside'], ['Multiples', 'multUpside']] as const) {
      const pts: { u: number; r: number }[] = [];
      for (const year of YEARS) {
        const Y = R.filter((r) => r.year === year && r[key] != null && r.ret != null && r.horizonMonths === 12);
        if (Y.length < 5) continue;
        const med = median(Y.map((r) => r.ret!));
        for (const r of Y) pts.push({ u: r[key]!, r: r.ret! - med });
      }
      console.log(`  ${label.padEnd(10)} ${n2(spearman(pts.map((x) => x.u), pts.map((x) => x.r))).padStart(6)}  (${pts.length} points, potentiel médian ${pc(median(pts.map((x) => x.u)))})`);
    }

    console.log('\n4. Performance relative moyenne selon la note affichée dans le score (années complètes)');
    for (const [label, key] of [['DCF', 'scoreDcf'], ['DDM', 'scoreDdm'], ['Multiples', 'scoreMult']] as const) {
      const buckets: Record<string, number[]> = { 'note ≥ 58': [], 'note 42-50': [], 'note ≤ 33': [] };
      for (const year of YEARS) {
        const Y = R.filter((r) => r.year === year && r.ret != null && r.horizonMonths === 12);
        if (Y.length < 6) continue;
        const med = median(Y.map((r) => r.ret!));
        for (const r of Y) {
          const s = r[key];
          if (s == null) continue;
          (s >= 58 ? buckets['note ≥ 58'] : s >= 42 ? buckets['note 42-50'] : buckets['note ≤ 33']).push(r.ret! - med);
        }
      }
      console.log(`  ${label.padEnd(10)} ${Object.entries(buckets).map(([k, v]) => `${k} : moy. ${pc(mean(v))} méd. ${pc(median(v))} (${v.length})`).join('   ')}`);
    }

    console.log('\n5. Même analyse, note RELATIVE : potentiel du titre comparé au potentiel médian du marché pour la même méthode');
    for (const [label, key] of [['DCF', 'dcfUpside'], ['DDM', 'ddmUpside'], ['Multiples', 'multUpside'], ['Synthèse', 'upside']] as const) {
      const buckets: Record<string, number[]> = { 'note ≥ 58': [], 'note 42-50': [], 'note ≤ 33': [] };
      for (const year of YEARS) {
        const Y = R.filter((r) => r.year === year && r.ret != null && r.horizonMonths === 12);
        if (Y.length < 6) continue;
        const med = median(Y.map((r) => r.ret!));
        const withValue = Y.filter((r) => r[key] != null);
        if (withValue.length < 3) continue;
        const medUp = median(withValue.map((r) => r[key]!));
        for (const r of withValue) {
          const s = valuationScore((1 + r[key]!) / (1 + medUp), 1);
          if (s == null) continue;
          (s >= 58 ? buckets['note ≥ 58'] : s >= 42 ? buckets['note 42-50'] : buckets['note ≤ 33']).push(r.ret! - med);
        }
      }
      console.log(`  ${label.padEnd(10)} ${Object.entries(buckets).map(([k, v]) => `${k} : moy. ${pc(mean(v))} méd. ${pc(median(v))} (${v.length})`).join('   ')}`);
    }
  }
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
