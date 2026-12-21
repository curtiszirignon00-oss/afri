import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { fetchMySubscription, fetchPlans, type PlanId, type PlanLimits } from '../services/plansApi';

export const PLAN_LABELS: Record<PlanId, string> = { free: 'Gratuit', investisseur: 'Investisseur', pro: 'Pro' };

/** Grille des offres (publique). */
export function usePlans() {
  return useQuery({ queryKey: ['plans'], queryFn: fetchPlans, staleTime: 10 * 60_000 });
}

/** Formule de l'utilisateur connecté, échéance et consommation SIMBA. */
export function useMySubscription() {
  const { userProfile } = useAuth();
  return useQuery({
    queryKey: ['my-subscription', userProfile?.id],
    queryFn: fetchMySubscription,
    enabled: Boolean(userProfile?.id),
    staleTime: 60_000,
  });
}

/**
 * Droits du visiteur. `limits` vaut null tant qu'ils ne sont pas connus : ne rien verrouiller
 * dans ce cas (le serveur reste le seul à décider).
 */
export function usePlan(): { plan: PlanId; limits: PlanLimits | null; onSale: boolean } {
  const { userProfile } = useAuth();
  const mine = useMySubscription();
  const plans = usePlans();
  if (userProfile?.id) return { plan: mine.data?.plan ?? 'free', limits: mine.data?.limits ?? null, onSale: mine.data?.onSale ?? false };
  return { plan: 'free', limits: plans.data?.visitorLimits ?? null, onSale: plans.data?.onSale ?? false };
}
