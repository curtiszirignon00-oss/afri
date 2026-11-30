// src/components/profile/PostCard.tsx
import { useState } from 'react';
import { Heart, MessageCircle, Share2, TrendingUp, TrendingDown, CheckCircle, MoreHorizontal, Edit2, Trash2, X, Loader2, UserPlus, UserCheck, Flag } from 'lucide-react';
import { useLikePost, useUnlikePost, useDeletePost, useUpdatePost, useFollowUser, useUnfollowUser } from '../../hooks/useSocial';
import CommentSection from './CommentSection';
import ReportModal from '../moderation/ReportModal';
import { Card } from '../ui';
import { ShareablePortfolioCard, ShareablePerformanceCard, ShareablePositionCard } from '../share';
import { Zap, Flame } from 'lucide-react';
import AchievementGlyph from '../common/AchievementGlyph';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';

interface PostCardProps {
    post: any;
    /** 'flat' : publication sans carte, posée dans le flux (page Communauté) */
    variant?: 'card' | 'flat';
}

const postTypeConfig: Record<string, { label: string; color: string; icon: any }> = {
    ANALYSIS: { label: 'Analyse', color: 'blue', icon: TrendingUp },
    TRANSACTION: { label: 'Transaction', color: 'green', icon: TrendingUp },
    OPINION: { label: 'Opinion', color: 'purple', icon: MessageCircle },
    QUESTION: { label: 'Question', color: 'orange', icon: MessageCircle },
    ACHIEVEMENT: { label: 'Succès', color: 'yellow', icon: CheckCircle },
    ARTICLE: { label: 'Article', color: 'gray', icon: TrendingUp },
};

