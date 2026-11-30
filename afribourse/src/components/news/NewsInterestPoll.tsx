// Sondage de la barre latérale /news : « Quelle action vous intéresse le plus en ce moment ? »
// Propositions = actions les plus consultées par l'utilisateur (sinon 3 au hasard) + « Autre ».
// L'utilisateur est notifié dès qu'un article sur l'action choisie est publié.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, Plus, Search, X } from 'lucide-react';
import { apiClient } from '../../lib/api-client';
import { useAuth } from '../../contexts/AuthContext';

type StockLite = { symbol: string; company_name: string };
type Poll = {
  suggestions: StockLite[];
  source: 'viewed' | 'random';
  myVotes: string[];
  top: { ticker: string; company_name: string; votes: number }[];
  totalVotes: number;
  stocks: StockLite[];
  maxVotes: number;
};

export default function NewsInterestPoll() {
  const { isLoggedIn } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: poll, isLoading } = useQuery({
    queryKey: ['news-interest', isLoggedIn],
    queryFn: async () => (await apiClient.get<Poll>('/news/interest')).data,
    staleTime: 5 * 60 * 1000,
  });

  const [selected, setSelected] = useState<string[]>([]);
  const [extra, setExtra] = useState<StockLite[]>([]); // actions ajoutées via « Autre »
  const [otherOpen, setOtherOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);

  // Votes déjà enregistrés : pré-cochés
  useEffect(() => {
    if (!poll) return;
    setSelected(poll.myVotes);
    const known = new Set(poll.suggestions.map(s => s.symbol));
    setExtra(poll.stocks.filter(s => poll.myVotes.includes(s.symbol) && !known.has(s.symbol)));
  }, [poll]);

  const save = useMutation({
    mutationFn: async (tickers: string[]) => (await apiClient.post('/news/interest', { tickers })).data,
    onSuccess: () => { setEditing(false); qc.invalidateQueries({ queryKey: ['news-interest'] }); },
  });

  const max = poll?.maxVotes ?? 3;
  const options = useMemo(() => [...(poll?.suggestions ?? []), ...extra], [poll, extra]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!poll || !q) return [];
    const shown = new Set(options.map(o => o.symbol));
    return poll.stocks
      .filter(s => !shown.has(s.symbol) && (s.symbol.toLowerCase().includes(q) || s.company_name.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [poll, query, options]);

  if (isLoading || !poll) {
    return <div className="h-48 rounded-lg bg-navy-700/[0.03] animate-pulse" aria-hidden="true" />;
  }

  const hasVoted = poll.myVotes.length > 0 && !editing;
  const toggle = (sym: string) =>
    setSelected(cur => (cur.includes(sym) ? cur.filter(s => s !== sym) : cur.length < max ? [...cur, sym] : cur));
  const addOther = (s: StockLite) => {
    setExtra(e => [...e, s]);
    if (selected.length < max) setSelected(cur => [...cur, s.symbol]);
    setQuery('');
    setOtherOpen(false);
  };
  const submit = () => {
    if (!isLoggedIn) { navigate('/login?redirect=/news'); return; }
    save.mutate(selected);
  };

  return (
    <section aria-labelledby="news-poll-title" className="border-t border-navy-700/10 pt-5">
      <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-1">Sondage</p>
      <h2 id="news-poll-title" className="text-sm font-extrabold text-navy-700 leading-snug">
        Quelle action vous intéresse le plus en ce moment ?
      </h2>

      {hasVoted ? (
        <div className="mt-3">
          <p className="text-xs text-slate-500 mb-2">Votre choix :</p>
          <ul className="space-y-1">
            {poll.myVotes.map(t => (
              <li key={t} className="flex items-center gap-2 text-sm font-semibold text-navy-700">
                <Check className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />{t}
              </li>
            ))}
          </ul>
          {poll.top.length > 0 && poll.totalVotes > 1 && (
            <div className="mt-4">
              <p className="text-xs text-slate-500 mb-2">Les plus demandées</p>
              <ul className="space-y-1.5">
                {poll.top.map(t => {
                  const pct = Math.round((t.votes / Math.max(1, poll.top[0].votes)) * 100);
                  return (
                    <li key={t.ticker} className="text-xs">
                      <div className="flex justify-between text-slate-600"><span className="font-semibold">{t.ticker}</span><span className="tabular-nums">{t.votes}</span></div>
                      <div className="mt-0.5 h-1 rounded-full bg-navy-700/10"><div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <p className="mt-4 flex items-start gap-1.5 text-xs text-slate-500">
            <BellRing className="h-3.5 w-3.5 mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
            Vous serez notifié quand l'article sortira.
          </p>
          <button type="button" onClick={() => setEditing(true)} className="mt-2 text-xs font-semibold text-navy-700 underline underline-offset-2 hover:text-brand-700">
            Modifier mon choix
          </button>
        </div>
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-500">
            {poll.source === 'viewed' ? 'D’après les actions que vous consultez' : `Jusqu'à ${max} choix`}
          </p>
          <ul className="mt-3 space-y-1.5">
            {options.map(o => {
              const on = selected.includes(o.symbol);
              const disabled = !on && selected.length >= max;
              return (
                <li key={o.symbol}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={disabled}
                    onClick={() => toggle(o.symbol)}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      on ? 'bg-navy-700/[0.06] ring-1 ring-navy-700/25' : disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-navy-700/[0.03] ring-1 ring-navy-700/10'
                    }`}
                  >
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'bg-brand-500 border-brand-500' : 'border-slate-300 bg-white'}`}>
                      {on && <Check className="h-3 w-3 text-navy-900" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-navy-700">{o.symbol}</span>
                      <span className="block truncate text-[11px] text-slate-500">{o.company_name}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Autre : recherche parmi toutes les actions */}
          {otherOpen ? (
            <div className="mt-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <input
                  autoFocus
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Ticker ou société"
                  aria-label="Rechercher une autre action"
                  className="w-full rounded-lg border border-navy-700/15 py-2 pl-8 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
                />
                <button type="button" onClick={() => { setOtherOpen(false); setQuery(''); }} aria-label="Fermer" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy-700">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {matches.length > 0 && (
                <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg bg-white ring-1 ring-navy-700/10 border border-navy-700/10">
                  {matches.map(m => (
                    <li key={m.symbol}>
                      <button type="button" onClick={() => addOther(m)} className="w-full px-3 py-2 text-left text-sm hover:bg-navy-700/[0.04]">
                        <span className="font-bold text-navy-700">{m.symbol}</span>
                        <span className="ml-2 text-xs text-slate-500">{m.company_name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setOtherOpen(true)}
              disabled={selected.length >= max}
              className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Autre action
            </button>
          )}

          <button
            type="button"
            onClick={submit}
            disabled={selected.length === 0 || save.isPending}
            className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-3 py-2.5 text-sm font-semibold text-navy-900 hover:bg-brand-400 disabled:opacity-50 transition-colors"
          >
            <BellRing className="h-4 w-4" aria-hidden="true" />
            {save.isPending ? 'Enregistrement…' : isLoggedIn ? 'Me prévenir' : 'Se connecter pour être prévenu'}
          </button>
          {save.isError && <p className="mt-2 text-xs text-red-600">L'enregistrement a échoué, réessayez.</p>}
          <p className="mt-2 text-[11px] leading-snug text-slate-500">
            Vous serez notifié quand l'article sortira.
          </p>
        </>
      )}
    </section>
  );
}
