/**
 * Formation Complète — filets de sécurité et relances (in-process, node-cron)
 *
 *  - toutes les 10 min : rattrapage des paiements PawaPay restés PENDING
 *    (webhook perdu, onglet fermé avant la fin du polling) ;
 *  - toutes les heures à hh:05 : e-mail récapitulatif des prospects /formation à relancer.
 */
import cron from './scheduler';
import { log } from '../config/logger';
import { reconcilePendingDeposits } from '../controllers/pawapay.controller';
import { sendFormationLeadDigest } from '../services/formationFunnel.service';
import { isPawaPayConfigured } from '../services/pawapay.service';

cron.schedule('*/10 * * * *', async () => {
  if (!isPawaPayConfigured()) return;
  try {
    await reconcilePendingDeposits();
  } catch (err: any) {
    log.error('[PAWAPAY RECONCILE JOB] Erreur:', err?.message);
  }
}, { timezone: 'Africa/Abidjan' });

cron.schedule('5 * * * *', async () => {
  try {
    await sendFormationLeadDigest();
  } catch (err: any) {
    log.error('[FORMATION-LEADS JOB] Erreur:', err?.message);
  }
}, { timezone: 'Africa/Abidjan' });

log.info('[FORMATION-LEADS JOB] Planifié — rattrapage PawaPay /10 min, relances prospects /h');
