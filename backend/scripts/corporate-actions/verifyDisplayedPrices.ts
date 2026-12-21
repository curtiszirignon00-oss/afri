/**
 * Vérifie que les cours AFFICHÉS par le graphique correspondent à l'historique réel.
 *
 * Lecture seule. Reproduit exactement le chemin du front :
 *   API de production /history?period=ALL (cours ajustés + opérations)
 *   → filtre week-end / bougies fantômes, time = date.slice(0, 10)   (simpleLightweightAdapter)
 *   → vue Brut : cours × produit des ratios des opérations postérieures (splitScale.toRawBars)
 * puis compare les clôtures aux fichiers externes :
 *   - COURS_BRVM_3ANS.xlsx (un onglet par titre, jusqu'au 28/09/2026)
 *   - classeurs individuels (abjc, safc, … jusqu'à nov. 2026)
 *   - exports madisinvest (sans nom de titre : identifiés par recoupement des clôtures)
 * Chaque fichier est classé « brut » ou « ajusté » selon la série qui lui correspond le mieux.
 *
 * Usage : npx tsx scripts/corporate-actions/verifyDisplayedPrices.ts [TICKER…]
 * Sortie : console + backups/verify-displayed-prices-<date>.json
 */
import * as XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';

const API = 'https://afribourse-api.onrender.com/api';
const DIR = 'C:/Users/HP/Downloads/excel/data cours action/';
const TOL = 0.005; // 0,5 % : arrondis des cours ajustés

type Split = { ex_date: string; ratio: number; type?: string; parity?: string | null };
type Bar = { time: string; open: number; high: number; low: number; close: number; volume: number };
type Src = { name: string; rows: Map<string, number> }; // jour → clôture

const num = (v: unknown) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const day = (v: unknown): string | null => {
  const m = String(v ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

function readSheet(rows: unknown[][]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows.slice(1)) {
    const d = day(r[0]);
    const c = num(r[1]);
    if (d && c > 0) out.set(d, c);
  }
  return out;
}

function loadSources(): { byTicker: Map<string, Src[]>; anonymous: Src[] } {
  const byTicker = new Map<string, Src[]>();
  const add = (t: string, s: Src) => byTicker.set(t, [...(byTicker.get(t) ?? []), s]);
  const anonymous: Src[] = [];
  const opts = { header: 1, raw: false } as const;

  const big = XLSX.readFile(DIR + 'COURS_BRVM_3ANS.xlsx');
  for (const sn of big.SheetNames) {
    if (sn.startsWith('00_')) continue;
    add(sn.trim().toUpperCase(), { name: `COURS_BRVM_3ANS/${sn}`, rows: readSheet(XLSX.utils.sheet_to_json(big.Sheets[sn], opts)) });
  }
  const single: Record<string, string> = {
    'BICB.xlsx': 'BICB', 'abjc cours 3 ans.xlsx': 'ABJC', 'banque internationnal pour le commerce.xlsx': 'BICC',
    'cabc.xlsx': 'CABC', 'ftfc cours 3 ans.xlsx': 'FTSC', 'orac.xlsx': 'ORAC', 'orgt.xlsx': 'ORGT', 'palc.xlsx': 'PALC',
    'safc.xlsx': 'SAFC', 'sgbc.xlsx': 'SGBC', 'sicc.xlsx': 'SICC', 'smbc.xlsx': 'SMBC', 'sphc.xlsx': 'SPHC',
    'stac.xlsx': 'STAC', 'stbc.xlsx': 'STBC',
  };
  for (const [f, t] of Object.entries(single)) {
    if (!fs.existsSync(DIR + f)) continue;
    const wb = XLSX.readFile(DIR + f);
    add(t, { name: f, rows: readSheet(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], opts)) });
  }
  for (const f of fs.readdirSync(DIR).filter(x => x.startsWith('madisinvest'))) {
    let rows: unknown[][];
    if (f.endsWith('.csv')) {
      rows = fs.readFileSync(DIR + f, 'utf8').split(/\r?\n/).filter(Boolean)
        .map(l => (l.match(/"([^"]*)"/g) ?? []).map(c => c.slice(1, -1)));
    } else {
      const wb = XLSX.readFile(DIR + f);
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], opts);
    }
    anonymous.push({ name: f, rows: readSheet(rows) });
  }
  return { byTicker, anonymous };
}

