// Relevé quotidien des publications de résultats sur brvm.org (pages « Rapports des sociétés cotées »).
//
// Version allégée de scripts/lister_publications_brvm.py : première page de chaque société seulement
// (les documents les plus récents), sans ouvrir les PDF. Une publication = le PREMIER document déposé
// pour une période ; une ligne déjà en base n'est jamais modifiée ici.
// robots.txt de brvm.org : 10 secondes entre deux requêtes, soit environ 8 minutes pour la cote.

import * as cheerio from 'cheerio';
import prisma from '../config/prisma';
import { log } from '../config/logger';

const BASE = 'https://www.brvm.org';
const CRAWL_DELAY_MS = 10_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; AfriBourse-RapportsBRVM/1.0)';
/** Au-delà, un document « nouveau » est un dépôt ancien retrouvé, pas une actualité. */
const FRESH_DAYS = 45;

/** Page de la société sur brvm.org → titre. */
export const ISSUERS: Record<string, string> = {
  'air-liquide-ci': 'SIVC', 'bank-africa-bf': 'BOABF', 'bank-africa-bn': 'BOAB', 'bank-africa-ci': 'BOAC',
  'bank-africa-ml': 'BOAM', 'bank-africa-ng': 'BOAN', 'bank-africa-sn': 'BOAS', bbgci: 'BBGC',
  'bernabe-ci': 'BNBC', 'bici-ci': 'BICC', biic: 'BICB', 'bollore-transport-logistics': 'SDSC',
  'cfao-motors-ci': 'CFAC', 'cie-ci': 'CIEC', 'coris-bank-international': 'CBIBF', 'crown-siem-ci': 'SEMC',
  'ecobank-ci': 'ECOC', 'ecobank-tg': 'ETIT', 'filtisac-ci': 'FTSC', lnb: 'LNBB', 'movis-ci': 'SVOC',
  'nei-ceda-ci': 'NEIC', 'nestle-ci': 'NTLC', nsbc: 'NSBC', 'onatel-bf': 'ONTBF', oragroup: 'ORGT',
  'orange-ci': 'ORAC', 'palm-ci': 'PALC', 'safca-ci': 'SAFC', 'saph-ci': 'SPHC', 'servair-abidjan-ci': 'ABJC',
  'setao-ci': 'STAC', sgci: 'SGBC', sib: 'SIBC', sicable: 'CABC', sicor: 'SICC', sitab: 'STBC',
  smb: 'SMBC', sodeci: 'SDCC', sogb: 'SOGC', solibra: 'SLBC', sonatel: 'SNTS',
  sucrivoire: 'SCRC', total: 'TTLC', 'total-senegal-sa': 'TTLS', 'totalenergies-marketing-sn': 'TTLS',
  'tractafric-ci': 'PRSC', 'unilever-ci': 'UNLC', 'uniwax-ci': 'UNXC', 'vivo-energy-ci': 'SHEC',
};

export interface FoundPublication {
  ticker: string; fiscalYear: number; period: string; publishedAt: string; docType: string; title: string; url: string; note: string | null;
}

/** Minuscules sans accents, espaces simples. */
const plain = (s: string) => s.replace(/’/g, "'").normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const ordinal = (digit: number, word: string, name: string) => `(?<!\\d)${digit}\\s*(?:er|ere|e|eme|ieme|nd)?\\s*${name}|\\b${word}\\s*${name}`;

