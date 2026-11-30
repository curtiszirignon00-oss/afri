import { describe, it, expect, vi } from 'vitest';

// Le service importe Prisma : on le neutralise, seules les fonctions pures sont testées
vi.mock('../../config/prisma', () => ({ default: {} }));
vi.mock('../splitAdjust.service', () => ({ splitDivisorAt: async () => 1 }));

import { dividendStatus, toDividendEvent } from '../dividends.service';

const row = {
  fiscal_year: 2025,
  announce_date: new Date('2026-04-17T00:00:00Z'),
  ex_date: new Date('2026-05-22T00:00:00Z'),
  payment_date: new Date('2026-05-26T00:00:00Z'),
  amount: 1740,
  gross_amount: null,
  tax_rate: null,
  verified: true,
  avis_url: 'https://www.brvm.org/sites/default/files/avis.pdf',
};

describe('dividendStatus', () => {
  it('annoncé avant le détachement', () => {
    expect(dividendStatus('2026-05-22', '2026-05-26', '2026-05-21')).toBe('annonce');
  });
  it('détaché le jour ex-dividende, tant que le paiement n’a pas eu lieu', () => {
    expect(dividendStatus('2026-05-22', '2026-05-26', '2026-05-22')).toBe('detache');
    expect(dividendStatus('2026-05-22', '2026-05-26', '2026-05-25')).toBe('detache');
  });
  it('versé à partir de la date de paiement', () => {
    expect(dividendStatus('2026-05-22', '2026-05-26', '2026-05-26')).toBe('verse');
  });
  it('sans date de paiement : détaché une fois l’ex-date passée', () => {
    expect(dividendStatus('2026-05-22', null, '2026-12-01')).toBe('detache');
  });
});

describe('toDividendEvent', () => {
  it('formate les dates en YYYY-MM-DD et garde le montant tel que versé sans fractionnement', () => {
    const e = toDividendEvent(row, 1, '2026-11-15');
    expect(e).toMatchObject({
      fiscalYear: 2025, announceDate: '2026-04-17', exDate: '2026-05-22', paymentDate: '2026-05-26',
      amount: 1740, splitDivisor: 1, status: 'verse', verified: true,
    });
  });
  it('divise les montants par le fractionnement postérieur (SNTS 1:10)', () => {
    const e = toDividendEvent({ ...row, gross_amount: 1933.3333 }, 10, '2026-11-15');
    expect(e.amount).toBe(174);
    expect(e.grossAmount).toBe(193.3333);
    expect(e.splitDivisor).toBe(10);
  });
  it('tolère une date d’annonce inconnue', () => {
    expect(toDividendEvent({ ...row, announce_date: null }, 1, '2026-11-15').announceDate).toBeNull();
  });
});