/** Même transformation que convertToLightweightData */
function toDisplay(api: { date: string; open: number; high: number; low: number; close: number; volume: number }[]): { bars: Bar[]; dropped: string[]; oddDates: string[] } {
  const dropped: string[] = [];
  const oddDates: string[] = [];
  const bars: Bar[] = [];
  for (const it of api) {
    const d = it.date.slice(0, 10);
    if (!it.date.includes('T00:00:00')) oddDates.push(it.date);
    const dow = new Date(d + 'T12:00:00Z').getUTCDay();
    if (dow === 0 || dow === 6) { dropped.push(it.date); continue; }
    if (it.open === it.close && it.high === it.low && it.volume === 0) continue;
    bars.push({ time: d, open: it.open, high: it.high, low: it.low, close: it.close, volume: it.volume });
  }
  bars.sort((a, b) => a.time.localeCompare(b.time));
  return { bars, dropped, oddDates };
}

const factorAt = (splits: Split[], d: string) => splits.reduce((f, s) => (s.ratio > 0 && d < s.ex_date ? f * s.ratio : f), 1);

type Cmp = { n: number; okRaw: number; okAdj: number; mismatches: { d: string; src: number; raw: number; adj: number }[] };
function compare(src: Src, bars: Bar[], splits: Split[]): Cmp {
  const res: Cmp = { n: 0, okRaw: 0, okAdj: 0, mismatches: [] };
  for (const b of bars) {
    const s = src.rows.get(b.time);
    if (s === undefined) continue;
    const raw = b.close * factorAt(splits, b.time);
    res.n++;
    const r = Math.abs(raw / s - 1) <= TOL;
    const a = Math.abs(b.close / s - 1) <= TOL;
    if (r) res.okRaw++;
    if (a) res.okAdj++;
    if (!r && !a) res.mismatches.push({ d: b.time, src: s, raw: Math.round(raw * 100) / 100, adj: b.close });
  }
  return res;
}

/** Regroupe des dates d'écart consécutives en plages */
function ranges(ds: string[]): string[] {
  const out: string[] = [];
  let start = '', prev = '', count = 0;
  const gap = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400e3;
  for (const d of ds) {
    if (start && gap(prev, d) <= 5) { prev = d; count++; continue; }
    if (start) out.push(count > 1 ? `${start}→${prev} (${count})` : start);
    start = prev = d; count = 1;
  }
  if (start) out.push(count > 1 ? `${start}→${prev} (${count})` : start);
  return out;
}

async function getJson(url: string, tries = 3): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise(res => setTimeout(res, 3000));
    }
  }
}

