/**
 * Étape 1 du chantier dividendes — collecte en LECTURE SEULE (aucune écriture en base).
 *
 *   npx tsx scripts/dividends/fetchBrvmDividends.ts [--refresh]
 *
 * Source : liste officielle « Paiement de dividendes » de la BRVM
 *   https://www.brvm.org/fr/esv/paiement-de-dividendes?page=N   (N = 0…dernière, 10 lignes/page)
 * Chaque ligne : émetteur, exercice, date de paiement, date ex-dividende, montant, avis PDF.
 * Le montant BRVM est AVANT impôt (IRVM) malgré l'intitulé « net » : SMB 2025 = 800 à la BRVM,
 * 704 après IRVM 12 % (notre convention et celle de Richbourse). La conversion se fait à l'étape 3.
 *
 * Montant après impôt (règle par date, décision du 15/11/2026 — avis scannés non lus) :
 *   émetteur ivoirien ET exercice ≥ 2024 → montant BRVM = brut, net = brut × (1 − 12 %) ;
 *   sinon → montant BRVM = net. Calé sur 33 rapprochements avec notre base (30 à 0,88 pour la
 *   Côte d'Ivoire dès l'exercice 2024, 1,00 avant et pour les autres pays). Exceptions connues où
 *   l'avis ivoirien donnait déjà le net, lues sur l'avis : AVIS_NET_VERIFIES (SDSC 2024-25, STBC et CABC 2025).
 *
 * Date d'annonce retenue (décision du 15/11/2026) : date de publication de l'avis BRVM, lue
 * au début du nom du fichier PDF (AAAAMMJJ_-_avis_…).
 *
 * Sorties (dossier exports/, non versionné) :
 *   - exports/brvm-esv/pages/page-N.html  cache des pages (relu sauf --refresh)
 *   - exports/dividendes-brvm-brut.csv    toutes les lignes lues, telles quelles
 *   - exports/dividendes-brvm.csv         une ligne par dividende (doublons fusionnés), avec ticker
 *   - exports/dividendes-brvm-a-revoir.csv émetteurs non reconnus, conflits, données manquantes
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { readCsv } from './csv';

const BASE = 'https://www.brvm.org/fr/esv/paiement-de-dividendes';
const OUT = path.join(__dirname, '..', '..', 'exports');
const CACHE = path.join(OUT, 'brvm-esv', 'pages');
const refresh = process.argv.includes('--refresh');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ── Récupération polie : cache disque, une page toutes les 1,5 s ───────────────
async function getPage(n: number): Promise<string> {
  const file = path.join(CACHE, `page-${n}.html`);
  if (!refresh && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const url = n === 0 ? BASE : `${BASE}?page=${n}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (AfriBourse - verification des dividendes)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      fs.writeFileSync(file, html);
      await sleep(1500);
      return html;
    } catch (e) {
      if (attempt === 3) throw new Error(`page ${n} : ${(e as Error).message}`);
      await sleep(3000 * attempt);
    }
  }
  throw new Error('inaccessible');
}

// ── Lecture du tableau ─────────────────────────────────────────────────────────
export interface RawRow {
  page: number;
  emetteur: string;
  obligation: string;
  action: string;
  exercice: number | null;
  paiement: string | null;   // YYYY-MM-DD
  exDate: string | null;     // YYYY-MM-DD
  montantTexte: string;
  montant: number | null;    // FCFA par titre, tel que publié (avant IRVM)
  avisUrl: string | null;
  avisDate: string | null;   // YYYY-MM-DD, tiré du nom du fichier
  avisFichier: string | null;
  note?: string;
}

const decode = (s: string) => s
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&#039;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim();

function cell(row: string, field: string): string | null {
  const m = row.match(new RegExp(`<td class="views-field views-field-${field}"[^>]*>([\\s\\S]*?)</td>`));
  return m ? m[1] : null;
}
const isoIn = (html: string | null) => html?.match(/content="(\d{4}-\d{2}-\d{2})T/)?.[1] ?? null;

export function parseMontant(t: string): number | null {
  // « 1 800 FCFA », « 158,8270 FCFA », « 113,5125 FCF A », « 79,58 FCA », « XOF 8,5 »,
  // « 92 FCFA net par action ». Une devise autre que le franc CFA (ETI : cents de dollar) → null.
  if (/dollar|usd|cent/i.test(t)) return null;
  const m = t.replace(/[  ]/g, ' ').match(/\d{1,3}(?:[ ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/);
  if (!m) return null;
  const v = Number(m[0].replace(/ /g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

function parsePage(html: string, page: number): RawRow[] {
  const table = html.match(/<table class="views-table[\s\S]*?<\/table>/)?.[0];
  if (!table) return [];
  const rows = table.split(/<tr class="/).slice(1);
  return rows.map(r => {
    const avisHtml = cell(r, 'field-avis-dividende-esv') ?? '';
    const avisUrl = avisHtml.match(/href="([^"]+)"/)?.[1] ?? null;
    const avisFichier = avisUrl ? decodeURIComponent(avisUrl.split('/').pop() || '') : null;
    const d = avisFichier?.match(/^(20\d{2})(\d{2})(\d{2})_/);
    const montantTexte = decode(cell(r, 'field-montant-du-dividende-net') ?? '');
    const ex = isoIn(cell(r, 'field-exercice-comptable-esv'));
    return {
      page,
      emetteur: decode(cell(r, 'field-emetteur-esv') ?? ''),
      obligation: decode(cell(r, 'body-1') ?? ''),
      action: decode(cell(r, 'body') ?? ''),
      exercice: ex ? Number(ex.slice(0, 4)) : null,
      paiement: isoIn(cell(r, 'field-date-de-paiement-esv')),
      exDate: isoIn(cell(r, 'field-date-ex-dividende')),
      montantTexte,
      montant: parseMontant(montantTexte),
      avisUrl,
      avisDate: d ? `${d[1]}-${d[2]}-${d[3]}` : null,
      avisFichier,
    };
  }).filter(r => r.emetteur);
}

// ── Émetteur BRVM → ticker ─────────────────────────────────────────────────────
// files : mots attendus dans le nom de l'avis PDF (contrôle des avis mal classés)
const ISSUERS: { ticker: string; names: string[]; files: string[] }[] = [
  { ticker: 'SIVC',  names: ['AIR LIQUIDE CI'], files: ['air_liquide', 'erium'] },
  { ticker: 'BOABF', names: ['BANK OF AFRICA BF'], files: ['boa_bf', 'boabf', 'boa_burkina'] },
  { ticker: 'BOAB',  names: ['BANK OF AFRICA BN'], files: ['boab', 'boa_benin'] },
  { ticker: 'BOAC',  names: ['BANK OF AFRICA CI'], files: ['boa_ci', 'boac', 'boa_cote_divoire'] },
  { ticker: 'BOAM',  names: ['BANK OF AFRICA ML'], files: ['boam', 'boa_mali'] },
  { ticker: 'BOAN',  names: ['BANK OF AFRICA NG'], files: ['boan', 'boa_niger'] },
  { ticker: 'BOAS',  names: ['BANK OF AFRICA SN'], files: ['boa_sn', 'boas', 'boa_senegal'] },
  { ticker: 'BNBC',  names: ['BERNABE CI'], files: ['bernabe'] },
  { ticker: 'BICC',  names: ['BICI CI'], files: ['bicici', 'bici_ci'] },
  { ticker: 'BICB',  names: ['BIIC'], files: ['biic'] },
  { ticker: 'SDSC',  names: ['BOLLORE TRANSPORT & LOGISTICS'], files: ['agl', 'bollore'] },
  // CFAO Motors CI (CFAC) et Tractafric Motors CI (PRSC) sont deux sociétés distinctes
  { ticker: 'PRSC',  names: ['TRACTAFRIC CI'], files: ['tractafric'] },
  { ticker: 'CFAC',  names: ['CFAO MOTORS CI'], files: ['cfao'] },
  { ticker: 'CIEC',  names: ['CIE CI'], files: ['cie'] },
  { ticker: 'CBIBF', names: ['CORIS BANK INTERNATIONAL'], files: ['coris', 'cbibf'] },
  { ticker: 'SEMC',  names: ['CROWN SIEM CI'], files: ['crown_siem'] },
  { ticker: 'ECOC',  names: ['ECOBANK CI'], files: ['ecobank_ci'] },
  { ticker: 'ETIT',  names: ['ECOBANK TG'], files: ['eti_tg', 'ecobank_transnational'] },
  { ticker: 'FTSC',  names: ['FILTISAC CI'], files: ['filtisac'] },
  { ticker: 'LNBB',  names: ['LNB'], files: ['lnbb', 'loterie_nationale'] },
  { ticker: 'NEIC',  names: ['NEI-CEDA CI'], files: ['nei-ceda', 'nei_ceda'] },
  { ticker: 'NTLC',  names: ['NESTLE CI'], files: ['nestle'] },
  { ticker: 'NSBC',  names: ['NSBC'], files: ['nsia'] },
  { ticker: 'ONTBF', names: ['ONATEL BF'], files: ['onatel'] },
  { ticker: 'ORGT',  names: ['ORAGROUP'], files: ['oragroup'] },
  { ticker: 'ORAC',  names: ['ORANGE CI'], files: ['orange'] },
  { ticker: 'PALC',  names: ['PALM CI'], files: ['palm'] },
  { ticker: 'SPHC',  names: ['SAPH CI'], files: ['saph'] },
  { ticker: 'ABJC',  names: ['SERVAIR ABIDJAN CI'], files: ['servair'] },
  { ticker: 'STAC',  names: ['SETAO CI'], files: ['setao'] },
  { ticker: 'SGBC',  names: ['SGCI'], files: ['societe_generale', 'sgci', 'sg_ci', 'sgb_ci', 'sgbci'] },
  { ticker: 'SIBC',  names: ['SIB'], files: ['sib'] },
  { ticker: 'CABC',  names: ['SICABLE'], files: ['sicable'] },
  { ticker: 'STBC',  names: ['SITAB'], files: ['sitab'] },
  { ticker: 'SMBC',  names: ['SMB'], files: ['smb'] },
  { ticker: 'SDCC',  names: ['SODECI'], files: ['sode', 'sodeci'] },
  { ticker: 'SOGC',  names: ['SOGB'], files: ['sogb'] },
  { ticker: 'SLBC',  names: ['SOLIBRA'], files: ['solibra'] },
  { ticker: 'SNTS',  names: ['SONATEL'], files: ['sonatel'] },
  { ticker: 'SCRC',  names: ['SUCRIVOIRE'], files: ['sucrivoire'] },
  { ticker: 'TTLS',  names: ['TOTAL SENEGAL S.A.'], files: ['total_sn', 'totalenergies_marketing_sn', 'total_senegal'] },
  { ticker: 'TTLC',  names: ['TOTAL'], files: ['total_ci', 'totalenergies_marketing_ci'] },
  { ticker: 'UNXC',  names: ['UNIWAX CI'], files: ['uniwax'] },
  { ticker: 'SHEC',  names: ['VIVO ENERGY CI'], files: ['vivo_energy'] },
];
const BY_NAME = new Map(ISSUERS.flatMap(i => i.names.map(n => [n, i] as const)));

/**
 * Corrections manuelles, sourcées. Elles priment sur la liste BRVM.
 * montantNet : après IRVM (convention du site) ; montantBrut : avant IRVM.
 */
