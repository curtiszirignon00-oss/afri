/**
 * Étape 3 du chantier dividendes — rapprochement en LECTURE SEULE.
 *
 *   npx tsx scripts/dividends/reconcileDividends.ts [--from=2021] [--to=2025]
 *
 * Compare, pour chaque titre et chaque exercice :
 *   - BRVM : CorporateAction DIVIDEND (net après IRVM, somme des versements de l'exercice) ;
 *   - site : AnnualFinancials.dividend (ce que le site affiche : net, ajusté des
 *     fractionnements / attributions au nombre d'actions actuel) ;
 *   - Richbourse : page publique (exercice 2025 seulement), exports/richbourse-2025.csv.
 *
 * Classement : identique · ajustement (site = BRVM ÷ k, k = facteur connu du titre) ·
 * écart IRVM (rapport 0,88 ou 1/0,88) · écart · manquant sur le site · absent de la BRVM.
 * La valeur proposée garde la convention du site : BRVM net ÷ k.
 *
 * Sorties : exports/rapprochement-dividendes.csv (tout) et
 *           exports/corrections-dividendes-proposees.csv (ce qui changerait sur le site).
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { readCsv } from './csv';

const OUT = path.join(__dirname, '..', '..', 'exports');
const arg = (k: string, d: number) => Number(process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1] ?? d);
const FROM = arg('from', 2021), TO = arg('to', 2025);

/**
 * Facteurs d'ajustement connus (le site divise les dividendes passés par k pour les ramener
 * au nombre d'actions actuel) — audit des fondamentaux de nov. 2026.
 */
const KNOWN_FACTORS: Record<string, number[]> = {
  SNTS: [10], SLBC: [10], SIBC: [2],
  BOAB: [1.5, 1.6, 2], BOABF: [1.5, 1.6, 2], BOAC: [1.5, 1.6, 2], BOAM: [1.5, 1.6, 2], BOAN: [1.5, 1.6, 2], BOAS: [1.5, 1.6, 2],
};
const near = (a: number, b: number, tol = 0.006) => Math.abs(a / b - 1) <= tol;
const round = (v: number) => Math.round(v * 10_000) / 10_000;
const num = (s: string) => Number(String(s).replace(/[\s  ]/g, '').replace(',', '.'));

const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return '';
  const head = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [head.join(';'), ...rows.map(r => head.map(h => esc(r[h])).join(';'))].join('\n');
};

