import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  Calendar, Clock, ArrowLeft, Tag, Share2,
  ExternalLink, TrendingUp, TrendingDown, BarChart2,
} from 'lucide-react';
import { API_BASE_URL, authFetch } from '../config/api';
import OptimizedImage from './ui/OptimizedImage';
import { BlockRenderer } from './BlockRenderer';
import { BRVM_NEWS, BRVMArticle, ImpactType, ContentBlock } from '../data/brvm2026News';
import ArticleInteractions from './ArticleInteractions';
import HtmlArticleRenderer from './HtmlArticleRenderer';
import RelatedArticles from './news/RelatedArticles';
import WhatsAppGroupCTA from './WhatsAppGroupCTA';
import NewsAuthGate from './news/NewsAuthGate';
import ResearchNoteGate, { type NoteAccess } from './news/ResearchNoteGate';
import { useAuth } from '../contexts/AuthContext';
import { isSearchCrawler, PAYWALL_CLASS, paywallJsonLd, useCompanyNames, buildTickerSeo, withMention } from './news/articleSeo';

const SITE_URL = 'https://www.africbourse.com';

// ── Types ──────────────────────────────────────────────────────────────────────

type DBArticle = {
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
  image_url: string | null;
  is_featured: boolean;
  published_at: string | null;
  /** Notes de recherche seulement : droits du lecteur, décidés par le serveur */
  note?: NoteAccess;
  read_time?: number;
};

// ── Helpers ────────────────────────────────────────────────────────────────────

const CAT_LABELS: Record<string, string> = {
  marches: 'Marchés', analyse: 'Analyse', startup: 'Startup',
  economie: 'Économie', interview: 'Interview',
  resultats: 'Résultats 2025', dividendes: 'Dividendes', 'note-recherche': 'Note de recherche',
};

// Rubrique : petit libellé orange en capitales (même style que la page Actualités)
const CAT_CLASS = 'text-[11px] font-bold uppercase tracking-wider text-brand-700';

const IMPACT_STYLES: Record<ImpactType, string> = {
  Positif: 'text-green-700',
  Négatif: 'text-red-600',
  Neutre:  'text-slate-500',
  Mixte:   'text-brand-700',
};

const IMPACT_DOT: Record<ImpactType, string> = {
  Positif: 'bg-green-500',
  Négatif: 'bg-red-500',
  Neutre:  'bg-slate-400',
  Mixte:   'bg-brand-500',
};

function catLabel(cat: string | null) {
  if (!cat) return 'Non classé';
  return CAT_LABELS[cat.toLowerCase()] ?? cat.charAt(0).toUpperCase() + cat.slice(1);
}


