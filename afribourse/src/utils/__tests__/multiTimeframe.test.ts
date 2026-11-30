import { describe, it, expect } from 'vitest';
import { HORIZONS, analyzeHorizon, readMultiTimeframe, trendOf, rsiZoneOf, type HorizonAnalysis } from '../multiTimeframe';
import type { OHLCVData } from '../../types/chart.types';

// Array.prototype.at existe dans Node 22 ; la cible TypeScript du projet (ES2020) ne la déclare pas
declare global { interface Array<T> { at(index: number): T | undefined } }

/** Séances ouvrées à partir du 2 janvier 2023, cours donné par f(i) */
function series(n: number, f: (i: number) => number, volume = (i: number) => 100 + i): OHLCVData[] {
  const out: OHLCVData[] = [];
  for (let d = 0, i = 0; i < n; d++) {
    const t = new Date(Date.UTC(2023, 0, 2 + d));
    if (t.getUTCDay() === 0 || t.getUTCDay() === 6) continue;
    const c = f(i);
    const time = t.toISOString().slice(0, 10);
    out.push({ date: time, time, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: volume(i) });
    i++;
  }
  return out;
}

const [daily, weekly, monthly] = HORIZONS;

describe('règles', () => {
  it('tendance = position par rapport à la moyenne ET pente de la moyenne', () => {
    expect(trendOf(110, 100, 1)).toBe('up');
    expect(trendOf(90, 100, -1)).toBe('down');
    expect(trendOf(110, 100, -1)).toBe('flat');
    expect(trendOf(100, null, null)).toBe('flat');
  });
  it('zones du RSI', () => {
    expect(rsiZoneOf(75)).toBe('overbought');
    expect(rsiZoneOf(25)).toBe('oversold');
    expect(rsiZoneOf(50)).toBe('neutral');
  });
});

describe('analyse d\'un horizon', () => {
  const up = series(900, i => 1000 + i * 3);
  it('hausse régulière : tendance haussière, cours en haut de sa fourchette', () => {
    const a = analyzeHorizon(up, daily)!;
    expect(a.trend).toBe('up');
    expect(a.rangePos).toBeGreaterThan(0.85);
    expect(a.bars).toBe(90);
    expect(a.changePct).toBeGreaterThan(0);
    expect(a.maLine.at(-1)).toBeCloseTo(a.ma!, 9);
  });
  it('moyen et long terme sur bougies hebdomadaires et mensuelles', () => {
    expect(analyzeHorizon(up, weekly)!.trend).toBe('up');
    expect(analyzeHorizon(up, monthly)!.trend).toBe('up');
  });
  it('liquidité : séances sans échange comptées', () => {
    const thin = series(200, i => 1000 + i, i => (i % 4 === 0 ? 100 : 0));
    const a = analyzeHorizon(thin, daily)!;
    expect(a.liquidity).toBeGreaterThan(20);
    expect(a.liquidity).toBeLessThan(30);
  });
  it('historique trop court : pas d\'analyse', () => {
    expect(analyzeHorizon(series(2, () => 100), daily)).toBeNull();
  });
});

describe('synthèse', () => {
  it('hausse alignée', () => {
    const d = series(900, i => 1000 + i * 3);
    const r = readMultiTimeframe(HORIZONS.map(h => analyzeHorizon(d, h)!))!;
    expect(r.tone).toBe('bullish');
    expect(r.text).toContain('MM 50 jours');
  });
  it('repli dans une tendance haussière', () => {
    // Longue hausse puis 15 séances de repli modéré (environ −4 %)
    const d = series(900, i => (i < 885 ? 1000 + i * 3 : 1000 + 885 * 3 - (i - 885) * 10));
    const r = readMultiTimeframe(HORIZONS.map(h => analyzeHorizon(d, h)!))!;
    expect(r.tone).toBe('pullback');
  });
  it('correction de court et moyen terme quand le long terme est sans direction', () => {
    const fake = (id: 'daily' | 'weekly' | 'monthly', trend: 'up' | 'down' | 'flat') =>
      ({ config: HORIZONS.find(h => h.id === id)!, trend, changePct: 34, ma: 14194, rsiZone: 'neutral', rsi: 50, liquidity: 90, low: 1, high: 2 }) as unknown as HorizonAnalysis;
    const r = readMultiTimeframe([fake('daily', 'down'), fake('weekly', 'down'), fake('monthly', 'flat')])!;
    expect(r.title).toBe('Correction de court et moyen terme');
    expect(r.text).toContain('+34 %');
  });
  it('baisse alignée', () => {
    const d = series(900, i => 5000 - i * 4);
    expect(readMultiTimeframe(HORIZONS.map(h => analyzeHorizon(d, h)!))!.tone).toBe('bearish');
  });
  it('signale un titre peu liquide', () => {
    const d = series(900, i => 1000 + i * 3, i => (i % 3 === 0 ? 100 : 0));
    const r = readMultiTimeframe(HORIZONS.map(h => analyzeHorizon(d, h)!))!;
    expect(r.notes.join(' ')).toContain('peu liquide');
  });
});
