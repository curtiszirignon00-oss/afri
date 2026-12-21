// Listes de la watchlist (onglets, ordre, sections) — GET/POST/PATCH/DELETE /api/watchlist/lists
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { apiFetch } from './useApi';

export type ListEntry = { type: 'section'; id: string; title: string } | { type: 'stock'; ticker: string };
export interface WatchlistList { id: string; name: string; position: number; entries: ListEntry[] }

const KEY = ['watchlist-lists'];

/** Titres et listes mis en pause parce qu'ils dépassent la formule (rien n'est supprimé). */
export interface WatchlistAllowance { limit: number | null; listLimit: number | null; paused: string[]; hiddenLists: number }

export function useWatchlistAllowance(enabled = true) {
  return useQuery({
    queryKey: ['watchlist', 'allowance'],
    queryFn: () => apiFetch<WatchlistAllowance>('/watchlist/my/allowance'),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

export function useWatchlistLists(enabled = true) {
  return useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<WatchlistList[]>('/watchlist/lists'),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

export function newSectionId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function useWatchlistListMutations() {
  const qc = useQueryClient();
  const setList = (list: WatchlistList) =>
    qc.setQueryData<WatchlistList[]>(KEY, prev => (prev ?? []).map(l => (l.id === list.id ? list : l)));
  const refreshItems = () => qc.invalidateQueries({ queryKey: ['watchlist'] });
  const fail = (e: Error) => toast.error(e.message || 'Action impossible');

  const create = useMutation({
    mutationFn: (name: string) => apiFetch<WatchlistList>('/watchlist/lists', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: list => qc.setQueryData<WatchlistList[]>(KEY, prev => [...(prev ?? []), list]),
    onError: fail,
  });

  // Renommage, ordre et sections : appliqués tout de suite, annulés si le serveur refuse
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<WatchlistList, 'name' | 'entries' | 'position'>> }) =>
      apiFetch<WatchlistList>(`/watchlist/lists/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<WatchlistList[]>(KEY);
      qc.setQueryData<WatchlistList[]>(KEY, (prev ?? []).map(l => (l.id === id ? { ...l, ...patch } : l)));
      return { prev };
    },
    onError: (e: Error, _v, ctx) => { if (ctx?.prev) qc.setQueryData(KEY, ctx.prev); fail(e); },
    onSuccess: setList,
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiFetch<{ unfollowed: string[] }>(`/watchlist/lists/${id}`, { method: 'DELETE' }),
    onSuccess: (_r, id) => {
      qc.setQueryData<WatchlistList[]>(KEY, prev => (prev ?? []).filter(l => l.id !== id));
      refreshItems();
      toast.success('Liste supprimée');
    },
    onError: fail,
  });

  const addStock = useMutation({
    mutationFn: ({ id, ticker }: { id: string; ticker: string }) =>
      apiFetch<WatchlistList>(`/watchlist/lists/${id}/stocks`, { method: 'POST', body: JSON.stringify({ stockTicker: ticker }) }),
    onSuccess: (list, { ticker }) => { setList(list); refreshItems(); toast.success(`${ticker} ajouté à « ${list.name} »`); },
    onError: fail,
  });

  const removeStock = useMutation({
    mutationFn: ({ id, ticker }: { id: string; ticker: string }) =>
      apiFetch<{ list: WatchlistList; unfollowed: boolean }>(`/watchlist/lists/${id}/stocks/${ticker}`, { method: 'DELETE' }),
    onMutate: async ({ id, ticker }) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<WatchlistList[]>(KEY);
      qc.setQueryData<WatchlistList[]>(KEY, (prev ?? []).map(l => (l.id === id
        ? { ...l, entries: l.entries.filter(e => !(e.type === 'stock' && e.ticker === ticker)) } : l)));
      return { prev };
    },
    onError: (e: Error, _v, ctx) => { if (ctx?.prev) qc.setQueryData(KEY, ctx.prev); fail(e); },
    onSuccess: (r, { ticker }) => {
      setList(r.list);
      if (r.unfollowed) refreshItems();
      toast.success(r.unfollowed ? `${ticker} n'est plus suivi` : `${ticker} retiré de « ${r.list.name} »`);
    },
  });

  return { create, update, remove, addStock, removeStock };
}
