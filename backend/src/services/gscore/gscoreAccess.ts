// Ce qu'un lecteur voit du Score SIMBA selon sa formule. Le tri se fait ici, côté serveur :
// un détail seulement flouté à l'écran resterait lisible dans la réponse.
import type { PlanLimits } from '../../config/plans';
import type { GScoreBoard, GScoreRow } from './gscore.service';

export type ScoreAccess = PlanLimits['score'];
/** `components` et `reliability` absents = note seule ; `rank` absent = pas de classement. */
export type VisibleScoreRow = Omit<GScoreRow, 'components' | 'reliability' | 'rank'> & Partial<Pick<GScoreRow, 'components' | 'reliability' | 'rank'>>
  /** PER, PBR, ROE… : données publiques de la fiche, servies dans toutes les formules */
  & { ratios: GScoreRow['components']['fondamentaux']['ratios'] };

export function rowFor(row: GScoreRow, access: ScoreAccess): VisibleScoreRow {
  const ratios = row.components.fondamentaux.ratios;
  if (access === 'ranking') return { ...row, ratios };
  const { rank: _rank, components, reliability, ...note } = row;
  return access === 'detail' ? { ...note, ratios, components, reliability } : { ...note, ratios };
}

/** Sans le classement, les titres sortent par ordre alphabétique. */
export function boardFor(board: GScoreBoard, access: ScoreAccess): Omit<GScoreBoard, 'rows'> & { rows: VisibleScoreRow[] } {
  const rows = board.rows.map((r) => rowFor(r, access));
  if (access !== 'ranking') rows.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return { ...board, rows };
}
