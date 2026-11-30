/**
 * Complète les champs vides de la fiche titre à partir de données déjà en base.
 * Ne remplace jamais une valeur existante.
 *
 *   npx tsx scripts/fillStockReferenceData.ts            → simulation
 *   npx tsx scripts/fillStockReferenceData.ts --apply    → écrit
 *
 *   - country            : déduit du suffixe du symbole BRVM (C = Côte d'Ivoire, B = Bénin,
 *                          BF = Burkina Faso, N = Niger, S = Sénégal, M = Mali, T = Togo)
 *   - shares_outstanding : repris de StockFundamental
 *   - description, website_url : repris de CompanyInfo
 */
import prisma from '../src/config/prisma';

const apply = process.argv.includes('--apply');

function countryOf(symbol: string): string | null {
  if (symbol.endsWith('BF')) return 'Burkina Faso';
  switch (symbol.slice(-1)) {
    case 'C': return "Côte d'Ivoire";
    case 'B': return 'Bénin';
    case 'N': return 'Niger';
    case 'S': return 'Sénégal';
    case 'M': return 'Mali';
    case 'T': return 'Togo';
    default: return null;
  }
}

(async () => {
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — aucune écriture');
  const stocks = await prisma.stock.findMany({ include: { fundamentals: true }, orderBy: { symbol: 'asc' } });
  const infos = new Map((await prisma.companyInfo.findMany()).map(c => [c.stock_ticker, c]));
  const count = { country: 0, shares_outstanding: 0, description: 0, website_url: 0 };
  const countries = new Map<string, string[]>();

  for (const s of stocks) {
    const info = infos.get(s.symbol);
    const data: Record<string, string | number> = {};
    const country = countryOf(s.symbol);
    if (!s.country && country) { data.country = country; countries.set(country, [...(countries.get(country) ?? []), s.symbol]); }
    const shares = s.fundamentals[0]?.shares_outstanding;
    if (s.shares_outstanding == null && shares && shares > 0) data.shares_outstanding = shares;
    if (!s.description && info?.description?.trim()) data.description = info.description.trim();
    if (!s.website_url && info?.website?.trim()) data.website_url = info.website.trim();

    for (const k of Object.keys(data)) count[k as keyof typeof count]++;
    if (apply && Object.keys(data).length) {
      // updated_at est conservé : il date la dernière cotation
      await prisma.stock.update({ where: { id: s.id }, data: { ...data, updated_at: s.updated_at ?? undefined } });
    }
  }
  console.log('Champs à compléter :', JSON.stringify(count));
  for (const [c, l] of countries) console.log(`  ${c} (${l.length}) : ${l.join(' ')}`);
  const left = stocks.filter(s => s.is_active && !infos.get(s.symbol)).map(s => s.symbol);
  console.log('Titres actifs sans fiche société (description, site) :', left.join(' ') || '-');
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
