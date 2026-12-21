// Contenu commun des invitations « passer à la formule supérieure » (fenêtre globale et encarts).
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PLAN_LABELS, usePlans } from '../../hooks/usePlan';
import type { PlanId } from '../../lib/planGate';
import { fcfa, freeMonths } from '../../lib/planComparison';
import PremiumWaitlist from '../PremiumWaitlist';

interface Props {
  /** Fonction refusée, pour le suivi de la liste d'attente */
  feature: string;
  requiredPlan: PlanId | null;
  onNavigate?: () => void;
}

export default function UpgradeActions({ feature, requiredPlan, onNavigate }: Props) {
  const { data } = usePlans();
  const plan = data?.plans.find((p) => p.id === requiredPlan);
  if (data && !data.onSale) {
    return (
      <>
        <p className="mb-4 text-sm text-slate-500">Les abonnements ouvrent bientôt. Laissez-nous vous prévenir le jour même.</p>
        <PremiumWaitlist feature={feature} plan={requiredPlan === 'pro' ? 'pro' : 'investisseur'} />
      </>
    );
  }
  return (
    <>
      {plan?.prices && (
        <p className="mb-4 text-sm text-slate-600">
          <span className="text-2xl font-extrabold tabular-nums text-navy-700">{fcfa(plan.prices.mensuel)}</span> par mois
          <span className="block text-xs text-slate-500">ou {fcfa(plan.prices.annuel)} par an, soit {freeMonths(plan.prices)} mois offerts. Sans renouvellement automatique.</span>
        </p>
      )}
      <Link
        to={requiredPlan && requiredPlan !== 'free' ? `/subscriptions?formule=${requiredPlan}` : '/subscriptions'}
        onClick={onNavigate}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-6 py-3 font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white"
      >
        {requiredPlan ? `Voir la formule ${PLAN_LABELS[requiredPlan]}` : 'Voir les formules'}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </>
  );
}
