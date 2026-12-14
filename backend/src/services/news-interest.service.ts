// Sondage « Quelle action vous intéresse le plus en ce moment ? » (page Actualités).
// - Suggestions : les actions les plus consultées par l'utilisateur, sinon 3 au hasard.
// - Vote : jusqu'à 3 tickers par utilisateur (remplace le vote précédent).
// - À la publication d'un article citant un ticker : notification ciblée (in-app + push).
import { prisma } from '../config/database';
import { log } from '../config/logger';
import type { NotificationType } from '@prisma/client';
import { sendPushToUsers } from './push-notification.service';

export const MAX_INTEREST_VOTES = 3;
const SUGGESTION_COUNT = 3;

type StockLite = { symbol: string; company_name: string };

/** Tickers les plus consultés par l'utilisateur (pages /stock/:symbol des 90 derniers jours). */
async function mostViewedTickers(userId: string, limit: number): Promise<string[]> {
  const since = new Date(Date.now() - 90 * 86400_000);
  const views = await prisma.pageView.findMany({
    where: { userId, created_at: { gte: since }, page_path: { startsWith: '/stock/' } },
    select: { page_path: true },
    orderBy: { created_at: 'desc' },
    take: 2000,
  });
  const counts = new Map<string, number>();
  for (const v of views) {
    const sym = v.page_path.split('/')[2]?.split('?')[0]?.toUpperCase();
    if (sym && /^[A-Z0-9.]{2,10}$/.test(sym)) counts.set(sym, (counts.get(sym) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit * 2).map(([s]) => s);
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function getInterestPoll(userId: string | null) {
  const stocks: StockLite[] = await prisma.stock.findMany({
    where: { is_active: true },
    select: { symbol: true, company_name: true },
    orderBy: { symbol: 'asc' },
  });
  const bySymbol = new Map(stocks.map(s => [s.symbol, s]));

  let suggestions: StockLite[] = [];
  let source: 'viewed' | 'random' = 'random';
  if (userId) {
    const viewed = (await mostViewedTickers(userId, SUGGESTION_COUNT))
      .map(s => bySymbol.get(s))
      .filter((s): s is StockLite => !!s)
      .slice(0, SUGGESTION_COUNT);
    if (viewed.length > 0) {
      suggestions = viewed;
      source = 'viewed';
    }
  }
  // Complète au hasard jusqu'à 3 propositions
  if (suggestions.length < SUGGESTION_COUNT) {
    const taken = new Set(suggestions.map(s => s.symbol));
    suggestions = [...suggestions, ...shuffle(stocks.filter(s => !taken.has(s.symbol))).slice(0, SUGGESTION_COUNT - suggestions.length)];
  }

  const myVotes = userId
    ? (await prisma.newsInterest.findMany({ where: { user_id: userId }, select: { ticker: true } })).map(v => v.ticker)
    : [];

  // Top des demandes (affiché après le vote)
  const grouped = await prisma.newsInterest.groupBy({ by: ['ticker'], _count: { ticker: true } });
  const totalVotes = grouped.reduce((s, g) => s + g._count.ticker, 0);
  const top = grouped
    .sort((a, b) => b._count.ticker - a._count.ticker)
    .slice(0, 5)
    .map(g => ({ ticker: g.ticker, company_name: bySymbol.get(g.ticker)?.company_name ?? g.ticker, votes: g._count.ticker }));

  return { suggestions, source, myVotes, top, totalVotes, stocks, maxVotes: MAX_INTEREST_VOTES };
}

export async function saveInterestVotes(userId: string, tickers: string[], sessionId?: string) {
  const wanted = [...new Set(tickers.map(t => String(t).trim().toUpperCase()).filter(Boolean))].slice(0, MAX_INTEREST_VOTES);
  const valid = wanted.length
    ? (await prisma.stock.findMany({ where: { symbol: { in: wanted } }, select: { symbol: true } })).map(s => s.symbol)
    : [];

  const existing = await prisma.newsInterest.findMany({ where: { user_id: userId }, select: { id: true, ticker: true } });
  const toDelete = existing.filter(e => !valid.includes(e.ticker)).map(e => e.id);
  const toCreate = valid.filter(t => !existing.some(e => e.ticker === t));

  if (toDelete.length) await prisma.newsInterest.deleteMany({ where: { id: { in: toDelete } } });
  for (const ticker of toCreate) {
    // upsert : résiste à un double clic (index unique user_id + ticker)
    await prisma.newsInterest.upsert({
      where: { user_id_ticker: { user_id: userId, ticker } },
      create: { user_id: userId, ticker },
      update: {},
    });
  }

  // Trace du vote : news_interests ne garde que le choix courant (un nouveau vote efface
  // l'ancien), l'historique des votes vit donc dans user_action_tracking.
  const previous = existing.map(e => e.ticker);
  await prisma.userActionTracking.create({
    data: {
      userId,
      sessionId: (typeof sessionId === 'string' && sessionId.slice(0, 64)) || 'server',
      action_type: 'news_poll_vote_saved',
      action_name: 'Sondage actualités : vote enregistré',
      page_path: '/news',
      metadata: {
        tickers: valid,
        added: toCreate,
        removed: previous.filter(t => !valid.includes(t)),
        previous,
        is_first_vote: previous.length === 0,
        rejected: wanted.filter(t => !valid.includes(t)),
      },
    },
  }).catch(err => log.warn(`[NewsInterest] Trace du vote non enregistrée: ${err?.message ?? err}`));

  return valid;
}

/**
 * Appelé après la création d'un article : prévient les utilisateurs qui ont demandé un article
 * sur l'un des tickers cités. Une notification par utilisateur, même si plusieurs tickers matchent.
 */
export async function notifyInterestedUsers(article: { id: string; title: string; slug: string | null; tickers: string[] }) {
  if (!article.tickers?.length) return 0;
  const interests = await prisma.newsInterest.findMany({
    where: { ticker: { in: article.tickers } },
    select: { user_id: true, ticker: true },
  });
  if (interests.length === 0) return 0;

  const byUser = new Map<string, string[]>();
  for (const i of interests) byUser.set(i.user_id, [...(byUser.get(i.user_id) ?? []), i.ticker]);

  const url = article.slug ? `/news/${article.slug}` : '/news';
  const data = [...byUser.entries()].map(([user_id, tickers]) => ({
    user_id,
    type: 'SYSTEM' as NotificationType,
    title: `L'article que vous attendiez sur ${tickers.join(', ')}`,
    message: `« ${article.title} » vient d'être publié.`,
    metadata: { articleId: article.id, articleSlug: article.slug, tickers, reason: 'news_interest' },
    is_read: false,
  }));
  await prisma.notification.createMany({ data });

  await prisma.newsInterest.updateMany({
    where: { ticker: { in: article.tickers } },
    data: { notified_at: new Date() },
  });

  // Push (si l'utilisateur l'a activé) — un message générique par article
  sendPushToUsers([...byUser.keys()], {
    title: `Nouvel article : ${article.tickers.slice(0, 2).join(', ')}`,
    body: article.title,
    url,
    tag: `news-interest-${article.id}`,
  }).catch(err => log.warn(`[NewsInterest] Push échoué: ${err?.message ?? err}`));

  return data.length;
}