(async () => {
  const [divs, annual, stocks] = await Promise.all([
    prisma.corporateAction.findMany({ where: { type: 'DIVIDEND', fiscal_year: { gte: FROM, lte: TO } }, orderBy: { ex_date: 'asc' } }),
    prisma.annualFinancials.findMany({ where: { year: { gte: FROM, lte: TO } }, select: { stock_ticker: true, year: true, dividend: true } }),
    prisma.stock.findMany({ select: { symbol: true, is_active: true } }),
  ]);
  const rb = new Map(
    fs.existsSync(path.join(OUT, 'richbourse-2025.csv'))
      ? readCsv(path.join(OUT, 'richbourse-2025.csv')).map(r => [r.ticker, r])
      : [],
  );

  const brvm = new Map<string, { net: number; exDates: string[]; notes: string[] }>();
  for (const d of divs) {
    const k = `${d.stock_ticker}|${d.fiscal_year}`;
    const cur = brvm.get(k) ?? { net: 0, exDates: [], notes: [] };
    cur.net = round(cur.net + (d.amount ?? 0));
    cur.exDates.push(d.ex_date.toISOString().slice(0, 10));
    if (d.note) cur.notes.push(d.note);
    brvm.set(k, cur);
  }
  const site = new Map(annual.map(a => [`${a.stock_ticker}|${a.year}`, a.dividend]));

  const rows: Record<string, unknown>[] = [];
  const proposals: Record<string, unknown>[] = [];
  for (const s of stocks.filter(x => x.is_active !== false).map(x => x.symbol).sort()) {
    for (let y = FROM; y <= TO; y++) {
      const k = `${s}|${y}`;
      const b = brvm.get(k);
      const v = site.get(k);
      const siteVal = v == null ? null : v;
      const rich = y === 2025 ? rb.get(s) : undefined;
      const richNet = rich ? num(rich.net) : null;
      if (!b && !siteVal) continue; // ni dividende BRVM ni dividende affiché

      let statut: string, facteur: number | null = null, propose: number | null = null;
      if (!b) {
        statut = 'absent de la BRVM';
      } else if (!siteVal) {
        statut = 'manquant sur le site';
        const f = KNOWN_FACTORS[s]?.[0];
        propose = b.net; // pas de facteur appliqué : à confirmer pour les titres ajustés
        if (f) statut += ` (titre ajusté ÷${KNOWN_FACTORS[s].join('/÷')} : facteur à confirmer)`;
      } else if (near(siteVal, b.net)) {
        statut = 'identique';
      } else if ((facteur = (KNOWN_FACTORS[s] ?? []).find(f => near(siteVal, b.net / f)) ?? null)) {
        statut = `ajustement ÷${facteur}`;
      } else if (near(siteVal, b.net / 0.88, 0.003) || near(siteVal, b.net * 0.88, 0.003)) {
        statut = siteVal > b.net ? 'écart IRVM (site = brut ?)' : 'écart IRVM (site = net de net ?)';
        propose = b.net;
      } else {
        statut = 'écart';
        propose = b.net;
      }

      const richEcart = richNet != null && b ? !near(richNet, b.net, 0.002) : false;
      const row = {
        ticker: s, exercice: y,
        brvm_net: b?.net ?? '', site: siteVal ?? '', richbourse_net: richNet ?? '',
        rapport_site_brvm: b && siteVal ? round(siteVal / b.net) : '',
        statut, facteur: facteur ?? '',
        ecart_richbourse: richEcart ? 'oui' : '',
        detachement_brvm: b?.exDates.join(' + ') ?? '', detachement_richbourse: rich?.detachement ?? '',
        notes: b?.notes.join(' | ') ?? '',
      };
      rows.push(row);
      if (propose != null && !near(propose, siteVal ?? -1)) {
        proposals.push({ ticker: s, exercice: y, site_actuel: siteVal ?? '', propose, richbourse_net: richNet ?? '', motif: statut });
      }
    }
  }

  fs.writeFileSync(path.join(OUT, 'rapprochement-dividendes.csv'), toCsv(rows));
  fs.writeFileSync(path.join(OUT, 'corrections-dividendes-proposees.csv'), toCsv(proposals));

  const count = new Map<string, number>();
  rows.forEach(r => { const k = String(r.statut).replace(/ \(.*\)$/, '').replace(/÷[\d.]+/, '÷k'); count.set(k, (count.get(k) ?? 0) + 1); });
  console.log(`Rapprochement ${FROM}–${TO} : ${rows.length} couples titre × exercice`);
  for (const [k, v] of [...count].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(28)} ${v}`);
  const rbDiff = rows.filter(r => r.ecart_richbourse === 'oui');
  console.log(`\nExercice 2025 — BRVM ≠ Richbourse : ${rbDiff.length}`);
  rbDiff.forEach(r => console.log(`  ${r.ticker} BRVM ${r.brvm_net} · Richbourse ${r.richbourse_net} · site ${r.site}`));
  console.log('\nÀ examiner (hors identique / ajustement) :');
  rows.filter(r => !/^identique|^ajustement/.test(String(r.statut)))
    .forEach(r => console.log(`  ${String(r.ticker).padEnd(6)} ${r.exercice}  BRVM ${String(r.brvm_net).padStart(9)}  site ${String(r.site).padStart(9)}  ${r.statut}${r.notes ? '  — ' + String(r.notes).slice(0, 90) : ''}`));
  console.log(`\nFichiers : exports/rapprochement-dividendes.csv, exports/corrections-dividendes-proposees.csv (${proposals.length} propositions)`);
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
