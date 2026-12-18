/**
 * Bougies du jour d'une opération restées à moitié dans l'ancienne échelle.
 *
 *   npx tsx scripts/corporate-actions/fixSplitDayCandles.ts            (simulation)
 *   npx tsx scripts/corporate-actions/fixSplitDayCandles.ts --apply
 *
 * Constat (18/12/2026) : le jour du fractionnement / de l'attribution, l'ouverture (et donc le
 * plus haut) est restée au cours d'avant l'opération alors que la clôture est dans la nouvelle
 * échelle : Solibra le 30/09/2024 (O 102 125, C 10 975), d'où une bougie géante qui écrase le
 * graphique. Recherche : toute bougie dont plus haut / plus bas dépasse 1,2 (impossible en une
 * séance avec la limite ±7,5 %) et dont l'ouverture ÷ la parité d'une opération du titre, à ±3
 * jours, retombe près de la clôture. L'ouverture est divisée par la parité ; plus haut et plus
 * bas sont recalculés sur ouverture et clôture. Sauvegarde JSON préalable dans backups/.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';

const apply = process.argv.includes('--apply');
const DAY = 86_400_000;

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const ops = await prisma.corporateAction.findMany({ where: { type: { in: ['SPLIT', 'BONUS', 'RIGHTS', 'REVERSE_SPLIT'] }, verified: true } });
  const rows: any[] = await prisma.stockHistory.aggregateRaw({ pipeline: [
    { $match: { low: { $gt: 0 } } },
    { $project: { stock_ticker: 1, date: 1, open: 1, high: 1, low: 1, close: 1, volume: 1, r: { $divide: ['$high', '$low'] } } },
    { $match: { r: { $gt: 1.2 } } },
  ] }) as any;

  const fixes: { id: string; ticker: string; date: string; before: Record<string, number>; after: Record<string, number>; ratio: number }[] = [];
  for (const r of rows) {
    const date = new Date(r.date.$date);
    const op = ops.find(o => o.stock_ticker === r.stock_ticker && o.ratio && Math.abs(o.ex_date.getTime() - date.getTime()) <= 3 * DAY
      && Math.abs((r.open / o.ratio) / r.close - 1) < 0.1);
    if (!op) { console.log(`  ignorée (pas d'opération qui l'explique) : ${r.stock_ticker} ${date.toISOString().slice(0, 10)} O${r.open} C${r.close}`); continue; }
    const open = r.open / op.ratio;
    fixes.push({
      id: r._id.$oid, ticker: r.stock_ticker, date: date.toISOString().slice(0, 10), ratio: op.ratio,
      before: { open: r.open, high: r.high, low: r.low, close: r.close },
      after: { open, high: Math.max(open, r.close), low: Math.min(open, r.close), close: r.close },
    });
  }
  console.log(`Bougies à corriger : ${fixes.length}`);
  fixes.forEach(f => console.log(`  ${f.ticker} ${f.date} (÷${+f.ratio.toFixed(3)}) : O${f.before.open} H${f.before.high} B${f.before.low} C${f.before.close} → O${+f.after.open.toFixed(2)} H${+f.after.high.toFixed(2)} B${+f.after.low.toFixed(2)} C${f.after.close}`));
  if (apply && fixes.length) {
    const file = path.join(__dirname, '..', '..', 'backups', `split-day-candles-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(fixes));
    for (const f of fixes) await prisma.stockHistory.update({ where: { id: f.id }, data: { open: f.after.open, high: f.after.high, low: f.after.low } });
    console.log(`Sauvegarde : ${file}\nÉcrit : ${fixes.length}.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
