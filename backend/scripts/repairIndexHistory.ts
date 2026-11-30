/**
 * Réparation de l'historique des indices officiels (MarketIndexHistory / MarketIndex).
 *
 *   npx tsx scripts/repairIndexHistory.ts           → simulation
 *   npx tsx scripts/repairIndexHistory.ts --apply   → écrit, après sauvegarde JSON
 *
 * 1. Variation du jour : depuis le 18/11/2026 la source (sikafinance) place un niveau d'indice dans
 *    la colonne « variation » (+230 % affiché). Elle est recalculée pour chaque ligne depuis la
 *    clôture de la séance précédente ; MarketIndex reprend la variation de sa dernière séance.
 * 2. BRVM - SERVICES PUBLICS : la source l'a publié figé à 99,60 du 16/02 au 18/11/2026. Les séances
 *    figées sont remplacées par l'indice reconstruit SECTOR:Services Publics (ReconstructedIndexHistory),
 *    recalé sur la première clôture officielle valide.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../src/config/prisma';
import { withRetry } from './ml/lib';

const APPLY = process.argv.includes('--apply');
const FROZEN_INDEX = 'BRVM - SERVICES PUBLICS';
const day = (d: Date) => d.toISOString().slice(0, 10);

(async () => {
  const rows = await withRetry('historique', () => prisma.marketIndexHistory.findMany({ orderBy: [{ index_name: 'asc' }, { date: 'asc' }] }));
  const byIndex = new Map<string, typeof rows>();
  for (const r of rows) byIndex.set(r.index_name, [...(byIndex.get(r.index_name) ?? []), r]);

  // 2. Services Publics figé → indice reconstruit recalé
  const sp = byIndex.get(FROZEN_INDEX) ?? [];
  const firstValid = sp.find((r, i) => i > 0 && r.close !== sp[i - 1].close && r.close !== 99.6);
  const closeFix = new Map<string, { open: number; high: number; low: number; close: number; old: number }>();
  if (firstValid) {
    const rec = await withRetry('indice reconstruit', () => prisma.reconstructedIndexHistory.findMany({ where: { index_code: 'SECTOR:Services Publics' }, orderBy: { date: 'asc' } }));
    const recBy = new Map(rec.map((r) => [day(r.date), r.value]));
    const anchor = recBy.get(day(firstValid.date));
    if (anchor) {
      const k = firstValid.close / anchor;
      for (const r of sp.filter((x) => x.date < firstValid.date)) {
        const v = recBy.get(day(r.date));
        if (v != null) { const c = Math.round(v * k * 100) / 100; closeFix.set(r.id, { open: c, high: c, low: c, close: c, old: r.close }); }
      }
      console.log(`${FROZEN_INDEX} : ${closeFix.size} séances figées remplacées (recalage sur ${day(firstValid.date)} = ${firstValid.close})`);
      const sample = [...closeFix.entries()].filter((_, i) => i % 40 === 0).map(([id, v]) => `${day(sp.find((x) => x.id === id)!.date)} ${v.old} → ${v.close}`);
      console.log('  exemples : ' + sample.join(' · '));
    }
  }

  // 1. Variations recalculées (après remplacement des clôtures figées)
  const changeFix: { id: string; index: string; date: string; old: number; neu: number }[] = [];
  for (const [name, list] of byIndex) {
    for (let i = 1; i < list.length; i += 1) {
      const c = closeFix.get(list[i].id)?.close ?? list[i].close;
      const p = closeFix.get(list[i - 1].id)?.close ?? list[i - 1].close;
      if (!(p > 0)) continue;
      const neu = Math.round((c / p - 1) * 10_000) / 100;
      if (Math.abs(neu - list[i].daily_change_percent) > 0.05) changeFix.push({ id: list[i].id, index: name, date: day(list[i].date), old: list[i].daily_change_percent, neu });
    }
  }
  const aberrant = changeFix.filter((c) => Math.abs(c.old) > 20);
  console.log(`\nVariations recalculées : ${changeFix.length} lignes (dont ${aberrant.length} aberrantes, > ±20 %)`);
  for (const c of aberrant.slice(0, 12)) console.log(`  ${c.index.padEnd(38)} ${c.date}  ${c.old} → ${c.neu} %`);
  const latest = [...byIndex.entries()].map(([name, list]) => ({ name, change: changeFix.find((c) => c.id === list[list.length - 1].id)?.neu ?? list[list.length - 1].daily_change_percent }));

  if (!APPLY) { console.log('\nSIMULATION — rien n\'est écrit (relancer avec --apply).'); await prisma.$disconnect(); return; }
  const dir = path.join(__dirname, 'base_etat_fin', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sauvegarde-indices-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ rows: rows.filter((r) => closeFix.has(r.id) || changeFix.some((c) => c.id === r.id)), indices: await prisma.marketIndex.findMany() }));
  for (const r of rows) {
    const cf = closeFix.get(r.id), ch = changeFix.find((c) => c.id === r.id);
    if (!cf && !ch) continue;
    await withRetry(`ligne ${r.index_name} ${day(r.date)}`, () => prisma.marketIndexHistory.update({ where: { id: r.id }, data: { ...(cf ? { open: cf.open, high: cf.high, low: cf.low, close: cf.close } : {}), ...(ch ? { daily_change_percent: ch.neu } : {}) } }));
  }
  for (const l of latest) await withRetry(`indice ${l.name}`, () => prisma.marketIndex.updateMany({ where: { index_name: l.name }, data: { daily_change_percent: l.change } }));
  console.log(`\nÉcrit. Sauvegarde : ${file}`);
  await prisma.$disconnect();
})();
