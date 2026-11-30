// backend/src/services/dividends.service.ts
// Dividendes datés d'un titre (CorporateAction type DIVIDEND), pour la fiche et les
// repères du graphique : A = annonce (publication de l'avis BRVM), D = détachement.
//
// Source : liste « Paiement de dividendes » de brvm.org, rapprochée avec les montants du
// site (scripts/dividends/). Montants NETS après IRVM, convention du site.

import prisma from '../config/prisma';
import { splitDivisorAt } from './splitAdjust.service';

export type DividendStatus = 'annonce' | 'detache' | 'verse';

export interface DividendEvent {
  fiscalYear: number | null;
  /** Publication de l'avis BRVM (repère « A ») ; null si inconnue */
  announceDate: string | null;
  /** Première séance ex-dividende (repère « D ») */
  exDate: string;
  paymentDate: string | null;
  /** Net par action après IRVM ; ajusté des fractionnements si demandé */
  amount: number | null;
  /** Brut par action avant IRVM, quand il est connu ; ajusté comme amount */
  grossAmount: number | null;
  /** Taux IRVM (%) appliqué pour passer du brut au net */
  taxRate: number | null;
  /** Diviseur de fractionnement appliqué aux montants (1 = montant tel que versé) */
  splitDivisor: number;
  status: DividendStatus;
  /** Montant rapproché avec les données du site (étape 3 du chantier dividendes) */
  verified: boolean;
  avisUrl: string | null;
}

interface DividendRow {
  fiscal_year: number | null;
  announce_date: Date | null;
  ex_date: Date;
  payment_date: Date | null;
  amount: number | null;
  gross_amount: number | null;
  tax_rate: number | null;
  verified: boolean;
  avis_url: string | null;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const round = (v: number) => Math.round(v * 10_000) / 10_000;

/** Statut à la date `today` (YYYY-MM-DD) : versé, détaché (en attente de paiement) ou annoncé */
export function dividendStatus(exDate: string, paymentDate: string | null, today: string): DividendStatus {
  if (paymentDate && paymentDate <= today) return 'verse';
  if (exDate <= today) return 'detache';
  return 'annonce';
}

/** Mise en forme d'une ligne CorporateAction (fonction pure, testée) */
export function toDividendEvent(row: DividendRow, divisor: number, today: string): DividendEvent {
  const exDate = day(row.ex_date)!;
  const paymentDate = day(row.payment_date);
  const adj = (v: number | null) => (v == null ? null : round(v / divisor));
  return {
    fiscalYear: row.fiscal_year,
    announceDate: day(row.announce_date),
    exDate,
    paymentDate,
    amount: adj(row.amount),
    grossAmount: adj(row.gross_amount),
    taxRate: row.tax_rate,
    splitDivisor: divisor,
    status: dividendStatus(exDate, paymentDate, today),
    verified: row.verified,
    avisUrl: row.avis_url,
  };
}

/**
 * Dividendes d'un titre, du plus ancien au plus récent.
 * adjusted=true : montants divisés par les fractionnements postérieurs au détachement,
 * pour rester comparables aux cours ajustés du graphique.
 */
export async function getDividendEvents(symbol: string, adjusted = true): Promise<DividendEvent[]> {
  const rows = await prisma.corporateAction.findMany({
    where: { stock_ticker: symbol, type: 'DIVIDEND' },
    orderBy: { ex_date: 'asc' },
    select: {
      fiscal_year: true, announce_date: true, ex_date: true, payment_date: true,
      amount: true, gross_amount: true, tax_rate: true, verified: true, avis_url: true,
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  return Promise.all(rows.map(async r =>
    toDividendEvent(r, adjusted ? await splitDivisorAt(symbol, r.ex_date) : 1, today)));
}
