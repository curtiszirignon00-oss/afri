import { describe, expect, it } from 'vitest';
import { calculateSignalScore } from '../signalScore';
// Copie serveur du pilier fondamental (le backend ne compile que son propre dossier)
import { fundamentalPillarScore } from '../../../../backend/src/services/gscore/fundamentalPillar';

/** Les deux copies du pilier fondamental (sans notes de valorisation) doivent rester identiques. */
describe('parité du pilier fondamental front / serveur (classement G)', () => {
  it('donne la même note sur 2 000 jeux de ratios, données manquantes comprises', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const maybe = (f: () => number) => (rnd() < 0.2 ? null : f());
    for (let k = 0; k < 2000; k += 1) {
      const inp = {
        peRatio: maybe(() => rnd() * 90 - 5),
        pbRatio: maybe(() => rnd() * 5 - 0.2),
        roe: maybe(() => rnd() * 40 - 5),
        profitMargin: maybe(() => rnd() * 35 - 5),
        dividendYield: maybe(() => rnd() * 12),
        debtToEquity: maybe(() => rnd() * 6 - 0.2)
      };
      const front = calculateSignalScore({}, inp, {}, 'balanced').subScores.fundamental;
      expect(fundamentalPillarScore(inp)).toBe(front);
    }
  });
});
