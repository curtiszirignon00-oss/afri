import { describe, it, expect } from 'vitest';
import { buildPublicationMarkers, describePublication } from '../publicationMarkers';
import type { ResultPublication } from '../../services/stockApi';

const pub = (period: string, publishedAt: string, label = period): ResultPublication => ({
  fiscalYear: 2026, period, label, periodLabel: period === 'ANNUEL' ? 'Résultats annuels 2026' : '1er semestre 2026',
  publishedAt, docType: 'RAPPORT_ACTIVITE', title: '', url: '',
});

const daily = ['2026-07-23', '2026-07-24', '2026-07-27', '2026-10-29'];

describe('buildPublicationMarkers', () => {
  it('un repère violet au-dessus de la bougie de publication, texte = période', () => {
    const { markers } = buildPublicationMarkers([pub('S1', '2026-07-24')], daily, 'daily');
    expect(markers).toEqual([expect.objectContaining({ time: '2026-07-24', text: 'S1', position: 'aboveBar', shape: 'square' })]);
  });
  it('publication un samedi : séance suivante', () => {
    expect(buildPublicationMarkers([pub('S1', '2026-07-25')], daily, 'daily').markers[0].time).toBe('2026-07-27');
  });
  it('deux publications sur la même bougie (vue mensuelle) : un repère qui les nomme', () => {
    const { markers, byBar } = buildPublicationMarkers(
      [pub('ANNUEL', '2026-03-02', 'R'), pub('T4', '2026-03-20')], ['2026-02-01', '2026-03-01'], 'aggregated');
    expect(markers).toHaveLength(1);
    expect(markers[0].text).toBe('R·T4');
    expect(byBar.get('2026-03-01')).toHaveLength(2);
  });
  it('hors des données : pas de repère', () => {
    expect(buildPublicationMarkers([pub('S1', '2027-01-15')], daily, 'daily').markers).toHaveLength(0);
  });
});

describe('describePublication', () => {
  it('intermédiaire', () => {
    expect(describePublication(pub('S1', '2026-07-24'))).toBe("Résultats du 1er semestre 2026 publiés le 24/07/2026 (rapport d'activités)");
  });
  it('annuel', () => {
    expect(describePublication({ ...pub('ANNUEL', '2026-03-02', 'R'), docType: 'EF_PROVISOIRES' }))
      .toBe('Résultats annuels 2026 publiés le 02/03/2026 (états financiers provisoires)');
  });
});
