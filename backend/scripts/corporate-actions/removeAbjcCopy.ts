/**
 * Supprime les séances ABJC (Servair Abidjan) copiées de SDSC (Bolloré / AGL).
 *
 *   npx tsx scripts/corporate-actions/removeAbjcCopy.ts            (simulation)
 *   npx tsx scripts/corporate-actions/removeAbjcCopy.ts --apply
 *
 * Constat (24/11/2026) : les 601 séances ABJC d'avant juillet 2017 qui ont une séance SDSC à la
 * même date ont EXACTEMENT la même clôture (601/601) — un ancien import a rangé les cours de
 * Bolloré sous Servair. On supprime la plage copiée : de la première séance ABJC jusqu'à la
 * dernière séance identique à SDSC (incluses), y compris les séances sans équivalent SDSC qui y
 * sont mêlées. Sauvegarde JSON préalable dans backups/.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';

const apply = process.argv.includes('--apply');

export async function abjcCopiedRange(): Promise<{ until: Date | null; ids: string[] }> {
  const [abjc, sdsc] = await Promise.all([
    prisma.stockHistory.findMany({ where: { stock_ticker: 'ABJC' }, orderBy: { date: 'asc' } }),
    prisma.stockHistory.findMany({ where: { stock_ticker: 'SDSC' }, select: { date: true, close: true } }),
  ]);
  const sd = new Map(sdsc.map(s => [s.date.toISOString().slice(0, 10), s.close]));
  let lastCopy = -1;
  abjc.forEach((h, i) => { if (sd.get(h.date.toISOString().slice(0, 10)) === h.close && h.date < new Date('2018-01-01')) lastCopy = i; });
  if (lastCopy < 0) return { until: null, ids: [] };
  return { until: abjc[lastCopy].date, ids: abjc.slice(0, lastCopy + 1).map(h => h.id) };
}

if (require.main === module) {
  (async () => {
    console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
    const { until, ids } = await abjcCopiedRange();
    console.log(`Séances ABJC copiées de SDSC : ${ids.length}, jusqu'au ${until?.toISOString().slice(0, 10) ?? '—'}`);
    if (apply && ids.length) {
      const rows = await prisma.stockHistory.findMany({ where: { id: { in: ids } } });
      const dir = path.join(__dirname, '..', '..', 'backups'); fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `abjc-copie-sdsc-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.writeFileSync(file, JSON.stringify(rows));
      const r = await prisma.stockHistory.deleteMany({ where: { id: { in: ids } } });
      console.log(`Sauvegarde : ${file}\nSupprimées : ${r.count}`);
    }
    await prisma.$disconnect();
  })().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
}
