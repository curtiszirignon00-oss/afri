import { useState } from 'react';
import { Clock, Newspaper, Heart, MessageCircle, Eye, Flame } from 'lucide-react';
import {
  getCategoryLabel, formatTimeAgo, calcReadTime,
  isNewArticle, stripHtml, type ArticleCounts,
} from './newsHelpers';

// Type structurel minimal — compatible avec le NewsArticle de NewsPage
export interface NewsCardArticle {
  id: string;
  title: string;
  summary: string | null;
  content: string | null;
  category: string | null;
  tickers: string[];
  image_url: string | null;
  is_featured: boolean;
  published_at: string | null;
  /** Liste légère (?light=1) */
  excerpt?: string;
  read_time?: number;
}

interface Props {
  article: NewsCardArticle;
  counts?: ArticleCounts;
  popular?: boolean;
  onOpen: () => void;
  compact?: boolean;
}

/** Article sans carte : image arrondie, rubrique orange, titre bleu marine (charte de la page Actualités). */
export default function NewsArticleCard({ article, counts, popular, onOpen, compact }: Props) {
  const teaser = article.excerpt ?? (article.summary?.trim() || stripHtml(article.content));
  const readTime = article.read_time ?? calcReadTime(article.content);
  const [broken, setBroken] = useState(false);

  return (
    <article
      onClick={onOpen}
      role="link"
      tabIndex={0}
      aria-label={article.title}
      onKeyDown={e => { if (e.key === 'Enter') onOpen(); }}
      className="group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-xl"
    >
      <div className={`${compact ? 'aspect-[16/9]' : 'aspect-[16/10]'} overflow-hidden rounded-xl bg-navy-700/[0.06]`}>
        {article.image_url && !broken ? (
          <img src={article.image_url} alt="" loading="lazy" onError={() => setBroken(true)}
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Newspaper className="w-8 h-8 text-navy-700/20" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="pt-3">
        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
          {isNewArticle(article.published_at) && (
            <span className="rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">Nouveau</span>
          )}
          <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{getCategoryLabel(article.category)}</span>
          {article.tickers?.slice(0, 3).map(t => (
            <span key={t} className="rounded bg-navy-700/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-700">{t}</span>
          ))}
        </div>

        <h4 className="text-[15px] font-bold leading-snug text-navy-700 transition-colors group-hover:text-brand-700 line-clamp-3">
          {article.title}
        </h4>

        {!compact && teaser && <p className="mt-1.5 text-sm text-slate-500 line-clamp-2">{teaser}</p>}

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          {article.published_at && <span>Il y a {formatTimeAgo(article.published_at)}</span>}
          <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" aria-hidden="true" />{readTime} min</span>
          {counts?.views ? <span className="inline-flex items-center gap-0.5"><Eye className="w-3 h-3" aria-hidden="true" />{counts.views}</span> : null}
          {counts?.likes ? <span className="inline-flex items-center gap-0.5"><Heart className="w-3 h-3" aria-hidden="true" />{counts.likes}</span> : null}
          {counts?.comments ? <span className="inline-flex items-center gap-0.5"><MessageCircle className="w-3 h-3" aria-hidden="true" />{counts.comments}</span> : null}
          {popular && <span className="inline-flex items-center gap-1 font-semibold text-brand-700"><Flame className="w-3 h-3" aria-hidden="true" />Populaire</span>}
        </div>
      </div>
    </article>
  );
}
