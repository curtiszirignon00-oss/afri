/**
 * Étape 3 (fin) — application du rapprochement des dividendes.
 *
 *   npx tsx scripts/dividends/applyDividendReconciliation.ts           (simulation)
 *   npx tsx scripts/dividends/applyDividendReconciliation.ts --apply
 *
 * Entrée : exports/rapprochement-dividendes.csv (reconcileDividends.ts).
 * Trois écritures, toutes sauvegardées avant dans backups/dividends-reconciliation-<date>.json :
 *   1. AnnualFinancials.dividend : corrections PROUVÉES par l'avis BRVM lu (liste ci-dessous) ;
 *   2. CorporateAction DIVIDEND verified=true pour les exercices dont le montant concorde
 *      (identique ou ajustement de fractionnement connu) — le moteur du portefeuille réel
 *      crédite alors ces dividendes ;
 *   3. StockFundamental.ex_dividend_date = dernier détachement passé de chaque titre.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { readCsv } from './csv';

const apply = process.argv.includes('--apply');
const OUT = path.join(__dirname, '..', '..', 'exports');

/** Corrections du site prouvées par la lecture de l'avis officiel (15/11/2026) */
const PROVEN: { ticker: string; year: number; value: number; source: string }[] = [
  { ticker: 'CIEC', year: 2022, value: 157.5, source: 'Avis BRVM n°136-2023 : « 157,5 FCFA net par action, au titre de l’exercice 2022 »' },
  { ticker: 'SOGC', year: 2022, value: 558, source: 'Avis BRVM n°132-2023 : « 558 FCFA net par action, au titre de l’exercice 2022 »' },
];

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const recon = readCsv(path.join(OUT, 'rapprochement-dividendes.csv'));
  const backup: Record<string, unknown> = {};

  // 1. Corrections du site
  const fixes = [];
  for (const p of PROVEN) {
    const row = await prisma.annualFinancials.findFirst({ where: { stock_ticker: p.ticker, year: p.year } });
    if (!row) { console.log(`  ${p.ticker} ${p.year} : ligne annuelle absente, ignorée`); continue; }
    if (row.dividend === p.value) continue;
    fixes.push({ id: row.id, ticker: p.ticker, year: p.year, before: row.dividend, after: p.value, source: p.source });
  }
  console.log(`\n1. Dividendes affichés corrigés : ${fixes.length}`);
  fixes.forEach(f => console.log(`   ${f.ticker} ${f.year} : ${f.before} → ${f.after}  (${f.source})`));

  // 2. Dividendes vérifiés : exercices concordants (et corrigés ci-dessus)
  const okKeys = new Set(
    recon.filter(r => /^identique|^ajustement/.test(r.statut)).map(r => `${r.ticker}|${r.exercice}`),
  );
  PROVEN.forEach(p => okKeys.add(`${p.ticker}|${p.year}`));
  const toVerify = (await prisma.corporateAction.findMany({ where: { type: 'DIVIDEND', verified: false } }))
    .filter(a => okKeys.has(`${a.stock_ticker}|${a.fiscal_year}`));
  const years = new Map<number, number>();
  toVerify.forEach(a => years.set(a.fiscal_year!, (years.get(a.fiscal_year!) ?? 0) + 1));
  console.log(`\n2. Dividendes passés en « vérifiés » : ${toVerify.length} (${[...years].sort().map(([y, n]) => `${y} : ${n}`).join(', ')})`);
  const stillUnverified = await prisma.corporateAction.count({ where: { type: 'DIVIDEND', verified: false } }) - toVerify.length;
  console.log(`   restent non vérifiés : ${stillUnverified} (exercices < 2021 non rapprochés, écarts, cas sans contrôle)`);

  // 3. Dernier détachement passé de chaque titre
  const now = new Date();
  const last = await prisma.corporateAction.groupBy({
    by: ['stock_ticker'], where: { type: 'DIVIDEND', ex_date: { lte: now } }, _max: { ex_date: true },
  });
  const funds = new Map((await prisma.stockFundamental.findMany({ select: { id: true, stock_ticker: true, ex_dividend_date: true } })).map(f => [f.stock_ticker, f]));
  const exUpdates = last
    .map(l => ({ f: funds.get(l.stock_ticker), date: l._max.ex_date! }))
    .filter(x => x.f && x.f.ex_dividend_date?.getTime() !== x.date.getTime());
  console.log(`\n3. Date du dernier détachement renseignée : ${exUpdates.length} titres`);
  console.log('   ' + exUpdates.slice(0, 12).map(x => `${x.f!.stock_ticker} ${x.date.toISOString().slice(0, 10)}`).join(' · ') + (exUpdates.length > 12 ? ' …' : ''));

  if (apply) {
    backup.annual = fixes.map(f => ({ id: f.id, ticker: f.ticker, year: f.year, dividend: f.before, corrigeEn: f.after, source: f.source }));
    backup.verified = toVerify.map(a => a.id);
    backup.exDates = exUpdates.map(x => ({ id: x.f!.id, ex_dividend_date: x.f!.ex_dividend_date }));
    const dir = path.join(__dirname, '..', '..', 'backups'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `dividends-reconciliation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 1));
    console.log(`\nSauvegarde : ${file}`);

    for (const f of fixes) {
      // Pas de champ de note sur AnnualFinancials : la source est dans PROVEN et dans la sauvegarde
      await prisma.annualFinancials.update({ where: { id: f.id }, data: { dividend: f.after } });
    }
    for (let i = 0; i < toVerify.length; i += 25) {
      await Promise.all(toVerify.slice(i, i + 25).map(a => prisma.corporateAction.update({ where: { id: a.id }, data: { verified: true } })));
    }
    for (const x of exUpdates) {
      await prisma.stockFundamental.update({ where: { id: x.f!.id }, data: { ex_dividend_date: x.date } });
    }
    console.log(`Écrit : ${fixes.length} dividendes corrigés, ${toVerify.length} vérifiés, ${exUpdates.length} dates de détachement.`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
