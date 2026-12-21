import { usePlan } from './usePlan';
import { openUpgrade } from '../lib/planGate';

/** Nombre de titres comparables selon la formule. */
export function useComparisonLimit(): number {
  const { limits } = usePlan();
  return limits ? limits.compareStocks ?? Infinity : 2;
}

export function openComparisonUpgrade(limit: number): void {
  openUpgrade({
    feature: 'compare.stocks', requiredPlan: 'investisseur',
    message: `La formule Gratuite compare ${limit} titres. Passez à Investisseur pour en comparer autant que vous voulez.`,
  });
}
