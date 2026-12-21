// /mon-abonnement : formule en cours, consommation SIMBA, rapports de la semaine et achats.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PLAN_LABELS, useMySubscription, usePlans } from '../hooks/usePlan';
import { fcfa } from '../lib/planComparison';
import { fetchSubscriptionHistory, setWeeklyReportEmail, type SubscriptionPeriodRow, type WeeklyReport } from '../services/plansApi';

const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const nf = (n: number) => n.toLocaleString('fr-FR');
const pct = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`);
const tone = (n: number | null) => (n === null || Math.abs(n) < 0.005 ? 'text-slate-600' : n > 0 ? 'text-green-700' : 'text-red-700');

function periodState(p: SubscriptionPeriodRow): string {
  if (p.status === 'refunded') return p.source === 'admin' ? 'Retiré' : 'Remboursé';
  if (p.status === 'converted') return 'Converti en jours Pro';
  const now = Date.now();
  return Date.parse(p.startsAt) > now ? 'À venir' : Date.parse(p.endsAt) > now ? 'En cours' : 'Terminé';
}

function Report({ week, report, open }: { week: string; report: WeeklyReport; open: boolean }) {
  return (
    <details open={open} className="py-4">
      <summary className="cursor-pointer font-bold text-navy-700 marker:text-brand-500">
        Semaine du {longDate(report.from)} au {longDate(week)}
      </summary>
      <div className="mt-3 max-w-3xl space-y-5 text-sm text-slate-700">
        <p>BRVM Composite : <strong className={tone(report.compositePct)}>{pct(report.compositePct)}</strong></p>
        {report.commentary?.split(/\n{2,}/).map((p, i) => <p key={i} className="leading-relaxed">{p}</p>)}
        {report.portfolios.map((p) => (
          <div key={p.id}>
            <p className="font-bold text-navy-700">{p.name} <span className="font-normal text-slate-500">{p.kind === 'real' ? 'réel' : 'simulé'}</span></p>
            <p>{nf(Math.round(p.totalValue))} FCFA, <strong className={tone(p.weekPct)}>{pct(p.weekPct)}</strong> sur la semaine</p>
            <ul className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
              {p.lines.filter((l) => l.weekPct !== null).sort((a, b) => Math.abs(b.weekPct!) - Math.abs(a.weekPct!)).slice(0, 5).map((l) => (
                <li key={l.ticker}><Link to={`/stock/${l.ticker}`} className="font-semibold text-navy-700 hover:underline">{l.ticker}</Link> <span className={`tabular-nums ${tone(l.weekPct)}`}>{pct(l.weekPct)}</span></li>
              ))}
            </ul>
          </div>
        ))}
        {report.scores.length > 0 && (
          <p><strong className="text-navy-700">Score SIMBA :</strong> {report.scores.map((s) => `${s.ticker} ${s.before} → ${s.now}`).join(', ')}</p>
        )}
        {report.results.length > 0 && (
          <p><strong className="text-navy-700">Résultats publiés :</strong> {report.results.map((r) => `${r.ticker} (${r.label})`).join(', ')}</p>
        )}
        {report.dividends.length > 0 && (
          <p><strong className="text-navy-700">Dividendes à venir :</strong> {report.dividends.map((d) => `${d.ticker} ${nf(Math.round(d.amount * 100) / 100)} FCFA le ${longDate(d.exDate)}`).join(', ')}</p>
        )}
        <p className="text-xs text-slate-500">Analyse informative — pas un conseil en investissement réglementé.</p>
      </div>
    </details>
  );
}

export default function MySubscriptionPage() {
  const { userProfile } = useAuth();
  const queryClient = useQueryClient();
  const { data: mine, isLoading, refetch } = useMySubscription();
  const { data: plans } = usePlans();
  const history = useQuery({ queryKey: ['subscription-history', userProfile?.id], queryFn: fetchSubscriptionHistory, enabled: Boolean(userProfile?.id) });
  const toggle = useMutation({
    mutationFn: setWeeklyReportEmail,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['subscription-history'] }),
    onError: () => toast.error('Le réglage n’a pas pu être enregistré. Réessayez.'),
  });
  const [firstOpen] = useState(() => window.location.hash === '#rapports');

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Chargement"><Loader2 className="h-6 w-6 animate-spin text-navy-700" /></div>;
  if (!mine) return (
    <div className="py-24 text-center text-slate-600">
      <p>Votre abonnement n’a pas pu être chargé.</p>
      <button type="button" onClick={() => refetch()} className="mt-3 font-bold text-navy-700 underline">Réessayer</button>
    </div>
  );

  const { plan, endsAt, inGrace, simba } = mine;
  const days = endsAt ? Math.ceil((Date.parse(endsAt) - Date.now()) / 86_400_000) : 0;
  const lastPeriod = history.data?.periods.find((p) => p.status === 'active' && p.source === 'payment' && p.plan === plan)?.period ?? 'mensuel';
  const asked = simba.questionLimit !== null;
  const limit = asked ? simba.questionLimit : simba.tokenLimit;
  const used = asked ? simba.questions : simba.tokens;
  const share = limit ? Math.min(100, (used / limit) * 100) : 0;
  const weekly = plans?.plans.find((p) => p.id === plan)?.limits.simbaWeeklyReport ?? false;
  const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white';

  return (
    <div className="bg-white">
      <Helmet><title>Mon abonnement | AfriBourse</title><meta name="robots" content="noindex" /></Helmet>
      <div className="mx-auto max-w-4xl space-y-12 px-4 py-10 sm:px-6">
        <section>
          <h1 className="text-3xl font-extrabold tracking-tight text-navy-700">Formule {plan === 'free' ? 'Gratuite' : PLAN_LABELS[plan]}</h1>
          <p className="mt-2 text-slate-600">
            {plan === 'free' ? 'Vous utilisez AfriBourse gratuitement.'
              : !endsAt ? 'Accès sans date de fin.'
              : inGrace ? `Votre formule est arrivée à échéance le ${longDate(endsAt)}. Vos accès restent ouverts quelques jours, le temps de renouveler.`
              : `Accès jusqu’au ${longDate(endsAt)}, soit ${days} jour${days > 1 ? 's' : ''}. Rien ne sera prélevé automatiquement.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            {plan !== 'free' && endsAt && mine.onSale && <Link to={`/checkout?offre=${plan}-${lastPeriod}`} className={primary}>{inGrace ? 'Renouveler' : 'Prolonger'}</Link>}
            {plan !== 'pro' && (
              <Link to={`/subscriptions?formule=${plan === 'free' ? 'investisseur' : 'pro'}`}
                className={plan === 'free' ? primary : 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy-700/20 px-5 text-sm font-bold text-navy-700 hover:border-navy-700/50'}>
                {plan === 'free' ? 'Voir les formules' : 'Passer à Pro'}
              </Link>
            )}
          </div>
        </section>

        <section aria-labelledby="simba">
          <h2 id="simba" className="text-xl font-extrabold text-navy-700">SIMBA</h2>
          {limit === null ? <p className="mt-2 text-slate-600">Utilisation sans limite.</p> : (
            <div className="mt-3 max-w-xl">
              <div className="h-2.5 overflow-hidden rounded-full bg-navy-50" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} aria-label="Part utilisée">
                <div className={`h-full rounded-full ${share >= 90 ? 'bg-brand-500' : 'bg-navy-700'}`} style={{ width: `${share}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-600">
                <strong className="tabular-nums text-navy-700">{nf(used)}</strong> {asked ? `question${used > 1 ? 's' : ''}` : 'jetons'} sur {nf(limit)}, remise à zéro le {longDate(simba.resetsAt)}.
                {!mine.enforced && ' Pendant la période de lancement, cette limite n’est pas appliquée.'}
              </p>
            </div>
          )}
        </section>

        {(weekly || (history.data?.reports.length ?? 0) > 0) && (
          <section id="rapports" aria-labelledby="rapports-titre" className="scroll-mt-24">
            <h2 id="rapports-titre" className="text-xl font-extrabold text-navy-700">Rapports de la semaine</h2>
            <label className="mt-3 flex w-fit cursor-pointer items-center gap-2.5 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 accent-navy-700" checked={history.data?.weeklyReportEmail ?? true} disabled={!history.data || toggle.isPending} onChange={(e) => toggle.mutate(e.target.checked)} />
              Recevoir aussi le rapport par e-mail, le vendredi soir
            </label>
            {history.data?.reports.length ? (
              <div className="mt-3 divide-y divide-navy-700/10 border-y border-navy-700/10">
                {history.data.reports.map((r, i) => <Report key={r.id} week={r.week} report={r.content} open={firstOpen && i === 0} />)}
              </div>
            ) : <p className="mt-3 text-sm text-slate-600">Votre premier rapport arrive vendredi soir, si vous avez un portefeuille ouvert ou si vos titres suivis ont de l’actualité.</p>}
          </section>
        )}

        <section aria-labelledby="achats">
          <h2 id="achats" className="text-xl font-extrabold text-navy-700">Mes achats</h2>
          {history.isError ? <p className="mt-2 text-sm text-slate-600">L’historique n’a pas pu être chargé.</p>
            : !history.data?.periods.length ? <p className="mt-2 text-sm text-slate-600">Aucun abonnement acheté pour le moment.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr className="border-b-2 border-navy-700 text-navy-700">{['Formule', 'Accès', 'Montant', 'État'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-bold">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-navy-700/10 text-slate-700">
                    {history.data.periods.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 pr-4 font-semibold text-navy-700">{PLAN_LABELS[p.plan]}{p.source === 'payment' ? `, ${p.period === 'annuel' ? '12 mois' : '30 jours'}` : ''}</td>
                        <td className="py-3 pr-4">du {longDate(p.startsAt)} au {longDate(p.endsAt)}</td>
                        <td className="py-3 pr-4 tabular-nums">{p.source === 'admin' ? 'Offert' : fcfa(p.paidAmount)}</td>
                        <td className="py-3">{periodState(p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <p className="mt-4 text-sm text-slate-600">Un problème de paiement ? <Link to="/contact" className="font-semibold text-navy-700 underline underline-offset-2">Écrivez-nous</Link>.</p>
        </section>
      </div>
    </div>
  );
}
