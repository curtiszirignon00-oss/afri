import { describe, it, expect } from 'vitest';
import { rawFactorAt, toRawBars, displayFactors } from '../splitScale';
import type { StockSplit } from '../../services/stockApi';

// Solibra : fractionnement 10:1 le 30/09/2024 ; BOA Bénin : 1 pour 1 le 03/09/2024
const SLBC: StockSplit[] = [{ ex_date: '2024-09-30', ratio: 10, type: 'SPLIT' }];
const TWO: StockSplit[] = [
  { ex_date: '2016-06-01', ratio: 1.5, type: 'BONUS' },
  { ex_date: '2024-09-03', ratio: 2, type: 'BONUS' },
];

const bar = (time: string | number, close: number, volume = 100) =>
  ({ time, open: close, high: close, low: close, close, volume });

describe('rawFactorAt', () => {
  it('multiplie les séances antérieures à la date ex, pas celle de la date ex', () => {
    expect(rawFactorAt(SLBC, '2024-09-27')).toBe(10);
    expect(rawFactorAt(SLBC, '2024-09-30')).toBe(1);
    expect(rawFactorAt(SLBC, '2025-01-02')).toBe(1);
  });

  it('cumule les opérations successives', () => {
    expect(rawFactorAt(TWO, '2015-12-31')).toBe(3);
    expect(rawFactorAt(TWO, '2020-01-02')).toBe(2);
    expect(rawFactorAt(TWO, '2024-09-03')).toBe(1);
  });

  it('accepte les timestamps intraday (secondes)', () => {
    expect(rawFactorAt(SLBC, Date.UTC(2024, 8, 27, 10) / 1000)).toBe(10);
    expect(rawFactorAt(SLBC, Date.UTC(2024, 8, 30, 10) / 1000)).toBe(1);
  });
});

describe('toRawBars', () => {
  it('rend les cours tels que cotés : 9 500 ajusté = 95 000 avant le 10:1', () => {
    const raw = toRawBars([bar('2024-09-27', 9500, 1000), bar('2024-09-30', 10213, 500)], SLBC);
    expect(raw[0]).toMatchObject({ open: 95000, close: 95000, volume: 100 });
    expect(raw[1]).toMatchObject({ close: 10213, volume: 500 });
  });

  it('arrondit au centime (pas de 7 775,9999)', () => {
    const raw = toRawBars([bar('2016-01-04', 1234.5678)], [{ ex_date: '2016-06-01', ratio: 1.5 }]);
    expect(raw[0].close).toBe(1851.85);
  });

  it('sans opération, renvoie le même tableau', () => {
    const bars = [bar('2024-01-02', 100)];
    expect(toRawBars(bars, [])).toBe(bars);
  });
});

describe('displayFactors', () => {
  it('donne le multiplicateur de chaque bougie affichée', () => {
    const adj = [bar('2024-09-27', 3888), bar('2024-09-30', 4175)];
    const f = displayFactors(toRawBars(adj, [{ ex_date: '2024-09-30', ratio: 2 }]), adj);
    expect(f.get('2024-09-27')).toBeCloseTo(2);
    expect(f.get('2024-09-30')).toBe(1);
  });

  it('séries désalignées : aucun facteur', () => {
    expect(displayFactors([bar('2024-01-02', 1)], [bar('2024-01-03', 1)]).size).toBe(0);
  });
});
