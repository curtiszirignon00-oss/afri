// Contenu commun des invitations « passer à la formule supérieure » (fenêtre globale et encarts).
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PLAN_LABELS, usePlans } from '../../hooks/usePlan';
import type { PlanId } from '../../lib/planGate';
import { fcfa, freeMonths } from '../../lib/planComparison';

interface Props {
  /** Fonction refusée (suivi) */
  feature: string;
  requiredPlan: PlanId | null;
  onNavigate?: () => void;
}

export default function UpgradeActions({ requiredPlan, onNavigate }: Props) {
  const { data } = usePlans();
  const plan = data?.plans.find((p) => p.id === requiredPlan);
  const paid = requiredPlan === 'investisseur' || requiredPlan === 'pro' ? requiredPlan : null;
  const compare = paid ? `/subscriptions?formule=${paid}` : '/subscriptions';
  const cta = 'inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-6 py-3 font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white';
  if (data && !data.onSale) {
    return (
      <>
        <p className="mb-4 text-sm text-slate-600">Les paiements sont momentanément suspendus. Réessayez un peu plus tard.</p>
        <Link to={compare} onClick={onNavigate} className="text-sm font-bold text-navy-700 underline">Voir les formules</Link>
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
      <Link to={paid ? `/checkout?offre=${paid}-mensuel` : compare} onClick={onNavigate} className={cta}>
        {paid ? `Passer à ${PLAN_LABELS[paid]}` : 'Voir les formules'}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
      {paid && (
        <Link to={compare} onClick={onNavigate} className="mt-3 block text-center text-sm font-semibold text-slate-600 hover:text-navy-700">
          Comparer les formules
        </Link>
      )}
    </>
  );
}
