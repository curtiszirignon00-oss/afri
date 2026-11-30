// Bougies des périodes « clôture seule ».
//
// Avant le vrai OHLC (selon les titres, jusqu'à mi-2024 voire début 2025 ; ORAC après deux
// mois d'introduction en bourse), la base n'a que le cours de clôture : ouverture = haut =
// bas = clôture, donc des tirets plats sur le graphique.
// À l'AFFICHAGE seulement, on reconstitue l'ouverture avec la clôture de la séance
// précédente — le cours de référence de la séance à la BRVM — et le haut / bas avec
// l'ouverture et la clôture : des bougies pleines, sans inventer de mèches.
// La base n'est pas modifiée ; la légende signale les ouvertures reconstituées.

import type { OHLCVData } from '../types/chart.types';

/** Demi-fenêtre (séances) autour d'une bougie pour juger si elle est dans une période plate */
const HALF_WINDOW = 20;
/** Part minimale de bougies plates dans la fenêtre pour parler de période « clôture seule » */
const MIN_FLAT_SHARE = 0.5;
/** Une période plus courte n'est qu'une série de séances calmes */
const MIN_ZONE_BARS = 20;

const isFlat = (b: OHLCVData) => b.open === b.high && b.high === b.low && b.low === b.close;

/** Périodes « clôture seule » : [première, dernière] séance (time 'YYYY-MM-DD'), bornes incluses */
export type CloseOnlyZone = [string, string];

/**
 * Repère les périodes où l'historique n'a que la clôture : bougies plates entourées
 * (±20 séances) d'au moins 50 % de bougies plates, sur au moins 20 séances d'affilée.
 * Une vraie séance plate isolée dans une période de vrai OHLC n'en fait pas partie.
 */
export function closeOnlyZones(data: OHLCVData[]): CloseOnlyZone[] {
  const n = data.length;
  if (n < MIN_ZONE_BARS) return [];
  const prefix = new Array(n + 1).fill(0);
  data.forEach((b, i) => { prefix[i + 1] = prefix[i] + (isFlat(b) ? 1 : 0); });
  const inZone = data.map((b, i) => {
    if (!isFlat(b)) return false;
    const lo = Math.max(0, i - HALF_WINDOW), hi = Math.min(n, i + HALF_WINDOW + 1);
    return (prefix[hi] - prefix[lo]) / (hi - lo) >= MIN_FLAT_SHARE;
  });
  // Une vraie bougie isolée au milieu d'une période plate ne la coupe pas en deux
  const zones: CloseOnlyZone[] = [];
  let start = -1, last = -1, count = 0;
  const close = () => { if (start >= 0 && count >= MIN_ZONE_BARS) zones.push([String(data[start].time), String(data[last].time)]); };
  for (let i = 0; i < n; i++) {
    if (inZone[i]) {
      if (start < 0) start = i;
      last = i; count++;
    } else if (start >= 0 && i - last > 3) {
      close(); start = -1; count = 0;
    }
  }
  close();
  return zones;
}

/**
 * Données prêtes à afficher : dans les périodes « clôture seule », chaque bougie plate reçoit
 * l'ouverture = clôture précédente, haut = max(ouverture, clôture), bas = min(…).
 * Une séance sans variation reste un tiret (ouverture = clôture) : c'est la réalité.
 * Données journalières uniquement (time 'YYYY-MM-DD'), avant toute agrégation.
 */
export function reconstructCloseOnlyCandles(data: OHLCVData[]): { data: OHLCVData[]; zones: CloseOnlyZone[] } {
  const zones = closeOnlyZones(data);
  if (zones.length === 0) return { data, zones };
  const out = data.slice();
  let z = 0;
  for (let i = 1; i < data.length; i++) {
    const bar = data[i];
    const t = String(bar.time);
    while (z < zones.length && t > zones[z][1]) z++;
    if (z >= zones.length) break;
    if (t < zones[z][0] || !isFlat(bar)) continue;
    const open = data[i - 1].close; // clôture d'origine de la veille
    out[i] = { ...bar, open, high: Math.max(open, bar.close), low: Math.min(open, bar.close) };
  }
  return { data: out, zones };
}

/**
 * Vrai si une bougie affichée relève d'une période reconstituée.
 * `nextTime` : début de la bougie suivante (bougies agrégées : la période va jusque-là).
 */
export function isReconstructedBar(time: string | number, nextTime: string | number | undefined, zones: CloseOnlyZone[]): boolean {
  if (zones.length === 0 || typeof time === 'number') return false;
  const end = nextTime == null ? '9999-12-31' : String(nextTime);
  return zones.some(([a, b]) => a < end && b >= time);
}
