/**
 * Coût du capital en FCFA — primes de risque pays et taux sans risque (correction du 24/11/2026).
 *
 *   Ke = taux sans risque FCFA + β_L × (prime d'un marché mature + prime pays du titre)
 *
 * - Taux sans risque FCFA = rendement des emprunts d'État ivoiriens à 10 ans (TPCI, 5,8 %) moins
 *   l'écart de défaut de la Côte d'Ivoire : le rendement d'un État noté Ba2 contient un risque de
 *   défaut, déjà compté par la prime pays (méthode Damodaran pour un taux local).
 * - Prime mature et primes pays : Damodaran, juillet 2026 (ctrypremJuly26.xlsx). La fiche de
 *   janvier 2026 enregistrait la prime TOTALE ivoirienne (8,21 %) comme prime mature, et le moteur
 *   y ajoutait la prime pays (3,49 %) : le risque pays était compté deux fois.
 * Une fiche CountryRiskPremium plus récente en base (avec default_spread) prime sur cette table.
 */
export const SOVEREIGN_FCFA_10Y = 0.058;

export type CountryPremium = { country: string; rating: string; erp: number; crp: number; defaultSpread: number; asOf: string; source: string };

const MATURE_ERP_2026_07 = 0.042;
const TABLE_2026_07: Record<string, Omit<CountryPremium, 'erp' | 'asOf' | 'source'>> = {
  "cote d'ivoire": { country: "Côte d'Ivoire", rating: 'Ba2', crp: 0.037239, defaultSpread: 0.023956 },
  benin: { country: 'Bénin', rating: 'B1', crp: 0.055713, defaultSpread: 0.03584 },
  togo: { country: 'Togo', rating: 'B3', crp: 0.080442, defaultSpread: 0.051748 },
  senegal: { country: 'Sénégal', rating: 'Caa1', crp: 0.092806, defaultSpread: 0.059702 },
  'burkina faso': { country: 'Burkina Faso', rating: 'Caa1', crp: 0.092806, defaultSpread: 0.059702 },
  mali: { country: 'Mali', rating: 'Caa2', crp: 0.111426, defaultSpread: 0.07168 },
  niger: { country: 'Niger', rating: 'Caa3', crp: 0.12379, defaultSpread: 0.079634 }
};
const TABLE_AS_OF = '2026-07-01';
export const DEFAULT_COUNTRY_KEY = "cote d'ivoire";

/** « Côte d’Ivoire » → « cote d'ivoire ». */
export function countryKey(country: string | null | undefined): string {
  return (country ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, "'").trim().toLowerCase();
}

type DbPremium = { country: string; erp: number; crp: number; default_spread?: number | null; rating?: string | null; as_of: Date; source?: string | null };

/**
 * Prime du pays du titre : fiche en base si elle est au nouveau format (default_spread renseigné)
 * et au moins aussi récente que la table de juillet 2026 ; sinon la table. Pays inconnu → Côte d'Ivoire.
 */
export function resolveCountryPremium(country: string | null | undefined, dbRows: DbPremium[] = []): CountryPremium & { fallbackToDefault: boolean } {
  const wanted = countryKey(country) || DEFAULT_COUNTRY_KEY;
  const key = TABLE_2026_07[wanted] ? wanted : DEFAULT_COUNTRY_KEY;
  const db = dbRows
    .filter((r) => countryKey(r.country) === key && r.default_spread != null && r.as_of.toISOString().slice(0, 10) >= TABLE_AS_OF)
    .sort((a, b) => b.as_of.getTime() - a.as_of.getTime())[0];
  const base = db
    ? { country: db.country, rating: db.rating ?? TABLE_2026_07[key].rating, erp: db.erp, crp: db.crp, defaultSpread: db.default_spread!, asOf: db.as_of.toISOString().slice(0, 10), source: db.source ?? 'Damodaran' }
    : { ...TABLE_2026_07[key], erp: MATURE_ERP_2026_07, asOf: TABLE_AS_OF, source: 'Damodaran, juillet 2026' };
  return { ...base, fallbackToDefault: key !== wanted };
}

/** Taux sans risque FCFA : TPCI 10 ans moins l'écart de défaut de la Côte d'Ivoire. */
export function risklessRateFCFA(dbRows: DbPremium[] = []): number {
  return SOVEREIGN_FCFA_10Y - resolveCountryPremium(DEFAULT_COUNTRY_KEY, dbRows).defaultSpread;
}
