/**
 * Listes de suivi nommées (onglets de la watchlist, modèle TradingView).
 * WatchlistItem = titre suivi par l'utilisateur (note, tags, prix d'entrée, drapeau) ;
 * Watchlist.entries = ordre d'affichage d'une liste, avec ses séparateurs de section.
 * Un titre peut figurer dans plusieurs listes ; il n'est plus suivi quand il n'est dans aucune.
 */
import prisma from '../config/prisma';

export type ListEntry = { type: 'section'; id: string; title: string } | { type: 'stock'; ticker: string };
export interface WatchlistList { id: string; name: string; position: number; entries: ListEntry[] }

export const MAX_LISTS = 20;
export const MAX_ENTRIES = 300;
const DEFAULT_NAME = 'Ma watchlist';

function parseEntries(raw: unknown): ListEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ListEntry[] = [];
  for (const e of raw as Record<string, unknown>[]) {
    if (e?.type === 'stock' && typeof e.ticker === 'string') out.push({ type: 'stock', ticker: e.ticker.toUpperCase() });
    else if (e?.type === 'section' && typeof e.id === 'string' && typeof e.title === 'string') out.push({ type: 'section', id: e.id, title: e.title });
  }
  return out;
}

/** Garde les titres suivis, sans doublon, et des sections bien formées. */
export function sanitizeEntries(entries: ListEntry[], followed: Set<string>): ListEntry[] {
  const seen = new Set<string>();
  const sectionIds = new Set<string>();
  const out: ListEntry[] = [];
  for (const e of entries) {
    if (e.type === 'stock') {
      const t = e.ticker.toUpperCase();
      if (!followed.has(t) || seen.has(t)) continue;
      seen.add(t);
      out.push({ type: 'stock', ticker: t });
    } else {
      const id = e.id.slice(0, 40);
      if (!id || sectionIds.has(id)) continue;
      sectionIds.add(id);
      out.push({ type: 'section', id, title: e.title.trim().slice(0, 40) || 'Section' });
    }
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

const toList = (w: { id: string; name: string; position: number; entries: unknown }): WatchlistList =>
  ({ id: w.id, name: w.name, position: w.position, entries: parseEntries(w.entries) });

const tickersOf = (entries: ListEntry[]) => entries.filter((e): e is Extract<ListEntry, { type: 'stock' }> => e.type === 'stock').map(e => e.ticker);

/**
 * Crée la liste par défaut sans risque de doublon. MongoDB n'offre ni verrou ni contrainte
 * utilisable ici : deux appels simultanés (onglet watchlist + étoile d'une fiche titre) peuvent
 * tous deux voir « aucune liste » et en créer une. Après création, chacun relit les listes par
 * défaut et garde la plus ancienne (ordre déterministe, donc tous les appels choisissent la
 * même) ; les autres sont supprimées et la gagnante est renvoyée.
 */
async function createDefaultList(userId: string, tickers: string[]): Promise<WatchlistList> {
  const created = await prisma.watchlist.create({
    data: { userId, name: DEFAULT_NAME, position: 0, entries: tickers.map(t => ({ type: 'stock', ticker: t })) },
  });
  const defaults = await prisma.watchlist.findMany({
    where: { userId, position: 0, name: DEFAULT_NAME },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  const winner = defaults[0] ?? created;
  if (winner.id !== created.id) {
    await prisma.watchlist.delete({ where: { id: created.id } }).catch(() => {});
  }
  return toList(winner);
}

/**
 * Listes de l'utilisateur. Crée la liste par défaut au premier appel (avec les titres déjà
 * suivis) et range dans la première liste tout titre suivi qui n'est dans aucune.
 */
export async function getLists(userId: string): Promise<WatchlistList[]> {
  const [rows, items] = await Promise.all([
    prisma.watchlist.findMany({ where: { userId }, orderBy: [{ position: 'asc' }, { created_at: 'asc' }] }),
    prisma.watchlistItem.findMany({ where: { userId }, orderBy: { created_at: 'asc' }, select: { stock_ticker: true } }),
  ]);
  const followed = new Set(items.map(i => i.stock_ticker));

  if (rows.length === 0) return [await createDefaultList(userId, items.map(i => i.stock_ticker))];

  const lists = rows.map(toList);
  const placed = new Set<string>();
  for (const l of lists) {
    const clean = sanitizeEntries(l.entries, followed);
    if (clean.length !== l.entries.length) {
      l.entries = clean;
      await prisma.watchlist.update({ where: { id: l.id }, data: { entries: clean } });
    }
    tickersOf(clean).forEach(t => placed.add(t));
  }
  const orphans = items.map(i => i.stock_ticker).filter(t => !placed.has(t));
  if (orphans.length) {
    lists[0].entries = [...lists[0].entries, ...orphans.map(t => ({ type: 'stock' as const, ticker: t }))];
    await prisma.watchlist.update({ where: { id: lists[0].id }, data: { entries: lists[0].entries } });
  }
  return lists;
}

async function ownedList(userId: string, id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw Object.assign(new Error('Liste introuvable'), { status: 404 });
  const w = await prisma.watchlist.findUnique({ where: { id } });
  if (!w || w.userId !== userId) throw Object.assign(new Error('Liste introuvable'), { status: 404 });
  return w;
}

export async function createList(userId: string, name: string): Promise<WatchlistList> {
  const lists = await getLists(userId);
  if (lists.length >= MAX_LISTS) throw Object.assign(new Error(`${MAX_LISTS} listes au maximum`), { status: 400 });
  const position = Math.max(...lists.map(l => l.position), 0) + 1;
  const w = await prisma.watchlist.create({ data: { userId, name: name.trim().slice(0, 40) || 'Nouvelle liste', position, entries: [] } });
  return toList(w);
}

export async function updateList(userId: string, id: string, patch: { name?: string; entries?: ListEntry[]; position?: number }): Promise<WatchlistList> {
  await ownedList(userId, id);
  const data: { name?: string; entries?: ListEntry[]; position?: number } = {};
  if (patch.name != null) data.name = patch.name.trim().slice(0, 40) || 'Liste';
  if (patch.position != null) data.position = patch.position;
  if (patch.entries) {
    // Relecture juste avant d'écrire, pour fusionner avec l'état serveur le plus récent
    const [current, items] = await Promise.all([
      prisma.watchlist.findUnique({ where: { id }, select: { entries: true } }),
      prisma.watchlistItem.findMany({ where: { userId }, select: { stock_ticker: true } }),
    ]);
    data.entries = mergeEntriesPatch(parseEntries(current?.entries), patch.entries, new Set(items.map(i => i.stock_ticker)));
  }
  const w = await prisma.watchlist.update({ where: { id }, data });
  return toList(w);
}

/**
 * Le PATCH ne sert qu'à réordonner et à gérer les sections : l'ajout et le retrait de titres
 * passent par POST/DELETE /lists/:id/stocks. Le tableau envoyé est la copie en cache du client,
 * qui peut être périmée. Donc :
 *  - les titres du patch absents de la liste serveur sont ignorés (pas de ré-ajout fantôme) ;
 *  - les titres de la liste serveur absents du patch (ajoutés entre-temps) sont conservés,
 *    réinsérés juste après l'élément qui les précédait côté serveur.
 */
export function mergeEntriesPatch(stored: ListEntry[], patch: ListEntry[], followed: Set<string>): ListEntry[] {
  const storedTickers = new Set(tickersOf(stored));
  const result = sanitizeEntries(
    patch.filter(e => e.type !== 'stock' || storedTickers.has(e.ticker.toUpperCase())),
    followed,
  );
  const key = (e: ListEntry) => (e.type === 'stock' ? `s:${e.ticker}` : `x:${e.id}`);
  const present = new Set(result.map(key));
  let anchor: string | null = null; // dernier élément serveur présent dans le résultat
  for (const e of stored) {
    const k = key(e);
    if (present.has(k)) { anchor = k; continue; }
    if (e.type !== 'stock' || !followed.has(e.ticker)) continue; // section retirée volontairement
    const at = anchor === null ? 0 : result.findIndex(r => key(r) === anchor) + 1;
    result.splice(at, 0, { type: 'stock', ticker: e.ticker });
    present.add(k);
    anchor = k;
  }
  return result.slice(0, MAX_ENTRIES);
}

/** Retire les titres qui ne figurent plus dans aucune liste (ils ne sont plus suivis). */
async function dropUnlisted(userId: string, tickers: string[]): Promise<string[]> {
  if (tickers.length === 0) return [];
  const lists = await prisma.watchlist.findMany({ where: { userId }, select: { entries: true } });
  const still = new Set(lists.flatMap(l => tickersOf(parseEntries(l.entries))));
  const drop = tickers.filter(t => !still.has(t));
  if (drop.length) await prisma.watchlistItem.deleteMany({ where: { userId, stock_ticker: { in: drop } } });
  return drop;
}

export async function deleteList(userId: string, id: string): Promise<{ unfollowed: string[] }> {
  const w = await ownedList(userId, id);
  const count = await prisma.watchlist.count({ where: { userId } });
  if (count <= 1) throw Object.assign(new Error('Impossible de supprimer votre dernière liste'), { status: 400 });
  await prisma.watchlist.delete({ where: { id } });
  return { unfollowed: await dropUnlisted(userId, tickersOf(parseEntries(w.entries))) };
}

export async function addStockToList(userId: string, id: string, rawTicker: string): Promise<WatchlistList> {
  const ticker = rawTicker.toUpperCase();
  const w = await ownedList(userId, id);
  const stock = await prisma.stock.findUnique({ where: { symbol: ticker }, select: { symbol: true } });
  if (!stock) throw Object.assign(new Error(`Titre ${ticker} inconnu`), { status: 404 });
  const existing = await prisma.watchlistItem.findFirst({ where: { userId, stock_ticker: ticker } });
  if (!existing) await prisma.watchlistItem.create({ data: { userId, stock_ticker: ticker } });
  const entries = parseEntries(w.entries);
  if (entries.some(e => e.type === 'stock' && e.ticker === ticker)) return toList(w);
  if (entries.length >= MAX_ENTRIES) throw Object.assign(new Error(`${MAX_ENTRIES} lignes au maximum par liste`), { status: 400 });
  const updated = await prisma.watchlist.update({ where: { id }, data: { entries: [...entries, { type: 'stock', ticker }] } });
  return toList(updated);
}

export async function removeStockFromList(userId: string, id: string, rawTicker: string): Promise<{ list: WatchlistList; unfollowed: boolean }> {
  const ticker = rawTicker.toUpperCase();
  const w = await ownedList(userId, id);
  const entries = parseEntries(w.entries).filter(e => !(e.type === 'stock' && e.ticker === ticker));
  const updated = await prisma.watchlist.update({ where: { id }, data: { entries } });
  const dropped = await dropUnlisted(userId, [ticker]);
  return { list: toList(updated), unfollowed: dropped.length > 0 };
}

/** Ajout depuis une fiche titre / le screener : le titre va dans la première liste. */
export async function appendToFirstList(userId: string, ticker: string): Promise<void> {
  const lists = await getLists(userId); // crée la liste par défaut et y range le titre s'il est orphelin
  const first = lists[0];
  if (!first.entries.some(e => e.type === 'stock' && e.ticker === ticker)) {
    await prisma.watchlist.update({ where: { id: first.id }, data: { entries: [...first.entries, { type: 'stock', ticker }] } });
  }
}

/** Arrêt du suivi (étoile) : le titre quitte toutes les listes. */
export async function removeFromAllLists(userId: string, ticker: string): Promise<void> {
  const lists = await prisma.watchlist.findMany({ where: { userId } });
  for (const l of lists) {
    const entries = parseEntries(l.entries);
    const next = entries.filter(e => !(e.type === 'stock' && e.ticker === ticker));
    if (next.length !== entries.length) await prisma.watchlist.update({ where: { id: l.id }, data: { entries: next } });
  }
}
