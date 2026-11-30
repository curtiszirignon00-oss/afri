/**
 * Primes de risque pays Damodaran, mise à jour de juillet 2026 (ctrypremJuly26.xlsx, feuille
 * « ERPs by country »), pour les huit pays de l'UEMOA présents à la BRVM.
 *
 *   npx tsx scripts/importCountryPremiums2026.ts           → simulation
 *   npx tsx scripts/importCountryPremiums2026.ts --apply   → écrit (nouvelles lignes datées du 01/07/2026)
 *
 * Correction du 24/11/2026 : la fiche de janvier enregistrait comme « erp » la prime TOTALE de la
 * Côte d'Ivoire (8,21 % = prime mature 4,72 % + prime pays 3,49 %), et le moteur y ajoutait la prime
 * pays une seconde fois. Ici erp = prime d'un marché mature, crp = prime du pays.
 * Mature market premium juillet 2026 = 4,42 % (États-Unis) − 0,22 % (écart de défaut US) = 4,20 %.
 * Les lignes existantes ne sont pas modifiées : le moteur prend la plus récente de chaque pays.
 */
import prisma from '../src/config/prisma';

const AS_OF = new Date('2026-07-01T00:00:00Z');
const MATURE_ERP = 0.042;
// pays tel qu'écrit dans Stock.country (la Côte d'Ivoire garde l'écriture de la fiche existante)
const ROWS = [
  { country: "Cote d'Ivoire", rating: 'Ba2', default_spread: 0.023956, crp: 0.037239 },
  { country: 'Bénin', rating: 'B1', default_spread: 0.035840, crp: 0.055713 },
  { country: 'Togo', rating: 'B3', default_spread: 0.051748, crp: 0.080442 },
  { country: 'Sénégal', rating: 'Caa1', default_spread: 0.059702, crp: 0.092806 },
  { country: 'Burkina Faso', rating: 'Caa1', default_spread: 0.059702, crp: 0.092806 },
  { country: 'Mali', rating: 'Caa2', default_spread: 0.071680, crp: 0.111426 },
  { country: 'Niger', rating: 'Caa3', default_spread: 0.079634, crp: 0.123790 }
];

(async () => {
  const apply = process.argv.includes('--apply');
  for (const r of ROWS) {
    const exists = await prisma.countryRiskPremium.findFirst({ where: { country: r.country, as_of: AS_OF } });
    console.log(`${r.country.padEnd(14)} ${r.rating.padEnd(5)} prime mature ${(MATURE_ERP * 100).toFixed(2)} % + prime pays ${(r.crp * 100).toFixed(2)} % = ${((MATURE_ERP + r.crp) * 100).toFixed(2)} % · écart de défaut ${(r.default_spread * 100).toFixed(2)} %${exists ? ' (déjà en base)' : ''}`);
    if (apply && !exists) {
      await prisma.countryRiskPremium.create({ data: { country: r.country, erp: MATURE_ERP, crp: r.crp, default_spread: r.default_spread, rating: r.rating, as_of: AS_OF, source: 'Damodaran ctrypremJuly26.xlsx' } });
    }
  }
  console.log(apply ? '\nÉcrit.' : '\nSIMULATION — relancer avec --apply.');
  await prisma.$disconnect();
})();
