import { describe, it, expect } from 'vitest';
import {
  calculateWMA, calculateParabolicSAR, calculateDonchian, calculateSupertrend, calculateEnvelopes,
  calculateMomentum, calculateCMF, calculateAccumulationDistribution, calculateBollingerExtras,
  calculateHistoricalVolatility, isIdleSession, withoutIdleSessions, calculatePriceLimits,
  calculateLiquidity, calculateTradedValue, calculateAnchoredVWAP, calculatePeriodPivots, periodKey,
  calculateIchimokuCustom, HIDDEN, type Bar,
} from '../indicatorsExtra';
import {
  INDICATORS, INDICATOR_BY_ID, OSCILLATOR_IDS, resolveParams, computeIndicator, medianBarDays,
} from '../indicatorRegistry';

// Array.prototype.at existe dans Node 22 ; la cible TypeScript du projet (ES2020) ne la déclare pas
declare global { interface Array<T> { at(index: number): T | undefined } }

const day = (i: number) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
const bar = (i: number, close: number, volume = 100, spread = 10): Bar =>
  ({ time: day(i), open: close - 2, high: close + spread, low: close - spread, close, volume });
const trend = (len: number, start = 1000, step = 10) => Array.from({ length: len }, (_, i) => bar(i, start + i * step));

describe('moyennes et canaux', () => {
  it('WMA pondère la dernière barre le plus', () => {
    const d = [1, 2, 3].map((c, i) => ({ time: day(i), close: c }));
    expect(calculateWMA(d, 3)[0].value).toBeCloseTo((1 * 1 + 2 * 2 + 3 * 3) / 6, 12);
  });
  it('Donchian donne le plus haut et le plus bas de la fenêtre', () => {
    const d = trend(30);
    const dc = calculateDonchian(d, 20);
    const last = d.slice(-20);
    expect(dc.upper.at(-1)!.value).toBe(Math.max(...last.map(b => b.high)));
    expect(dc.lower.at(-1)!.value).toBe(Math.min(...last.map(b => b.low)));
  });
  it('enveloppes à ± le pourcentage demandé', () => {
    const e = calculateEnvelopes(trend(30).map(b => ({ time: b.time, close: b.close })), 20, 5);
    expect(e.upper.at(-1)!.value / e.middle.at(-1)!.value).toBeCloseTo(1.05, 12);
    expect(e.lower.at(-1)!.value / e.middle.at(-1)!.value).toBeCloseTo(0.95, 12);
  });
});

describe('tendance', () => {
  it('Parabolic SAR reste sous les cours en hausse régulière', () => {
    const d = trend(60);
    const sar = calculateParabolicSAR(d);
    sar.slice(5).forEach((p, i) => expect(p.value).toBeLessThan(d[i + 6].low));
  });
  it('Supertrend : haussier en hausse, puis bascule après un krach', () => {
    const d = [...trend(40), ...Array.from({ length: 15 }, (_, i) => bar(40 + i, 1390 - (i + 1) * 60))];
    const st = calculateSupertrend(d, 10, 3);
    expect(st.some(p => p.color === '#16a34a')).toBe(true);
    expect(st.at(-1)!.color).toBe('#dc2626');
    // Le saut au retournement est masqué (deux points transparents)
    expect(st.filter(p => p.color === HIDDEN)).toHaveLength(2);
  });
  it('Ichimoku personnalisé : nuage décalé de la période de la Kijun', () => {
    const d = trend(80);
    const ich = calculateIchimokuCustom(d, 9, 26, 52);
    expect(ich.spanB.at(-1)!.time > d.at(-1)!.time).toBe(true);
    expect(ich.chikou[0].time).toBe(d[0].time);
  });
});

