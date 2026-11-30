/**
 * Génère les logos allégés affichés par le site (public/logos/web/*.webp) à partir des
 * originaux de public/logos. Les originaux restent en place (e-mails, liens externes).
 * Le plus grand affichage est 56 px (fiche titre) : 160 px couvre les écrans ×3.
 *
 * Usage : node scripts/optimize-logos.mjs   (à relancer après l'ajout d'un logo)
 */
import sharp from 'sharp';
import { readdir, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

const SRC = path.resolve('public/logos');
const OUT = path.join(SRC, 'web');
const MAX = 160;

await mkdir(OUT, { recursive: true });
let before = 0, after = 0;
for (const file of (await readdir(SRC)).sort()) {
  const m = file.match(/^(logo-[A-Z0-9]+)\.(png|jpe?g|jfif|svg|webp)$/i);
  if (!m) continue;
  const src = path.join(SRC, file);
  const dest = path.join(OUT, `${m[1]}.webp`);
  await sharp(src, { density: 300 })
    .resize(MAX, MAX, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85, alphaQuality: 90, effort: 6 })
    .toFile(dest);
  const [a, b] = [(await stat(src)).size, (await stat(dest)).size];
  before += a; after += b;
  console.log(`${file.padEnd(22)} ${String(Math.round(a / 1024)).padStart(4)} Ko → ${Math.round(b / 102.4) / 10} Ko`);
}
console.log(`Total : ${Math.round(before / 1024)} Ko → ${Math.round(after / 1024)} Ko`);
