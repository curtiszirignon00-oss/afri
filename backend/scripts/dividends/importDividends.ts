/**
 * Étape 2 du chantier dividendes — import dans CorporateAction (type DIVIDEND).
 *
 *   npx tsx scripts/dividends/importDividends.ts            (simulation, rien n'est écrit)
 *   npx tsx scripts/dividends/importDividends.ts --apply
 *
 * Entrée : exports/dividendes-brvm.csv (fetchBrvmDividends.ts).
 * Toutes les lignes sont écrites en verified=false : le moteur du portefeuille réel ne crédite
 * que les dividendes vérifiés, et la validation se fait à l'étape 3 (rapprochement).
 * Une ligne déjà vérifiée (verified=true) n'est jamais modifiée.
 * Clé : (stock_ticker, type, ex_date). Sans date ex-dividende ou sans montant net → non importé, listé.
 */
import path from 'path';
import prisma from '../../src/config/prisma';
import { readCsv } from './csv';

const apply = process.argv.includes('--apply');
const day = (s: string) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const numOrNull = (s: string) => (s === '' || s == null ? null : Number(s));

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — ajouter --apply pour écrire');
  const rows = readCsv(path.join(__dirname, '..', '..', 'exports', 'dividendes-brvm.csv'));
  const symbols = new Set((await prisma.stock.findMany({ select: { symbol: true } })).map(s => s.symbol));
  const existing = new Map(
    (await prisma.corporateAction.findMany({ where: { type: 'DIVIDEND' } }))
      .map(a => [`${a.stock_ticker}|${a.ex_date.toISOString().slice(0, 10)}`, a]),
  );

  const skipped: string[] = [];
  let created = 0, updated = 0, keptVerified = 0, same = 0;
  const writes: (() => Promise<unknown>)[] = [];
  const seen = new Set<string>();

  for (const r of rows) {
    const label = `${r.ticker} exo ${r.exercice || '?'} (paiement ${r.paiement || '?'})`;
    if (!symbols.has(r.ticker)) { skipped.push(`${label} : titre absent de la base`); continue; }
    const exDate = day(r.exDate);
    const net = numOrNull(r.montantNet);
    if (!exDate) { skipped.push(`${label} : date ex-dividende absente`); continue; }
    if (net == null || !Number.isFinite(net)) { skipped.push(`${label} : montant net inconnu (« ${r.montantBrvm || 'vide'} »)`); continue; }
    const key = `${r.ticker}|${r.exDate}`;
    if (seen.has(key)) { skipped.push(`${label} : deux dividendes à la même date ex-dividende`); continue; }
    seen.add(key);

    const note = [r.correction, r.alertes].filter(Boolean).join(' · ') || null;
    const data = {
      amount: net,
      gross_amount: numOrNull(r.montantBrut),
      tax_rate: numOrNull(r.tauxIrvm),
      fiscal_year: numOrNull(r.exercice),
      announce_date: day(r.annonce),
      payment_date: day(r.paiement),
      avis_url: r.avisUrl || null,
      source: r.correction ? 'brvm.org ESV + correction manuelle' : 'brvm.org ESV',
      note,
    };
    const ex = existing.get(key);
    if (ex?.verified) { keptVerified++; continue; }
    if (ex) {
      const changed = (Object.keys(data) as (keyof typeof data)[]).some(k => {
        const a = ex[k as keyof typeof ex], b = data[k];
        return (a instanceof Date ? a.getTime() : a ?? null) !== (b instanceof Date ? b.getTime() : b ?? null);
      });
      if (!changed) { same++; continue; }
      updated++;
      writes.push(() => prisma.corporateAction.update({ where: { id: ex.id }, data }));
    } else {
      created++;
      writes.push(() => prisma.corporateAction.create({
        data: { ...data, stock_ticker: r.ticker, type: 'DIVIDEND', ex_date: exDate, verified: false },
      }));
    }
  }

  // Lignes non vérifiées issues d'un import précédent et absentes de la liste consolidée
  // (ex. date ex-dividende corrigée → nouvelle clé) : supprimées. Les lignes vérifiées restent.
  const stale = [...existing.entries()].filter(([k, a]) => !seen.has(k) && !a.verified && a.source?.startsWith('brvm.org'));
  stale.forEach(([k, a]) => writes.push(() => prisma.corporateAction.delete({ where: { id: a.id } })));

  console.log(`Lignes : ${rows.length} — à créer ${created}, à mettre à jour ${updated}, identiques ${same}, vérifiées gardées ${keptVerified}, à supprimer ${stale.length}, non importées ${skipped.length}`);
  if (stale.length) console.log('Supprimées (plus dans la liste) : ' + stale.map(([k]) => k).join(', '));
  if (skipped.length) console.log('\nNon importées :\n  ' + skipped.join('\n  '));

  if (apply) {
    for (let i = 0; i < writes.length; i += 25) await Promise.all(writes.slice(i, i + 25).map(w => w()));
    console.log(`\nÉcrit : ${writes.length} lignes (verified=false).`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
