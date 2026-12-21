// src/pages/WatchlistPage.tsx
// Watchlist façon TradingView / Investing : plusieurs listes (onglets), sections, glisser-déposer,
// drapeaux de couleur, colonnes personnalisables par vue, Score SIMBA, alertes multicritères
// par titre et panneau de détails rapide. Pas de signaux d'achat / de vente.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Bell, Check, ChevronDown, ChevronRight, Coins, Columns3, Flag, FolderPlus, GripVertical,
  Loader2, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Star, StickyNote, Tag, Trash2, TrendingDown, TrendingUp, X,
  Copy, ListPlus, EyeOff,
} from 'lucide-react';
import { trackWatchlistAction } from '../lib/amplitude';
import {
  useWatchlistEnriched, useUpdateWatchlistItem, useRemoveFromWatchlist, useStocks,
  type Stock, type WatchlistFlag, type WatchlistItemEnriched,
} from '../hooks/useApi';
import { useWatchlistLists, useWatchlistListMutations, useWatchlistAllowance, newSectionId, type ListEntry, type WatchlistList } from '../hooks/useWatchlistLists';
import { usePriceAlerts } from '../hooks/usePriceAlerts';
import { useScreenerSeries, fmtPct } from '../components/markets/screenerUtils';
import { fetchGScoreBoard } from '../services/gscoreApi';
import { fetchValuationBoard } from '../services/valuationApi';
import { usePlan } from '../hooks/usePlan';
import { LockedAction } from '../components/plan/PlanLock';
import { getStockLogo } from '../utils/stockLogos';
import { useQuotaLimitNudge } from '../hooks/useNudgeTriggers';
import Popover, { menuItem } from '../components/watchlist/Popover';
import PageTour from '../onboarding/PageTour';
import { WATCHLIST_TOUR } from '../onboarding/tours';
import {
  COLUMNS, COL_BY_ID, DEFAULT_COLS, FLAGS, VIEWS, flagHex, logoOf, nameOf, snapshotOf, chgPctOf,
  type ColId, type SparkSpan, type ViewId, type WRow,
} from '../components/watchlist/watchlistModel';
import type { PriceAlert } from '../types';

const AlertRuleDialog = lazy(() => import('../components/watchlist/AlertRuleDialog'));
const WatchlistQuickPanel = lazy(() => import('../components/watchlist/WatchlistQuickPanel'));

// ── Préférences d'affichage (propres à l'appareil) ─────────────────────────────
const LS = { list: 'afb:watchlist:list', view: 'afb:watchlist:view2', cols: 'afb:watchlist:cols:v1', spark: 'afb:watchlist:spark', collapsed: 'afb:watchlist:collapsed' };
function readLS<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function writeLS(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* stockage indisponible */ } }

type SortKey = ColId | 'name';
type StockEntry = Extract<ListEntry, { type: 'stock' }>;
type SectionEntry = Extract<ListEntry, { type: 'section' }>;
interface Seg { section: SectionEntry | null; sectionIndex: number; stocks: { entryIndex: number; ticker: string }[] }


// ── Fenêtre d'édition (note, tags, prix d'entrée) ──────────────────────────────
const FIELD = 'flex items-center gap-2 border border-navy-700/15 rounded-xl px-3 py-2.5 bg-white focus-within:ring-2 focus-within:ring-brand-500/30 focus-within:border-brand-500';
const LABEL = 'block text-[11px] font-bold uppercase tracking-wider text-slate-400';

