/**
 * Import contrôlé de bougies journalières (reprise des périodes à corriger).
 *
 *   npx tsx scripts/importCandles.ts <fichier> [--ticker=SNTS] [--apply] [--strict] [--missing-only]
 *
 * --missing-only : rapprochement. Seules les séances absentes de la base sont créées ;
 *   une bougie existante n'est remplacée que si elle est incohérente (haut sous l'ouverture
 *   ou la clôture, bas au-dessus). Les bougies saines — dont celles construites à partir des
 *   relevés 15 min — ne sont jamais touchées, et les relevés intraday non plus.
 * --replace-flat (avec --missing-only) : remplace aussi une bougie « clôture seule » de la base
 *   (ouverture = haut = bas = clôture) quand le fichier donne un vrai OHLC pour cette séance.
 * --ohlc-from-file (avec --missing-only) : le fichier fait foi pour ouverture/haut/bas/clôture
 *   (vraies mèches, absentes de la source scrapée). Le volume de la base est gardé s'il est à
 *   10 titres près de celui du fichier (le fichier arrondit à la dizaine), sinon on prend le fichier.
 *
 * Sans --apply : simulation, rien n'est écrit. Le rapport dit ce qui serait créé,
 * remplacé ou rejeté.
 *
 * Fichiers acceptés
 *   - CSV (séparateur ; ou ,) avec en-tête : ticker;date;ouverture;haut;bas;cloture;volume
 *     (le format de exports/bougies-incoherentes-*.csv : on peut corriger ce fichier et le réimporter)
 *   - Excel (.xlsx/.xls), première feuille, colonnes Date + « Ouv. »/« Ouverture »,
 *     « Plus Haut »/« Plus haut », « Plus Bas »/« Plus bas », « Dernier »/« Clôture »,
 *     « Volume »/« Volume Titres ». Une colonne « Ticker » ou l'option --ticker donne le titre.
 *
 * Contrôles (une ligne fautive est rejetée, jamais « réparée ») :
 *   - titre connu ; date lisible, ramenée à minuit GMT ; pas de week-end ni de jour férié ;
 *   - cours > 0 ; haut ≥ ouverture et clôture ; bas ≤ ouverture et clôture ;
 *   - une seule ligne par titre et par date dans le fichier ;
 *   - variation de clôture > 7,5 % d'une séance à la suivante : signalée (rejetée avec --strict).
 *     La BRVM limite la variation quotidienne à ±7,5 % ; au-delà c'est une erreur de saisie
 *     ou un fractionnement (les cours d'avant fractionnement se saisissent bruts, non ajustés).
 *
 * Les lignes remplacées sont d'abord copiées dans backups/candles-import-<date>.json.
 */
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import prisma from '../src/config/prisma';
import { isBRVMTradingDay } from '../src/config/brvmMarket';

type Row = { ticker: string; date: Date; open: number; high: number; low: number; close: number; volume: number; line: number };

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const apply = args.includes('--apply');
const strict = args.includes('--strict');
const missingOnly = args.includes('--missing-only');
const replaceFlat = args.includes('--replace-flat');
const ohlcFromFile = args.includes('--ohlc-from-file');
const flat = (c: { open: number; high: number; low: number; close: number }) =>
  c.open === c.high && c.high === c.low && c.low === c.close;
const incoherent = (c: { open: number; high: number; low: number; close: number }) =>
  c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close);
const defaultTicker = args.find(a => a.startsWith('--ticker='))?.split('=')[1]?.toUpperCase();

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COLS: Record<string, string[]> = {
  ticker: ['ticker', 'symbole', 'symbol', 'titre'],
  date: ['date', 'seance'],
  open: ['ouverture', 'ouv', 'open'],
  high: ['haut', 'plushaut', 'high'],
  low: ['bas', 'plusbas', 'low'],
  close: ['cloture', 'fermeture', 'dernier', 'close', 'cours'],
  volume: ['volume', 'volume6', 'volumetitres', 'titresechanges'],
};

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[\s  ]/g, '').replace(',', '.');
  return s === '' ? NaN : Number(s);
}

function parseDate(v: unknown): Date | null {
  if (v instanceof Date && !isNaN(v.getTime())) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400) * 1000); // numéro de série Excel
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // jj/mm/aaaa
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return null;
}

