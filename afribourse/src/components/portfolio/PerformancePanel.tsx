// Performance face au BRVM Composite et dividendes d'un portefeuille, simulé ou réel.
// `glass` : posé sur le fond sombre du portefeuille réel (classes glass-adapt pour les textes).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FileDown, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { usePlan } from '../../hooks/usePlan';
import PlanLock, { LockedAction } from '../plan/PlanLock';
import { downloadPerformancePdf, fetchPerformance, type PerformanceReport, type PortfolioKind } from '../../services/portfoliosApi';

const fcfa = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} FCFA`;
const dec = (n: number, d = 2) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n: number | null, unit = ' %') => (n === null ? '—' : `${n > 0 ? '+' : ''}${dec(n)}${unit}`);
const tone = (n: number | null) => (n === null || n === 0 ? 'text-slate-700' : n > 0 ? 'text-green-700' : 'text-red-600');
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const month = (ym: string) => new Date(`${ym}-01`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default function PerformancePanel({ kind, portfolioId, glass = false }: { kind: PortfolioKind; portfolioId: string; glass?: boolean }) {
  const { limits } = usePlan();
  const allowed = limits?.dividendsAndPerformance ?? false;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['portfolio-performance', kind, portfolioId],
    queryFn: () => fetchPerformance(kind, portfolioId),
    enabled: allowed && Boolean(portfolioId),
    staleTime: 5 * 60_000,
  });
  const [downloading, setDownloading] = useState(false);

  if (limits && !allowed) {
    return (
      <PlanLock feature="portfolios.performance" requiredPlan="investisseur" title="Comparez ce portefeuille au BRVM Composite">
        La courbe de votre portefeuille face à l’indice, période par période, avec les dividendes perçus et ceux à attendre.
      </PlanLock>
    );
  }

  const download = async () => {
    setDownloading(true);
    try {
      await downloadPerformancePdf(kind, portfolioId);
    } catch {
      toast.error('Le rapport n’a pas pu être préparé. Réessayez dans un instant.');
    } finally {
      setDownloading(false);
    }
  };
  const pdfClass = 'inline-flex items-center gap-2 rounded-lg border border-navy-700/15 px-3 py-2 text-sm font-semibold text-navy-700 transition-colors hover:border-brand-500';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-navy-700">Performance et dividendes</h2>
        {limits?.pdfReport ? (
          <button type="button" onClick={download} disabled={downloading || !data} className={`${pdfClass} disabled:opacity-50`}>
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileDown className="h-4 w-4" aria-hidden="true" />} Rapport PDF
          </button>
        ) : (
          <LockedAction feature="portfolios.pdf" requiredPlan="pro" message="Téléchargez un rapport PDF de ce portefeuille : valeur, performance, positions et dividendes." className={pdfClass}>Rapport PDF</LockedAction>
        )}
      </div>
      {isError ? (
        <p className="text-sm text-slate-600">
          La performance n’a pas pu être calculée. <button type="button" onClick={() => refetch()} className="font-semibold text-brand-700 underline">Réessayer</button>
        </p>
      ) : isLoading || !data ? (
        <div className="h-72 animate-pulse rounded-xl bg-slate-100" aria-label="Chargement" />
      ) : (
        <>
          <Performance data={data} glass={glass} />
          <Dividends data={data} />
        </>
      )}
    </div>
  );
}

function Performance({ data, glass }: { data: PerformanceReport; glass: boolean }) {
  if (data.series.length < 2) {
    return <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600">La comparaison commence à la première séance qui suit votre premier achat.</p>;
  }
  const last = data.series[data.series.length - 1];
  const axis = glass ? 'rgba(255,255,255,0.6)' : '#64748b';
  const composite = glass ? '#ffffff' : '#14213d';
  return (
    <section>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-2 text-slate-700">
          <span className="h-1 w-5 rounded bg-brand-500" aria-hidden="true" /> Portefeuille <b className="tabular-nums text-navy-700">{dec(last.portfolio, 1)}</b>
        </span>
        {last.composite !== null && (
          <span className="inline-flex items-center gap-2 text-slate-700">
            <span className="h-1 w-5 rounded" style={{ background: composite }} aria-hidden="true" /> BRVM Composite <b className="tabular-nums text-navy-700">{dec(last.composite, 1)}</b>
          </span>
        )}
      </div>
      <div className="mt-3 h-72">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data.series} margin={{ left: 0, right: 8, top: 8 }}>
            <CartesianGrid stroke={glass ? 'rgba(255,255,255,0.1)' : '#e2e8f0'} vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: axis }} axisLine={false} tickLine={false} minTickGap={48}
              tickFormatter={(d) => new Date(d).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' })} />
            <YAxis tick={{ fontSize: 11, fill: axis }} axisLine={false} tickLine={false} width={40} domain={['auto', 'auto']} tickFormatter={(v) => String(Math.round(v))} />
            <Tooltip
              contentStyle={glass ? { background: 'rgba(20,33,61,0.95)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10, color: '#fff' } : { borderRadius: 10, borderColor: '#e2e8f0' }}
              labelFormatter={(d) => day(String(d))}
              formatter={(v, name) => [`${dec(Number(v), 1)} (${signed(Number(v) - 100)})`, String(name)]}
            />
            <Line type="linear" dataKey="composite" name="BRVM Composite" stroke={composite} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line type="linear" dataKey="portfolio" name="Portefeuille" stroke="#f28c28" strokeWidth={2.5} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-slate-500">
        Base 100 au {day(data.startDate!)}. {data.basis === 'total'
          ? 'Valeur totale, espèces comprises.'
          : 'Titres seuls, sans l’effet des apports et des retraits.'} Dividendes non comptés, comme dans l’indice.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[26rem] text-sm">
          <thead>
            <tr className="border-b border-navy-700/10 text-right text-xs text-slate-500">
              <th className="py-2 text-left font-semibold">Période</th><th className="py-2 font-semibold">Portefeuille</th>
              <th className="py-2 font-semibold">Composite</th><th className="py-2 font-semibold">Écart</th>
            </tr>
          </thead>
          <tbody>
            {data.periods.map((p) => (
              <tr key={p.key} className="border-b border-navy-700/10 text-right tabular-nums">
                <td className="py-2.5 text-left text-slate-700">{p.label}</td>
                {p.portfolio === null ? (
                  <td colSpan={3} className="py-2.5 text-xs text-slate-500">Portefeuille plus récent</td>
                ) : (
                  <>
                    <td className={`py-2.5 font-bold ${tone(p.portfolio)}`}>{signed(p.portfolio)}</td>
                    <td className="py-2.5 text-slate-700">{signed(p.composite)}</td>
                    <td className={`py-2.5 ${tone(p.gap)}`}>{signed(p.gap, ' pts')}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Dividends({ data }: { data: PerformanceReport }) {
  const d = data.dividends;
  const [all, setAll] = useState(false);
  const shown = all ? d.received : d.received.slice(0, 5);
  return (
    <section className="border-t border-navy-700/10 pt-5">
      <h3 className="font-bold text-navy-700">Dividendes</h3>
      <dl className="mt-3 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-3">
        <Figure label={`Perçus depuis ${d.since}`} value={fcfa(d.receivedTotal)} note={`dont ${fcfa(d.receivedLast12m)} sur 12 mois`} />
        <Figure label="Annoncés, à venir" value={fcfa(d.pending.reduce((s, x) => s + x.total, 0))} note={d.pending.length ? `${d.pending.length} versement${d.pending.length > 1 ? 's' : ''}` : 'aucun avis en cours'} />
        <Figure label="Estimation sur 12 mois" value={fcfa(d.expectedTotal)} note={d.yieldOnCost !== null ? `${dec(d.yieldOnCost, 1)} % du prix de revient` : 'aucun versement récent'} />
      </dl>
      {d.pending.length > 0 && <Lines title="À venir" lines={d.pending.map((x) => ({ key: x.ticker + x.exDate, ticker: x.ticker, name: x.name, when: x.exDate > new Date().toISOString().slice(0, 10) ? `détachement le ${day(x.exDate)}` : `paiement le ${day(x.paymentDate ?? x.exDate)}`, quantity: x.quantity, amount: x.amount, total: x.total }))} />}
      {d.expected.length > 0 && <Lines title="Estimés, si chaque titre reverse le même montant" lines={d.expected.map((x) => ({ key: x.ticker, ticker: x.ticker, name: x.name, when: `vers ${month(x.around)}`, quantity: x.quantity, amount: x.lastAmount, total: x.estimate }))} />}
      {d.received.length > 0 && (
        <>
          <Lines title="Perçus" lines={shown.map((x) => ({ key: x.ticker + x.exDate, ticker: x.ticker, name: x.name, when: `détaché le ${day(x.exDate)}`, quantity: x.quantity, amount: x.amount, total: x.total }))} />
          {d.received.length > 5 && (
            <button type="button" onClick={() => setAll(!all)} className="mt-2 text-sm font-semibold text-brand-700 hover:underline">
              {all ? 'Réduire' : `Voir les ${d.received.length} versements`}
            </button>
          )}
        </>
      )}
      <p className="mt-4 text-xs leading-relaxed text-slate-500">
        Montants nets d’IRVM, vérifiés sur les avis de la BRVM.
        {data.kind === 'simulated' && ' Dans un portefeuille simulé, les dividendes ne sont pas ajoutés à vos espèces.'}
      </p>
    </section>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold tabular-nums text-navy-700">{value}</dd>
      <dd className="text-xs text-slate-500">{note}</dd>
    </div>
  );
}

interface LineItem { key: string; ticker: string; name: string; when: string; quantity: number; amount: number; total: number }
function Lines({ title, lines }: { title: string; lines: LineItem[] }) {
  return (
    <div className="mt-5">
      <h4 className="text-sm font-semibold text-slate-700">{title}</h4>
      <ul className="mt-1 divide-y divide-navy-700/10">
        {lines.map((l) => (
          <li key={l.key} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
            <span className="min-w-0">
              <b className="text-navy-700">{l.ticker}</b> <span className="text-slate-600">{l.name}</span>
              <span className="block text-xs text-slate-500">{l.when} · {l.quantity.toLocaleString('fr-FR')} × {dec(l.amount)} FCFA</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-navy-700">{fcfa(l.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
