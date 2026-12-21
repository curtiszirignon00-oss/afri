/** Notes de recherche programmées : annonce aux abonnés Pro (48 h avant) puis à tous, toutes les 10 min. */
import cron from './scheduler';
import { log } from '../config/logger';
import { announceDueNotes } from '../services/researchNotesAnnounce.service';

cron.schedule('3-59/10 * * * *', async () => {
  try {
    await announceDueNotes();
  } catch (err: any) {
    log.error('[NOTES JOB] Erreur:', err?.message);
  }
}, { timezone: 'Africa/Abidjan' });