const OVERRIDES: { ticker: string; exercice: number; montantBrut?: number; montantNet?: number; exDate?: string; note: string }[] = [
  {
    ticker: 'FTSC', exercice: 2019, exDate: '2020-08-04',
    note: "Date ex-dividende corrigée : la liste BRVM indique le 04/07/2020 (un samedi, avant l'avis n°127 du 21/07/2020) ; paiement le 06/08/2020, cours en baisse de 200 FCFA le 04/08/2020",
  },
  {
    ticker: 'SOGC', exercice: 2025, exDate: '2026-08-05',
    note: "Date ex-dividende corrigée : la liste BRVM indique le 05/07/2026 (un dimanche, un mois avant le paiement du 06/08/2026) ; Richbourse donne le 5 août",
  },
  {
    ticker: 'ABJC', exercice: 2025, montantBrut: 229, montantNet: 201.52,
    note: "Annonce initiale de 124 FCFA (avis BRVM n°193 du 01/07/2026) annulée et revue à la hausse avant le versement du 30/09/2026 — confirmé par l'utilisateur le 15/11/2026",
  },
  {
    ticker: 'FTSC', exercice: 2024, montantBrut: 1962, montantNet: 1726.56,
    note: "Total versé le 30/09/2025 : dividende ordinaire 1 320 brut (1 161,60 net, seul chiffre de la liste BRVM) + dividende exceptionnel 642 brut (564,96 net), avis n°230 — confirmé par l'utilisateur le 15/11/2026",
  },
];