describe('momentum, volume, volatilité', () => {
  it('Momentum = clôture − clôture N séances plus tôt', () => {
    expect(calculateMomentum(trend(20).map(b => ({ time: b.time, close: b.close })), 10).at(-1)!.value).toBe(100);
  });
  it('CMF positif quand on clôture en haut des séances', () => {
    const d = Array.from({ length: 25 }, (_, i) => ({ time: day(i), open: 100, high: 110, low: 90, close: 109, volume: 50 }));
    expect(calculateCMF(d, 20).at(-1)!.value).toBeCloseTo(0.9, 12);
    expect(calculateAccumulationDistribution(d).at(-1)!.value).toBeCloseTo(0.9 * 50 * 25, 9);
  });
  it('%B vaut 1 sur la bande haute ; largeur positive', () => {
    const d = trend(25).map(b => ({ time: b.time, close: b.close }));
    const x = calculateBollingerExtras(d, 20, 2);
    expect(x.percentB.at(-1)!.value).toBeGreaterThan(0.5);
    expect(x.bandwidth.at(-1)!.value).toBeGreaterThan(0);
  });
  it('volatilité historique : nulle pour un rendement constant, positive sinon', () => {
    const geo = Array.from({ length: 30 }, (_, i) => ({ time: day(i), close: 1000 * 1.01 ** i }));
    expect(calculateHistoricalVolatility(geo, 20).at(-1)!.value).toBeCloseTo(0, 9);
    const zig = Array.from({ length: 30 }, (_, i) => ({ time: day(i), close: i % 2 ? 1010 : 1000 }));
    expect(calculateHistoricalVolatility(zig, 20, 250).at(-1)!.value).toBeGreaterThan(10);
  });
});

describe('spécificités BRVM', () => {
  it('séance sans échange : volume nul ou bougie recopiée de la veille', () => {
    const a = bar(0, 1000);
    expect(isIdleSession({ ...bar(1, 1000), volume: 0 }, a)).toBe(true);
    expect(isIdleSession({ ...a, time: day(1) }, a)).toBe(true);
    expect(isIdleSession(bar(1, 1010), a)).toBe(false);
  });
  it('ne filtre pas un titre sans volume renseigné', () => {
    const noVol = trend(30).map(b => ({ ...b, volume: 0 }));
    expect(withoutIdleSessions(noVol)).toHaveLength(30);
    const some = trend(30).map((b, i) => ({ ...b, volume: i % 3 === 0 ? 0 : 100 }));
    expect(withoutIdleSessions(some)).toHaveLength(20);
  });
  it('seuils de ± 7,5 % autour de la clôture de la veille', () => {
    const lim = calculatePriceLimits([bar(0, 1000), bar(1, 1050)], 7.5);
    expect(lim.upper[0].value).toBeCloseTo(1075, 9);
    expect(lim.lower[0].value).toBeCloseTo(925, 9);
  });
  it('liquidité = part des séances échangées', () => {
    const d = trend(20).map((b, i) => ({ ...b, volume: i < 5 ? 0 : 100 }));
    expect(calculateLiquidity(d, 20).at(-1)!.value).toBe(75);
  });
  it('valeur échangée = cours × volume, nulle sans échange', () => {
    const v = calculateTradedValue([bar(0, 1000, 10), { ...bar(1, 1000, 0) }]);
    expect(v[0].value).toBe(10000);
    expect(v[1].value).toBe(0);
  });
});

describe('ancrages', () => {
  it('clés de période (semaine = lundi, intraday en UTC)', () => {
    expect(periodKey('2026-01-08', 'week')).toBe('2026-01-05');
    expect(periodKey(Date.UTC(2026, 0, 8, 14) / 1000, 'session')).toBe('2026-01-08');
  });
  it('VWAP remis à zéro au changement de mois', () => {
    const d = [{ ...bar(0, 1000), time: '2026-01-30' }, { ...bar(1, 2000), time: '2026-02-02' }];
    const v = calculateAnchoredVWAP(d, 'month');
    expect(v[1].value).toBeCloseTo(2000, 9);
  });
  it('pivots de la période précédente, en paliers', () => {
    const d = [
      { time: '2026-01-29', high: 110, low: 90, close: 100 },
      { time: '2026-01-30', high: 120, low: 95, close: 115 },
      { time: '2026-02-02', high: 118, low: 100, close: 110 },
      { time: '2026-02-03', high: 119, low: 101, close: 111 },
    ];
    const pv = calculatePeriodPivots(d, 'month');
    const p = (120 + 90 + 115) / 3;
    expect(pv.p.at(-1)!.value).toBeCloseTo(p, 9);
    expect(pv.r1.at(-1)!.value).toBeCloseTo(2 * p - 90, 9);
    expect(pv.p).toHaveLength(2);
    expect(pv.p.every(pt => pt.color === undefined)).toBe(true);
  });
});

