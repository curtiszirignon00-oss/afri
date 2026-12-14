// backend/scripts/publishArticleBilanSemaine7au11Dec2026.ts
// Publie le bilan de la semaine du 7 au 11 décembre 2026 sur /news (rubrique marchés).
// Notification in-app uniquement — AUCUN email.
// Usage : npx tsx scripts/publishArticleBilanSemaine7au11Dec2026.ts "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';
import { notifyAllUsersOfNewArticle } from '../src/services/notification.service';

const TITLE = 'Semaine du 7 au 11 décembre 2026 : la BRVM cède 1,12 %, les opérations financières volent la vedette';
const SLUG = 'brvm-bilan-semaine-7-11-decembre-2026';
const SUMMARY =
  "Le Composite rend 1,12 % à 483,06 points dans une semaine calme côté prix mais dense en opérations : cession de 47,2 % d'Oragroup, SONATEL en Gambie, " +
  "OPV de Coris Bank Bénin bouclée en 1 h 17 et lancement de BRVM Academy. Le Composite garde +39,71 % depuis janvier.";

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) throw new Error(`Fichier HTML introuvable : ${file}`);
  const html = fs.readFileSync(file, 'utf8');

  const existing = await prisma.newsArticle.findFirst({ where: { OR: [{ slug: SLUG }, { title: TITLE }] }, select: { id: true } });
  if (existing) throw new Error(`Article déjà publié (id=${existing.id}) — rien à faire.`);

  const article = await prisma.newsArticle.create({
    data: {
      title: TITLE, slug: SLUG, summary: SUMMARY, content: html, rich_content: null,
      tickers: ['ORGT', 'FTSC', 'UNLC', 'SLBC', 'SOGC', 'SAFC', 'BBGC', 'SNTS', 'SPHC', 'BOAM'],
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