async function main() {
  const only = process.argv.slice(2).map(s => s.toUpperCase());
  const { byTicker, anonymous } = loadSources();
  const stocks: { symbol: string }[] = (await getJson(`${API}/stocks`)).data ?? (await getJson(`${API}/stocks`));
  const tickers = stocks.map(s => s.symbol).filter(t => !only.length || only.includes(t)).sort();

  const series = new Map<string, { bars: Bar[]; splits: Split[] }>();
  const report: any[] = [];
  for (const t of tickers) {
    const j = await getJson(`${API}/stocks/${encodeURIComponent(t)}/history?period=ALL`);
    const { bars, dropped, oddDates } = toDisplay(j.data ?? []);
    const splits: Split[] = j.splits ?? [];
    series.set(t, { bars, splits });

    // Contrôle interne de la vue Brut : variation > 7,5 % hors opérations (BRVM : ±7,5 % / séance)
    const jumps: string[] = [];
    for (let i = 1; i < bars.length; i++) {
      const p = bars[i - 1], b = bars[i];
      const rawP = p.close * factorAt(splits, p.time), rawB = b.close * factorAt(splits, b.time);
      const op = splits.find(s => s.ex_date > p.time && s.ex_date <= b.time);
      const adjMove = b.close / p.close - 1;
      if (op) {
        // À la séance de l'opération, le brut doit baisser d'à peu près le ratio
        const expected = 1 / op.ratio;
        if (Math.abs((rawB / rawP) / expected - 1) > 0.12) jumps.push(`${b.time} op ${op.ratio} : brut ${Math.round(rawP)}→${Math.round(rawB)}`);
      } else if (Math.abs(adjMove) > 0.2 && b.time >= '2018-01-01') {
        jumps.push(`${b.time} ${(adjMove * 100).toFixed(0)} % (${p.close}→${b.close})`);
      }
    }

    const srcs = byTicker.get(t) ?? [];
    const cmps = srcs.map(s => {
      const c = compare(s, bars, splits);
      const kind = c.okRaw >= c.okAdj ? 'brut' : 'ajusté';
      return { source: s.name, kind, n: c.n, okRaw: c.okRaw, okAdj: c.okAdj, mismatchRanges: ranges(c.mismatches.map(m => m.d)), samples: c.mismatches.slice(0, 6) };
    });
    report.push({ ticker: t, bars: bars.length, splits, oddDates: oddDates.length, droppedWeekend: dropped, jumps, sources: cmps });
    process.stdout.write('.');
  }
  console.log();

  // Madisinvest : rattacher chaque export au titre dont les clôtures (brutes ou ajustées) collent le mieux
  for (const src of anonymous) {
    let best: { t: string; score: number; c: Cmp } | null = null;
    for (const [t, s] of series) {
      const c = compare(src, s.bars, s.splits);
      if (c.n < 50) continue;
      const score = Math.max(c.okRaw, c.okAdj) / c.n;
      if (!best || score > best.score) best = { t, score, c };
    }
    if (!best || best.score < 0.6) { console.log(`${src.name} : titre non identifié (meilleur ${best?.t} ${(best?.score ?? 0) * 100 | 0} %)`); continue; }
    const entry = report.find(r => r.ticker === best!.t);
    const c = best.c;
    entry?.sources.push({
      source: src.name, kind: c.okRaw >= c.okAdj ? 'brut' : 'ajusté', n: c.n, okRaw: c.okRaw, okAdj: c.okAdj,
      mismatchRanges: ranges(c.mismatches.map(m => m.d)), samples: c.mismatches.slice(0, 6),
      firstDate: [...src.rows.keys()].sort()[0],
    });
  }

  // Synthèse
  let totN = 0, totOk = 0;
  for (const r of report) {
    const lines: string[] = [];
    for (const s of r.sources) {
      const ok = Math.max(s.okRaw, s.okAdj);
      totN += s.n; totOk += ok;
      const pct = s.n ? ((ok / s.n) * 100).toFixed(1) : '—';
      const both = s.okRaw !== s.okAdj ? ` [brut ${s.okRaw} / ajusté ${s.okAdj}]` : '';
      lines.push(`   ${s.source.padEnd(40)} ${s.kind.padEnd(6)} ${String(s.n).padStart(5)} séances  ${pct} % identiques${both}` +
        (s.mismatchRanges.length ? `\n      écarts : ${s.mismatchRanges.slice(0, 8).join(', ')}${s.mismatchRanges.length > 8 ? ` … (+${s.mismatchRanges.length - 8})` : ''}` : ''));
    }
    const flags = [
      r.oddDates ? `${r.oddDates} dates hors minuit` : '',
      r.droppedWeekend.length ? `${r.droppedWeekend.length} séances écartées (week-end)` : '',
      r.jumps.length ? `${r.jumps.length} sauts suspects` : '',
    ].filter(Boolean).join(' · ');
    console.log(`${r.ticker} (${r.bars} bougies, ${r.splits.length} opération(s))${flags ? ' — ' + flags : ''}`);
    lines.forEach(l => console.log(l));
    r.jumps.slice(0, 6).forEach((j: string) => console.log(`   ⚠ ${j}`));
  }
  console.log(`\nTOTAL : ${totOk}/${totN} clôtures identiques à ±0,5 % (${((totOk / Math.max(totN, 1)) * 100).toFixed(2)} %)`);

  const out = path.join(__dirname, '../../backups', `verify-displayed-prices-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 1));
  console.log(`Détail : ${out}`);
}

main().catch(e => { console.error(e); process.exit(1); });
