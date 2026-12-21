import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Clock, Newspaper, BarChart2, X, Search, Flame, ChevronLeft, ChevronRight, LayoutGrid, LineChart, Microscope, Landmark, Mic, FileBarChart, Coins, BookLock, Lock } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { API_BASE_URL } from '../config/api';
import { NEWS_DATA } from '../data/newsData';
import { BRVM_NEWS, BRVMArticle, ContentBlock } from '../data/brvm2026News';
import { markNewsVisited, getUnseenBrvmCount } from '../hooks/useContentUnseen';
// Chargés après l'affichage des articles (ou seulement à l'ouverture)
const FundamentalsGrid = lazyWithRetry(() => import('./FundamentalsGrid'));
const NewsInterestPoll = lazyWithRetry(() => import('./news/NewsInterestPoll'));
const NewsMarketPanel = lazyWithRetry(() => import('./news/NewsMarketPanel'));
const AITutor = lazyWithRetry(() => import('./AITutor'));
const BlockRenderer = lazyWithRetry(() => import('./BlockRenderer').then(m => ({ default: m.BlockRenderer })));
const ArticleInteractions = lazyWithRetry(() => import('./ArticleInteractions'));
const HtmlArticleRenderer = lazyWithRetry(() => import('./HtmlArticleRenderer'));

const PAGE_SIZE = 10;
import { engagementScore, formatTimeAgo, calcReadTime, isNewArticle, isUpcoming, stripHtml, RESEARCH_CATEGORY, type ArticleCounts } from './news/newsHelpers';
import { useAnalytics, ACTION_TYPES } from '../hooks/useAnalytics';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/news';


