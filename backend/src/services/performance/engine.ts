// Performance d'un portefeuille face au BRVM Composite, et dividendes. Fonctions pures : aucune I/O.
//
// Les deux courbes partent de 100 le jour du premier mouvement. La performance est pondérée par le
// temps : un apport ou un retrait ne la fait ni monter ni baisser, seul le choix des titres compte.
// Le Composite est un indice de cours (sans dividendes) : on lui compare une performance sans dividendes.

import type { LedgerTx } from '../real-portfolio/types';

export interface DailyValue { date: string; value: number }
export interface PerfPoint { date: string; portfolio: number; composite: number | null }
export interface PerfPeriod { key: string; label: string; portfolio: number | null; composite: number | null; gap: number | null }

export interface DividendRef {
  ticker: string;
  fiscalYear: number | null;
  exDate: string;
  paymentDate: string | null;
  /** Net par action, dans la même base que les quantités */
  amount: number;
}
export interface DividendLine extends DividendRef { quantity: number; total: number }
export interface ExpectedDividend {
  ticker: string; quantity: number;
  /** Net par action détaché sur les douze derniers mois */
  lastAmount: number;
  lastExDate: string; estimate: number;
  /** Mois probable (YYYY-MM) */
  around: string;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** Dernière valeur connue à `date` dans une série triée ; null avant le premier point. */
export function valueAt(series: DailyValue[], date: string): number | null {
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found >= 0 ? series[found].value : null;
}

/** Indice d'une valeur totale sans apport extérieur (portefeuille simulé : espèces + titres). */
export function indexFromTotal(values: DailyValue[]): DailyValue[] {
  const base = values[0]?.value ?? 0;
  if (!(base > 0)) return [];
  return values.map(v => ({ date: v.date, value: (v.value / base) * 100 }));
}

/**
 * Indice pondéré par le temps d'une poche de titres alimentée par des achats et des ventes.
 * Rendement du jour = (valeur + ventes) ÷ (valeur de la veille + achats).
 * Une ligne d'ouverture (position importée au PRU) entre à sa valeur de marché du jour : la
 * plus-value acquise avant l'import ne compte pas comme une performance réalisée en un jour.
 */
export function indexFromFlows(values: DailyValue[], txs: LedgerTx[], marketPrice: (ticker: string, date: string) => number | null): DailyValue[] {
  const flows = new Map<string, { in: number; out: number }>();
  for (const t of txs) {
    const f = flows.get(t.date) ?? { in: 0, out: 0 };
    if (t.side === 'SELL') f.out += t.quantity * t.price - t.fees;
    else if (t.side === 'OPENING') f.in += t.quantity * (marketPrice(t.ticker, t.date) ?? t.price);
    else f.in += t.quantity * t.price + t.fees;
    flows.set(t.date, f);
  }
  const out: DailyValue[] = [];
  let level = 100, previous = 0;
  for (const { date, value } of values) {
    const f = flows.get(date) ?? { in: 0, out: 0 };
    const engaged = previous + f.in;
    if (engaged > 0) level *= Math.max(0, value + f.out) / engaged;
    out.push({ date, value: level });
    previous = value;
  }
  return out;
}

/** Superpose l'indice du portefeuille et le Composite (base 100 au premier jour). */
export function compare(index: DailyValue[], composite: DailyValue[]): PerfPoint[] {
  if (index.length === 0) return [];
  const base = valueAt(composite, index[0].date);
  return index.map(p => {
    const c = base ? valueAt(composite, p.date) : null;
    return { date: p.date, portfolio: round(p.value), composite: c !== null && base ? round((c / base) * 100) : null };
  });
}

/** La même date `months` mois plus tôt, ramenée au dernier jour du mois s'il est plus court. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** Rendements par période. null quand le portefeuille est plus récent que la période. */
export function periods(points: PerfPoint[]): PerfPeriod[] {
  if (points.length < 2) return [];
  const last = points[points.length - 1];
  const portfolio = points.map(p => ({ date: p.date, value: p.portfolio }));
  const composite = points.filter(p => p.composite !== null).map(p => ({ date: p.date, value: p.composite as number }));
  const since = (key: string, label: string, from: string): PerfPeriod => {
    if (from < points[0].date) return { key, label, portfolio: null, composite: null, gap: null };
    // « Depuis le début » se lit depuis 100 : le premier jour compte déjà un mouvement
    const a = key === 'all' ? 100 : valueAt(portfolio, from), c = key === 'all' ? 100 : valueAt(composite, from);
    const p = a ? round((last.portfolio / a - 1) * 100, 2) : null;
    const b = c && last.composite !== null ? round((last.composite / c - 1) * 100, 2) : null;
    return { key, label, portfolio: p, composite: b, gap: p !== null && b !== null ? round(p - b, 2) : null };
  };
  const year = Number(last.date.slice(0, 4));
  return [
    since('1m', '1 mois', monthsBefore(last.date, 1)),
    since('3m', '3 mois', monthsBefore(last.date, 3)),
    since('ytd', `Depuis le 1er janvier ${year}`, `${year - 1}-12-31`),
    since('12m', '12 mois', monthsBefore(last.date, 12)),
    since('all', 'Depuis le début', points[0].date),
  ];
}

/** Les titres détenus la veille du détachement donnent droit au dividende. */
export function dividendsOn(refs: DividendRef[], heldBefore: (ticker: string, exDate: string) => number, today: string) {
  const received: DividendLine[] = [], pending: DividendLine[] = [];
  for (const d of refs) {
    const quantity = heldBefore(d.ticker, d.exDate);
    if (!(quantity > 0) || !(d.amount > 0)) continue;
    const paid = d.exDate <= today && (d.paymentDate ?? d.exDate) <= today;
    (paid ? received : pending).push({ ...d, quantity, total: quantity * d.amount });
  }
  received.sort((a, b) => b.exDate.localeCompare(a.exDate));
  pending.sort((a, b) => a.exDate.localeCompare(b.exDate));
  return { received, pending };
}

/**
 * Estimation des douze prochains mois : chaque ligne détenue reverse ce qu'elle a détaché sur les
 * douze derniers mois. Rien pour un titre qui n'a rien versé depuis un an, ni pour un dividende déjà annoncé.
 */
export function expectedDividends(refs: DividendRef[], held: Map<string, number>, pending: DividendLine[], today: string): ExpectedDividend[] {
  const yearAgo = monthsBefore(today, 12);
  const announced = new Set(pending.map(p => p.ticker));
  const out: ExpectedDividend[] = [];
  for (const [ticker, quantity] of held) {
    const list = refs.filter(d => d.ticker === ticker && d.exDate > yearAgo && d.exDate <= today && d.amount > 0);
    if (!(quantity > 0) || !list.length || announced.has(ticker)) continue;
    const lastAmount = list.reduce((s, d) => s + d.amount, 0);
    const lastExDate = list.reduce((m, d) => (d.exDate > m ? d.exDate : m), '');
    out.push({ ticker, quantity, lastAmount, lastExDate, estimate: quantity * lastAmount, around: `${Number(lastExDate.slice(0, 4)) + 1}-${lastExDate.slice(5, 7)}` });
  }
  return out.sort((a, b) => b.estimate - a.estimate);
}
