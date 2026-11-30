/**
 * Variation d'une année sur l'autre d'un même arrêté (T1 N / T1 N-1, exercice N / N-1…).
 * Un pourcentage n'a de sens qu'entre deux montants positifs : avec une perte ou un zéro
 * d'un côté (−100 → −50 donnerait « −50 % » pour une perte divisée par deux), on renvoie 'ns'.
 */
export function yearOverYear(cur: number | null | undefined, prev: number | null | undefined): number | 'ns' | null {
  if (cur == null || prev == null) return null;
  if (cur <= 0 || prev <= 0) return 'ns';
  return cur / prev - 1;
}
