/** Rapport hebdomadaire SIMBA des abonnés Pro : vendredi 19 h GMT, après le relevé du score et celui des publications. */
import cron from './scheduler';
import { log } from '../config/logger';
import { sendProWeeklyReports } from '../services/simbaWeekly/simbaWeekly.service';

cron.schedule('0 19 * * 5', async () => {
  try {
    const r = await sendProWeeklyReports();
    log.info('[Rapport Pro] terminé', r);
  } catch (err: any) {
    log.error('[Rapport Pro] erreur', { err: err?.message });
  }
}, { timezone: 'Africa/Abidjan' });
