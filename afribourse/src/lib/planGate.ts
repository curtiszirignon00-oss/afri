// Refus d'offre renvoyé par le serveur ({ code: 'PLAN_REQUIRED' }) → une seule fenêtre pour tout le site.
// Sans dépendance (ni React ni axios) : importé par le client d'API.

export type PlanId = 'free' | 'investisseur' | 'pro';

export interface PlanRefusal {
  feature: string;
  message: string;
  /** Première formule qui lève la limite ; null = déjà au maximum (quota épuisé) */
  requiredPlan: PlanId | null;
}

export const PLAN_REQUIRED_EVENT = 'afribourse:plan-required';

export function asPlanRefusal(body: unknown): PlanRefusal | null {
  const b = body as (Partial<PlanRefusal> & { code?: string }) | null | undefined;
  if (!b || typeof b !== 'object' || b.code !== 'PLAN_REQUIRED') return null;
  return { feature: b.feature ?? '', message: b.message ?? 'Cette fonction est incluse dans une formule supérieure.', requiredPlan: b.requiredPlan ?? null };
}

export function openUpgrade(refusal: PlanRefusal): void {
  window.dispatchEvent(new CustomEvent<PlanRefusal>(PLAN_REQUIRED_EVENT, { detail: refusal }));
}
