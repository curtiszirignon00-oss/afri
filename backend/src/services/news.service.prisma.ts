import { log } from '../config/logger';
// backend/src/services/news.service.prisma.ts
import prisma from '../config/prisma';
import { NewsArticle } from '@prisma/client';
import { cacheGet, cacheSet } from './cache.service';
import { RESEARCH_CATEGORY, hiddenNotes, isResearchNote, noteForReader, withoutNoteBody, type ArticleForReader, type Reader } from './researchNotes.service';

// Articles « non listés » : accessibles uniquement via leur lien /news/:slug
// (exclus des listes, de la une, du sitemap et de SIMBA).
export const UNLISTED_CATEGORY = 'prive';
/** Articles visibles dans les listes ; fonction, car les notes programmées dépendent de l'heure. */
export const listed = () => ({ NOT: [{ category: UNLISTED_CATEGORY }, hiddenNotes()] });
/** Sans les notes de recherche : leur texte est réservé aux abonnés. */
const FREE_LISTED = { NOT: [{ category: UNLISTED_CATEGORY }, { category: RESEARCH_CATEGORY }] };

export async function getLatestNewsArticle(): Promise<NewsArticle | null> {
  try {
    const latestArticle = await prisma.newsArticle.findFirst({
      where: FREE_LISTED,
      orderBy: {
        published_at: 'desc', // Get the most recent
      },
      // Optionally select only needed fields: select: { title: true, summary: true }
    });
    return latestArticle;
  } catch (error) {
    log.error("❌ Error fetching latest news article:", error);
    throw error;
  }
}
// TODO: Add function getFeaturedNews(limit: number) for HomePage
// backend/src/services/news.service.prisma.ts
// ... (imports et getLatestNewsArticle) ...

// Récupère les articles marqués comme "featured"
export async function getFeaturedNews(limit: number = 3): Promise<NewsArticle[]> {
  try {
    const featuredArticles = await prisma.newsArticle.findMany({
      where: { is_featured: true, ...FREE_LISTED },
      orderBy: { published_at: 'desc' },
      take: limit,
    });
    return featuredArticles;
  } catch (error) {
    log.error("❌ Erreur récupération featured news:", error);
    throw error;
  }
}

// Mapping des slugs de la page news vers les valeurs de category stockées en DB
const CATEGORY_DB_VALUES: Record<string, string[]> = {
  analyse:    ['analyse', 'Analyse', 'Analyse Fondamentale', 'Fondamentale', 'Secteur', 'Stratégie'],
  marches:    ['marches', 'Marché', 'Marchés', 'Marche'],
  economie:   ['economie', 'Économie', 'Economie', 'Macro', 'Macroéconomie'],
  dividendes: ['dividendes', 'Dividendes', 'Dividende'],
  interview:  ['interview', 'Interview', 'Interviews'],
  resultats:  ['resultats', 'Résultats', 'Resultats'],
  notes:      [RESEARCH_CATEGORY],
};

export async function getRecentNews(limit: number = 8, category?: string, ticker?: string): Promise<NewsArticle[]> {
  try {
    const where: any = {};
    if (category) {
      const mapped = CATEGORY_DB_VALUES[category];
      where.category = mapped ? { in: mapped } : category;
    }
    if (ticker) where.tickers = { has: ticker };

    const articles = await prisma.newsArticle.findMany({
      where: { ...where, ...listed() },
      orderBy: { published_at: 'desc' },
      take: limit,
    });
    return articles.map(withoutNoteBody);
  } catch (error) {
    log.error("❌ Erreur récupération recent news:", error);
    throw error;
  }
}

export async function getNewsBySlug(slug: string, reader: Reader | null = null): Promise<ArticleForReader | null> {
  try {
    const article = await prisma.newsArticle.findFirst({ where: { slug } });
    return article && isResearchNote(article) ? await noteForReader(article, reader) : article;
  } catch (error) {
    log.error('❌ Erreur récupération article by slug:', error);
    throw error;
  }
}

// ── Liste légère (page Actualités, page action) ─────────────────────────────
// La liste complète envoyait le texte intégral et le contenu riche de chaque article
// (~2,9 Mo pour 50 articles). Ici : uniquement ce qu'affiche une liste, + un extrait
// et la durée de lecture calculés côté serveur. Mis en cache 2 minutes.
export type NewsListItem = Omit<NewsArticle, 'content' | 'rich_content' | 'announce_email' | 'pro_announced_at' | 'announced_at'> & {
  content: string | null;      // conservé seulement pour les rares articles sans slug (lus dans un panneau)
  rich_content: string | null;
  excerpt: string;
  read_time: number;
};

const stripHtml = (html: string) =>
  html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ').trim();

export async function getRecentNewsLight(limit = 50, category?: string, ticker?: string): Promise<NewsListItem[]> {
  const key = `news:light:v4:${limit}:${category ?? ''}:${ticker ?? ''}`;
  const cached = await cacheGet<NewsListItem[]>(key);
  if (cached) return cached;

  const where: any = {};
  if (category) {
    const mapped = CATEGORY_DB_VALUES[category];
    where.category = mapped ? { in: mapped } : category;
  }
  if (ticker) where.tickers = { has: ticker };
  // Pas de rich_content (le champ le plus lourd) : relu seulement pour les articles sans slug
  const rows = await prisma.newsArticle.findMany({
    where: { ...where, ...listed() },
    orderBy: { published_at: 'desc' },
    take: limit,
    select: {
      id: true, title: true, slug: true, summary: true, content: true, tickers: true, category: true,
      author: true, source: true, country: true, sector: true, image_url: true, is_featured: true,
      published_at: true, created_at: true, updated_at: true,
    },
  });
  const noSlugIds = rows.filter(r => !r.slug).map(r => r.id);
  const richById = new Map(
    noSlugIds.length
      ? (await prisma.newsArticle.findMany({ where: { id: { in: noSlugIds } }, select: { id: true, rich_content: true } }))
          .map(r => [r.id, r.rich_content])
      : [],
  );
  const full = rows.map(r => ({ ...r, rich_content: richById.get(r.id) ?? null }));
  const list: NewsListItem[] = full.map(a => {
    const text = a.content ? stripHtml(a.content) : '';
    const words = text ? text.split(' ').length : 0;
    // Note de recherche : jamais d'extrait du texte, seulement le résumé écrit pour la vitrine
    const isNote = isResearchNote(a);
    const excerpt = (a.summary?.trim() || (isNote ? '' : text)).slice(0, 240);
    const keepBody = !a.slug && !isNote; // pas de page dédiée : le contenu est lu dans le panneau
    return {
      ...a,
      content: keepBody ? a.content : null,
      rich_content: keepBody ? a.rich_content : null,
      excerpt,
      read_time: Number(a.content?.match(/<meta\s+name=["']reading-time["']\s+content=["'](\d+)["']/i)?.[1]) || Math.max(1, Math.ceil(words / 200)) || 3,
    };
  });
  await cacheSet(key, list, 120);
  return list;
}
