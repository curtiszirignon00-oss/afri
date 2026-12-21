import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/prisma', () => ({ default: {} }));
import { classify, parseIssuerPage, selectNew, type FoundPublication } from '../publicationsImport.service';

const url = (file: string) => `https://www.brvm.org/sites/default/files/${file}`;

describe('classify', () => {
  it('une période infra-annuelle l’emporte sur « états financiers »', () => {
    expect(classify('Etats financiers au 30 juin 2026', url('20261015_etats.pdf'))).toMatchObject({ period: 'S1', fiscalYear: 2026, publishedAt: '2026-10-15', docType: 'ETATS_FINANCIERS' });
    expect(classify("Rapport d'activités - 3ème trimestre 2026", url('20261028_ra.pdf'))).toMatchObject({ period: 'T3', docType: 'RAPPORT_ACTIVITE' });
  });

  it('déduit l’exercice d’un rapport annuel paru l’année suivante', () => {
    expect(classify('Etats financiers approuvés', url('20260612_efa.pdf'))).toMatchObject({ period: 'ANNUEL', fiscalYear: 2025, docType: 'EF_CERTIFIES' });
  });

  it('recale une date antérieure à la fin de la période', () => {
    expect(classify('Etats financiers - Exercice 2025', url('20250430_ef.pdf'))).toMatchObject({ publishedAt: '2026-04-30', fiscalYear: 2025 });
  });

  it('ignore un document sans période ou sans date', () => {
    expect(classify('Avis de convocation', url('20260612_avis.pdf'))).toBeNull();
    expect(classify('Etats financiers 2025', url('etats-2025.pdf'))).toBeNull();
  });
});

describe('parseIssuerPage', () => {
  it('lit le titre et le lien de chaque ligne', () => {
    const html = `<div class="view-content"><table><tr><th>Titre</th></tr><tr>
      <td class="views-field-nothing"> Rapport d’activités
        3e trimestre 2026 </td><td class="views-field-field-fichier"><a href="/sites/default/files/20261030_snts.pdf">PDF</a></td></tr></table></div>`;
    expect(parseIssuerPage(html, 'SNTS')).toEqual([expect.objectContaining({ ticker: 'SNTS', period: 'T3', title: 'Rapport d’activités 3e trimestre 2026', url: url('20261030_snts.pdf') })]);
  });
});

describe('selectNew', () => {
  const doc = (publishedAt: string, period = 'T3'): FoundPublication => ({ ticker: 'SNTS', fiscalYear: 2026, period, publishedAt, docType: 'AUTRE', title: '', url: '', note: null });

  it('garde le premier document de la période, ignore le connu, l’ancien et le futur', () => {
    const picked = selectNew([doc('2026-11-20'), doc('2026-11-10'), doc('2026-11-12', 'S1'), doc('2026-05-02', 'T1'), doc('2027-01-01', 'T4')], new Set(['SNTS|2026|S1']), '2026-12-01');
    expect(picked.map((p) => [p.period, p.publishedAt])).toEqual([['T3', '2026-11-10']]);
  });
});
