// backend/scripts/publishArticleBOACoris9M2026.ts
// Publie « Bank of Africa et Coris : la marée a tout soulevé » (résultats 9M 2026) sur /news, rubrique analyse.
// Notification in-app uniquement — AUCUN email.
// Usage : npx tsx scripts/publishArticleBOACoris9M2026.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Bank of Africa et Coris : la marée a tout soulevé';
const SLUG = 'bank-of-africa-coris-maree-resultats-9m-2026';
const SUMMARY =
  "En douze mois, cinq filiales de Bank of Africa et Coris Bank ont gagné entre 61 % et 232 % en bourse, mais l'indice BRVM Services financiers a lui-même progressé de 72 %. " +
  "Une fois le marché retiré, Coris Bank et BOA Burkina Faso se détachent nettement. Résultats à 9 mois de BOA CI, Sénégal, Bénin, Burkina Faso, Niger et Coris : " +
  "trimestres isolés, PER 2026e, droite P/B–ROE, risque pays — et pourquoi les plus fortes hausses ne sont pas les bénéfices les plus solides.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { OR: [{ slug: SLUG }, { title: TITLE }] }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}) — rien à faire.`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE,
      slug: SLUG,
      summary: SUMMARY,
      content: html,
      rich_content: null,
      tickers: ['BOAC', 'BOAS', 'BOAB', 'BOABF', 'BOAN', 'CBIBF'],
      category: 'analyse',
      author: 'AfriBourse Research',
      source: 'AfriBourse Research',
      country: 'UEMOA',
      sector: 'Banques',
      image_url: null,
      is_featured: false,
      published_at: new Date(),
    },
  });
  console.log(`✅ Article créé : ${article.id} → https://www.africbourse.com/news/${article.slug}`);

  const n = await notifyAllUsersOfNewArticle(article.id, article.title, article.slug, article.category);
  console.log(`🔔 ${n} notifications in-app créées (aucun email envoyé).`);
}

main()
  .catch(err => { console.error('❌', err.message ?? err); process.exit(1); })
  .finally(() => prisma.$disconnect());
