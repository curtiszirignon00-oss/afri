// backend/scripts/publishArticleTelecomsCroissance9M2026.ts
// Publie « Télécoms et nouveaux modèles financiers » (résultats 9M 2026) sur /news, rubrique analyse.
// Notification in-app uniquement — AUCUN email.
// Usage : npx tsx scripts/publishArticleTelecomsCroissance9M2026.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Télécoms et nouveaux modèles financiers : de bons résultats rattrapés par la correction du marché';
const SLUG = 'telecoms-nouveaux-modeles-financiers-resultats-9m-2026';
const SUMMARY =
  "Sur neuf mois, le bénéfice progresse chez cinq des six sociétés étudiées (Orange CI, Sonatel, Onatel, Ecobank Transnational, Bridge Bank, SAFCA), " +
  "mais la correction de novembre a tout emporté. Résultats décryptés, projections 2026 en trois scénarios, dividendes attendus en 2027 et effet des publications sur les cours.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { OR: [{ slug: SLUG }, { title: TITLE }] }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}) — rien à faire.`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE, slug: SLUG, summary: SUMMARY, content: html, rich_content: null,
      tickers: ['ORAC', 'SNTS', 'ONTBF', 'ETIT', 'BBGC', 'SAFC'],
      category: 'analyse', author: 'AfriBourse Research', source: 'AfriBourse Research',
      country: 'UEMOA', sector: 'Télécommunications', image_url: null, is_featured: false, published_at: new Date(),
    },
  });
  console.log(`✅ Article créé : ${article.id} → https://www.africbourse.com/news/${article.slug}`);
  const n = await notifyAllUsersOfNewArticle(article.id, article.title, article.slug!, article.category);
  console.log(`🔔 ${n} notifications in-app créées (aucun email envoyé).`);
}

main()
  .catch(err => { console.error('❌', err.message ?? err); process.exit(1); })
  .finally(() => prisma.$disconnect());
