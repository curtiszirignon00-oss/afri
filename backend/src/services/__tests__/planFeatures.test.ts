// Fonctions des formules payantes : règles pures, sans base.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/prisma', () => ({ default: {}, prisma: {} }));
vi.mock('../../config/database', () => ({ prisma: {}, default: {} }));
vi.mock('../email.service', () => ({ sendEmail: vi.fn() }));
import { boardFor } from '../gscore/gscoreAccess';
import { cleanOverrides, verdictOf } from '../valuationAuto.service';
import { customAmount, pickPortfolio } from '../portfolio.service.prisma';
import { reminderDue, reminderMail, renderNotice } from '../subscriptionNotices.service';
import { factsText, isEmpty, movers, portfolioWeek, renderEmail, weekChange, type WeeklyReport } from '../simbaWeekly/content';
import type { SubscriptionPeriod } from '../subscription.service';

describe('Score SIMBA selon la formule', () => {
  const row = (symbol: string, note: number, rank: number) => ({ symbol, note, rank, level: 'neutre', components: { fondamentaux: { ratios: { per: 8 } } }, reliability: { warnings: [] } });
  const board: any = { asOf: '2026-12-18', rows: [row('SNTS', 80, 1), row('BOAB', 60, 2)] };
  it('note seule : ni rang, ni composantes, ni ordre du classement', () => {
    const { rows } = boardFor(board, 'note');
    expect(rows.map((r) => r.symbol)).toEqual(['BOAB', 'SNTS']);
    expect(Object.keys(rows[0]).sort()).toEqual(['level', 'note', 'ratios', 'symbol']);
  });
  it('détail : composantes sans rang ; classement : tout', () => {
    expect(boardFor(board, 'detail').rows[0]).toMatchObject({ symbol: 'BOAB', components: expect.anything() });
    expect(boardFor(board, 'detail').rows[0]).not.toHaveProperty('rank');
    expect(boardFor(board, 'ranking').rows.map((r) => r.rank)).toEqual([1, 2]);
  });
});

describe('valorisation', () => {
  it('verdict à ±15 %', () => {
    expect([0.15, 0.14, -0.14, -0.15, null].map(verdictOf)).toEqual(['under', 'fair', 'fair', 'over', null]);
  });
  it('ne garde que les réglages connus et plausibles', () => {
    expect(cleanOverrides({ params: { erp: 0.06, gTerminal: 5, inconnu: 0.1, crp: '0.1' }, drivers: { payoutRatio: 0.5, __proto__: 1 }, multipleFactor: 9 }))
      .toEqual({ params: { erp: 0.06 }, drivers: { payoutRatio: 0.5 } });
    expect(cleanOverrides(null)).toEqual({ params: {}, drivers: {} });
  });
});

describe('portefeuilles simulés', () => {
  const all = [{ id: 'c', wallet_type: 'CONCOURS' }, { id: 'x', wallet_type: 'EXTRA' }, { id: 'm', wallet_type: 'SANDBOX' }];
  it('par défaut le principal ; un portefeuille ajouté seulement par identifiant ; jamais le concours', () => {
    expect(pickPortfolio(all)?.id).toBe('m');
    expect(pickPortfolio(all, undefined, 'x')?.id).toBe('x');
    expect(pickPortfolio(all, 'CONCOURS')?.id).toBe('c');
    expect(pickPortfolio(all, undefined, 'c')).toBeNull();
    expect(pickPortfolio(all, undefined, 'autre')).toBeNull();
  });
  it('montant de départ borné', () => {
    expect([10_000, 9_999, 1_000_000_001, 'abc'].map(customAmount)).toEqual([10_000, null, null, null]);
  });
});

const now = new Date('2026-12-20T08:00:00Z');
const period = (id: string, from: number, to: number, extra: Partial<SubscriptionPeriod> = {}): SubscriptionPeriod =>
  ({ id, plan: 'investisseur', status: 'active', startsAt: new Date(now.getTime() + from * 86_400_000), endsAt: new Date(now.getTime() + to * 86_400_000), paidAmount: 5800, ...extra });

describe('rappels d’échéance', () => {
  it('J-7, J-2, jour de la fin, puis plus rien après la grâce', () => {
    const at = (left: number) => reminderDue([period('a', left - 30, left)], now)?.kind ?? null;
    expect([8, 7, 3, 2, 0.5, 0, -2, -3].map(at)).toEqual([null, 'j7', 'j7', 'j2', 'j2', 'j0', 'j0', null]);
  });
  it('un renouvellement déjà payé ou une formule qui suit annule le rappel', () => {
    expect(reminderDue([period('a', -28, 2), period('b', 2, 32)], now)).toBeNull();
    expect(reminderDue([period('a', -28, 2, { plan: 'pro' }), period('b', 2, 32)], now)).toBeNull();
  });
  it('période remboursée ignorée ; une courte période offerte n’a que le rappel J-2', () => {
    expect(reminderDue([period('a', -28, 2, { status: 'refunded' })], now)).toBeNull();
    expect(reminderDue([period('a', 0, 6)], now)).toBeNull();
  });
  it('le message mène au paiement de la même formule et de la même durée', () => {
    const mail = reminderMail('j7', { ...period('a', -358, 7, { plan: 'pro' }), period: 'annuel' });
    expect(mail.action.path).toBe('/checkout?offre=pro-annuel');
    expect(mail.paragraphs[0]).toContain('129 000 FCFA');
    expect(renderNotice(mail, '<b>Awa</b>').html).toContain('&lt;b&gt;Awa');
  });
});

describe('rapport hebdomadaire', () => {
  const report: WeeklyReport = {
    from: '2026-12-11', to: '2026-12-18', compositePct: -0.5, commentary: null,
    portfolios: [{ id: 'a', name: 'Long <terme>', kind: 'real', totalValue: 1_000_000, weekPct: 1.2, lines: [{ ticker: 'SNTS', name: 'SONATEL', weight: 60, weekPct: 2 }, { ticker: 'ORAC', name: 'ORANGE CI', weight: 40, weekPct: null }, { ticker: 'SGBC', name: 'SGCI', weight: 10, weekPct: -3 }] }],
    scores: [], results: [], dividends: [],
  };
  it('variation entre deux dates ; nulle si la série est plus récente que la semaine', () => {
    const s = [{ date: '2026-12-10', value: 100 }, { date: '2026-12-18', value: 110 }];
    expect(weekChange(s, '2026-12-11', '2026-12-18')).toBeCloseTo(10);
    expect(weekChange(s.slice(1), '2026-12-11', '2026-12-18')).toBeNull();
    expect(portfolioWeek([{ date: '2026-12-11', portfolio: 200, composite: null }, { date: '2026-12-17', portfolio: 190, composite: null }], '2026-12-11', '2026-12-18')).toBeCloseTo(-5);
  });
  it('classe les mouvements par ampleur et ignore les titres sans cotation', () => {
    expect(movers(report.portfolios[0].lines).map((l) => l.ticker)).toEqual(['SGBC', 'SNTS']);
  });
  it('les noms saisis par l’abonné sont échappés ; N/D plutôt qu’un zéro inventé', () => {
    expect(renderEmail(report, null, 'https://x').html).toContain('Long &lt;terme&gt;');
    expect(factsText(report)).toContain('ORAC (ORANGE CI) : poids 40,0 %, semaine N/D');
  });
  it('rien à dire : rapport vide', () => {
    expect(isEmpty({ ...report, portfolios: [] })).toBe(true);
    expect(isEmpty(report)).toBe(false);
  });
});
