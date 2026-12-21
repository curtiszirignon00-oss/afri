// Notes de recherche : qui lit quoi, à partir de quand, et ce qui sort réellement du serveur.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  prisma: {
    subscription: { findMany: vi.fn() },
    payment: { findMany: vi.fn() },
    newsArticle: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    notification: { createMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
  email: vi.fn(),
  push: vi.fn(),
}));
vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/prisma', () => ({ default: h.prisma }));
vi.mock('../../config/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../cache.service', () => ({ cacheGet: vi.fn().mockResolvedValue(null), cacheSet: vi.fn() }));
vi.mock('../article-email.service', () => ({ broadcastNewArticleEmail: h.email }));
vi.mock('../news-interest.service', () => ({ notifyInterestedUsers: vi.fn().mockResolvedValue(0) }));
vi.mock('../push-notification.service', () => ({ sendPushToUsers: h.push }));

import { getNewsBySlug, getRecentNews, getRecentNewsLight } from '../news.service.prisma';
import { canRead, noteForSale, noteIdFromOffer, noteOfferId, noteWindow } from '../researchNotes.service';
import { announceDueNotes } from '../researchNotesAnnounce.service';
import { invalidatePlan } from '../subscription.service';

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR);
const ID = 'a'.repeat(24);
const SECRET = 'objectif de cours confidentiel';
const note = (o: Record<string, unknown> = {}) => ({
  id: ID, title: 'SONATEL', slug: 'sonatel', summary: 'Résumé public', content: `<p>${SECRET}</p>`, rich_content: null,
  tickers: ['SNTS'], category: 'note-recherche', published_at: inHours(-1), ...o,
});
const planOf = (plan: string | null) => h.prisma.subscription.findMany.mockResolvedValue(
  plan ? [{ id: 's', plan, status: 'active', startsAt: inHours(-24), endsAt: inHours(240), paidAmount: 1 }] : [],
);
const read = async (article: unknown, reader: { id: string; role?: string } | null) => {
  h.prisma.newsArticle.findFirst.mockResolvedValue(article);
  if (reader) invalidatePlan(reader.id);
  return getNewsBySlug('sonatel', reader);
};
const U = { id: 'u1' };

beforeEach(() => {
  vi.clearAllMocks();
  planOf(null);
  h.prisma.payment.findMany.mockResolvedValue([]);
  h.push.mockResolvedValue(0);
  h.email.mockResolvedValue({});
  process.env.SUBSCRIPTIONS_ON_SALE = 'true';
});
afterEach(() => { delete process.env.SUBSCRIPTIONS_ON_SALE; });

describe('fenêtres d’ouverture', () => {
  it('programmée, puis Pro 48 h avant, puis publiée', () => {
    expect(noteWindow(inHours(49))).toBe('scheduled');
    expect(noteWindow(inHours(47))).toBe('early');
    expect(noteWindow(inHours(-1))).toBe('public');
    expect(noteWindow(null)).toBe('public');
  });
  it('un achat à l’unité n’ouvre pas l’accès anticipé', () => {
    expect(canRead('early', { researchNotes: 'unit', purchased: true, isAdmin: false })).toBe(false);
    expect(canRead('early', { researchNotes: 'included', purchased: false, isAdmin: false })).toBe(false);
    expect(canRead('early', { researchNotes: 'early', purchased: false, isAdmin: false })).toBe(true);
  });
});

