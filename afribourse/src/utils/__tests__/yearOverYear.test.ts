import { describe, it, expect } from 'vitest';
import { yearOverYear } from '../yearOverYear';

describe('yearOverYear', () => {
  it('hausse et baisse entre deux montants positifs', () => {
    expect(yearOverYear(110, 100)).toBeCloseTo(0.1);
    expect(yearOverYear(80, 100)).toBeCloseTo(-0.2);
  });
  it('non significatif avec une perte ou un zéro', () => {
    expect(yearOverYear(-50, -100)).toBe('ns');
    expect(yearOverYear(50, -100)).toBe('ns');
    expect(yearOverYear(-50, 100)).toBe('ns');
    expect(yearOverYear(50, 0)).toBe('ns');
  });
  it('donnée manquante : rien', () => {
    expect(yearOverYear(null, 100)).toBeNull();
    expect(yearOverYear(100, undefined)).toBeNull();
  });
});
