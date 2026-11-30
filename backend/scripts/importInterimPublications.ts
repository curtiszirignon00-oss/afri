/**
 * Import des publications intermédiaires (S1, 9M) depuis le classeur de suivi
 * « Suivi_publications_BRVM_<année>.xlsx » : une feuille par titre, un tableau
 * Indicateur | Unité | <année-1> (9M) | <année> (9M).
 *
 *   npx tsx scripts/importInterimPublications.ts "<classeur.xlsx>"            → simulation
 *   npx tsx scripts/importInterimPublications.ts "<classeur.xlsx>" --apply    → écrit
 *
 * Ne sont repris que le chiffre d'affaires (ou le PNB), le résultat d'exploitation
 * et le résultat net, quand le libellé est sans ambiguïté. Montants convertis en
 * millions de FCFA. Une valeur déjà en base et différente n'est jamais écrasée.
 * Contrôle : le chiffre d'affaires de la période, rapporté à l'exercice complet de
 * la même année, doit rester dans une plage plausible — sinon la ligne est écartée
 * (libellé qui ne désigne pas le même agrégat que la base).
 */
import * as XLSX from 'xlsx';
import prisma from '../src/config/prisma';
import { StatementPeriod } from '@prisma/client';

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
const apply = process.argv.includes('--apply');

type Field = 'revenue' | 'operating_income' | 'net_income';
const LABELS: Record<string, Field> = {
  "chiffre d'affaires": 'revenue',
  "chiffre d'affaires net": 'revenue',
  pnb: 'revenue',
  'produit net bancaire': 'revenue',
  "résultat d'exploitation": 'operating_income',
  'résultat net': 'net_income',
  'résultat net consolidé': 'net_income',
  'résultat net syscohada': 'net_income'
};
const UNIT: Record<string, number> = { 'm fcfa': 1, 'mds fcfa': 1000 };
const PLAUSIBLE: Record<string, [number, number]> = { M9: [0.55, 0.92], S1: [0.3, 0.7] };

(async () => {
  if (!file) throw new Error('Chemin du classeur manquant');
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — aucune écriture');
  const wb = XLSX.readFile(file);
  const stocks = new Set((await prisma.stock.findMany({ select: { symbol: true } })).map((s) => s.symbol));

  let written = 0;
  const skipped: string[] = [];

  for (const name of wb.SheetNames) {
    if (!stocks.has(name)) continue;
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[name], { header: 1, defval: null });
    const h = rows.findIndex((r) => r && r[0] === 'Indicateur');
    if (h < 0) { skipped.push(`${name} : tableau introuvable`); continue; }

    const cols = [2, 3].map((c) => /^(\d{4})\s*\((9M|S1|T1)\)$/.exec(String(rows[h][c] ?? '').trim()));
    if (!cols[0] || !cols[1] || cols[0][2] !== cols[1][2]) { skipped.push(`${name} : en-tête de période illisible`); continue; }
    const period = (cols[0][2] === '9M' ? 'M9' : cols[0][2]) as StatementPeriod;
    const years = [Number(cols[0][1]), Number(cols[1][1])];

    const values: Record<number, Partial<Record<Field, number>>> = { [years[0]]: {}, [years[1]]: {} };
    let mixed = false;
    for (let i = h + 1; i < rows.length && rows[i] && rows[i][0]; i += 1) {
      const label = String(rows[i][0]).trim().toLowerCase();
      // « Chiffre d'affaires 9M » dans une feuille S1 : le tableau ne suit pas son en-tête.
      if (/^chiffre d'affaires\s+(9m|s1|t1)$/.test(label)) mixed = true;
      const field = LABELS[label];
      const unit = UNIT[String(rows[i][1] ?? '').trim().toLowerCase()];
      if (!field || !unit) continue;
      years.forEach((y, k) => {
        const v = rows[i][2 + k];
        if (typeof v === 'number' && Number.isFinite(v) && values[y][field] === undefined) values[y][field] = v * unit;
      });
    }
    if (mixed && values[years[1]].revenue === undefined) { skipped.push(`${name} : libellés d'une autre période que l'en-tête (${cols[0][2]}) — à saisir à la main`); continue; }

    // Exercice complet de comparaison : états détaillés, sinon table annuelle.
    const [fs, annual, existing] = await Promise.all([
      prisma.financialStatement.findUnique({ where: { stock_ticker_year_period: { stock_ticker: name, year: years[0], period: 'FY' } } }),
      prisma.annualFinancials.findUnique({ where: { stock_ticker_year: { stock_ticker: name, year: years[0] } } }),
      prisma.financialStatement.findMany({ where: { stock_ticker: name, period, year: { in: years } } })
    ]);
    const fyRevenue = fs?.revenue ?? annual?.revenue ?? null;
    const prior = values[years[0]].revenue;
    if (prior !== undefined && fyRevenue) {
      const share = prior / fyRevenue;
      const [lo, hi] = PLAUSIBLE[period] ?? [0.1, 0.5];
      if (share < lo || share > hi) {
        skipped.push(`${name} : chiffre d'affaires ${cols[0][2]} ${years[0]} = ${(share * 100).toFixed(0)} % de l'exercice en base (${Math.round(fyRevenue)}) — agrégat différent, écarté`);
        continue;
      }
    }

    for (const year of years) {
      const v = values[year];
      if (Object.keys(v).length === 0) continue;
      const cur = existing.find((e) => e.year === year);
      const data: Partial<Record<Field, number>> = {};
      const conflicts: string[] = [];
      for (const f of Object.keys(v) as Field[]) {
        const now = cur?.[f];
        if (now == null) data[f] = v[f];
        else if (Math.abs(now - v[f]!) > Math.max(1, Math.abs(now) * 0.005)) conflicts.push(`${f} base ${now} ≠ classeur ${v[f]}`);
      }
      const fmt = (x?: number) => (x === undefined ? '—' : Math.round(x).toLocaleString('fr-FR'));
      console.log(
        `${name.padEnd(6)} ${cols[0][2]} ${year}  CA/PNB ${fmt(v.revenue).padStart(11)}  REX ${fmt(v.operating_income).padStart(9)}  RN ${fmt(v.net_income).padStart(9)}` +
          `  ${Object.keys(data).length ? (cur ? 'complète la ligne' : 'nouvelle ligne') : 'déjà en base'}` +
          (conflicts.length ? `  ! conservé : ${conflicts.join(' ; ')}` : '')
      );
      if (apply && Object.keys(data).length) {
        await prisma.financialStatement.upsert({
          where: { stock_ticker_year_period: { stock_ticker: name, year, period } },
          create: { stock_ticker: name, year, period, ...data, source: `Suivi des publications BRVM — ${cols[0][2]} ${year}` },
          update: data
        });
        written += 1;
      }
    }
  }

  if (skipped.length) console.log(`\nÉcartés (${skipped.length}) :\n  ${skipped.join('\n  ')}`);
  if (apply) console.log(`\n${written} ligne(s) écrite(s).`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
