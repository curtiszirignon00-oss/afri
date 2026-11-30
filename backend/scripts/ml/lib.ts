/**
 * Socle commun des scripts ML (étape 0) : cours et dividendes ajustés, indices reconstruits,
 * dates de disponibilité des comptes (« point-in-time »). Lecture seule de la base.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';
import { adjustHistoryRows, getSplitsFor } from '../../src/services/splitAdjust.service';

export const DAY = 86_400_000;

/** Séance au format AAAA-MM-JJ : les imports Excel datent certaines séances à 22h/23h UTC la veille. */
export const sessionKey = (d: Date) => new Date(d.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
export const keyToTime = (k: string) => Date.parse(`${k}T00:00:00Z`);

export type Bar = { day: string; t: number; close: number; volume: number };
export type StockMeta = { symbol: string; sector: string | null; country: string | null; shares: number | null; isActive: boolean; isBank: boolean };

const CACHE_DIR = path.join(__dirname, '..', '..', 'ml', 'data');
const BARS_CACHE = path.join(CACHE_DIR, 'cache-bars.json');
const CACHE_TTL = 12 * 3600e3;

/**
 * Cours ajustés des fractionnements, une séance par jour (la dernière ligne l'emporte).
 * Mis en cache 12 h dans ml/data/cache-bars.json (la base distante peut être lente) ;
 * `--refresh` sur la ligne de commande force le rechargement.
 */
export async function loadBars(opts: { clean?: boolean } = { clean: true }): Promise<{ stocks: StockMeta[]; bars: Map<string, Bar[]>; cleaning: CleaningEvent[] }> {
  let raw: { stocks: StockMeta[]; bars: Map<string, Bar[]> };
  if (!process.argv.includes('--refresh') && fs.existsSync(BARS_CACHE) && Date.now() - fs.statSync(BARS_CACHE).mtimeMs < CACHE_TTL) {
    const c = JSON.parse(fs.readFileSync(BARS_CACHE, 'utf-8'));
    console.log(`Cours lus dans le cache (${new Date(fs.statSync(BARS_CACHE).mtimeMs).toISOString().slice(0, 16)})`);
    raw = { stocks: c.stocks, bars: new Map(c.bars) };
  } else {
    raw = await loadBarsFromDb();
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(BARS_CACHE, JSON.stringify({ stocks: raw.stocks, bars: [...raw.bars] }));
  }
  if (opts.clean === false) return { ...raw, cleaning: [] };
  const cleaning: CleaningEvent[] = [];
  const bars = new Map<string, Bar[]>();
  // Détachements de dividende connus : une baisse du jour de détachement n'est pas un fractionnement
  const divs = await withRetry('dividendes', () => prisma.corporateAction.findMany({ where: { type: 'DIVIDEND' }, select: { stock_ticker: true, ex_date: true } }));
  const divDays = new Map<string, number[]>();
  for (const d of divs) divDays.set(d.stock_ticker, [...(divDays.get(d.stock_ticker) ?? []), keyToTime(sessionKey(d.ex_date))]);
  for (const [sym, b] of raw.bars) {
    const c = cleanSeries(sym, b, divDays.get(sym) ?? []);
    cleaning.push(...c.events);
    if (c.bars.length) bars.set(sym, c.bars);
  }
  return { stocks: raw.stocks, bars, cleaning };
}

// ── Nettoyage des historiques (en mémoire, la base n'est pas modifiée) ──────────

export type CleaningEvent = { symbol: string; day: string; kind: 'split' | 'spike' | 'cut' | 'dividend'; detail: string };
// Fractionnements et attributions gratuites (1 pour 4 → 1,25 ; 1 pour 3 → 1,33 ; 1 pour 2 → 1,5)
const SPLIT_FACTORS = [1.25, 4 / 3, 1.5, 2, 3, 4, 5, 10, 20, 25, 50, 100, 200];
const SPIKE_MOVE = 0.5;   // aller-retour d'une séance au-delà de ±50 % = cours aberrant
const JUMP_MOVE = 0.3;    // saut persistant au-delà de ±30 % non expliqué = données inexploitables avant

/**
 * Les historiques bruts d'avant 2018 contiennent des fractionnements non enregistrés (vague
 * 2015-2017 : BOAB, BOAS, BICC, CFAC, CIEC, NTLC, SPHC, FTSC…), des cours aberrants d'une
 * séance et des séries incohérentes (ABJC 2014). Pour le modèle :
 *   1. pic : |variation| > 50 % puis retour à ±25 % du cours de la veille → cours de la veille ;
 *   2. fractionnement : chute d'un facteur rond (±12 %) puis cours stable 5 séances → historique
 *      antérieur divisé par le facteur (volumes multipliés) ;
 *   3. coupure : un saut > 30 % restant inexpliqué → la série démarre après lui.
 */
export function cleanSeries(symbol: string, input: Bar[], dividendDays: number[] = []): { bars: Bar[]; events: CleaningEvent[] } {
  const b = input.map((x) => ({ ...x }));
  const events: CleaningEvent[] = [];
  // 1. pics (plusieurs passes pour les séquences alternées)
  for (let pass = 0; pass < 5; pass += 1) {
    let changed = false;
    for (let i = 1; i < b.length - 1; i += 1) {
      const r = b[i].close / b[i - 1].close - 1;
      const back = b[i + 1].close / b[i - 1].close - 1;
      if (Math.abs(r) > SPIKE_MOVE && Math.abs(back) < 0.25) {
        events.push({ symbol, day: b[i].day, kind: 'spike', detail: `${b[i - 1].close} → ${b[i].close} → ${b[i + 1].close}` });
        b[i].close = b[i - 1].close; changed = true;
      }
    }
    if (!changed) break;
  }
  // 2. fractionnements (du plus récent au plus ancien)
  for (let i = b.length - 1; i >= 1; i -= 1) {
    const q = b[i - 1].close / b[i].close;
    if (q < 1.2) continue; // la variation quotidienne est plafonnée à ±7,5 % : une chute de 17 % et plus n'est pas un échange
    const after = b.slice(i, i + 6).map((x) => x.close).sort((a, z) => a - z);
    const med = after[after.length >> 1];
    if (Math.abs(med / b[i].close - 1) > 0.15) continue;
    const f = SPLIT_FACTORS.map((k) => ({ k, err: Math.abs(q / k - 1) })).sort((a, z) => a.err - z.err)[0];
    if (f.err > (f.k < 2 ? 0.05 : 0.12)) continue;
    // Facteur < 2 (attribution gratuite) le jour d'un détachement de dividende : c'est le dividende
    if (f.k < 2 && dividendDays.some((t) => Math.abs(t - b[i].t) <= 5 * DAY)) {
      events.push({ symbol, day: b[i].day, kind: 'dividend', detail: `baisse de ${Math.round((1 - 1 / q) * 100)} % au détachement d'un dividende (gardée)` });
      continue;
    }
    const factor = f.k;
    for (let j = 0; j < i; j += 1) { b[j].close /= factor; b[j].volume = Math.round(b[j].volume * factor); }
    events.push({ symbol, day: b[i].day, kind: 'split', detail: `facteur ${factor.toFixed(2)} (cours ${Math.round(b[i - 1].close * factor)} → ${b[i].close})` });
  }
  // 3. sauts persistants inexpliqués d'avant 2019 (données sales) : on démarre après le dernier.
  //    Après 2019, un saut peut être réel (dividende exceptionnel FTSC 2025) : il est gardé.
  let start = 0;
  for (let i = 1; i < b.length; i += 1) {
    const r = b[i].close / b[i - 1].close - 1;
    if (Math.abs(r) > JUMP_MOVE && b[i].day < '2019-01-01') start = i;
  }
  if (start > 0) events.push({ symbol, day: b[start].day, kind: 'cut', detail: `série démarrée au ${b[start].day} (${start} séances écartées)` });
  return { bars: b.slice(start), events };
}

/** Relance une requête qui échoue (base distante instable) : 5 essais, attente croissante. */
export async function withRetry<T>(label: string, f: () => Promise<T>, tries = 5): Promise<T> {
  for (let k = 1; ; k += 1) {
    try { return await f(); } catch (e) {
      if (k >= tries) throw e;
      console.log(`  ${label} : échec (essai ${k}/${tries}), nouvel essai dans ${5 * k} s`);
      await new Promise((r) => setTimeout(r, 5000 * k));
    }
  }
}

async function loadBarsFromDb(): Promise<{ stocks: StockMeta[]; bars: Map<string, Bar[]> }> {
  const rows = await withRetry('titres', () => prisma.stock.findMany({ select: { symbol: true, sector: true, country: true, shares_outstanding: true, is_active: true } }));
  const stocks: StockMeta[] = rows.map((s) => ({
    symbol: s.symbol, sector: s.sector, country: s.country, shares: s.shares_outstanding ?? null,
    isActive: s.is_active, isBank: (s.sector ?? '').includes('Financ')
  }));
  const bars = new Map<string, Bar[]>();
  // Cache par titre : une coupure ne fait pas reperdre les titres déjà chargés
  const partDir = path.join(CACHE_DIR, 'bars');
  fs.mkdirSync(partDir, { recursive: true });
  const loadOne = async (s: StockMeta) => {
    const part = path.join(partDir, `${s.symbol}.json`);
    if (!process.argv.includes('--refresh') && fs.existsSync(part) && Date.now() - fs.statSync(part).mtimeMs < CACHE_TTL) {
      const list = JSON.parse(fs.readFileSync(part, 'utf-8')) as Bar[];
      if (list.length) bars.set(s.symbol, list);
      return;
    }
    const h = await withRetry(`cours ${s.symbol}`, async () => adjustHistoryRows(
      await prisma.stockHistory.findMany({
        where: { stock_ticker: s.symbol }, orderBy: { date: 'asc' },
        select: { stock_ticker: true, date: true, close: true, volume: true }
      })
    ));
    const byDay = new Map<string, Bar>();
    for (const r of h) {
      if (!(r.close > 0)) continue;
      const day = sessionKey(r.date);
      byDay.set(day, { day, t: keyToTime(day), close: r.close, volume: r.volume ?? 0 });
    }
    const list = [...byDay.values()].sort((a, b) => a.t - b.t);
    fs.writeFileSync(part, JSON.stringify(list));
    if (list.length) bars.set(s.symbol, list);
  };
  // Par paquets de 4 : la base distante est lente, les requêtes séquentielles se cumulent
  for (let i = 0; i < stocks.length; i += 4) {
    await Promise.all(stocks.slice(i, i + 4).map(loadOne));
    console.log(`  cours chargés : ${Math.min(i + 4, stocks.length)}/${stocks.length}`);
  }
  return { stocks, bars };
}

/** Dividendes nets détachés, ramenés à l'unité de cours actuelle (fractionnements). */
export async function loadDividends(): Promise<Map<string, { t: number; amount: number }[]>> {
  const rows = await prisma.corporateAction.findMany({ where: { type: 'DIVIDEND', amount: { gt: 0 } }, select: { stock_ticker: true, ex_date: true, amount: true } });
  const out = new Map<string, { t: number; amount: number }[]>();
  const splitCache = new Map<string, { ex_date: string; ratio: number }[]>();
  for (const r of rows) {
    if (!splitCache.has(r.stock_ticker)) splitCache.set(r.stock_ticker, await getSplitsFor(r.stock_ticker));
    const t = keyToTime(sessionKey(r.ex_date));
    const factor = splitCache.get(r.stock_ticker)!.reduce((f, s) => (t < keyToTime(s.ex_date) ? f * s.ratio : f), 1);
    const list = out.get(r.stock_ticker) ?? [];
    list.push({ t, amount: r.amount! / factor });
    out.set(r.stock_ticker, list);
  }
  for (const l of out.values()) l.sort((a, b) => a.t - b.t);
  return out;
}

// ── Indices reconstruits ─────────────────────────────────────────────────────

/** Variation quotidienne au-delà de laquelle un mouvement est tenu pour une erreur de cours (écrêté). */
export const MAX_DAILY_MOVE = 0.3;
export const SECTOR_OFFICIAL: Record<string, string> = {
  'Services Financiers': 'BRVM - SERVICES FINANCIERS',
  'Télécommunications': 'BRVM - TELECOMMUNICATIONS',
  'Energie': 'BRVM - ENERGIE',
  'Industriels': 'BRVM - INDUSTRIELS',
  'Services Publics': 'BRVM - SERVICES PUBLICS',
  'Consommation Discrétionnaire': 'BRVM - CONSOMMATION DISCRETIONNAIRE',
  'Consommation de Base': 'BRVM - CONSOMMATION DE BASE'
};

export type IndexSeries = { code: string; official: string | null; days: string[]; value: number[]; ret: number[]; constituents: number[] };

/**
 * Indices chaînés : rendement du jour = moyenne des rendements des titres cotés, pondérée par la
 * capitalisation de la veille (cours ajusté × nombre de titres actuel) ou équipondérée. Un titre
 * sans séance un jour donné garde son dernier cours (rendement nul). Les écarts > 30 % sont écrêtés.
 */
export function buildIndices(stocks: StockMeta[], bars: Map<string, Bar[]>, fromDay = '2014-01-01') {
  const days = [...new Set([...bars.values()].flatMap((b) => b.map((x) => x.day)))].filter((d) => d >= fromDay).sort();
  const dayIdx = new Map(days.map((d, i) => [d, i]));
  // Cours par jour (dernier connu), entre la première et la dernière séance du titre
  const closeAt = new Map<string, (number | null)[]>();
  for (const s of stocks) {
    const b = bars.get(s.symbol);
    if (!b) continue;
    const arr: (number | null)[] = new Array(days.length).fill(null);
    let j = 0, last: number | null = null;
    const end = dayIdx.get(b[b.length - 1].day) ?? days.length - 1;
    for (let i = 0; i < days.length; i += 1) {
      while (j < b.length && b[j].day <= days[i]) { last = b[j].close; j += 1; }
      arr[i] = i <= end ? last : null;
    }
    closeAt.set(s.symbol, arr);
  }
  let clipped = 0;
  const groups: { code: string; official: string | null; members: StockMeta[]; capWeighted: boolean }[] = [
    { code: 'MARKET_CAP', official: 'BRVM COMPOSITE', members: stocks, capWeighted: true },
    { code: 'MARKET_EW', official: null, members: stocks, capWeighted: false },
    ...Object.entries(SECTOR_OFFICIAL).map(([sector, official]) => ({ code: `SECTOR:${sector}`, official, members: stocks.filter((s) => s.sector === sector), capWeighted: true }))
  ];
  const out: IndexSeries[] = [];
  for (const g of groups) {
    const value: number[] = [], ret: number[] = [], cons: number[] = [];
    let level = 100;
    for (let i = 0; i < days.length; i += 1) {
      let num = 0, den = 0, n = 0;
      for (const s of g.members) {
        const c = closeAt.get(s.symbol);
        if (!c) continue;
        const p0 = i > 0 ? c[i - 1] : null, p1 = c[i];
        if (p1 != null) n += 1;
        if (p0 == null || p1 == null) continue;
        let r = p1 / p0 - 1;
        if (Math.abs(r) > MAX_DAILY_MOVE) { r = Math.sign(r) * MAX_DAILY_MOVE; if (g.code === 'MARKET_EW') clipped += 1; }
        const w = g.capWeighted ? (s.shares ?? 0) * p0 : 1;
        if (!(w > 0)) continue;
        num += w * r; den += w;
      }
      const r = den > 0 ? num / den : 0;
      level *= 1 + r;
      value.push(level); ret.push(r); cons.push(n);
    }
    out.push({ code: g.code, official: g.official, days, value, ret, constituents: cons });
  }
  return { indices: out, clipped, days };
}

// ── Disponibilité des comptes ───────────────────────────────────────────────

const PERIOD_PUB: Record<string, string> = { FY: 'ANNUEL', T1: 'T1', S1: 'S1', M9: 'T3' };
const PERIOD_END: Record<string, [number, number]> = { FY: [11, 31], T1: [2, 31], S1: [5, 30], M9: [8, 30] };

/**
 * Date à laquelle chaque état (titre, exercice, période) est devenu public : date réelle de mise en
 * ligne sur brvm.org (FinancialPublication) ; à défaut, fin de période + 90e centile du délai observé
 * pour ce type de période (prudence : le modèle ne doit jamais voir un compte avant sa sortie).
 */
export async function loadAvailability() {
  const pubs = await prisma.financialPublication.findMany({ select: { stock_ticker: true, fiscal_year: true, period: true, published_at: true } });
  const byKey = new Map(pubs.map((p) => [`${p.stock_ticker}|${p.fiscal_year}|${p.period}`, p.published_at.getTime()]));
  const lagP90: Record<string, number> = {};
  for (const [per, pub] of Object.entries(PERIOD_PUB)) {
    const [m, d] = PERIOD_END[per];
    const lags = pubs.filter((p) => p.period === pub).map((p) => p.published_at.getTime() - Date.UTC(p.fiscal_year, m, d)).filter((x) => x > 0).sort((a, b) => a - b);
    lagP90[per] = lags.length ? lags[Math.floor(lags.length * 0.9)] : 180 * DAY;
  }
  const fallbacks: string[] = [];
  const availableAt = (ticker: string, year: number, period: string) => {
    const real = byKey.get(`${ticker}|${year}|${PERIOD_PUB[period]}`);
    if (real) return { t: real, real: true };
    const [m, d] = PERIOD_END[period];
    return { t: Date.UTC(year, m, d) + lagP90[period], real: false };
  };
  return { availableAt, lagP90, fallbacks, publications: pubs.length };
}
