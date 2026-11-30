// src/pages/CommunityDetailPage.tsx
const POSTS_DISABLED = false;
import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
    Users,
    MessageSquare,
    Settings,
    Globe,
    Lock,
    Shield,
    Crown,
    CheckCircle,
    Loader2,
    UserPlus,
    LogOut,
    Clock,
    AlertCircle,
    Trophy,
    Calendar,
    Video,
    ExternalLink,
    MapPin,
    Plus,
    Edit,
    Trash2,
    Eye,
    EyeOff,
    Play,
    Share2,
    Copy,
    RefreshCw,
    X,
    ChevronLeft,
    ChevronRight,
    Info,
    type LucideIcon,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import {
    useCommunity,
    useCommunityPosts,
    useJoinCommunity,
    useLeaveCommunity,
    useCommunityMembers,
    useGetInviteLink,
    useRegenerateInviteLink,
    COMMUNITY_CATEGORIES,
    type CommunityPost,
} from '../hooks/useCommunity';

import { useAuth } from '../contexts/AuthContext';
import { CommunityPostTile } from '../components/community/CommunityPostPreview';
import CommunityPostComposer from '../components/community/CommunityPostComposer';
import CommunitySectionComposer from '../components/community/CommunitySectionComposer';
import CommunityMembersModal from '../components/community/CommunityMembersModal';
import { isSectionsCommunity, canPostInSection, SECTION_CONFIG, SECTION_ORDER, type CommunitySection } from '../config/communitySections';
import CommunitySettingsModal from '../components/community/CommunitySettingsModal';
import { Leaderboard } from '../components/challenge/Leaderboard';
import {
    usePublishedEvents,
    useIsEventsAdmin,
    useAllEvents,
    useRegisterToEvent,
    useCancelRegistration,
    usePublishEvent,
    useCancelEvent,
    useCompleteEvent,
    useDeleteEvent,
    isEventPast,
    isRegistrationOpen,
    formatEventType,
    type Event,
} from '../hooks/useEvents';
import EventFormModal from '../components/events/EventFormModal';

const SECTION_LABEL = 'mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400';

const navBtn = (active: boolean) =>
    `w-full flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors lg:border-l-2 lg:rounded-l-none ${active
        ? 'bg-navy-700/[0.06] text-navy-700 lg:border-brand-500'
        : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.03] lg:border-transparent'
    }`;

const ROLE_BADGE: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
    OWNER: { label: 'Propriétaire', icon: Crown, cls: 'bg-brand-500 text-navy-900' },
    ADMIN: { label: 'Admin', icon: Shield, cls: 'bg-navy-700 text-white' },
    MODERATOR: { label: 'Modérateur', icon: Shield, cls: 'bg-navy-700/[0.08] text-navy-700' },
};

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

type CommunityTab = 'posts' | 'about' | 'members' | 'leaderboard' | 'events';
const TABS: readonly CommunityTab[] = ['posts', 'about', 'members'];
const TABS_CHALLENGE: readonly CommunityTab[] = ['leaderboard', 'events', 'posts', 'about', 'members'];

// Slug de la communauté du challenge AfriBourse
const CHALLENGE_COMMUNITY_SLUG = '-challenge-afribourse-le-hub-de-lelite';