export default function PostCard({ post, variant = 'card' }: PostCardProps) {
    const { userProfile, isLoggedIn } = useAuth();
    const navigate = useNavigate();
    const [showComments, setShowComments] = useState(false);
    const [isLiked, setIsLiked] = useState(post.hasLiked || false);
    const [isFollowing, setIsFollowing] = useState(post.isFollowingAuthor || false);
    const [showMenu, setShowMenu] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editContent, setEditContent] = useState(post.content);
    const [editTitle, setEditTitle] = useState(post.title || '');
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showReportModal, setShowReportModal] = useState(false);

    const likeMutation = useLikePost();
    const unlikeMutation = useUnlikePost();
    const deleteMutation = useDeletePost();
    const updateMutation = useUpdatePost();
    const followMutation = useFollowUser();
    const unfollowMutation = useUnfollowUser();

    const authorId = post.author?.id || post.author_id;
    const isOwner = userProfile?.id === authorId;
    const isFollowLoading = followMutation.isPending || unfollowMutation.isPending;

    const handleFollow = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!isLoggedIn) {
            navigate('/login');
            return;
        }
        if (isFollowing) {
            unfollowMutation.mutate(authorId, {
                onSuccess: () => {
                    setIsFollowing(false);
                    toast.success('Vous ne suivez plus cet utilisateur');
                },
                onError: () => toast.error('Erreur'),
            });
        } else {
            followMutation.mutate(authorId, {
                onSuccess: () => {
                    setIsFollowing(true);
                    toast.success('Vous suivez maintenant cet utilisateur');
                },
                onError: () => toast.error('Erreur'),
            });
        }
    };

    const typeConfig = postTypeConfig[post.type] || postTypeConfig.OPINION;
    const TypeIcon = typeConfig.icon;

    const handleLike = () => {
        if (isLiked) {
            unlikeMutation.mutate(post.id, {
                onSuccess: () => setIsLiked(false),
                onError: () => toast.error('Erreur'),
            });
        } else {
            likeMutation.mutate(post.id, {
                onSuccess: () => setIsLiked(true),
                onError: () => toast.error('Erreur'),
            });
        }
    };

    const handleShare = () => {
        const url = `${window.location.origin}/posts/${post.id}`;
        navigator.clipboard.writeText(url);
        toast.success('Lien copié !');
    };

    const handleDelete = () => {
        deleteMutation.mutate(post.id, {
            onSuccess: () => {
                toast.success('Post supprimé');
                setShowDeleteConfirm(false);
            },
            onError: (error: any) => {
                toast.error(error.response?.data?.error || 'Erreur lors de la suppression');
            },
        });
    };

    const handleUpdate = () => {
        if (!editContent.trim()) {
            toast.error('Le contenu ne peut pas être vide');
            return;
        }

        updateMutation.mutate(
            {
                postId: post.id,
                data: {
                    content: editContent.trim(),
                    title: editTitle.trim() || undefined,
                },
            },
            {
                onSuccess: () => {
                    toast.success('Post modifié');
                    setIsEditing(false);
                },
                onError: (error: any) => {
                    toast.error(error.response?.data?.error || 'Erreur lors de la modification');
                },
            }
        );
    };

    const cancelEdit = () => {
        setEditContent(post.content);
        setEditTitle(post.title || '');
        setIsEditing(false);
    };

    // Pas de composant défini dans le rendu (sinon remontage à chaque frappe dans les commentaires)
    const Wrapper: any = variant === 'flat' ? 'article' : Card;

    return (
        <Wrapper className={variant === 'flat' ? 'py-6' : 'p-6'}>
            {/* Delete Confirmation Modal */}
            {showDeleteConfirm && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60]">
                    <div className="bg-white rounded-2xl p-6 max-w-sm mx-4">
                        <h3 className="text-lg font-bold text-navy-700 mb-2">
                            Supprimer ce post ?
                        </h3>
                        <p className="text-slate-600 mb-4">
                            Cette action est irréversible. Le post et tous ses commentaires seront définitivement supprimés.
                        </p>
                        <div className="flex gap-3 justify-end">
                            <button
                                onClick={() => setShowDeleteConfirm(false)}
                                className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg"
                            >
                                Annuler
                            </button>
                            <button
                                onClick={handleDelete}
                                disabled={deleteMutation.isPending}
                                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-2"
                            >
                                {deleteMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                                Supprimer
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Header */}
            <div className="flex items-start gap-3 mb-3">
                <div className="w-11 h-11 rounded-full bg-navy-700 flex items-center justify-center text-white text-sm font-bold overflow-hidden flex-shrink-0">
                    {post.author.profile?.avatar_url ? (
                        <img src={post.author.profile.avatar_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                        <>{post.author.name?.[0]}{post.author.lastname?.[0]}</>
                    )}
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
                        <button
                            onClick={() => navigate(`/profile/${authorId}`)}
                            className="font-bold text-navy-700 hover:text-brand-700"
                        >
                            {post.author.name} {post.author.lastname}
                        </button>
                        {post.author.profile?.verified_investor && (
                            <CheckCircle className="w-4 h-4 text-brand-500" aria-label="Investisseur vérifié" />
                        )}
                        {(post.author.profile?.current_streak ?? 0) >= 3 && (
                            <span
                                className="text-xs font-semibold text-brand-700 flex items-center gap-0.5"
                                title={`${post.author.profile!.current_streak} jours consécutifs`}
                            >
                                <Flame className="w-3.5 h-3.5" aria-hidden="true" />{post.author.profile!.current_streak}j
                            </span>
                        )}
                        {/* Follow Button - only show if not owner */}
                        {!isOwner && (
                            <button
                                onClick={handleFollow}
                                disabled={isFollowLoading}
                                className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded-full font-semibold transition-colors ${isFollowing
                                    ? 'bg-navy-700/[0.06] text-slate-500 hover:bg-navy-700/10'
                                    : 'border border-navy-700/20 text-navy-700 hover:border-brand-500 hover:text-brand-700'
                                    } disabled:opacity-50`}
                            >
                                {isFollowLoading ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isFollowing ? (
                                    <>
                                        <UserCheck className="w-3 h-3" />
                                        <span>Suivi</span>
                                    </>
                                ) : (
                                    <>
                                        <UserPlus className="w-3 h-3" />
                                        <span>Suivre</span>
                                    </>
                                )}
                            </button>
                        )}
                        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700 flex items-center gap-1">
                            <TypeIcon className="w-3 h-3" aria-hidden="true" />
                            {typeConfig.label}
                        </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                        {new Date(post.created_at).toLocaleDateString('fr-FR', {
                            day: 'numeric',
                            month: 'long',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                        })}
                        {post.updated_at && post.updated_at !== post.created_at && (
                            <span className="text-slate-400 ml-1">(modifié)</span>
                        )}
                    </p>
                </div>

                {/* Menu dropdown */}
                <div className="relative">
                    {isOwner ? (
                        <>
                            <button
                                onClick={() => setShowMenu(!showMenu)}
                                className="p-2 text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.06] rounded-lg" aria-label="Options"
                            >
                                <MoreHorizontal className="w-5 h-5" />
                            </button>
                            {showMenu && (
                                <>
                                    <div
                                        className="fixed inset-0 z-10"
                                        onClick={() => setShowMenu(false)}
                                    />
                                    <div className="absolute right-0 top-full mt-1 w-40 bg-white rounded-xl shadow-lg border border-navy-700/10 py-1 z-20">
                                        <button
                                            onClick={() => {
                                                setIsEditing(true);
                                                setShowMenu(false);
                                            }}
                                            className="w-full px-4 py-2 text-left text-navy-700 hover:bg-navy-700/[0.06] flex items-center gap-2"
                                        >
                                            <Edit2 className="w-4 h-4" />
                                            Modifier
                                        </button>
                                        <button
                                            onClick={() => {
                                                setShowDeleteConfirm(true);
                                                setShowMenu(false);
                                            }}
                                            className="w-full px-4 py-2 text-left text-red-600 hover:bg-red-50 flex items-center gap-2"
                                        >
                                            <Trash2 className="w-4 h-4" />
                                            Supprimer
                                        </button>
                                    </div>
                                </>
                            )}
                        </>
                    ) : isLoggedIn && (
                        <>
                            <button
                                onClick={() => setShowMenu(!showMenu)}
                                className="p-2 text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.06] rounded-lg" aria-label="Options"
                            >
                                <MoreHorizontal className="w-5 h-5" />
                            </button>
                            {showMenu && (
                                <>
                                    <div
                                        className="fixed inset-0 z-10"
                                        onClick={() => setShowMenu(false)}
                                    />
                                    <div className="absolute right-0 top-full mt-1 w-40 bg-white rounded-xl shadow-lg border border-navy-700/10 py-1 z-20">
                                        <button
                                            onClick={() => {
                                                setShowReportModal(true);
                                                setShowMenu(false);
                                            }}
                                            className="w-full px-4 py-2 text-left text-brand-700 hover:bg-brand-50 flex items-center gap-2"
                                        >
                                            <Flag className="w-4 h-4" />
                                            Signaler
                                        </button>
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Edit Mode */}
            {isEditing ? (
                <div className="space-y-3 mb-4">
                    <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Titre (optionnel)"
                        className="w-full px-3 py-2 border border-navy-700/15 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                    />
                    <textarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        rows={4}
                        className="w-full px-3 py-2 border border-navy-700/15 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent resize-none"
                    />
                    <div className="flex gap-2 justify-end">
                        <button
                            onClick={cancelEdit}
                            className="px-4 py-2 text-slate-700 hover:bg-slate-100 rounded-lg flex items-center gap-2"
                        >
                            <X className="w-4 h-4" />
                            Annuler
                        </button>
                        <button
                            onClick={handleUpdate}
                            disabled={updateMutation.isPending || !editContent.trim()}
                            className="px-4 py-2 bg-navy-700 text-white font-semibold rounded-lg hover:bg-navy-800 disabled:opacity-50 flex items-center gap-2"
                        >
                            {updateMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                            Enregistrer
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    {/* Clickable Post Content */}
                    <div
                        onClick={() => setShowComments(true)}
                        className="cursor-pointer group/content"
                    >
                        {/* Title */}
                        {post.title && (
                            <h3 className="text-lg font-extrabold leading-snug text-navy-700 group-hover/content:text-brand-700 transition-colors mb-1.5">
                                {post.title}
                            </h3>
                        )}

                        {/* Content */}
                        <div className="text-[15px] leading-relaxed text-slate-700 mb-4 whitespace-pre-wrap break-words">
                            {post.type === 'ACHIEVEMENT' ? post.content.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').replace(/[⚡👉]\uFE0F?\s?/gu, '') : post.content}
                        </div>
                    </div>
                </>
            )}

            {/* Shared Portfolio Data - render if share tags exist */}
            {post.tags && post.tags.some((tag: string) => tag.startsWith('share-')) && post.metadata?.shareData && (
                <div className="mb-4">
                    {post.tags.includes('share-portfolio_value') || post.tags.includes('share-portfolio_composition') ? (
                        <ShareablePortfolioCard data={post.metadata.shareData} />
                    ) : post.tags.includes('share-performance') ? (
                        <ShareablePerformanceCard data={post.metadata.shareData} />
                    ) : post.tags.includes('share-position') ? (
                        <ShareablePositionCard data={post.metadata.shareData} />
                    ) : null}
                </div>
            )}

            {/* Badge partagé (publication ACHIEVEMENT) */}
            {post.type === 'ACHIEVEMENT' && post.metadata?.achievement && (
                <div
                    onClick={() => setShowComments(true)}
                    className="mb-4 py-4 border-y border-navy-700/10 flex items-center gap-4 cursor-pointer group/badge"
                >
                    <div className={`w-14 h-14 rounded-full flex items-center justify-center flex-shrink-0 ${
                        post.metadata.achievement.rarity === 'legendary' ? 'bg-navy-700 text-brand-400 ring-4 ring-brand-500' :
                        post.metadata.achievement.rarity === 'epic' ? 'bg-brand-500 text-navy-900' :
                        post.metadata.achievement.rarity === 'rare' ? 'bg-brand-100 text-brand-700' :
                        'bg-navy-700/[0.06] text-navy-700'
                    }`}>
                        <AchievementGlyph icon={post.metadata.achievement.icon} className="w-7 h-7" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                            <h4 className="font-bold text-navy-700 truncate group-hover/badge:text-brand-700 transition-colors">
                                {post.metadata.achievement.name}
                            </h4>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-brand-700">
                                {post.metadata.achievement.rarity === 'legendary' ? 'Légendaire' :
                                 post.metadata.achievement.rarity === 'epic' ? 'Épique' :
                                 post.metadata.achievement.rarity === 'rare' ? 'Rare' : 'Commun'}
                            </span>
                        </div>
                        <p className="text-sm text-slate-600">{post.metadata.achievement.description}</p>
                        {post.metadata.achievement.xp_reward > 0 && (
                            <p className="mt-1 inline-flex items-center gap-1 text-sm font-bold text-brand-700">
                                <Zap className="w-4 h-4" aria-hidden="true" />
                                +{post.metadata.achievement.xp_reward} XP
                            </p>
                        )}
                    </div>
                </div>
            )}

            {/* Stock Info - Clickable */}
            {post.stock_symbol && (
                <div
                    onClick={() => setShowComments(true)}
                    className="mb-4 py-3 border-y border-navy-700/10 flex items-center justify-between cursor-pointer hover:border-brand-500/40 transition-colors"
                >
                    <div>
                        <span className="font-mono font-bold text-navy-700">{post.stock_symbol}</span>
                        {post.stock_price && (
                            <span className="ml-3 text-slate-600 tabular-nums">{post.stock_price} FCFA</span>
                        )}
                    </div>
                    {post.stock_change !== undefined && (
                        <div className={`flex items-center gap-1 ${post.stock_change >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                            {post.stock_change >= 0 ? (
                                <TrendingUp className="w-4 h-4" />
                            ) : (
                                <TrendingDown className="w-4 h-4" />
                            )}
                            <span className="font-medium">
                                {post.stock_change >= 0 ? '+' : ''}{post.stock_change}%
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* Images - Clickable */}
            {post.images && post.images.length > 0 && (
                <div
                    onClick={() => setShowComments(true)}
                    className={`mb-4 cursor-pointer ${post.images.length === 1 ? '' : 'grid grid-cols-2 gap-2'}`}
                >
                    {post.images.map((img: string, idx: number) => (
                        <img
                            key={idx}
                            src={img}
                            alt=""
                            onError={(e) => {
                                const el = e.currentTarget;
                                el.onerror = null;
                                el.style.display = 'none';
                            }}
                            className={`rounded-xl w-full object-cover hover:opacity-90 transition-opacity ${
                                post.images.length === 1 ? 'max-h-96' : 'h-48'
                            }`}
                        />
                    ))}
                </div>
            )}

            {/* Tags */}
            {post.tags && post.tags.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-4">
                    {post.tags.map((tag: string) => (
                        <span
                            key={tag}
                            className="px-2 py-0.5 bg-navy-700/[0.06] text-navy-700 text-xs font-medium rounded"
                        >
                            #{tag}
                        </span>
                    ))}
                </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-6 pt-1">
                <button
                    onClick={handleLike}
                    className={`flex items-center gap-1.5 ${isLiked ? 'text-brand-600' : 'text-slate-500 hover:text-brand-600'} transition-colors`}
                    aria-pressed={isLiked}
                    aria-label={isLiked ? 'Ne plus aimer' : 'Aimer'}
                >
                    <Heart className={`w-[18px] h-[18px] ${isLiked ? 'fill-current' : ''}`} />
                    <span className="text-sm font-medium">{post.likes_count || 0}</span>
                </button>

                <button
                    onClick={() => setShowComments(!showComments)}
                    className="flex items-center gap-1.5 text-slate-500 hover:text-navy-700 transition-colors"
                    aria-label="Commentaires"
                >
                    <MessageCircle className="w-[18px] h-[18px]" />
                    <span className="text-sm font-medium">{post.comments_count || 0}</span>
                </button>

                <button
                    onClick={handleShare}
                    className="flex items-center gap-1.5 text-slate-500 hover:text-navy-700 transition-colors"
                >
                    <Share2 className="w-[18px] h-[18px]" />
                    <span className="text-sm font-medium">Partager</span>
                </button>
            </div>

            {/* Comments Section */}
            {showComments && (
                <div className="mt-4 pt-4 border-t border-navy-700/10">
                    <CommentSection postId={post.id} />
                </div>
            )}

            {/* Report Modal */}
            {showReportModal && (
                <ReportModal
                    contentType="POST"
                    contentId={post.id}
                    contentAuthorName={`${post.author.name} ${post.author.lastname}`}
                    onClose={() => setShowReportModal(false)}
                />
            )}
        </Wrapper>
    );
}
