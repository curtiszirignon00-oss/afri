import { describe, it, expect } from 'vitest';
import { closeOnlyZones, reconstructCloseOnlyCandles, isReconstructedBar } from '../closeOnlyCandles';
import type { OHLCVData } from '../../types/chart.types';

const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const flatBar = (i: number, c: number): OHLCVData => ({ date: day(i), time: day(i), open: c, high: c, low: c, close: c, volume: 10 });
const realBar = (i: number, o: number, c: number): OHLCVData =>
  ({ date: day(i), time: day(i), open: o, high: Math.max(o, c) + 5, low: Math.min(o, c) - 5, close: c, volume: 10 });

/** 60 séances en clôture seule puis 60 vraies bougies (dont une vraie séance plate) */
const series = (): OHLCVData[] => [
  ...Array.from({ length: 60 }, (_, i) => flatBar(i, 1000 + (i % 7) * 10)),
  ...Array.from({ length: 60 }, (_, i) => (i === 30 ? flatBar(60 + i, 1500) : realBar(60 + i, 1400, 1410))),
];

describe('closeOnlyZones', () => {
  it('période plate au début, jusqu’à la dernière séance plate', () => {
    expect(closeOnlyZones(series())).toEqual([[day(0), day(59)]]);
  });
  it('période plate après de vraies bougies (cas ORAC : introduction puis clôture seule)', () => {
    const data = [
      ...Array.from({ length: 30 }, (_, i) => realBar(i, 100, 101)),
      ...Array.from({ length: 80 }, (_, i) => flatBar(30 + i, 100 + (i % 5))),
      ...Array.from({ length: 40 }, (_, i) => realBar(110 + i, 100, 102)),
    ];
    expect(closeOnlyZones(data)).toEqual([[day(30), day(109)]]);
  });
  it('aucune période si le vrai OHLC existe partout', () => {
    expect(closeOnlyZones(Array.from({ length: 80 }, (_, i) => realBar(i, 100, 101)))).toEqual([]);
  });
  it('une vraie séance plate isolée ne crée pas de période', () => {
    const data = Array.from({ length: 80 }, (_, i) => (i === 40 ? flatBar(i, 100) : realBar(i, 100, 101)));
    expect(closeOnlyZones(data)).toEqual([]);
  });
});

describe('reconstructCloseOnlyCandles', () => {
  const { data } = reconstructCloseOnlyCandles(series());

  it('ouverture = clôture de la veille, haut/bas = ouverture et clôture', () => {
    expect(data[1]).toMatchObject({ open: 1000, close: 1010, high: 1010, low: 1000 });
    expect(data[7]).toMatchObject({ open: 1060, close: 1000, high: 1060, low: 1000 }); // séance en baisse
    expect(data[59]).toMatchObject({ open: 1020, close: 1030 }); // dernière séance de la période
  });
  it('la première séance reste telle quelle (pas de veille)', () => {
    expect(data[0]).toEqual(series()[0]);
  });
  it('ne touche pas une vraie séance plate en dehors des périodes', () => {
    expect(data[90]).toEqual(series()[90]);
  });
  it('ne modifie pas le tableau reçu', () => {
    const input = series();
    reconstructCloseOnlyCandles(input);
    expect(input[1].open).toBe(1010);
  });
  it('séance sans variation : reste un tiret', () => {
    expect(reconstructCloseOnlyCandles(Array.from({ length: 80 }, (_, i) => flatBar(i, 500))).data[5])
      .toMatchObject({ open: 500, close: 500 });
  });
});

describe('isReconstructedBar', () => {
  const zones: [string, string][] = [[day(0), day(59)]];
  it('journalier : dans la période ou non', () => {
    expect(isReconstructedBar(day(10), day(11), zones)).toBe(true);
    expect(isReconstructedBar(day(60), day(61), zones)).toBe(false);
  });
  it('agrégé : une période qui chevauche la bougie suffit', () => {
    expect(isReconstructedBar(day(56), day(63), zones)).toBe(true);
  });
  it('jamais pour l’intraday', () => {
    expect(isReconstructedBar(1_700_000_000, undefined, zones)).toBe(false);
  });
});