// Marque une vue (dédup par session)
function trackArticleView(articleId: string) {
  try {
    const key = `viewed:${articleId}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    fetch(`${API_BASE_URL}/articles/${encodeURIComponent(articleId)}/view`, { method: 'POST' }).catch(() => {});
  } catch { /* ignore */ }
}

// ── Rubriques ────────────────────────────────────────────────────────────────
type CatSlug = 'notes' | 'marches' | 'analyse' | 'economie' | 'interview' | 'resultats' | 'dividendes';

const CATEGORIES: { slug: CatSlug | 'all'; label: string; icon: typeof Newspaper }[] = [
  { slug: 'all', label: 'Tout', icon: LayoutGrid },
  { slug: 'notes', label: 'Notes de recherche', icon: BookLock },
  { slug: 'marches', label: 'Marchés', icon: LineChart },
  { slug: 'analyse', label: 'Analyse', icon: Microscope },
  { slug: 'economie', label: 'Économie', icon: Landmark },
  { slug: 'interview', label: 'Interview', icon: Mic },
  { slug: 'resultats', label: 'Résultats 2025', icon: FileBarChart },
  { slug: 'dividendes', label: 'Dividendes', icon: Coins },
];
const CAT_LABEL: Record<string, string> = Object.fromEntries(CATEGORIES.map(c => [c.slug, c.label]));

// Mêmes correspondances que le serveur (news.service CATEGORY_DB_VALUES)
const DB_CATEGORY_VALUES: Record<CatSlug, string[]> = {
  notes: [RESEARCH_CATEGORY],
  analyse: ['analyse', 'Analyse', 'Analyse Fondamentale', 'Fondamentale', 'Secteur', 'Stratégie'],
  marches: ['marches', 'Marché', 'Marchés', 'Marche'],
  economie: ['economie', 'Économie', 'Economie', 'Macro', 'Macroéconomie'],
  dividendes: ['dividendes', 'Dividendes', 'Dividende'],
  interview: ['interview', 'Interview', 'Interviews'],
  resultats: ['resultats', 'Résultats', 'Resultats'],
};
function dbCategorySlug(raw: string | null): CatSlug | null {
  if (!raw) return null;
  for (const [slug, values] of Object.entries(DB_CATEGORY_VALUES)) if (values.includes(raw)) return slug as CatSlug;
  return null;
}

const BRVM_CATEGORY_MAP: Record<string, CatSlug> = {
  'Marché': 'marches',
  'Macroéconomie': 'economie',
  'Matières premières': 'analyse',
  'Secteur bancaire': 'analyse',
  'Télécoms': 'analyse',
  'Dividendes': 'dividendes',
  'Réglementation': 'economie',
  'Agro-industrie': 'analyse',
  'Analyse': 'analyse',
};

type NewsArticle = {
  id: string;
  title: string;
  slug: string | null;
  summary: string | null;
  content: string | null;
  rich_content: string | null;
  tickers: string[];
  category: string | null;
  author: string | null;
  source: string | null;
  country: string | null;
  sector: string | null;
  image_url: string | null;
  is_featured: boolean;
  published_at: string | null;
  created_at: string | null;
  /** Liste légère (?light=1) : extrait et durée de lecture calculés par le serveur */
  excerpt?: string;
  read_time?: number;
};

/** Article normalisé : base de données ou analyses BRVM écrites dans le code */
type Item = {
  key: string;
  dbId?: string;
  title: string;
  teaser: string;
  image: string | null;
  cat: CatSlug | null;
  catLabel: string;
  tickers: string[];
  date: string | null;
  readTime: number;
  featured: boolean;
  isStatic: boolean;
  open: () => void;
};

function DBArticlePanel({ article, onClose }: { article: NewsArticle; onClose: () => void }) {
  const blocks: ContentBlock[] | null = (() => {
    if (!article.rich_content) return null;
    try { return JSON.parse(article.rich_content); } catch { return null; }
  })();

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-navy-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col" style={{ animation: 'slideIn 0.25s cubic-bezier(0.16,1,0.3,1)' }}>
        <div className="sticky top-0 bg-white border-b border-navy-700/10 px-6 py-5 z-10">
          <div className="flex items-start justify-between">
            <div className="flex-1 pr-4">
              {article.category && (
                <span className="text-xs font-bold text-brand-700 uppercase tracking-wide">{article.category}</span>
              )}
              <h2 className="font-bold text-navy-700 text-base leading-snug mt-0.5">{article.title}</h2>
              <div className="flex items-center gap-3 mt-1 flex-wrap">
                {article.tickers?.map(t => (
                  <span key={t} className="font-mono text-[10px] font-bold bg-navy-700/[0.06] text-navy-700 px-1.5 py-0.5 rounded">{t}</span>
                ))}
                {article.published_at && (
                  <span className="text-xs text-slate-400">
                    {new Date(article.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </span>
                )}
              </div>
            </div>
            <button onClick={onClose} aria-label="Fermer" className="text-slate-400 hover:text-navy-700 p-1 rounded-lg hover:bg-navy-700/5">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="flex-1 px-6 py-6">
          {article.image_url && <img src={article.image_url} alt="" className="w-full max-h-64 object-cover rounded-lg mb-5 bg-slate-100" />}
          {article.summary && (
            <p className="text-sm text-slate-600 leading-relaxed mb-5 pb-5 border-b border-navy-700/10">{article.summary}</p>
          )}
          <Suspense fallback={<div className="h-40 rounded-lg bg-slate-50 animate-pulse" />}>
            {blocks ? (
              <BlockRenderer blocks={blocks} variant="news" />
            ) : article.content ? (
              <HtmlArticleRenderer html={article.content} brandTheme />
            ) : (
              <p className="text-sm text-slate-500 italic">Aucun contenu disponible.</p>
            )}
            <ArticleInteractions articleId={article.id} />
          </Suspense>
          <p className="text-[10px] text-slate-400 italic text-center border-t border-navy-700/10 pt-4 mt-6">
            {article.author ?? 'AfriBourse'} · {article.source ?? 'AfriBourse Research'} · Informations éducatives uniquement.
          </p>
        </div>
      </div>
      <style>{`@keyframes slideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
    </div>
  );
}

// ── Affichage des articles (sans carte) ─────────────────────────────────────

