/**
 * Import des publications de résultats dans FinancialPublication.
 *
 *   npx tsx scripts/publications/importPublications.ts            (simulation)
 *   npx tsx scripts/publications/importPublications.ts --apply
 *
 * Entrée : exports/publications-brvm-resultats.csv (scripts/lister_publications_brvm.py) :
 * une ligne par (titre, exercice, période) = première publication de la période.
 * Clé : (stock_ticker, fiscal_year, period). Rejoue sans doublon ; met à jour une ligne
 * dont la date ou le document a changé (nouvelle collecte, règle de date corrigée).
 */
import path from 'path';
import prisma from '../../src/config/prisma';
import { readCsv } from '../dividends/csv';

const apply = process.argv.includes('--apply');

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const rows = readCsv(path.join(__dirname, '..', '..', 'exports', 'publications-brvm-resultats.csv'));
  const symbols = new Set((await prisma.stock.findMany({ select: { symbol: true } })).map(s => s.symbol));
  const existing = new Map(
    (await prisma.financialPublication.findMany()).map(p => [`${p.stock_ticker}|${p.fiscal_year}|${p.period}`, p]),
  );

  const skipped: string[] = [];
  const writes: (() => Promise<unknown>)[] = [];
  let created = 0, updated = 0, same = 0;
  for (const r of rows) {
    const label = `${r.ticker} ${r.periode} ${r.exercice}`;
    if (!symbols.has(r.ticker)) { skipped.push(`${label} : titre absent de la base`); continue; }
    if (!r.publie_le) { skipped.push(`${label} : date de publication inconnue`); continue; }
    const data = {
      published_at: new Date(`${r.publie_le}T00:00:00.000Z`),
      doc_type: r.type,
      title: r.titre,
      url: r.url,
      other_documents: r.autres_documents || null,
      note: r.alerte || null,
    };
    const key = `${r.ticker}|${Number(r.exercice)}|${r.periode}`;
    const ex = existing.get(key);
    if (!ex) {
      created++;
      writes.push(() => prisma.financialPublication.create({
        data: { ...data, stock_ticker: r.ticker, fiscal_year: Number(r.exercice), period: r.periode },
      }));
    } else if (
      ex.published_at.getTime() === data.published_at.getTime() && ex.url === data.url && ex.doc_type === data.doc_type
      && (ex.other_documents ?? null) === data.other_documents && (ex.note ?? null) === data.note && ex.title === data.title
    ) {
      same++;
    } else {
      updated++;
      writes.push(() => prisma.financialPublication.update({ where: { id: ex.id }, data }));
    }
  }

  console.log(`Lignes : ${rows.length} — à créer ${created}, à mettre à jour ${updated}, identiques ${same}, non importées ${skipped.length}`);
  if (skipped.length) console.log('Non importées :\n  ' + skipped.join('\n  '));
  if (apply) {
    // Paquets de 10, et 3 essais par écriture : la base distante coupe parfois (I/O timeout)
    const withRetry = async (w: () => Promise<unknown>) => {
      for (let attempt = 1; ; attempt++) {
        try { return await w(); } catch (e) {
          if (attempt >= 3) throw e;
          await new Promise(r => setTimeout(r, 2000 * attempt));
        }
      }
    };
    for (let i = 0; i < writes.length; i += 10) await Promise.all(writes.slice(i, i + 10).map(withRetry));
    console.log(`Écrit : ${writes.length} lignes.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
