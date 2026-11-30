/**
 * Nettoyage des données de marché (audit du 13/11/2026).
 *
 *   npx tsx scripts/cleanupMarketData.ts                 → simulation : compte et montre, n'écrit rien
 *   npx tsx scripts/cleanupMarketData.ts --apply=1,2     → applique les lots cités
 *   npx tsx scripts/cleanupMarketData.ts --apply=all
 *
 * Lots :
 *   1  relevés intraday en double (même titre, même minute) — garde le premier
 *   2  relevés intraday d'avant 09h45 GMT (antérieurs au fixing, donc cours de la veille)
 *   3  lignes d'indices dont la date n'est pas minuit GMT (écrites depuis un poste en UTC+1)
 *   4  bougies et lignes d'indices de week-end
 *   5  séances recopiées un jour férié (tout le marché identique à la veille)
 *   6  bougies incohérentes (haut sous l'ouverture/clôture, bas au-dessus) — haut/bas recalés
 *   7  historique des indices figés (aucune variation depuis leur première ligne)
 *
 * Chaque ligne supprimée ou modifiée est d'abord copiée dans backups/market-cleanup-<date>.json.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../src/config/prisma';

const DAY = 86_400_000;
const key = (d: Date) => d.toISOString().slice(0, 10);
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

const arg = process.argv.find(a => a.startsWith('--apply='))?.split('=')[1] ?? '';
const applyAll = arg === 'all';
const lots = new Set(arg.split(',').filter(Boolean));
const doApply = (n: number) => applyAll || lots.has(String(n));

const backup: Record<string, unknown[]> = {};
const keep = (lot: string, rows: unknown[]) => { backup[lot] = [...(backup[lot] ?? []), ...rows]; };

async function deleteByIds(model: any, ids: string[]) {
  for (let i = 0; i < ids.length; i += 500) await model.deleteMany({ where: { id: { in: ids.slice(i, i + 500) } } });
}

(async () => {
  console.log(arg ? `MODE ÉCRITURE — lots : ${arg}` : 'SIMULATION — aucune écriture');

  // ── Lots 1 et 2 : intraday ────────────────────────────────────────────────
  const intr = await prisma.intradaySnapshot.findMany({ orderBy: [{ timestamp: 'asc' }, { id: 'asc' }] });
  const seen = new Map<string, (typeof intr)[number]>();
  const dupes: typeof intr = [];
  let dupDiffPrice = 0;
  for (const r of intr) {
    const k = r.stock_ticker + r.timestamp.toISOString().slice(0, 16);
    const first = seen.get(k);
    if (first) { dupes.push(r); if (first.price !== r.price || first.volume !== r.volume) dupDiffPrice++; } else seen.set(k, r);
  }
  const dupDays = new Map<string, number>();
  for (const r of dupes) dupDays.set(key(r.timestamp), (dupDays.get(key(r.timestamp)) ?? 0) + 1);
  console.log(`\n[1] Relevés intraday en double : ${dupes.length} sur ${intr.length} — par jour ${JSON.stringify([...dupDays])} — dont valeur différente du premier : ${dupDiffPrice}`);
  if (doApply(1) && dupes.length) { keep('1_intraday_doublons', dupes); await deleteByIds(prisma.intradaySnapshot, dupes.map(r => r.id)); console.log('    → supprimés'); }

  const dupIds = new Set(dupes.map(r => r.id));
  const early = intr.filter(r => !dupIds.has(r.id) && r.timestamp.getUTCHours() * 60 + r.timestamp.getUTCMinutes() < 9 * 60 + 45);
  const earlyDays = [...new Set(early.map(r => key(r.timestamp)))].sort();
  console.log(`[2] Relevés intraday avant 09h45 GMT : ${early.length} — ${earlyDays.length} jours, du ${earlyDays[0] ?? '-'} au ${earlyDays[earlyDays.length - 1] ?? '-'}`);
  if (doApply(2) && early.length) { keep('2_intraday_avant_fixing', early); await deleteByIds(prisma.intradaySnapshot, early.map(r => r.id)); console.log('    → supprimés'); }

  // ── Lot 3 : indices mal datés ─────────────────────────────────────────────
  const idxAll = await prisma.marketIndexHistory.findMany({ orderBy: [{ date: 'asc' }, { created_at: 'asc' }] });
  const idxKey = (name: string, d: Date) => name + '|' + d.toISOString();
  const idxByKey = new Map(idxAll.map(r => [idxKey(r.index_name, r.date), r]));
  const misdated = idxAll.filter(r => r.date.getUTCHours() !== 0 || r.date.getUTCMinutes() !== 0);
  const toDelete3: typeof idxAll = []; const toRedate3: { row: (typeof idxAll)[number]; to: Date }[] = [];
  for (const r of misdated) {
    // La séance visée est le jour GMT de création (la ligne a été écrite après la clôture)
    const target = new Date(Date.UTC(r.created_at.getUTCFullYear(), r.created_at.getUTCMonth(), r.created_at.getUTCDate()));
    if (isWeekend(target) || idxByKey.has(idxKey(r.index_name, target))) toDelete3.push(r); else toRedate3.push({ row: r, to: target });
  }
  const sum3 = new Map<string, string>();
  for (const r of toDelete3) sum3.set(r.date.toISOString(), 'supprimer (la bonne ligne existe ou week-end)');
  for (const { row, to } of toRedate3) sum3.set(row.date.toISOString(), 're-dater au ' + key(to));
  console.log(`[3] Lignes d'indices mal datées : ${misdated.length} (${toDelete3.length} à supprimer, ${toRedate3.length} à re-dater)`);
  for (const [d, a] of sum3) console.log(`    ${d} → ${a}`);
  if (doApply(3) && misdated.length) {
    keep('3_indices_mal_dates', misdated);
    await deleteByIds(prisma.marketIndexHistory, toDelete3.map(r => r.id));
    for (const { row, to } of toRedate3) await prisma.marketIndexHistory.update({ where: { id: row.id }, data: { date: to } });
    console.log('    → appliqué');
  }

  // ── Lot 4 : week-ends ─────────────────────────────────────────────────────
  const hist = await prisma.stockHistory.findMany({ orderBy: [{ stock_ticker: 'asc' }, { date: 'asc' }] });
  const byTicker = new Map<string, typeof hist>();
  for (const r of hist) { const l = byTicker.get(r.stock_ticker) ?? []; l.push(r); byTicker.set(r.stock_ticker, l); }
  const weStock: typeof hist = []; let weDiff = 0;
  for (const l of byTicker.values()) for (let i = 0; i < l.length; i++) if (isWeekend(l[i].date)) { weStock.push(l[i]); if (i > 0 && l[i].close !== l[i - 1].close) weDiff++; }
  const misIds = new Set(misdated.map(r => r.id));
  const weIdx = idxAll.filter(r => !misIds.has(r.id) && isWeekend(r.date));
  const weDates = [...new Set(weStock.map(r => key(r.date)))].sort();
  console.log(`[4] Week-end : ${weStock.length} bougies (${weDates.length} dates, ${weDates[0]} → ${weDates[weDates.length - 1]} ; clôture différente de la veille : ${weDiff}) + ${weIdx.length} lignes d'indices`);
  if (weDiff) {
    const ex: string[] = [];
    for (const l of byTicker.values()) for (let i = 1; i < l.length && ex.length < 8; i++) if (isWeekend(l[i].date) && l[i].close !== l[i - 1].close) ex.push(`${l[i].stock_ticker} ${key(l[i].date)} ${l[i - 1].close}→${l[i].close} vol ${l[i].volume}`);
    console.log('    exemples à clôture différente : ' + ex.join(' ; '));
  }
  if (doApply(4)) {
    keep('4_weekend_bougies', weStock); keep('4_weekend_indices', weIdx);
    await deleteByIds(prisma.stockHistory, weStock.map(r => r.id)); await deleteByIds(prisma.marketIndexHistory, weIdx.map(r => r.id));
    console.log('    → supprimés');
  }

  // ── Lot 5 : jours fériés recopiés ─────────────────────────────────────────
  // Un jour est retenu si presque tous les titres échangés la veille ont exactement
  // la même bougie et le même volume (> 0) : impossible lors d'une vraie séance.
  const perDate = new Map<string, { copies: typeof hist; live: number }>();
  for (const l of byTicker.values()) {
    const s = l.filter(r => !isWeekend(r.date));
    for (let i = 1; i < s.length; i++) {
      const r = s[i], p = s[i - 1];
      if (r.date.getTime() - p.date.getTime() > 5 * DAY) continue;
      const e = perDate.get(key(r.date)) ?? { copies: [], live: 0 }; perDate.set(key(r.date), e);
      const same = r.close === p.close && r.open === p.open && r.high === p.high && r.low === p.low && r.volume === p.volume;
      if (same && r.volume > 0) e.copies.push(r);
      else if (!(same && r.volume === 0)) e.live++; // titre sans échange deux jours de suite : neutre
    }
  }
  const allRowsByDate = new Map<string, typeof hist>();
  for (const r of hist) { const l = allRowsByDate.get(key(r.date)) ?? []; l.push(r); allRowsByDate.set(key(r.date), l); }
  const holidays = [...perDate].filter(([, e]) => e.copies.length >= 8 && e.copies.length / (e.copies.length + e.live) >= 0.9).map(([d]) => d).sort();
  const near = [...perDate].filter(([d, e]) => !holidays.includes(d) && e.copies.length >= 8 && e.copies.length / (e.copies.length + e.live) >= 0.5).map(([d, e]) => `${d} (${e.copies.length}/${e.copies.length + e.live})`).sort();
  const hStock = holidays.flatMap(d => allRowsByDate.get(d) ?? []);
  const hSet = new Set(holidays);
  const hIdx = idxAll.filter(r => !misIds.has(r.id) && hSet.has(key(r.date)));
  console.log(`[5] Jours fériés recopiés : ${holidays.length} dates → ${hStock.length} bougies + ${hIdx.length} lignes d'indices`);
  const byYear = new Map<string, string[]>(); for (const d of holidays) byYear.set(d.slice(0, 4), [...(byYear.get(d.slice(0, 4)) ?? []), d.slice(5)]);
  for (const [y, l] of byYear) console.log(`    ${y} : ${l.join(' ')}`);
  console.log(`    Cas douteux NON touchés (50–90 % de copies) : ${near.join(' ') || '-'}`);
  if (doApply(5)) {
    keep('5_feries_bougies', hStock); keep('5_feries_indices', hIdx);
    await deleteByIds(prisma.stockHistory, hStock.map(r => r.id)); await deleteByIds(prisma.marketIndexHistory, hIdx.map(r => r.id));
    console.log('    → supprimés. Dates à reporter dans BRVM_HOLIDAYS (config/brvmMarket.ts).');
  }

  // ── Lot 6 : bougies incohérentes ──────────────────────────────────────────
  const weIds = new Set(weStock.map(r => r.id)); const hIds = new Set(hStock.map(r => r.id));
  const bad = hist.filter(r => !weIds.has(r.id) && !hIds.has(r.id) && (r.high < Math.max(r.open, r.close) - 1e-6 || r.low > Math.min(r.open, r.close) + 1e-6));
  const gapPct = (r: (typeof hist)[number]) => Math.max(Math.max(r.open, r.close) / r.high - 1, r.low / Math.min(r.open, r.close) - 1) * 100;
  const buckets = { '≤1%': 0, '1–3%': 0, '3–7,5%': 0, '>7,5%': 0 };
  for (const r of bad) { const g = gapPct(r); buckets[g <= 1 ? '≤1%' : g <= 3 ? '1–3%' : g <= 7.5 ? '3–7,5%' : '>7,5%']++; }
  let openOut = 0, closeOut = 0;
  for (const r of bad) { if (r.open > r.high + 1e-6 || r.open < r.low - 1e-6) openOut++; if (r.close > r.high + 1e-6 || r.close < r.low - 1e-6) closeOut++; }
  console.log(`[6] Bougies incohérentes : ${bad.length} — écart ${JSON.stringify(buckets)} — ouverture hors fourchette : ${openOut}, clôture hors fourchette : ${closeOut}`);
  console.log('    exemples : ' + bad.filter((_, i) => i % Math.max(1, Math.floor(bad.length / 8)) === 0).slice(0, 8).map(r => `${r.stock_ticker} ${key(r.date)} O${r.open} H${r.high} L${r.low} C${r.close}`).join(' ; '));
  console.log('    Correction prévue : haut = max(ouverture, haut, clôture), bas = min(ouverture, bas, clôture). Ouverture, clôture et volume inchangés.');
  if (doApply(6) && bad.length) {
    keep('6_bougies_incoherentes', bad);
    for (const r of bad) await prisma.stockHistory.update({ where: { id: r.id }, data: { high: Math.max(r.open, r.high, r.close), low: Math.min(r.open, r.low, r.close) } });
    console.log('    → corrigées');
  }

  // ── Lot 7 : indices figés ─────────────────────────────────────────────────
  const idxNames = [...new Set(idxAll.map(r => r.index_name))].sort();
  const frozen: string[] = [];
  for (const n of idxNames) { const l = idxAll.filter(r => r.index_name === n); if (l.length > 30 && new Set(l.map(r => r.close)).size === 1) frozen.push(`${n} (${l.length} lignes à ${l[0].close})`); }
  // « Services publics » existe aussi dans la nouvelle nomenclature BRVM : figé à la source,
  // mais ce n'est pas un ancien indice — on le garde.
  const KEEP = ['BRVM - SERVICES PUBLICS'];
  const frozenNames = frozen.map(f => f.replace(/ \(.*$/, '')).filter(n => !KEEP.includes(n));
  const fRows = idxAll.filter(r => frozenNames.includes(r.index_name));
  console.log(`[7] Indices figés : ${frozen.length} → ${fRows.length} lignes d'historique\n    ${frozen.join('\n    ')}`);
  console.log('    Suppression de l\'historique et de la fiche ; à exclure du relevé pour qu\'ils ne reviennent pas.');
  if (doApply(7) && frozenNames.length) {
    const cards = await prisma.marketIndex.findMany({ where: { index_name: { in: frozenNames } } });
    keep('7_indices_figes_historique', fRows); keep('7_indices_figes_fiches', cards);
    await prisma.marketIndexHistory.deleteMany({ where: { index_name: { in: frozenNames } } });
    await prisma.marketIndex.deleteMany({ where: { index_name: { in: frozenNames } } });
    console.log('    → supprimés');
  }

  if (Object.keys(backup).length) {
    const dir = path.join(__dirname, '..', 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `market-cleanup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(backup));
    console.log(`\nSauvegarde des lignes touchées : ${file}`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