function ArticleImage({ src, className, eager = false }: { src: string | null; className: string; eager?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`overflow-hidden rounded-xl bg-navy-700/[0.06] ${className}`}>
      {src && !broken ? (
        <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" {...(eager ? { fetchPriority: 'high' as const } : {})} onError={() => setBroken(true)}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Newspaper className="h-8 w-8 text-navy-700/20" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

const publicationLabel = (iso: string) =>
  `Publication le ${new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;

function Meta({ item, counts, popular }: { item: Item; counts?: ArticleCounts; popular?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
      {item.date && <span>{isUpcoming(item.date) ? publicationLabel(item.date) : `Il y a ${formatTimeAgo(item.date)}`}</span>}
      <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" />{item.readTime} min</span>
      {counts && counts.views > 0 && <span>{counts.views} vue{counts.views > 1 ? 's' : ''}</span>}
      {popular && (
        <span className="inline-flex items-center gap-1 font-semibold text-brand-700"><Flame className="h-3 w-3" aria-hidden="true" />Populaire</span>
      )}
    </div>
  );
}

function Kicker({ item }: { item: Item }) {
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      {isNewArticle(item.date) && (
        <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">Nouveau</span>
      )}
      <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{item.catLabel}</span>
      {item.cat === 'notes' && (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-navy-700">
          <Lock className="h-3 w-3" aria-hidden="true" />{isUpcoming(item.date) ? 'Avant-première Pro' : 'Abonnés'}
        </span>
      )}
      {item.tickers.slice(0, 3).map(t => (
        <span key={t} className="rounded bg-navy-700/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-700">{t}</span>
      ))}
    </div>
  );
}

/** Une avant-première est classée à la date où elle est apparue, pas à sa publication : elle ne reste pas 48 h en tête. */
const listRank = (it: Item) => {
  const t = it.date ? new Date(it.date).getTime() : 0;
  return isUpcoming(it.date) ? t - 48 * 3_600_000 : t;
};

const articleA11y = (item: Item) => ({
  onClick: item.open,
  role: 'link' as const,
  tabIndex: 0,
  'aria-label': item.title,
  onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') item.open(); },
});
const focusRing = 'group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-xl';

/** À la une : image à gauche, très grand titre et chapô à droite */
function LeadArticle({ item, counts, popular }: { item: Item; counts?: ArticleCounts; popular?: boolean }) {
  return (
    <article className={`${focusRing} grid gap-5 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] md:gap-8`} {...articleA11y(item)}>
      <ArticleImage src={item.image} className="aspect-[16/10]" eager />
      <div className="min-w-0">
        <Kicker item={item} />
        <h2 className="text-[1.75rem] sm:text-[2.25rem] font-extrabold leading-[1.15] text-navy-700 transition-colors group-hover:text-brand-700">
          {item.title}
        </h2>
        {item.teaser && <p className="mt-3 text-base leading-relaxed text-slate-600 line-clamp-4">{item.teaser}</p>}
        <div className="mt-3"><Meta item={item} counts={counts} popular={popular} /></div>
      </div>
    </article>
  );
}

/** Rangée défilante de 4 articles (flèches sur les images) */
function ArticleCarousel({ items }: { items: Item[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => {
    const el = ref.current;
    if (!el) return;
    setEdge({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  };
  useEffect(update, [items.length]);
  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: 'smooth' });
  const arrow = 'absolute top-[calc((100%-6rem)/2)] -translate-y-1/2 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-navy-900/60 text-white hover:bg-navy-900/80 transition';

  return (
    <div className="relative">
      <div ref={ref} onScroll={update} className="flex gap-6 overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar">
        {items.map(it => (
          <article key={it.key} className={`${focusRing} snap-start shrink-0 w-[72%] sm:w-[calc((100%-1.5rem)/2)] lg:w-[calc((100%-4.5rem)/4)]`} {...articleA11y(it)}>
            <ArticleImage src={it.image} className="aspect-[4/3]" />
            <h3 className="mt-3 text-[15px] font-bold leading-snug text-navy-700 transition-colors group-hover:text-brand-700 line-clamp-3">{it.title}</h3>
            <p className="mt-1 text-xs text-slate-500">{it.catLabel}{it.date ? ` · ${isUpcoming(it.date) ? publicationLabel(it.date) : `il y a ${formatTimeAgo(it.date)}`}` : ''}</p>
          </article>
        ))}
      </div>
      {!edge.start && (
        <button type="button" onClick={() => scroll(-1)} aria-label="Articles précédents" className={`${arrow} left-2`}>
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      {!edge.end && items.length > 1 && (
        <button type="button" onClick={() => scroll(1)} aria-label="Articles suivants" className={`${arrow} right-2`}>
          <ChevronRight className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

/** Liste : vignette à gauche, texte à droite */
function ArticleListItem({ item, counts, popular }: { item: Item; counts?: ArticleCounts; popular?: boolean }) {
  return (
    <article className={`${focusRing} flex gap-4 sm:gap-6 py-6`} {...articleA11y(item)}>
      <ArticleImage src={item.image} className="w-28 sm:w-56 shrink-0 aspect-[16/10]" />
      <div className="min-w-0 flex-1">
        <Kicker item={item} />
        <h3 className="text-base sm:text-lg font-bold leading-snug text-navy-700 transition-colors group-hover:text-brand-700 line-clamp-3">{item.title}</h3>
        {item.teaser && <p className="mt-1.5 hidden sm:block text-sm text-slate-500 line-clamp-2">{item.teaser}</p>}
        <div className="mt-2"><Meta item={item} counts={counts} popular={popular} /></div>
      </div>
    </article>
  );
}

function pageNumbers(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | '…')[] = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(total - 1, current + 1);
  if (from > 2) out.push('…');
  for (let n = from; n <= to; n++) out.push(n);
  if (to < total - 1) out.push('…');
  out.push(total);
  return out;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function NewsPage() {
  const navigate = useNavigate();
  // ?rubrique=notes ouvre directement une rubrique (lien depuis la page des formules)
  const [params] = useSearchParams();
  const [selectedCategory, setSelectedCategory] = useState<CatSlug | 'all'>(
    () => CATEGORIES.find(c => c.slug === params.get('rubrique'))?.slug ?? 'all',
  );
  const [selectedDBArticle, setSelectedDBArticle] = useState<NewsArticle | null>(null);
  const [search, setSearch] = useState('');
  const { trackAction } = useAnalytics();

  // Notification : calculée avant de marquer comme lu
  const [newBrvmCount] = useState(() => getUnseenBrvmCount());
  const [bannerVisible, setBannerVisible] = useState(() => getUnseenBrvmCount() > 0);
  useEffect(() => { markNewsVisited(); }, []);

  // Liste légère (sans texte intégral) mise en cache : retour sur la page instantané
  const { data: articles = [], isLoading: loading } = useQuery({
    queryKey: ['news-list-light'],
    queryFn: async (): Promise<NewsArticle[]> => {
      const res = await fetch(`${API_BASE_URL}/news?limit=50&light=1`);
      if (!res.ok) throw new Error(`Erreur ${res.status}`);
      return (await res.json()) ?? [];
    },
    staleTime: 2 * 60_000,
  });
  // Compteurs (likes, commentaires, vues) : n'empêchent pas l'affichage
  const articleIds = articles.map(a => a.id);
  const { data: counts = {} } = useQuery({
    queryKey: ['news-batch-counts', articleIds.join(',')],
    enabled: articleIds.length > 0,
    staleTime: 2 * 60_000,
    queryFn: async (): Promise<Record<string, ArticleCounts>> => {
      const res = await fetch(`${API_BASE_URL}/articles/batch-counts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: articleIds }),
      });
      return res.ok ? res.json() : {};
    },
  });

  const items: Item[] = useMemo(() => {
    const openDB = (a: NewsArticle) => {
      trackAction(ACTION_TYPES.VIEW_ARTICLE, a.title, { article_id: a.id, category: a.category, is_featured: a.is_featured });
      if (a.slug) navigate(`/news/${a.slug}`);
      else { trackArticleView(a.id); setSelectedDBArticle(a); }
    };
    const openStatic = (a: BRVMArticle) => {
      trackAction(ACTION_TYPES.VIEW_ARTICLE, a.title, { article_id: a.id, category: a.category, is_featured: a.isFeatured });
      navigate(`/news/${a.id}`);
    };
    const fromDB: Item[] = articles.map(a => {
      const cat: CatSlug = dbCategorySlug(a.category) ?? 'analyse';
      return {
        key: `db-${a.id}`,
        dbId: a.id,
        title: a.title,
        teaser: a.excerpt ?? (a.summary?.trim() || stripHtml(a.content, 220)),
        image: a.image_url,
        cat,
        catLabel: CAT_LABEL[cat],
        tickers: a.tickers ?? [],
        date: a.published_at,
        readTime: a.read_time ?? calcReadTime(a.content),
        featured: a.is_featured,
        isStatic: false,
        open: () => openDB(a),
      };
    });
    const fromStatic: Item[] = BRVM_NEWS.map(a => {
      const cat: CatSlug = BRVM_CATEGORY_MAP[a.category] ?? 'analyse';
      return {
        key: `brvm-${a.id}`,
        title: a.title,
        teaser: a.summary,
        image: a.image_url ?? null,
        cat,
        catLabel: CAT_LABEL[cat],
        tickers: (a.tickers ?? []).map(t => t.ticker),
        date: a.publishedAt,
        readTime: calcReadTime(a.content),
        featured: a.isFeatured,
        isStatic: true,
        open: () => openStatic(a),
      };
    });
    // Les analyses écrites dans le code restent réservées aux membres (comme avant)
    return [...fromDB, ...fromStatic]
      .sort((a, b) => listRank(b) - listRank(a));
  }, [articles, navigate, trackAction]);

  // Rubriques non vides uniquement (Résultats 2025 : fiches fondamentales toujours présentes si données)
  const catCounts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const it of items) if (it.cat) c[it.cat] = (c[it.cat] ?? 0) + 1;
    if (NEWS_DATA.length > 0) c.resultats = (c.resultats ?? 0) + NEWS_DATA.length;
    return c;
  }, [items]);
  const visibleCats = CATEGORIES.filter(c => c.slug === 'all' || (catCounts[c.slug] ?? 0) > 0);

  // Si la rubrique choisie devient vide (ex. après déconnexion), on revient à « Tout »
  useEffect(() => {
    if (!loading && selectedCategory !== 'all' && !visibleCats.some(c => c.slug === selectedCategory)) setSelectedCategory('all');
  }, [loading, selectedCategory, visibleCats]);

  // Recherche (titre / ticker / rubrique / résumé)
  const q = search.trim().toLowerCase();
  const filtered = items
    .filter(it => selectedCategory === 'all' || it.cat === selectedCategory)
    .filter(it => !q || [it.title, it.teaser, it.catLabel, it.tickers.join(' ')].join(' ').toLowerCase().includes(q));

  // Du plus récent au plus ancien, 10 articles par page
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [selectedCategory, q]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const visible = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  // Page 1 : 1 à la une + rangée de 4 + liste ; pages suivantes et recherche : liste
  const showHero = current === 1 && !q;
  const lead = showHero ? visible[0] ?? null : null;
  const carousel = showHero ? visible.slice(1, 5) : [];
  const listItems = showHero ? visible.slice(5) : visible;
  const mainRef = useRef<HTMLElement>(null);
  const goTo = (n: number) => {
    setPage(n);
    mainRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [showSimba, setShowSimba] = useState(false);

  // « Populaires » : top ~20 % par engagement, au-dessus d'un plancher
  const popularIds = useMemo(() => {
    const scored = articles
      .map(a => ({ id: a.id, score: engagementScore(counts[a.id]) }))
      .filter(s => s.score > 5)
      .sort((a, b) => b.score - a.score);
    const topN = Math.max(1, Math.ceil(scored.length * 0.2));
    return new Set(scored.slice(0, topN).map(s => s.id));
  }, [articles, counts]);
  const isPopular = (it: Item) => !!it.dbId && popularIds.has(it.dbId);
  const countsOf = (it: Item) => (it.dbId ? counts[it.dbId] : undefined);

  const activeLabel = CAT_LABEL[selectedCategory];

  return (
    <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 animate-in fade-in duration-500">
      <Helmet>
        <title>Actualités Financières BRVM et UEMOA | AfriBourse</title>
        <meta name="description" content="Toute l'actualité boursière de la BRVM et de l'UEMOA : résultats d'entreprises, dividendes, analyses sectorielles et nouvelles macroéconomiques d'Afrique de l'Ouest." />
        <meta name="keywords" content="brvm, brvm actualités, brvm news, brvm aujourd'hui, brvm action news, actualités brvm, brvm dividende, résultats brvm, brvm marché, brvm analyse, news bourse afrique, UEMOA actualités, dividendes BRVM, résultats entreprises BRVM" />
        <link rel="canonical" href={`${SITE_URL}/news`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="Actualités Financières BRVM et UEMOA | AfriBourse" />
        <meta property="og:description" content="L'essentiel de l'information boursière de l'UEMOA : résultats, dividendes, analyses et actualités macroéconomiques." />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={`${SITE_URL}/news`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content="@AfriBourse" />
        <meta name="twitter:title" content="Actualités BRVM & UEMOA | AfriBourse" />
        <meta name="twitter:description" content="Résultats, dividendes et analyses sectorielles de la bourse d'Afrique de l'Ouest." />
        <meta name="twitter:image" content={OG_IMAGE} />
        <script type="application/ld+json">{JSON.stringify({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          "itemListElement": [
            { "@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.africbourse.com/" },
            { "@type": "ListItem", "position": 2, "name": "Actualités Financières", "item": "https://www.africbourse.com/news" }
          ]
        })}</script>
      </Helmet>

      {/* Bandeau nouvelles analyses */}
      {bannerVisible && newBrvmCount > 0 && (
        <div className="flex items-center justify-between border-l-4 border-brand-500 bg-brand-50/60 rounded-r-lg px-4 py-3 mb-6">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-brand-500" />
            </span>
            <span className="text-sm font-semibold text-brand-800">
              {newBrvmCount} nouvelle{newBrvmCount > 1 ? 's' : ''} analyse{newBrvmCount > 1 ? 's' : ''} publiée{newBrvmCount > 1 ? 's' : ''}
            </span>
          </div>
          <button onClick={() => setBannerVisible(false)} className="text-slate-400 hover:text-navy-700 p-1 rounded" aria-label="Fermer">
            <X size={14} />
          </button>
        </div>
      )}

      {/* En-tête */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6 pb-6 border-b border-navy-700/10">
        <div>
          <h1 className="text-3xl font-extrabold text-navy-700">Actualités financières</h1>
          <p className="text-slate-500 mt-1">L'essentiel de l'information boursière de l'UEMOA.</p>
        </div>
        <div className="relative w-full md:w-96">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Article, ticker (BICC, BOABF…), thème…"
            aria-label="Rechercher un article"
            className="w-full pl-10 pr-9 py-2.5 text-sm bg-white border border-navy-700/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 placeholder:text-slate-400"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy-700" aria-label="Effacer la recherche">
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="lg:grid lg:grid-cols-[210px_minmax(0,1fr)] xl:grid-cols-[210px_minmax(0,1fr)_380px] lg:gap-8 xl:gap-10">
        {/* Rubriques : barre latérale (ordinateur), défilement horizontal (mobile) */}
        <nav aria-label="Rubriques" className="mb-6 lg:mb-0">
          <div className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto no-scrollbar lg:pb-4">
            <p className="hidden lg:block mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Rubriques</p>
            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
              {visibleCats.map(c => {
                const Icon = c.icon;
                const active = selectedCategory === c.slug;
                return (
                  <li key={c.slug} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory(c.slug)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors lg:border-l-2 lg:rounded-l-none ${
                        active
                          ? 'bg-navy-700/[0.06] text-navy-700 lg:border-brand-500'
                          : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.03] lg:border-transparent'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                      {c.label}
                      {!loading && (
                        <span className={`ml-auto pl-2 text-xs tabular-nums ${active ? 'text-navy-700' : 'text-slate-400'}`}>{catCounts[c.slug] ?? 0}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            {/* Sondage sous les rubriques (ordinateur) */}
            <div className="hidden lg:block mt-6">
              <Suspense fallback={null}><NewsInterestPoll /></Suspense>
            </div>
          </div>
        </nav>

        <main ref={mainRef} className="min-w-0 scroll-mt-24">
          {loading ? (
            <div className="grid gap-8 md:grid-cols-2 animate-pulse" aria-busy="true">
              {[0, 1].map(i => (
                <div key={i}>
                  <div className="aspect-[16/10] rounded-xl bg-slate-100" />
                  <div className="mt-4 h-7 w-4/5 rounded bg-slate-100" />
                  <div className="mt-2 h-4 w-3/5 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* Résultats 2025 : fiches fondamentales */}
              {selectedCategory === 'resultats' && !q && NEWS_DATA.length > 0 && (
                <section className="mb-10">
                  <div className="flex items-center gap-2 mb-5">
                    <BarChart2 size={18} className="text-brand-600" aria-hidden="true" />
                    <h2 className="text-lg font-extrabold text-navy-700">Résultats annuels 2025</h2>
                    <span className="text-xs text-slate-500">Fondamentaux BRVM</span>
                  </div>
                  <Suspense fallback={<div className="h-40 rounded-lg bg-slate-50 animate-pulse" />}><FundamentalsGrid /></Suspense>
                </section>
              )}

              {/* À la une */}
              {lead && (
                <section aria-label="À la une" className="pb-8">
                  <LeadArticle item={lead} counts={countsOf(lead)} popular={isPopular(lead)} />
                </section>
              )}

              {/* Rangée de 4 articles */}
              {carousel.length > 0 && (
                <section aria-label="Autres articles à la une" className="pb-8 mb-2 border-b border-navy-700/10">
                  <ArticleCarousel items={carousel} />
                </section>
              )}

              {/* Liste des autres articles */}
              {listItems.length > 0 && (
                <section aria-label={q ? 'Résultats de recherche' : `Autres articles${selectedCategory !== 'all' ? ` — ${activeLabel}` : ''}`}>
                  {q && <p className="pt-2 text-sm text-slate-500">{filtered.length} résultat{filtered.length > 1 ? 's' : ''} pour « {search.trim()} »</p>}
                  <div className="divide-y divide-navy-700/10">
                    {listItems.map(it => <ArticleListItem key={it.key} item={it} counts={countsOf(it)} popular={isPopular(it)} />)}
                  </div>
                </section>
              )}

              {/* Pagination */}
              {pageCount > 1 && (
                <nav aria-label="Pagination des articles" className="mt-8 flex flex-wrap items-center justify-center gap-1.5">
                  <button type="button" onClick={() => goTo(current - 1)} disabled={current === 1}
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Précédent
                  </button>
                  {pageNumbers(current, pageCount).map((n, i) =>
                    n === '…' ? (
                      <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                    ) : (
                      <button key={n} type="button" onClick={() => goTo(n)} aria-current={n === current ? 'page' : undefined}
                        className={`h-9 min-w-9 px-3 rounded-lg text-sm font-semibold tabular-nums transition-colors ${
                          n === current ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-700/[0.05]'
                        }`}>
                        {n}
                      </button>
                    ),
                  )}
                  <button type="button" onClick={() => goTo(current + 1)} disabled={current === pageCount}
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                    Suivant <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </nav>
              )}

              {/* Sondage (mobile : après les articles) */}
              <div className="lg:hidden mt-12 max-w-md">
                <Suspense fallback={null}><NewsInterestPoll /></Suspense>
              </div>

              {/* Aucun résultat */}
              {filtered.length === 0 && !(selectedCategory === 'resultats' && !q) && (
                <div className="py-16 text-center">
                  <Newspaper className="w-10 h-10 mx-auto text-slate-300 mb-3" aria-hidden="true" />
                  <p className="text-slate-500">
                    {q ? `Aucun résultat pour « ${search.trim()} ».` : 'Aucun article pour le moment.'}
                  </p>
                </div>
              )}
            </>
          )}
        </main>

        {/* Marchés BRVM + SIMBA (droite ; sous les articles en dessous de 1280 px) */}
        <aside aria-label="Marchés" className="mt-12 lg:col-start-2 xl:col-start-3 xl:row-start-1 xl:mt-0">
          <div className="xl:sticky xl:top-24 border-t border-navy-700/10 pt-5 xl:border-t-0 xl:pt-0">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-3">Marchés BRVM</h2>
            <Suspense fallback={<div className="h-80 rounded-lg bg-navy-700/[0.03] animate-pulse" />}>
            <NewsMarketPanel onAskSimba={() => setShowSimba(true)} focusTickers={lead?.tickers ?? []} focusTitle={lead?.title} />
            </Suspense>
          </div>
        </aside>
      </div>

      {showSimba && (
      <Suspense fallback={null}>
      <AITutor
        isOpen={showSimba}
        onClose={() => setShowSimba(false)}
        userContext={{ currentModule: 'Actualités du marché BRVM' }}
        custom={{
          contextKey: 'news',
          role: 'Actualités',
          subtitle: 'Marchés & actualités BRVM',
          welcome: "Bonjour, je suis **SIMBA**. Une actualité vous intrigue ? Je vous explique ce qu'elle signifie pour le marché et pour les actions concernées.",
          placeholder: 'Posez votre question sur l\u2019actualité…',
          suggestions: [
            { label: 'Que retenir du marché cette semaine ?', prompt: 'Quels sont les faits marquants de la BRVM cette semaine et que faut-il en retenir ?' },
            { label: 'Comment lire une publication de résultats ?', prompt: 'Comment analyser une publication de résultats annuels d\u2019une société cotée à la BRVM ?' },
            { label: 'Un dividende annoncé : que faire ?', prompt: 'Une société annonce son dividende : comment l\u2019interpréter et quelles dates surveiller ?' },
          ],
        }}
      />
      </Suspense>
      )}

      {selectedDBArticle && <DBArticlePanel article={selectedDBArticle} onClose={() => setSelectedDBArticle(null)} />}
    </div>
  );
}
