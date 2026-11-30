// backend/scripts/publishArticleIPOCorisCI.ts
// Publie l'analyse de l'IPO Coris Bank CI en article NON LISTÉ (category 'prive') :
// accessible uniquement via son lien. Aucune notification, aucun email.
// ⚠️ À lancer APRÈS déploiement du filtre UNLISTED_CATEGORY (news.service.prisma.ts).
// Usage : npx tsx scripts/publishArticleIPOCorisCI.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Avant de souscrire à Coris Bank CI : ce que les chiffres disent vraiment';
const SLUG = 'ipo-coris-bank-ci-analyse-chiffres';
const SUMMARY =
  "OPV de 20 % de Coris Bank International Côte d'Ivoire à 7 720 FCFA (souscription du 30 novembre au 4 décembre 2026) : " +
  "au prix du marché sur le bénéfice publié, plus cher sur le bénéfice corrigé. Comptes, prix officiel, comparaison aux banques cotées, simulateur de dividende et risques.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { slug: SLUG }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}).`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE, slug: SLUG, summary: SUMMARY, content: html, rich_content: null,
      tickers: [], category: 'analyse',
      author: 'AfriBourse Research', source: 'AfriBourse Research',
      country: "Côte d'Ivoire", sector: 'Banques', image_url: null, is_featured: false,
      published_at: new Date(),
    },
  });
  const n = await notifyAllUsersOfNewArticle(article.id, article.title, article.slug!, article.category);
  console.log(`🔔 ${n} notifications in-app (aucun email).`);
  console.log(`✅ Article créé : ${article.id} → https://www.africbourse.com/news/${article.slug}`);
}

main()
  .catch(err => { console.error('❌', err.message ?? err); process.exit(1); })
  .finally(() => prisma.$disconnect());
