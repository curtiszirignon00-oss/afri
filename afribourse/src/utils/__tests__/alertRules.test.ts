import { describe, it, expect } from 'vitest';
import { conditionMet, conditionsOf, describeAlert, describeCondition, ruleMet, suggestValue, type AlertSnapshot } from '../alertRules';
import type { PriceAlert } from '../../types';

const snap: AlertSnapshot = {
  price: 25_000, change_pct: -2.5, volume: 3_000, avgVolume20: 1_000, simba: 72, rsi14: 28,
  ma50: 26_000, ma200: 24_000, per: 9.5, dividend_yield: 7.2, prevHigh52: 27_000, prevLow52: 24_500,
};
const base = { id: 'a', userId: 'u', stock_ticker: 'SNTS', is_active: true, is_notified: false, triggered_at: null, triggered_price: null, notify_email: true, notify_in_app: true, created_at: '', updated_at: '' };

describe('alertRules (front)', () => {
  it('prévisualise les conditions comme le serveur', () => {
    expect(conditionMet({ metric: 'price', op: 'lte', value: 25_000 }, snap)).toBe(true);
    expect(conditionMet({ metric: 'volume_ratio', op: 'gte', value: 3 }, snap)).toBe(true);
    expect(conditionMet({ metric: 'ma50', op: 'gte' }, snap)).toBe(false);
    expect(conditionMet({ metric: 'per', op: 'lte', value: 10 }, { ...snap, per: null })).toBeNull();
    expect(ruleMet([{ metric: 'simba', op: 'gte', value: 80 }, { metric: 'rsi14', op: 'lte', value: 30 }], 'any', snap)).toBe(true);
    expect(ruleMet([{ metric: 'simba', op: 'gte', value: 80 }, { metric: 'rsi14', op: 'lte', value: 30 }], 'all', snap)).toBe(false);
  });
  it('décrit les alertes simples (ancien format) et multicritères', () => {
    const simple = { ...base, alert_type: 'BELOW', target_price: 24_000 } as PriceAlert;
    expect(conditionsOf(simple)).toEqual([{ metric: 'price', op: 'lte', value: 24_000 }]);
    expect(describeAlert(simple)).toMatch(/^Cours ≤ 24\s000 FCFA$/);
    const multi = { ...base, alert_type: 'MULTI', target_price: 0, combine: 'any', conditions: [{ metric: 'simba', op: 'gte', value: 70 }, { metric: 'low52', op: 'lte' }] } as PriceAlert;
    expect(describeAlert(multi)).toBe('Score SIMBA ≥ 70/100 ou Nouveau plus bas sur 52 semaines');
    expect(describeCondition({ metric: 'volume_ratio', op: 'gte', value: 3 })).toMatch(/3 fois la moyenne/);
  });
  it('propose des seuils de départ raisonnables', () => {
    expect(suggestValue('price', 'lte', snap)).toBe(23_750);
    expect(suggestValue('rsi14', 'gte', snap)).toBe(70);
    expect(suggestValue('ma50', 'gte', snap)).toBeNull();
  });
});
