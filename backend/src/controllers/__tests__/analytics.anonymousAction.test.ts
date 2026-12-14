// POST /analytics/action : les visiteurs non connectés ne peuvent envoyer que les types
// autorisés (sondage de /news), enregistrés avec userId null ; le reste reste réservé aux comptes.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  prisma: { userActionTracking: { create: vi.fn(async (args: any) => ({ id: 'x', ...(args?.data ?? {}) })) } },
}));

vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log, default: log };
});

import { trackAction } from '../analytics.controller';

function call(body: any, user?: { id: string }) {
  const res: any = { statusCode: 200 };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn(() => res);
  return trackAction({ body, user } as any, res).then(() => res);
}

const base = { sessionId: 'sess-1', actionName: 'Sondage', pagePath: '/news', metadata: { tickers: ['SNTS'] } };

describe('trackAction — visiteurs anonymes', () => {
  beforeEach(() => h.prisma.userActionTracking.create.mockClear());

  it('enregistre un événement du sondage sans compte, avec userId null', async () => {
    const res = await call({ ...base, actionType: 'news_poll_viewed' });
    expect(res.statusCode).toBe(201);
    expect(h.prisma.userActionTracking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: null, sessionId: 'sess-1', action_type: 'news_poll_viewed' }),
    });
  });

  it('refuse les autres types d\'action sans compte', async () => {
    const res = await call({ ...base, actionType: 'search_stock' });
    expect(res.statusCode).toBe(401);
    expect(h.prisma.userActionTracking.create).not.toHaveBeenCalled();
  });

  it('refuse un événement anonyme sans sessionId ou trop volumineux', async () => {
    expect((await call({ ...base, sessionId: '', actionType: 'news_poll_viewed' })).statusCode).toBe(400);
    const big = { blob: 'x'.repeat(2500) };
    expect((await call({ ...base, metadata: big, actionType: 'news_poll_viewed' })).statusCode).toBe(400);
    expect(h.prisma.userActionTracking.create).not.toHaveBeenCalled();
  });

  it('accepte toujours n\'importe quel type pour un utilisateur connecté', async () => {
    const res = await call({ ...base, actionType: 'search_stock' }, { id: 'u1' });
    expect(res.statusCode).toBe(201);
    expect(h.prisma.userActionTracking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', action_type: 'search_stock' }),
    });
  });
});