// L'ordre compte : une période infra-annuelle l'emporte sur « états financiers » ou « exercice »
const PERIODS: [string, RegExp][] = [
  ['T1', new RegExp(`${ordinal(1, 'premier', 'trimestre')}|\\bt1\\b|\\b1t\\b|\\bq1\\b|first\\s*quarter|31\\s*mars|31[/._-]03|\\bmars\\s*20\\d\\d`)],
  ['T2', new RegExp(`${ordinal(2, '(?:deuxieme|second)', 'trimestre')}|\\bt2\\b|\\b2t\\b|\\bq2\\b|second\\s*quarter`)],
  ['S1', new RegExp(`${ordinal(1, 'premier', 'semestre')}|semestriel|\\bs1\\b|\\bh1\\b|first\\s*half|half[\\s-]*year|30\\s*juin|30[/._-]06|\\bjuin\\s*20\\d\\d`)],
  ['T3', new RegExp(`${ordinal(3, 'troisieme', 'trimestre')}|\\bt3\\b|\\b3t\\b|\\bq3\\b|third\\s*quarter|30\\s*septembre|30[/._-]09|\\bseptembre\\s*20\\d\\d|\\b(?:9|neuf|nine)\\s*mo(?:is|nths)`)],
  ['T4', new RegExp(`${ordinal(4, 'quatrieme', 'trimestre')}|\\bt4\\b|\\bq4\\b|fourth\\s*quarter`)],
  ['S2', new RegExp(`${ordinal(2, '(?:deuxieme|second)', 'semestre')}|\\bh2\\b|second\\s*half`)],
  ['ANNUEL', /exercice|annuel|annual|full[\s-]*year|etats?\s*financiers|financial\s*statements?|31\s*decembre|31[/._-]12|\bdecembre\s*20\d\d|comptes\s*(?:annuels|sociaux|consolides)|bilan|rapport\s*de\s*gestion|rapport\s*financier|resultats?\s*(?:annuels|definitifs)|resultats?\s*financiers?\s*20\d\d|financial\s*results?\s*(?:of\s*)?20\d\d|20\d\d\s*financial\s*results?/],
];

const DOC_TYPES: [string, RegExp][] = [
  ['EF_PROVISOIRES', /etats?\s*financiers?.*provisoire|provisoire|resultats?\s*provisoires|efp\b/],
  ['EF_CERTIFIES', /etats?\s*financiers?.*(approuve|certifie|audite|definitif|attestation)|attestation|commissaires?\s*aux\s*comptes|efa\b/],
  ['RAPPORT_ANNUEL', /rapport\s*annuel|annual\s*report|\bra\b/],
  ['RAPPORT_ACTIVITE', /rapport\s*d.?activites?|activity\s*report|commentaires?|indicateurs\s*d.?activite/],
  ['COMMUNIQUE', /communique|press\s*release|resultats?|results/],
  ['ETATS_FINANCIERS', /etats?\s*financiers?|financial\s*statements?|comptes/],
];

const PERIOD_END: Record<string, string> = { T1: '03-31', T2: '06-30', S1: '06-30', T3: '09-30', T4: '12-31', S2: '12-31', ANNUEL: '12-31' };
const firstMatch = (list: [string, RegExp][], text: string) => list.find(([, re]) => re.test(text))?.[0] ?? 'AUTRE';
const fileOf = (url: string) => decodeURIComponent(new URL(url, BASE).pathname.split('/').pop() ?? '');
const yearsIn = (text: string) => [...text.matchAll(/(?<!\d)(20[0-4]\d)(?!\d)/g)].map((m) => Number(m[1]));
const days = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Période, exercice et date de mise en ligne d'un document ; null s'ils ne se lisent pas. */
export function classify(title: string, url: string): Omit<FoundPublication, 'ticker'> | null {
  const text = plain(title), file = fileOf(url), fileText = plain(file.replace(/_/g, ' '));
  let period = firstMatch(PERIODS, text);
  if (period === 'AUTRE') period = firstMatch(PERIODS, fileText);
  const stamp = /^(20\d{2})(\d{2})(\d{2})/.exec(file);
  if (period === 'AUTRE' || !stamp) return null;
  const published = `${stamp[1]}-${stamp[2]}-${stamp[3]}`;
  if (Number.isNaN(Date.parse(published))) return null;

  const named = yearsIn(text);
  const month = Number(stamp[2]);
  // Sans exercice dans le titre : un rapport annuel ou de 3e trimestre paraît souvent l'année suivante
  const previousYear = (['ANNUEL', 'T4'].includes(period) && month <= 9) || (period === 'T3' && month <= 3);
  const fiscalYear = named.length ? Math.max(...named) : Number(stamp[1]) - (previousYear ? 1 : 0);

  const end = `${fiscalYear}-${PERIOD_END[period]}`;
  const gap = days(published, end);
  const base = { fiscalYear, period, docType: firstMatch(DOC_TYPES, text), title: title.replace(/\s+/g, ' ').trim(), url: new URL(url, BASE).href };
  if (gap >= 0) return { ...base, publishedAt: published, note: gap > 400 ? `publié ${gap} jours après la fin de période` : null };
  // Paru avant la fin de la période : l'année du nom de fichier est fausse, on garde le jour et le mois
  for (const year of [fiscalYear, fiscalYear + 1]) {
    const fixed = `${year}${published.slice(4)}`;
    const late = days(fixed, end);
    if (late >= 0 && late <= 400) return { ...base, publishedAt: fixed, note: `date ${published} (avant la fin de période) recalée en ${fixed}` };
  }
  return null;
}

