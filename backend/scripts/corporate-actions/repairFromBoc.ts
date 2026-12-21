/**
 * Corrige les séances fausses autour des sauts impossibles (> 20 % en une séance alors que la
 * BRVM plafonne à ±7,5 % hors détachement) à partir du Bulletin officiel de la cote.
 *
 *   npx tsx scripts/corporate-actions/repairFromBoc.ts                 → plan (backups/boc-repair-plan.json)
 *   npx tsx scripts/corporate-actions/repairFromBoc.ts --apply         → écrit le plan (sauvegarde avant)
 *
 * Constat du 19/12/2026 (verifyDisplayedPrices) : sur les titres peu liquides de 2018-2021, la
 * séance du saut est juste mais les précédentes sont restées figées sur un ancien cours
 * (SETAO 04/05/2021 : 320 en base, 445 au BOC). Pour chaque saut, on compare la base au BOC
 * séance par séance, en remontant jusqu'à 3 séances conformes d'affilée, puis 3 séances après.
 * Les cours du BOC (tels que cotés) sont ramenés à l'échelle de la base (÷ parités des
 * opérations dont l'historique est déjà ajusté en base). Plus haut / plus bas : bornés par
 * l'ouverture et la clôture (le BOC ne les donne pas).
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { getBocText, findQuote, type BocQuote } from './boc';

const apply = process.argv.includes('--apply');
const BACKUPS = path.join(__dirname, '..', '..', 'backups');
const PLAN = path.join(BACKUPS, 'boc-repair-plan.json');
const REPORT = path.join(BACKUPS, 'verify-displayed-prices-2026-12-19.json');
const TOL = 0.005;
const MAX_BACK = 80;

type Row = { id: string; day: string; open: number; high: number; low: number; close: number; volume: number };
type Fix = { id: string; ticker: string; day: string; divisor: number; before: Omit<Row, 'id' | 'day'>; after: Omit<Row, 'id' | 'day'>; boc: BocQuote };

const dayOf = (d: Date) => new Date(d.getTime() + 2 * 3600e3).toISOString().slice(0, 10);

async function plan() {
  const report: { ticker: string; jumps: string[] }[] = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
  // Sauts à examiner (le −42 % de Filtisac du 26/09/2025 est un détachement réel, vérifié au BOC)
  const seeds: { ticker: string; day: string }[] = [{ ticker: 'SPHC', day: '2025-01-02' }];
  for (const r of report) for (const j of r.jumps) {
    const day = j.slice(0, 10);
    if (r.ticker === 'FTSC' && day === '2025-09-26') continue;
    seeds.push({ ticker: r.ticker, day });
  }
  console.log(`${seeds.length} sauts à examiner`);

  const ops = await prisma.corporateAction.findMany({
    where: { verified: true, history_adjusted: true, type: { in: ['SPLIT', 'BONUS', 'RIGHTS', 'REVERSE_SPLIT'] } },
  });
  const divisor = (t: string, day: string) => ops
    .filter(o => o.stock_ticker === t && o.ratio && day < o.ex_date.toISOString().slice(0, 10))
    .reduce((f, o) => f * (o.ratio as number), 1);

  const rowsOf = new Map<string, Row[]>();
  const loadRows = async (t: string) => {
    if (!rowsOf.has(t)) {
      const rs = await prisma.stockHistory.findMany({ where: { stock_ticker: t }, orderBy: { date: 'asc' } });
      rowsOf.set(t, rs.map(r => ({ id: r.id, day: dayOf(r.date), open: r.open, high: r.high, low: r.low, close: r.close, volume: Number(r.volume ?? 0) })));
    }
    return rowsOf.get(t)!;
  };

  const fixes = new Map<string, Fix>();
  const checked = new Set<string>();
  const unreadable: string[] = [];
  const log: string[] = [];

  /** Compare une séance au BOC ; 'ok' | 'fix' | 'skip' (pas de bulletin / ligne illisible) */
  const check = async (t: string, row: Row): Promise<'ok' | 'fix' | 'skip'> => {
    const key = `${t}|${row.day}`;
    if (fixes.has(row.id)) return 'fix';
    const text = await getBocText(row.day);
    const q = text ? findQuote(text, t) : null;
    if (!q) { if (!checked.has(key)) unreadable.push(`${t} ${row.day}${text ? '' : ' (pas de BOC)'}`); checked.add(key); return 'skip'; }
    checked.add(key);
    const f = divisor(t, row.day);
    const close = q.close / f;
    if (Math.abs(row.close / close - 1) <= TOL) return 'ok';
    const open = q.open / f;
    fixes.set(row.id, {
      id: row.id, ticker: t, day: row.day, divisor: f, boc: q,
      before: { open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume },
      after: {
        open, close, high: Math.max(open, close), low: Math.min(open, close),
        volume: q.volume != null ? Math.round(q.volume * f) : row.volume,
      },
    });
    return 'fix';
  };

  for (const s of seeds) {
    const rows = await loadRows(s.ticker);
    const j = rows.findIndex(r => r.day === s.day);
    if (j < 0) { log.push(`${s.ticker} ${s.day} : séance absente de la base`); continue; }
    let streak = 0, nFix = 0;
    for (let i = j; i < rows.length && i <= j + 6 && streak < 3; i++) {
      const res = await check(s.ticker, rows[i]);
      if (res === 'ok') streak++; else if (res === 'fix') { streak = 0; nFix++; }
    }
    streak = 0;
    for (let i = j - 1; i >= 0 && i >= j - MAX_BACK && streak < 3; i--) {
      const res = await check(s.ticker, rows[i]);
      if (res === 'ok') streak++; else if (res === 'fix') { streak = 0; nFix++; }
    }
    const line = `${s.ticker} ${s.day} : ${nFix} séance(s) à corriger`;
    log.push(line);
    console.log(line);
    fs.writeFileSync(PLAN, JSON.stringify({ fixes: [...fixes.values()], unreadable, log }, null, 1));
  }

  const all = [...fixes.values()].sort((a, b) => (a.ticker + a.day).localeCompare(b.ticker + b.day));
  fs.writeFileSync(PLAN, JSON.stringify({ fixes: all, unreadable, log }, null, 1));
  console.log(`\n${all.length} séances à corriger, ${unreadable.length} séances non vérifiables. Plan : ${PLAN}`);
  for (const f of all) console.log(`  ${f.ticker} ${f.day} : C ${f.before.close} → ${+f.after.close.toFixed(2)} (O ${+f.after.open.toFixed(2)}, vol ${f.before.volume} → ${f.after.volume})${f.divisor !== 1 ? ` [÷${+f.divisor.toFixed(3)}]` : ''}`);
}

async function write() {
  const { fixes }: { fixes: Fix[] } = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
  const backup = path.join(BACKUPS, `boc-repair-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(backup, JSON.stringify(fixes.map(f => ({ id: f.id, ticker: f.ticker, day: f.day, before: f.before }))));
  let n = 0;
  for (const f of fixes) {
    await prisma.stockHistory.update({ where: { id: f.id }, data: { open: f.after.open, high: f.after.high, low: f.after.low, close: f.after.close, volume: f.after.volume } });
    n++;
  }
  console.log(`Sauvegarde : ${backup}\nÉcrit : ${n} séances.`);
}

(apply ? write() : plan())
  .then(() => prisma.$disconnect())
  .catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
