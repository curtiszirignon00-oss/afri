// Annonce des notes de recherche : aux abonnés Pro 48 h avant, à tous les membres à la publication.
// Appelé toutes les 10 minutes et juste après la création d'une note ; chaque annonce part une seule fois.

import type { NotificationType } from '@prisma/client';
import { prisma } from '../config/database';
import { log } from '../config/logger';
import { GRACE_DAYS } from '../config/plans';
import { broadcastNewArticleEmail } from './article-email.service';
import { notifyInterestedUsers } from './news-interest.service';
import { sendPushToUsers } from './push-notification.service';
import { EARLY_ACCESS_HOURS, RESEARCH_CATEGORY } from './researchNotes.service';

const HOUR = 3_600_000;
const notYet = (field: 'announced_at' | 'pro_announced_at') => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] });

async function notify(userIds: string[], note: { id: string; slug: string | null }, title: string, message: string): Promise<void> {
  for (let i = 0; i < userIds.length; i += 1000) {
    await prisma.notification.createMany({
      data: userIds.slice(i, i + 1000).map((user_id) => ({
        user_id, type: 'SYSTEM' as NotificationType, title, message, is_read: false,
        metadata: { articleId: note.id, articleSlug: note.slug, category: RESEARCH_CATEGORY },
      })),
    });
  }
}

async function proSubscribers(now: Date): Promise<string[]> {
  const rows = await prisma.subscription.findMany({
    where: { plan: 'pro', status: 'active', startsAt: { lte: now }, endsAt: { gt: new Date(now.getTime() - GRACE_DAYS * 24 * HOUR) } },
    select: { userId: true },
  });
  return [...new Set(rows.map((r) => r.userId))];
}

/** Réserve l'annonce : vrai pour un seul appelant, même si deux passages se croisent. */
async function claim(id: string, field: 'announced_at' | 'pro_announced_at', now: Date): Promise<boolean> {
  const { count } = await prisma.newsArticle.updateMany({ where: { id, ...notYet(field) }, data: { [field]: now } });
  return count === 1;
}

export async function announceDueNotes(now = new Date()): Promise<{ early: number; published: number }> {
  const select = { id: true, title: true, slug: true, tickers: true, announce_email: true } as const;
  const [early, published] = await Promise.all([
    prisma.newsArticle.findMany({
      where: { category: RESEARCH_CATEGORY, published_at: { gt: now, lte: new Date(now.getTime() + EARLY_ACCESS_HOURS * HOUR) }, ...notYet('pro_announced_at') },
      select,
    }),
    // Limité aux 2 derniers jours : une note ancienne qu'on modifie n'est pas ré-annoncée
    prisma.newsArticle.findMany({
      where: { category: RESEARCH_CATEGORY, published_at: { lte: now, gte: new Date(now.getTime() - 48 * HOUR) }, ...notYet('announced_at') },
      select,
    }),
  ]);

  for (const note of early) {
    if (!(await claim(note.id, 'pro_announced_at', now))) continue;
    const pros = await proSubscribers(now);
    if (!pros.length) continue;
    await notify(pros, note, 'Note de recherche en avant-première', `« ${note.title} » : vous la lisez avant sa publication.`);
    sendPushToUsers(pros, { title: 'Note de recherche en avant-première', body: note.title, url: note.slug ? `/news/${note.slug}` : '/news', tag: `note-early-${note.id}` })
      .catch((err) => log.warn('[Notes] Push Pro échoué', { err: err?.message }));
  }

  for (const note of published) {
    if (!(await claim(note.id, 'announced_at', now))) continue;
    const users = await prisma.user.findMany({ select: { id: true } });
    await notify(users.map((u) => u.id), note, 'Nouvelle note de recherche', `Note de recherche publiée : « ${note.title} »`);
    notifyInterestedUsers(note).catch((err) => log.warn('[Notes] Notifications « article attendu » échouées', { err: err?.message }));
    if (note.announce_email) {
      broadcastNewArticleEmail(note.id).catch((err) => log.warn('[Notes] E-mails échoués', { id: note.id, err: err?.message }));
    }
  }
  if (early.length || published.length) log.info('[Notes] Annonces', { early: early.length, published: published.length });
  return { early: early.length, published: published.length };
}
