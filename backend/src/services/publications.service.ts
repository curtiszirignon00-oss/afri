// backend/src/services/publications.service.ts
// Publications de résultats d'un titre (FinancialPublication) : repères « résultats » du
// graphique. Une publication = le premier document déposé sur brvm.org pour une période
// (T1, S1, T3, T4, résultats annuels). Source : scripts/lister_publications_brvm.py.

import prisma from '../config/prisma';

export interface ResultPublication {
  fiscalYear: number;
  /** ANNUEL | T1 | S1 | T3 | T4 | T2 | S2 */
  period: string;
  /** Libellé court du repère : « R » pour les résultats annuels, sinon la période */
  label: string;
  /** Libellé long : « 1er semestre 2026 », « Résultats annuels 2025 » */
  periodLabel: string;
  publishedAt: string;
  docType: string;
  title: string;
  url: string;
}

interface PublicationRow {
  fiscal_year: number;
  period: string;
  published_at: Date;
  doc_type: string;
  title: string;
  url: string;
}

const PERIOD_LABELS: Record<string, string> = {
  T1: '1er trimestre', T2: '2e trimestre', S1: '1er semestre', T3: '3e trimestre',
  T4: '4e trimestre', S2: '2nd semestre', ANNUEL: 'Résultats annuels',
};

/** Mise en forme d'une ligne (fonction pure, testée) */
export function toResultPublication(row: PublicationRow): ResultPublication {
  const name = PERIOD_LABELS[row.period] ?? row.period;
  return {
    fiscalYear: row.fiscal_year,
    period: row.period,
    label: row.period === 'ANNUEL' ? 'R' : row.period,
    periodLabel: `${name} ${row.fiscal_year}`,
    publishedAt: row.published_at.toISOString().slice(0, 10),
    docType: row.doc_type,
    title: row.title,
    url: row.url,
  };
}

/** Publications de résultats d'un titre, de la plus ancienne à la plus récente */
export async function getResultPublications(symbol: string): Promise<ResultPublication[]> {
  const rows = await prisma.financialPublication.findMany({
    where: { stock_ticker: symbol },
    orderBy: { published_at: 'asc' },
    select: { fiscal_year: true, period: true, published_at: true, doc_type: true, title: true, url: true },
  });
  return rows.map(toResultPublication);
}
