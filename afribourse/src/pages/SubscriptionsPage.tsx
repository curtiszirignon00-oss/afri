// /subscriptions : les trois formules, le comparatif et les questions pratiques.
// Prix et limites viennent du serveur (backend/src/config/plans.ts).
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Check, Loader2, Minus } from 'lucide-react';
import PremiumWaitlist from '../components/PremiumWaitlist';
import PeriodSwitch from '../components/subscription/PeriodSwitch';
import { useAuth } from '../contexts/AuthContext';
import { useMySubscription, usePlans } from '../hooks/usePlan';
import { comparison, fcfa, freeMonths, highlights, type Cell } from '../lib/planComparison';
import type { BillingPeriod, Plan, PlansInfo } from '../services/plansApi';

const INTRO: Record<string, string> = {
  free: 'Pour découvrir la BRVM et s’entraîner.',
  investisseur: 'Pour choisir ses titres et suivre son portefeuille.',
  pro: 'Pour aller au bout de l’analyse et ne rien manquer.',
};

const FAQ = (graceDays: number): [string, string][] => [
  ['Comment se passe le paiement ?', 'Par Mobile Money : vous choisissez votre opérateur, vous confirmez sur votre téléphone, et vos accès s’ouvrent tout de suite. Vous recevez un reçu par e-mail.'],
  ['Serai-je prélevé automatiquement ?', `Non. Vous payez 30 jours ou 12 mois, et rien n’est prélevé ensuite. Nous vous écrivons 7 jours puis 2 jours avant la fin. Après l’échéance, vos accès restent ouverts ${graceDays} jours.`],
  ['Puis-je passer d’Investisseur à Pro en cours de route ?', 'Oui, à tout moment. La valeur de vos jours Investisseur non utilisés est convertie en jours Pro.'],
  ['Que deviennent mes données si j’arrête ?', 'Tout est conservé : portefeuilles, listes, alertes. Vous pouvez toujours les consulter. Seul l’ajout au-delà des limites de la formule Gratuite est bloqué.'],
  ['Que représente un jeton SIMBA ?', 'C’est l’unité de mesure des échanges avec l’IA. La consommation dépend de la longueur de la question et de la réponse, et se suit dans « Mon abonnement ». L’analyse toute prête d’un titre n’en consomme pas.'],
  ['SIMBA me dit-il quoi acheter ?', 'Non. AfriBourse donne des informations et des outils d’analyse, pas un conseil en investissement réglementé. La décision reste la vôtre.'],
];

function CellView({ value }: { value: Cell }) {
  if (value === true) return <><Check className="mx-auto h-5 w-5 text-brand-700" aria-hidden="true" /><span className="sr-only">Inclus</span></>;
  if (value === false) return <><Minus className="mx-auto h-4 w-4 text-slate-300" aria-hidden="true" /><span className="sr-only">Non inclus</span></>;
  return <span className="text-sm text-navy-700">{value}</span>;
}

