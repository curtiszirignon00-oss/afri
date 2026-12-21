import { Router } from 'express';
import {
  logSubscriptionIntent,
  getSubscriptionStats,
  getUserIntents,
  getPlans,
  getMySubscription,
  getPlanObservations,
  getMyHistory,
  setWeeklyReportEmail,
  getSubscribers,
  grantSubscription,
  endGrant,
} from '../controllers/subscription.controller';
import { auth, admin } from '../middlewares/auth.middleware';

const router = Router();

// Logger une intention d'abonnement (authentifié)
router.post('/intent', auth, logSubscriptionIntent);

// Obtenir les statistiques (admin uniquement)
router.get('/stats', auth, getSubscriptionStats);

// Obtenir les intentions d'un utilisateur
router.get('/my-intents', auth, getUserIntents);

// Offres : grille publique, formule de l'utilisateur, limites atteintes (admin)
router.get('/plans', getPlans);
router.get('/me', auth, getMySubscription);
router.get('/me/history', auth, getMyHistory);
router.patch('/me/weekly-report', auth, setWeeklyReportEmail);
router.get('/observations', auth, admin, getPlanObservations);
router.get('/subscribers', auth, admin, getSubscribers);
router.post('/grants', auth, admin, grantSubscription);
router.delete('/grants/:id', auth, admin, endGrant);

export default router;
