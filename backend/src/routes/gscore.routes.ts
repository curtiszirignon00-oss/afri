import { Router } from 'express';
import { getBoard, getLive, getOne } from '../controllers/gscore.controller';

// Classement G (score de confiance validé) — public : il ne repose que sur des données publiées.
const router = Router();
router.get('/', getBoard);              // GET /api/gscore
router.get('/track/live', getLive);     // GET /api/gscore/track/live
router.get('/:symbol', getOne);         // GET /api/gscore/:symbol
export default router;
