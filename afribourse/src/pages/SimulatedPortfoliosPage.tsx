// Portefeuilles simulés : le principal et ceux que l'utilisateur ajoute (formules payantes).
// /portefeuilles = liste et création ; /portefeuilles/:id = positions, ordres, performance et dividendes.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch } from '../hooks/useApi';
import { usePlan } from '../hooks/usePlan';
import PlanLock from '../components/plan/PlanLock';
import PerformancePanel from '../components/portfolio/PerformancePanel';
import SimbaPortfolioAdvisor, { SimbaFab } from '../components/SimbaPortfolioAdvisor';
import type { Portfolio, Stock } from '../types';
import {
  createSimulatedPortfolio, deleteSimulatedPortfolio, fetchSimulatedPortfolios, placeOrder, renameSimulatedPortfolio, type SimulatedPortfolio,
} from '../services/portfoliosApi';

const num = (n: number) => Math.round(n).toLocaleString('fr-FR');
const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const tone = (n: number) => (n > 0 ? 'text-green-700' : n < 0 ? 'text-red-600' : 'text-slate-600');
const LIST_KEY = ['simulated-portfolios'];
const input = 'h-11 w-full rounded-lg border border-navy-700/15 bg-white px-3 text-sm text-navy-700 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30';
const primary = 'inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white disabled:opacity-50';

const useSimulatedPortfolios = () => useQuery({ queryKey: LIST_KEY, queryFn: fetchSimulatedPortfolios, staleTime: 60_000 });

export default function SimulatedPortfoliosPage() {
  const { id } = useParams<{ id?: string }>();
  return (
    <div className="mx-auto max-w-5xl px-4 pb-32 pt-6 sm:px-6 md:pt-8">
      {id ? <Detail key={id} id={id} /> : <List />}
    </div>
  );
}

// ─── Liste et création ───────────────────────────────────────────────────────

