import { Router } from 'express';
import { optionalAuth } from '../middlewares/auth.middleware';
import { getBoard, getLive, getOne } from '../controllers/gscore.controller';

// Score SIMBA — la note est publique ; le détail et le classement dépendent de la formule du lecteur.
const router = Router();
router.get('/', optionalAuth, getBoard);              // GET /api/gscore
router.get('/track/live', optionalAuth, getLive);     // GET /api/gscore/track/live
router.get('/:symbol', optionalAuth, getOne);         // GET /api/gscore/:symbol
export default router;
