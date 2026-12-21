import { describe, expect, it } from 'vitest';
import { comparison, freeMonths, highlights, internalPath, parseOffer } from '../planComparison';
import { applyScoreFilters } from '../../components/gscore/ScoreFilters';
import { PLANS } from '../../../../backend/src/config/plans';
import type { Plan } from '../../services/plansApi';

const plans = Object.values(PLANS) as Plan[];

describe('page des formules', () => {
  it('une formule supérieure n’enlève jamais un élément du comparatif', () => {
    for (const row of comparison(5000).flatMap((g) => g.rows)) {
      const included = plans.map((p) => row.cell(p.limits) !== false);
      expect(included, row.label).toEqual([...included].sort((a, b) => Number(a) - Number(b)));
    }
  });
  it('aucune valeur manquante dans les textes', () => {
    const text = [...plans.flatMap(highlights), ...comparison(5000).flatMap((g) => g.rows.flatMap((r) => plans.map((p) => String(r.cell(p.limits)))))].join(' ');
    expect(text).not.toMatch(/null|undefined|NaN/);
  });
  it('remise annuelle et adresse de paiement', () => {
    expect(freeMonths(PLANS.pro.prices!)).toBe(2);
    expect(parseOffer('pro-annuel')).toEqual({ plan: 'pro', period: 'annuel' });
    expect([null, 'pro', 'free-mensuel', 'pro-annuel-x'].map(parseOffer)).toEqual([null, null, null, null]);
  });
  it('ne suit que les chemins du site', () => {
    expect(['/mon-abonnement#rapports', '//autre.com', '/\\autre.com', 'https://autre.com', null].map(internalPath)).toEqual([true, false, false, false, false]);
  });
});

describe('filtres du Score SIMBA', () => {
  const row = (symbol: string, note: number, tendance: number | null) => ({
    symbol, note, components: { fondamentaux: { percentile: 50 }, valorisation: { percentile: 50 }, resultats: { percentile: 50 }, tendance: { percentile: tendance } },
  }) as any;
  const rows = [row('A', 90, null), row('B', 70, 20), row('C', 60, 80)];
  it('une composante absente ne satisfait pas un minimum ; tri au choix', () => {
    expect(applyScoreFilters(rows, { min: { tendance: 10 }, sort: 'tendance' }).map((r) => r.symbol)).toEqual(['C', 'B']);
    expect(applyScoreFilters(rows, { min: {}, sort: 'note' }).map((r) => r.symbol)).toEqual(['A', 'B', 'C']);
  });
});
