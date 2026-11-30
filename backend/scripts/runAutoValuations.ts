/**
 * Valorisation automatique (scénario de base) de tous les titres actifs.
 *
 *   npx tsx scripts/runAutoValuations.ts                 → simulation, tableau récapitulatif
 *   npx tsx scripts/runAutoValuations.ts --ticker=SNTS   → un seul titre, avec le détail
 *   npx tsx scripts/runAutoValuations.ts --apply         → enregistre et publie les calculs
 *
 * Le moteur est celui du site (afribourse/src/lib/valuation/auto.ts) : le script,
 * la feuille de calcul de l'administration et la note du score donnent le même chiffre.
 * À lancer depuis un poste où le dépôt complet est présent (le serveur ne l'exécute pas).
 */
import prisma from '../src/config/prisma';
import { getAutoValuationInputs, relativeValuationScore, saveAutoRun } from '../src/services/valuationAuto.service';
import { buildAutoValuation, type AutoValuation, type AutoValuationInput } from '../../afribourse/src/lib/valuation/auto';

const apply = process.argv.includes('--apply');
const only = process.argv.find((a) => a.startsWith('--ticker='))?.split('=')[1]?.toUpperCase();

const f0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('fr-FR'));
const pc = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} %`);

function detail(v: AutoValuation) {
  console.log(`\n=== ${v.symbol} — ${v.profile} — exercice ${v.lastFiscalYear}, en cours ${v.currentYear} (${v.basisLabel})`);
  for (const t of v.trace) {
    const val = t.value == null ? '—' : t.unit === 'pct' ? `${(t.value * 100).toFixed(1)} %` : f0(t.value);
    console.log(`  ${t.label.padEnd(58)} ${val.padStart(12)}   ${t.basis}`);
  }
  const c = v.capital;
  console.log(`  Coût des fonds propres ${(c.costOfEquity * 100).toFixed(2)} % (β ${c.betaLevered.toFixed(2)} — ${c.betaBasis})`);
  if (c.wacc != null) console.log(`  Coût du capital ${(c.wacc * 100).toFixed(2)} % (endettement ${((c.gearing ?? 0) * 100).toFixed(0)} % — ${c.gearingBasis})`);
  console.log('  Exercice   CA          REX        FCFF       RN         DPA');
  for (const y of v.projection) {
    console.log(`  ${y.year}   ${f0(y.revenue.value).padStart(10)} ${f0(y.operatingIncome.value).padStart(10)} ${f0(y.fcff).padStart(10)} ${f0(y.netIncome.value).padStart(10)} ${f0(y.dividendPerShare.value).padStart(8)}`);
  }
  for (const s of v.synthesis) {
    console.log(`  ${s.label.padEnd(22)} ${f0(s.valuePerShare).padStart(10)} F  poids ${(s.weight * 100).toFixed(0)} %${s.used ? '' : `  (écarté : ${s.reason})`}`);
  }
  console.log(`  Synthèse ${f0(v.values.weighted)} F — cours ${f0(v.price)} F — potentiel ${pc(v.upside)} — fiabilité ${v.reliability.level} ${v.reliability.reasons.join(' ; ')}`);
  for (const w of v.warnings) console.log(`  ! ${w.message}`);
}

(async () => {
  console.log(apply ? 'MODE ÉCRITURE — les calculs sont enregistrés et publiés' : 'SIMULATION — aucune écriture');
  const stocks = await prisma.stock.findMany({
    where: { is_active: true, ...(only ? { symbol: only } : {}) },
    select: { symbol: true },
    orderBy: { symbol: 'asc' }
  });

  console.log('\nTitre  Profil     Base            DCF      DDM-1    DDM-2      PER      PBR  Synthèse    Cours  Potentiel  Fiabilité');
  const failures: string[] = [];
  const computed: AutoValuation[] = [];
  let saved = 0;
  for (const { symbol } of stocks) {
    try {
      const inputs = await getAutoValuationInputs(symbol);
      if (!inputs) throw new Error('titre introuvable');
      const v = buildAutoValuation(inputs.input as unknown as AutoValuationInput);
      computed.push(v);
      console.log(
        `${symbol.padEnd(6)} ${v.profile.padEnd(10)} ${v.basisLabel.padEnd(14)} ${f0(v.values.dcf).padStart(8)} ${f0(v.values.ddmGordon).padStart(8)} ${f0(v.values.ddmTwoStage).padStart(8)} ${f0(v.values.per).padStart(8)} ${f0(v.values.pbr).padStart(8)} ${f0(v.values.weighted).padStart(9)} ${f0(v.price).padStart(8)} ${pc(v.upside).padStart(9)}  ${v.reliability.level}`
      );
      if (only) {
        detail(v);
        for (const note of inputs.context.notes) console.log(`  · ${note}`);
      }
      if (apply) {
        await saveAutoRun(symbol, { valuation: JSON.parse(JSON.stringify(v)), context: inputs.context }, 'script:runAutoValuations');
        saved++;
      }
    } catch (e) {
      failures.push(`${symbol} : ${e instanceof Error ? e.message : e}`);
    }
  }
  // Notes du score : potentiel de chaque méthode rapporté à la médiane du marché
  if (!only && computed.length) {
    const up = (v: AutoValuation, x: number | null) => (x !== null && x > 0 && v.price ? x / v.price - 1 : null);
    const med = (xs: (number | null)[]) => {
      const s = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
      if (s.length < 3) return null;
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };
    const m = {
      dcf: med(computed.map((v) => up(v, v.values.dcf))),
      ddm: med(computed.map((v) => up(v, v.values.ddm))),
      multiples: med(computed.map((v) => up(v, v.values.multiples)))
    };
    console.log(`\nPotentiels médians du marché : DCF ${pc(m.dcf)} · DDM ${pc(m.ddm)} · multiples ${pc(m.multiples)}`);
    console.log('Notes du score (DCF / DDM / multiples) :');
    const line = computed.map((v) => {
      const n = [
        relativeValuationScore(up(v, v.values.dcf), m.dcf),
        relativeValuationScore(up(v, v.values.ddm), m.ddm),
        relativeValuationScore(up(v, v.values.multiples), m.multiples)
      ].map((x) => x ?? '—').join('/');
      return `${v.symbol} ${n}`;
    });
    for (let i = 0; i < line.length; i += 6) console.log('  ' + line.slice(i, i + 6).map((x) => x.padEnd(18)).join(''));
  }
  if (failures.length) console.log(`\nNon calculés (${failures.length}) :\n  ${failures.join('\n  ')}`);
  if (apply) console.log(`\n${saved} valorisation(s) enregistrée(s).`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
