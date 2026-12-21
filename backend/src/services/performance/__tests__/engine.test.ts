import { describe, expect, it } from 'vitest';
import { compare, dividendsOn, expectedDividends, indexFromFlows, indexFromTotal, monthsBefore, periods, valueAt, type DividendRef } from '../engine';
import type { LedgerTx } from '../../real-portfolio/types';

const tx = (side: LedgerTx['side'], date: string, quantity: number, price: number, fees = 0): LedgerTx => ({ id: `${side}${date}`, ticker: 'AAA', side, date, quantity, price, fees });

describe('valueAt', () => {
  const s = [{ date: '2026-01-02', value: 1 }, { date: '2026-01-05', value: 2 }];
  it('prend la dernière valeur connue, null avant le premier point', () => {
    expect(valueAt(s, '2026-01-01')).toBeNull();
    expect(valueAt(s, '2026-01-04')).toBe(1);
    expect(valueAt(s, '2026-02-01')).toBe(2);
  });
});

describe('indexFromFlows', () => {
  it('un apport ne change pas la performance', () => {
    const values = [{ date: 'd1', value: 1000 }, { date: 'd2', value: 1100 }, { date: 'd3', value: 2200 }, { date: 'd4', value: 2420 }];
    const idx = indexFromFlows(values, [tx('BUY', 'd1', 10, 100), tx('BUY', 'd3', 10, 110)], () => null);
    expect(idx.map(p => Math.round(p.value * 100) / 100)).toEqual([100, 110, 110, 121]);
  });

  it('une vente encaisse sa performance et les frais la réduisent', () => {
    const values = [{ date: 'd1', value: 1000 }, { date: 'd2', value: 0 }, { date: 'd3', value: 0 }];
    const idx = indexFromFlows(values, [tx('BUY', 'd1', 10, 100), tx('SELL', 'd2', 10, 120, 20)], () => null);
    expect(idx[1].value).toBeCloseTo(118);
    expect(idx[2].value).toBeCloseTo(118); // sans titre, l'indice ne bouge plus
  });

  it("une ligne importée entre à sa valeur de marché, pas à son prix d'achat", () => {
    const values = [{ date: 'd1', value: 3000 }, { date: 'd2', value: 3300 }];
    const idx = indexFromFlows(values, [tx('OPENING', 'd1', 10, 100)], () => 300);
    expect(idx.map(p => Math.round(p.value))).toEqual([100, 110]);
  });
});

describe('compare et periods', () => {
  const composite = [{ date: '2025-12-30', value: 200 }, { date: '2026-06-01', value: 220 }, { date: '2026-12-18', value: 240 }];
  const index = indexFromTotal([{ date: '2025-12-31', value: 1_000_000 }, { date: '2026-06-01', value: 1_200_000 }, { date: '2026-12-18', value: 1_500_000 }]);

  it('met les deux courbes en base 100 au même jour', () => {
    expect(compare(index, composite).map(p => [p.portfolio, p.composite])).toEqual([[100, 100], [120, 110], [150, 120]]);
  });

  it('calcule chaque période et laisse vide celles qui dépassent l’âge du portefeuille', () => {
    const by = Object.fromEntries(periods(compare(index, composite)).map(p => [p.key, p]));
    expect(by.all).toMatchObject({ portfolio: 50, composite: 20, gap: 30 });
    expect(by.ytd).toMatchObject({ portfolio: 50, composite: 20 });
    expect(by['1m']).toMatchObject({ portfolio: 25 });
    expect(by['12m'].portfolio).toBeNull();
  });

  it('sans Composite à la date de départ, pas de comparaison inventée', () => {
    expect(compare(index, [{ date: '2026-03-01', value: 1 }])[2].composite).toBeNull();
  });
});

describe('monthsBefore', () => {
  it('reste dans le mois visé', () => {
    expect(monthsBefore('2026-12-18', 12)).toBe('2025-12-18');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
    expect(monthsBefore('2026-01-31', 3)).toBe('2025-10-31');
  });
});

describe('dividendes', () => {
  const ref = (exDate: string, paymentDate: string | null, amount = 50, ticker = 'AAA'): DividendRef => ({ ticker, fiscalYear: 2025, exDate, paymentDate, amount });
  const refs = [ref('2025-06-10', '2025-06-12'), ref('2026-06-10', '2026-06-12', 60), ref('2026-12-15', '2026-12-28', 10)];
  const today = '2026-12-20';

  it('range chaque dividende selon la détention et la date de paiement', () => {
    const { received, pending } = dividendsOn(refs, (_t, ex) => (ex > '2026-01-01' ? 10 : 0), today);
    expect(received.map(d => [d.exDate, d.total])).toEqual([['2026-06-10', 600]]);
    expect(pending.map(d => [d.exDate, d.total])).toEqual([['2026-12-15', 100]]);
  });

  it('n’estime ni un titre déjà annoncé, ni un titre sans versement depuis un an', () => {
    const held = new Map([['AAA', 10], ['BBB', 5], ['CCC', 4]]);
    const all = [...refs, ref('2026-07-01', null, 100, 'BBB'), ref('2025-01-05', null, 80, 'CCC')];
    const { pending } = dividendsOn(refs, () => 10, today);
    expect(expectedDividends(all, held, pending, today)).toEqual([
      { ticker: 'BBB', quantity: 5, lastAmount: 100, lastExDate: '2026-07-01', estimate: 500, around: '2027-07' },
    ]);
  });
});
