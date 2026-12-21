// Dépassements de formule : rien n'est supprimé, les plus anciens restent actifs, le reste est en pause.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  prisma: {
    subscription: { findMany: vi.fn() },
    planObservation: { upsert: vi.fn() },
    user: { findUnique: vi.fn() },
    watchlistItem: { findMany: vi.fn() },
    priceAlert: { findMany: vi.fn() },
    portfolio: { findMany: vi.fn() },
    realPortfolio: { findMany: vi.fn() },
  },
}));
vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/prisma', () => ({ default: h.prisma }));
vi.mock('../../config/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { invalidatePlan } from '../subscription.service';
import {
  alertsWithinPlan, pausedAlertIds, portfolioIncluded, simulatedPortfolioOrder, splitAtLimit, watchlistAllowance,
} from '../planAllowance.service';
import { planSimulatedOrder } from '../../middlewares/plan.middleware';

const DAY = 86_400_000;
const NOW = Date.now();
const paid = (plan: 'investisseur' | 'pro') =>
  [{ id: 's', plan, status: 'active', startsAt: new Date(NOW - DAY), endsAt: new Date(NOW + 10 * DAY), paidAmount: 1 }];
const alert = (id: string, userId: string, ageDays: number, metric = 'price') =>
  ({ id, userId, created_at: new Date(NOW - ageDays * DAY), conditions: [{ metric }], user: { id: userId, role: 'user' } });
const res = () => { const r: any = { statusCode: 200 }; r.status = (c: number) => { r.statusCode = c; return r; }; r.json = (b: unknown) => { r.body = b; return r; }; return r; };

beforeEach(() => {
  vi.clearAllMocks();
  for (const id of ['u1', 'u2', 'u3', 'adm']) invalidatePlan(id);
  h.prisma.subscription.findMany.mockResolvedValue([]);
  h.prisma.planObservation.upsert.mockResolvedValue({});
  h.prisma.user.findUnique.mockImplementation(async ({ where }: any) => ({ id: where.id, role: where.id === 'adm' ? 'admin' : 'user' }));
});
afterEach(() => { delete process.env.PLANS_ENFORCED; });

describe('splitAtLimit', () => {
  it('garde les premiers, met le reste en pause, sans limite garde tout', () => {
    expect(splitAtLimit([1, 2, 3, 4, 5], 3)).toEqual({ kept: [1, 2, 3], paused: [4, 5] });
    expect(splitAtLimit([1, 2], 3)).toEqual({ kept: [1, 2], paused: [] });
    expect(splitAtLimit([1, 2, 3, 4], null)).toEqual({ kept: [1, 2, 3, 4], paused: [] });
    expect([portfolioIncluded(0, 1), portfolioIncluded(1, 1), portfolioIncluded(5, null), portfolioIncluded(-1, 1)]).toEqual([true, false, true, true]);
  });
});

describe('watchlist', () => {
  it('Gratuit : les 3 titres suivis depuis le plus longtemps restent, les autres sont en pause', async () => {
    h.prisma.watchlistItem.findMany.mockResolvedValue(['SNTS', 'ORAC', 'SGBC', 'ETIT', 'BICC'].map((stock_ticker) => ({ stock_ticker })));
    const a = await watchlistAllowance('u1');
    expect([...a.kept]).toEqual(['SNTS', 'ORAC', 'SGBC']);
    expect(a.paused).toEqual(['ETIT', 'BICC']);
    expect(h.prisma.watchlistItem.findMany.mock.calls[0][0].orderBy).toEqual([{ created_at: 'asc' }, { id: 'asc' }]);
  });
  it('abonné ou admin : rien en pause', async () => {
    h.prisma.watchlistItem.findMany.mockResolvedValue(['A', 'B', 'C', 'D'].map((stock_ticker) => ({ stock_ticker })));
    h.prisma.subscription.findMany.mockResolvedValueOnce(paid('investisseur'));
    expect((await watchlistAllowance('u2')).paused).toEqual([]);
    expect((await watchlistAllowance('adm')).paused).toEqual([]);
  });
  it('mode observation (PLANS_ENFORCED=false) : rien en pause', async () => {
    process.env.PLANS_ENFORCED = 'false';
    h.prisma.watchlistItem.findMany.mockResolvedValue(['A', 'B', 'C', 'D'].map((stock_ticker) => ({ stock_ticker })));
    expect((await watchlistAllowance('u1')).paused).toEqual([]);
  });
});

describe('alertes', () => {
  it('par compte, seules les plus anciennes dans la limite se déclenchent', async () => {
    const free = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id, i) => alert(id, 'u1', 10 - i));
    const kept = await alertsWithinPlan([...free].reverse());
    expect(kept.map((a) => a.id).sort()).toEqual(['a1', 'a2', 'a3']);
  });
  it('une alerte Pro (score, résultats) ne se déclenche pas hors Pro, même dans la limite', async () => {
    expect((await alertsWithinPlan([alert('s', 'u1', 2, 'simba_change'), alert('r', 'u1', 1, 'results'), alert('p', 'u1', 0)])).map((a) => a.id)).toEqual(['p']);
    h.prisma.subscription.findMany.mockResolvedValueOnce(paid('pro'));
    expect((await alertsWithinPlan([alert('s', 'u3', 2, 'simba_change'), alert('r', 'u3', 1, 'results')])).map((a) => a.id)).toEqual(['s', 'r']);
  });
  it('liste du compte : les alertes en trop sont marquées en pause', async () => {
    h.prisma.priceAlert.findMany.mockResolvedValue(['a1', 'a2', 'a3', 'a4'].map((id, i) => alert(id, 'u1', 10 - i)));
    expect([...await pausedAlertIds({ id: 'u1' })]).toEqual(['a4']);
  });
});

describe('portefeuilles', () => {
  it('ordre : le principal d’abord, puis les autres du plus ancien au plus récent ; Concours exclu', async () => {
    h.prisma.portfolio.findMany.mockResolvedValue([
      { id: 'x1', wallet_type: 'EXTRA' }, { id: 'main', wallet_type: 'SANDBOX' }, { id: 'x2', wallet_type: 'EXTRA' },
    ]);
    expect(await simulatedPortfolioOrder('u1')).toEqual(['main', 'x1', 'x2']);
  });
  it('Gratuit après un abonnement : ordre refusé hors du principal, accepté sur le principal', async () => {
    h.prisma.portfolio.findMany.mockResolvedValue([{ id: 'main', wallet_type: 'SANDBOX' }, { id: 'x1', wallet_type: 'EXTRA' }]);
    const user = { id: 'u1', role: 'user' };
    const r1 = res(); const n1 = vi.fn();
    await planSimulatedOrder({ user, body: { portfolio_id: 'x1' } } as any, r1, n1);
    expect(r1.statusCode).toBe(403);
    expect(n1).not.toHaveBeenCalled();
    const n2 = vi.fn();
    await planSimulatedOrder({ user, body: { portfolio_id: 'main' } } as any, res(), n2);
    await planSimulatedOrder({ user, body: {} } as any, res(), n2);
    expect(n2).toHaveBeenCalledTimes(2);
  });
});
