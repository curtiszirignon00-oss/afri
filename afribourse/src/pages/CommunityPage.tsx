// src/pages/CommunityPage.tsx
import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
    Users, Globe, MessageCircle, Loader2, RefreshCw, Plus, Lock, Shield, ChevronRight, ChevronLeft,
    UserPlus, CheckCircle, UserCheck, X, UserRound, PenSquare, LayoutGrid, LineChart, MessageSquare,
    HelpCircle, ArrowLeftRight, Award, Newspaper, type LucideIcon,
} from 'lucide-react';
import { apiClient } from '../lib/api-client';
import PostCard from '../components/profile/PostCard';
import PostComposer from '../components/profile/PostComposer';
import { useAuth } from '../contexts/AuthContext';
import { useCommunities } from '../hooks/useCommunity';
import { useFollowSuggestions, useFollowUser } from '../hooks/useSocial';
import CreateCommunityModal from '../components/community/CreateCommunityModal';
import CommunityRulesModal from '../components/community/CommunityRulesModal';
import { useMarkCommunityVisited } from '../hooks/useCommunityUnseen';
import WeeklyLeaderboard from '../components/community/WeeklyLeaderboard';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/community';

interface CommunityPost {
    id: string;
    type: string;
    content: string;
    title?: string;
    stock_symbol?: string;
    stock_price?: number;
    stock_change?: number;
    images?: string[];
    tags?: string[];
    likes_count: number;
    comments_count: number;
    created_at: string;
    author: {
        id: string;
        name: string;
        lastname: string;
        profile?: {
            username?: string;
            avatar_url?: string;
            verified_investor?: boolean;
            level?: number;
            country?: string;
            current_streak?: number;
        };
    };
    hasLiked?: boolean;
}

const POST_TYPES: { value: string; label: string; icon: LucideIcon }[] = [
    { value: '', label: 'Tout', icon: LayoutGrid },
    { value: 'ANALYSIS', label: 'Analyses', icon: LineChart },
    { value: 'OPINION', label: 'Opinions', icon: MessageSquare },
    { value: 'QUESTION', label: 'Questions', icon: HelpCircle },
    { value: 'TRANSACTION', label: 'Transactions', icon: ArrowLeftRight },
    { value: 'ACHIEVEMENT', label: 'Badges', icon: Award },
    { value: 'ARTICLE', label: 'Articles', icon: Newspaper },
];

const DATE_RANGES = [
    { value: '', label: 'Toutes les dates' },
    { value: 'today', label: "Aujourd'hui" },
    { value: 'week', label: 'Cette semaine' },
    { value: 'month', label: 'Ce mois' },
];

const SECTION_LABEL = 'mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400';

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

function VisibilityIcon({ visibility }: { visibility: string }) {
    if (visibility === 'PRIVATE') return <Lock className="w-3 h-3 text-slate-400" aria-label="Privée" />;
    if (visibility === 'SECRET') return <Shield className="w-3 h-3 text-slate-400" aria-label="Secrète" />;
    return <Globe className="w-3 h-3 text-slate-400" aria-label="Publique" />;
}