/** Pays de l'émetteur, d'après le suffixe du ticker BRVM */
export function countryOf(ticker: string): string {
  if (ticker.endsWith('BF')) return 'BF';
  return ({ C: 'CI', S: 'SN', B: 'BJ', M: 'ML', N: 'NE', T: 'TG' } as Record<string, string>)[ticker.slice(-1)] ?? '?';
}
const IRVM_CI = 12;
/** Nature du montant publié par la BRVM et montant après impôt (convention du site) */
/** Avis ivoiriens lus à la main (15/11/2026) qui annoncent déjà le montant NET : la règle ne s'applique pas */
const AVIS_NET_VERIFIES = new Set(['SDSC|2024', 'SDSC|2025', 'STBC|2025', 'CABC|2025', 'BOAC|2024', 'BOAC|2025']);

/** Nature lue dans les avis qui ont du texte (readBrvmAvis.ts) : prime sur la règle par date */
const AVIS_LUS = new Map<string, { nature: string; irvm: number | null }>();
try {
  const f = path.join(OUT, 'dividendes-brvm-avis.csv');
  if (fs.existsSync(f)) {
    for (const r of readCsv(f)) {
      if (r.lecture === 'texte' && (r.nature === 'net' || (r.nature === 'brut' && r.irvmPP))) {
        AVIS_LUS.set(`${r.ticker}|${r.exercice}`, { nature: r.nature, irvm: r.irvmPP ? Number(r.irvmPP) : null });
      }
    }
  }
} catch { /* lecture facultative */ }
export function netOf(ticker: string, exercice: number | null, montant: number | null) {
  const lu = AVIS_LUS.get(`${ticker}|${exercice}`);
  const brut = lu ? lu.nature === 'brut'
    : countryOf(ticker) === 'CI' && (exercice ?? 0) >= 2024 && !AVIS_NET_VERIFIES.has(`${ticker}|${exercice}`);
  const taux = brut ? (lu?.irvm ?? IRVM_CI) : null;
  return {
    nature: brut ? 'brut' : 'net',
    tauxIrvm: taux,
    montantNet: montant == null ? null : brut && taux != null ? Math.round(montant * (1 - taux / 100) * 10_000) / 10_000 : montant,
  };
}

