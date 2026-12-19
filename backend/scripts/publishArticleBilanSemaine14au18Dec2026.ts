// backend/scripts/publishArticleBilanSemaine14au18Dec2026.ts
// Publie le bilan de la semaine du 14 au 18 décembre 2026 sur /news (rubrique marchés).
// Notification in-app uniquement — AUCUN email.
// Usage : npx tsx scripts/publishArticleBilanSemaine14au18Dec2026.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Semaine du 14 au 18 décembre 2026 : la BRVM fête ses 30 ans dans le rouge';
const SLUG = 'brvm-bilan-semaine-14-18-decembre-2026';
const SUMMARY =
  "Le Composite cède 1,28 % à 476,88 points, plombé par un jeudi noir (-1,40 %), tandis que SONATEL fait la moitié des échanges. " +
  "Au programme aussi : les 30 ans de la BRVM, l'enquête de l'AMF-UMOA sur les OPV éclair de Coris et leurs allocations définitives. Le Composite garde +37,93 % depuis janvier.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { OR: [{ slug: SLUG }, { title: TITLE }] }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}) — rien à faire.`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE, slug: SLUG, summary: SUMMARY, content: html, rich_content: null,
      tickers: (await prisma.stock.findMany({ where: { symbol: { in: ['SNTS', 'ABJC', 'SDCC', 'NEIC', 'PRSC', 'ORAC', 'SAFC', 'SDSC', 'CIEC', 'BICC', 'TTLC'] } }, select: { symbol: true } })).map(s => s.symbol),
      category: 'marches', author: 'AfriBourse Research', source: 'AfriBourse Research',
      country: 'UEMOA', sector: null, image_url: null, is_featured: false, published_at: new Date(),
    },
  });
  console.log(`✅ Article créé : ${article.id} → https://www.africbourse.com/news/${article.slug}`);
  const n = await notifyAllUsersOfNewArticle(article.id, article.title, article.slug!, article.category);
  console.log(`🔔 ${n} notifications in-app créées (aucun email envoyé).`);
}

main()
  .catch(err => { console.error('❌', err.message ?? err); process.exit(1); })
  .finally(() => prisma.$disconnect());
