// Offres : durée des périodes, changements de formule, limites, quota SIMBA et mode observation.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  prisma: {
    subscription: { findMany: vi.fn() },
    planObservation: { upsert: vi.fn() },
    simbaQuotaUsage: { findUnique: vi.fn(), upsert: vi.fn() },
    priceAlert: { count: vi.fn() },
    watchlistItem: { findMany: vi.fn() },
  },
}));
vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { PLANS, getSubscriptionOffer } from '../../config/plans';
import { invalidatePlan, planPurchase, resolveCurrentPlan, shiftAfterRefund, stableId, type SubscriptionPeriod } from '../subscription.service';
import { checkPlan, roomFor } from '../entitlements.service';
import { quotaWindow, recordSimbaAnswer } from '../simbaQuota.service';
import { planActiveAlert, planSimbaQuestion, planWatchlistStock } from '../../middlewares/plan.middleware';
import { parseActiveConf } from '../pawapayOperators.service';

const DAY = 86_400_000;
const NOW = new Date('2026-12-20T12:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY);
const period = (p: Partial<SubscriptionPeriod>): SubscriptionPeriod =>
  ({ id: 'a', plan: 'investisseur', status: 'active', startsAt: at(-15), endsAt: at(15), paidAmount: 5800, ...p });
const INV = { plan: 'investisseur' as const, days: 30, price: 5800 };
const PRO = { plan: 'pro' as const, days: 30, price: 12900 };

describe('grille', () => {
  it('annuel = 10 mois payés', () => {
    for (const id of ['investisseur', 'pro'] as const) expect(PLANS[id].prices!.annuel).toBe(PLANS[id].prices!.mensuel * 10);
  });
  it('ne reconnaît que les quatre offres vendues', () => {
    expect(getSubscriptionOffer('pro-annuel')).toMatchObject({ plan: 'pro', days: 365, price: 129000 });
    for (const x of ['pro', 'free-mensuel', 'pro-annuel ', null, { $ne: 1 }]) expect(getSubscriptionOffer(x)).toBeNull();
  });
});

describe('achat', () => {
  it('premier achat : commence maintenant', () => {
    expect(planPurchase([], INV, NOW)).toMatchObject({ startsAt: NOW, endsAt: at(30), bonusDays: 0 });
  });
  it('renouvellement anticipé : s’ajoute à la suite', () => {
    expect(planPurchase([period({})], INV, NOW)).toMatchObject({ startsAt: at(15), endsAt: at(45), convertIds: [] });
  });
  it('passage à Pro : 15 jours Investisseur restants (2 900 F) → 7 jours Pro', () => {
    expect(planPurchase([period({})], PRO, NOW)).toEqual({ startsAt: NOW, endsAt: at(37), bonusDays: 7, convertIds: ['a'] });
  });
  it('un accès offert (non payé) ne se convertit pas en jours Pro', () => {
    expect(planPurchase([period({ paidAmount: 0 })], PRO, NOW)).toMatchObject({ bonusDays: 0, convertIds: [] });
  });
  it('Investisseur acheté pendant Pro : commence à la fin de Pro', () => {
    expect(planPurchase([period({ plan: 'pro', endsAt: at(10) })], INV, NOW)).toMatchObject({ startsAt: at(10), endsAt: at(40) });
  });
  it('période expirée : sans effet sur le nouvel achat', () => {
    expect(planPurchase([period({ endsAt: at(-1) })], INV, NOW).startsAt).toEqual(NOW);
  });
});

describe('formule en cours', () => {
  it('gratuit, actif, grâce de 3 jours, puis gratuit', () => {
    expect(resolveCurrentPlan([], NOW).plan).toBe('free');
    expect(resolveCurrentPlan([period({})], NOW)).toMatchObject({ plan: 'investisseur', inGrace: false });
    expect(resolveCurrentPlan([period({ endsAt: at(-2) })], NOW)).toMatchObject({ plan: 'investisseur', inGrace: true });
    expect(resolveCurrentPlan([period({ endsAt: at(-3) })], NOW).plan).toBe('free');
  });
  it('Pro terminé, Investisseur commencé : pas de jours Pro offerts par la grâce', () => {
    const list = [period({ plan: 'pro', endsAt: at(-1) }), period({ id: 'b', startsAt: at(-1), endsAt: at(29) })];
    expect(resolveCurrentPlan(list, NOW).plan).toBe('investisseur');
  });
  it('affiche la fin des renouvellements enchaînés ; ignore les périodes remboursées', () => {
    const next = period({ id: 'b', startsAt: at(15), endsAt: at(45) });
    expect(resolveCurrentPlan([period({}), next], NOW).endsAt).toEqual(at(45));
    expect(resolveCurrentPlan([period({ status: 'refunded' }), next], NOW).plan).toBe('free');
  });
  it('remboursement de la période en cours : la suivante avance sans trou', () => {
    const cur = period({});
    expect(shiftAfterRefund([cur, period({ id: 'b', startsAt: at(15), endsAt: at(45) })], cur, NOW)).toEqual([{ id: 'b', startsAt: NOW, endsAt: at(30) }]);
  });
});

describe('quota SIMBA', () => {
  it('gratuit : semaine du lundi au lundi (GMT)', () => {
    const free = { plan: 'free' as const, periodId: null, periodStart: null };
    expect(quotaWindow(free, new Date('2026-12-20T23:59:59Z'))).toEqual({ key: 'semaine:2026-12-14', resetsAt: new Date('2026-12-21T00:00:00Z') });
    expect(quotaWindow(free, new Date('2026-12-21T00:00:00Z')).key).toBe('semaine:2026-12-21');
  });
  it('annuel : réserve renouvelée tous les 30 jours', () => {
    const c = { plan: 'pro' as const, periodId: 'p', periodStart: at(-31) };
    expect(quotaWindow(c, NOW)).toEqual({ key: 'p:1', resetsAt: at(29) });
  });
  it('identifiant stable et valide pour MongoDB', () => {
    expect(stableId('x')).toBe(stableId('x'));
    expect(stableId('x')).toMatch(/^[0-9a-f]{24}$/);
  });
});

describe('contrôles', () => {
  const user = { id: 'u1', role: 'user' };
  const res = () => {
    const r: any = { statusCode: 200, writableEnded: false, once: vi.fn() };
    r.status = (c: number) => { r.statusCode = c; return r; };
    r.json = (b: unknown) => { r.body = b; r.writableEnded = true; return r; };
    return r;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    invalidatePlan('u1');
    h.prisma.subscription.findMany.mockResolvedValue([]);
    h.prisma.planObservation.upsert.mockResolvedValue({});
    h.prisma.simbaQuotaUsage.upsert.mockResolvedValue({});
  });
  afterEach(() => { delete process.env.PLANS_ENFORCED; });

  it('roomFor', () => {
    expect([roomFor(3, 2), roomFor(3, 3), roomFor(null, 9999)]).toEqual([true, false, true]);
  });

  it('appliquées par défaut ; observation avec PLANS_ENFORCED=false : laisse passer mais compte', async () => {
    expect(await checkPlan(user, 'alerts.active', (l) => roomFor(l.activeAlerts, 3))).toMatchObject({ code: 'PLAN_REQUIRED' });
    h.prisma.planObservation.upsert.mockClear();
    process.env.PLANS_ENFORCED = 'false';
    expect(await checkPlan(user, 'alerts.active', (l) => roomFor(l.activeAlerts, 3))).toBeNull();
    expect(h.prisma.planObservation.upsert).toHaveBeenCalledTimes(1);
  });

  it('appliqué : refuse et nomme la formule requise ; l’admin passe toujours', async () => {
    process.env.PLANS_ENFORCED = 'true';
    expect(await checkPlan(user, 'alerts.active', (l) => roomFor(l.activeAlerts, 3))).toMatchObject({ code: 'PLAN_REQUIRED', currentPlan: 'free', requiredPlan: 'investisseur' });
    expect(await checkPlan({ id: 'a', role: 'admin' }, 'alerts.active', () => false)).toBeNull();
  });

  it('panne de la base : l’accès n’est pas coupé', async () => {
    process.env.PLANS_ENFORCED = 'true';
    h.prisma.subscription.findMany.mockRejectedValue(new Error('down'));
    expect(await checkPlan(user, 'alerts.active', () => false)).toBeNull();
  });

  it('watchlist : 4e titre refusé, titre déjà suivi accepté', async () => {
    process.env.PLANS_ENFORCED = 'true';
    h.prisma.watchlistItem.findMany.mockResolvedValue(['SNTS', 'SGBC', 'ETIT'].map((stock_ticker) => ({ stock_ticker })));
    const next = vi.fn(); const r = res();
    await planWatchlistStock({ user, body: { stockTicker: 'bicc' } } as any, r, next);
    expect(r.statusCode).toBe(403); expect(next).not.toHaveBeenCalled();
    await planWatchlistStock({ user, body: { stockTicker: 'snts' } } as any, res(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('alertes : mettre en pause reste toujours possible', async () => {
    process.env.PLANS_ENFORCED = 'true';
    h.prisma.priceAlert.count.mockResolvedValue(10);
    const next = vi.fn();
    await planActiveAlert({ user, method: 'PATCH', params: { id: 'x' }, body: { isActive: false } } as any, res(), next);
    expect(next).toHaveBeenCalledTimes(1);
    const r = res();
    await planActiveAlert({ user, method: 'PATCH', params: { id: 'x' }, body: { isActive: true } } as any, r, next);
    expect(r.statusCode).toBe(403);
  });

  it('SIMBA gratuit : 2 questions par semaine, y compris envoyées en même temps', async () => {
    process.env.PLANS_ENFORCED = 'true';
    h.prisma.simbaQuotaUsage.findUnique.mockResolvedValue(null);
    const rs = [res(), res(), res()]; const next = vi.fn();
    await Promise.all(rs.map((r) => planSimbaQuestion({ user } as any, r, next)));
    expect(next).toHaveBeenCalledTimes(2);
    expect(rs.filter((r) => r.statusCode === 403)).toHaveLength(1);
  });

  it('SIMBA payant : bloqué quand la réserve de tokens est vide, Pro proposé', async () => {
    process.env.PLANS_ENFORCED = 'true';
    invalidatePlan('u2');
    const u = { id: 'u2' };
    h.prisma.subscription.findMany.mockResolvedValue([period({ startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY) })]);
    h.prisma.simbaQuotaUsage.findUnique.mockResolvedValue({ questions: 80, tokens: 299_999 });
    const next = vi.fn();
    await planSimbaQuestion({ user: u } as any, res(), next);
    expect(next).toHaveBeenCalledTimes(1);
    h.prisma.simbaQuotaUsage.findUnique.mockResolvedValue({ questions: 100, tokens: 300_000 });
    const r = res();
    await planSimbaQuestion({ user: u } as any, r, next);
    expect(r.body).toMatchObject({ code: 'PLAN_REQUIRED', currentPlan: 'investisseur', requiredPlan: 'pro' });
  });

  it('la consommation ne fait jamais échouer une réponse', async () => {
    h.prisma.simbaQuotaUsage.upsert.mockRejectedValue(new Error('down'));
    await expect(recordSimbaAnswer('u1', 2800)).resolves.toBeUndefined();
  });
});

it('configuration PawaPay : mode de validation par opérateur', () => {
  const dep = (provider: string, d: object) => ({ provider, currencies: [{ currency: 'XOF', operationTypes: { DEPOSIT: { status: 'OPERATIONAL', ...d } } }] });
  const ops = parseActiveConf({ countries: [{ country: 'CIV', providers: [
    dep('ORANGE_CIV', { authType: 'PROVIDER_AUTH', pinPrompt: 'MANUAL', pinPromptInstructions: { channels: [{ type: 'USSD', instructions: { fr: [{ text: 'Composez #120#' }] } }] } }),
    dep('WAVE_CIV', { authType: 'REDIRECT_AUTH' }),
    dep('MTN_MOMO_BEN', { authType: 'PROVIDER_AUTH', pinPrompt: 'AUTOMATIC' }),
    dep('MOOV_CIV', { status: 'CLOSED' }),
  ] }] });
  expect(Object.fromEntries(ops)).toEqual({
    ORANGE_CIV: { mode: 'manual', steps: ['Composez #120#'] }, WAVE_CIV: { mode: 'redirect', steps: [] }, MTN_MOMO_BEN: { mode: 'prompt', steps: [] },
  });
  expect(parseActiveConf(null).size).toBe(0);
});