function PlanCard({ plan, info, period, selected }: { plan: Plan; info: PlansInfo; period: BillingPeriod; selected: boolean }) {
  const { isLoggedIn } = useAuth();
  const mine = useMySubscription();
  const current = isLoggedIn && mine.data?.plan === plan.id;
  const dark = selected;
  const paid = plan.id === 'free' ? null : plan.id;
  const below = info.plans.find((p) => p.rank === plan.rank - 1);
  const btn = 'inline-flex min-h-12 w-full items-center justify-center rounded-lg px-5 text-center font-bold transition-colors';
  return (
    <section aria-labelledby={`plan-${plan.id}`} className={`flex flex-col rounded-2xl p-6 sm:p-7 ${dark ? 'bg-navy-700 text-white' : 'border border-navy-700/15 bg-white text-navy-700'}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={`plan-${plan.id}`} className="text-xl font-extrabold">{plan.name}</h2>
        {current && <span className={`rounded-full px-3 py-1 text-xs font-bold ${dark ? 'bg-white/15' : 'bg-navy-50'}`}>Votre formule</span>}
      </div>
      <p className={`mt-1 text-sm ${dark ? 'text-white/75' : 'text-slate-600'}`}>{INTRO[plan.id]}</p>
      <p className="mt-5 text-3xl font-extrabold tabular-nums tracking-tight">{plan.prices ? fcfa(plan.prices[period]) : '0 FCFA'}</p>
      <p className={`mt-1 min-h-5 text-sm ${dark ? 'text-white/75' : 'text-slate-600'}`}>
        {!plan.prices ? 'Sans limite de durée' : period === 'annuel' ? `pour 12 mois, soit ${fcfa(Math.round(plan.prices.annuel / 12))} par mois` : 'pour 30 jours'}
      </p>
      <ul className="mb-7 mt-6 flex-1 space-y-2.5 text-sm">
        {below && plan.id !== 'free' && <li className="font-bold">Tout {below.name}, et :</li>}
        {highlights(plan).map((h) => (
          <li key={h} className="flex gap-2.5"><Check className={`mt-0.5 h-4 w-4 shrink-0 ${dark ? 'text-brand-400' : 'text-brand-700'}`} aria-hidden="true" />{h}</li>
        ))}
      </ul>
      {!paid ? (
        isLoggedIn ? <Link to="/dashboard" className={`${btn} border border-navy-700/20 hover:border-navy-700/50`}>Aller au tableau de bord</Link>
          : <Link to="/signup" className={`${btn} border border-navy-700/20 hover:border-navy-700/50`}>Créer un compte gratuit</Link>
      ) : info.onSale ? (
        <Link to={`/checkout?offre=${paid}-${period}`} className={`${btn} ${dark ? 'bg-brand-500 text-navy-900 hover:bg-brand-400' : 'bg-navy-700 text-white hover:bg-navy-800'}`}>
          {current ? 'Prolonger' : `Choisir ${plan.name}`}
        </Link>
      ) : (
        <div className={dark ? '[&_button]:bg-brand-500 [&_button]:text-navy-900' : ''}><PremiumWaitlist feature="Page des formules" plan={paid} /></div>
      )}
    </section>
  );
}

export default function SubscriptionsPage() {
  const [params] = useSearchParams();
  const { data, isLoading, refetch } = usePlans();
  const [period, setPeriod] = useState<BillingPeriod>(params.get('periode') === 'annuel' ? 'annuel' : 'mensuel');
  const selected = params.get('formule') === 'pro' ? 'pro' : 'investisseur';
  const prices = data?.plans.find((p) => p.prices)?.prices;

  return (
    <div className="bg-white">
      <Helmet>
        <title>Formules et prix | AfriBourse</title>
        <meta name="description" content="Gratuit, Investisseur ou Pro : comparez les formules AfriBourse pour analyser les actions de la BRVM. Paiement Mobile Money, sans prélèvement automatique." />
        <link rel="canonical" href="https://www.africbourse.com/subscriptions" />
      </Helmet>

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-navy-700 sm:text-4xl">Choisissez votre formule</h1>
            <p className="mt-3 max-w-xl text-slate-600">Commencez gratuitement. Payez par Mobile Money quand vous en avez besoin, sans prélèvement automatique.</p>
          </div>
          {prices && <PeriodSwitch value={period} onChange={setPeriod} months={freeMonths(prices)} />}
        </header>

        {data && !data.onSale && (
          <p className="mt-6 rounded-lg bg-brand-50 px-4 py-3 text-sm text-navy-700">
            <strong>Les abonnements ouvrent bientôt.</strong> Inscrivez-vous sur la liste d’attente pour être prévenu le jour même.
          </p>
        )}

        {isLoading && <div className="flex justify-center py-24" role="status" aria-label="Chargement des formules"><Loader2 className="h-6 w-6 animate-spin text-navy-700" /></div>}
        {!isLoading && !data && (
          <div className="py-20 text-center text-slate-600">
            <p>Les formules n’ont pas pu être chargées.</p>
            <button type="button" onClick={() => refetch()} className="mt-3 font-bold text-navy-700 underline">Réessayer</button>
          </div>
        )}

        {data && (
          <>
            <div className="mt-8 grid gap-5 lg:grid-cols-3">
              {data.plans.map((p) => <PlanCard key={p.id} plan={p} info={data} period={period} selected={p.id === selected} />)}
            </div>

            <section className="mt-16" aria-labelledby="comparatif">
              <h2 id="comparatif" className="text-2xl font-extrabold text-navy-700">Le détail, ligne par ligne</h2>
              <div className="relative mt-5 overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-navy-700">
                      <th scope="col" className="sticky left-0 w-2/5 bg-white py-3 pr-4"><span className="sr-only">Fonction</span></th>
                      {data.plans.map((p) => <th key={p.id} scope="col" className="w-1/5 px-2 py-3 text-center font-extrabold text-navy-700">{p.name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {comparison(data.researchNotePrice).map((group) => (
                      <Fragment key={group.title}>
                        <tr><th scope="rowgroup" colSpan={data.plans.length + 1} className="pb-2 pt-7 text-base font-extrabold text-navy-700">{group.title}</th></tr>
                        {group.rows.map((row) => (
                          <tr key={row.label} className="border-b border-navy-700/10">
                            <th scope="row" className="sticky left-0 bg-white py-3 pr-4 text-sm font-medium text-slate-700">{row.label}</th>
                            {data.plans.map((p) => <td key={p.id} className="px-2 py-3 text-center"><CellView value={row.cell(p.limits)} /></td>)}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mt-16 grid gap-6 lg:grid-cols-[1fr_2fr]" aria-labelledby="questions">
              <div>
                <h2 id="questions" className="text-2xl font-extrabold text-navy-700">Questions pratiques</h2>
                <p className="mt-2 text-sm text-slate-600">Autre chose ? <Link to="/contact" className="font-semibold text-navy-700 underline underline-offset-2">Écrivez-nous</Link>. Voir aussi les <Link to="/conditions-de-vente" className="font-semibold text-navy-700 underline underline-offset-2">conditions de vente</Link>.</p>
              </div>
              <div className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                {FAQ(data.graceDays).map(([q, a]) => (
                  <details key={q} className="group py-4">
                    <summary className="cursor-pointer font-bold text-navy-700 marker:text-brand-500">{q}</summary>
                    <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">{a}</p>
                  </details>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
