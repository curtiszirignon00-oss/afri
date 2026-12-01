// backend/scripts/publishArticleBilanNovembre2026.ts
// Publie « Novembre 2026 : la BRVM recule de 14,7 % » sur /news (rubrique marchés).
// Notification in-app uniquement — AUCUN email.
// Usage : npx tsx scripts/publishArticleBilanNovembre2026.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Novembre 2026 : la BRVM recule de 14,7 % et perd 3 086 milliards FCFA';
const SLUG = 'brvm-bilan-novembre-2026';
const SUMMARY =
  "Dix séances de baisse d'affilée, le Composite sous les 500 points, deux actions seulement en hausse sur le mois. " +
  "Indices, top et flop, secteurs, échanges, résultats publiés et chronologie du mois — le Composite garde toutefois +31,90 % depuis janvier.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { OR: [{ slug: SLUG }, { title: TITLE }] }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}) — rien à faire.`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE, slug: SLUG, summary: SUMMARY, content: html, rich_content: null,
      tickers: ['SCRC', 'STAC', 'SMBC', 'NEIC', 'SNTS'],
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
