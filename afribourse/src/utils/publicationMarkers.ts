// Repères des publications de résultats sur le graphique : « R » = résultats annuels,
// « T1 », « S1 », « T3 », « T4 » = résultats intermédiaires. Même calage des dates sur les
// bougies que les dividendes (snapDateToBar).

import type { ResultPublication } from '../services/stockApi';
import type { ChartMarker } from '../hooks/useStockChart';
import { snapDateToBar } from './dividendMarkers';

/** Violet : distinct des dividendes (bleu marine / orange) et des bougies (vert / rouge) */
export const PUBLICATION_MARKER_COLOR = '#6D28D9';

export function buildPublicationMarkers(
  publications: ResultPublication[],
  times: (string | number)[],
  mode: 'daily' | 'aggregated' | 'intraday',
): { markers: ChartMarker[]; byBar: Map<string, ResultPublication[]> } {
  const markers: ChartMarker[] = [];
  const byBar = new Map<string, ResultPublication[]>();
  for (const p of publications) {
    const time = snapDateToBar(p.publishedAt, times, mode);
    if (time == null) continue;
    const key = String(time);
    const already = byBar.get(key);
    byBar.set(key, [...(already ?? []), p]);
    if (already) continue; // une seule marque par bougie (vues mensuelles, annuelles)
    markers.push({ time, position: 'aboveBar', shape: 'square', color: PUBLICATION_MARKER_COLOR, text: p.label, id: `pub-${key}` });
  }
  // Plusieurs publications sur une même bougie : le repère les nomme toutes (« S1·T3 »)
  for (const m of markers) {
    const pubs = byBar.get(String(m.time))!;
    if (pubs.length > 1) m.text = pubs.map(p => p.label).join('·');
  }
  return { markers, byBar };
}

const fr = (iso: string) => iso.split('-').reverse().join('/');

const DOC_TYPES: Record<string, string> = {
  RAPPORT_ACTIVITE: "rapport d'activités",
  ETATS_FINANCIERS: 'états financiers',
  EF_CERTIFIES: 'états financiers certifiés',
  EF_PROVISOIRES: 'états financiers provisoires',
  COMMUNIQUE: 'communiqué',
  RAPPORT_ANNUEL: 'rapport annuel',
};

/** Ligne de légende : « Résultats du 1er semestre 2026 publiés le 24/07/2026 (rapport d'activités) » */
export function describePublication(p: ResultPublication): string {
  const what = p.period === 'ANNUEL' ? `${p.periodLabel}` : `Résultats du ${p.periodLabel}`;
  const doc = DOC_TYPES[p.docType];
  return `${what} publiés le ${fr(p.publishedAt)}${doc ? ` (${doc})` : ''}`;
}