function EditModal({ item, onClose, onSave, isSaving }: {
  item: WatchlistItemEnriched; onClose: () => void; isSaving: boolean;
  onSave: (d: { entry_price: number | null; note: string | null; tags: string[] }) => void;
}) {
  const [entryPrice, setEntryPrice] = useState(item.entry_price?.toString() ?? '');
  const [note, setNote] = useState(item.note ?? '');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>(item.tags ?? []);
  const pnl = entryPrice && item.current_price ? ((item.current_price - parseFloat(entryPrice)) / parseFloat(entryPrice)) * 100 : null;
  const addTag = () => {
    const t = tagInput.trim().toLowerCase().replace(/^#/, '');
    if (t && !tags.includes(t)) setTags(p => [...p, t]);
    setTagInput('');
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-navy-900/60 backdrop-blur-sm px-4" role="dialog" aria-modal="true" aria-label={`Modifier ${item.stock_ticker}`}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-extrabold text-navy-700">{item.stock_ticker}</h3>
            <p className="text-xs text-slate-500">Note, tags et prix d'entrée</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>
        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="wl-entry">Prix d'entrée (FCFA)</label>
          <div className={FIELD}>
            <Coins className="w-4 h-4 flex-shrink-0 text-slate-400" aria-hidden="true" />
            <input id="wl-entry" type="number" inputMode="decimal" value={entryPrice} onChange={e => setEntryPrice(e.target.value)} placeholder="ex : 12 500" className="flex-1 outline-none text-sm bg-transparent text-navy-700 placeholder-slate-300 tabular-nums" />
          </div>
          {pnl != null && isFinite(pnl) && <p className={`text-xs font-bold tabular-nums ${pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>Plus ou moins-value estimée : {fmtPct(pnl)}</p>}
        </div>
        <div className="space-y-1.5">
          <label className={LABEL} htmlFor="wl-note">Note personnelle</label>
          <div className={`${FIELD} items-start`}>
            <StickyNote className="w-4 h-4 flex-shrink-0 mt-0.5 text-slate-400" aria-hidden="true" />
            <textarea id="wl-note" value={note} onChange={e => setNote(e.target.value)} placeholder="Pourquoi surveiller cette action ?" rows={3} maxLength={1000} className="flex-1 outline-none text-sm bg-transparent resize-none text-navy-700 placeholder-slate-300" />
          </div>
        </div>
        <div className="space-y-1.5">
          <span className={LABEL}>Tags</span>
          {tags.length > 0 && (
            <div className="flex gap-1.5 flex-wrap mb-2">
              {tags.map(t => (
                <span key={t} className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded bg-navy-700/[0.06] text-navy-700">
                  #{t}<button onClick={() => setTags(p => p.filter(x => x !== t))} aria-label={`Retirer ${t}`} className="hover:text-brand-700"><X className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <div className={`${FIELD} flex-1 py-2`}>
              <Tag className="w-4 h-4 flex-shrink-0 text-slate-400" aria-hidden="true" />
              <input value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} placeholder="Ajouter un tag…" aria-label="Nouveau tag" className="flex-1 outline-none text-sm bg-transparent text-navy-700 placeholder-slate-300" />
            </div>
            <button onClick={addTag} className="px-3 py-2 rounded-xl border border-navy-700/15 text-navy-700 hover:border-brand-500" aria-label="Ajouter le tag"><Plus className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex gap-3 pt-1">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-slate-500 hover:text-navy-700">Annuler</button>
          <button onClick={() => onSave({ entry_price: entryPrice !== '' && parseFloat(entryPrice) > 0 ? parseFloat(entryPrice) : null, note: note.trim() || null, tags })} disabled={isSaving}
            className="flex-1 py-2.5 rounded-xl bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white disabled:opacity-50 flex items-center justify-center gap-2">
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Ajout d'un titre à la liste active ─────────────────────────────────────────
function AddStockSearch({ stocks, exclude, onAdd, autoFocus }: { stocks: Stock[]; exclude: Set<string>; onAdd: (t: string) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return stocks
      .filter(x => !exclude.has(x.symbol) && (x.symbol.toLowerCase().includes(s) || x.company_name.toLowerCase().includes(s)))
      .sort((a, b) => Number(!a.symbol.toLowerCase().startsWith(s)) - Number(!b.symbol.toLowerCase().startsWith(s)))
      .slice(0, 8);
  }, [q, stocks, exclude]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, []);
  const pick = (t: string) => { onAdd(t); setQ(''); setOpen(false); setHi(0); };
  return (
    <div ref={boxRef} className="relative w-full sm:w-72">
      <Plus className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" aria-hidden="true" />
      <input value={q} autoFocus={autoFocus} onChange={e => { setQ(e.target.value); setOpen(true); setHi(0); }} onFocus={() => setOpen(true)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter' && results[hi]) { e.preventDefault(); pick(results[hi].symbol); }
          else if (e.key === 'Escape') setOpen(false);
        }}
        role="combobox" aria-expanded={open && results.length > 0} aria-controls="wl-add-results" aria-label="Ajouter un titre à la liste"
        placeholder="Ajouter un titre (ex. SNTS, Orange…)"
        className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-navy-700/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 placeholder:text-slate-400" />
      {open && results.length > 0 && (
        <ul id="wl-add-results" role="listbox" className="absolute z-40 mt-1 w-full rounded-xl bg-white shadow-2xl ring-1 ring-navy-700/10 py-1 max-h-80 overflow-y-auto">
          {results.map((s, i) => {
            const logo = getStockLogo(s.symbol, s.logo_url);
            return (
              <li key={s.symbol} role="option" aria-selected={i === hi}>
                <button type="button" onMouseEnter={() => setHi(i)} onClick={() => pick(s.symbol)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-left ${i === hi ? 'bg-navy-700/[0.05]' : ''}`}>
                  {logo ? <img src={logo} alt="" loading="lazy" decoding="async" className="w-6 h-6 rounded object-contain ring-1 ring-navy-700/10 bg-white" /> : <span className="w-6 h-6 rounded bg-navy-50 text-[9px] font-extrabold text-navy-700 flex items-center justify-center">{s.symbol.slice(0, 2)}</span>}
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-navy-700">{s.symbol}</span>
                    <span className="block text-[11px] text-slate-500 truncate">{s.company_name}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────
export default function WatchlistPage() {
  const { data: lists, isLoading: listsLoading, isError: listsError } = useWatchlistLists();
  const { data: items = [], isLoading: itemsLoading, isFetching, refetch } = useWatchlistEnriched();
  const { data: stocks = [] } = useStocks();
  const { data: series, isLoading: seriesLoading } = useScreenerSeries();
  const { data: board } = useQuery({ queryKey: ['gscore-board'], queryFn: fetchGScoreBoard, staleTime: 15 * 60 * 1000 });
  // Colonnes réservées : Score SIMBA et valorisation (formule Pro)
  const { limits } = usePlan();
  const { data: allowance } = useWatchlistAllowance();
  const { data: valuations } = useQuery({ queryKey: ['valuation-board'], queryFn: fetchValuationBoard, staleTime: 10 * 60 * 1000, enabled: Boolean(limits?.watchlistValuationColumn) });
  const isLocked = (id: ColId) => Boolean(limits) && ((id === 'simba' && !limits!.watchlistScoreColumn) || ((id === 'value' || id === 'upside') && !limits!.watchlistValuationColumn));
  const { data: alerts = [] } = usePriceAlerts();
  const mut = useWatchlistListMutations();
  const updateItem = useUpdateWatchlistItem();
  const unfollow = useRemoveFromWatchlist();
  useQuotaLimitNudge(items.length, Infinity);

  // Préférences
  const [activeId, setActiveIdState] = useState<string | null>(() => readLS<string | null>(LS.list, null));
  const [view, setViewState] = useState<ViewId>(() => readLS<ViewId>(LS.view, 'apercu'));
  const [colPrefs, setColPrefs] = useState<Record<ViewId, ColId[]>>(() => ({ ...DEFAULT_COLS, ...readLS<Partial<Record<ViewId, ColId[]>>>(LS.cols, {}) }));
  const [spark, setSparkState] = useState<SparkSpan>(() => readLS<SparkSpan>(LS.spark, '1M'));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(readLS<string[]>(LS.collapsed, [])));
  const setActiveId = (id: string) => { setActiveIdState(id); writeLS(LS.list, id); };
  const setView = (v: ViewId) => { setViewState(v); writeLS(LS.view, v); };
  const setSpark = (s: SparkSpan) => { setSparkState(s); writeLS(LS.spark, s); };
  const setCols = (v: ViewId, cols: ColId[]) => setColPrefs(p => { const n = { ...p, [v]: cols }; writeLS(LS.cols, n); return n; });
  const toggleCollapsed = (key: string) => setCollapsed(p => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); writeLS(LS.collapsed, [...n]); return n; });

  // État de la page
  const [search, setSearch] = useState('');
  const [flagFilter, setFlagFilter] = useState<WatchlistFlag | 'none' | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [editItem, setEditItem] = useState<WatchlistItemEnriched | null>(null);
  const [alertFor, setAlertFor] = useState<string | null>(null);
  const [panelFor, setPanelFor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ kind: 'row' | 'flag' | 'cols' | 'list'; key: string; anchor: HTMLElement } | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'list' | 'section'; id: string; value: string } | null>(null);
  const [newList, setNewList] = useState<string | null>(null);

  const active: WatchlistList | undefined = lists?.find(l => l.id === activeId) ?? lists?.[0];
  const entries = active?.entries ?? [];

  // Données par titre
  const itemBy = useMemo(() => new Map(items.map(i => [i.stock_ticker, i])), [items]);
  const stockBy = useMemo(() => new Map(stocks.map(s => [s.symbol, s])), [stocks]);
  const gBy = useMemo(() => new Map((board?.rows ?? []).map(r => [r.symbol, r])), [board]);
  const vBy = useMemo(() => new Map((valuations?.rows ?? []).map(r => [r.symbol, r])), [valuations]);
  const rowOf = useCallback((t: string): WRow => ({ ticker: t, item: itemBy.get(t), stock: stockBy.get(t), series: series?.[t], g: gBy.get(t), v: vBy.get(t) }), [itemBy, stockBy, series, gBy, vBy]);
  const alertsBy = useMemo(() => {
    const m = new Map<string, PriceAlert[]>();
    for (const a of alerts) m.set(a.stock_ticker, [...(m.get(a.stock_ticker) ?? []), a]);
    return m;
  }, [alerts]);

  // Colonnes de la vue
  const cols = (colPrefs[view]?.length ? colPrefs[view] : DEFAULT_COLS[view]).filter(id => COL_BY_ID[id] && !isLocked(id)).map(id => COL_BY_ID[id]);
  const ctx = { spark, seriesLoading };

  // Segments (sections) + filtres + tri à l'intérieur de chaque section
  const q = search.trim().toLowerCase();
  const filtering = !!q || flagFilter != null;
  const matches = useCallback((t: string) => {
    const it = itemBy.get(t);
    if (flagFilter === 'none' ? !!it?.flag : flagFilter ? it?.flag !== flagFilter : false) return false;
    if (!q) return true;
    const r = rowOf(t);
    return t.toLowerCase().includes(q) || nameOf(r).toLowerCase().includes(q) || (it?.note ?? '').toLowerCase().includes(q) || (it?.tags ?? []).some(x => x.includes(q));
  }, [itemBy, flagFilter, q, rowOf]);

  const segs = useMemo<Seg[]>(() => {
    const out: Seg[] = [{ section: null, sectionIndex: -1, stocks: [] }];
    entries.forEach((e, i) => {
      if (e.type === 'section') out.push({ section: e, sectionIndex: i, stocks: [] });
      else out[out.length - 1].stocks.push({ entryIndex: i, ticker: e.ticker });
    });
    for (const s of out) {
      s.stocks = s.stocks.filter(x => matches(x.ticker));
      if (sort) {
        const get = sort.key === 'name' ? null : COL_BY_ID[sort.key]?.sort;
        s.stocks.sort((a, b) => {
          if (!get) return sort.dir * a.ticker.localeCompare(b.ticker);
          const va = get(rowOf(a.ticker)), vb = get(rowOf(b.ticker));
          if (va == null && vb == null) return 0;
          if (va == null) return 1;
          if (vb == null) return -1;
          return sort.dir * (va - vb);
        });
      }
    }
    return out.filter(s => s.section || s.stocks.length);
  }, [entries, matches, sort, rowOf]);

  const listTickers = useMemo(() => entries.filter((e): e is StockEntry => e.type === 'stock').map(e => e.ticker), [entries]);
  const listTickerSet = useMemo(() => new Set(listTickers), [listTickers]);
  const visibleCount = segs.reduce((n, s) => n + s.stocks.length, 0);
  const canDrag = !sort && !filtering;

  // Chiffres clés de la liste
  const kpi = useMemo(() => {
    const rows = listTickers.map(rowOf);
    const ch = rows.map(chgPctOf).filter((v): v is number => v != null);
    const notes = rows.map(r => r.g?.note).filter((v): v is number => v != null);
    const activeAlerts = alerts.filter(a => a.is_active && listTickerSet.has(a.stock_ticker)).length;
    return {
      up: ch.filter(v => v > 0).length, down: ch.filter(v => v < 0).length, flat: ch.filter(v => v === 0).length,
      simba: notes.length ? Math.round(notes.reduce((s, v) => s + v, 0) / notes.length) : null,
      alerts: activeAlerts, withChange: ch.length,
    };
  }, [listTickers, rowOf, alerts, listTickerSet]);
  const flagCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of listTickers) { const f = itemBy.get(t)?.flag ?? 'none'; m.set(f, (m.get(f) ?? 0) + 1); }
    return m;
  }, [listTickers, itemBy]);

  // Glisser-déposer (souris et tactile) — désactivé pendant un tri ou un filtre
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const moveEntry = (from: number, to: number) => {
    if (!active || from === to || from + 1 === to) return;
    const next = [...entries];
    const [x] = next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, x);
    mut.update.mutate({ id: active.id, patch: { entries: next } });
  };
  const overFromY = (y: number) => {
    const rows = Array.from(tbodyRef.current?.querySelectorAll<HTMLTableRowElement>('tr[data-entry]') ?? []);
    for (const r of rows) {
      const b = r.getBoundingClientRect();
      if (y < b.top + b.height / 2) return Number(r.dataset.entry);
    }
    return entries.length;
  };
  const onGripDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (!canDrag) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from: index, over: index });
  };
  const onGripMove = (e: ReactPointerEvent<HTMLButtonElement>) => { if (drag) setDrag({ ...drag, over: overFromY(e.clientY) }); };
  const onGripUp = () => { if (drag) moveEntry(drag.from, drag.over); setDrag(null); };
  const onGripKey = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!canDrag) return;
    if (e.key === 'ArrowUp' && index > 0) { e.preventDefault(); moveEntry(index, index - 1); }
    if (e.key === 'ArrowDown' && index < entries.length - 1) { e.preventDefault(); moveEntry(index, index + 2); }
  };

  // Actions
  const addSection = () => {
    if (!active) return;
    const id = newSectionId();
    mut.update.mutate({ id: active.id, patch: { entries: [...entries, { type: 'section', id, title: 'Nouvelle section' }] } });
    setRenaming({ kind: 'section', id, value: 'Nouvelle section' });
  };
  const commitRename = () => {
    if (!renaming || !active) return setRenaming(null);
    const v = renaming.value.trim();
    if (renaming.kind === 'list') {
      if (v && v !== lists?.find(l => l.id === renaming.id)?.name) mut.update.mutate({ id: renaming.id, patch: { name: v.slice(0, 40) } });
    } else {
      const next = entries.map(e => (e.type === 'section' && e.id === renaming.id ? { ...e, title: (v || 'Section').slice(0, 40) } : e));
      mut.update.mutate({ id: active.id, patch: { entries: next } });
    }
    setRenaming(null);
  };
  const removeSection = (id: string) => active && mut.update.mutate({ id: active.id, patch: { entries: entries.filter(e => !(e.type === 'section' && e.id === id)) } });
  const createList = () => {
    const name = (newList ?? '').trim();
    if (!name) return setNewList(null);
    mut.create.mutate(name, { onSuccess: l => { setActiveId(l.id); setNewList(null); } });
  };
  const deleteList = (l: WatchlistList) => {
    const n = l.entries.filter(e => e.type === 'stock').length;
    if (!window.confirm(`Supprimer la liste « ${l.name} » ?${n ? `\n\nLes titres qui ne figurent dans aucune autre liste ne seront plus suivis (leurs alertes restent).` : ''}`)) return;
    mut.remove.mutate(l.id);
  };
  const setFlag = (t: string, flag: WatchlistFlag | null) => updateItem.mutate({ stockTicker: t, data: { flag } });
  const headerSort = (key: SortKey) => setSort(s => (!s || s.key !== key ? { key, dir: key === 'name' ? 1 : -1 } : s.dir === -1 && key !== 'name' ? { key, dir: 1 } : s.dir === 1 && key === 'name' ? { key, dir: -1 } : null));

  const loading = listsLoading || itemsLoading;
  const colSpan = cols.length + 2;
  const panelRow = panelFor ? rowOf(panelFor) : null;
  const alertRow = alertFor ? rowOf(alertFor) : null;

  // Liste active disparue (supprimée ailleurs) : revenir à la première
  useEffect(() => { if (lists?.length && activeId && !lists.some(l => l.id === activeId)) setActiveIdState(lists[0].id); }, [lists, activeId]);

  // ── Rendu d'une ligne de titre ──
  const renderStock = (entryIndex: number, t: string) => {
    const r = rowOf(t);
    const it = r.item;
    const logo = getStockLogo(t, logoOf(r));
    const fl = flagHex(it?.flag);
    const al = (alertsBy.get(t) ?? []).filter(a => a.is_active).length;
    const isOver = drag && drag.over === entryIndex && drag.from !== entryIndex && drag.from + 1 !== entryIndex;
    return (
      <tr key={`s-${t}`} data-entry={entryIndex}
        onClick={e => { if (!(e.target as HTMLElement).closest('button,a,input,[data-noopen]')) setPanelFor(t); }}
        className={`group cursor-pointer transition-colors ${panelFor === t ? 'bg-brand-50/50' : 'hover:bg-navy-700/[0.025]'} ${drag?.from === entryIndex ? 'opacity-40' : ''} ${isOver ? 'shadow-[inset_0_2px_0_#F48418]' : ''}`}>
        <td className={`sticky left-0 z-[1] py-2.5 pl-1 pr-3 ${panelFor === t ? 'bg-[#FEF6EC]' : 'bg-white group-hover:bg-[#FAFBFC]'}`}>
          <div className="flex items-center gap-1.5 min-w-[180px]">
            <button type="button" aria-label={`Déplacer ${t} (flèches haut et bas)`} title={canDrag ? 'Glisser pour réordonner' : 'Retirez le tri et les filtres pour réordonner'}
              onPointerDown={e => onGripDown(e, entryIndex)} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={() => setDrag(null)} onKeyDown={e => onGripKey(e, entryIndex)}
              className={`p-1 rounded touch-none ${canDrag ? 'text-slate-300 hover:text-navy-700 cursor-grab active:cursor-grabbing' : 'text-slate-200 cursor-not-allowed'}`}>
              <GripVertical className="w-4 h-4" />
            </button>
            <button type="button" onClick={e => setMenu({ kind: 'flag', key: t, anchor: e.currentTarget })} aria-label={fl ? `Drapeau de ${t}, changer` : `Ajouter un drapeau à ${t}`} title="Drapeau"
              className="p-1 rounded hover:bg-navy-700/[0.06]">
              {fl ? <span className="block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: fl }} /> : <Flag className="w-3 h-3 text-slate-300 group-hover:text-slate-400" />}
            </button>
            {logo ? <img src={logo} alt="" loading="lazy" decoding="async" className="w-8 h-8 rounded-lg object-contain bg-white ring-1 ring-navy-700/10 shrink-0" onError={e => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
              : <span className="w-8 h-8 rounded-lg bg-navy-50 text-navy-700 text-[10px] font-extrabold flex items-center justify-center shrink-0">{t.slice(0, 2)}</span>}
            <span className="min-w-0">
              <Link to={`/stock/${t}`} className="block text-sm font-bold text-navy-700 hover:text-brand-700">{t}</Link>
              <span className="block text-[11px] text-slate-500 truncate max-w-[130px]">{nameOf(r)}</span>
            </span>
          </div>
        </td>
        {cols.map(c => (
          <td key={c.id} className={`py-2.5 px-3 text-sm tabular-nums whitespace-nowrap ${c.align === 'left' ? 'text-left' : 'text-right'}`}>{c.render(r, ctx)}</td>
        ))}
        <td className="py-2.5 pl-2 pr-1 text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-0.5">
            <button type="button" onClick={() => setAlertFor(t)} aria-label={al ? `${al} alerte(s) sur ${t}, gérer` : `Créer une alerte sur ${t}`} title={al ? `${al} alerte(s) active(s)` : 'Créer une alerte'}
              className={`relative p-1.5 rounded-lg transition-colors ${al ? 'text-brand-600 hover:bg-brand-50' : 'text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]'}`}>
              <Bell className={`w-4 h-4 ${al ? 'fill-brand-200' : ''}`} />
              {al > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-0.5 rounded-full bg-brand-500 text-[9px] font-bold text-navy-900 flex items-center justify-center">{al}</span>}
            </button>
            <button type="button" onClick={e => setMenu({ kind: 'row', key: t, anchor: e.currentTarget })} aria-label={`Actions pour ${t}`} title="Plus d'actions"
              className="p-1.5 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]">
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const renderSection = (seg: Seg) => {
    const s = seg.section!;
    const key = `${active?.id}:${s.id}`;
    const isCollapsed = collapsed.has(key);
    const isOver = drag && drag.over === seg.sectionIndex && drag.from !== seg.sectionIndex && drag.from + 1 !== seg.sectionIndex;
    return (
      <tr key={`h-${s.id}`} data-entry={seg.sectionIndex} className={`bg-navy-700/[0.035] ${drag?.from === seg.sectionIndex ? 'opacity-40' : ''} ${isOver ? 'shadow-[inset_0_2px_0_#F48418]' : ''}`}>
        <td colSpan={colSpan} className="py-1.5 pl-1 pr-3">
          <div className="sticky left-0 inline-flex items-center gap-1.5 max-w-[90vw]">
            <button type="button" aria-label={`Déplacer la section ${s.title}`} onPointerDown={e => onGripDown(e, seg.sectionIndex)} onPointerMove={onGripMove} onPointerUp={onGripUp}
              onPointerCancel={() => setDrag(null)} onKeyDown={e => onGripKey(e, seg.sectionIndex)}
              className={`p-1 rounded touch-none ${canDrag ? 'text-slate-400 hover:text-navy-700 cursor-grab' : 'text-slate-200 cursor-not-allowed'}`}>
              <GripVertical className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => toggleCollapsed(key)} aria-expanded={!isCollapsed} aria-label={isCollapsed ? `Déplier ${s.title}` : `Replier ${s.title}`} className="p-1 rounded text-navy-700 hover:bg-navy-700/[0.06]">
              {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {renaming?.kind === 'section' && renaming.id === s.id ? (
              <input autoFocus value={renaming.value} maxLength={40} onChange={e => setRenaming({ ...renaming, value: e.target.value })}
                onBlur={commitRename} onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); }}
                aria-label="Nom de la section" className="h-7 w-48 rounded border border-brand-500 px-2 text-xs font-bold uppercase tracking-wider text-navy-700 outline-none" />
            ) : (
              <button type="button" onDoubleClick={() => setRenaming({ kind: 'section', id: s.id, value: s.title })} onClick={() => toggleCollapsed(key)}
                className="text-xs font-extrabold uppercase tracking-[0.12em] text-navy-700">{s.title}</button>
            )}
            <span className="text-[11px] text-slate-400 tabular-nums">{seg.stocks.length}</span>
            <button type="button" onClick={() => setRenaming({ kind: 'section', id: s.id, value: s.title })} className="p-1 rounded text-slate-400 hover:text-navy-700" aria-label={`Renommer la section ${s.title}`}><Pencil className="w-3.5 h-3.5" /></button>
            <button type="button" onClick={() => removeSection(s.id)} className="p-1 rounded text-slate-400 hover:text-red-600" aria-label={`Supprimer la section ${s.title} (les titres restent)`} title="Supprimer la section (les titres restent)"><X className="w-3.5 h-3.5" /></button>
          </div>
        </td>
      </tr>
    );
  };

  const menuRow = menu?.kind === 'row' ? menu.key : null;
  const otherLists = (lists ?? []).filter(l => l.id !== active?.id);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-28">
      <PageTour id="watchlist" steps={WATCHLIST_TOUR} enabled={!listsLoading && !itemsLoading} />
      {/* En-tête */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700"><span className="h-0.5 w-6 bg-brand-500" aria-hidden="true" /> Suivi de marché</p>
          <h1 className="mt-1.5 flex items-center gap-2 text-3xl font-extrabold tracking-tight text-navy-700">
            Ma watchlist <Star className="w-6 h-6 text-brand-500 fill-brand-500" aria-hidden="true" />
          </h1>
          <p className="mt-1 text-sm text-slate-500">{items.length} titre{items.length > 1 ? 's' : ''} suivi{items.length > 1 ? 's' : ''} · {lists?.length ?? 0} liste{(lists?.length ?? 0) > 1 ? 's' : ''}</p>
        </div>
        <button onClick={() => refetch()} className="inline-flex items-center gap-2 h-10 px-3 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500" aria-label="Actualiser les cours">
          <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin text-brand-500' : ''}`} /> <span className="hidden sm:inline">Actualiser</span>
        </button>
      </div>

      {allowance && (allowance.paused.length > 0 || allowance.hiddenLists > 0) && (
        <div className="mt-5 rounded-lg bg-brand-50 px-4 py-3 text-sm text-navy-700">
          <p>
            <strong>Votre formule suit {allowance.limit} titre{allowance.limit === 1 ? '' : 's'}{allowance.listLimit !== null ? ` dans ${allowance.listLimit} liste${allowance.listLimit > 1 ? 's' : ''}` : ''}.</strong>{' '}
            {allowance.paused.length > 0 && <>{allowance.paused.length} autre{allowance.paused.length > 1 ? 's' : ''} titre{allowance.paused.length > 1 ? 's sont conservés' : ' est conservé'} en pause ({allowance.paused.slice(0, 6).join(', ')}{allowance.paused.length > 6 ? '…' : ''}). </>}
            {allowance.hiddenLists > 0 && <>{allowance.hiddenLists} liste{allowance.hiddenLists > 1 ? 's sont conservées' : ' est conservée'} en pause. </>}
            Retirez un titre pour en faire revenir un autre, ou passez à Investisseur pour tout retrouver.
          </p>
          <Link to="/subscriptions?formule=investisseur" className="mt-1 inline-block font-bold text-brand-700 underline">Voir la formule Investisseur</Link>
        </div>
      )}

      {/* Onglets des listes */}
      <div className="mt-6 flex items-end gap-1 border-b border-navy-700/10 overflow-x-auto overflow-y-hidden scrollbar-hide" role="tablist" aria-label="Mes listes">
        {(lists ?? []).map(l => {
          const on = l.id === active?.id;
          const n = l.entries.filter(e => e.type === 'stock').length;
          if (renaming?.kind === 'list' && renaming.id === l.id) {
            return (
              <input key={l.id} autoFocus value={renaming.value} maxLength={40} onChange={e => setRenaming({ ...renaming, value: e.target.value })}
                onBlur={commitRename} onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); }}
                aria-label="Nom de la liste" className="mb-1 h-9 w-44 rounded-md border border-brand-500 px-2 text-sm font-bold text-navy-700 outline-none" />
            );
          }
          return (
            <div key={l.id} className={`group/tab flex items-center shrink-0 border-b-2 -mb-px ${on ? 'border-brand-500' : 'border-transparent'}`}>
              <button role="tab" aria-selected={on} onClick={() => setActiveId(l.id)} onDoubleClick={() => setRenaming({ kind: 'list', id: l.id, value: l.name })}
                className={`h-11 pl-3 pr-1.5 text-sm font-bold whitespace-nowrap ${on ? 'text-navy-700' : 'text-slate-500 hover:text-navy-700'}`}>
                {l.name} <span className={`ml-1 text-xs tabular-nums ${on ? 'text-brand-700' : 'text-slate-400'}`}>{n}</span>
              </button>
              {on ? (
                <button onClick={e => setMenu({ kind: 'list', key: l.id, anchor: e.currentTarget })} aria-label={`Options de la liste ${l.name}`} className="p-1.5 mr-1 rounded text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.05]">
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              ) : <span className="w-2" />}
            </div>
          );
        })}
        {newList != null ? (
          <input autoFocus value={newList} maxLength={40} onChange={e => setNewList(e.target.value)} onBlur={createList}
            onKeyDown={e => { if (e.key === 'Enter') createList(); if (e.key === 'Escape') setNewList(null); }}
            placeholder="Nom de la liste" aria-label="Nom de la nouvelle liste" className="mb-1 h-9 w-44 shrink-0 rounded-md border border-brand-500 px-2 text-sm text-navy-700 outline-none" />
        ) : (
          <button onClick={() => setNewList('')} disabled={(lists?.length ?? 0) >= 20} className="h-11 px-3 shrink-0 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-brand-700 disabled:opacity-40">
            <ListPlus className="w-4 h-4" aria-hidden="true" /> Nouvelle liste
          </button>
        )}
      </div>

      {/* Chiffres clés */}
      {listTickers.length > 0 && (
        <div className="mt-5 grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">En hausse</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-2xl font-extrabold text-green-600 tabular-nums"><TrendingUp className="w-5 h-5" aria-hidden="true" />{kpi.up}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">En baisse</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-2xl font-extrabold text-red-600 tabular-nums"><TrendingDown className="w-5 h-5" aria-hidden="true" />{kpi.down}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Score SIMBA moyen</p>
            <p className="mt-0.5 text-2xl font-extrabold text-navy-700 tabular-nums">{kpi.simba ?? '–'}<span className="text-sm font-semibold text-slate-400">/100</span></p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Alertes actives</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-2xl font-extrabold text-navy-700 tabular-nums"><Bell className="w-5 h-5 text-brand-500" aria-hidden="true" />{kpi.alerts}</p>
          </div>
          {kpi.withChange > 1 && (
            <div className="col-span-2 md:col-span-4">
              <div className="h-2 rounded-full overflow-hidden bg-slate-200 flex" role="img" aria-label={`${kpi.up} en hausse, ${kpi.flat} stables, ${kpi.down} en baisse`}>
                <div className="h-full bg-green-500" style={{ width: `${(kpi.up / kpi.withChange) * 100}%` }} />
                <div className="h-full bg-slate-300" style={{ width: `${(kpi.flat / kpi.withChange) * 100}%` }} />
                <div className="h-full bg-red-500" style={{ width: `${(kpi.down / kpi.withChange) * 100}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Barre d'outils */}
      <div className="mt-6 flex flex-col xl:flex-row gap-3 xl:items-center">
        <div className="inline-flex rounded-lg bg-navy-700/[0.05] p-1 self-start overflow-x-auto scrollbar-hide max-w-full" role="tablist" aria-label="Vue">
          {VIEWS.map(v => (
            <button key={v.id} role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${view === v.id ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
              {v.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:ml-auto">
          {active && <AddStockSearch stocks={stocks} exclude={listTickerSet} onAdd={t => { mut.addStock.mutate({ id: active.id, ticker: t }); trackWatchlistAction('add', t); }} />}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" aria-hidden="true" />
            <input value={search} onChange={e => setSearch(e.target.value)} type="search" aria-label="Filtrer la liste" placeholder="Filtrer…"
              className="h-10 w-40 pl-9 pr-3 text-sm bg-white border border-navy-700/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 placeholder:text-slate-400" />
          </div>
          <button onClick={addSection} disabled={!active} className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500" title="Ajouter un séparateur (ex. Banques, Télécoms)">
            <FolderPlus className="w-4 h-4" aria-hidden="true" /> Section
          </button>
          <button onClick={e => setMenu({ kind: 'cols', key: view, anchor: e.currentTarget })} className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500" aria-haspopup="menu">
            <Columns3 className="w-4 h-4" aria-hidden="true" /> Colonnes
          </button>
        </div>
      </div>

      {/* Drapeaux + état du tri */}
      {listTickers.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold uppercase tracking-wider text-slate-400 mr-1">Drapeaux</span>
          <button onClick={() => setFlagFilter(null)} aria-pressed={flagFilter == null}
            className={`px-2.5 py-1 rounded-full border font-semibold ${flagFilter == null ? 'bg-navy-700 border-navy-700 text-white' : 'border-navy-700/15 text-navy-700 hover:border-brand-500'}`}>Tous</button>
          {FLAGS.filter(f => flagCounts.get(f.id)).map(f => (
            <button key={f.id} onClick={() => setFlagFilter(flagFilter === f.id ? null : f.id)} aria-pressed={flagFilter === f.id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold ${flagFilter === f.id ? 'bg-navy-700 border-navy-700 text-white' : 'border-navy-700/15 text-navy-700 hover:border-brand-500'}`}>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: f.hex }} aria-hidden="true" />{f.label} <span className="opacity-60 tabular-nums">{flagCounts.get(f.id)}</span>
            </button>
          ))}
          {(flagCounts.get('none') ?? 0) > 0 && flagCounts.size > 1 && (
            <button onClick={() => setFlagFilter(flagFilter === 'none' ? null : 'none')} aria-pressed={flagFilter === 'none'}
              className={`px-2.5 py-1 rounded-full border font-semibold ${flagFilter === 'none' ? 'bg-navy-700 border-navy-700 text-white' : 'border-navy-700/15 text-slate-500 hover:border-brand-500'}`}>Sans drapeau</button>
          )}
          <span className="ml-auto text-slate-500">
            {sort ? <>Trié par <strong className="text-navy-700">{sort.key === 'name' ? 'titre' : COL_BY_ID[sort.key].label}</strong> · <button onClick={() => setSort(null)} className="font-semibold text-brand-700 hover:underline">ordre manuel</button></>
              : filtering ? `${visibleCount} sur ${listTickers.length}` : 'Glissez les poignées pour réordonner · cliquez une ligne pour le détail'}
          </span>
        </div>
      )}

      {/* Tableau */}
      <div className="mt-3">
        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="w-7 h-7 animate-spin text-brand-500" /></div>
        ) : listsError ? (
          <p className="py-16 text-center text-sm text-slate-500">Impossible de charger vos listes pour l'instant. <button onClick={() => window.location.reload()} className="font-semibold text-brand-700 hover:underline">Réessayer</button></p>
        ) : listTickers.length === 0 && entries.length === 0 ? (
          <div className="text-center py-16 border-y border-navy-700/10">
            <Star className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
            <p className="text-lg font-bold text-navy-700">{items.length === 0 ? 'Votre watchlist est vide' : 'Cette liste est vide'}</p>
            <p className="text-sm text-slate-500 mt-1 mb-5">Ajoutez des titres avec le champ « Ajouter un titre », ou depuis les marchés.</p>
            <Link to="/markets" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-navy-700 text-sm font-semibold text-white hover:bg-navy-800">Explorer les marchés</Link>
          </div>
        ) : (
          <div className="relative overflow-x-auto -mx-4 sm:mx-0 border-y border-navy-700/10">
            <table className="w-full text-sm border-collapse" data-tour="wl-table">
              <colgroup>
                <col style={{ width: 230 }} />
                {cols.map(c => <col key={c.id} style={{ width: c.width }} />)}
                <col style={{ width: 76 }} />
              </colgroup>
              <thead>
                <tr className="border-b-2 border-navy-700 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="sticky left-0 z-[2] bg-white py-2.5 pl-3 pr-3 text-left" aria-sort={sort?.key === 'name' ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>
                    <button onClick={() => headerSort('name')} className={`inline-flex items-center gap-1 uppercase ${sort?.key === 'name' ? 'text-navy-700' : 'hover:text-navy-700'}`}>
                      Titre {sort?.key === 'name' && (sort.dir < 0 ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                    </button>
                  </th>
                  {cols.map(c => (
                    <th key={c.id} scope="col" className={`py-2.5 px-3 whitespace-nowrap ${c.align === 'left' ? 'text-left' : 'text-right'}`} title={c.help}
                      aria-sort={sort?.key === c.id ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>
                      {c.id === 'spark' ? (
                        <span className="inline-flex items-center gap-1 justify-end">
                          {(['1W', '1M', '3M', '1Y'] as SparkSpan[]).map(s => (
                            <button key={s} onClick={() => setSpark(s)} aria-pressed={spark === s} className={`px-1 rounded uppercase ${spark === s ? 'text-navy-700 bg-navy-700/[0.06]' : 'hover:text-navy-700'}`}>
                              {{ '1W': '1S', '1M': '1M', '3M': '3M', '1Y': '1A' }[s]}
                            </button>
                          ))}
                        </span>
                      ) : c.sort ? (
                        <button onClick={() => headerSort(c.id)} className={`inline-flex items-center gap-1 uppercase ${sort?.key === c.id ? 'text-navy-700' : 'hover:text-navy-700'}`}>
                          {c.label} {sort?.key === c.id && (sort.dir < 0 ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />)}
                        </button>
                      ) : c.label}
                    </th>
                  ))}
                  <th scope="col" className="py-2.5 pr-2"><span className="sr-only">Alertes et actions</span></th>
                </tr>
              </thead>
              <tbody ref={tbodyRef} className="divide-y divide-navy-700/10">
                {segs.map(seg => {
                  const hidden = seg.section && collapsed.has(`${active?.id}:${seg.section.id}`);
                  return [
                    seg.section ? renderSection(seg) : null,
                    ...(hidden ? [] : seg.stocks.map(s => renderStock(s.entryIndex, s.ticker))),
                  ];
                })}
                {drag && drag.over === entries.length && (
                  <tr aria-hidden="true"><td colSpan={colSpan} className="p-0"><div className="h-0.5 bg-brand-500" /></td></tr>
                )}
                {filtering && visibleCount === 0 && (
                  <tr><td colSpan={colSpan} className="py-10 text-center text-sm text-slate-500">Aucun titre ne correspond{q ? ` à « ${search} »` : ''}.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {listTickers.length > 0 && (
          <p className="mt-3 text-[11px] text-slate-400">
            Cours relevés toutes les 15 minutes pendant la séance. Score SIMBA : note de confiance de 0 à 100, informative, qui ne constitue pas un conseil d'achat ou de vente.
          </p>
        )}
      </div>

      {/* Menus */}
      {menu?.kind === 'flag' && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={190} align="left" label="Drapeau">
          {FLAGS.map(f => (
            <button key={f.id} role="menuitem" className={menuItem} onClick={() => { setFlag(menu.key, f.id); setMenu(null); }}>
              <span className="w-3 h-3 rounded-full" style={{ backgroundColor: f.hex }} aria-hidden="true" /> {f.label}
              {itemBy.get(menu.key)?.flag === f.id && <Check className="w-4 h-4 ml-auto text-brand-600" />}
            </button>
          ))}
          <button role="menuitem" className={menuItem} onClick={() => { setFlag(menu.key, null); setMenu(null); }} disabled={!itemBy.get(menu.key)?.flag}>
            <X className="w-3 h-3 text-slate-400" /> Retirer le drapeau
          </button>
        </Popover>
      )}
      {menuRow && menu && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={250} label={`Actions ${menuRow}`}>
          <button role="menuitem" className={menuItem} onClick={() => { setPanelFor(menuRow); setMenu(null); }}><ChevronRight className="w-4 h-4 text-slate-400" /> Détails rapides</button>
          <button role="menuitem" className={menuItem} onClick={() => { const it = itemBy.get(menuRow); if (it) setEditItem(it); setMenu(null); }}><Pencil className="w-4 h-4 text-slate-400" /> Note, tags et prix d'entrée</button>
          <button role="menuitem" className={menuItem} onClick={() => { setAlertFor(menuRow); setMenu(null); }}><Bell className="w-4 h-4 text-slate-400" /> Alertes</button>
          {otherLists.length > 0 && (
            <>
              <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Ajouter aussi à</p>
              {otherLists.map(l => {
                const has = l.entries.some(e => e.type === 'stock' && e.ticker === menuRow);
                return (
                  <button key={l.id} role="menuitem" className={menuItem} disabled={has} onClick={() => { mut.addStock.mutate({ id: l.id, ticker: menuRow }); setMenu(null); }}>
                    <Copy className="w-4 h-4 text-slate-400" /> <span className="truncate">{l.name}</span>{has && <Check className="w-4 h-4 ml-auto text-slate-400" />}
                  </button>
                );
              })}
            </>
          )}
          <div className="my-1 border-t border-navy-700/10" />
          {active && (lists?.length ?? 0) > 1 && (
            <button role="menuitem" className={menuItem} onClick={() => { mut.removeStock.mutate({ id: active.id, ticker: menuRow }); setMenu(null); }}>
              <EyeOff className="w-4 h-4 text-slate-400" /> Retirer de « {active.name} »
            </button>
          )}
          <button role="menuitem" className={`${menuItem} text-red-600`} onClick={() => { trackWatchlistAction('remove', menuRow); unfollow.mutate(menuRow); setMenu(null); if (panelFor === menuRow) setPanelFor(null); }}>
            <Trash2 className="w-4 h-4" /> Ne plus suivre ce titre
          </button>
        </Popover>
      )}
      {menu?.kind === 'list' && (() => {
        const l = lists?.find(x => x.id === menu.key);
        if (!l) return null;
        return (
          <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={220} label={`Liste ${l.name}`}>
            <button role="menuitem" className={menuItem} onClick={() => { setRenaming({ kind: 'list', id: l.id, value: l.name }); setMenu(null); }}><Pencil className="w-4 h-4 text-slate-400" /> Renommer</button>
            <button role="menuitem" className={menuItem} onClick={() => { addSection(); setMenu(null); }}><FolderPlus className="w-4 h-4 text-slate-400" /> Ajouter une section</button>
            <button role="menuitem" className={`${menuItem} text-red-600`} disabled={(lists?.length ?? 0) <= 1} onClick={() => { setMenu(null); deleteList(l); }}>
              <Trash2 className="w-4 h-4" /> Supprimer la liste
            </button>
            {(lists?.length ?? 0) <= 1 && <p className="px-3 pb-1.5 text-[11px] text-slate-400">Votre dernière liste ne peut pas être supprimée.</p>}
          </Popover>
        );
      })()}
      {menu?.kind === 'cols' && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={260} label="Colonnes">
          <p className="px-3 pt-1 pb-2 text-xs text-slate-500">Colonnes de la vue <strong className="text-navy-700">{VIEWS.find(v => v.id === view)?.label}</strong></p>
          {(['Séance', 'Performance', 'Fondamentaux', 'Technique', 'Suivi'] as const).map(g => (
            <div key={g}>
              <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{g}</p>
              {COLUMNS.filter(c => c.group === g).map(c => {
                const on = cols.some(x => x.id === c.id);
                if (isLocked(c.id)) {
                  return (
                    <LockedAction key={c.id} feature="watchlist.columns" requiredPlan="pro" message="Ajoutez le Score SIMBA et la valeur estimée de chaque titre à votre liste de suivi, et triez-la dessus."
                      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm text-slate-500 hover:bg-navy-700/[0.04]">
                      {c.label}
                    </LockedAction>
                  );
                }
                return (
                  <label key={c.id} className="flex items-center gap-2.5 px-3 py-1.5 text-sm text-navy-700 hover:bg-navy-700/[0.04] cursor-pointer" title={c.help}>
                    <input type="checkbox" checked={on} className="accent-brand-500 w-4 h-4"
                      onChange={() => {
                        const cur = cols.map(x => x.id);
                        const next = on ? cur.filter(x => x !== c.id) : COLUMNS.map(x => x.id).filter(x => cur.includes(x) || x === c.id);
                        if (next.length) setCols(view, next);
                      }} />
                    {c.label}
                  </label>
                );
              })}
            </div>
          ))}
          <div className="mt-1 border-t border-navy-700/10 px-3 pt-2 pb-1">
            <button onClick={() => setCols(view, DEFAULT_COLS[view])} className="text-xs font-semibold text-brand-700 hover:underline">Réinitialiser cette vue</button>
          </div>
        </Popover>
      )}

      {/* Fenêtres */}
      {editItem && (
        <EditModal item={editItem} onClose={() => setEditItem(null)} isSaving={updateItem.isPending}
          onSave={data => updateItem.mutate({ stockTicker: editItem.stock_ticker, data }, { onSuccess: () => setEditItem(null) })} />
      )}
      <Suspense fallback={null}>
        {alertRow && <AlertRuleDialog ticker={alertRow.ticker} name={nameOf(alertRow)} snapshot={snapshotOf(alertRow)} onClose={() => setAlertFor(null)} />}
        {panelRow && !alertRow && !editItem && (
          <WatchlistQuickPanel row={panelRow} alerts={alertsBy.get(panelRow.ticker) ?? []} onClose={() => setPanelFor(null)}
            onOpenAlerts={() => setAlertFor(panelRow.ticker)} onEdit={() => { const it = itemBy.get(panelRow.ticker); if (it) setEditItem(it); }} />
        )}
      </Suspense>
    </div>
  );
}
