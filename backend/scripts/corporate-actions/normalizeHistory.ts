/**
 * Remet l'historique des cours dans UNE échelle cohérente (base actuelle de titres).
 *
 *   npx tsx scripts/corporate-actions/normalizeHistory.ts            (simulation)
 *   npx tsx scripts/corporate-actions/normalizeHistory.ts --apply
 *
 * Constat (24/11/2026) : l'historique d'avant 2018 mélange cours bruts et cours déjà ajustés
 * aux fractionnements / attributions (imports successifs), et certains sauts ne tombent pas à la
 * date officielle (BOA Bénin : −50 % le 20/08/2024, ex-droit officiel le 03/09/2024). La BRVM
 * limite la variation à ±7,5 % hors détachement : un saut égal à une parité officielle du titre,
 * hors jour de dividende, est donc un changement d'échelle des données, pas un mouvement de marché.
 *
 * Méthode : on parcourt l'historique du plus récent au plus ancien en gardant l'échelle
 * courante. Quand le rapport entre une clôture et la suivante dépasse ±9 % et vaut (à ±8 %)
 * une parité officielle du titre, ou un produit de deux parités, ou leur inverse (séance isolée
 * restée brute), l'échelle change : les cours plus anciens sont divisés d'autant et les volumes
 * multipliés. Les séances de dividende (±3 j) et les opérations ajustées à la lecture (SNTS 2026,
 * SAFCA DPS 2026 : saut présent à la bonne date) sont exclues.
 *
 * Écriture : sauvegarde JSON des lignes modifiées dans backups/, puis mise à jour.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { OPERATIONS, READ_TIME_OPS } from './operations';
import { abjcCopiedRange } from './removeAbjcCopy';

const apply = process.argv.includes('--apply');
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const symbols = (await prisma.stock.findMany({ select: { symbol: true } })).map(s => s.symbol);
  const dividends = await prisma.corporateAction.findMany({ where: { type: 'DIVIDEND' }, select: { stock_ticker: true, ex_date: true } });
  const changes: { id: string; ticker: string; date: string; before: { open: number; high: number; low: number; close: number; volume: number }; factor: number }[] = [];
  const report: string[] = [];
  const residual: string[] = [];
  // Séances ABJC copiées de SDSC : supprimées par removeAbjcCopy.ts, ignorées ici
  const abjcCopy = new Set((await abjcCopiedRange()).ids);

  for (const t of symbols) {
    const ops = OPERATIONS.filter(o => o.ticker === t && !READ_TIME_OPS.some(r => r.ticker === t && r.date === o.date));
    const hist = (await prisma.stockHistory.findMany({ where: { stock_ticker: t }, orderBy: { date: 'asc' } }))
      .filter(h => h.close > 0 && !abjcCopy.has(h.id));
    if (hist.length < 2) continue;
    // Parités candidates : chacune et les produits deux à deux (attribution + fractionnement
    // la même année), avec la date de l'opération ; seuls les écarts > 9 % comptent.
    const cands: { R: number; dates: number[] }[] = [];
    const addCand = (R: number, dates: number[]) => { if (R > 1.09) cands.push({ R, dates }); };
    ops.forEach((a, i) => {
      addCand(a.ratio, [Date.parse(a.date)]);
      ops.slice(i + 1).forEach(b => addCand(a.ratio * b.ratio, [Date.parse(a.date), Date.parse(b.date)]));
    });
    /**
     * Parité qui explique un rapport r (ou son inverse). Une grande parité (≥ 3) ne se confond pas
     * avec un mouvement de marché (≥ ×1,4 : impossible en une séance) : acceptée à toute date (séries héritées ajustées en avance,
     * ex. Bolloré ÷50 dès 2015 pour un fractionnement de 2017). Une petite parité doit tomber à
     * moins de 90 jours d'une opération officielle de même parité (évite de prendre une hausse
     * de 28 % pour l'attribution ×1,3 de BOA Niger).
     */
    const match = (r: number, at: number, tol: number): number | null => {
      for (const c of cands) {
        // ≥ ×1,4 : impossible en une séance (limite ±7,5 %), donc forcément un changement d'échelle
        const near = c.R >= 1.4 || c.dates.some(d => Math.abs(d - at) <= 90 * DAY);
        if (!near) continue;
        if (Math.abs(r / c.R - 1) < tol) return c.R;
        if (Math.abs(r * c.R - 1) < tol) return 1 / c.R;
      }
      return null;
    };
    const quiet = (d: Date) =>
      dividends.some(x => x.stock_ticker === t && Math.abs(x.ex_date.getTime() - d.getTime()) <= 3 * DAY) ||
      READ_TIME_OPS.some(r => r.ticker === t && Math.abs(Date.parse(r.date) - d.getTime()) <= 3 * DAY);

    // Facteur total d'une séance = séance isolée (étape 1) × changement d'échelle (étape 2)
    const spike = new Array(hist.length).fill(1);
    const seam = new Array(hist.length).fill(1);
    const shifts: string[] = [];
    const adj = (i: number) => hist[i].close / (spike[i] * seam[i]);

    // 1. Séances isolées dans la mauvaise échelle (1 à 3 séances qui s'écartent de LEURS DEUX
    //    voisines d'une même parité, ex. 02/01/2017 brut au milieu de cours ajustés)
    if (cands.length) {
      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (let L = 1; L <= 3; L++) {
          for (let i = 1; i + L < hist.length; i++) {
            const seg = Array.from({ length: L }, (_, k) => adj(i + k)).sort((a, b) => a - b);
            const m = seg[Math.floor(L / 2)];
            const r1 = m / adj(i - 1), r2 = m / adj(i + L);
            if (Math.abs(r1 - 1) <= 0.09 || Math.abs(r2 - 1) <= 0.09 || (r1 > 1) !== (r2 > 1)) continue;
            if (quiet(hist[i].date) || quiet(hist[i + L].date)) continue;
            const f1 = match(r1, hist[i].date.getTime(), 0.25), f2 = match(r2, hist[i].date.getTime(), 0.25);
            if (f1 == null || f1 !== f2) continue;
            for (let k = 0; k < L; k++) spike[i + k] *= f1;
            shifts.push(`${iso(hist[i].date)}${L > 1 ? `+${L - 1}` : ''} isolée ${f1 >= 1 ? '÷' + +f1.toFixed(3) : '×' + +(1 / f1).toFixed(3)}`);
            changed = true;
          }
        }
        if (!changed) break;
      }
    }

    // 2. Changements d'échelle durables, du plus récent au plus ancien : un saut égal à une
    //    parité officielle hors jour de dividende → tout l'historique plus ancien est remis à l'échelle
    for (let i = hist.length - 2; i >= 0; i--) {
      seam[i] = seam[i + 1];
      if (!cands.length) continue;
      const r = adj(i) / adj(i + 1);
      if (Math.abs(r - 1) <= 0.09 || quiet(hist[i + 1].date)) continue;
      const f = match(r, hist[i + 1].date.getTime(), 0.08);
      if (f == null) continue;
      seam[i] *= f;
      shifts.push(`${iso(hist[i].date)}→${iso(hist[i + 1].date)} ${f >= 1 ? '÷' + +f.toFixed(3) : '×' + +(1 / f).toFixed(3)}`);
    }
    const scale = hist.map((_, i) => spike[i] * seam[i]);

    let n = 0;
    hist.forEach((h, i) => {
      if (Math.abs(scale[i] - 1) < 1e-9) return;
      n++;
      changes.push({ id: h.id, ticker: t, date: iso(h.date), before: { open: h.open, high: h.high, low: h.low, close: h.close, volume: h.volume }, factor: scale[i] });
    });
    if (n) report.push(`${t.padEnd(6)} ${String(n).padStart(5)} séances remises à l'échelle · ${shifts.join(' · ')}`);

    // Contrôle : sauts restants > 9 % après remise à l'échelle (hors dividende / ajustement à la lecture)
    for (let i = 1; i < hist.length; i++) {
      const a = hist[i - 1].close / scale[i - 1], b = hist[i].close / scale[i];
      // Séances espacées (données clairsemées, suspension) : la limite se cumule
      const days = Math.round((hist[i].date.getTime() - hist[i - 1].date.getTime()) / DAY);
      const sessions = Math.max(1, Math.round(days * 5 / 7));
      const limit = Math.pow(1.075, sessions) - 1 + 0.015;
      if (Math.abs(Math.log(b / a)) > Math.log(1 + limit) && !quiet(hist[i].date)) residual.push(`${t} ${iso(hist[i - 1].date)}→${iso(hist[i].date)} ${a.toFixed(1)}→${b.toFixed(1)} (${((b / a - 1) * 100).toFixed(1)} %)`);
    }
  }

  console.log(`\nSéances à remettre à l'échelle : ${changes.length} sur ${report.length} titres`);
  report.forEach(r => console.log('  ' + r));
  console.log(`\nSauts > 9 % restants (hors dividendes et opérations ajustées à la lecture) : ${residual.length}`);
  residual.forEach(r => console.log('  ' + r));

  if (apply && changes.length) {
    const dir = path.join(__dirname, '..', '..', 'backups'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `history-normalize-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(changes));
    console.log(`\nSauvegarde : ${file}`);
    const write = (c: typeof changes[number]) => prisma.stockHistory.update({
      where: { id: c.id },
      data: {
        open: c.before.open / c.factor, high: c.before.high / c.factor, low: c.before.low / c.factor,
        close: c.before.close / c.factor, volume: Math.round(c.before.volume * c.factor),
      },
    });
    const retry = async (c: typeof changes[number]) => {
      for (let a = 1; ; a++) { try { return await write(c); } catch (e) { if (a >= 3) throw e; await new Promise(r => setTimeout(r, 2000 * a)); } }
    };
    for (let i = 0; i < changes.length; i += 10) await Promise.all(changes.slice(i, i + 10).map(retry));
    console.log(`Écrit : ${changes.length} séances.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
