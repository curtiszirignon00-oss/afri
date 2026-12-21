import cron from './scheduler';
import { log } from '../config/logger';
import { importRecentPublications } from '../services/publicationsImport.service';
import { checkResultsAlerts } from '../services/alertRules.service';

let running = false;

/** Nouvelles publications de résultats, puis alertes des abonnés qui les attendent. */
export async function runPublicationsJob(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const r = await importRecentPublications();
    const fired = r.created.length ? await checkResultsAlerts([...new Set(r.created.map((p) => p.ticker))]) : 0;
    log.info(`[Publications] ${r.created.length} nouvelle(s), ${fired} alerte(s) envoyée(s), ${r.failed.length} page(s) illisible(s)`);
  } catch (err: any) {
    log.error('[Publications] relevé impossible', { err: err?.message });
  } finally {
    running = false;
  }
}

// Les émetteurs déposent leurs documents en journée : un relevé le midi, un en fin de journée
cron.schedule('30 12 * * 1-5', runPublicationsJob);
cron.schedule('0 18 * * 1-5', runPublicationsJob);
