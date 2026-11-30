// Planificateur commun des tâches de fond (relevés de cours, bougies, e-mails, sauvegardes…).
//
// Ces tâches écrivent en base et envoient des e-mails : elles ne doivent tourner que
// sur le serveur de production. Un backend lancé sur un poste de développement, branché
// sur la même base, doublait les relevés intraday et les lignes d'indices.
//
//   - sur Render (variable RENDER=true posée par l'hébergeur) : actives ;
//   - ailleurs : inactives, sauf ENABLE_CRON_JOBS=true ;
//   - ENABLE_CRON_JOBS=false les coupe partout.
//
// Les fichiers *.job.ts importent `cron` d'ici et non de 'node-cron' : la règle vaut
// ainsi quel que soit le chemin par lequel le fichier est chargé (index.ts ou les
// routes /cron, qui importent certains jobs pour les lancer à la demande).

import nodeCron from 'node-cron';

type Schedule = typeof nodeCron.schedule;
type Task = ReturnType<Schedule>;

export function scheduledJobsEnabled(): boolean {
  const flag = (process.env.ENABLE_CRON_JOBS ?? '').trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.RENDER === 'true';
}

let announced = false;
function announceDisabled(): void {
  if (announced) return;
  announced = true;
  console.log('⏸️  Tâches planifiées désactivées (hors serveur de production). ENABLE_CRON_JOBS=true pour les forcer.');
}

const inertTask = { start() {}, stop() {}, destroy() {} } as unknown as Task;

const cron = {
  /** Comme node-cron, en GMT par défaut (heure de la BRVM), et seulement si les tâches sont actives. */
  schedule(expression: Parameters<Schedule>[0], task: Parameters<Schedule>[1], options?: Parameters<Schedule>[2]): Task {
    if (!scheduledJobsEnabled()) {
      announceDisabled();
      return inertTask;
    }
    return nodeCron.schedule(expression, task, { timezone: 'UTC', ...(options ?? {}) });
  },
};

/** Travail à lancer une fois après le démarrage du serveur — ignoré si les tâches sont inactives. */
export function runAfterStartup(task: () => unknown, delayMs: number): void {
  if (!scheduledJobsEnabled()) {
    announceDisabled();
    return;
  }
  setTimeout(task, delayMs);
}

export default cron;
