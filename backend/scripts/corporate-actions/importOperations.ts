/**
 * Enregistre les opérations sur titres officielles (operations.ts) dans CorporateAction.
 *
 *   npx tsx scripts/corporate-actions/importOperations.ts            (simulation)
 *   npx tsx scripts/corporate-actions/importOperations.ts --apply
 *
 * verified=true (avis BRVM). history_adjusted=true sauf pour les opérations ajustées à la lecture
 * (READ_TIME_OPS : historique brut en base, saut présent à la bonne date) — à lancer APRÈS
 * normalizeHistory.ts --apply, qui remet l'historique dans la base actuelle de titres.
 * note = parité officielle (affichée sur le graphique), source = avis / liste BRVM.
 * Clé : (stock_ticker, type, ex_date) ; une opération déjà présente est mise à jour.
 */
import prisma from '../../src/config/prisma';
import { OPERATIONS, READ_TIME_OPS } from './operations';

const apply = process.argv.includes('--apply');

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const symbols = new Set((await prisma.stock.findMany({ select: { symbol: true } })).map(s => s.symbol));
  let created = 0, updated = 0;
  const writes: (() => Promise<unknown>)[] = [];
  for (const o of OPERATIONS) {
    if (!symbols.has(o.ticker)) { console.log(`  ${o.ticker} absent de la base, ignoré`); continue; }
    const ex_date = new Date(`${o.date}T00:00:00.000Z`);
    const history_adjusted = !READ_TIME_OPS.some(r => r.ticker === o.ticker && r.date === o.date);
    const data = { ratio: o.ratio, verified: true, history_adjusted, note: o.parity, source: o.source };
    const existing = await prisma.corporateAction.findUnique({ where: { stock_ticker_type_ex_date: { stock_ticker: o.ticker, type: o.type, ex_date } } });
    if (existing) {
      updated++;
      writes.push(() => prisma.corporateAction.update({ where: { id: existing.id }, data }));
    } else {
      created++;
      writes.push(() => prisma.corporateAction.create({ data: { ...data, stock_ticker: o.ticker, type: o.type, ex_date } }));
    }
    console.log(`  ${o.ticker.padEnd(6)} ${o.type.padEnd(6)} ${o.date} ×${+o.ratio.toFixed(4)} ${history_adjusted ? 'historique ajusté en base' : 'ajusté à la lecture'}${existing ? ' (mise à jour)' : ''}`);
  }
  console.log(`\nOpérations : ${OPERATIONS.length} — à créer ${created}, à mettre à jour ${updated}`);
  if (apply) {
    for (const w of writes) await w();
    console.log(`Écrit : ${writes.length}.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
