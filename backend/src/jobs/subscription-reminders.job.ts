/** Rappels d'échéance des abonnements (J-7, J-2, jour de la fin) : chaque jour à 8 h GMT. */
import cron from './scheduler';
import { log } from '../config/logger';
import { sendDueReminders } from '../services/subscriptionNotices.service';

cron.schedule('0 8 * * *', async () => {
  try {
    const r = await sendDueReminders();
    if (r.sent || r.failed) log.info('[Abonnement] rappels', r);
  } catch (err: any) {
    log.error('[Abonnement] rappels impossibles', { err: err?.message });
  }
}, { timezone: 'Africa/Abidjan' });
