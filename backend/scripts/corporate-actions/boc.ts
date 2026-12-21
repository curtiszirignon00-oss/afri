/**
 * Bulletin officiel de la cote (BOC) de la BRVM : téléchargement (cache local, Crawl-delay
 * 10 s de brvm.org) et lecture de la ligne d'un titre.
 *
 * Adresse : https://www.brvm.org/sites/default/files/boc_AAAAMMJJ[_2|_1|_3].pdf
 * Ligne du tableau des cotations (selon les années) :
 *   « STAC SETAO CI 445 475 475 6,74 % 7 487 3 556 325 475 69,64 % … »
 *   « IND FTSC FILTISAC CI (d) 4 060 3 760 3 760 -7,39 % 28 165 106 167 795 2 035 103,24 % … »
 *   « CB SPHC SAPH CI 4,140 4,140 4,050 -2.17 % 1,531 6,276,510 4,050 … »  (format anglais)
 * = cours veille, ouverture, clôture, variation, volume, valeur, cours de référence…
 * Les milliers sont séparés par des espaces : le découpage retenu est celui dont la variation
 * calculée retombe sur la variation imprimée.
 */
import fs from 'fs';
import path from 'path';

export interface BocQuote {
  prev: number;
  open: number;
  close: number;
  variation: number; // en %
  volume: number | null;
  value: number | null;
}

/** Découpe des groupes de chiffres en `n` nombres (1er groupe 1-3 chiffres, suivants 3 chiffres) */
function partitions(groups: string[], n: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, acc: number[]) => {
    if (acc.length === n) { if (start === groups.length) out.push(acc); return; }
    const head = groups[start];
    if (head === undefined || head.length > 3 || (head.length > 1 && head[0] === '0')) return;
    let s = head;
    for (let end = start + 1; end <= groups.length; end++) {
      if (end > start + 1) {
        const g = groups[end - 1];
        if (g.length !== 3) break;
        s += g;
      }
      rec(end, [...acc, Number(s)]);
    }
  };
  rec(0, []);
  return out;
}

const PCT = /(-?\d+[.,]\d+)\s?%/;

/** Lit la ligne d'un titre ; null si la ligne ne se laisse pas découper sans ambiguïté */
export function parseBocLine(line: string, ticker: string): BocQuote | null {
  const at = line.search(new RegExp(`(^|\\s)${ticker}\\s`));
  if (at < 0) return null;
  let rest = line.slice(at).replace(/\([^)]*\)/g, ' ');
  rest = rest.slice(rest.indexOf(ticker) + ticker.length);
  const firstDigit = rest.search(/\d/);
  if (firstDigit < 0) return null;
  rest = rest.slice(firstDigit);
  const m1 = rest.match(PCT);
  if (!m1 || m1.index === undefined) return null;
  const english = m1[1].includes('.');
  const variation = Number(m1[1].replace(',', '.'));
  const before = rest.slice(0, m1.index);
  const afterAll = rest.slice(m1.index + m1[0].length);
  const m2 = afterAll.match(PCT);
  const after = m2?.index !== undefined ? afterAll.slice(0, m2.index) : afterAll;

  const tokens = (s: string) => s.trim().split(/\s+/).filter(t => /^[\d,]+$/.test(t));
  const prices: number[][] = [];
  if (english) {
    const nums = tokens(before).map(t => Number(t.replace(/,/g, '')));
    if (nums.length === 3) prices.push(nums);
    if (nums.length === 2) prices.push([nums[0], nums[1], nums[1]]);
  } else {
    const groups = tokens(before);
    partitions(groups, 3).forEach(p => prices.push(p));
    partitions(groups, 2).forEach(p => prices.push([p[0], p[1], p[1]]));
  }
  // Variation imprimée = clôture / veille − 1 (au centième de % près)
  const fits = prices.filter(([prev, open, close]) =>
    prev > 0 && close > 0 && open > 0 && Math.abs((close / prev - 1) * 100 - variation) < 0.06
    && Math.abs(open / prev - 1) < 0.25);
  const uniq = [...new Map(fits.map(f => [f.join('/'), f])).values()];
  if (uniq.length !== 1) return null;
  const [prev, open, close] = uniq[0];

  // Volume et valeur : valeur / volume compris dans la fourchette du jour (±15 %)
  let volume: number | null = null;
  let value: number | null = null;
  const lo = Math.min(open, close, prev) * 0.85;
  const hi = Math.max(open, close, prev) * 1.15;
  const cands: number[][] = english
    ? [tokens(after).map(t => Number(t.replace(/,/g, '')))].filter(a => a.length >= 2)
    : [...partitions(tokens(after), 3), ...partitions(tokens(after), 2)];
  const good = cands.filter(c => (c[0] === 0 && c[1] === 0) || (c[0] > 0 && c[1] / c[0] >= lo && c[1] / c[0] <= hi));
  const uv = [...new Map(good.map(c => [`${c[0]}/${c[1]}`, c])).values()];
  if (uv.length === 1) { volume = uv[0][0]; value = uv[0][1]; }
  return { prev, open, close, variation, volume, value };
}

/** Cherche la ligne du titre dans le texte d'un bulletin */
export function findQuote(text: string, ticker: string): BocQuote | null {
  for (const line of text.split('\n')) {
    if (!line.includes(ticker) || !PCT.test(line)) continue;
    const q = parseBocLine(line, ticker);
    if (q) return q;
  }
  return null;
}

// ── Téléchargement ──────────────────────────────────────────────────────────
const CACHE = path.join(__dirname, '..', '..', 'backups', 'boc');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let lastHit = 0;

async function politeFetch(url: string): Promise<Response> {
  const wait = lastHit + 10_000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit = Date.now();
  return fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (verification des cours)' } });
}

/** Texte du BOC d'une séance (AAAA-MM-JJ), null si aucun bulletin (jour férié…) */
export async function getBocText(day: string): Promise<string | null> {
  fs.mkdirSync(CACHE, { recursive: true });
  const id = day.replace(/-/g, '');
  const txt = path.join(CACHE, `boc_${id}.txt`);
  const none = path.join(CACHE, `boc_${id}.none`);
  if (fs.existsSync(txt)) return fs.readFileSync(txt, 'utf8');
  if (fs.existsSync(none)) return null;
  const suffixes = day >= '2022-01-01' ? ['_2', '', '_1', '_3'] : ['', '_2', '_1'];
  for (const suf of suffixes) {
    try {
      const r = await politeFetch(`https://www.brvm.org/sites/default/files/boc_${id}${suf}.pdf`);
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('pdf')) continue;
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(await r.arrayBuffer()));
      const { text } = await extractText(pdf, { mergePages: true });
      fs.writeFileSync(txt, text);
      return text;
    } catch (e) {
      console.warn(`  BOC ${day}${suf} : ${(e as Error).message}`);
    }
  }
  fs.writeFileSync(none, '');
  return null;
}