function calcReadTime(s: string | null) {
  const m = s?.match(/<meta\s+name=["']reading-time["']\s+content=["'](\d+)["']/i);
  if (m) return +m[1];
  return Math.ceil((s ? s.split(/\s+/).length : 0) / 200) || 3;
}

// ── Composants partagés ────────────────────────────────────────────────────────

function ShareButton() {
  const [copied, setCopied] = useState(false);
  function handle() {
    const url = window.location.href;
    if (navigator.share) { navigator.share({ url }); }
    else { navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }
  }
  return (
    <button
      onClick={handle}
      className="w-full flex items-center justify-center gap-2 bg-navy-700 hover:bg-navy-800 text-white text-sm font-semibold py-2.5 rounded-lg transition-colors"
    >
      <Share2 size={14} aria-hidden="true" />
      {copied ? 'Lien copié !' : 'Copier le lien'}
    </button>
  );
}

// ── Page article DB ────────────────────────────────────────────────────────────

function DBArticlePage({ article, onReload }: { article: DBArticle; onReload: () => void }) {
  const { isLoggedIn, loading: authLoading } = useAuth();
  const crawler = isSearchCrawler();
  const noteLocked = !!article.note?.locked;
  const gated = noteLocked || (!authLoading && !isLoggedIn && !crawler);
  // Article réservé aux membres → déclaré comme contenu payant aux moteurs
  const membersOnly = !isLoggedIn || !!article.note;

  const blocks: ContentBlock[] | null = (() => {
    if (!article.rich_content) return null;
    try { return JSON.parse(article.rich_content); } catch { return null; }
  })();

  // Comptage de vue (dédup par session) — uniquement pour les utilisateurs connectés
  useEffect(() => {
    if (gated) return;
    try {
      const key = `viewed:${article.id}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
      fetch(`${API_BASE_URL}/articles/${encodeURIComponent(article.id)}/view`, { method: 'POST' }).catch(() => {});
    } catch { /* ignore */ }
  }, [article.id, gated]);

  const canonicalUrl = `${SITE_URL}/news/${article.slug || article.id}`;
  const tickerNames = useCompanyNames(article.tickers ?? []);
  const tickerSeo = buildTickerSeo(article.tickers ?? [], tickerNames);
  const metaDescription = withMention(article.summary ?? article.title, tickerSeo.mention);
  const ogImage = article.image_url ?? `https://afribourse-api.onrender.com/api/og/image/page/news`;
  const publishedIso = article.published_at ? new Date(article.published_at).toISOString() : undefined;
  const formattedDate = article.published_at
    ? new Date(article.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  const readTime = article.read_time ?? calcReadTime(article.content ?? article.rich_content);

  // Les analyses HTML autonomes (article.content) sont conçues pleine largeur :
  // on les rend sans la sidebar pour qu'elles respirent au lieu d'être étirées
  // dans la colonne 1fr. Ne s'applique pas au contenu par blocs ni au mur d'inscription.
  const isHtmlArticle = !gated && !blocks && !!article.content;

  const headerBlock = (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        {article.category && <span className={CAT_CLASS}>{catLabel(article.category)}</span>}
        {article.is_featured && (
          <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">À la une</span>
        )}
        {article.tickers?.slice(0, 4).map(t => (
          <Link key={t} to={`/stock/${t}`} className="rounded bg-navy-700/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-bold text-navy-700 hover:bg-navy-700/10">{t}</Link>
        ))}
      </div>

      <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-extrabold text-navy-700 leading-[1.15] mb-5">{article.title}</h1>

      <div className="flex items-center gap-4 text-sm text-slate-500 mb-8 flex-wrap border-b border-navy-700/10 pb-6">
        <span className="font-semibold text-navy-700">{article.author ?? 'AfriBourse'}</span>
        {formattedDate && <span className="flex items-center gap-1.5"><Calendar size={13} aria-hidden="true" />{formattedDate}</span>}
        <span className="flex items-center gap-1.5"><Clock size={13} aria-hidden="true" />{readTime} min de lecture</span>
      </div>

      {article.summary && (
        <p className="text-lg text-slate-700 leading-relaxed mb-8 font-medium border-l-4 border-brand-500 pl-5">{article.summary}</p>
      )}
    </>
  );

  const footerNote = (
    <p className="text-[11px] text-slate-400 border-t border-navy-700/10 pt-6 mt-8">
      {article.author ?? 'AfriBourse'} · {article.source ?? 'AfriBourse Research'} · Informations éducatives uniquement.
    </p>
  );

  return (
    <>
      <Helmet>
        <title>{article.title} | AfriBourse</title>
        <meta name="description" content={metaDescription} />
        <meta name="keywords" content={tickerSeo.keywords} />
        <link rel="canonical" href={canonicalUrl} />
        <meta property="og:type" content="article" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content={article.title} />
        <meta property="og:description" content={article.summary ?? article.title} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={canonicalUrl} />
        {publishedIso && <meta property="article:published_time" content={publishedIso} />}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={article.title} />
        <meta name="twitter:description" content={article.summary ?? article.title} />
        <meta name="twitter:image" content={ogImage} />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org', '@type': 'NewsArticle',
          headline: article.title, description: article.summary ?? undefined,
          image: article.image_url ?? undefined, datePublished: publishedIso,
          author: { '@type': 'Person', name: article.author ?? 'AfriBourse' },
          publisher: { '@type': 'Organization', name: 'AfriBourse', url: SITE_URL },
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
          ...(tickerSeo.about.length ? { about: tickerSeo.about } : {}),
          ...(membersOnly ? paywallJsonLd : {}),
        })}</script>
      </Helmet>

      {article.image_url && (
        <div className="w-full bg-navy-900" style={{ maxHeight: 480, overflow: 'hidden' }}>
          <OptimizedImage src={article.image_url} alt={article.title} className="w-full object-cover" style={{ maxHeight: 480, objectPosition: 'center top' }} priority />
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 animate-in fade-in duration-500">
        <div className="mb-6">
          <Link to="/news" className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors">
            <ArrowLeft size={14} aria-hidden="true" /> Actualités
          </Link>
        </div>

        {isHtmlArticle ? (
          /* ── Analyse HTML — pleine largeur, sans sidebar ── */
          <div className="min-w-0">
            <div className="max-w-4xl mx-auto">{headerBlock}</div>

            <div className="mt-2">
              <div className={PAYWALL_CLASS}><HtmlArticleRenderer html={article.content!} brandTheme /></div>
            </div>

            <div className="max-w-4xl mx-auto">
              <WhatsAppGroupCTA placement="article" className="mt-10" />
              <div className="mt-12"><ArticleInteractions articleId={article.id} /></div>
              <RelatedArticles articleId={article.id} tickers={article.tickers} category={article.category} />
              {footerNote}
            </div>
          </div>
        ) : (
        <div className="lg:grid lg:grid-cols-[1fr_300px] xl:grid-cols-[1fr_340px] lg:gap-12">
          <div className="min-w-0">
            {headerBlock}

            {noteLocked ? (
              authLoading ? <div className="h-48 rounded-lg bg-slate-50 animate-pulse" /> : <ResearchNoteGate note={article.note!} title={article.title} isLoggedIn={isLoggedIn} onUnlocked={onReload} />
            ) : gated ? (
              <NewsAuthGate variant="article" />
            ) : (
              <>
                <div className={PAYWALL_CLASS}>
                  {blocks ? (
                    <BlockRenderer blocks={blocks} variant="module" />
                  ) : article.content ? (
                    <HtmlArticleRenderer html={article.content} brandTheme />
                  ) : (
                    <p className="text-slate-400 italic">Aucun contenu disponible.</p>
                  )}
                </div>

                <WhatsAppGroupCTA placement="article" className="mt-10" />

                <div className="mt-12"><ArticleInteractions articleId={article.id} /></div>

                <RelatedArticles articleId={article.id} tickers={article.tickers} category={article.category} />
              </>
            )}

            {footerNote}
          </div>

          <aside className="hidden lg:block">
            <div className="sticky top-24 space-y-5">
              <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Partager</p>
                <ShareButton />
              </div>

              {article.tickers?.length > 0 && (
                <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                  <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Valeurs citées</p>
                  <div className="flex flex-col gap-0.5">
                    {article.tickers.map(t => (
                      <Link key={t} to={`/stock/${t}`} className="flex items-center justify-between group rounded-lg px-2 py-2 -mx-2 hover:bg-navy-700/[0.04] transition-colors">
                        <div className="flex items-center gap-2"><Tag size={12} className="text-brand-600" aria-hidden="true" /><span className="font-mono text-sm font-bold text-navy-700">{t}</span></div>
                        <ExternalLink size={12} className="text-slate-300 group-hover:text-brand-600 transition-colors" aria-hidden="true" />
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">À propos</p>
                <dl className="space-y-3 text-sm">
                  {article.author && <div><dt className="text-xs text-slate-500 mb-0.5">Auteur</dt><dd className="font-semibold text-navy-700">{article.author}</dd></div>}
                  {formattedDate && <div><dt className="text-xs text-slate-500 mb-0.5">Publié le</dt><dd className="font-semibold text-navy-700">{formattedDate}</dd></div>}
                  {article.category && <div><dt className="text-xs text-slate-500 mb-0.5">Rubrique</dt><dd className={CAT_CLASS}>{catLabel(article.category)}</dd></div>}
                  <div><dt className="text-xs text-slate-500 mb-0.5">Temps de lecture</dt><dd className="font-semibold text-navy-700">{readTime} min</dd></div>
                </dl>
              </div>

              <Link to="/news" className="flex items-center gap-2 pt-5 border-t border-navy-700/10 text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors">
                <ArrowLeft size={14} aria-hidden="true" /> Toutes les actualités
              </Link>
            </div>
          </aside>
        </div>
        )}

        {article.tickers?.length > 0 && (
          <div className="lg:hidden mt-8 pt-6 border-t border-navy-700/10">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Valeurs citées</p>
            <div className="flex flex-wrap gap-2">
              {article.tickers.map(t => (
                <Link key={t} to={`/stock/${t}`} className="inline-flex items-center gap-1 font-mono text-xs font-bold bg-navy-700/[0.06] text-navy-700 px-2.5 py-1 rounded-lg hover:bg-navy-700/10 transition-colors">
                  <Tag size={10} className="text-brand-600" aria-hidden="true" />{t}
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ── Page article BRVM statique ─────────────────────────────────────────────────

function BRVMArticlePage({ article }: { article: BRVMArticle }) {
  const canonicalUrl = `${SITE_URL}/news/${article.id}`;
  const tickerList = article.tickers.map(t => t.ticker);
  const tickerNames = useCompanyNames(tickerList);
  const tickerSeo = buildTickerSeo(tickerList, tickerNames);
  const metaDescription = withMention(article.summary, tickerSeo.mention);
  const ogImage = article.image_url ?? `https://afribourse-api.onrender.com/api/og/image/page/news`;
  const publishedIso = new Date(article.publishedAt).toISOString();
  const formattedDate = new Date(article.publishedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const posCount = article.tickers.filter(t => t.impact === 'Positif').length;
  const negCount = article.tickers.filter(t => t.impact === 'Négatif').length;


  return (
    <>
      <Helmet>
        <title>{article.title} | AfriBourse</title>
        <meta name="description" content={metaDescription} />
        <meta name="keywords" content={[tickerSeo.keywords, ...article.tags].join(', ')} />
        <link rel="canonical" href={canonicalUrl} />
        <meta property="og:type" content="article" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content={article.title} />
        <meta property="og:description" content={article.summary} />
        <meta property="og:image" content={ogImage} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="article:published_time" content={publishedIso} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={article.title} />
        <meta name="twitter:description" content={article.summary} />
        <meta name="twitter:image" content={ogImage} />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org', '@type': 'NewsArticle',
          headline: article.title, description: article.summary,
          image: article.image_url ?? undefined, datePublished: publishedIso,
          author: { '@type': 'Organization', name: 'AfriBourse Research' },
          publisher: { '@type': 'Organization', name: 'AfriBourse', url: SITE_URL },
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
          keywords: article.tags.join(', '),
          ...(tickerSeo.about.length ? { about: tickerSeo.about } : {}),
        })}</script>
      </Helmet>

      {article.image_url && (
        <div className="w-full bg-navy-900" style={{ maxHeight: 480, overflow: 'hidden' }}>
          <img src={article.image_url} alt={article.title} className="w-full object-cover" style={{ maxHeight: 480, objectPosition: 'center top' }} />
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 animate-in fade-in duration-500">
        <div className="mb-6">
          <Link to="/news" className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors">
            <ArrowLeft size={14} aria-hidden="true" /> Actualités
          </Link>
        </div>

        <div className="lg:grid lg:grid-cols-[1fr_300px] xl:grid-cols-[1fr_340px] lg:gap-12">
          {/* ── Colonne principale ── */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <span className={CAT_CLASS}>{article.category}</span>
              {article.isFeatured && (
                <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">À la une</span>
              )}
            </div>

            <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-extrabold text-navy-700 leading-[1.15] mb-5">{article.title}</h1>

            <div className="flex items-center gap-4 text-sm text-slate-500 mb-8 flex-wrap border-b border-navy-700/10 pb-6">
              <span className="font-semibold text-navy-700">AfriBourse Research</span>
              <span className="flex items-center gap-1.5"><Calendar size={13} aria-hidden="true" />{formattedDate}</span>
              {posCount > 0 && <span className="flex items-center gap-1 text-green-600"><TrendingUp size={13} />{posCount} positif{posCount > 1 ? 's' : ''}</span>}
              {negCount > 0 && <span className="flex items-center gap-1 text-red-500"><TrendingDown size={13} />{negCount} négatif{negCount > 1 ? 's' : ''}</span>}
            </div>

            {/* Lead */}
            <p className="text-lg text-slate-700 leading-relaxed mb-8 font-medium border-l-4 border-brand-500 pl-5 py-1">
              {article.summary}
            </p>

            {/* Corps riche */}
            {article.richContent ? (
              <BlockRenderer blocks={article.richContent} variant="module" />
            ) : article.content ? (
              <div className="prose prose-slate prose-lg max-w-none">
                {article.content.split('\n\n').map((p, i) =>
                  p.trim() ? <p key={i} className="text-slate-700 leading-relaxed">{p.trim()}</p> : null
                )}
              </div>
            ) : null}

            {/* Tableau d'impact des tickers */}
            {article.tickers.length > 0 && (
              <div className="mt-10">
                <h2 className="flex items-center gap-2 text-xl font-extrabold text-navy-700 mb-4">
                  <BarChart2 size={18} className="text-brand-600" aria-hidden="true" /> Actions concernées
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b-2 border-navy-700/15 text-xs text-slate-500">
                        <th className="text-left py-2.5 pr-4 font-semibold">Action</th>
                        <th className="px-4 py-2.5 font-semibold text-left">Impact</th>
                        <th className="text-left py-2.5 pl-4 font-semibold">Analyse</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-navy-700/[0.07]">
                      {article.tickers.map(t => (
                        <tr key={t.ticker}>
                          <td className="py-3 pr-4 align-top">
                            <Link to={`/stock/${t.ticker}`} className="font-mono font-bold text-navy-700 bg-navy-700/[0.06] hover:bg-navy-700/10 px-2 py-0.5 rounded text-xs transition-colors">{t.ticker}</Link>
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${IMPACT_STYLES[t.impact]}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${IMPACT_DOT[t.impact]}`} aria-hidden="true" />
                              {t.impact}
                            </span>
                          </td>
                          <td className="py-3 pl-4 text-slate-600 text-sm leading-relaxed">{t.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="mt-12"><ArticleInteractions articleId={article.id} /></div>

            <p className="text-[11px] text-slate-400 border-t border-navy-700/10 pt-6 mt-8">
              AfriBourse Research · Sources : publications officielles BRVM · Informations éducatives uniquement.
            </p>
          </div>

          {/* ── Sidebar desktop ── */}
          <aside className="hidden lg:block">
            <div className="sticky top-24 space-y-5">
              <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Partager</p>
                <ShareButton />
              </div>

              {/* Tickers liés */}
              {article.tickers.length > 0 && (
                <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                  <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Valeurs citées</p>
                  <div className="flex flex-col gap-0.5">
                    {article.tickers.map(t => (
                      <Link key={t.ticker} to={`/stock/${t.ticker}`} className="flex items-center justify-between group rounded-lg px-2 py-2 -mx-2 hover:bg-navy-700/[0.04] transition-colors">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${IMPACT_DOT[t.impact]}`} aria-hidden="true" />
                          <span className="font-mono text-sm font-bold text-navy-700">{t.ticker}</span>
                        </div>
                        <span className={`text-[11px] font-semibold ${IMPACT_STYLES[t.impact]}`}>{t.impact}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Infos */}
              <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">À propos</p>
                <dl className="space-y-3 text-sm">
                  <div><dt className="text-xs text-slate-500 mb-0.5">Source</dt><dd className="font-semibold text-navy-700">AfriBourse Research</dd></div>
                  <div><dt className="text-xs text-slate-500 mb-0.5">Publié le</dt><dd className="font-semibold text-navy-700">{formattedDate}</dd></div>
                  <div><dt className="text-xs text-slate-500 mb-0.5">Rubrique</dt><dd className={CAT_CLASS}>{article.category}</dd></div>
                </dl>
              </div>

              {/* Sources */}
              {article.sources.length > 0 && (
                <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                  <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Sources</p>
                  <ul className="space-y-2">
                    {article.sources.map((s, i) => (
                      <li key={i} className="text-xs text-slate-500 flex items-start gap-2">
                        <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0" aria-hidden="true" />
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Tags */}
              {article.tags.length > 0 && (
                <div className="pt-5 border-t border-navy-700/10 first:border-t-0 first:pt-0">
                  <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3">Tags</p>
                  <div className="flex flex-wrap gap-1.5">
                    {article.tags.map(t => (
                      <span key={t} className="text-[11px] text-slate-500">#{t}</span>
                    ))}
                  </div>
                </div>
              )}

              <Link to="/news" className="flex items-center gap-2 pt-5 border-t border-navy-700/10 text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors">
                <ArrowLeft size={14} aria-hidden="true" /> Toutes les actualités
              </Link>
            </div>
          </aside>
        </div>

        {/* Tags + sources mobile */}
        <div className="lg:hidden mt-8 pt-6 border-t border-navy-700/10 space-y-4">
          {article.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {article.tags.map(t => (
                <span key={t} className="text-[11px] text-slate-500">#{t}</span>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── Composant principal ────────────────────────────────────────────────────────

export default function NewsDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [dbArticle, setDbArticle] = useState<DBArticle | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const { isLoggedIn, loading: authLoading } = useAuth();
  const [reload, setReload] = useState(0);

  // Vérifier d'abord si c'est un article BRVM statique
  const brvmArticle = slug ? BRVM_NEWS.find(a => a.id === slug) ?? null : null;

  useEffect(() => {
    if (brvmArticle) { setLoading(false); return; }
    if (!slug) { setLoading(false); setNotFound(true); return; }

    setLoading(true);
    setNotFound(false);
    authFetch(`${API_BASE_URL}/news/${slug}`)
      .then(res => {
        if (res.status === 404) { setNotFound(true); return null; }
        if (!res.ok) throw new Error(`Erreur ${res.status}`);
        return res.json();
      })
      .then(data => { if (data) setDbArticle(data); })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [slug, brvmArticle, reload]);

  // Note demandée avant que la session soit rétablie : on la redemande une fois connecté
  const askedAgainFor = useRef<string | null>(null);
  useEffect(() => {
    if (authLoading || !isLoggedIn || !dbArticle?.note?.locked || askedAgainFor.current === dbArticle.id) return;
    askedAgainFor.current = dbArticle.id;
    setReload(n => n + 1);
  }, [authLoading, isLoggedIn, dbArticle]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-navy-700/10 border-t-brand-500" role="status" aria-label="Chargement de l'article" />
      </div>
    );
  }

  if (brvmArticle) return <BRVMArticlePage article={brvmArticle} />;

  if (notFound || !dbArticle) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center">
        <p className="text-5xl font-extrabold text-navy-700/15 mb-4">404</p>
        <p className="text-slate-600 mb-6">Article introuvable ou supprimé.</p>
        <Link to="/news" className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800">
          <ArrowLeft size={14} /> Retour aux actualités
        </Link>
      </div>
    );
  }

  return <DBArticlePage article={dbArticle} onReload={() => setReload(n => n + 1)} />;
}
