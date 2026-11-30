/**
 * Indices reconstruits depuis les cours des titres, 2014 → aujourd'hui (étape 0 du modèle).
 *
 *   npx tsx scripts/ml/buildReconstructedIndices.ts           → calcul + comparaison aux indices officiels
 *   npx tsx scripts/ml/buildReconstructedIndices.ts --apply   → écrit ReconstructedIndexHistory (reconstruction complète)
 *
 * Contrôle : sur la période commune (depuis le 16/02/2026), corrélation des variations quotidiennes
 * et écart de performance cumulée avec l'indice officiel. Le niveau est recalé sur l'officiel au
 * premier jour commun ; sans indice officiel, base 100 au 02/01/2014.
 */
import prisma from '../../src/config/prisma';
import { buildIndices, keyToTime, loadBars, sessionKey } from './lib';

const APPLY = process.argv.includes('--apply');
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function corr(a: number[], b: number[]) {
  const ma = mean(a), mb = mean(b);
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i += 1) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? n / Math.sqrt(da * db) : NaN;
}
const pc = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} %`;

(async () => {
  const { stocks, bars } = await loadBars();
  const { indices, clipped, days } = buildIndices(stocks, bars);
  console.log(`${days.length} séances (${days[0]} → ${days[days.length - 1]}), ${bars.size} titres (radiés compris), ${clipped} variations écrêtées à ±30 %`);

  const official = await prisma.marketIndexHistory.findMany({ select: { index_name: true, date: true, close: true } });
  const off = new Map<string, Map<string, number>>();
  for (const o of official) {
    if (!off.has(o.index_name)) off.set(o.index_name, new Map());
    off.get(o.index_name)!.set(sessionKey(o.date), o.close);
  }

  console.log('\nIndice                                   Titres  Perf. 2014→   Officiel : jours  corr. quot.  perf. reconst. / officielle');
  for (const ix of indices) {
    const o = ix.official ? off.get(ix.official) : undefined;
    let note = '—';
    if (o && o.size > 10) {
      const common = ix.days.map((d, i) => ({ d, i })).filter((x) => o.has(x.d));
      if (common.length > 10) {
        // Recalage du niveau sur l'officiel au premier jour commun
        const k = o.get(common[0].d)! / ix.value[common[0].i];
        ix.value = ix.value.map((v) => v * k);
        const rr: number[] = [], ro: number[] = [];
        for (let j = 1; j < common.length; j += 1) {
          rr.push(ix.value[common[j].i] / ix.value[common[j - 1].i] - 1);
          ro.push(o.get(common[j].d)! / o.get(common[j - 1].d)! - 1);
        }
        const last = common[common.length - 1];
        const perfR = ix.value[last.i] / ix.value[common[0].i] - 1, perfO = o.get(last.d)! / o.get(common[0].d)! - 1;
        note = `${String(common.length).padStart(5)}   ${corr(rr, ro).toFixed(3).padStart(8)}    ${pc(perfR)} / ${pc(perfO)}`;
      }
    }
    const firstNonZero = ix.constituents.findIndex((c) => c > 0);
    console.log(`${ix.code.padEnd(40)} ${String(ix.constituents[ix.constituents.length - 1]).padStart(5)}  ${pc(ix.value[ix.value.length - 1] / ix.value[Math.max(0, firstNonZero)] - 1).padStart(10)}   ${note}`);
  }

  if (!APPLY) { console.log('\nSIMULATION — rien n\'est écrit (relancer avec --apply).'); await prisma.$disconnect(); return; }

  let written = 0;
  for (const ix of indices) {
    await prisma.reconstructedIndexHistory.deleteMany({ where: { index_code: ix.code } });
    const data = ix.days.map((d, i) => ({ index_code: ix.code, official: ix.official, date: new Date(keyToTime(d)), value: ix.value[i], daily_return: ix.ret[i], constituents: ix.constituents[i] }))
      .filter((r) => r.constituents > 0);
    for (let i = 0; i < data.length; i += 1000) { await prisma.reconstructedIndexHistory.createMany({ data: data.slice(i, i + 1000) }); }
    written += data.length;
  }
  console.log(`\nÉcrit : ${written} lignes dans ReconstructedIndexHistory (${indices.length} indices).`);
  await prisma.$disconnect();
})();
