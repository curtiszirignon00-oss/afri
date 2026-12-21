/**
 * Rattrapage PawaPay (in-process, node-cron), toutes les 10 min : paiements restés PENDING
 * (webhook perdu, onglet fermé avant la fin du suivi). Concerne TOUS les paiements.
 */
import cron from './scheduler';
import { log } from '../config/logger';
import { reconcilePendingDeposits } from '../controllers/pawapay.controller';
import { isPawaPayConfigured } from '../services/pawapay.service';

cron.schedule('*/10 * * * *', async () => {
  if (!isPawaPayConfigured()) return;
  try {
    await reconcilePendingDeposits();
  } catch (err: any) {
    log.error('[PAWAPAY RECONCILE JOB] Erreur:', err?.message);
  }
}, { timezone: 'Africa/Abidjan' });

log.info('[PAWAPAY RECONCILE JOB] Planifié — rattrapage des paiements toutes les 10 min');
