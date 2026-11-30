import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/prisma', () => ({ default: {} }));

import { toResultPublication } from '../publications.service';

const base = {
  fiscal_year: 2026, period: 'S1', published_at: new Date('2026-07-24T00:00:00Z'),
  doc_type: 'RAPPORT_ACTIVITE', title: "SONATEL SN : Rapport d'activités - 1er semestre 2026",
  url: 'https://www.brvm.org/sites/default/files/20260724_-_rapport.pdf',
};

describe('toResultPublication', () => {
  it('période intermédiaire : repère = période, libellé long', () => {
    expect(toResultPublication(base)).toMatchObject({
      label: 'S1', periodLabel: '1er semestre 2026', publishedAt: '2026-07-24', fiscalYear: 2026,
    });
  });
  it('résultats annuels : repère « R »', () => {
    expect(toResultPublication({ ...base, period: 'ANNUEL', fiscal_year: 2025 }))
      .toMatchObject({ label: 'R', periodLabel: 'Résultats annuels 2025' });
  });
  it('4e trimestre des banques', () => {
    expect(toResultPublication({ ...base, period: 'T4' })).toMatchObject({ label: 'T4', periodLabel: '4e trimestre 2026' });
  });
});
