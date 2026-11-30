/**
 * Annule les remplacements de bougies de l'import Excel du 15/11/2026 qui violent la limite BRVM.
 *
 *   npx tsx scripts/corporate-actions/restoreFileOutliers.ts            (simulation)
 *   npx tsx scripts/corporate-actions/restoreFileOutliers.ts --apply
 *
 * Constat : la ligne du 23/04/2026 des fichiers Excel est fausse pour plusieurs titres (SAFCA :
 * 5 595 dans le fichier, 5 505 d'après l'avis BRVM n°108-2026). Pour chaque bougie remplacée par
 * l'import (sauvegardes backups/candles-import-2026-11-15*.json) dont la clôture a changé de plus
 * de 2 % : si la valeur actuelle sort de ±7,5 % (+ marge) par rapport à la séance précédente ou
 * suivante alors que l'ancienne y restait, on remet l'ancienne. Les autres sont laissées.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';

const apply = process.argv.includes('--apply');
const LIMIT = 0.075 + 0.005;
type Bar = { id: string; stock_ticker: string; date: string | Date; open: number; high: number; low: number; close: number; volume: number };

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const dir = path.join(__dirname, '..', '..', 'backups');
  // Première valeur sauvegardée de chaque bougie = valeur d'origine avant les imports du 15/11
  const original = new Map<string, Bar>();
  for (const f of fs.readdirSync(dir).filter(f => f.startsWith('candles-import-2026-11-15')).sort()) {
    for (const b of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Bar[]) if (!original.has(b.id)) original.set(b.id, b);
  }
  const restore: { cur: Bar; old: Bar; why: string }[] = [];
  const byTicker = new Map<string, Bar[]>();
  for (const b of original.values()) byTicker.set(b.stock_ticker, [...(byTicker.get(b.stock_ticker) ?? []), b]);
  for (const [t, olds] of byTicker) {
    const hist = await prisma.stockHistory.findMany({ where: { stock_ticker: t }, orderBy: { date: 'asc' } });
    const idx = new Map(hist.map((h, i) => [h.id, i]));
    for (const old of olds) {
      const i = idx.get(old.id);
      if (i == null || i === 0 || i === hist.length - 1) continue;
      const cur = hist[i];
      if (Math.abs(cur.close / old.close - 1) <= 0.02) continue;
      const out = (v: number) => Math.abs(v / hist[i - 1].close - 1) > LIMIT || Math.abs(hist[i + 1].close / v - 1) > LIMIT;
      if (out(cur.close) && !out(old.close)) {
        restore.push({ cur: cur as Bar, old, why: `${hist[i - 1].close} → [${cur.close} fichier | ${old.close} origine] → ${hist[i + 1].close}` });
      }
    }
  }
  // Corrections prouvées par un avis, que le test de limite ne peut pas voir (veille d'un détachement)
  const PROVEN = [{ ticker: 'SAFC', date: '2026-04-23', source: 'avis BRVM n°108-2026 : 3 890 + DPS 1 615 = 5 505' }];
  for (const p of PROVEN) {
    const old = [...original.values()].find(b => b.stock_ticker === p.ticker && new Date(b.date).toISOString().slice(0, 10) === p.date);
    const cur = old && await prisma.stockHistory.findUnique({ where: { id: old.id } });
    if (old && cur && cur.close !== old.close) restore.push({ cur: cur as Bar, old, why: `${cur.close} fichier → ${old.close} origine (${p.source})` });
  }
  console.log(`Bougies à remettre à leur valeur d'origine : ${restore.length}`);
  restore.forEach(r => console.log(`  ${r.cur.stock_ticker} ${new Date(r.cur.date).toISOString().slice(0, 10)} : ${r.why}`));
  if (apply) {
    const file = path.join(dir, `file-outliers-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(restore.map(r => r.cur)));
    for (const r of restore) {
      await prisma.stockHistory.update({ where: { id: r.cur.id }, data: { open: r.old.open, high: r.old.high, low: r.old.low, close: r.old.close, volume: r.old.volume } });
    }
    console.log(`Sauvegarde : ${file}\nÉcrit : ${restore.length}.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
