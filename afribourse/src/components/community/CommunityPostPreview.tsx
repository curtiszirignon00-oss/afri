// src/components/community/CommunityPostPreview.tsx
// Aperçus des publications de communauté, façon page Actualités :
// vignette (vidéo, image ou image du HTML), rubrique, titre, extrait, méta.
// Un clic ouvre la publication sur sa page dédiée (/communities/post/:id).
import { useState } from 'react';
import {
    Heart, MessageCircle, Pin, Lock, Play, FileText, type LucideIcon, MessageSquare,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { fr } from 'date-fns/locale';
import type { CommunityPost } from '../../hooks/useCommunity';
import { SECTION_CONFIG } from '../../config/communitySections';

const TYPE_LABELS: Record<string, string> = {
    ANALYSIS: 'Analyse', TRANSACTION: 'Transaction', OPINION: 'Opinion', QUESTION: 'Question',
    ACHIEVEMENT: 'Badge', ARTICLE: 'Article', TASK_LIST: 'Tâches', SURVEY: 'Sondage',
};

function youtubeId(url?: string): string | null {
    if (!url) return null;
    const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{11})/);
    return m ? m[1] : null;
}

/** Vignette : miniature YouTube > 1re image > 1re <img> du contenu HTML. */
export function postThumbnail(post: CommunityPost): string | null {
    const yt = youtubeId(post.video_url);
    if (yt) return `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`;
    if (post.images?.length) return post.images[0];
    const m = post.content?.match(/<img[^>]+src=["']([^"']+)["']/i);
    return m ? m[1] : null;
}

function stripHtml(s: string): string {
    return s.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
}

/** Titre + extrait : sans titre, la 1re phrase du texte sert de titre. */
export function postTitleAndExcerpt(post: CommunityPost): { title: string; excerpt: string } {
    const text = stripHtml(post.content || '');
    if (post.title?.trim()) return { title: post.title.trim(), excerpt: text };
    const cut = text.search(/[.!?\n](\s|$)/);
    if (cut > 15 && cut < 120) return { title: text.slice(0, cut + 1), excerpt: text.slice(cut + 1).trim() };
    return { title: text.length > 110 ? text.slice(0, 107).trimEnd() + '…' : text, excerpt: text.length > 110 ? text : '' };
}

function kicker(post: CommunityPost): { label: string; Icon: LucideIcon } {
    if (post.section && SECTION_CONFIG[post.section]) {
        const cfg = SECTION_CONFIG[post.section];
        return { label: cfg.label, Icon: cfg.icon };
    }
    return { label: TYPE_LABELS[post.type] ?? 'Publication', Icon: MessageSquare };
}

interface TileProps {
    post: CommunityPost;
    onOpen: (post: CommunityPost) => void;
    /** 'lead' : grand aperçu horizontal (1re publication), 'grid' : carte en grille */
    variant?: 'lead' | 'grid';
}

export function CommunityPostTile({ post, onOpen, variant = 'grid' }: TileProps) {
    const [broken, setBroken] = useState(false);
    const thumb = broken ? null : postThumbnail(post);
    const { title, excerpt } = postTitleAndExcerpt(post);
    const { label, Icon } = kicker(post);
    const isVideo = !!post.video_url;
    const pdfCount = post.attachments?.length ?? 0;
    const lead = variant === 'lead';

    return (
        <article
            role="link"
            tabIndex={0}
            aria-label={title}
            onClick={() => onOpen(post)}
            onKeyDown={(e) => { if (e.key === 'Enter') onOpen(post); }}
            className={`group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-xl ${lead ? 'grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-5 md:gap-6 items-center' : ''}`}
        >
            <div className={`relative overflow-hidden rounded-xl bg-navy-700 ${lead ? 'aspect-[16/9]' : 'aspect-[16/10]'}`}>
                {thumb ? (
                    <img src={thumb} alt="" loading="lazy" onError={() => setBroken(true)}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
                ) : (
                    <div className="w-full h-full flex items-center justify-center">
                        <div className="absolute -right-8 -top-8 w-32 h-32 rounded-full border-[14px] border-brand-500/15" aria-hidden="true" />
                        <Icon className={`${lead ? 'w-14 h-14' : 'w-10 h-10'} text-brand-400`} aria-hidden="true" />
                    </div>
                )}
                {isVideo && (
                    <span className="absolute inset-0 flex items-center justify-center">
                        <span className="w-14 h-14 rounded-full bg-brand-500 text-navy-900 flex items-center justify-center shadow-lg transition-transform group-hover:scale-110">
                            <Play className="w-6 h-6 ml-0.5" fill="currentColor" aria-hidden="true" />
                        </span>
                    </span>
                )}
                <span className="absolute top-2 left-2 flex gap-1.5">
                    {post.is_pinned && (
                        <span className="inline-flex items-center gap-1 rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">
                            <Pin className="w-3 h-3" aria-hidden="true" />Épinglé
                        </span>
                    )}
                    {post.metadata?.locked && (
                        <span className="inline-flex items-center gap-1 rounded bg-navy-900/80 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                            <Lock className="w-3 h-3" aria-hidden="true" />Niv. {post.metadata.unlock_level}+
                        </span>
                    )}
                </span>
            </div>

            <div className={lead ? '' : 'pt-3'}>
                <p className="flex items-center gap-1.5 mb-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-700">
                    <Icon className="w-3 h-3" aria-hidden="true" />
                    {label}
                    {isVideo && <span className="text-slate-400">· Vidéo</span>}
                </p>
                <h3 className={`font-extrabold leading-snug text-navy-700 transition-colors group-hover:text-brand-700 ${lead ? 'text-2xl line-clamp-3' : 'text-[15px] line-clamp-3'}`}>
                    {title}
                </h3>
                {excerpt && (
                    <p className={`mt-1.5 text-slate-500 ${lead ? 'text-[15px] line-clamp-3' : 'text-sm line-clamp-2'}`}>{excerpt}</p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span className="font-semibold text-navy-700">{post.author.name} {post.author.lastname}</span>
                    <span>{formatDistanceToNow(new Date(post.created_at), { addSuffix: true, locale: fr })}</span>
                    {pdfCount > 0 && (
                        <span className="inline-flex items-center gap-0.5"><FileText className="w-3 h-3" aria-hidden="true" />{pdfCount} PDF</span>
                    )}
                    {post.likes_count > 0 && (
                        <span className="inline-flex items-center gap-0.5"><Heart className="w-3 h-3" aria-hidden="true" />{post.likes_count}</span>
                    )}
                    {post.comments_count > 0 && (
                        <span className="inline-flex items-center gap-0.5"><MessageCircle className="w-3 h-3" aria-hidden="true" />{post.comments_count}</span>
                    )}
                </div>
            </div>
        </article>
    );
}
