// /checkout?offre=pro-annuel : récapitulatif et paiement Mobile Money d'une formule.
// L'adresse suffit à retrouver l'offre (lien d'e-mail, page rechargée) ; le serveur fixe le montant.
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Lock } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { useAuth } from '../contexts/AuthContext';
import { authFetch, API_BASE_URL } from '../config/api';
import { MOBILE_OPERATORS } from '../config/paymentOptions';
import { useMySubscription, usePlans } from '../hooks/usePlan';
import { getAvailableCountries } from '../hooks/usePawaPayment';
import { fcfa, freeMonths, highlights, parseOffer } from '../lib/planComparison';
import { rememberPaymentReturn } from '../lib/paymentReturn';
import { metaPixel } from '../utils/metaPixel';
import PaymentModal from './payment/PaymentModal';
import PeriodSwitch from './subscription/PeriodSwitch';

interface Promo { hasDiscount: boolean; discountPercent?: number; discountedAmount?: number; remainingUses?: number }

const OPERATORS = MOBILE_OPERATORS.filter((o) => getAvailableCountries(o.id).length > 0);
const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export default function CheckoutPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { userProfile } = useAuth();
  const [params, setParams] = useSearchParams();
  const offer = parseOffer(params.get('offre'));
  const offerId = offer ? `${offer.plan}-${offer.period}` : '';
  const { data: plans, isLoading } = usePlans();
  const { data: mine } = useMySubscription();
  const [operator, setOperator] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState(false);
  const promo = useQuery({
    queryKey: ['promo', userProfile?.id, offerId],
    queryFn: async (): Promise<Promo> => {
      const res = await authFetch(`${API_BASE_URL}/promo/check?planId=${offerId}`);
      return res.ok ? res.json() : { hasDiscount: false };
    },
    enabled: Boolean(offerId && userProfile?.id),
  });

  if (!offer) return <Navigate to="/subscriptions" replace />;
  if (isLoading || promo.isLoading) return <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label="Chargement"><Loader2 className="h-6 w-6 animate-spin text-navy-700" /></div>;
  const plan = plans?.plans.find((p) => p.id === offer.plan);
  if (!plans || !plan?.prices || !plans.onSale) return <Navigate to={`/subscriptions?formule=${offer.plan}`} replace />;

  const price = plan.prices[offer.period];
  const amount = promo.data?.hasDiscount && promo.data.discountedAmount ? promo.data.discountedAmount : price;
  const planName = `Formule ${plan.name}, ${offer.period === 'annuel' ? '12 mois' : '30 jours'}`;

  // Mêmes règles que le serveur (planPurchase), en une phrase
  const start = mine?.plan === offer.plan && mine.endsAt && !mine.inGrace ? `Votre formule en cours va jusqu’au ${longDate(mine.endsAt)} : cette période s’ajoute à la suite.`
    : mine?.plan === 'pro' && mine.endsAt && offer.plan === 'investisseur' && !mine.inGrace ? `Votre formule Pro va jusqu’au ${longDate(mine.endsAt)}. Investisseur prendra la suite.`
    : mine?.plan === 'investisseur' && offer.plan === 'pro' && !mine.inGrace ? 'Pro s’ouvre dès le paiement. Vos jours Investisseur payés et non utilisés sont convertis en jours Pro.'
    : 'Vos accès s’ouvrent dès la confirmation du paiement.';

  const pay = () => {
    if (!operator) return;
    authFetch(`${API_BASE_URL}/subscriptions/intent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: offerId, planName: plan.name, price: fcfa(amount), feature: null, source: 'checkout', paymentMethod: operator }),
    }).catch(() => { /* statistique : ne bloque pas le paiement */ });
    metaPixel.addPaymentInfo(planName, amount);
    rememberPaymentReturn({ to: '/mon-abonnement', label: 'Voir mon abonnement' });
    setPaying(true);
  };
  const onPaid = () => {
    setPaid(true);
    queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
    queryClient.invalidateQueries({ queryKey: ['subscription-history'] });
  };

  return (
    <div className="bg-white">
      <Helmet><title>Paiement | AfriBourse</title><meta name="robots" content="noindex" /></Helmet>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <Link to={`/subscriptions?formule=${offer.plan}`} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-navy-700">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Toutes les formules
        </Link>
        <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-navy-700">Votre formule {plan.name}</h1>

        <div className="mt-8 grid gap-10 lg:grid-cols-[3fr_2fr]">
          <div className="space-y-9">
            <section aria-labelledby="duree">
              <h2 id="duree" className="mb-3 text-lg font-bold text-navy-700">Durée</h2>
              <PeriodSwitch value={offer.period} months={freeMonths(plan.prices)} onChange={(p) => setParams({ offre: `${offer.plan}-${p}` }, { replace: true })} />
            </section>
            <section aria-labelledby="moyen">
              <h2 id="moyen" className="mb-3 text-lg font-bold text-navy-700">Moyen de paiement</h2>
              <div role="radiogroup" aria-labelledby="moyen" className="grid gap-2.5 sm:grid-cols-2">
                {OPERATORS.map((o) => (
                  <button key={o.id} type="button" role="radio" aria-checked={operator === o.id} onClick={() => setOperator(o.id)}
                    className={`flex min-h-14 items-center gap-3 rounded-lg border-2 px-4 text-left font-bold text-navy-700 transition-colors ${operator === o.id ? 'border-navy-700 bg-navy-50' : 'border-navy-700/15 hover:border-brand-500'}`}>
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: o.dot }} aria-hidden="true" />{o.label}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-sm text-slate-600">
                Votre pays ou votre opérateur n’est pas proposé ? <Link to="/contact" className="font-semibold text-navy-700 underline underline-offset-2">Écrivez-nous</Link>, nous ouvrirons votre accès autrement.
              </p>
            </section>
          </div>

          <aside className="h-fit rounded-2xl bg-navy-700 p-6 text-white sm:p-7" aria-label="Récapitulatif">
            <p className="text-sm text-white/75">{planName}</p>
            {amount !== price && <p className="mt-2 text-white/60 line-through">{fcfa(price)}</p>}
            <p className="mt-1 text-3xl font-extrabold tabular-nums">{fcfa(amount)}</p>
            {amount !== price && <p className="mt-1 text-sm font-semibold text-brand-300">Remise de {promo.data?.discountPercent} % appliquée</p>}
            <p className="mt-4 text-sm leading-relaxed text-white/80">{start}</p>
            <ul className="mt-4 space-y-1.5 border-t border-white/15 pt-4 text-sm text-white/80">
              {highlights(plan).slice(0, 4).map((h) => <li key={h}>{h}</li>)}
            </ul>
            <button type="button" onClick={pay} disabled={!operator}
              className="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-brand-500 px-5 font-bold text-navy-900 transition-colors hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-60">
              {operator ? `Payer ${fcfa(amount)}` : 'Choisissez un moyen de paiement'}
            </button>
            <p className="mt-4 text-xs leading-relaxed text-white/70">
              Aucun prélèvement automatique. En payant, vous acceptez les <Link to="/conditions-de-vente" target="_blank" className="underline">conditions de vente</Link>.
            </p>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-white/70"><Lock className="h-3 w-3" aria-hidden="true" /> Paiement sécurisé par PawaPay</p>
          </aside>
        </div>
      </div>

      {operator && paying && (
        <PaymentModal isOpen onClose={() => { setPaying(false); if (paid) navigate('/mon-abonnement', { replace: true }); }} onSuccess={onPaid}
          planId={offerId} planName={planName} amount={String(amount)} paymentMethod={operator} />
      )}
    </div>
  );
}
