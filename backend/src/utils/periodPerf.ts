// Performances glissantes calculées sur des DATES (et non un nombre de lignes) :
// l'historique contient des lignes de week-end et ne remonte pas toujours d'un an.
// Si l'historique ne couvre pas la période, la performance vaut null (« — » à l'écran)
// plutôt qu'un chiffre trompeur.

export type PerfSpan = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y';
export interface DatedClose { date: Date; close: number }

const DAY = 86_400_000;

/** Supprime les lignes de week-end (aucune séance BRVM) et les valeurs nulles. */
export function sessionsOnly<T extends { date: Date; close: number }>(rows: T[]): T[] {
  return rows.filter(r => r.close > 0 && r.date.getUTCDay() !== 0 && r.date.getUTCDay() !== 6);
}

/** Date de référence de chaque horizon, à partir de la date de la dernière valeur. */
export function spanStart(span: PerfSpan, ref: Date): Date {
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  switch (span) {
    case '1W': return new Date(d.getTime() - 7 * DAY);
    case '1M': d.setUTCMonth(d.getUTCMonth() - 1); return d;
    case '3M': d.setUTCMonth(d.getUTCMonth() - 3); return d;
    case '6M': d.setUTCMonth(d.getUTCMonth() - 6); return d;
    case 'YTD': return new Date(Date.UTC(ref.getUTCFullYear(), 0, 1) - 1); // clôture de fin d'année précédente
    case '1Y': d.setUTCFullYear(d.getUTCFullYear() - 1); return d;
  }
}

/**
 * Performance (en %) entre la dernière clôture connue à la date de début et la valeur actuelle.
 * null si l'historique commence après la date de début (+ tolérance de 7 jours).
 */
export function perfSince(rows: DatedClose[], current: number | null, start: Date): number | null {
  if (!current || rows.length === 0) return null;
  if (rows[0].date.getTime() > start.getTime() + 7 * DAY) return null;
  let base: DatedClose | null = null;
  for (const r of rows) {
    if (r.date.getTime() <= start.getTime() + DAY - 1) base = r; else break;
  }
  if (!base) base = rows[0];
  return base.close > 0 ? Math.round((current / base.close - 1) * 10000) / 100 : null;
}

/** Valeurs depuis une date, réduites à ≤ max points (pour les mini-courbes). */
export function sparkSince(rows: DatedClose[], start: Date, current: number | null, max = 48): number[] {
  const vals = rows.filter(r => r.date.getTime() >= start.getTime()).map(r => r.close);
  if (current && (vals.length === 0 || vals[vals.length - 1] !== current)) vals.push(current);
  if (vals.length <= max) return vals;
  const step = (vals.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => vals[Math.round(i * step)]);
}
