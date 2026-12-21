/**
 * Supprime de l'Académie les modules 9 à 19 (Formation Complète, retirée le 20/12/2026),
 * avec leurs quiz et la progression des utilisateurs sur ces modules.
 *
 *   npx tsx scripts/remove-advanced-modules.ts                  → simulation, rien n'est écrit
 *   npx tsx scripts/remove-advanced-modules.ts --apply          → sauvegarde JSON puis suppression
 *   npx tsx scripts/remove-advanced-modules.ts --restore <json> → remet tout en place
 */
import fs from 'fs';
import path from 'path';
import { prisma } from '../src/config/database';
import { cacheInvalidatePattern } from '../src/services/cache.service';

const FIRST = 9;
const LAST = 19;
const DATES = /^(created_at|updated_at|completed_at|last_accessed_at|last_quiz_attempt_at)$/;
const revive = (k: string, v: unknown) => (DATES.test(k) && typeof v === 'string' ? new Date(v) : v);

async function restore(file: string) {
  const { modules, quizzes, progress } = JSON.parse(fs.readFileSync(file, 'utf8'), revive);
  const missing = async (model: any, rows: any[]) => {
    const there = new Set((await model.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true } })).map((r: any) => r.id));
    return rows.filter((r) => !there.has(r.id));
  };
  for (const [model, rows] of [[prisma.learningModule, modules], [prisma.quiz, quizzes], [prisma.learningProgress, progress]] as [any, any[]][]) {
    const data = await missing(model, rows);
    if (data.length) await model.createMany({ data });
  }
  await cacheInvalidatePattern('learning:*');
  console.log(`Restauré : ${modules.length} modules, ${quizzes.length} quiz, ${progress.length} lignes de progression.`);
}

async function main() {
  const i = process.argv.indexOf('--restore');
  if (i !== -1) return restore(process.argv[i + 1]);

  const modules = await prisma.learningModule.findMany({ where: { order_index: { gte: FIRST, lte: LAST } }, orderBy: { order_index: 'asc' } });
  const moduleId = { in: modules.map((m) => m.id) };
  const [quizzes, progress] = await Promise.all([
    prisma.quiz.findMany({ where: { moduleId } }),
    prisma.learningProgress.findMany({ where: { moduleId } }),
  ]);
  for (const m of modules) console.log(`  M${m.order_index}  ${m.title}`);
  const users = new Set(progress.map((p) => p.userId)).size;
  const done = new Set(progress.filter((p) => p.is_completed).map((p) => p.userId)).size;
  console.log(`${modules.length} modules, ${quizzes.length} quiz, ${progress.length} lignes de progression (${users} utilisateurs, dont ${done} avec au moins un module terminé).`);

  if (!process.argv.includes('--apply')) return console.log('Simulation : rien n\'a été supprimé. Ajoutez --apply pour supprimer.');
  if (!modules.length) return;

  const dir = path.join(__dirname, '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `modules-9-19-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ modules, quizzes, progress }));
  const check = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (check.modules.length !== modules.length || check.quizzes.length !== quizzes.length || check.progress.length !== progress.length) throw new Error('Sauvegarde incomplète : suppression annulée.');
  console.log(`Sauvegarde : ${file}`);

  const p = await prisma.learningProgress.deleteMany({ where: { moduleId } });
  const q = await prisma.quiz.deleteMany({ where: { moduleId } });
  const m = await prisma.learningModule.deleteMany({ where: { id: moduleId } });
  await cacheInvalidatePattern('learning:*');
  console.log(`Supprimé : ${m.count} modules, ${q.count} quiz, ${p.count} lignes de progression.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
