import { describe, it, expect } from 'vitest';
import {
  buildGannFan, buildPitchfork, buildRegressionChannel, buildPosition, linearRegression,
  summarizePosition, buildCompositeChildren, isComposite, anchorToolFor, anchorPointCount,
  type CompositeBar,
} from '../compositeTools';
import type { FibConverters } from '../fibonacciTools';

const DAY = 86400;
const conv: FibConverters = {
  priceToY: p => 1000 - p / 10,
  yToPrice: y => (1000 - y) * 10,
  timeToX: t => t / DAY,
  xToTime: x => x * DAY,
};

describe('éventail de Gann', () => {
  it('trace 9 rayons depuis le pivot, la pente 1×1 passe par le second point', () => {
    const a = { timestamp: 0, price: 1000 };
    const b = { timestamp: 10 * DAY, price: 1100 };
    const rays = buildGannFan(a, b);
    expect(rays).toHaveLength(9);
    rays.forEach(r => expect(r.points[0]).toEqual(a));
    const oneByOne = rays[4].points[1];
    expect(oneByOne).toEqual(b);
    // 1×2 : même durée, amplitude doublée ; 2×1 : même amplitude, durée doublée
    expect(rays[3].points[1]).toEqual({ timestamp: 10 * DAY, price: 1200 });
    expect(rays[5].points[1]).toEqual({ timestamp: 20 * DAY, price: 1100 });
  });
  it('ignore une ancre plate', () => {
    expect(buildGannFan({ timestamp: 0, price: 1 }, { timestamp: DAY, price: 1 })).toEqual([]);
  });
});

describe('fourchette d\'Andrews', () => {
  it('la médiane va du pivot au milieu des deux extrémités, les branches lui sont parallèles', () => {
    const a = { timestamp: 0, price: 100 };
    const b = { timestamp: 10 * DAY, price: 140 };
    const c = { timestamp: 20 * DAY, price: 120 };
    const [median, upper, lower, base] = buildPitchfork(a, b, c);
    expect(median.points[1]).toEqual({ timestamp: 15 * DAY, price: 130 });
    const slope = (pts: { timestamp: number; price: number }[]) => (pts[1].price - pts[0].price) / (pts[1].timestamp - pts[0].timestamp);
    expect(slope(upper.points)).toBeCloseTo(slope(median.points), 12);
    expect(slope(lower.points)).toBeCloseTo(slope(median.points), 12);
    expect(upper.points[0]).toEqual(b);
    expect(lower.points[0]).toEqual(c);
    expect(base.points).toEqual([b, c]);
  });
});

describe('canal de régression', () => {
  const bars: CompositeBar[] = Array.from({ length: 30 }, (_, i) => ({ timestamp: i * DAY, close: 1000 + 10 * i + (i % 2 ? 5 : -5) }));

  it('retrouve la pente des clôtures et l\'écart-type des résidus', () => {
    const reg = linearRegression(bars, 0, 29 * DAY)!;
    expect(reg.count).toBe(30);
    const slopePerBar = (reg.end.price - reg.start.price) / (reg.count - 1);
    expect(slopePerBar).toBeCloseTo(10, 0);
    expect(reg.sigma).toBeGreaterThan(4);
    expect(reg.sigma).toBeLessThan(6);
  });
  it('limite le calcul à la période choisie, quel que soit l\'ordre des clics', () => {
    expect(linearRegression(bars, 20 * DAY, 10 * DAY)!.count).toBe(11);
  });
  it('produit la droite centrale et les bandes à ± 2 écarts-types', () => {
    const [mid, up, down] = buildRegressionChannel({ timestamp: 0, price: 0 }, { timestamp: 29 * DAY, price: 0 }, bars);
    const reg = linearRegression(bars, 0, 29 * DAY)!;
    expect(up.points[0].price - mid.points[0].price).toBeCloseTo(2 * reg.sigma, 9);
    expect(mid.points[0].price - down.points[0].price).toBeCloseTo(2 * reg.sigma, 9);
  });
  it('refuse une période de moins de 3 séances', () => {
    expect(buildRegressionChannel({ timestamp: 0, price: 0 }, { timestamp: DAY, price: 0 }, bars)).toEqual([]);
  });
});

describe('position', () => {
  it('calcule le sens, les % et le ratio risque/rendement', () => {
    expect(summarizePosition(10000, 11000, 9500)).toEqual({ side: 'long', rewardPct: 10, riskPct: -5, ratio: 2 });
    const short = summarizePosition(10000, 9000, 10500);
    expect(short.side).toBe('short');
    expect(short.ratio).toBe(2);
    expect(summarizePosition(100, 120, 100).ratio).toBeNull();
  });
  it('dessine une zone de gain, une zone de perte et des étiquettes lisibles', () => {
    const children = buildPosition({ timestamp: 0, price: 10000 }, { timestamp: 10 * DAY, price: 11000 }, { timestamp: 5 * DAY, price: 9500 });
    const rects = children.filter(c => c.toolType === 'Rectangle');
    expect(rects).toHaveLength(2);
    expect(rects[0].points[1]).toEqual({ timestamp: 10 * DAY, price: 11000 });
    const labels = children.filter(c => c.toolType === 'Text').map(c => (c.options.text as { value: string }).value);
    expect(labels.join(' | ')).toContain('+10,00 %');
    expect(labels.join(' | ')).toContain('−5,00 %');
    expect(labels.join(' | ')).toContain('R/R 2,00');
  });
  it('donne une largeur minimale quand les trois clics sont sur la même date', () => {
    const pts = [{ timestamp: 5 * DAY, price: 100 }, { timestamp: 5 * DAY, price: 110 }, { timestamp: 5 * DAY, price: 95 }];
    const children = buildCompositeChildren('Position', pts, { conv, bars: [] });
    expect(children.length).toBeGreaterThan(0);
    expect(children[0].points[1].timestamp).toBeGreaterThan(5 * DAY);
  });
});

describe('aiguillage', () => {
  it('reconnaît les composites et leur ancre', () => {
    expect(isComposite('Pitchfork')).toBe(true);
    expect(isComposite('FibFan')).toBe(true);
    expect(isComposite('TrendLine')).toBe(false);
    expect(anchorToolFor('Position')).toBe('Triangle');
    expect(anchorPointCount('GannFan')).toBe(2);
  });
  it('les arcs de Fibonacci n\'ont plus de pointe de flèche', () => {
    const arcs = buildCompositeChildren('FibArcs', [{ timestamp: 0, price: 1000 }, { timestamp: 10 * DAY, price: 1200 }], { conv, bars: [] });
    expect(arcs.length).toBeGreaterThan(0);
    arcs.forEach(a => expect((a.options.line as { end: unknown }).end).toEqual({ left: 0, right: 0 }));
  });
});
