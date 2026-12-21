import { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';
import { computeGScores, getLiveTrack, getTrackRecord } from '../services/gscore/gscore.service';
import { boardFor, rowFor } from '../services/gscore/gscoreAccess';
import { limitsFor } from '../services/entitlements.service';

// La réponse dépend de la formule du lecteur : ni cache partagé, ni cache du navigateur
// (le calcul lui-même est gardé une heure côté serveur).
const noSharedCache = (res: Response) => res.setHeader('Cache-Control', 'private, no-cache');

/** GET /api/gscore — tous les titres + bilan historique ; le classement et le détail suivent la formule. */
export async function getBoard(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const [board, limits] = await Promise.all([computeGScores(), limitsFor(req.user)]);
    noSharedCache(res);
    return res.json({ ...boardFor(board, limits.score), access: limits.score, filters: limits.scoreFilters, trackRecord: getTrackRecord() });
  } catch (e) { return next(e); }
}

/** GET /api/gscore/track/live — suivi en direct depuis les instantanés hebdomadaires. */
export async function getLive(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const [track, limits] = await Promise.all([getLiveTrack(), limitsFor(req.user)]);
    noSharedCache(res);
    // La liste des dix premiers EST le classement : seules les performances sont publiques
    if (limits.score !== 'ranking') return res.json({ ...track, points: track.points.map((p: any) => ({ ...p, top10: [] })) });
    return res.json(track);
  } catch (e) { return next(e); }
}

/** GET /api/gscore/:symbol — note d'un titre ; composantes et fiabilité à partir d'Investisseur. */
export async function getOne(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const symbol = String(req.params.symbol).toUpperCase();
    const [board, limits] = await Promise.all([computeGScores(), limitsFor(req.user)]);
    const row = board.rows.find((r) => r.symbol === symbol);
    const base = { asOf: board.asOf, universe: board.universe, access: limits.score, trackRecord: getTrackRecord() };
    noSharedCache(res);
    if (!row) return res.json({ available: false, ...base });
    return res.json({ available: true, ...base, row: rowFor(row, limits.score) });
  } catch (e) { return next(e); }
}