function readTable(p: string): Record<string, unknown>[] {
  if (/\.csv$/i.test(p)) {
    const text = fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ';' : ',';
    const head = lines[0].split(sep);
    return lines.slice(1).map(l => Object.fromEntries(l.split(sep).map((c, i) => [head[i], c])));
  }
  const wb = XLSX.readFile(p);
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
}

(async () => {
  if (!file || !fs.existsSync(file)) { console.error('Fichier introuvable. Usage : npx tsx scripts/importCandles.ts <fichier> [--ticker=XXXX] [--apply] [--strict]'); process.exit(1); }
  console.log(apply ? 'MODE ÉCRITURE' : 'SIMULATION — aucune écriture (ajouter --apply pour écrire)');

  const table = readTable(file);
  if (!table.length) { console.error('Fichier vide.'); process.exit(1); }
  const header = Object.keys(table[0]);
  const col = (k: string) => header.find(h => COLS[k].includes(norm(h)));
  const map = Object.fromEntries(Object.keys(COLS).map(k => [k, col(k)]));
  for (const k of ['date', 'open', 'high', 'low', 'close']) if (!map[k]) { console.error(`Colonne « ${k} » introuvable. En-têtes lus : ${header.join(' | ')}`); process.exit(1); }
  if (!map.ticker && !defaultTicker) { console.error('Aucune colonne ticker : préciser --ticker=XXXX'); process.exit(1); }

  const stocks = new Map((await prisma.stock.findMany({ select: { id: true, symbol: true } })).map(s => [s.symbol, s.id]));
  const rejects: string[] = []; const rows: Row[] = []; const seen = new Set<string>(); let noTrade = 0;
  table.forEach((r, i) => {
    const line = i + 2;
    const ticker = String(map.ticker ? r[map.ticker!] : defaultTicker).trim().toUpperCase();
    const date = parseDate(r[map.date!]);
    let [open, high, low, close] = ['open', 'high', 'low', 'close'].map(k => num(r[map[k]!]));
    const volume = map.volume ? num(r[map.volume!]) : 0;
    // Séance sans échange : la source met 0 en ouverture/haut/bas et garde le cours de référence
    if (close > 0 && open === 0 && high === 0 && low === 0 && !(volume > 0)) { open = high = low = close; noTrade++; }
    const bad = (why: string) => rejects.push(`ligne ${line} ${ticker} ${date ? date.toISOString().slice(0, 10) : String(r[map.date!])} : ${why}`);
    if (!stocks.has(ticker)) return bad('titre inconnu');
    if (!date) return bad('date illisible');
    if (!isBRVMTradingDay(date)) return bad('jour sans cotation (week-end ou férié)');
    if (date.getTime() > Date.now()) return bad('date future');
    if (![open, high, low, close].every(v => Number.isFinite(v) && v > 0)) return bad('cours manquant ou ≤ 0');
    if (high < Math.max(open, close)) return bad(`haut ${high} sous l'ouverture ${open} ou la clôture ${close}`);
    if (low > Math.min(open, close)) return bad(`bas ${low} au-dessus de l'ouverture ${open} ou de la clôture ${close}`);
    const k = ticker + date.toISOString();
    if (seen.has(k)) return bad('date en double dans le fichier');
    seen.add(k);
    rows.push({ ticker, date, open, high, low, close, volume: Number.isFinite(volume) && volume > 0 ? Math.round(volume) : 0, line });
  });

  // Variation d'une séance à la suivante, en tenant compte des bougies déjà en base
  const tickers = [...new Set(rows.map(r => r.ticker))];
  const jumps: string[] = []; const rejectedJumps = new Set<Row>();
  const existing = new Map<string, { id: string; date: Date; open: number; high: number; low: number; close: number; volume: number }>();
  for (const t of tickers) {
    const mine = rows.filter(r => r.ticker === t).sort((a, b) => a.date.getTime() - b.date.getTime());
    const db = await prisma.stockHistory.findMany({
      where: { stock_ticker: t, date: { gte: new Date(mine[0].date.getTime() - 15 * 86_400_000), lte: new Date(mine[mine.length - 1].date.getTime() + 15 * 86_400_000) } },
      orderBy: { date: 'asc' },
    });
    for (const d of db) existing.set(t + d.date.toISOString(), d);
    const merged = new Map<number, { close: number; row?: Row }>();
    for (const d of db) merged.set(d.date.getTime(), { close: d.close });
    for (const r of mine) merged.set(r.date.getTime(), { close: r.close, row: r });
    const series = [...merged].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < series.length; i++) {
      const [time, cur] = series[i]; const prev = series[i - 1][1];
      if (!cur.row && !prev.row) continue;
      const v = (cur.close / prev.close - 1) * 100;
      if (Math.abs(v) > 7.51) {
        jumps.push(`${t} ${new Date(time).toISOString().slice(0, 10)} : ${prev.close} → ${cur.close} (${v > 0 ? '+' : ''}${v.toFixed(1)} %)`);
        if (strict && cur.row) rejectedJumps.add(cur.row);
      }
    }
  }
  const finalRows = rows.filter(r => !rejectedJumps.has(r));

  let created = 0, replaced = 0, same = 0, kept = 0; const before: unknown[] = []; const toWrite: Row[] = [];
  const replacedLog: string[] = [];
  for (const r of finalRows) {
    const ex = existing.get(r.ticker + r.date.toISOString());
    if (ex && ohlcFromFile && Math.abs(ex.volume - r.volume) <= 10) r.volume = ex.volume;
    const ohlcDiffers = !!ex && (ex.open !== r.open || ex.high !== r.high || ex.low !== r.low || ex.close !== r.close || ex.volume !== r.volume);
    if (!ex) { created++; toWrite.push(r); }
    else if (ex.open === r.open && ex.high === r.high && ex.low === r.low && ex.close === r.close && ex.volume === r.volume) same++;
    else if (missingOnly && !incoherent(ex) && !(replaceFlat && flat(ex) && !flat(r)) && !(ohlcFromFile && ohlcDiffers)) kept++;
    else {
      replaced++; before.push(ex); toWrite.push(r);
      replacedLog.push(`${r.ticker} ${r.date.toISOString().slice(0, 10)} : O${ex.open} H${ex.high} B${ex.low} C${ex.close} → O${r.open} H${r.high} B${r.low} C${r.close}`);
    }
  }

  console.log(`\nLignes lues : ${table.length} — valides : ${rows.length} — rejetées : ${rejects.length}`);
  console.log(`Titres : ${tickers.join(' ')}`);
  console.log(`À créer : ${created} — à remplacer : ${replaced} — déjà identiques : ${same}` + (missingOnly ? ` — gardées telles quelles (saines, différentes) : ${kept}` : ''));
  if (noTrade) console.log(`Séances sans échange (O/H/B à 0 dans la source → bougie plate au cours de référence) : ${noTrade}`);
  if (process.env.VERBOSE && replacedLog.length) console.log('\nRemplacements :\n  ' + replacedLog.join('\n  '));
  if (rejects.length) console.log(`\nRejets (${rejects.length}) :\n  ` + rejects.slice(0, 40).join('\n  ') + (rejects.length > 40 ? `\n  … et ${rejects.length - 40} autres` : ''));
  if (jumps.length) console.log(`\nVariations > 7,5 % (${jumps.length})${strict ? ' — lignes rejetées (--strict)' : ' — importées quand même, à vérifier'} :\n  ` + jumps.slice(0, 40).join('\n  '));

  if (apply) {
    if (before.length) {
      const dir = path.join(__dirname, '..', 'backups'); fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `candles-import-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.writeFileSync(out, JSON.stringify(before));
      console.log(`\nAnciennes valeurs sauvegardées : ${out}`);
    }
    // Par paquets de 25 en parallèle : une requête à la fois prend ~0,5 s par bougie
    for (let i = 0; i < toWrite.length; i += 25) {
      await Promise.all(toWrite.slice(i, i + 25).map(r => {
        const data = { open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume };
        return prisma.stockHistory.upsert({
          where: { stock_ticker_date: { stock_ticker: r.ticker, date: r.date } },
          update: data,
          create: { ...data, stock_ticker: r.ticker, date: r.date, stockId: stocks.get(r.ticker)! },
        });
      }));
    }
    console.log(`Écrit : ${toWrite.length} bougies (${created} créées, ${replaced} remplacées).`);
  }
  await prisma.$disconnect();
})().catch(async e => { console.error(e); await prisma.$disconnect(); process.exit(1); });