/** Dividende consolidé (doublons fusionnés) */
interface Dividend {
  ticker: string; pays: string; emetteur: string; exercice: number | null;
  annonce: string | null; exDate: string | null; paiement: string | null;
  montantBrvm: number | null; nature: string; tauxIrvm: number | null; montantNet: number | null;
  montantBrut: number | null; correction: string;
  avisUrl: string | null;
  sources: number; alertes: string;
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const isRectif = (r: RawRow) => /rectificatif|modifi|_modifie/i.test(r.avisFichier ?? '');

function consolidate(raw: RawRow[]): { dividends: Dividend[]; review: Record<string, unknown>[] } {
  const review: Record<string, unknown>[] = [];
  const groups = new Map<string, RawRow[]>();
  for (const r of raw) {
    const issuer = BY_NAME.get(r.emetteur);
    if (!issuer) { review.push({ type: 'émetteur inconnu', ...r }); continue; }
    if (r.obligation && !r.action) { review.push({ type: 'obligation ignorée', ticker: issuer.ticker, ...r }); continue; }
    const file = (r.avisFichier ?? '').toLowerCase();
    // Avis mal classé : le fichier nomme un AUTRE émetteur (ex. Sucrivoire rangé sous SODECI).
    // Un fichier sans nom de société (« …_exo_2017_.pdf ») est accepté.
    const other = file && !issuer.files.some(f => file.includes(f))
      ? ISSUERS.find(i => i !== issuer && i.files.some(f => file.includes(f)))
      : undefined;
    if (other) {
      // Le montant et les dates de la ligne sont ceux de l'émetteur ; seul le lien est faux
      // (ex. CFAC 2022 pointant vers l'avis de Tractafric) : on garde la ligne, sans l'avis.
      review.push({ type: `avis de ${other.ticker} rangé sous ${issuer.ticker} (ligne gardée sans l'avis)`, ticker: issuer.ticker, ...r });
      r.note = `lien d'avis erroné (avis de ${other.ticker}) : date d'annonce inconnue`;
      r.avisUrl = null; r.avisDate = null; r.avisFichier = null;
    }
    // Exercice : la BRVM et le nom de l'avis se trompent tous deux parfois d'année.
    // On retient celui qui colle à l'année de paiement (exercice N payé en N+1), sinon l'avis.
    const fileYear = Number(file.match(/(?:exo|exercice|exercie)[_-]?(20\d{2})/)?.[1]) || null;
    if (fileYear && fileYear !== r.exercice) {
      const expected = r.paiement ? Number(r.paiement.slice(0, 4)) - 1 : null;
      const pick = expected != null && r.exercice === expected ? r.exercice : fileYear;
      if (pick !== r.exercice) {
        r.note = [r.note, `exercice ${pick} d'après l'avis (BRVM : ${r.exercice ?? 'vide'})`].filter(Boolean).join(' · ');
        r.exercice = pick;
      } else {
        r.note = [r.note, `l'avis indique l'exercice ${fileYear}, la BRVM ${r.exercice} (retenu ${r.exercice}, payé en ${r.paiement?.slice(0, 4)})`].filter(Boolean).join(' · ');
      }
    }
    const k = `${issuer.ticker}|${r.exercice}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  const dividends: Dividend[] = [];
  for (const [k, rows] of groups) {
    const [ticker] = k.split('|');
    // Un même versement = même date de paiement (± 10 jours : ancien avis DC/BR + avis BRVM, report)
    const clusters: RawRow[][] = [];
    for (const r of rows.sort((a, b) => (a.paiement ?? '').localeCompare(b.paiement ?? ''))) {
      const c = clusters.find(cl => cl.some(x => x.paiement && r.paiement && days(x.paiement, r.paiement) <= 10));
      if (c) c.push(r); else clusters.push([r]);
    }
    for (const cl of clusters) {
      const alertes: string[] = [];
      // L'avis le plus récent fait foi (rectificatifs, reports de date)
      const byRecency = [...cl].sort((a, b) => (b.avisDate ?? '').localeCompare(a.avisDate ?? '') || Number(isRectif(b)) - Number(isRectif(a)));
      const best = byRecency[0];
      const amounts = [...new Set(cl.map(r => r.montant).filter((v): v is number => v != null))];
      if (amounts.length > 1 && Math.max(...amounts) / Math.min(...amounts) - 1 > 0.005) {
        alertes.push(`montants différents entre avis : ${amounts.join(' / ')} (retenu ${best.montant})`);
      }
      const exDate = best.exDate ?? byRecency.find(r => r.exDate)?.exDate ?? null;
      if (!exDate) alertes.push('date ex-dividende absente');
      // Date d'annonce : le PREMIER avis publié pour ce versement
      let annonce = cl.map(r => r.avisDate).filter((d): d is string => !!d).sort()[0] ?? null;
      // Année erronée dans le nom du fichier (« 20250720 » pour un paiement de juillet 2026) :
      // un avis précède le détachement de quelques semaines. Au-delà de 200 jours, on recale
      // le jour et le mois sur l'année du détachement si cela redonne un délai plausible.
      if (annonce && exDate && days(annonce, exDate) > 200 && annonce < exDate) {
        const fixed = `${exDate.slice(0, 4)}${annonce.slice(4)}`;
        if (fixed <= exDate && days(fixed, exDate) <= 120) {
          alertes.push(`date d'avis ${annonce} corrigée en ${fixed} (année du fichier erronée)`);
          annonce = fixed;
        } else alertes.push(`avis (${annonce}) très antérieur au détachement`);
      }
      if (!annonce) alertes.push("date de l'avis inconnue");
      if (annonce && exDate && annonce > exDate) alertes.push(`avis (${annonce}) postérieur au détachement`);
      if (best.montant == null) alertes.push(`montant illisible : « ${best.montantTexte} »`);
      if (clusters.length > 1) alertes.push(`${clusters.length} versements pour l'exercice ${best.exercice}`);
      const notes = [...new Set(cl.map(r => r.note).filter(Boolean))];
      if (notes.length) alertes.push(...(notes as string[]));
      const net = netOf(ticker, best.exercice, best.montant);
      const ov = OVERRIDES.find(o => o.ticker === ticker && o.exercice === best.exercice);
      const montantBrut = ov?.montantBrut
        ?? (best.montant == null ? null : net.nature === 'brut' ? best.montant : null);
      if (ov?.exDate) for (let i = alertes.length - 1; i >= 0; i--) if (/détachement|ex-dividende/.test(alertes[i])) alertes.splice(i, 1);
      if (ov?.montantNet != null) {
        // La correction remplace le montant ; les alertes de montant n'ont plus lieu d'être
        for (let i = alertes.length - 1; i >= 0; i--) if (/montant/.test(alertes[i])) alertes.splice(i, 1);
      }
      dividends.push({
        ticker, pays: countryOf(ticker), emetteur: best.emetteur, exercice: best.exercice,
        annonce, exDate, paiement: best.paiement, montantBrvm: best.montant,
        ...net, ...(ov?.montantNet != null ? { montantNet: ov.montantNet } : {}), montantBrut, correction: ov?.note ?? '',
        ...(ov?.exDate ? { exDate: ov.exDate } : {}),
        avisUrl: best.avisUrl,
        sources: cl.length, alertes: alertes.join(' · '),
      });
    }
  }
  dividends.sort((a, b) => a.ticker.localeCompare(b.ticker) || (a.exDate ?? a.paiement ?? '').localeCompare(b.exDate ?? b.paiement ?? ''));
  return { dividends, review };
}

