// src/pages/CommunityPostDetailPage.tsx
import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, Heart, MessageCircle, Lock, Clock, CheckCircle, FileText, Download, TrendingUp, TrendingDown } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { fr } from 'date-fns/locale';
import { toast } from 'react-hot-toast';
import {
    useCommunityPost,
    useLikeCommunityPost,
    useUnlikeCommunityPost,
} from '../hooks/useCommunity';
import { SECTION_CONFIG } from '../config/communitySections';
import { useAuth } from '../contexts/AuthContext';
import CommunityCommentSection from '../components/community/CommunityCommentSection';
import HtmlArticleRenderer from '../components/HtmlArticleRenderer';
import { sanitizeHtml, renderVideoEmbed } from '../components/community/CommunityPostCard';
import CommunitySurveyBlock from '../components/community/CommunitySurveyBlock';
import CommunityTaskListBlock from '../components/community/CommunityTaskListBlock';

export default function CommunityPostDetailPage() {
    const { postId } = useParams<{ postId: string }>();
    const navigate = useNavigate();
    const { isLoggedIn } = useAuth();

    const { data: post, isLoading, error } = useCommunityPost(postId || '');

    const likePost = useLikeCommunityPost();
    const unlikePost = useUnlikeCommunityPost();
    const [isLiked, setIsLiked] = useState<boolean>(false);
    const [likesCount, setLikesCount] = useState<number>(0);
    // Page de lecture : les commentaires sont visibles d'emblée
    const [showComments, setShowComments] = useState(true);

    // Initialise l'état du like quand le post est chargé
    useEffect(() => {
        if (post) {
            setIsLiked(!!post.hasLiked);
            setLikesCount(post.likes_count || 0);
        }
    }, [post?.id]);

    const handleLike = async () => {
        if (!isLoggedIn || !post) {
            toast.error('Connectez-vous pour aimer ce contenu');
            return;
        }
        try {
            if (isLiked) {
                await unlikePost.mutateAsync(post.id);
                setIsLiked(false);
                setLikesCount((c) => Math.max(0, c - 1));
            } else {
                await likePost.mutateAsync(post.id);
                setIsLiked(true);
                setLikesCount((c) => c + 1);
            }
        } catch {
            toast.error('Erreur');
        }
    };

    if (isLoading) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
            </div>
        );
    }

    if (error || !post) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center px-4">
                <div className="text-center max-w-md">
                    <AlertCircle className="w-10 h-10 text-navy-700/30 mx-auto mb-3" />
                    <h2 className="text-xl font-extrabold text-navy-700 mb-2">Contenu introuvable</h2>
                    <p className="text-slate-500 mb-6">Ce contenu n'existe pas ou n'est pas accessible.</p>
                    <Link to="/communities" className="text-sm font-semibold text-navy-700 hover:text-brand-700">Retour aux communautés</Link>
                </div>
            </div>
        );
    }

    const sectionCfg = post.section ? SECTION_CONFIG[post.section] : null;
    const communitySlug = (post as any).community?.slug;
    const htmlUrl = post.metadata?.html_url;
    const htmlContent = (post as any).html_content as string | undefined;
    const locked = post.metadata?.locked;

    return (
        <div className="pb-24">
            {/* Barre supérieure */}
            <div className="border-b border-navy-700/10">
                <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
                    <button
                        onClick={() => (communitySlug ? navigate(`/communities/${communitySlug}`) : navigate('/communities'))}
                        className="flex items-center gap-1 text-slate-500 hover:text-navy-700 transition-colors"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        <span className="text-xs font-semibold">Retour à la communauté</span>
                    </button>
                    {sectionCfg && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-700"><sectionCfg.icon className="w-3.5 h-3.5" aria-hidden="true" />{sectionCfg.label}</span>
                    )}
                </div>
            </div>

            {/* En-tête du contenu (centré) */}
            <div className="max-w-4xl mx-auto px-4 pt-6">
                <div className="pb-6 mb-2">
                    {post.title && <h1 className="text-3xl font-extrabold leading-tight text-navy-700">{post.title}</h1>}

                    <div className="flex items-center gap-2 mt-3 text-sm text-slate-500">
                        <Link to={`/profile/${post.author.id}`} className="flex items-center gap-2 hover:text-navy-700">
                            <div className="w-7 h-7 rounded-full bg-navy-700 overflow-hidden flex items-center justify-center">
                                {post.author.profile?.avatar_url ? (
                                    <img src={post.author.profile.avatar_url} alt="" className="w-full h-full object-cover" />
                                ) : (
                                    <span className="text-xs font-semibold text-white">{post.author.name[0]}</span>
                                )}
                            </div>
                            <span className="font-semibold text-navy-700">{post.author.name} {post.author.lastname}</span>
                            {post.author.profile?.verified_investor && <CheckCircle className="w-4 h-4 text-brand-500" />}
                        </Link>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatDistanceToNow(new Date(post.created_at), { addSuffix: true, locale: fr })}
                        </span>
                    </div>

                    {post.content && (htmlUrl ? (
                        // Contenu riche à part : le texte sert de chapeau
                        <p className="text-slate-700 text-[17px] mt-5 whitespace-pre-wrap leading-relaxed border-l-4 border-brand-500 pl-4">{post.content}</p>
                    ) : post.metadata?.is_html ? (
                        <div className="prose prose-slate max-w-none mt-5 prose-headings:text-navy-700 prose-a:text-brand-700"
                            dangerouslySetInnerHTML={{ __html: sanitizeHtml(post.content) }} />
                    ) : (
                        <p className="text-slate-700 text-[17px] mt-5 whitespace-pre-wrap leading-relaxed">{post.content}</p>
                    ))}

                    {/* Vidéo (replays) */}
                    {post.video_url && !locked && (
                        <div className="mt-6">{renderVideoEmbed(post.video_url)}</div>
                    )}

                    {/* Images */}
                    {post.images && post.images.length > 0 && (
                        <div className={`mt-6 grid gap-3 ${post.images.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                            {post.images.map((img, i) => (
                                <a key={i} href={img} target="_blank" rel="noopener noreferrer" className="block rounded-xl overflow-hidden bg-navy-700/[0.04]">
                                    <img src={img} alt="" className="w-full max-h-[520px] object-contain" />
                                </a>
                            ))}
                        </div>
                    )}

                    {/* Pièces jointes PDF */}
                    {post.attachments && post.attachments.length > 0 && !locked && (
                        <div className="mt-6">
                            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Documents</p>
                            <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                                {post.attachments.map((att, i) => (
                                    <li key={i}>
                                        <a href={att.url} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-3 py-3">
                                            <FileText className="w-5 h-5 text-brand-600 flex-shrink-0" aria-hidden="true" />
                                            <span className="flex-1 min-w-0">
                                                <span className="block text-sm font-semibold text-navy-700 truncate group-hover:text-brand-700">{att.name}</span>
                                                {att.size != null && <span className="block text-xs text-slate-400">{(att.size / 1024 / 1024).toFixed(1)} Mo · PDF</span>}
                                            </span>
                                            <Download className="w-4 h-4 text-slate-400 group-hover:text-brand-600" aria-hidden="true" />
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Action citée */}
                    {post.stock_symbol && (
                        <Link to={`/stock/${post.stock_symbol}`} className="mt-6 flex items-center justify-between py-3 border-y border-navy-700/10 hover:border-brand-500/40">
                            <span className="font-mono font-bold text-navy-700">{post.stock_symbol}</span>
                            <span className="flex items-center gap-3 text-sm">
                                {post.stock_price != null && <span className="font-semibold text-navy-700 tabular-nums">{post.stock_price.toLocaleString('fr-FR')} FCFA</span>}
                                {post.stock_change != null && (
                                    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${post.stock_change >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                        {post.stock_change >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                                        {post.stock_change >= 0 ? '+' : ''}{post.stock_change.toFixed(2)} %
                                    </span>
                                )}
                            </span>
                        </Link>
                    )}

                    {/* Sondage / liste de tâches */}
                    {post.type === 'SURVEY' && post.metadata?.survey && (
                        <CommunitySurveyBlock postId={post.id} survey={post.metadata.survey} authorId={post.author_id} />
                    )}
                    {post.type === 'TASK_LIST' && post.metadata?.tasks && post.metadata.tasks.length > 0 && (
                        <CommunityTaskListBlock postId={post.id} tasks={post.metadata.tasks} />
                    )}

                    {post.tags && post.tags.length > 0 && (
                        <div className="mt-6 flex flex-wrap gap-1.5">
                            {post.tags.map((tag) => (
                                <span key={tag} className="px-2 py-0.5 rounded bg-navy-700/[0.06] text-navy-700 text-xs font-medium">#{tag}</span>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Contenu HTML — pleine largeur (rendu inline comme les articles news) */}
            {locked ? (
                <div className="max-w-4xl mx-auto px-4">
                    <div className="py-5 border-y border-navy-700/10 flex items-center gap-3">
                        <Lock className="w-6 h-6 text-brand-500 flex-shrink-0" />
                        <p className="text-navy-700">
                            Ce contenu est réservé aux membres de niveau {post.metadata?.unlock_level}+.
                            Continuez à progresser pour le débloquer.
                        </p>
                    </div>
                </div>
            ) : htmlContent ? (
                <div className="w-full bg-white">
                    <HtmlArticleRenderer html={htmlContent} brandTheme />
                </div>
            ) : htmlUrl ? (
                // Fallback : si le contenu n'a pas pu être chargé inline, lien direct
                <div className="max-w-4xl mx-auto px-4">
                    <div className="py-6 text-center">
                        <a
                            href={htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-4 py-2 bg-navy-700 text-white rounded-lg text-sm font-semibold hover:bg-navy-800"
                        >
                            Ouvrir le contenu
                        </a>
                    </div>
                </div>
            ) : null}

            {/* Actions + commentaires (centrés) */}
            <div className="max-w-4xl mx-auto px-4 pb-6">
                <div className="mt-4 py-3 border-y border-navy-700/10 flex items-center gap-6">
                    <button
                        onClick={handleLike}
                        disabled={likePost.isPending || unlikePost.isPending}
                        className={`flex items-center gap-2 transition-colors ${isLiked ? 'text-brand-600' : 'text-slate-500 hover:text-brand-600'}`}
                    >
                        <Heart className={`w-5 h-5 ${isLiked ? 'fill-current' : ''}`} />
                        <span>{likesCount}</span>
                    </button>
                    <button
                        onClick={() => setShowComments((v) => !v)}
                        className="flex items-center gap-2 text-slate-500 hover:text-navy-700 transition-colors"
                    >
                        <MessageCircle className="w-5 h-5" />
                        <span>{post.comments_count}</span>
                    </button>
                </div>

                {showComments && (
                    <div className="mt-4">
                        <CommunityCommentSection postId={post.id} />
                    </div>
                )}
            </div>
        </div>
    );
}