/** Documents d'une page société. */
export function parseIssuerPage(html: string, ticker: string): FoundPublication[] {
  const $ = cheerio.load(html);
  const out: FoundPublication[] = [];
  $('div.view-content table tr').each((_i, tr) => {
    const title = $(tr).find('td.views-field-nothing').first().text();
    if (!title.trim()) return;
    $(tr).find('td.views-field-field-fichier a[href]').each((_j, a) => {
      const doc = classify(title, $(a).attr('href')!);
      if (doc) out.push({ ticker, ...doc });
    });
  });
  return out;
}

/** Première publication de chaque période, parmi celles qui viennent de paraître et manquent en base. */
export function selectNew(found: FoundPublication[], known: Set<string>, today: string): FoundPublication[] {
  const first = new Map<string, FoundPublication>();
  for (const p of found) {
    const key = `${p.ticker}|${p.fiscalYear}|${p.period}`;
    const age = days(today, p.publishedAt);
    if (known.has(key) || age < 0 || age > FRESH_DAYS) continue;
    const other = first.get(key);
    if (!other || p.publishedAt < other.publishedAt) first.set(key, p);
  }
  return [...first.values()];
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ImportResult { created: FoundPublication[]; read: number; failed: string[] }

/** Parcourt les sociétés et enregistre les publications nouvelles. `dryRun` : ne rien écrire. */
export async function importRecentPublications(opts: { dryRun?: boolean; slugs?: string[] } = {}): Promise<ImportResult> {
  const slugs = opts.slugs ?? Object.keys(ISSUERS);
  const known = new Set(
    (await prisma.financialPublication.findMany({ select: { stock_ticker: true, fiscal_year: true, period: true } }))
      .map((p) => `${p.stock_ticker}|${p.fiscal_year}|${p.period}`),
  );
  const today = new Date().toISOString().slice(0, 10);
  const result: ImportResult = { created: [], read: 0, failed: [] };

  for (let i = 0; i < slugs.length; i++) {
    if (i > 0) await pause(CRAWL_DELAY_MS);
    const slug = slugs[i];
    try {
      const res = await fetch(`${BASE}/fr/rapports-societe-cotes/${slug}`, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'fr-FR,fr;q=0.9' }, signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const found = parseIssuerPage(await res.text(), ISSUERS[slug]);
      result.read += found.length;
      for (const p of selectNew(found, known, today)) {
        known.add(`${p.ticker}|${p.fiscalYear}|${p.period}`);
        if (!opts.dryRun) {
          await prisma.financialPublication.create({
            data: {
              stock_ticker: p.ticker, fiscal_year: p.fiscalYear, period: p.period, published_at: new Date(`${p.publishedAt}T00:00:00.000Z`),
              doc_type: p.docType, title: p.title, url: p.url, note: p.note,
            },
          });
        }
        result.created.push(p);
      }
    } catch (err: any) {
      result.failed.push(slug);
      log.warn(`[Publications] ${slug} : ${err?.cause?.message ?? err?.message}`);
    }
  }
  return result;
}
