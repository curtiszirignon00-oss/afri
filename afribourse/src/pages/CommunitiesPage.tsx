// src/pages/CommunitiesPage.tsx
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
    Users, Plus, Search, Globe, Lock, Shield, Loader2, MessageSquare, Crown, CheckCircle, X,
    ChevronLeft, ChevronRight, Compass, UserCheck, LayoutGrid, PiggyBank, CandlestickChart, LineChart,
    Sprout, Landmark, Newspaper, GraduationCap, Coins, Building2, Wheat, Shapes, Star, type LucideIcon,
} from 'lucide-react';
import { useCommunities, useUserCommunities, COMMUNITY_CATEGORIES, type Community } from '../hooks/useCommunity';
import { useAuth } from '../contexts/AuthContext';
import CreateCommunityModal from '../components/community/CreateCommunityModal';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/communities';

const CATEGORY_ICONS: Record<string, LucideIcon> = {
    investissement: PiggyBank,
    trading: CandlestickChart,
    analyse: LineChart,
    debutants: Sprout,
    brvm: Landmark,
    actualites: Newspaper,
    education: GraduationCap,
    dividendes: Coins,
    'secteur-bancaire': Building2,
    'secteur-agricole': Wheat,
    autre: Shapes,
};

const VISIBILITY: Record<string, { label: string; icon: LucideIcon }> = {
    PUBLIC: { label: 'Publique', icon: Globe },
    PRIVATE: { label: 'Privée', icon: Lock },
    SECRET: { label: 'Secrète', icon: Shield },
};

const ROLE: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
    OWNER: { label: 'Propriétaire', icon: Crown, cls: 'bg-brand-500 text-navy-900' },
    ADMIN: { label: 'Admin', icon: Shield, cls: 'bg-navy-700 text-white' },
    MODERATOR: { label: 'Modérateur', icon: Shield, cls: 'bg-navy-700/[0.08] text-navy-700' },
    MEMBER: { label: 'Membre', icon: CheckCircle, cls: 'bg-navy-700/[0.06] text-navy-700' },
};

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

const navBtn = (active: boolean) =>
    `w-full flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors lg:border-l-2 lg:rounded-l-none ${active
        ? 'bg-navy-700/[0.06] text-navy-700 lg:border-brand-500'
        : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.03] lg:border-transparent'
    }`;

