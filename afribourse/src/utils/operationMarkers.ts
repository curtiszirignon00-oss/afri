// Repères des opérations sur titres (fractionnement, attribution gratuite, augmentation de
// capital avec DPS) : sans eux, le changement d'échelle des cours passe inaperçu — ou, en vue
// Brut, ressemble à un krach. Même calage des dates sur les bougies que les dividendes.

import type { StockSplit } from '../services/stockApi';
import type { ChartMarker } from '../hooks/useStockChart';
import { snapDateToBar } from './dividendMarkers';

/** Ardoise : distinct des dividendes (bleu marine / orange), des résultats (violet) et des bougies */
export const OPERATION_MARKER_COLOR = '#334155';

const fr = (iso: string) => iso.split('-').reverse().join('/');
const num = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(v);

/** « X nouvelle(s) pour Y ancienne(s) » → [X, Y] */
function bonusParity(parity: string | null | undefined): [number, number] | null {
  const m = parity?.match(/(\d+)\s*nouvelles?\s*pour\s*(\d+)/i);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Texte court du repère */
export function operationLabel(op: StockSplit): string {
  switch (op.type) {
    case 'BONUS': {
      const p = bonusParity(op.parity);
      return p ? `+${p[0]}:${p[1]}` : `×${num(op.ratio)}`;
    }
    case 'RIGHTS': return 'DPS';
    case 'REVERSE_SPLIT': return `Regr. 1:${num(1 / op.ratio)}`;
    default: return `Fract. ${num(op.ratio)}:1`;
  }
}

/** Phrase de légende, selon la vue affichée (Ajusté : cours d'avant divisés ; Brut : cours tels que cotés) */
export function describeOperation(op: StockSplit, adjusted: boolean): string {
  const r = num(op.ratio);
  const what =
    op.type === 'BONUS' ? `Attribution gratuite ${op.parity ?? `×${r}`}` :
    op.type === 'RIGHTS' ? `Augmentation de capital avec droit préférentiel (${op.parity ?? 'DPS'})` :
    op.type === 'REVERSE_SPLIT' ? `Regroupement d'actions` :
    `Fractionnement ${op.parity ?? `${r} pour 1`}`;
  const effect = adjusted
    ? `cours antérieurs divisés par ${r} pour rester comparables`
    : `le cours baisse mécaniquement (÷${r}) sans perte pour l'actionnaire`;
  return `${what} le ${fr(op.ex_date)} : ${effect}`;
}

export function buildOperationMarkers(
  ops: StockSplit[],
  times: (string | number)[],
  mode: 'daily' | 'aggregated' | 'intraday',
): { markers: ChartMarker[]; byBar: Map<string, StockSplit[]> } {
  const markers: ChartMarker[] = [];
  const byBar = new Map<string, StockSplit[]>();
  for (const op of ops) {
    const time = snapDateToBar(op.ex_date, times, mode);
    if (time == null) continue;
    const key = String(time);
    const already = byBar.get(key);
    byBar.set(key, [...(already ?? []), op]);
    if (already) continue;
    markers.push({ time, position: 'aboveBar', shape: 'arrowDown', color: OPERATION_MARKER_COLOR, text: operationLabel(op), id: `op-${key}` });
  }
  for (const m of markers) {
    const list = byBar.get(String(m.time))!;
    if (list.length > 1) m.text = list.map(operationLabel).join(' · ');
  }
  return { markers, byBar };
}
