/**
 * Export complet de la base MongoDB (lecture seule).
 *
 * Parcourt toutes les collections via des commandes brutes (find + getMore),
 * écrit un fichier JSON par collection (Extended JSON : {$oid}, {$date}…,
 * donc réimportable) dans backups/full-export-<horodatage>/, plus un _summary.json.
 *
 * Usage : npx tsx scripts/exportFullDatabase.ts
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';

const prisma = new PrismaClient();
const BATCH = 2000;

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(__dirname, '..', 'backups', `full-export-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });

  const list: any = await prisma.$runCommandRaw({ listCollections: 1, nameOnly: true });
  const names: string[] = list.cursor.firstBatch
    .filter((c: any) => c.type !== 'view' && !c.name.startsWith('system.'))
    .map((c: any) => c.name)
    .sort();

  const started = Date.now();
  const stats: Record<string, number> = {};
  const mismatches: string[] = [];

  for (const name of names) {
    const file = path.join(outDir, `${name}.json`);
    const out = fs.createWriteStream(file);
    out.write('[\n');
    let count = 0;
    const writeDocs = (docs: any[]) => {
      for (const d of docs) {
        out.write((count ? ',\n' : '') + JSON.stringify(d));
        count++;
      }
    };

    // Pagination par _id (pas de getMore : l'id de curseur perd sa précision en JS
    // et le pool de Prisma ne garantit pas la même connexion).
    let lastId: any = undefined;
    for (;;) {
      const res: any = await prisma.$runCommandRaw({
        find: name,
        filter: lastId === undefined ? {} : { _id: { $gt: lastId } },
        sort: { _id: 1 },
        limit: BATCH,
        batchSize: BATCH,
        singleBatch: true,
      });
      const docs = res.cursor.firstBatch;
      // Un lot peut être tronqué par la limite de 16 Mo : on ne s'arrête que sur un lot vide.
      if (docs.length === 0) break;
      writeDocs(docs);
      lastId = docs[docs.length - 1]._id;
    }

    out.write('\n]\n');
    await new Promise<void>((r) => out.end(r));
    // Comptage exact ($count) : la commande count sans filtre lit des métadonnées approximatives.
    const cnt: any = await prisma.$runCommandRaw({
      aggregate: name,
      pipeline: [{ $count: 'n' }],
      cursor: {},
    });
    const expected = Number(cnt.cursor.firstBatch[0]?.n ?? 0);
    stats[name] = count;
    if (count !== expected) mismatches.push(`${name}: ${count} exportés / ${expected} en base`);
    console.log(`${name.padEnd(40)} ${count}${count !== expected ? `  ⚠ attendu ${expected}` : ''}`);
  }

  const summary = {
    date: new Date().toISOString(),
    database: 'afribourse',
    duration_ms: Date.now() - started,
    collections: names.length,
    documents: Object.values(stats).reduce((a, b) => a + b, 0),
    stats,
    mismatches,
  };
  fs.writeFileSync(path.join(outDir, '_summary.json'), JSON.stringify(summary, null, 2));
  console.log(`\n${summary.collections} collections, ${summary.documents} documents → ${outDir}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
