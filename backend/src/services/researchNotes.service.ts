// Notes de recherche : articles de /news (rubrique « note-recherche ») réservés aux abonnés.
//
//  - Pro : lisible 48 h avant la publication ;
//  - Investisseur : lisible dès la publication ;
//  - Gratuit : résumé seulement, ou achat de la note à l'unité (accès définitif).
//
// Ces notes sont un contenu nouveau : elles sont réservées dès leur mise en ligne, sans attendre
// PLANS_ENFORCED (qui ne protège que des fonctions aujourd'hui ouvertes à tous).
// Le texte intégral ne quitte le serveur que par `noteForReader`.

import type { NewsArticle } from '@prisma/client';
import { prisma } from '../config/database';
import { PLANS, RESEARCH_NOTE_PRICE, subscriptionsOnSale, type PlanLimits } from '../config/plans';
import { getCurrentPlan } from './subscription.service';

export const RESEARCH_CATEGORY = 'note-recherche';
export const EARLY_ACCESS_HOURS = 48;
const EARLY_MS = EARLY_ACCESS_HOURS * 3_600_000;

export const isResearchNote = (a: { category: string | null }): boolean => a.category === RESEARCH_CATEGORY;

/** Début de l'accès Pro anticipé. */
export const earlyOpening = (publishedAt: Date): Date => new Date(publishedAt.getTime() - EARLY_MS);

/** scheduled = personne ne la voit ; early = Pro seulement ; public = publiée */
export type NoteWindow = 'scheduled' | 'early' | 'public';
export function noteWindow(publishedAt: Date | null, now = new Date()): NoteWindow {
  if (!publishedAt || publishedAt.getTime() <= now.getTime()) return 'public';
  return earlyOpening(publishedAt).getTime() <= now.getTime() ? 'early' : 'scheduled';
}

/** À ajouter aux listes : les notes programmées n'existent pas encore pour le lecteur. */
export const hiddenNotes = (now = new Date()) => ({
  AND: [{ category: RESEARCH_CATEGORY }, { published_at: { gt: new Date(now.getTime() + EARLY_MS) } }],
});

export function canRead(
  w: NoteWindow,
  reader: { researchNotes: PlanLimits['researchNotes']; purchased: boolean; isAdmin: boolean },
): boolean {
  if (reader.isAdmin) return true;
  if (w === 'scheduled') return false;
  if (w === 'early') return reader.researchNotes === 'early';
  return reader.researchNotes !== 'unit' || reader.purchased;
}

// ─── Achat à l'unité ──────────────────────────────────────────────────────────
// L'offre envoyée au paiement est « note-<identifiant de l'article> ».

export const noteOfferId = (articleId: string): string => `note-${articleId}`;
export function noteIdFromOffer(planId: unknown): string | null {
  return typeof planId === 'string' ? /^note-([0-9a-f]{24})$/.exec(planId)?.[1] ?? null : null;
}

/** Une note est acquise si un paiement abouti existe et n'a pas été intégralement remboursé. */
export async function hasPurchasedNote(userId: string, articleId: string): Promise<boolean> {
  const payments = await prisma.payment.findMany({
    where: { userId, planId: noteOfferId(articleId), status: 'COMPLETED' },
    select: { amount: true, refunds: { where: { status: 'COMPLETED' }, select: { amount: true } } },
  });
  return payments.some((p) => p.refunds.reduce((sum, r) => sum + (Number(r.amount) || 0), 0) < Number(p.amount));
}

export interface Reader { id: string; role?: string | null }

async function readerRights(article: { id: string }, reader: Reader | null) {
  if (!reader) return { researchNotes: 'unit' as const, purchased: false, isAdmin: false };
  if (reader.role === 'admin') return { researchNotes: 'early' as const, purchased: false, isAdmin: true };
  const { plan } = await getCurrentPlan(reader);
  const { researchNotes } = PLANS[plan].limits;
  return { researchNotes, purchased: researchNotes === 'unit' && (await hasPurchasedNote(reader.id, article.id)), isAdmin: false };
}

export type NoteSaleRefusal = { status: 404 | 409; error: string };

/** La note peut-elle être vendue à ce lecteur ? Renvoie l'article, ou le refus à afficher. */
export async function noteForSale(articleId: string, reader: Reader): Promise<{ title: string } | NoteSaleRefusal> {
  const article = await prisma.newsArticle.findUnique({
    where: { id: articleId }, select: { id: true, title: true, category: true, published_at: true },
  });
  if (!article || !isResearchNote(article) || noteWindow(article.published_at) !== 'public') {
    return { status: 404, error: "Cette note n'est pas en vente." };
  }
  const rights = await readerRights(article, reader);
  if (rights.purchased) return { status: 409, error: 'Vous avez déjà acheté cette note : rechargez la page pour la lire.' };
  if (canRead('public', rights)) return { status: 409, error: 'Cette note est déjà comprise dans votre formule.' };
  return { title: article.title };
}

// ─── Lecture ──────────────────────────────────────────────────────────────────

export interface NoteAccess {
  locked: boolean;
  /** Date d'ouverture à tous les abonnés, si elle est à venir (accès anticipé Pro en cours) */
  opensAt: Date | null;
  offerId: string;
  unitPrice: number;
  /** Achat à l'unité possible maintenant ? */
  canBuy: boolean;
  onSale: boolean;
  investorMonthlyPrice: number;
  proMonthlyPrice: number;
}

export type ArticleForReader = NewsArticle & { note?: NoteAccess; read_time?: number };

export function readTimeOf(content: string | null): number {
  const declared = Number(content?.match(/<meta\s+name=["']reading-time["']\s+content=["'](\d+)["']/i)?.[1]);
  if (declared) return declared;
  const text = (content ?? '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length / 200));
}

/** Article prêt à être envoyé : une note non lisible part SANS son texte. null = n'existe pas encore. */
export async function noteForReader(article: NewsArticle, reader: Reader | null): Promise<ArticleForReader | null> {
  const w = noteWindow(article.published_at);
  const rights = await readerRights(article, reader);
  if (w === 'scheduled' && !rights.isAdmin) return null;

  const locked = !canRead(w, rights);
  const onSale = subscriptionsOnSale();
  return {
    ...article,
    ...(locked ? { content: null, rich_content: null } : {}),
    read_time: readTimeOf(article.content),
    note: {
      locked,
      opensAt: w === 'public' ? null : article.published_at,
      offerId: noteOfferId(article.id),
      unitPrice: RESEARCH_NOTE_PRICE,
      canBuy: locked && w === 'public' && onSale,
      onSale,
      investorMonthlyPrice: PLANS.investisseur.prices!.mensuel,
      proMonthlyPrice: PLANS.pro.prices!.mensuel,
    },
  };
}

/** Pour les listes publiques : jamais de texte intégral, même partiel. */
export const withoutNoteBody = <T extends { category: string | null; content: string | null; rich_content: string | null }>(a: T): T =>
  isResearchNote(a) ? { ...a, content: null, rich_content: null } : a;
