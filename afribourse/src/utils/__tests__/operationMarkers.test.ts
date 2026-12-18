import { describe, it, expect } from 'vitest';
import { buildOperationMarkers, operationLabel, describeOperation } from '../operationMarkers';
import type { StockSplit } from '../../services/stockApi';

const slbc: StockSplit = { ex_date: '2024-09-30', ratio: 10, type: 'SPLIT', parity: '10 pour 1' };
const boas: StockSplit = { ex_date: '2024-08-29', ratio: 1.5, type: 'BONUS', parity: '1 nouvelle pour 2 anciennes' };
const safc: StockSplit = { ex_date: '2026-04-24', ratio: 1.415, type: 'RIGHTS', parity: '6 nouvelles pour 13 anciennes à 400 FCFA (DPS)' };

describe('operationLabel', () => {
  it('fractionnement, attribution, DPS', () => {
    expect(operationLabel(slbc)).toBe('Fract. 10:1');
    expect(operationLabel(boas)).toBe('+1:2');
    expect(operationLabel(safc)).toBe('DPS');
  });
  it('ancienne opération sans type ni parité : fractionnement', () => {
    expect(operationLabel({ ex_date: '2026-10-26', ratio: 10 })).toBe('Fract. 10:1');
  });
});

describe('describeOperation', () => {
  it('vue Ajusté', () => {
    expect(describeOperation(slbc, true)).toBe('Fractionnement 10 pour 1 le 30/09/2024 : cours antérieurs divisés par 10 pour rester comparables');
  });
  it('vue Brut', () => {
    expect(describeOperation(boas, false)).toBe("Attribution gratuite 1 nouvelle pour 2 anciennes le 29/08/2024 : le cours baisse mécaniquement (÷1,5) sans perte pour l'actionnaire");
  });
});

describe('buildOperationMarkers', () => {
  it('repère au-dessus de la séance de l’opération', () => {
    const { markers, byBar } = buildOperationMarkers([slbc], ['2024-09-27', '2024-09-30', '2024-10-01'], 'daily');
    expect(markers).toEqual([expect.objectContaining({ time: '2024-09-30', position: 'aboveBar', text: 'Fract. 10:1' })]);
    expect(byBar.get('2024-09-30')).toHaveLength(1);
  });
  it('vue mensuelle : deux opérations du même mois sur un repère', () => {
    const a: StockSplit = { ex_date: '2017-10-31', ratio: 10, type: 'SPLIT', parity: '10 pour 1' };
    const b: StockSplit = { ex_date: '2017-10-02', ratio: 2, type: 'BONUS', parity: '1 nouvelle pour 1 ancienne' };
    const { markers } = buildOperationMarkers([b, a], ['2017-09-01', '2017-10-01', '2017-11-01'], 'aggregated');
    expect(markers).toHaveLength(1);
    expect(markers[0].text).toBe('+1:1 · Fract. 10:1');
  });
});
