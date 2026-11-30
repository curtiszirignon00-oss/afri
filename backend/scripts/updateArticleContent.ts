// backend/scripts/updateArticleContent.ts
// Remplace uniquement le contenu HTML d'un article existant (slug, titre, cover, date inchangés, aucune notification).
// Usage : npx tsx scripts/updateArticleContent.ts <slug> "<chemin du .html>"

import 'dotenv/config';
import fs from 'fs';
import { prisma } from '../src/config/database';

async function main() {
  const [slug, file] = process.argv.slice(2);
  if (!slug || !file || !fs.existsSync(file)) throw new Error('Usage : updateArticleContent.ts <slug> <fichier.html>');
  const html = fs.readFileSync(file, 'utf8');

  const article = await prisma.newsArticle.findFirst({ where: { slug }, select: { id: true, content: true } });
  if (!article) throw new Error(`Article introuvable : ${slug}`);

  await prisma.newsArticle.update({ where: { id: article.id }, data: { content: html } });
  console.log(`✅ Contenu mis à jour (${article.content?.length ?? 0} → ${html.length} caractères) : https://www.africbourse.com/news/${slug}`);
}

main()
  .catch(err => { console.error('❌', err.message ?? err); process.exit(1); })
  .finally(() => prisma.$disconnect());
