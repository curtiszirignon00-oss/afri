/**
 * Confronte les opérations sur titres officielles (operations.ts) à l'historique des cours —
 * LECTURE SEULE.
 *
 *   npx tsx scripts/corporate-actions/analyzeOperations.ts
 *
 * 1. Pour chaque opération : séance du saut dans ±10 jours autour de la date officielle,
 *    et état de la base :
 *    - BRUT     : le saut ≈ ratio est présent → historique à ajuster à la lecture ;
 *    - AJUSTÉ   : pas de saut, cours d'avant déjà ramenés à la base actuelle (import ajusté) ;
 *    - SANS DONNÉES : l'historique commence après (ou trop peu de séances autour) ;
 *    - DOUTEUX  : saut d'une autre ampleur → à examiner.
 * 2. Sauts inexpliqués : variation de clôture à clôture au-delà de ±9 % (limite BRVM ±7,5 %),
 *    durable (le cours ne revient pas), sans opération ni dividende à ±3 jours.
 * Sortie : exports/operations-analyse.csv
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { OPERATIONS } from './operations';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

(async () => {
  const tickers = [...new Set(OPERATIONS.map(o => o.ticker))];
  const all = (await prisma.stock.findMany({ select: { symbol: true } })).map(s => s.symbol);
  const dividends = await prisma.corporateAction.findMany({ where: { type: 'DIVIDEND' }, select: { stock_ticker: true, ex_date: true, amount: true, gross_amount: true } });
  const rows: Record<string, unknown>[] = [];
  const unexplained: string[] = [];

  for (const t of all) {
    const hist = (await prisma.stockHistory.findMany({ where: { stock_ticker: t }, orderBy: { date: 'asc' }, select: { date: true, close: true } }))
      .filter(h => h.close > 0);
    const ops = OPERATIONS.filter(o => o.ticker === t);

    // 1. Opérations officielles
    for (const o of ops) {
      const d0 = Date.parse(o.date);
      const idx = hist.map((h, i) => ({ h, i })).filter(({ h }) => Math.abs(h.date.getTime() - d0) <= 10 * DAY && true);
      let best: { i: number; jump: number } | null = null;
      for (const { i } of idx) {
        if (i === 0) continue;
        const jump = hist[i - 1].close / hist[i].close;
        if (!best || Math.abs(Math.log(jump)) > Math.abs(Math.log(best.jump))) best = { i, jump };
      }
      const before = hist.filter(h => h.date.getTime() < d0 - 2 * DAY).slice(-10).map(h => h.close);
      const after = hist.filter(h => h.date.getTime() > d0 + 2 * DAY).slice(0, 10).map(h => h.close);
      let etat: string, seance = '';
      const levelRatio = before.length >= 3 && after.length >= 3 ? median(before) / median(after) : NaN;
      if (hist.length === 0 || hist[0].date.getTime() > d0 - 3 * DAY || before.length < 3) etat = 'SANS DONNÉES';
      else if (best && Math.abs(best.jump / o.ratio - 1) < 0.12) { etat = 'BRUT'; seance = iso(hist[best.i].date); }
      else if (Number.isFinite(levelRatio) && Math.abs(levelRatio / o.ratio - 1) < 0.15) { etat = 'BRUT (saut étalé)'; seance = best ? iso(hist[best.i].date) : ''; }
      else if (Number.isFinite(levelRatio) && Math.abs(levelRatio - 1) < 0.15) etat = 'AJUSTÉ';
      else etat = 'DOUTEUX';
      rows.push({
        ticker: t, type: o.type, date_officielle: o.date, ratio: +o.ratio.toFixed(4), parite: o.parity, etat, seance_du_saut: seance,
        saut_max: best ? +best.jump.toFixed(3) : '', niveau_avant_apres: Number.isFinite(levelRatio) ? +levelRatio.toFixed(3) : '',
        premiere_seance: hist[0] ? iso(hist[0].date) : '', source: o.source,
      });
    }

    // 2. Sauts inexpliqués (durables, hors opération et dividende)
    for (let i = 1; i < hist.length - 5; i++) {
      const r = hist[i].close / hist[i - 1].close;
      if (Math.abs(r - 1) <= 0.09) continue;
      const t0 = hist[i].date.getTime();
      if (ops.some(o => Math.abs(Date.parse(o.date) - t0) <= 12 * DAY)) continue;
      const div = dividends.find(d => d.stock_ticker === t && Math.abs(d.ex_date.getTime() - t0) <= 3 * DAY);
      if (div) {
        const drop = hist[i - 1].close - hist[i].close;
        const amount = div.gross_amount ?? div.amount ?? 0;
        if (drop > 0 && amount > 0 && drop <= amount * 1.6 + hist[i - 1].close * 0.075) continue;
      }
      // Durable : les 5 séances suivantes restent près du nouveau niveau
      const next = median(hist.slice(i + 1, i + 6).map(h => h.close));
      if (Math.abs(next / hist[i].close - 1) > 0.1) continue; // pic isolé, revient : erreur de saisie, pas une opération
      unexplained.push(`${t} ${iso(hist[i - 1].date)} → ${iso(hist[i].date)} : ${hist[i - 1].close} → ${hist[i].close} (${((r - 1) * 100).toFixed(1)} %, rapport ${(1 / r).toFixed(3)})${div ? ' · dividende ±3 j' : ''}`);
    }
  }

  const head = Object.keys(rows[0]);
  fs.writeFileSync(path.join(__dirname, '..', '..', 'exports', 'operations-analyse.csv'),
    [head.join(';'), ...rows.map(r => head.map(h => String(r[h] ?? '').replace(/;/g, ',')).join(';'))].join('\n'));

  const byState = new Map<string, number>();
  rows.forEach(r => byState.set(String(r.etat), (byState.get(String(r.etat)) ?? 0) + 1));
  console.log(`Opérations officielles : ${rows.length} — ` + [...byState].map(([k, v]) => `${k} ${v}`).join(', '));
  for (const r of rows) console.log(`  ${String(r.ticker).padEnd(6)} ${r.type.toString().padEnd(5)} ${r.date_officielle} ×${String(r.ratio).padEnd(7)} ${String(r.etat).padEnd(18)} saut ${r.saut_max} le ${r.seance_du_saut || '—'} · niveau ${r.niveau_avant_apres} · base depuis ${r.premiere_seance}`);
  console.log(`\nSauts durables > 9 % inexpliqués : ${unexplained.length}`);
  unexplained.forEach(u => console.log('  ' + u));
  void tickers;
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
