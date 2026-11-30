import { Request, Response, NextFunction } from 'express';
import { computeGScores, getLiveTrack, getTrackRecord } from '../services/gscore/gscore.service';

/** GET /api/gscore — classement de tous les titres + bilan historique. */
export async function getBoard(_req: Request, res: Response, next: NextFunction) {
  try {
    const board = await computeGScores();
    res.setHeader('Cache-Control', 'public, max-age=900');
    return res.json({ ...board, trackRecord: getTrackRecord() });
  } catch (e) { return next(e); }
}

/** GET /api/gscore/track/live — suivi en direct depuis les instantanés hebdomadaires. */
export async function getLive(_req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json(await getLiveTrack());
  } catch (e) { return next(e); }
}

/** GET /api/gscore/:symbol — note, composantes et fiabilité d'un titre. */
export async function getOne(req: Request, res: Response, next: NextFunction) {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const board = await computeGScores();
    const row = board.rows.find((r) => r.symbol === symbol);
    res.setHeader('Cache-Control', 'public, max-age=900');
    if (!row) return res.json({ available: false, asOf: board.asOf, universe: board.universe, trackRecord: getTrackRecord() });
    return res.json({ available: true, asOf: board.asOf, universe: board.universe, row, trackRecord: getTrackRecord() });
  } catch (e) { return next(e); }
}
