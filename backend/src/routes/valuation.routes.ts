// backend/src/routes/valuation.routes.ts
//
// Lecture : reservee aux connectes (le gating premium fin est applique cote client,
// l'onglet n'etant pour l'instant accessible que par lien direct).
// Ecriture (hypotheses, runs) : admin seulement.

import { Router } from 'express';
import { auth, admin } from '../middlewares/auth.middleware';
import {
  getAuto,
  getAutoOverview,
  getScore,
  getSheet,
  postAuto,
  putInterim,
  getInputs,
  getPublished,
  getRuns,
  getSector,
  postRun,
  putAssumptions
} from '../controllers/valuation.controller';

const router = Router();

// --- Valorisation automatique : feuilles de calcul et saisie, admin seulement
router.get('/admin/overview', auth, admin, getAutoOverview);     // GET /api/valuation/admin/overview
router.get('/admin/:symbol/auto', auth, admin, getAuto);         // GET /api/valuation/admin/:symbol/auto
router.post('/admin/:symbol/auto', auth, admin, postAuto);       // POST /api/valuation/admin/:symbol/auto
router.put('/admin/:symbol/interim', auth, admin, putInterim);   // PUT /api/valuation/admin/:symbol/interim

// --- Note publique du pilier fondamental : la note seule, jamais la valeur
router.get('/:symbol/score', getScore);                          // GET /api/valuation/:symbol/score

// --- Feuille de calcul publiée : abonnés (contrôle du palier dans le contrôleur)
router.get('/:symbol/sheet', auth, getSheet);                    // GET /api/valuation/:symbol/sheet

// --- Lecture
router.get('/sector/:sector', auth, getSector);          // GET /api/valuation/sector/:sector
router.get('/:symbol/inputs', auth, getInputs);          // GET /api/valuation/:symbol/inputs
router.get('/:symbol/published', auth, getPublished);    // GET /api/valuation/:symbol/published

// --- Ecriture (admin)
router.get('/:symbol/runs', auth, admin, getRuns);       // GET /api/valuation/:symbol/runs
router.post('/:symbol/runs', auth, admin, postRun);      // POST /api/valuation/:symbol/runs
router.put('/:symbol/assumptions', auth, admin, putAssumptions);

export default router;
