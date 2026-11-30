import cron from './scheduler';
import { invalidateGScoreCache, saveGScoreSnapshot } from '../services/gscore/gscore.service';

// Classement G : instantané hebdomadaire pour le suivi en direct publié.
// Vendredi 16:30 UTC, après la clôture BRVM (15h30) et la sauvegarde des cours.
cron.schedule('30 16 * * 5', async () => {
  try {
    invalidateGScoreCache();
    const r = await saveGScoreSnapshot();
    console.log(r.skipped ? `📸 Classement G : instantané du ${r.date} déjà enregistré` : `📸 Classement G : ${r.saved} titres enregistrés (${r.date})`);
  } catch (error) {
    console.error('❌ Instantané du classement G :', error);
  }
});

// Nouveaux cours et publications chaque jour : le classement est recalculé à la demande,
// le cache d'une heure est vidé après la collecte de fin de séance.
cron.schedule('15 16 * * 1-5', () => invalidateGScoreCache());