function List() {
  const { data, isLoading, isError, refetch } = useSimulatedPortfolios();
  const [creating, setCreating] = useState(false);
  const full = data ? data.max !== null && data.portfolios.length >= data.max : false;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-navy-700 md:text-3xl">Mes portefeuilles simulés</h1>
          <p className="mt-1 max-w-xl text-sm text-slate-600">Un portefeuille par idée : dividendes, banques, long terme. Comparez-les ensuite au BRVM Composite.</p>
        </div>
        {data && !full && !creating && (
          <button type="button" onClick={() => setCreating(true)} className={primary}><Plus className="h-4 w-4" aria-hidden="true" /> Nouveau portefeuille</button>
        )}
      </div>

      {isError && <p className="mt-8 text-sm text-slate-600">Vos portefeuilles n’ont pas pu être chargés. <button type="button" onClick={() => refetch()} className="font-semibold text-brand-700 underline">Réessayer</button></p>}
      {isLoading && <div className="mt-8 h-40 animate-pulse rounded-xl bg-slate-100" aria-label="Chargement" />}
      {creating && <CreateForm customAmount={data?.customAmount ?? false} onClose={() => setCreating(false)} />}

      {data && (
        <ul className="mt-8 divide-y divide-navy-700/10 border-y border-navy-700/10">
          {data.portfolios.map((p) => (
            <li key={p.id}>
              <Link to={`/portefeuilles/${p.id}`} className="group flex items-center gap-4 py-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-navy-700 group-hover:text-brand-700">{p.name}</span>
                  <span className="block text-xs text-slate-500">
                    {p.locked ? 'En pause, au-delà de votre formule · ' : ''}{p.isMain ? 'Portefeuille principal, celui des classements · ' : ''}{p.positionsCount} titre{p.positionsCount > 1 ? 's' : ''} · départ {num(p.initialBalance)} FCFA
                  </span>
                </span>
                <span className="text-right">
                  <span className="block font-bold tabular-nums text-navy-700">{num(p.totalValue)} FCFA</span>
                  <span className={`block text-sm font-semibold tabular-nums ${tone(p.gainLossPercent)}`}>{pct(p.gainLossPercent)}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && data.portfolios.length === 0 && (
        <p className="mt-6 text-sm text-slate-600">Vous n’avez pas encore de portefeuille. <Link to="/dashboard" className="font-semibold text-brand-700 underline">Créez le premier depuis le tableau de bord</Link>.</p>
      )}

      {full && data && (
        data.max === 1 ? (
          <PlanLock className="mt-8" feature="portfolios.simulated" requiredPlan="investisseur" title="Testez plusieurs stratégies côte à côte">
            Trois portefeuilles simulés avec le montant de départ de votre choix.
          </PlanLock>
        ) : (
          <PlanLock className="mt-8" feature="portfolios.simulated" requiredPlan="pro" title={`Vos ${data.max} portefeuilles sont créés`}>
            La formule Pro n’a pas de limite. Vous pouvez aussi supprimer un portefeuille pour en créer un autre.
          </PlanLock>
        )
      )}
    </>
  );
}

const AMOUNTS = [500_000, 1_000_000, 5_000_000, 10_000_000];

function CreateForm({ customAmount, onClose }: { customAmount: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('1000000');
  const value = Number(amount.replace(/\D/g, ''));
  const create = useMutation({
    mutationFn: () => createSimulatedPortfolio({ name: name.trim(), amount: customAmount ? value : 1_000_000 }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: LIST_KEY });
      navigate(`/portefeuilles/${created.id}`);
    },
    onError: (e: Error & { status?: number }) => { if (e.status !== 403) toast.error(e.message); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };

  return (
    <form onSubmit={submit} className="mt-6 rounded-xl border border-navy-700/10 bg-navy-50 p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-navy-700">Nom
          <input autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Dividendes long terme" className={`${input} mt-1.5 font-normal`} />
        </label>
        <div>
          <label htmlFor="start-amount" className="text-sm font-semibold text-navy-700">Montant de départ (FCFA)</label>
          <input id="start-amount" inputMode="numeric" disabled={!customAmount} value={value ? num(value) : ''} onChange={(e) => setAmount(e.target.value)} className={`${input} mt-1.5 tabular-nums`} />
          {customAmount && (
            <div className="mt-2 flex flex-wrap gap-2">
              {AMOUNTS.map((a) => (
                <button key={a} type="button" onClick={() => setAmount(String(a))} aria-pressed={value === a}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums ${value === a ? 'border-brand-500 bg-white text-navy-700' : 'border-navy-700/15 text-slate-600 hover:border-brand-500'}`}>
                  {num(a)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <p className="mt-4 text-xs text-slate-600">Les portefeuilles supplémentaires ne comptent ni dans les classements ni pour les XP.</p>
      <div className="mt-4 flex gap-3">
        <button type="submit" disabled={create.isPending || !name.trim() || value < 10_000 || value > 1_000_000_000} className={primary}>
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Créer le portefeuille
        </button>
        <button type="button" onClick={onClose} className="h-11 px-3 text-sm font-semibold text-slate-600 hover:text-navy-700">Annuler</button>
      </div>
    </form>
  );
}

// ─── Un portefeuille ─────────────────────────────────────────────────────────

function Detail({ id }: { id: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { limits } = usePlan();
  const list = useSimulatedPortfolios();
  const [simba, setSimba] = useState(false);
  const { data: portfolio, isLoading, isError } = useQuery({
    queryKey: ['simulated-portfolio', id],
    queryFn: () => apiFetch<Portfolio & { inactive_stocks?: Stock[] }>(`/portfolios/my?portfolio_id=${id}`),
    retry: false,
  });
  const { data: stocks = [] } = useQuery({ queryKey: ['stocks-all'], queryFn: () => apiFetch<Stock[]>('/stocks'), staleTime: 5 * 60_000 });
  const summary: SimulatedPortfolio | undefined = list.data?.portfolios.find((p) => p.id === id);

  const refresh = () => {
    for (const key of [['simulated-portfolio', id], LIST_KEY, ['portfolio-performance', 'simulated', id], ['portfolio'], ['transactions']]) queryClient.invalidateQueries({ queryKey: key });
  };
  const rename = useMutation({
    mutationFn: (name: string) => renameSimulatedPortfolio(id, name),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => deleteSimulatedPortfolio(id),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: LIST_KEY }); toast.success('Portefeuille supprimé.'); navigate('/portefeuilles'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const back = <Link to="/portefeuilles" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-navy-700"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Mes portefeuilles</Link>;
  if (isLoading) return <>{back}<div className="mt-6 h-64 animate-pulse rounded-xl bg-slate-100" aria-label="Chargement" /></>;
  if (isError || !portfolio) return <>{back}<p className="mt-6 text-slate-600">Ce portefeuille est introuvable.</p></>;

  const bySymbol = new Map([...(portfolio.inactive_stocks ?? []), ...stocks].map((s) => [s.symbol, s]));
  const lines = portfolio.positions.map((p) => {
    const price = bySymbol.get(p.stock_ticker)?.current_price || p.average_buy_price;
    return { ...p, price, value: p.quantity * price, gain: p.average_buy_price > 0 ? (price / p.average_buy_price - 1) * 100 : 0, name: bySymbol.get(p.stock_ticker)?.company_name ?? p.stock_ticker };
  }).sort((a, b) => b.value - a.value);
  const total = portfolio.cash_balance + lines.reduce((s, l) => s + l.value, 0);
  const gain = portfolio.initial_balance > 0 ? (total / portfolio.initial_balance - 1) * 100 : 0;

  const askRename = () => {
    const name = window.prompt('Nom du portefeuille', portfolio.name)?.trim();
    if (name) rename.mutate(name);
  };
  const askRemove = () => {
    if (window.confirm(`Supprimer « ${portfolio.name} » et tous ses ordres ? Cette action est définitive.`)) remove.mutate();
  };

  return (
    <>
      {back}
      <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-extrabold text-navy-700 md:text-3xl">{portfolio.name}</h1>
          <div className="mt-1 flex items-center gap-4 text-sm">
            <button type="button" onClick={askRename} className="inline-flex items-center gap-1.5 text-slate-600 hover:text-navy-700"><Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Renommer</button>
            {summary && !summary.isMain && (
              <button type="button" onClick={askRemove} disabled={remove.isPending} className="inline-flex items-center gap-1.5 text-slate-600 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Supprimer</button>
            )}
          </div>
        </div>
        <div className="text-right">
          <p className="text-3xl font-extrabold tabular-nums text-navy-700">{num(total)} <span className="text-lg text-slate-500">FCFA</span></p>
          <p className="text-sm text-slate-600"><b className={tone(gain)}>{pct(gain)}</b> depuis {num(portfolio.initial_balance)} FCFA · {num(portfolio.cash_balance)} FCFA disponibles</p>
        </div>
      </header>

      {summary?.locked ? (
        <PlanLock className="mt-6" feature="portfolios.simulated" requiredPlan="investisseur" title="Ce portefeuille est en pause">
          Il dépasse le nombre de portefeuilles de votre formule. Vous pouvez le consulter ou le supprimer ; pour y passer des ordres, changez de formule.
        </PlanLock>
      ) : (
        <OrderForm key={portfolio.id} portfolio={portfolio} stocks={stocks} onDone={refresh} />
      )}

      <section className="mt-10">
        <h2 className="text-lg font-bold text-navy-700">Positions</h2>
        {lines.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">Aucun titre pour l’instant. Passez un premier ordre ci-dessus.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-navy-700/10 text-right text-xs text-slate-500">
                  <th className="py-2 text-left font-semibold">Titre</th><th className="py-2 font-semibold">Quantité</th><th className="py-2 font-semibold">Prix de revient</th>
                  <th className="py-2 font-semibold">Cours</th><th className="py-2 font-semibold">Valeur</th><th className="py-2 font-semibold">Gain</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-b border-navy-700/10 text-right tabular-nums text-slate-700">
                    <td className="py-2.5 text-left"><Link to={`/stock/${l.stock_ticker}`} className="font-bold text-navy-700 hover:text-brand-700">{l.stock_ticker}</Link> <span className="hidden text-slate-500 sm:inline">{l.name}</span></td>
                    <td>{num(l.quantity)}</td><td>{num(l.average_buy_price)}</td><td>{num(l.price)}</td><td className="font-semibold text-navy-700">{num(l.value)}</td>
                    <td className={`font-semibold ${tone(l.gain)}`}>{pct(l.gain)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="mt-10"><PerformancePanel kind="simulated" portfolioId={id} /></div>

      {summary && limits?.simbaPortfolios && <SimbaFab onClick={() => setSimba(true)} />}
      {summary && <SimbaPortfolioAdvisor walletType="SANDBOX" portfolioId={summary.isMain ? undefined : id} portfolioName={portfolio.name} isOpen={simba} onClose={() => setSimba(false)} />}
    </>
  );
}

function OrderForm({ portfolio, stocks, onDone }: { portfolio: Portfolio; stocks: Stock[]; onDone: () => void }) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [ticker, setTicker] = useState('');
  const [quantity, setQuantity] = useState('');
  const sorted = [...stocks].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const held = portfolio.positions.find((p) => p.stock_ticker === ticker)?.quantity ?? 0;
  const price = stocks.find((s) => s.symbol === ticker)?.current_price ?? 0;
  const qty = Number(quantity);
  const total = qty * price;
  const most = side === 'sell' ? held : price > 0 ? Math.floor(portfolio.cash_balance / price) : 0;
  const problem = !ticker || !qty ? null
    : side === 'sell' && qty > held ? `Vous détenez ${num(held)} titre${held > 1 ? 's' : ''}.`
      : side === 'buy' && total > portfolio.cash_balance ? `Il vous reste ${num(portfolio.cash_balance)} FCFA.` : null;

  const order = useMutation({
    mutationFn: () => placeOrder(side, { portfolio_id: portfolio.id, stockTicker: ticker, quantity: qty }),
    onSuccess: (r) => {
      toast.success(`${side === 'buy' ? 'Achat' : 'Vente'} de ${num(qty)} ${ticker} à ${num(r.transaction.price_per_share)} FCFA.`);
      setQuantity('');
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <form onSubmit={(e) => { e.preventDefault(); order.mutate(); }} className="mt-6 rounded-xl border border-navy-700/10 bg-navy-50 p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-[auto_1fr_9rem_auto] sm:items-end">
        <div role="group" aria-label="Sens de l’ordre" className="inline-flex h-11 rounded-lg border border-navy-700/15 bg-white p-1">
          {(['buy', 'sell'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={side === s} onClick={() => { setSide(s); setTicker(''); }} className={`flex-1 rounded-md px-4 text-sm font-semibold ${side === s ? 'bg-navy-700 text-white' : 'text-slate-600'}`}>{s === 'buy' ? 'Acheter' : 'Vendre'}</button>
          ))}
        </div>
        <label className="text-xs font-semibold text-slate-600">Titre
          <select required value={ticker} onChange={(e) => setTicker(e.target.value)} className={`${input} mt-1`}>
            <option value="">Choisir un titre</option>
            {side === 'buy'
              ? sorted.map((s) => <option key={s.symbol} value={s.symbol}>{s.symbol} · {s.company_name} · {num(s.current_price)} FCFA</option>)
              : portfolio.positions.map((p) => <option key={p.id} value={p.stock_ticker}>{p.stock_ticker} · {num(p.quantity)} détenus</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Quantité
          <input required type="number" min={1} step={1} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={`${input} mt-1 tabular-nums`} />
        </label>
        <button type="submit" disabled={order.isPending || !ticker || !(qty > 0) || !Number.isInteger(qty) || Boolean(problem)} className={primary}>
          {order.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {side === 'buy' ? 'Acheter' : 'Vendre'}
        </button>
      </div>
      <p className={`mt-3 text-sm ${problem ? 'font-semibold text-red-600' : 'text-slate-600'}`} aria-live="polite">
        {problem ?? (ticker && price > 0
          ? <>{qty > 0 ? <>Total <b className="tabular-nums text-navy-700">{num(total)} FCFA</b> · </> : null}{side === 'buy' ? `jusqu’à ${num(most)} titre${most > 1 ? 's' : ''}` : `${num(most)} détenu${most > 1 ? 's' : ''}`}</>
          : 'L’ordre est exécuté au dernier cours connu de la BRVM.')}
      </p>
    </form>
  );
}
