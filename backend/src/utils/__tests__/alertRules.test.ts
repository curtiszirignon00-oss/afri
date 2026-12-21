import { describe, it, expect } from 'vitest';
import {
  alertRuleSchema, evaluateRule, evaluateCondition, shouldFire, describeCondition, describeResult, type AlertSnapshot,
} from '../alertRules';
import { rsiLast, smaLast, computeTechnicals } from '../technicals';

const snap = (o: Partial<AlertSnapshot> = {}): AlertSnapshot => ({
  price: 25_000, change_pct: -2.5, volume: 3_000, avgVolume20: 1_000, simba: 72, rsi14: 28,
  ma50: 26_000, ma200: 24_000, per: 9.5, dividend_yield: 7.2, prevHigh52: 27_000, prevLow52: 24_500,
  simba_change: 0, results: null, ...o,
});

describe('alertRuleSchema', () => {
  it('accepte une règle complète et applique les valeurs par défaut', () => {
    const r = alertRuleSchema.parse({ stockTicker: 'SNTS', conditions: [{ metric: 'price', op: 'lte', value: 25000 }] });
    expect(r.combine).toBe('all');
    expect(r.repeat).toBe('once');
  });
  it('refuse un seuil manquant, un opérateur interdit et un score hors bornes', () => {
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [{ metric: 'price', op: 'lte' }] }).success).toBe(false);
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [{ metric: 'volume', op: 'lte', value: 5 }] }).success).toBe(false);
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [{ metric: 'simba', op: 'gte', value: 120 }] }).success).toBe(false);
  });
  it('accepte les conditions sans seuil (moyenne mobile, plus haut 52 semaines)', () => {
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [{ metric: 'ma200', op: 'gte' }, { metric: 'high52', op: 'gte' }] }).success).toBe(true);
  });
  it('limite à 5 conditions', () => {
    const c = { metric: 'price', op: 'gte', value: 1 };
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [c, c, c, c, c, c] }).success).toBe(false);
  });
});

describe('evaluateRule', () => {
  it('combine toutes les conditions (ET)', () => {
    const conds = [{ metric: 'price' as const, op: 'lte' as const, value: 25_000 }, { metric: 'simba' as const, op: 'gte' as const, value: 70 }];
    expect(evaluateRule(conds, 'all', snap()).met).toBe(true);
    expect(evaluateRule(conds, 'all', snap({ simba: 60 })).met).toBe(false);
    expect(evaluateRule(conds, 'any', snap({ simba: 60 })).met).toBe(true);
  });
  it('calcule le volume inhabituel et la position par rapport aux moyennes', () => {
    expect(evaluateCondition({ metric: 'volume_ratio', op: 'gte', value: 3 }, snap()).ok).toBe(true);
    expect(evaluateCondition({ metric: 'ma50', op: 'lte' }, snap()).ok).toBe(true);
    expect(evaluateCondition({ metric: 'ma200', op: 'gte' }, snap()).ok).toBe(true);
  });
  it('nouveau plus haut / plus bas : strictement au-delà de l’extrême précédent', () => {
    expect(evaluateCondition({ metric: 'high52', op: 'gte' }, snap({ price: 27_000 })).ok).toBe(false);
    expect(evaluateCondition({ metric: 'high52', op: 'gte' }, snap({ price: 27_100 })).ok).toBe(true);
    expect(evaluateCondition({ metric: 'low52', op: 'lte' }, snap({ price: 24_400 })).ok).toBe(true);
  });
  it('une donnée absente rend la condition non remplie', () => {
    const r = evaluateCondition({ metric: 'per', op: 'lte', value: 10 }, snap({ per: null }));
    expect(r.ok).toBe(false);
    expect(r.missing).toBe(true);
    expect(evaluateRule([{ metric: 'per', op: 'lte', value: 10 }], 'all', snap({ per: null })).met).toBe(false);
  });
});

describe('shouldFire', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  it('« une fois » : déclenche dès que la règle est vraie', () => {
    expect(shouldFire(true, 'once', null, now)).toBe(true);
    expect(shouldFire(false, 'once', null, now)).toBe(false);
  });
  it('« à chaque séance » : au plus une fois par jour', () => {
    expect(shouldFire(true, 'session', new Date('2026-11-27T10:00:00Z'), now)).toBe(false);
    expect(shouldFire(true, 'session', new Date('2026-11-26T15:00:00Z'), now)).toBe(true);
  });
});

describe('libellés', () => {
  it('décrit les conditions en français', () => {
    expect(describeCondition({ metric: 'price', op: 'lte', value: 25000 })).toBe('Cours ≤ 25 000 FCFA');
    expect(describeCondition({ metric: 'ma200', op: 'gte' })).toBe('Cours au-dessus de la moyenne mobile 200 séances');
    expect(describeCondition({ metric: 'high52', op: 'gte' })).toBe('Nouveau plus haut sur 52 semaines');
    const r = evaluateCondition({ metric: 'simba', op: 'gte', value: 70 }, snap());
    expect(describeResult(r)).toBe('Score SIMBA ≥ 70/100 (72/100)');
  });
});

describe('technicals', () => {
  it('moyenne mobile et RSI', () => {
    expect(smaLast([1, 2, 3, 4], 2)).toBe(3.5);
    expect(smaLast([1, 2], 3)).toBeNull();
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    expect(rsiLast(up)).toBe(100);
    const flat = Array.from({ length: 30 }, () => 100);
    expect(rsiLast(flat)).toBe(50);
    const zig = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 1 : -1));
    const v = rsiLast(zig)!;
    expect(v).toBeGreaterThan(40);
    expect(v).toBeLessThan(60);
  });
  it('plus haut 52 semaines hors dernière clôture', () => {
    const t = computeTechnicals([10, 12, 11, 13], [5, 5, 5, 5], 4);
    expect(t.prevHigh52).toBe(12);
    expect(t.prevLow52).toBe(10);
    expect(t.avgVolume20).toBeNull(); // moins de 10 séances de référence
  });
});

describe('critères Pro', () => {
  it('variation du score : seuil positif, à la hausse comme à la baisse', () => {
    const up = { metric: 'simba_change' as const, op: 'gte' as const, value: 5 }, down = { ...up, op: 'lte' as const };
    expect(evaluateCondition(up, snap({ simba_change: 5 })).ok).toBe(true);
    expect(evaluateCondition(up, snap({ simba_change: -8 })).ok).toBe(false);
    expect(evaluateCondition(down, snap({ simba_change: -5 })).ok).toBe(true);
    expect(evaluateCondition(down, snap({ simba_change: 8 })).ok).toBe(false);
    expect(evaluateCondition(up, snap({ simba_change: null })).ok).toBe(false);
    expect(describeCondition(down)).toBe("Score SIMBA en baisse d'au moins 5 points");
    expect(alertRuleSchema.safeParse({ stockTicker: 'SNTS', conditions: [{ ...down, value: -5 }] }).success).toBe(false);
  });
  it('publication de résultats : nomme la période', () => {
    const c = { metric: 'results' as const, op: 'gte' as const };
    expect(evaluateCondition(c, snap()).ok).toBe(false);
    const r = evaluateCondition(c, snap({ results: { at: new Date(), label: '3e trimestre 2026' } }));
    expect(r.ok).toBe(true);
    expect(describeResult(r)).toBe('Publication de résultats : 3e trimestre 2026');
  });
});
