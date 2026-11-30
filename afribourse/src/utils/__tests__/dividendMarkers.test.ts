import { describe, it, expect } from 'vitest';
import { snapDateToBar, buildDividendMarkers, describeDividend } from '../dividendMarkers';
import type { DividendEvent } from '../../services/stockApi';

const daily = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21'];

const smb: DividendEvent = {
  fiscalYear: 2025, announceDate: '2026-09-04', exDate: '2026-09-17', paymentDate: '2026-09-18',
  amount: 704, grossAmount: 800, taxRate: 12, splitDivisor: 1, status: 'verse', verified: true, avisUrl: null,
};

describe('snapDateToBar — journalier', () => {
  it('date de séance : la bougie du jour', () => {
    expect(snapDateToBar('2026-09-17', daily, 'daily')).toBe('2026-09-17');
  });
  it('week-end ou férié : la séance suivante', () => {
    expect(snapDateToBar('2026-09-19', daily, 'daily')).toBe('2026-09-21');
  });
  it('hors des données (future, ou trou de plus de 7 jours) : pas de repère', () => {
    expect(snapDateToBar('2026-09-25', daily, 'daily')).toBeNull();
    expect(snapDateToBar('2026-08-01', daily, 'daily')).toBeNull();
  });
});

describe('snapDateToBar — agrégé', () => {
  const weeks = ['2026-09-07', '2026-09-14', '2026-09-21'];
  it('la semaine qui contient la date', () => {
    expect(snapDateToBar('2026-09-17', weeks, 'aggregated')).toBe('2026-09-14');
    expect(snapDateToBar('2026-09-21', weeks, 'aggregated')).toBe('2026-09-21');
  });
  it('avant la première période ou bien après la dernière : pas de repère', () => {
    expect(snapDateToBar('2026-09-01', weeks, 'aggregated')).toBeNull();
    expect(snapDateToBar('2026-11-02', weeks, 'aggregated')).toBeNull();
  });
  it('mensuel : le mois de la date', () => {
    expect(snapDateToBar('2026-09-17', ['2026-08-01', '2026-09-01', '2026-10-01'], 'aggregated')).toBe('2026-09-01');
  });
});

describe('snapDateToBar — intraday', () => {
  const t = (iso: string) => Date.parse(iso) / 1000;
  const bars = [t('2026-09-16T14:45:00Z'), t('2026-09-17T09:45:00Z'), t('2026-09-17T10:00:00Z')];
  it('première bougie du jour', () => {
    expect(snapDateToBar('2026-09-17', bars, 'intraday')).toBe(t('2026-09-17T09:45:00Z'));
  });
});

describe('buildDividendMarkers', () => {
  it('un repère A au-dessus et un repère D en dessous', () => {
    const { markers, byBar } = buildDividendMarkers([smb], ['2026-09-04', ...daily], 'daily');
    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({ time: '2026-09-04', text: 'A', position: 'aboveBar' });
    expect(markers[1]).toMatchObject({ time: '2026-09-17', text: 'D', position: 'belowBar' });
    expect(byBar.get('2026-09-17')?.[0].kind).toBe('ex');
  });
  it('une seule marque par sorte quand deux dividendes tombent sur la même bougie', () => {
    const other = { ...smb, fiscalYear: 2024, announceDate: null, exDate: '2026-09-15' };
    const { markers, byBar } = buildDividendMarkers([smb, other], ['2026-09-01'], 'aggregated');
    expect(markers.filter(m => m.text === 'D')).toHaveLength(1);
    expect(byBar.get('2026-09-01')).toHaveLength(3); // A + 2 D
  });
});

describe('describeDividend', () => {
  it('détachement : montant net, brut et paiement', () => {
    expect(describeDividend({ kind: 'ex', event: smb }))
      .toBe('Détachement du dividende (exercice 2025) le 17/09/2026 : 704 FCFA net (800 brut, IRVM 12 %) · versé le 18/09/2026');
  });
  it('annonce', () => {
    expect(describeDividend({ kind: 'announce', event: smb }))
      .toBe('Annonce du dividende (exercice 2025) le 04/09/2026 : 704 FCFA net (800 brut, IRVM 12 %) · détachement le 17/09/2026');
  });
});
