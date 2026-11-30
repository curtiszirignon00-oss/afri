// Repères de dividendes sur le graphique : A = annonce (avis BRVM), D = détachement.
// Fonctions pures : calage d'une date sur la bougie qui la représente, selon l'unité de temps.

import type { DividendEvent } from '../services/stockApi';
import type { ChartMarker } from '../hooks/useStockChart';

export type DividendMarkerKind = 'announce' | 'ex';

/** Couleurs de la charte : bleu marine pour l'annonce, orange pour le détachement */
export const DIVIDEND_MARKER_COLORS: Record<DividendMarkerKind, string> = {
  announce: '#2A5A87', // navy-500
  ex: '#D86C0B',       // brand-600
};

/** Une séance fériée ou un week-end se cale sur la séance suivante, mais pas au-delà */
const MAX_SNAP_DAYS = 7;
const DAY_S = 86_400;

const isoToUnix = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 1000;

/**
 * Bougie qui porte une date (YYYY-MM-DD), ou null si la date est hors des données.
 * - journalier (time 'YYYY-MM-DD') : première séance ≥ date, à moins de 7 jours ;
 * - agrégé (5J, 1M…, time = premier jour de la période) : dernière bougie ≤ date ;
 * - intraday (time = secondes Unix) : première bougie ≥ minuit du jour, à moins de 7 jours.
 */
export function snapDateToBar(
  date: string,
  times: (string | number)[],
  mode: 'daily' | 'aggregated' | 'intraday',
): string | number | null {
  if (times.length === 0) return null;
  if (mode === 'intraday') {
    const t0 = isoToUnix(date);
    const hit = (times as number[]).find(t => t >= t0);
    return hit != null && hit - t0 < MAX_SNAP_DAYS * DAY_S ? hit : null;
  }
  const ts = times as string[];
  if (mode === 'daily') {
    const hit = ts.find(t => t >= date);
    return hit != null && (isoToUnix(hit) - isoToUnix(date)) / DAY_S < MAX_SNAP_DAYS ? hit : null;
  }
  // Agrégé : la bougie dont la période commence au plus tard à la date
  if (date < ts[0]) return null;
  let found: string | null = null;
  for (const t of ts) { if (t <= date) found = t; else break; }
  // Au-delà de la dernière période affichée (date future) : pas de repère
  if (found === ts[ts.length - 1] && date > found) {
    const spanDays = ts.length > 1 ? (isoToUnix(ts[ts.length - 1]) - isoToUnix(ts[ts.length - 2])) / DAY_S : 31;
    if ((isoToUnix(date) - isoToUnix(found)) / DAY_S >= spanDays + 3) return null;
  }
  return found;
}

export interface BarDividendInfo { kind: DividendMarkerKind; event: DividendEvent }

/**
 * Repères à poser et, pour la légende, les dividendes rattachés à chaque bougie.
 * Un dividende sans date d'annonce n'a que son repère D.
 */
export function buildDividendMarkers(
  events: DividendEvent[],
  times: (string | number)[],
  mode: 'daily' | 'aggregated' | 'intraday',
): { markers: ChartMarker[]; byBar: Map<string, BarDividendInfo[]> } {
  const markers: ChartMarker[] = [];
  const byBar = new Map<string, BarDividendInfo[]>();
  const seen = new Set<string>();
  const add = (kind: DividendMarkerKind, date: string | null, event: DividendEvent) => {
    if (!date) return;
    const time = snapDateToBar(date, times, mode);
    if (time == null) return;
    const key = String(time);
    byBar.set(key, [...(byBar.get(key) ?? []), { kind, event }]);
    // Plusieurs dividendes sur une même bougie (vue mensuelle, annuelle) : une seule marque par sorte
    if (seen.has(`${kind}|${key}`)) return;
    seen.add(`${kind}|${key}`);
    markers.push(kind === 'announce'
      ? { time, position: 'aboveBar', shape: 'circle', color: DIVIDEND_MARKER_COLORS.announce, text: 'A', id: `div-a-${key}` }
      : { time, position: 'belowBar', shape: 'arrowUp', color: DIVIDEND_MARKER_COLORS.ex, text: 'D', id: `div-d-${key}` });
  };
  for (const e of events) {
    add('announce', e.announceDate, e);
    add('ex', e.exDate, e);
  }
  return { markers, byBar };
}

const fr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');
const fcfa = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 }).format(v);

/** Ligne de légende pour un dividende rattaché à la bougie survolée */
export function describeDividend({ kind, event: e }: BarDividendInfo): string {
  const year = e.fiscalYear ? `exercice ${e.fiscalYear}` : 'dividende';
  const amount = e.amount != null
    ? `${fcfa(e.amount)} FCFA net${e.grossAmount != null ? ` (${fcfa(e.grossAmount)} brut, IRVM ${e.taxRate ?? '?'} %)` : ''}`
    : 'montant non communiqué';
  const pay = e.paymentDate ? `${e.status === 'verse' ? 'versé' : 'paiement'} le ${fr(e.paymentDate)}` : '';
  return kind === 'announce'
    ? `Annonce du dividende (${year}) le ${fr(e.announceDate)} : ${amount} · détachement le ${fr(e.exDate)}`
    : `Détachement du dividende (${year}) le ${fr(e.exDate)} : ${amount}${pay ? ` · ${pay}` : ''}`;
}