export default function CommunityPage() {
    const { isLoggedIn } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const highlightedPostId = searchParams.get('postId');
    const highlightedRef = useRef<HTMLDivElement>(null);
    const feedRef = useRef<HTMLDivElement>(null);
    const [page, setPage] = useState(1);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [showRulesModal, setShowRulesModal] = useState(() => {
        try { return !localStorage.getItem('hasSeenCommunityRules'); } catch { return false; }
    });

    // Filtres
    const [filterType, setFilterType] = useState('');
    const [filterDate, setFilterDate] = useState('');
    const [filterFollowing, setFilterFollowing] = useState(() => searchParams.get('following') === 'true');

    const hasActiveFilters = filterType !== '' || filterDate !== '' || filterFollowing;

    const clearFilters = () => {
        setFilterType('');
        setFilterDate('');
        setFilterFollowing(false);
        setPage(1);
    };

    // Marque la communauté comme visitée (remet le badge « non vus » à zéro)
    const markVisited = useMarkCommunityVisited();
    useEffect(() => {
        if (isLoggedIn) {
            markVisited.mutate();
        }
    }, [isLoggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        setPage(1);
    }, [filterType, filterDate, filterFollowing]);

    const { data, isLoading, error, refetch, isFetching } = useQuery({
        queryKey: ['community-posts', page, filterType, filterDate, filterFollowing],
        queryFn: async () => {
            const params = new URLSearchParams({ page: String(page), limit: '10' });
            if (filterType) params.set('type', filterType);
            if (filterDate) params.set('date', filterDate);
            if (filterFollowing) params.set('following', 'true');
            const response = await apiClient.get(`/social/community?${params.toString()}`);
            return response.data;
        },
        placeholderData: (prev) => prev,
    });

    // Communautés à découvrir
    const { data: communitiesData, isLoading: communitiesLoading } = useCommunities(1, { limit: 5 });
    const communities = communitiesData?.data || [];

    // Suggestions de profils
    const { data: suggestions, isLoading: suggestionsLoading } = useFollowSuggestions();
    const followMutation = useFollowUser();
    const [followedIds, setFollowedIds] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (suggestions) {
            setFollowedIds(new Set());
        }
    }, [suggestions]);

    const posts: CommunityPost[] = data?.data || [];
    const totalPages = data?.totalPages || 1;
    const total = data?.total || 0;

    // Publication mise en avant (depuis le tableau de bord)
    const { data: highlightedPost } = useQuery({
        queryKey: ['post', highlightedPostId],
        queryFn: async () => {
            const response = await apiClient.get(`/social/post/${highlightedPostId}`);
            return response.data.data as CommunityPost;
        },
        enabled: !!highlightedPostId,
    });

    useEffect(() => {
        if (highlightedPost && highlightedRef.current) {
            setTimeout(() => {
                highlightedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 150);
        }
    }, [highlightedPost]);

    const goTo = (n: number) => {
        const next = Math.min(Math.max(1, n), totalPages);
        if (next === page) return;
        setPage(next);
        feedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const activeTypeLabel = POST_TYPES.find(t => t.value === filterType)?.label ?? 'Tout';

    return (
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
            <Helmet>
                <title>Communauté AfriBourse — Échangez avec des Investisseurs BRVM | AfriBourse</title>
                <meta name="description" content="Rejoignez la communauté AfriBourse : partagez vos analyses, posez vos questions et discutez avec d'autres investisseurs passionnés par la BRVM et les marchés africains." />
                <meta name="keywords" content="communauté investisseurs BRVM, forum bourse Afrique, investisseurs UEMOA, réseau investissement Afrique de l'Ouest" />
                <link rel="canonical" href={`${SITE_URL}/community`} />
                <meta property="og:type" content="website" />
                <meta property="og:site_name" content="AfriBourse" />
                <meta property="og:title" content="Communauté AfriBourse — Investisseurs BRVM" />
                <meta property="og:description" content="Échangez avec des investisseurs passionnés par la BRVM et les marchés africains." />
                <meta property="og:image" content={OG_IMAGE} />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta property="og:url" content={`${SITE_URL}/community`} />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:site" content="@AfriBourse" />
                <meta name="twitter:title" content="Communauté AfriBourse" />
                <meta name="twitter:description" content="Rejoignez des investisseurs passionnés par la BRVM." />
                <meta name="twitter:image" content={OG_IMAGE} />
            </Helmet>

            {/* En-tête */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6 pb-6 border-b border-navy-700/10">
                <div>
                    <h1 className="text-3xl font-extrabold text-navy-700">Communauté</h1>
                    <p className="text-slate-500 mt-1">
                        Analyses, opinions et questions des investisseurs de la BRVM.
                        {total > 0 && <span className="ml-1 font-semibold text-navy-700 tabular-nums">{total.toLocaleString('fr-FR')} publications</span>}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => refetch()}
                        disabled={isFetching}
                        className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 disabled:opacity-50 transition-colors"
                    >
                        <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
                        Actualiser
                    </button>
                    {isLoggedIn && (
                        <button
                            onClick={() => setShowCreateModal(true)}
                            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-600 hover:text-white transition-colors"
                        >
                            <Plus className="w-4 h-4" aria-hidden="true" />
                            Créer une communauté
                        </button>
                    )}
                </div>
            </div>

            <div className="lg:grid lg:grid-cols-[180px_minmax(0,1fr)] xl:grid-cols-[180px_minmax(0,1fr)_340px] lg:gap-8 xl:gap-10">
                {/* Barre latérale : rubriques, période, abonnements */}
                <nav aria-label="Filtres de la communauté" className="mb-6 lg:mb-0">
                    <div className="lg:sticky lg:top-24 space-y-4 lg:space-y-6">
                        <div>
                            <p className={`hidden lg:block ${SECTION_LABEL}`}>Rubriques</p>
                            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
                                {POST_TYPES.map(t => {
                                    const Icon = t.icon;
                                    const active = filterType === t.value;
                                    return (
                                        <li key={t.value || 'all'} className="shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setFilterType(t.value)}
                                                aria-pressed={active}
                                                className={`w-full flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors lg:border-l-2 lg:rounded-l-none ${active
                                                    ? 'bg-navy-700/[0.06] text-navy-700 lg:border-brand-500'
                                                    : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.03] lg:border-transparent'
                                                    }`}
                                            >
                                                <Icon className={`h-4 w-4 ${active ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                                {t.label}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>

                        <div className="flex lg:block flex-wrap items-center gap-2">
                            <p className={`hidden lg:block ${SECTION_LABEL}`}>Période</p>
                            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar">
                                {DATE_RANGES.map(d => {
                                    const active = filterDate === d.value;
                                    return (
                                        <li key={d.value || 'all'} className="shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setFilterDate(d.value)}
                                                aria-pressed={active}
                                                className={`w-full text-left whitespace-nowrap rounded-full lg:rounded-lg px-3 py-1.5 text-xs lg:text-sm font-semibold transition-colors ${active
                                                    ? 'bg-navy-700 text-white lg:bg-navy-700/[0.06] lg:text-navy-700'
                                                    : 'text-slate-600 border border-navy-700/10 lg:border-0 hover:text-navy-700 hover:bg-navy-700/[0.03]'
                                                    }`}
                                            >
                                                {d.label}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>

                            {isLoggedIn && (
                                <button
                                    type="button"
                                    onClick={() => setFilterFollowing(!filterFollowing)}
                                    aria-pressed={filterFollowing}
                                    className={`lg:mt-4 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full lg:rounded-lg px-3 py-1.5 text-xs lg:text-sm font-semibold transition-colors ${filterFollowing
                                        ? 'bg-brand-500 text-navy-900'
                                        : 'text-slate-600 border border-navy-700/10 hover:border-brand-500 hover:text-navy-700'
                                        }`}
                                >
                                    <UserRound className="w-3.5 h-3.5" aria-hidden="true" />
                                    Mes abonnements
                                </button>
                            )}

                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={clearFilters}
                                    className="lg:mt-2 lg:flex inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-navy-700"
                                >
                                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    Effacer les filtres
                                </button>
                            )}
                        </div>
                    </div>
                </nav>

                {/* Flux */}
                <main ref={feedRef} className="min-w-0 scroll-mt-24">
                    {/* Éditeur */}
                    <div className="pb-6 border-b border-navy-700/10">
                        {isLoggedIn ? (
                            <PostComposer />
                        ) : (
                            <div className="flex items-center gap-3">
                                <div className="w-11 h-11 rounded-full bg-navy-700 flex items-center justify-center flex-shrink-0" aria-hidden="true">
                                    <PenSquare className="w-5 h-5 text-white" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="font-semibold text-navy-700">Partagez votre analyse ou votre opinion</p>
                                    <p className="text-sm text-slate-500">Connectez-vous pour publier et réagir.</p>
                                </div>
                                <Link
                                    to="/login?redirect=/community"
                                    className="flex-shrink-0 px-4 py-2.5 rounded-lg bg-navy-700 text-sm font-semibold text-white hover:bg-navy-800 transition-colors"
                                >
                                    Se connecter
                                </Link>
                            </div>
                        )}
                    </div>

                    {/* Top 5 (mobile / tablette) : la colonne de droite passe sous le flux, on le remonte ici */}
                    <div className="xl:hidden py-6 border-b border-navy-700/10 empty:hidden">
                        <WeeklyLeaderboard />
                    </div>

                    {/* Publication mise en avant */}
                    {highlightedPost && (
                        <div ref={highlightedRef} className="scroll-mt-24 pt-6 border-b border-navy-700/10">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">Publication mise en avant</span>
                                <button
                                    onClick={() => setSearchParams({})}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700"
                                >
                                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    Masquer
                                </button>
                            </div>
                            <div className="border-l-4 border-brand-500 pl-4 -mt-2">
                                <PostCard post={highlightedPost} variant="flat" />
                            </div>
                        </div>
                    )}

                    <div className="flex items-baseline justify-between pt-6">
                        <h2 className="text-xl font-extrabold text-navy-700">
                            {filterType ? activeTypeLabel : 'Publications récentes'}
                        </h2>
                        {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-brand-500" aria-label="Mise à jour" />}
                    </div>

                    {isLoading && (
                        <div className="flex justify-center py-16">
                            <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
                        </div>
                    )}

                    {error && !isLoading && (
                        <div className="py-12 text-center">
                            <p className="text-slate-600 mb-4">Impossible de charger les publications.</p>
                            <button
                                onClick={() => refetch()}
                                className="px-4 py-2 rounded-lg bg-navy-700 text-sm font-semibold text-white hover:bg-navy-800"
                            >
                                Réessayer
                            </button>
                        </div>
                    )}

                    {!isLoading && !error && posts.length === 0 && (
                        <div className="py-16 text-center">
                            <MessageCircle className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                            <h3 className="text-lg font-bold text-navy-700 mb-1">Aucune publication ici pour l'instant</h3>
                            <p className="text-slate-500 text-sm">
                                {hasActiveFilters ? 'Essayez d\'autres filtres.' : 'Les publications publiques et partagées apparaîtront ici.'}
                            </p>
                            {hasActiveFilters && (
                                <button onClick={clearFilters} className="mt-4 text-sm font-semibold text-navy-700 hover:text-brand-700">
                                    Effacer les filtres
                                </button>
                            )}
                        </div>
                    )}

                    {!isLoading && posts.length > 0 && (
                        <div className={`divide-y divide-navy-700/10 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
                            {posts.map((post) => (
                                <PostCard key={post.id} post={post} variant="flat" />
                            ))}
                        </div>
                    )}

                    {/* Pagination */}
                    {totalPages > 1 && (
                        <nav aria-label="Pagination des publications" className="mt-8 pt-6 border-t border-navy-700/10 flex flex-wrap items-center justify-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => goTo(page - 1)}
                                disabled={page === 1}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30"
                            >
                                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                                Précédent
                            </button>
                            {pageNumbers(page, totalPages).map((n, i) =>
                                n === '…' ? (
                                    <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                                ) : (
                                    <button
                                        key={n}
                                        type="button"
                                        onClick={() => goTo(n)}
                                        aria-current={n === page ? 'page' : undefined}
                                        className={`h-9 min-w-9 px-3 rounded-lg text-sm font-semibold tabular-nums transition-colors ${n === page ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-700/[0.05]'
                                            }`}
                                    >
                                        {n}
                                    </button>
                                )
                            )}
                            <button
                                type="button"
                                onClick={() => goTo(page + 1)}
                                disabled={page === totalPages}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30"
                            >
                                Suivant
                                <ChevronRight className="w-4 h-4" aria-hidden="true" />
                            </button>
                        </nav>
                    )}
                </main>

                {/* Colonne de droite : communautés, suggestions, classement */}
                <aside className="mt-12 lg:mt-12 xl:mt-0 lg:col-start-2 xl:col-start-3 xl:row-start-1 space-y-8">
                    <div className="space-y-8">
                        {/* Top 5 de la semaine : en tête de colonne pour être visible sans défiler */}
                        <div className="hidden xl:block empty:hidden">
                            <WeeklyLeaderboard />
                        </div>

                        {/* Communautés à découvrir */}
                        <section aria-labelledby="discover-title" className="xl:pt-6 xl:border-t xl:border-navy-700/10">
                            <div className="flex items-center justify-between mb-3">
                                <h2 id="discover-title" className="flex items-center gap-2 text-sm font-extrabold text-navy-700">
                                    <Users className="w-4 h-4 text-brand-500" aria-hidden="true" />
                                    Communautés à découvrir
                                </h2>
                                <Link to="/communities" className="text-xs font-semibold text-navy-700 hover:text-brand-700">
                                    Voir tout
                                </Link>
                            </div>

                            {communitiesLoading ? (
                                <div className="flex justify-center py-6">
                                    <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
                                </div>
                            ) : communities.length === 0 ? (
                                <p className="text-sm text-slate-500 py-2">Aucune communauté pour le moment.</p>
                            ) : (
                                <ul className="divide-y divide-navy-700/[0.07]">
                                    {communities.map((community: any) => (
                                        <li key={community.id}>
                                            <Link to={`/communities/${community.slug}`} className="flex items-center gap-3 py-2.5 group">
                                                <span className="w-9 h-9 rounded-lg bg-navy-700/[0.06] flex items-center justify-center flex-shrink-0 overflow-hidden">
                                                    {community.avatar_url ? (
                                                        <img src={community.avatar_url} alt="" className="w-full h-full object-cover" />
                                                    ) : (
                                                        <Users className="w-4 h-4 text-navy-700" aria-hidden="true" />
                                                    )}
                                                </span>
                                                <span className="flex-1 min-w-0">
                                                    <span className="flex items-center gap-1.5">
                                                        <span className="text-sm font-semibold text-navy-700 truncate group-hover:text-brand-700 transition-colors">
                                                            {community.name}
                                                        </span>
                                                        <VisibilityIcon visibility={community.visibility} />
                                                    </span>
                                                    <span className="block text-[11px] text-slate-400 tabular-nums">
                                                        {community.members_count} membre{community.members_count > 1 ? 's' : ''}
                                                    </span>
                                                </span>
                                                <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-brand-500 transition-colors" aria-hidden="true" />
                                            </Link>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>

                        {/* Suggestions de profils */}
                        {isLoggedIn && (
                            <section aria-labelledby="suggest-title" className="pt-6 border-t border-navy-700/10">
                                <h2 id="suggest-title" className="flex items-center gap-2 mb-3 text-sm font-extrabold text-navy-700">
                                    <UserPlus className="w-4 h-4 text-brand-500" aria-hidden="true" />
                                    Investisseurs à suivre
                                </h2>

                                {suggestionsLoading ? (
                                    <div className="flex justify-center py-6">
                                        <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
                                    </div>
                                ) : !suggestions || suggestions.length === 0 ? (
                                    <p className="text-sm text-slate-500 py-2">Aucune suggestion pour le moment.</p>
                                ) : (
                                    <ul className="divide-y divide-navy-700/[0.07]">
                                        {suggestions.map((user: any) => {
                                            const followed = followedIds.has(user.id);
                                            return (
                                                <li key={user.id} className="flex items-center gap-3 py-2.5">
                                                    <Link
                                                        to={`/profile/${user.id}`}
                                                        className="w-9 h-9 rounded-full bg-navy-700 flex items-center justify-center text-white font-bold text-xs flex-shrink-0 overflow-hidden"
                                                        aria-label={`${user.name} ${user.lastname}`}
                                                    >
                                                        {user.avatar_url ? (
                                                            <img src={user.avatar_url} alt="" className="w-full h-full object-cover" />
                                                        ) : (
                                                            <>{user.name?.[0]}{user.lastname?.[0]}</>
                                                        )}
                                                    </Link>
                                                    <div className="flex-1 min-w-0">
                                                        <Link to={`/profile/${user.id}`} className="flex items-center gap-1 group">
                                                            <span className="text-sm font-semibold text-navy-700 truncate group-hover:text-brand-700 transition-colors">
                                                                {user.name} {user.lastname}
                                                            </span>
                                                            {user.verified_investor && (
                                                                <CheckCircle className="w-3.5 h-3.5 text-brand-500 flex-shrink-0" aria-label="Investisseur vérifié" />
                                                            )}
                                                        </Link>
                                                        <p className="text-[11px] text-slate-400 tabular-nums">
                                                            {user.followers_count} abonné{user.followers_count > 1 ? 's' : ''}
                                                        </p>
                                                    </div>
                                                    <button
                                                        onClick={() => {
                                                            if (!followed) {
                                                                followMutation.mutate(user.id);
                                                                setFollowedIds(prev => new Set(prev).add(user.id));
                                                            }
                                                        }}
                                                        disabled={followed || followMutation.isPending}
                                                        className={`flex items-center gap-1 px-2.5 py-1 text-xs rounded-full font-semibold transition-colors flex-shrink-0 ${followed
                                                            ? 'bg-navy-700/[0.06] text-slate-500'
                                                            : 'border border-navy-700/20 text-navy-700 hover:border-brand-500 hover:text-brand-700'
                                                            }`}
                                                    >
                                                        {followed ? (
                                                            <><UserCheck className="w-3 h-3" aria-hidden="true" />Suivi</>
                                                        ) : (
                                                            <><UserPlus className="w-3 h-3" aria-hidden="true" />Suivre</>
                                                        )}
                                                    </button>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </section>
                        )}
                    </div>
                </aside>
            </div>

            {showCreateModal && (
                <CreateCommunityModal onClose={() => setShowCreateModal(false)} />
            )}

            {showRulesModal && (
                <CommunityRulesModal onAccept={() => setShowRulesModal(false)} />
            )}
        </div>
    );
}
