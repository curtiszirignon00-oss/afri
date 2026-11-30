/**
 * Étape 1 (suite) — lecture des avis PDF BRVM, en LECTURE SEULE.
 *
 *   npx tsx scripts/dividends/readBrvmAvis.ts [--from=2020]
 *
 * Entrée : exports/dividendes-brvm.csv (produit par fetchBrvmDividends.ts).
 * Pour chaque dividende d'un exercice ≥ --from : télécharge l'avis (cache
 * exports/brvm-esv/avis/), en extrait le texte et y lit :
 *   - le montant et sa nature : « … FCFA net par action » → net ;
 *     « … FCFA par action (IRVM applicable de 12 % pour les personnes physiques …) » → brut,
 *     net = brut × (1 − taux personnes physiques) — convention du site (dividende NET) ;
 *   - la date ex-dividende, la date de paiement, la date de signature (« Fait à Abidjan, le … »).
 * Les avis scannés (image sans texte) sont listés : il faudra une lecture par OCR.
 *
 * Sortie : exports/dividendes-brvm-avis.csv
 */
import fs from 'fs';
import path from 'path';
import { extractText, getDocumentProxy } from 'unpdf';

const OUT = path.join(__dirname, '..', '..', 'exports');
const CACHE = path.join(OUT, 'brvm-esv', 'avis');
const from = Number(process.argv.find(a => a.startsWith('--from='))?.split('=')[1] ?? 2020);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const MOIS: Record<string, number> = {
  janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7,
  aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12,
};
const DATE_RE = '(\\d{1,2})(?:er)?\\s+(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\\s+(\\d{4})';
function toIso(m: RegExpMatchArray | null, i = 1): string | null {
  if (!m) return null;
  const mo = MOIS[m[i + 1].toLowerCase().replace('û', 'u')] ?? MOIS[m[i + 1].toLowerCase()];
  return mo ? `${m[i + 2]}-${String(mo).padStart(2, '0')}-${m[i].padStart(2, '0')}` : null;
}
const num = (s: string) => Number(s.replace(/[\s  ]/g, '').replace(',', '.'));

export interface AvisReading {
  montantAvis: number | null; nature: 'net' | 'brut' | null; irvmPP: number | null; irvmPM: number | null;
  netCalcule: number | null; exDateAvis: string | null; paiementAvis: string | null; signeLe: string | null;
}

export function readAvisText(raw: string): AvisReading {
  const t = raw.replace(/\s+/g, ' ');
  // Montant : le premier « <nombre> FCFA … par action »
  const mm = t.match(/(\d{1,3}(?:[\s  .]\d{3})*(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(?:F\s*CFA|FCFA|F CFA|XOF)\s*(brut|net)?[^.]{0,40}?par action/i);
  const montant = mm ? num(mm[1].replace(/\.(?=\d{3}\b)/g, '')) : null;
  const pp = t.match(/IRVM[^.]{0,80}?(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:pour les )?personnes physiques/i)
    ?? t.match(/(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:pour les )?personnes physiques/i);
  const pm = t.match(/(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:pour les )?personnes morales/i);
  const irvmSeul = !pp ? t.match(/IRVM[^.]{0,40}?(\d{1,2}(?:[.,]\d+)?)\s*%/i) : null;
  let nature: 'net' | 'brut' | null = null;
  if (mm?.[2]) nature = mm[2].toLowerCase() as 'net' | 'brut';
  else if (/net par action|net d['’]IRVM|net de l['’]IRVM/i.test(t)) nature = 'net';
  else if (pp || irvmSeul || /brut/i.test(t)) nature = 'brut';
  const irvmPP = pp ? num(pp[1]) : irvmSeul ? num(irvmSeul[1]) : null;
  const netCalcule = montant == null ? null
    : nature === 'net' ? montant
    : nature === 'brut' && irvmPP != null ? Math.round(montant * (1 - irvmPP / 100) * 10_000) / 10_000
    : null;
  return {
    montantAvis: montant, nature, irvmPP, irvmPM: pm ? num(pm[1]) : null, netCalcule,
    exDateAvis: toIso(t.match(new RegExp(`ex-dividende[^.]{0,40}?${DATE_RE}`, 'i'))),
    paiementAvis: toIso(t.match(new RegExp(`(?:mettra|mettront|met) en paiement[^.]{0,20}?${DATE_RE}`, 'i'))),
    signeLe: toIso(t.match(new RegExp(`Fait à [A-Za-zé]+,? le ${DATE_RE}`, 'i'))),
  };
}

function readCsv(file: string): Record<string, string>[] {
  const [head, ...lines] = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const cols = head.split(';');
  const split = (l: string) => { const out: string[] = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) { const c = l[i];
      if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ';') { out.push(cur); cur = ''; } else cur += c; }
    out.push(cur); return out; };
  return lines.map(l => { const v = split(l); return Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ''])); });
}
const toCsv = (rows: Record<string, unknown>[]) => {
  const head = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [head.join(';'), ...rows.map(r => head.map(h => esc(r[h])).join(';'))].join('\n');
};

(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const rows = readCsv(path.join(OUT, 'dividendes-brvm.csv')).filter(r => Number(r.exercice) >= from && r.avisUrl);
  console.log(`Avis à lire (exercices ≥ ${from}) : ${rows.length}`);
  const out: Record<string, unknown>[] = [];
  let scanned = 0, failed = 0;
  for (const r of rows) {
    const file = path.join(CACHE, decodeURIComponent(r.avisUrl.split('/').pop()!));
    let lecture = 'texte';
    let reading: AvisReading | null = null;
    try {
      if (!fs.existsSync(file)) {
        const res = await fetch(r.avisUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (AfriBourse - verification des dividendes)' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        await sleep(1200);
      }
      const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
      const { text } = await extractText(pdf, { mergePages: true });
      const txt = String(text);
      if (txt.replace(/\s/g, '').length < 80) { lecture = 'scanné'; scanned++; }
      else reading = readAvisText(txt);
    } catch (e) {
      lecture = `échec : ${(e as Error).message}`; failed++;
    }
    out.push({ ...r, lecture, fichier: path.basename(file), ...(reading ?? {}) });
  }
  fs.writeFileSync(path.join(OUT, 'dividendes-brvm-avis.csv'), toCsv(out));
  const txt = out.filter(o => o.lecture === 'texte');
  console.log(`Texte : ${txt.length} — scannés : ${scanned} — échecs : ${failed}`);
  console.log(`  nature lue : net ${txt.filter(o => o.nature === 'net').length}, brut ${txt.filter(o => o.nature === 'brut').length}, inconnue ${txt.filter(o => !o.nature).length}`);
  console.log(`  montant avis ≠ liste BRVM : ${txt.filter(o => o.montantAvis != null && Math.abs(Number(o.montantAvis) - Number(o.montantBrvm)) > 0.01).length}`);
  console.log(`  date ex ≠ liste : ${txt.filter(o => o.exDateAvis && o.exDate && o.exDateAvis !== o.exDate).length}`);
  console.log('Fichier : exports/dividendes-brvm-avis.csv');
})().catch(e => { console.error(e); process.exit(1); });