describe('lecture d’une note', () => {
  it('visiteur et Gratuit : le texte ne sort pas du serveur', async () => {
    for (const reader of [null, U]) {
      const a = await read(note(), reader);
      expect(a!.note).toMatchObject({ locked: true, canBuy: true, unitPrice: 5000, offerId: `note-${ID}` });
      expect(JSON.stringify(a)).not.toContain(SECRET);
    }
  });
  it('Investisseur : lisible dès la publication, pas avant', async () => {
    planOf('investisseur');
    expect((await read(note(), U))!.content).toContain(SECRET);
    const early = await read(note({ published_at: inHours(24) }), U);
    expect(early!.note).toMatchObject({ locked: true, canBuy: false });
    expect(JSON.stringify(early)).not.toContain(SECRET);
  });
  it('Pro : lisible 48 h avant', async () => {
    planOf('pro');
    expect((await read(note({ published_at: inHours(24) }), U))!.note!.locked).toBe(false);
    expect(await read(note({ published_at: inHours(72) }), U)).toBeNull();
  });
  it('note programmée : introuvable pour tous, sauf l’administrateur', async () => {
    const future = note({ published_at: inHours(72) });
    expect(await read(future, null)).toBeNull();
    expect((await read(future, { id: 'adm', role: 'admin' }))!.content).toContain(SECRET);
  });
  it('achat : ouvre la note ; remboursement total : la referme', async () => {
    h.prisma.payment.findMany.mockResolvedValue([{ amount: '5000', refunds: [{ amount: '2000' }] }]);
    expect((await read(note(), U))!.note!.locked).toBe(false);
    h.prisma.payment.findMany.mockResolvedValue([{ amount: '5000', refunds: [{ amount: '5000' }] }]);
    expect((await read(note(), U))!.note!.locked).toBe(true);
  });
  it('vente suspendue : note réservée, sans bouton d’achat', async () => {
    process.env.SUBSCRIPTIONS_ON_SALE = 'false';
    expect((await read(note(), U))!.note).toMatchObject({ locked: true, canBuy: false, onSale: false });
  });
  it('un article ordinaire reste entièrement ouvert', async () => {
    const a = await read(note({ category: 'analyse' }), null);
    expect(a!.content).toContain(SECRET);
    expect(a!.note).toBeUndefined();
  });
});

describe('listes publiques', () => {
  it('ne contiennent jamais le texte, même sans résumé ni adresse', async () => {
    h.prisma.newsArticle.findMany.mockResolvedValue([note({ summary: null, slug: null })]);
    const full = await getRecentNews(8);
    const light = await getRecentNewsLight(50);
    expect(full).toHaveLength(1);
    expect(light[0].excerpt).toBe('');
    expect(JSON.stringify([full, light])).not.toContain(SECRET);
  });
});

describe('vente à l’unité', () => {
  it('reconnaît seulement un identifiant de note valide', () => {
    expect(noteIdFromOffer(noteOfferId(ID))).toBe(ID);
    for (const x of ['note-', 'note-xyz', `note-${ID}0`, ID, null, { $ne: 1 }]) expect(noteIdFromOffer(x)).toBeNull();
  });
  it('refuse une note absente, programmée, d’une autre rubrique, déjà achetée ou déjà comprise', async () => {
    const sale = async (a: unknown) => { h.prisma.newsArticle.findUnique.mockResolvedValue(a); invalidatePlan('u1'); return noteForSale(ID, U); };
    expect(await sale(note())).toEqual({ title: 'SONATEL' });
    for (const a of [null, note({ category: 'analyse' }), note({ published_at: inHours(24) })]) expect(await sale(a)).toMatchObject({ status: 404 });
    h.prisma.payment.findMany.mockResolvedValue([{ amount: '5000', refunds: [] }]);
    expect(await sale(note())).toMatchObject({ status: 409 });
    planOf('investisseur');
    expect(await sale(note())).toMatchObject({ status: 409 });
  });
});

describe('annonces', () => {
  const due = { id: ID, title: 'SONATEL', slug: 'sonatel', tickers: [], announce_email: true };
  it('avant-première : seulement les abonnés Pro, sans e-mail général', async () => {
    h.prisma.newsArticle.findMany.mockResolvedValueOnce([due]).mockResolvedValueOnce([]);
    h.prisma.newsArticle.updateMany.mockResolvedValue({ count: 1 });
    h.prisma.subscription.findMany.mockResolvedValue([{ userId: 'p1' }, { userId: 'p1' }]);
    await announceDueNotes();
    expect(h.prisma.notification.createMany.mock.calls[0][0].data.map((d: any) => d.user_id)).toEqual(['p1']);
    expect(h.email).not.toHaveBeenCalled();
  });
  it('publication : tous les membres, et une seule fois si deux passages se croisent', async () => {
    h.prisma.newsArticle.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([due]).mockResolvedValueOnce([]).mockResolvedValueOnce([due]);
    h.prisma.newsArticle.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    h.prisma.user.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await announceDueNotes();
    await announceDueNotes();
    expect(h.prisma.notification.createMany).toHaveBeenCalledTimes(1);
    expect(h.email).toHaveBeenCalledTimes(1);
  });
});