describe('registre', () => {
  it('identifiants uniques, chaque indicateur calcule sans erreur sur 300 séances', () => {
    expect(new Set(INDICATORS.map(d => d.id)).size).toBe(INDICATORS.length);
    const d = Array.from({ length: 300 }, (_, i) => bar(i, 1000 + Math.round(Math.sin(i / 9) * 80), i % 4 === 0 ? 0 : 50 + i));
    for (const def of INDICATORS) {
      const out = computeIndicator(def, d, resolveParams(def), { skipIdle: true, isIntraday: false });
      for (const o of def.outputs) {
        expect(out[o.key], `${def.id}.${o.key}`).toBeDefined();
        expect(out[o.key].length, `${def.id}.${o.key}`).toBeGreaterThan(0);
        out[o.key].forEach(pt => { if (pt.value !== undefined) expect(Number.isFinite(pt.value), `${def.id}.${o.key}`).toBe(true); });
      }
    }
  });
  it('aucun plantage avec très peu de barres', () => {
    const d = trend(3);
    for (const def of INDICATORS) expect(() => computeIndicator(def, d, resolveParams(def), { skipIdle: false, isIntraday: false })).not.toThrow();
  });
  it('les réglages de l\'utilisateur sont bornés et complétés', () => {
    const rsi = INDICATOR_BY_ID.rsi;
    expect(resolveParams(rsi, { period: 0, high: 75 })).toEqual({ period: 1, high: 75, low: 30 });
    expect(resolveParams(INDICATOR_BY_ID.ma20, { type: 'inconnu' }).type).toBe('sma');
  });
  it('les séances sans échange sont ignorées si demandé, sauf pour la liquidité', () => {
    const d = trend(60).map((b, i) => ({ ...b, volume: i % 2 ? 0 : 100 }));
    const withSkip = computeIndicator(INDICATOR_BY_ID.ma20, d, { period: 5, type: 'sma' }, { skipIdle: true, isIntraday: false });
    const all = computeIndicator(INDICATOR_BY_ID.ma20, d, { period: 5, type: 'sma' }, { skipIdle: false, isIntraday: false });
    expect(withSkip.ma.length).toBeLessThan(all.ma.length);
    const liq = computeIndicator(INDICATOR_BY_ID.liquidity, d, { period: 20 }, { skipIdle: true, isIntraday: false });
    expect(liq.liq.at(-1)!.value).toBe(50);
  });
  it('le MACD remet dans l\'ordre une rapide plus lente que la lente', () => {
    const d = trend(80);
    const a = computeIndicator(INDICATOR_BY_ID.macd, d, { fast: 26, slow: 12, signal: 9 }, { skipIdle: false, isIntraday: false });
    const b = computeIndicator(INDICATOR_BY_ID.macd, d, { fast: 12, slow: 26, signal: 9 }, { skipIdle: false, isIntraday: false });
    expect(a.macd.at(-1)!.value).toBeCloseTo(b.macd.at(-1)!.value!, 9);
  });
  it('oscillateurs = panneau inférieur ; pas des barres en jours', () => {
    expect(OSCILLATOR_IDS).toContain('rsi');
    expect(OSCILLATOR_IDS).not.toContain('ma20');
    expect(medianBarDays(trend(10).map(b => b.time))).toBe(1);
  });
});