export default function CommunityDetailPage() {
    const { slug } = useParams<{ slug: string }>();
    const { isLoggedIn, userProfile } = useAuth();

    // Détecter si c'est la communauté du challenge
    const isChallengeCommunity = slug === CHALLENGE_COMMUNITY_SLUG;

    // Dernier onglet / dernière rubrique ouverts, mémorisés par communauté (on revient où on était)
    const storeKey = `afb:community:${slug}`;
    const readStored = <T extends string>(field: string, allowed: readonly T[], fallback: T): T => {
        try {
            const v = localStorage.getItem(`${storeKey}:${field}`) as T | null;
            return v && allowed.includes(v) ? v : fallback;
        } catch {
            return fallback;
        }
    };
    const [activeTab, setActiveTabState] = useState<CommunityTab>(() =>
        readStored<CommunityTab>('tab', isChallengeCommunity ? TABS_CHALLENGE : TABS, isChallengeCommunity ? 'leaderboard' : 'posts')
    );
    const [postsPage, setPostsPage] = useState(1);
    const [activeSection, setActiveSectionState] = useState<CommunitySection>(() =>
        readStored<CommunitySection>('section', SECTION_ORDER, 'MES_ANALYSES')
    );
    const remember = (field: string, value: string) => {
        try { localStorage.setItem(`${storeKey}:${field}`, value); } catch { /* stockage indisponible */ }
    };
    const setActiveTab = (t: CommunityTab) => { setActiveTabState(t); remember('tab', t); };
    const setActiveSection = (s: CommunitySection) => { setActiveSectionState(s); remember('section', s); };
    const navigate = useNavigate();
    // Lecture d'une publication : page dédiée (le retour rouvre la même rubrique grâce à la mémorisation)
    const openPost = (p: CommunityPost) => navigate(`/communities/post/${p.id}`);

    // Changement de communauté sans démontage de la page : relire ce qui était mémorisé pour celle-ci
    useEffect(() => {
        setActiveTabState(readStored<CommunityTab>('tab', isChallengeCommunity ? TABS_CHALLENGE : TABS, isChallengeCommunity ? 'leaderboard' : 'posts'));
        setActiveSectionState(readStored<CommunitySection>('section', SECTION_ORDER, 'MES_ANALYSES'));
        setPostsPage(1);
    }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
    const [showMembersModal, setShowMembersModal] = useState(false);
    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const [showEventFormModal, setShowEventFormModal] = useState(false);
    const [editingEvent, setEditingEvent] = useState<Event | null>(null);
    const [showInviteModal, setShowInviteModal] = useState(false);
    const [inviteLink, setInviteLink] = useState<string | null>(null);

    const { data: community, isLoading, error } = useCommunity(slug || '');

    // Events hooks (seulement pour la communauté challenge)
    const { data: isEventsAdmin } = useIsEventsAdmin();
    const { data: publishedEvents, isLoading: eventsLoading } = usePublishedEvents();
    const { data: allEvents } = useAllEvents();
    const registerToEvent = useRegisterToEvent();
    const cancelRegistration = useCancelRegistration();
    const publishEvent = usePublishEvent();
    const cancelEvent = useCancelEvent();
    const completeEvent = useCompleteEvent();
    const deleteEvent = useDeleteEvent();

    // Utiliser tous les événements si admin, sinon seulement les publiés
    const events = isEventsAdmin ? allEvents : publishedEvents;
    const sectionsEnabled = isSectionsCommunity(slug, community?.settings);
    const { data: postsData, isLoading: postsLoading } = useCommunityPosts(
        community?.id || '',
        postsPage,
        sectionsEnabled ? activeSection : undefined
    );
    const { data: membersData } = useCommunityMembers(community?.id || '', 1);

    const joinCommunity = useJoinCommunity();
    const leaveCommunity = useLeaveCommunity();
    const getInviteLink = useGetInviteLink();
    const regenerateInvite = useRegenerateInviteLink();

    const posts = postsData?.data || [];
    const totalPostsPages = postsData?.totalPages || 1;
    const members = membersData?.data || [];

    const handleJoin = async () => {
        if (!community) return;

        try {
            const result = await joinCommunity.mutateAsync(community.id);
            if (result.status === 'pending') {
                toast.success('Votre demande a été envoyée. En attente d\'approbation.');
            } else {
                toast.success('Vous avez rejoint la communauté !');
            }
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Erreur lors de l\'adhesion');
        }
    };

    const handleLeave = async () => {
        if (!community) return;

        if (!confirm('Êtes-vous sûr de vouloir quitter cette communauté ?')) return;

        try {
            await leaveCommunity.mutateAsync(community.id);
            toast.success('Vous avez quitté la communauté');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Erreur lors du depart');
        }
    };

    const handleOpenInvite = async () => {
        if (!community) return;
        setShowInviteModal(true);
        if (!inviteLink) {
            try {
                const result = await getInviteLink.mutateAsync(community.id);
                setInviteLink(`${window.location.origin}/communities/join/${result.invite_token}`);
            } catch {
                toast.error('Erreur lors de la génération du lien d\'invitation');
            }
        }
    };

    const handleRegenerateInvite = async () => {
        if (!community) return;
        try {
            const result = await regenerateInvite.mutateAsync(community.id);
            setInviteLink(`${window.location.origin}/communities/join/${result.invite_token}`);
            toast.success('Lien d\'invitation regénéré');
        } catch {
            toast.error('Erreur lors de la regénération du lien');
        }
    };

    const handleCopyInviteLink = () => {
        if (!inviteLink) return;
        navigator.clipboard.writeText(inviteLink);
        toast.success('Lien copié !');
    };

    const getVisibilityIcon = (visibility: string) => {
        switch (visibility) {
            case 'PUBLIC':
                return <Globe className="w-4 h-4" aria-hidden="true" />;
            case 'PRIVATE':
                return <Lock className="w-4 h-4" aria-hidden="true" />;
            case 'SECRET':
                return <Shield className="w-4 h-4" aria-hidden="true" />;
            default:
                return <Globe className="w-4 h-4" />;
        }
    };

    const canManage = community?.memberRole === 'OWNER' || community?.memberRole === 'ADMIN' || userProfile?.role === 'admin';

    if (isLoading) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
            </div>
        );
    }

    if (error || !community) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center px-4">
                <div className="text-center">
                    <AlertCircle className="w-10 h-10 text-navy-700/30 mx-auto mb-3" />
                    <h2 className="text-xl font-extrabold text-navy-700 mb-2">Communauté introuvable</h2>
                    <Link to="/communities" className="text-sm font-semibold text-navy-700 hover:text-brand-700">
                        Retour aux communautés
                    </Link>
                </div>
            </div>
        );
    }

    const visibilityLabel = community.visibility === 'PUBLIC' ? 'Publique' : community.visibility === 'PRIVATE' ? 'Privée' : 'Secrète';
    const sectionCfg = SECTION_CONFIG[activeSection];
    const SectionIcon = sectionCfg.icon;
    const openSection = (s: CommunitySection) => {
        setActiveTab('posts');
        setActiveSection(s);
        setPostsPage(1);
    };
    const goToPostsPage = (n: number) => {
        setPostsPage(Math.min(Math.max(1, n), totalPostsPages));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    const categoryLabel = community.category
        ? COMMUNITY_CATEGORIES.find((c) => c.value === community.category)?.label || community.category
        : null;

    return (
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
            {/* En-tête */}
            <div className="mb-6 pb-6 border-b border-navy-700/10">
                <Link to="/communities" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700 mb-4">
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Communautés
                </Link>

                {community.banner_url && (
                    <div className="h-32 sm:h-40 rounded-2xl overflow-hidden mb-5 bg-navy-700">
                        <img src={community.banner_url} alt="" className="w-full h-full object-cover" />
                    </div>
                )}

                <div className="flex flex-col md:flex-row md:items-center gap-4">
                    <div className="w-20 h-20 rounded-2xl bg-navy-700 flex items-center justify-center overflow-hidden flex-shrink-0">
                        {community.avatar_url ? (
                            <img src={community.avatar_url} alt={community.name} className="w-full h-full object-cover" />
                        ) : (
                            <Users className="w-9 h-9 text-brand-400" aria-hidden="true" />
                        )}
                    </div>

                    <div className="flex-1 min-w-0">
                        {categoryLabel && (
                            <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-0.5">{categoryLabel}</p>
                        )}
                        <h1 className="flex items-center gap-2 text-3xl font-extrabold text-navy-700">
                            <span className="truncate">{community.name}</span>
                            {community.is_verified && <CheckCircle className="w-6 h-6 text-brand-500 flex-shrink-0" aria-label="Communauté officielle" />}
                        </h1>
                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
                            <span className="inline-flex items-center gap-1">{getVisibilityIcon(community.visibility)}{visibilityLabel}</span>
                            <span className="inline-flex items-center gap-1 tabular-nums"><Users className="w-4 h-4" aria-hidden="true" />{community.members_count} membre{community.members_count > 1 ? 's' : ''}</span>
                            <span className="inline-flex items-center gap-1 tabular-nums"><MessageSquare className="w-4 h-4" aria-hidden="true" />{community.posts_count} publication{community.posts_count > 1 ? 's' : ''}</span>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        {canManage && (
                            <button onClick={handleOpenInvite}
                                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors">
                                <Share2 className="w-4 h-4" aria-hidden="true" />
                                Inviter
                            </button>
                        )}
                        {isLoggedIn && !community.isMember && !community.hasPendingRequest && (
                            <button onClick={handleJoin} disabled={joinCommunity.isPending}
                                className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-600 hover:text-white disabled:opacity-50 transition-colors">
                                {joinCommunity.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" aria-hidden="true" />}
                                Rejoindre
                            </button>
                        )}
                        {!isLoggedIn && (
                            <Link to={`/login?redirect=/communities/${community.slug}`}
                                className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-600 hover:text-white transition-colors">
                                <UserPlus className="w-4 h-4" aria-hidden="true" />
                                Se connecter pour rejoindre
                            </Link>
                        )}
                        {community.hasPendingRequest && (
                            <span className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-brand-50 text-sm font-semibold text-brand-800">
                                <Clock className="w-4 h-4" aria-hidden="true" />
                                Demande en attente
                            </span>
                        )}
                        {community.isMember && community.memberRole !== 'OWNER' && (
                            <button onClick={handleLeave} disabled={leaveCommunity.isPending}
                                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg text-sm font-semibold text-slate-500 hover:text-red-600 disabled:opacity-50 transition-colors">
                                {leaveCommunity.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" aria-hidden="true" />}
                                Quitter
                            </button>
                        )}
                        {canManage && (
                            <button onClick={() => setShowSettingsModal(true)} aria-label="Paramètres de la communauté"
                                className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-navy-700/15 text-navy-700 hover:border-brand-500 transition-colors">
                                <Settings className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                </div>
            </div>

            <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
                {/* Barre latérale : espace principal + rubriques */}
                <nav aria-label="Navigation de la communauté" className="mb-6 lg:mb-0">
                    <div className="lg:sticky lg:top-24 space-y-4 lg:space-y-6">
                        <div>
                            <p className={`hidden lg:block ${SECTION_LABEL}`}>Espace</p>
                            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
                                {isChallengeCommunity && (
                                    <li className="shrink-0">
                                        <button type="button" onClick={() => setActiveTab('leaderboard')} aria-pressed={activeTab === 'leaderboard'} className={navBtn(activeTab === 'leaderboard')}>
                                            <Trophy className={`h-4 w-4 ${activeTab === 'leaderboard' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                            Classement
                                        </button>
                                    </li>
                                )}
                                {isChallengeCommunity && (
                                    <li className="shrink-0">
                                        <button type="button" onClick={() => setActiveTab('events')} aria-pressed={activeTab === 'events'} className={navBtn(activeTab === 'events')}>
                                            <Calendar className={`h-4 w-4 ${activeTab === 'events' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                            Événements
                                        </button>
                                    </li>
                                )}
                                <li className="shrink-0">
                                    <button type="button" onClick={() => setActiveTab('posts')} aria-pressed={activeTab === 'posts'} className={navBtn(activeTab === 'posts')}>
                                        <MessageSquare className={`h-4 w-4 ${activeTab === 'posts' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                        Publications
                                    </button>
                                </li>
                                <li className="shrink-0">
                                    <button type="button" onClick={() => setActiveTab('about')} aria-pressed={activeTab === 'about'} className={navBtn(activeTab === 'about')}>
                                        <Info className={`h-4 w-4 ${activeTab === 'about' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                        À propos
                                    </button>
                                </li>
                                <li className="shrink-0">
                                    <button type="button" onClick={() => setActiveTab('members')} aria-pressed={activeTab === 'members'} className={navBtn(activeTab === 'members')}>
                                        <Users className={`h-4 w-4 ${activeTab === 'members' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                        Membres
                                        <span className={`ml-auto pl-2 text-xs tabular-nums ${activeTab === 'members' ? 'text-navy-700' : 'text-slate-400'}`}>{community.members_count}</span>
                                    </button>
                                </li>
                            </ul>
                        </div>

                        {sectionsEnabled && (
                            <div>
                                <p className={`hidden lg:block ${SECTION_LABEL}`}>Rubriques</p>
                                <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
                                    {SECTION_ORDER.map((key) => {
                                        const cfg = SECTION_CONFIG[key];
                                        const Icon = cfg.icon;
                                        const active = activeTab === 'posts' && activeSection === key;
                                        return (
                                            <li key={key} className="shrink-0">
                                                <button type="button" onClick={() => openSection(key)} aria-pressed={active} className={navBtn(active)}>
                                                    <Icon className={`h-4 w-4 ${active ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                                    {cfg.label}
                                                    {cfg.write === 'admin' && (
                                                        <Lock className="ml-auto h-3 w-3 text-slate-300" aria-label="Publication réservée à l'équipe" />
                                                    )}
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        )}
                    </div>
                </nav>

                <main className="min-w-0 max-w-3xl">
                {activeTab === 'leaderboard' && isChallengeCommunity && (
                    <div className="min-w-0">
                        <div className="bg-slate-50 border border-yellow-200 rounded-xl p-6 mb-6">
                            <div className="flex items-start gap-4">
                                <div className="p-3 bg-yellow-100 rounded-full">
                                    <Trophy className="w-6 h-6 text-yellow-600" />
                                </div>
                                <div>
                                    <h3 className="font-semibold text-navy-700 mb-1">
                                        Classement du Challenge AfriBourse 2026
                                    </h3>
                                    <p className="text-sm text-slate-600">
                                        Le classement est mis a jour chaque fin de journee.
                                        Il est base sur la performance en pourcentage du portefeuille concours
                                        par rapport au capital initial de 1 000 000 FCFA.
                                    </p>
                                </div>
                            </div>
                        </div>
                        <Leaderboard limit={20} showMyRank={true} />
                    </div>
                )}

                {/* Events Tab - uniquement pour la communauté challenge */}
                {activeTab === 'events' && isChallengeCommunity && (
                    <div className="max-w-3xl mx-auto">
                        <div className="bg-navy-700/[0.04] border border-navy-700/15 rounded-xl p-6 mb-6">
                            <div className="flex items-start gap-4">
                                <div className="p-3 bg-navy-50 rounded-full">
                                    <Calendar className="w-6 h-6 text-navy-700" />
                                </div>
                                <div className="flex-1">
                                    <h3 className="font-semibold text-navy-700 mb-1">
                                        Evenements du Challenge
                                    </h3>
                                    <p className="text-sm text-slate-600">
                                        Retrouvez ici tous les webinaires, formations et evenements lies au Challenge AfriBourse 2026.
                                    </p>
                                </div>
                                {/* Bouton créer événement pour admin */}
                                {isEventsAdmin && (
                                    <button
                                        onClick={() => {
                                            setEditingEvent(null);
                                            setShowEventFormModal(true);
                                        }}
                                        className="flex items-center gap-2 px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors text-sm font-medium"
                                    >
                                        <Plus className="w-4 h-4" />
                                        Creer
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Chargement */}
                        {eventsLoading && (
                            <div className="flex justify-center py-8">
                                <Loader2 className="w-6 h-6 animate-spin text-navy-700" />
                            </div>
                        )}

                        {/* Liste des événements */}
                        {!eventsLoading && events && events.length > 0 && (
                            <div className="space-y-4">
                                {events.map((event) => {
                                    const isPast = isEventPast(event);
                                    const canRegister = isRegistrationOpen(event);
                                    const eventDate = new Date(event.event_date);
                                    const day = eventDate.getDate();
                                    const month = eventDate.toLocaleString('fr-FR', { month: 'short' });
                                    const time = eventDate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

                                    return (
                                        <div
                                            key={event.id}
                                            className={`bg-white rounded-xl border border-navy-700/10 border border-slate-200 overflow-hidden ${
                                                isPast ? 'opacity-75' : ''
                                            }`}
                                        >
                                            {/* Badge de statut */}
                                            <div
                                                className={`px-4 py-2 text-sm font-medium flex items-center justify-between ${
                                                    event.status === 'DRAFT'
                                                        ? 'bg-slate-400 text-white'
                                                        : event.status === 'CANCELLED'
                                                        ? 'bg-red-500 text-white'
                                                        : isPast
                                                        ? 'bg-slate-500 text-white'
                                                        : 'bg-navy-700 text-white'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2">
                                                    {!isPast && event.status === 'PUBLISHED' && (
                                                        <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></span>
                                                    )}
                                                    {event.status === 'DRAFT' && (
                                                        <>
                                                            <EyeOff className="w-4 h-4" />
                                                            Brouillon
                                                        </>
                                                    )}
                                                    {event.status === 'CANCELLED' && 'Annule'}
                                                    {event.status === 'PUBLISHED' && !isPast && 'A venir'}
                                                    {(event.status === 'PUBLISHED' || event.status === 'COMPLETED') && isPast && 'Termine'}
                                                </div>
                                                <span className="text-xs opacity-75">
                                                    {formatEventType(event.type)}
                                                </span>
                                            </div>

                                            <div className="p-6">
                                                <div className="flex items-start gap-4">
                                                    {/* Date */}
                                                    <div
                                                        className={`flex-shrink-0 w-16 h-16 rounded-xl flex flex-col items-center justify-center ${
                                                            isPast ? 'bg-slate-100' : 'bg-navy-700/[0.08]'
                                                        }`}
                                                    >
                                                        <span
                                                            className={`text-2xl font-bold ${
                                                                isPast ? 'text-slate-500' : 'text-navy-700'
                                                            }`}
                                                        >
                                                            {day}
                                                        </span>
                                                        <span
                                                            className={`text-xs uppercase ${
                                                                isPast ? 'text-slate-400' : 'text-brand-500'
                                                            }`}
                                                        >
                                                            {month}
                                                        </span>
                                                    </div>

                                                    {/* Contenu */}
                                                    <div className="flex-1">
                                                        <h4
                                                            className={`font-semibold text-lg mb-1 ${
                                                                isPast ? 'text-slate-700' : 'text-navy-700'
                                                            }`}
                                                        >
                                                            {event.title}
                                                        </h4>
                                                        <p
                                                            className={`text-sm mb-3 ${
                                                                isPast ? 'text-slate-500' : 'text-slate-600'
                                                            }`}
                                                        >
                                                            {event.description}
                                                        </p>
                                                        <div
                                                            className={`flex flex-wrap items-center gap-4 text-sm ${
                                                                isPast ? 'text-slate-400' : 'text-slate-500'
                                                            }`}
                                                        >
                                                            <div className="flex items-center gap-1">
                                                                <Clock className="w-4 h-4" />
                                                                <span>{time} ({event.timezone})</span>
                                                            </div>
                                                            {event.is_online ? (
                                                                <div className="flex items-center gap-1">
                                                                    <Video className="w-4 h-4" />
                                                                    <span>
                                                                        {event.platform === 'zoom'
                                                                            ? 'Zoom'
                                                                            : event.platform === 'google_meet'
                                                                            ? 'Google Meet'
                                                                            : event.platform === 'teams'
                                                                            ? 'Microsoft Teams'
                                                                            : 'En ligne'}
                                                                    </span>
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center gap-1">
                                                                    <MapPin className="w-4 h-4" />
                                                                    <span>{event.physical_location}</span>
                                                                </div>
                                                            )}
                                                            {event._count && (
                                                                <div className="flex items-center gap-1">
                                                                    <Users className="w-4 h-4" />
                                                                    <span>
                                                                        {event._count.registrations} inscrit(s)
                                                                        {event.max_participants && ` / ${event.max_participants}`}
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </div>

                                                        {/* Lien de réunion pour les inscrits */}
                                                        {event.isRegistered && event.meeting_url && !isPast && (
                                                            <div className="mt-3 p-3 bg-green-50 border border-green-200 rounded-lg">
                                                                <p className="text-sm text-green-700 font-medium mb-1">
                                                                    Vous etes inscrit !
                                                                </p>
                                                                <a
                                                                    href={event.meeting_url}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    className="inline-flex items-center gap-2 text-green-600 hover:text-green-700 text-sm"
                                                                >
                                                                    <ExternalLink className="w-4 h-4" />
                                                                    Acceder a la reunion
                                                                </a>
                                                                {event.meeting_id && (
                                                                    <p className="text-xs text-green-600 mt-1">
                                                                        ID: {event.meeting_id}
                                                                        {event.meeting_password && ` | Mot de passe: ${event.meeting_password}`}
                                                                    </p>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Actions */}
                                                <div className="mt-4 pt-4 border-t flex items-center justify-between">
                                                    <span className="text-sm text-slate-500">
                                                        {event.is_free ? 'Gratuit' : `${event.price?.toLocaleString()} FCFA`}
                                                    </span>

                                                    <div className="flex items-center gap-2">
                                                        {/* Boutons admin */}
                                                        {isEventsAdmin && (
                                                            <>
                                                                <button
                                                                    onClick={() => {
                                                                        setEditingEvent(event);
                                                                        setShowEventFormModal(true);
                                                                    }}
                                                                    className="p-2 text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.04] rounded-lg transition-colors"
                                                                    title="Modifier"
                                                                >
                                                                    <Edit className="w-4 h-4" />
                                                                </button>

                                                                {event.status === 'DRAFT' && (
                                                                    <button
                                                                        onClick={async () => {
                                                                            try {
                                                                                await publishEvent.mutateAsync(event.id);
                                                                                toast.success('Evenement publie');
                                                                            } catch (err) {
                                                                                toast.error('Erreur lors de la publication');
                                                                            }
                                                                        }}
                                                                        className="p-2 text-slate-500 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                                                                        title="Publier"
                                                                    >
                                                                        <Eye className="w-4 h-4" />
                                                                    </button>
                                                                )}

                                                                {event.status === 'PUBLISHED' && !isPast && (
                                                                    <button
                                                                        onClick={async () => {
                                                                            if (confirm('Annuler cet evenement ?')) {
                                                                                try {
                                                                                    await cancelEvent.mutateAsync(event.id);
                                                                                    toast.success('Evenement annule');
                                                                                } catch (err) {
                                                                                    toast.error('Erreur');
                                                                                }
                                                                            }
                                                                        }}
                                                                        className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                                                        title="Annuler"
                                                                    >
                                                                        <EyeOff className="w-4 h-4" />
                                                                    </button>
                                                                )}

                                                                {isPast && event.status === 'PUBLISHED' && (
                                                                    <button
                                                                        onClick={async () => {
                                                                            const replayUrl = prompt('URL du replay (optionnel):');
                                                                            try {
                                                                                await completeEvent.mutateAsync({
                                                                                    eventId: event.id,
                                                                                    replay_url: replayUrl || undefined,
                                                                                });
                                                                                toast.success('Evenement marque comme termine');
                                                                            } catch (err) {
                                                                                toast.error('Erreur');
                                                                            }
                                                                        }}
                                                                        className="p-2 text-slate-500 hover:text-brand-700 hover:bg-navy-700/[0.06] rounded-lg transition-colors"
                                                                        title="Marquer termine"
                                                                    >
                                                                        <CheckCircle className="w-4 h-4" />
                                                                    </button>
                                                                )}

                                                                <button
                                                                    onClick={async () => {
                                                                        if (confirm('Supprimer cet evenement ?')) {
                                                                            try {
                                                                                await deleteEvent.mutateAsync(event.id);
                                                                                toast.success('Evenement supprime');
                                                                            } catch (err) {
                                                                                toast.error('Erreur');
                                                                            }
                                                                        }
                                                                    }}
                                                                    className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                                                    title="Supprimer"
                                                                >
                                                                    <Trash2 className="w-4 h-4" />
                                                                </button>
                                                            </>
                                                        )}

                                                        {/* Boutons utilisateur */}
                                                        {!isPast && event.status === 'PUBLISHED' && (
                                                            <>
                                                                {event.isRegistered ? (
                                                                    <button
                                                                        onClick={async () => {
                                                                            try {
                                                                                await cancelRegistration.mutateAsync(event.id);
                                                                                toast.success('Inscription annulee');
                                                                            } catch (err: any) {
                                                                                toast.error(err.response?.data?.error || 'Erreur');
                                                                            }
                                                                        }}
                                                                        disabled={cancelRegistration.isPending}
                                                                        className="px-4 py-2 text-red-600 border border-red-200 rounded-lg hover:bg-red-50 transition-colors text-sm font-medium disabled:opacity-50"
                                                                    >
                                                                        Annuler inscription
                                                                    </button>
                                                                ) : canRegister && isLoggedIn ? (
                                                                    <button
                                                                        onClick={async () => {
                                                                            try {
                                                                                await registerToEvent.mutateAsync(event.id);
                                                                                toast.success('Inscription reussie !');
                                                                            } catch (err: any) {
                                                                                toast.error(err.response?.data?.error || 'Erreur');
                                                                            }
                                                                        }}
                                                                        disabled={registerToEvent.isPending}
                                                                        className="inline-flex items-center gap-2 px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors text-sm font-medium disabled:opacity-50"
                                                                    >
                                                                        {registerToEvent.isPending ? (
                                                                            <Loader2 className="w-4 h-4 animate-spin" />
                                                                        ) : (
                                                                            <UserPlus className="w-4 h-4" />
                                                                        )}
                                                                        S'inscrire
                                                                    </button>
                                                                ) : !isLoggedIn ? (
                                                                    <Link
                                                                        to="/login"
                                                                        className="inline-flex items-center gap-2 px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors text-sm font-medium"
                                                                    >
                                                                        Connectez-vous pour vous inscrire
                                                                    </Link>
                                                                ) : (
                                                                    <span className="text-sm text-slate-500">
                                                                        Inscriptions fermees
                                                                    </span>
                                                                )}
                                                            </>
                                                        )}

                                                        {/* Replay */}
                                                        {isPast && event.replay_url && (
                                                            <a
                                                                href={event.replay_url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="inline-flex items-center gap-2 text-navy-700 hover:text-navy-800 text-sm font-medium"
                                                            >
                                                                <Play className="w-4 h-4" />
                                                                Voir le replay
                                                            </a>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Message si pas d'événements */}
                        {!eventsLoading && (!events || events.length === 0) && (
                            <div className="bg-white rounded-xl border border-navy-700/10 p-12 text-center">
                                <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-4" />
                                <h3 className="text-lg font-semibold text-navy-700 mb-2">
                                    Aucun evenement programme
                                </h3>
                                <p className="text-slate-600">
                                    Les prochains evenements seront annonces ici. Restez connectes!
                                </p>
                            </div>
                        )}
                    </div>
                )}

                {/* Publications */}
                {activeTab === 'posts' && (
                    <div>
                        <div className="mb-5">
                            {sectionsEnabled ? (
                                <>
                                    <h2 className="flex items-center gap-2 text-xl font-extrabold text-navy-700">
                                        <SectionIcon className="w-5 h-5 text-brand-500" aria-hidden="true" />
                                        {sectionCfg.label}
                                    </h2>
                                    <p className="mt-1 text-sm text-slate-500">{sectionCfg.description}</p>
                                </>
                            ) : (
                                <h2 className="text-xl font-extrabold text-navy-700">Publications</h2>
                            )}
                        </div>

                        {!POSTS_DISABLED && community.isMember && (
                            sectionsEnabled ? (
                                canPostInSection(activeSection, canManage) ? (
                                    <div className="mb-6">
                                        <CommunitySectionComposer
                                            communityId={community.id}
                                            section={activeSection}
                                            isAdmin={canManage}
                                        />
                                    </div>
                                ) : (
                                    <p className="mb-6 py-3 border-y border-navy-700/10 flex items-center gap-2 text-sm text-slate-500">
                                        <Lock className="w-4 h-4 text-slate-400 flex-shrink-0" aria-hidden="true" />
                                        Rubrique en lecture seule : seule l'équipe y publie. Vous pouvez aimer et commenter.
                                    </p>
                                )
                            ) : (
                                <div className="mb-6">
                                    <CommunityPostComposer communityId={community.id} canModerate={canManage} />
                                </div>
                            )
                        )}

                        {postsLoading && (
                            <div className="flex justify-center py-12">
                                <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
                            </div>
                        )}

                        {!postsLoading && posts.length === 0 && (
                            <div className="py-16 text-center">
                                <MessageSquare className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                                <h3 className="text-lg font-bold text-navy-700 mb-1">Aucune publication</h3>
                                <p className="text-sm text-slate-500">
                                    {community.isMember
                                        ? 'Soyez le premier à publier ici.'
                                        : 'Rejoignez la communauté pour voir et publier des contenus.'}
                                </p>
                            </div>
                        )}

                        {!postsLoading && posts.length > 0 && (
                            <div className="space-y-10">
                                {/* 1re publication en grand (page 1), les suivantes en grille d'aperçus */}
                                {postsPage === 1 && (
                                    <CommunityPostTile post={posts[0]} variant="lead" onOpen={openPost} />
                                )}
                                {(postsPage === 1 ? posts.length > 1 : posts.length > 0) && (
                                    <div className={`grid sm:grid-cols-2 gap-x-6 gap-y-10 ${postsPage === 1 ? 'pt-8 border-t border-navy-700/10' : ''}`}>
                                        {(postsPage === 1 ? posts.slice(1) : posts).map((post: CommunityPost) => (
                                            <CommunityPostTile key={post.id} post={post} onOpen={openPost} />
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {totalPostsPages > 1 && (
                            <nav aria-label="Pagination des publications" className="mt-8 pt-6 border-t border-navy-700/10 flex flex-wrap items-center justify-center gap-1.5">
                                <button type="button" onClick={() => goToPostsPage(postsPage - 1)} disabled={postsPage === 1}
                                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                                    Précédent
                                </button>
                                {pageNumbers(postsPage, totalPostsPages).map((n, i) =>
                                    n === '…' ? (
                                        <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                                    ) : (
                                        <button key={n} type="button" onClick={() => goToPostsPage(n)} aria-current={n === postsPage ? 'page' : undefined}
                                            className={`h-9 min-w-9 px-3 rounded-lg text-sm font-semibold tabular-nums transition-colors ${n === postsPage ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-700/[0.05]'}`}>
                                            {n}
                                        </button>
                                    )
                                )}
                                <button type="button" onClick={() => goToPostsPage(postsPage + 1)} disabled={postsPage === totalPostsPages}
                                    className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                                    Suivant
                                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                </button>
                            </nav>
                        )}
                    </div>
                )}

                {/* À propos */}
                {activeTab === 'about' && (
                    <div className="divide-y divide-navy-700/10">
                        <h2 className="text-xl font-extrabold text-navy-700 pb-4">À propos</h2>
                        {community.description && (
                            <section className="py-5">
                                <h3 className={SECTION_LABEL}>Description</h3>
                                <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{community.description}</p>
                            </section>
                        )}

                        {(categoryLabel || (community.tags && community.tags.length > 0)) && (
                            <section className="py-5">
                                <h3 className={SECTION_LABEL}>Thème & tags</h3>
                                <div className="flex flex-wrap items-center gap-2">
                                    {categoryLabel && (
                                        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mr-2">{categoryLabel}</span>
                                    )}
                                    {community.tags?.map((tag) => (
                                        <span key={tag} className="px-2 py-0.5 rounded bg-navy-700/[0.06] text-navy-700 text-xs font-medium">#{tag}</span>
                                    ))}
                                </div>
                            </section>
                        )}

                        {community.rules && community.rules.length > 0 && (
                            <section className="py-5">
                                <h3 className={SECTION_LABEL}>Règles de la communauté</h3>
                                <ol className="divide-y divide-navy-700/[0.07]">
                                    {community.rules.map((rule, index) => (
                                        <li key={index} className="flex gap-3 py-3">
                                            <span className="w-7 h-7 rounded-md bg-navy-700/[0.06] text-navy-700 flex items-center justify-center text-sm font-extrabold tabular-nums flex-shrink-0">
                                                {index + 1}
                                            </span>
                                            <div>
                                                <p className="font-bold text-navy-700">{rule.title}</p>
                                                <p className="text-sm text-slate-600">{rule.description}</p>
                                            </div>
                                        </li>
                                    ))}
                                </ol>
                            </section>
                        )}

                        <section className="py-5">
                            <h3 className={SECTION_LABEL}>Créée par</h3>
                            <Link to={`/profile/${community.creator.id}`} className="group inline-flex items-center gap-3">
                                <span className="w-10 h-10 rounded-full bg-navy-700 flex items-center justify-center overflow-hidden text-white text-sm font-bold">
                                    {community.creator.profile?.avatar_url ? (
                                        <img src={community.creator.profile.avatar_url} alt="" className="w-full h-full object-cover" />
                                    ) : (
                                        <>{community.creator.name?.[0]}{community.creator.lastname?.[0]}</>
                                    )}
                                </span>
                                <span>
                                    <span className="block font-bold text-navy-700 group-hover:text-brand-700 transition-colors">
                                        {community.creator.name} {community.creator.lastname}
                                    </span>
                                    {community.creator.profile?.username && (
                                        <span className="block text-sm text-slate-500">@{community.creator.profile.username}</span>
                                    )}
                                </span>
                                <Crown className="w-4 h-4 text-brand-500" aria-label="Propriétaire" />
                            </Link>
                        </section>
                    </div>
                )}

                {/* Membres */}
                {activeTab === 'members' && (
                    <div>
                        <div className="flex items-baseline justify-between pb-4 border-b border-navy-700/10">
                            <h2 className="text-xl font-extrabold text-navy-700">
                                Membres <span className="text-slate-400 font-semibold tabular-nums">{community.members_count}</span>
                            </h2>
                            {canManage && (
                                <button onClick={() => setShowMembersModal(true)} className="text-sm font-semibold text-navy-700 hover:text-brand-700">
                                    Gérer les membres
                                </button>
                            )}
                        </div>

                        <ul className="divide-y divide-navy-700/10">
                            {members.slice(0, 10).map((member) => {
                                const badge = ROLE_BADGE[member.role];
                                const BadgeIcon = badge?.icon;
                                return (
                                    <li key={member.id}>
                                        <Link to={`/profile/${member.user.id}`} className="group flex items-center gap-3 py-3">
                                            <span className="w-10 h-10 rounded-full bg-navy-700 flex items-center justify-center overflow-hidden text-white text-sm font-bold flex-shrink-0">
                                                {member.user.profile?.avatar_url ? (
                                                    <img src={member.user.profile.avatar_url} alt="" className="w-full h-full object-cover" />
                                                ) : (
                                                    <>{member.user.name?.[0]}{member.user.lastname?.[0]}</>
                                                )}
                                            </span>
                                            <span className="flex-1 min-w-0">
                                                <span className="block font-semibold text-navy-700 truncate group-hover:text-brand-700 transition-colors">
                                                    {member.user.name} {member.user.lastname}
                                                </span>
                                                {member.user.profile?.username && (
                                                    <span className="block text-sm text-slate-500">@{member.user.profile.username}</span>
                                                )}
                                            </span>
                                            {badge && BadgeIcon && (
                                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold ${badge.cls}`}>
                                                    <BadgeIcon className="w-3 h-3" aria-hidden="true" />
                                                    {badge.label}
                                                </span>
                                            )}
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>

                        {community.members_count > 10 && (
                            <button onClick={() => setShowMembersModal(true)}
                                className="mt-2 w-full py-3 border-t border-navy-700/10 text-sm font-semibold text-navy-700 hover:text-brand-700">
                                Voir tous les membres
                            </button>
                        )}
                    </div>
                )}
                </main>
            </div>

            {/* Modals */}
            {showMembersModal && (
                <CommunityMembersModal
                    communityId={community.id}
                    canManage={canManage}
                    onClose={() => setShowMembersModal(false)}
                />
            )}

            {showSettingsModal && (
                <CommunitySettingsModal
                    community={community}
                    onClose={() => setShowSettingsModal(false)}
                />
            )}

            {/* Modal création/édition événement */}
            {showEventFormModal && (
                <EventFormModal
                    isOpen={showEventFormModal}
                    onClose={() => {
                        setShowEventFormModal(false);
                        setEditingEvent(null);
                    }}
                    event={editingEvent}
                />
            )}

            {/* Modal lien d'invitation */}
            {showInviteModal && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-navy-900/60">
                    <div className="bg-white rounded-2xl w-full max-w-md border border-navy-700/10">
                        <div className="flex items-center justify-between p-5 border-b">
                            <div className="flex items-center gap-2">
                                <Share2 className="w-5 h-5 text-brand-500" />
                                <h3 className="font-extrabold text-navy-700">Inviter des membres</h3>
                            </div>
                            <button onClick={() => setShowInviteModal(false)} className="p-1 rounded-lg hover:bg-slate-100">
                                <X className="w-5 h-5 text-slate-500" />
                            </button>
                        </div>

                        <div className="p-5">
                            <p className="text-sm text-slate-600 mb-4">
                                Partagez ce lien pour permettre à d'autres personnes de rejoindre <strong>{community.name}</strong>.
                                Même les communautés privées et secrètes peuvent être rejointes via ce lien.
                            </p>

                            {getInviteLink.isPending ? (
                                <div className="flex items-center justify-center py-6">
                                    <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
                                </div>
                            ) : inviteLink ? (
                                <>
                                    <div className="flex items-center gap-2 mb-3">
                                        <input
                                            readOnly
                                            value={inviteLink}
                                            className="flex-1 text-sm px-3 py-2 border border-navy-700/15 rounded-lg bg-navy-700/[0.03] text-navy-700 truncate focus:outline-none"
                                        />
                                        <button
                                            onClick={handleCopyInviteLink}
                                            className="p-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors flex-shrink-0"
                                            title="Copier le lien"
                                        >
                                            <Copy className="w-4 h-4" />
                                        </button>
                                    </div>

                                    <button
                                        onClick={handleCopyInviteLink}
                                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-500 text-navy-900 rounded-xl hover:bg-brand-600 hover:text-white transition-colors font-bold mb-3"
                                    >
                                        <Copy className="w-4 h-4" />
                                        Copier le lien d'invitation
                                    </button>

                                    <button
                                        onClick={handleRegenerateInvite}
                                        disabled={regenerateInvite.isPending}
                                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-sm text-slate-500 hover:text-slate-700 transition-colors"
                                    >
                                        {regenerateInvite.isPending ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                            <RefreshCw className="w-3 h-3" />
                                        )}
                                        Regénérer le lien (invalide l'ancien)
                                    </button>
                                </>
                            ) : (
                                <div className="text-center py-4 text-slate-500 text-sm">
                                    Erreur lors de la génération du lien
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
