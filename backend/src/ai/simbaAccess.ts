// Droits de la personne qui interroge SIMBA, portés par la requête en cours : les blocs du prompt et
// les outils les lisent sans qu'il faille les transmettre de fonction en fonction.
// Hors requête (pré-calculs, tests, e-mails) : accès complet.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Response } from 'express';
import type { PlanLimits } from '../config/plans';
import { limitsFor } from '../services/entitlements.service';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';

export type SimbaAccess = Pick<PlanLimits, 'score' | 'fundamentalsYears' | 'valuation'>;
const FULL: SimbaAccess = { score: 'ranking', fundamentalsYears: null, valuation: 'editable' };

const store = new AsyncLocalStorage<SimbaAccess>();

export const simbaAccess = (): SimbaAccess => store.getStore() ?? FULL;
export const runWithSimbaAccess = <T>(access: SimbaAccess, fn: () => T): T => store.run(access, fn);

/** À poser sur les routes de chat, après `auth`. */
export async function withSimbaAccess(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  const limits = await limitsFor(req.user);
  store.run(limits, () => next());
}