export default function CommunitiesPage() {
    const { isLoggedIn } = useAuth();
    const [activeTab, setActiveTab] = useState<'discover' | 'my'>('discover');
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState<string>('');
    const [showCreateModal, setShowCreateModal] = useState(false);

    const { data: discoverData, isLoading: discoverLoading } = useCommunities(page, { search, category: category || undefined });
    const { data: myData, isLoading: myLoading } = useUserCommunities(page);

    const isLoading = activeTab === 'discover' ? discoverLoading : myLoading;
    const communities: Community[] = activeTab === 'discover' ? discoverData?.data || [] : myData?.data || [];
    const totalPages = activeTab === 'discover' ? discoverData?.totalPages || 1 : myData?.totalPages || 1;

    const switchTab = (tab: 'discover' | 'my') => { setActiveTab(tab); setPage(1); };
    const pickCategory = (value: string) => { setCategory(value); setActiveTab('discover'); setPage(1); };
    const goTo = (n: number) => {
        setPage(Math.min(Math.max(1, n), totalPages));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const heading = activeTab === 'my'
        ? 'Mes communautés'
        : category
            ? COMMUNITY_CATEGORIES.find(c => c.value === category)?.label ?? 'Communautés'
            : 'Toutes les communautés';

    return (
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
            <Helmet>
                <title>Communautés d'Investisseurs BRVM — Groupes Thématiques | AfriBourse</title>
                <meta name="description" content="Explorez les communautés d'investisseurs par thème sur AfriBourse : secteur bancaire, télécoms, dividendes, débutants BRVM et plus. Rejoignez ou créez votre groupe." />
                <meta name="keywords" content="communautés investisseurs BRVM, groupes bourse Afrique, club investissement BRVM, secteurs BRVM communauté" />
                <link rel="canonical" href={`${SITE_URL}/communities`} />
                <meta property="og:type" content="website" />
                <meta property="og:site_name" content="AfriBourse" />
                <meta property="og:title" content="Communautés d'Investisseurs BRVM | AfriBourse" />
                <meta property="og:description" content="Groupes thématiques : banques, télécoms, dividendes, débutants. Rejoignez votre communauté." />
                <meta property="og:image" content={OG_IMAGE} />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta property="og:url" content={`${SITE_URL}/communities`} />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:site" content="@AfriBourse" />
                <meta name="twitter:title" content="Communautés BRVM | AfriBourse" />
                <meta name="twitter:description" content="Rejoignez des groupes d'investisseurs par thème sur la BRVM." />
                <meta name="twitter:image" content={OG_IMAGE} />
            </Helmet>

            {/* En-tête */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6 pb-6 border-b border-navy-700/10">
                <div>
                    <Link to="/community" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700 mb-2">
                        <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        Communauté
                    </Link>
                    <h1 className="text-3xl font-extrabold text-navy-700">Communautés</h1>
                    <p className="text-slate-500 mt-1">Rejoignez des groupes d'investisseurs et partagez vos connaissances.</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
                    {activeTab === 'discover' && (
                        <div className="relative w-full md:w-80">
                            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
                            <input
                                type="search"
                                placeholder="Rechercher une communauté…"
                                aria-label="Rechercher une communauté"
                                value={search}
                                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                                className="w-full h-10 pl-10 pr-9 text-sm bg-white border border-navy-700/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 placeholder:text-slate-400"
                            />
                            {search && (
                                <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy-700" aria-label="Effacer la recherche">
                                    <X size={15} />
                                </button>
                            )}
                        </div>
                    )}
                    {isLoggedIn && (
                        <button
                            onClick={() => setShowCreateModal(true)}
                            className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-600 hover:text-white transition-colors whitespace-nowrap"
                        >
                            <Plus className="w-4 h-4" aria-hidden="true" />
                            Créer une communauté
                        </button>
                    )}
                </div>
            </div>

            <div className="lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-10">
                {/* Barre latérale */}
                <nav aria-label="Filtres des communautés" className="mb-6 lg:mb-0">
                    <div className="lg:sticky lg:top-24 space-y-4 lg:space-y-6">
                        <div>
                            <p className={`hidden lg:block ${SECTION_LABEL}`}>Vue</p>
                            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
                                <li className="shrink-0">
                                    <button type="button" onClick={() => switchTab('discover')} aria-pressed={activeTab === 'discover'} className={navBtn(activeTab === 'discover')}>
                                        <Compass className={`h-4 w-4 ${activeTab === 'discover' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                        Découvrir
                                    </button>
                                </li>
                                {isLoggedIn && (
                                    <li className="shrink-0">
                                        <button type="button" onClick={() => switchTab('my')} aria-pressed={activeTab === 'my'} className={navBtn(activeTab === 'my')}>
                                            <UserCheck className={`h-4 w-4 ${activeTab === 'my' ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                            Mes communautés
                                        </button>
                                    </li>
                                )}
                            </ul>
                        </div>

                        <div>
                            <p className={`hidden lg:block ${SECTION_LABEL}`}>Thèmes</p>
                            <ul className="flex lg:flex-col gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
                                <li className="shrink-0">
                                    <button type="button" onClick={() => pickCategory('')} aria-pressed={activeTab === 'discover' && !category} className={navBtn(activeTab === 'discover' && !category)}>
                                        <LayoutGrid className={`h-4 w-4 ${activeTab === 'discover' && !category ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                        Tous les thèmes
                                    </button>
                                </li>
                                {COMMUNITY_CATEGORIES.map(c => {
                                    const Icon = CATEGORY_ICONS[c.value] ?? Shapes;
                                    const active = activeTab === 'discover' && category === c.value;
                                    return (
                                        <li key={c.value} className="shrink-0">
                                            <button type="button" onClick={() => pickCategory(c.value)} aria-pressed={active} className={navBtn(active)}>
                                                <Icon className={`h-4 w-4 ${active ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                                                {c.label}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    </div>
                </nav>

                <main className="min-w-0">
                    <h2 className="text-xl font-extrabold text-navy-700 mb-2">{heading}</h2>

                    {isLoading && (
                        <div className="flex justify-center py-16">
                            <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
                        </div>
                    )}

                    {!isLoading && communities.length === 0 && (
                        <div className="py-16 text-center">
                            <Users className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                            <h3 className="text-lg font-bold text-navy-700 mb-1">
                                {activeTab === 'my' ? "Vous n'avez rejoint aucune communauté" : 'Aucune communauté trouvée'}
                            </h3>
                            <p className="text-slate-500 text-sm mb-5">
                                {activeTab === 'my'
                                    ? 'Explorez les communautés et rejoignez celles qui vous intéressent.'
                                    : 'Essayez un autre thème ou une autre recherche.'}
                            </p>
                            {activeTab === 'my' ? (
                                <button onClick={() => switchTab('discover')} className="px-4 py-2.5 rounded-lg bg-navy-700 text-sm font-semibold text-white hover:bg-navy-800">
                                    Découvrir des communautés
                                </button>
                            ) : isLoggedIn && (
                                <button onClick={() => setShowCreateModal(true)} className="px-4 py-2.5 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-600 hover:text-white">
                                    Créer la première
                                </button>
                            )}
                        </div>
                    )}

                    {!isLoading && communities.length > 0 && (
                        <ul className="divide-y divide-navy-700/10">
                            {communities.map((community) => {
                                const vis = VISIBILITY[community.visibility] ?? VISIBILITY.PUBLIC;
                                const VisIcon = vis.icon;
                                const role = community.isMember ? ROLE[community.memberRole ?? 'MEMBER'] : null;
                                const RoleIcon = role?.icon;
                                const catLabel = COMMUNITY_CATEGORIES.find(c => c.value === community.category)?.label || community.category;
                                const CatIcon = community.category ? CATEGORY_ICONS[community.category] ?? Shapes : null;
                                return (
                                    <li key={community.id}>
                                        <Link to={`/communities/${community.slug}`} className="group flex items-start gap-4 py-5">
                                            <div className="w-16 h-16 rounded-xl bg-navy-700 flex items-center justify-center flex-shrink-0 overflow-hidden">
                                                {community.avatar_url ? (
                                                    <img src={community.avatar_url} alt="" className="w-full h-full object-cover" />
                                                ) : (
                                                    <Users className="w-7 h-7 text-brand-400" aria-hidden="true" />
                                                )}
                                            </div>

                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-x-2 gap-y-1 flex-wrap mb-0.5">
                                                    {catLabel && (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-brand-700">
                                                            {CatIcon && <CatIcon className="w-3 h-3" aria-hidden="true" />}
                                                            {catLabel}
                                                        </span>
                                                    )}
                                                    {community.is_featured && (
                                                        <span className="inline-flex items-center gap-1 rounded bg-brand-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-navy-900">
                                                            <Star className="w-3 h-3" aria-hidden="true" />
                                                            En vedette
                                                        </span>
                                                    )}
                                                    {community.is_verified && (
                                                        <span className="inline-flex items-center gap-1 rounded bg-navy-700 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                                                            <CheckCircle className="w-3 h-3" aria-hidden="true" />
                                                            Officielle
                                                        </span>
                                                    )}
                                                </div>
                                                <h3 className="text-lg font-extrabold leading-snug text-navy-700 group-hover:text-brand-700 transition-colors truncate">
                                                    {community.name}
                                                </h3>
                                                {community.description && (
                                                    <p className="mt-0.5 text-sm text-slate-500 line-clamp-2">{community.description}</p>
                                                )}
                                                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                                        <Users className="w-3.5 h-3.5" aria-hidden="true" />
                                                        {community.members_count} membre{community.members_count > 1 ? 's' : ''}
                                                    </span>
                                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                                                        {community.posts_count} publication{community.posts_count > 1 ? 's' : ''}
                                                    </span>
                                                    <span className="inline-flex items-center gap-1">
                                                        <VisIcon className="w-3.5 h-3.5" aria-hidden="true" />
                                                        {vis.label}
                                                    </span>
                                                    {role && RoleIcon && (
                                                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${role.cls}`}>
                                                            <RoleIcon className="w-3 h-3" aria-hidden="true" />
                                                            {role.label}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <ChevronRight className="w-5 h-5 text-slate-300 group-hover:text-brand-500 transition-colors self-center flex-shrink-0" aria-hidden="true" />
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}

                    {totalPages > 1 && (
                        <nav aria-label="Pagination des communautés" className="mt-8 pt-6 border-t border-navy-700/10 flex flex-wrap items-center justify-center gap-1.5">
                            <button type="button" onClick={() => goTo(page - 1)} disabled={page === 1}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                                Précédent
                            </button>
                            {pageNumbers(page, totalPages).map((n, i) =>
                                n === '…' ? (
                                    <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                                ) : (
                                    <button key={n} type="button" onClick={() => goTo(n)} aria-current={n === page ? 'page' : undefined}
                                        className={`h-9 min-w-9 px-3 rounded-lg text-sm font-semibold tabular-nums transition-colors ${n === page ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-700/[0.05]'}`}>
                                        {n}
                                    </button>
                                )
                            )}
                            <button type="button" onClick={() => goTo(page + 1)} disabled={page === totalPages}
                                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                                Suivant
                                <ChevronRight className="w-4 h-4" aria-hidden="true" />
                            </button>
                        </nav>
                    )}
                </main>
            </div>

            {showCreateModal && (
                <CreateCommunityModal onClose={() => setShowCreateModal(false)} />
            )}
        </div>
    );
}