const csv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return '';
  const head = Object.keys(rows[0]);
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [head.join(';'), ...rows.map(r => head.map(h => esc(r[h])).join(';'))].join('\n');
};

// ── Programme ─────────────────────────────────────────────────────────────────
(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const first = await getPage(0);
  const last = Number(first.match(/pager-last"><a[^>]*page=(\d+)/)?.[1] ?? 0);
  console.log(`Pages 0 → ${last}${refresh ? ' (rechargées)' : ' (cache si présent)'}`);
  const raw: RawRow[] = parsePage(first, 0);
  for (let n = 1; n <= last; n++) raw.push(...parsePage(await getPage(n), n));
  console.log(`Lignes lues : ${raw.length}`);
  fs.writeFileSync(path.join(OUT, 'dividendes-brvm-brut.csv'), csv(raw as unknown as Record<string, unknown>[]));

  if (process.argv.includes('--emetteurs')) {
    const by = new Map<string, Set<string>>();
    for (const r of raw) {
      const suffix = r.avisFichier?.replace(/\.pdf$/i, '').split(/_-_/).pop() ?? '';
      by.set(r.emetteur, (by.get(r.emetteur) ?? new Set()).add(suffix));
    }
    for (const [e, s] of [...by].sort()) console.log(`${e}  ←  ${[...s].slice(0, 4).join(' | ')}`);
  }

  const { dividends, review } = consolidate(raw);
  fs.writeFileSync(path.join(OUT, 'dividendes-brvm.csv'), csv(dividends as unknown as Record<string, unknown>[]));
  const alerts = dividends.filter(d => d.alertes).map(d => ({ type: 'alerte', ...d }));
  fs.writeFileSync(path.join(OUT, 'dividendes-brvm-a-revoir.csv'), csv([...review, ...alerts]));

  // Bilan sur 5 exercices (2021 → 2025, versés 2022 → 2026)
  const YEARS = [2021, 2022, 2023, 2024, 2025];
  const symbols = (await prisma.stock.findMany({ select: { symbol: true }, orderBy: { symbol: 'asc' } })).map(s => s.symbol);
  console.log(`\nDividendes consolidés : ${dividends.length} (${raw.length} lignes BRVM) — à revoir : ${review.length} lignes écartées, ${alerts.length} alertes`);
  console.log(`\nCouverture des exercices ${YEARS[0]}–${YEARS[YEARS.length - 1]} (montant NET après IRVM ; ! = alerte ; · = aucun avis) :`);
  for (const t of symbols) {
    const mine = dividends.filter(d => d.ticker === t);
    const cells = YEARS.map(y => {
      const ds = mine.filter(d => d.exercice === y);
      return ds.length ? ds.map(d => `${d.montantNet ?? '?'}${d.alertes ? '!' : ''}`).join('+') : '·';
    });
    console.log(`  ${t.padEnd(6)} ${cells.map(c => c.padStart(10)).join(' ')}`);
  }
  const byType = new Map<string, number>();
  review.forEach(r => byType.set(String(r.type), (byType.get(String(r.type)) ?? 0) + 1));
  if (byType.size) console.log('\nLignes écartées :', [...byType].map(([k, v]) => `${k} ${v}`).join(', '));
  console.log(`\nFichiers : exports/dividendes-brvm.csv, exports/dividendes-brvm-a-revoir.csv, exports/dividendes-brvm-brut.csv`);
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
