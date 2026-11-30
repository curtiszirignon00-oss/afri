// src/pages/LeaderboardPage.tsx
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Trophy, TrendingUp, Crown, Loader2, ChevronLeft, Users, Flame, Info } from 'lucide-react';
import { apiClient } from '../lib/api-client';
import { Helmet } from 'react-helmet-async';
import RankStreak from '../components/common/RankStreak';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/classement';

interface LeaderboardEntry {
    rank: number;
    userId: string;
    username: string;
    avatar_url: string | null;
    level: number;
    total_xp: number;
    title: string;
    title_emoji: string;
    rank_streak_days?: number;
}

interface LeaderboardResponse {
    type: string;
    entries: LeaderboardEntry[];
    total_participants: number;
    updated_at: string;
}

/** total_xp stocke le ROI × 100 */
const roiOf = (e: LeaderboardEntry) => e.total_xp / 100;

function Roi({ value, size = 'sm' }: { value: number; size?: 'sm' | 'lg' }) {
    const up = value >= 0;
    return (
        <span className={`inline-flex items-center gap-1 font-extrabold tabular-nums ${up ? 'text-green-600' : 'text-red-600'} ${size === 'lg' ? 'text-xl' : 'text-sm'}`}>
            <TrendingUp className={`${size === 'lg' ? 'w-4 h-4' : 'w-3.5 h-3.5'} ${up ? '' : 'rotate-180'}`} aria-hidden="true" />
            {up ? '+' : ''}{value.toFixed(1)} %
        </span>
    );
}

function Avatar({ entry, className }: { entry: LeaderboardEntry; className: string }) {
    return (
        <span className={`rounded-full bg-navy-700 flex items-center justify-center flex-shrink-0 overflow-hidden ${className}`}>
            {entry.avatar_url ? (
                <img src={entry.avatar_url} alt="" className="w-full h-full object-cover" />
            ) : (
                <span className="font-bold text-white">{entry.username.charAt(0).toUpperCase()}</span>
            )}
        </span>
    );
}

/** Podium : 2e – 1er – 3e, hauteurs décroissantes, 1er en orange plein. */
function Podium({ entries }: { entries: LeaderboardEntry[] }) {
    const order = [entries[1], entries[0], entries[2]].filter(Boolean) as LeaderboardEntry[];
    const height: Record<number, string> = { 1: 'h-28', 2: 'h-20', 3: 'h-14' };
    return (
        <div className="grid grid-cols-3 items-end gap-3 sm:gap-6 pt-4">
            {order.map(entry => {
                const first = entry.rank === 1;
                return (
                    <Link key={entry.userId} to={`/profile/${entry.userId}`} className="group flex flex-col items-center text-center min-w-0">
                        {first && <Crown className="w-6 h-6 text-brand-500 mb-1" aria-hidden="true" />}
                        <Avatar
                            entry={entry}
                            className={`${first ? 'w-20 h-20 text-2xl ring-4 ring-brand-500' : 'w-14 h-14 text-lg ring-2 ring-navy-700/15'}`}
                        />
                        <p className="mt-2 w-full truncate text-sm font-bold text-navy-700 group-hover:text-brand-700 transition-colors">{entry.username}</p>
                        <p className="text-[11px] text-slate-400 truncate w-full">Niv. {entry.level} · {entry.title}</p>
                        <div className="mt-1"><Roi value={roiOf(entry)} size={first ? 'lg' : 'sm'} /></div>
                        <RankStreak rank={entry.rank} days={entry.rank_streak_days} className="mt-1.5" />
                        <div className={`mt-3 w-full rounded-t-xl flex items-start justify-center pt-2 ${height[entry.rank]} ${first ? 'bg-brand-500 text-navy-900' : 'bg-navy-700 text-white'}`}>
                            <span className="text-2xl font-extrabold tabular-nums">{entry.rank}</span>
                        </div>
                    </Link>
                );
            })}
        </div>
    );
}

export default function LeaderboardPage() {
    const { data, isLoading } = useQuery<LeaderboardResponse>({
        queryKey: ['leaderboard-page-roi'],
        queryFn: async () => {
            const response = await apiClient.get<LeaderboardResponse>('/gamification/leaderboard/roi?limit=10');
            return response.data;
        },
    });

    const entries = data?.entries || [];
    const podium = entries.slice(0, 3);
    const rest = entries.slice(3);

    return (
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 pb-24">
            <Helmet>
                <title>Classement des Investisseurs BRVM — Top Traders | AfriBourse</title>
                <meta name="description" content="Découvrez le classement des meilleurs investisseurs AfriBourse. Compétition hebdomadaire basée sur la performance du portefeuille virtuel BRVM." />
                <meta name="keywords" content="classement investisseurs BRVM, leaderboard bourse Afrique, compétition investissement, meilleur portefeuille BRVM" />
                <link rel="canonical" href={`${SITE_URL}/classement`} />
                <meta property="og:type" content="website" />
                <meta property="og:site_name" content="AfriBourse" />
                <meta property="og:title" content="Classement des Investisseurs AfriBourse" />
                <meta property="og:description" content="Le classement hebdomadaire des meilleurs investisseurs sur la BRVM simulée." />
                <meta property="og:image" content={OG_IMAGE} />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta property="og:url" content={`${SITE_URL}/classement`} />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:site" content="@AfriBourse" />
                <meta name="twitter:title" content="Classement AfriBourse" />
                <meta name="twitter:description" content="Les meilleurs investisseurs BRVM de la semaine." />
                <meta name="twitter:image" content={OG_IMAGE} />
            </Helmet>

            {/* En-tête */}
            <div className="mb-6 pb-6 border-b border-navy-700/10">
                <Link to="/community" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700 mb-2">
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Communauté
                </Link>
                <div className="flex items-end justify-between gap-4">
                    <div>
                        <h1 className="flex items-center gap-2 text-3xl font-extrabold text-navy-700">
                            <Trophy className="w-7 h-7 text-brand-500" aria-hidden="true" />
                            Classement
                        </h1>
                        <p className="text-slate-500 mt-1">Les 10 meilleurs portefeuilles du simulateur, par rendement.</p>
                    </div>
                    {(data?.total_participants ?? 0) > 0 && (
                        <p className="text-right text-xs text-slate-500 shrink-0">
                            <span className="block text-2xl font-extrabold text-navy-700 tabular-nums">{data!.total_participants.toLocaleString('fr-FR')}</span>
                            participants
                        </p>
                    )}
                </div>
            </div>

            {isLoading && (
                <div className="flex justify-center py-16">
                    <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
                </div>
            )}

            {!isLoading && entries.length === 0 && (
                <div className="text-center py-16">
                    <Users className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                    <p className="font-bold text-navy-700">Aucun participant pour le moment</p>
                    <p className="text-sm text-slate-500 mt-1">Le classement sera bientôt disponible.</p>
                </div>
            )}

            {!isLoading && podium.length > 0 && <Podium entries={podium} />}

            {!isLoading && rest.length > 0 && (
                <ol className="mt-8 border-t-2 border-navy-700/10 divide-y divide-navy-700/10">
                    {rest.map(entry => (
                        <li key={entry.userId}>
                            <Link to={`/profile/${entry.userId}`} className="group flex items-center gap-3 sm:gap-4 py-3.5">
                                <span className="w-8 text-center text-lg font-extrabold text-slate-400 tabular-nums">{entry.rank}</span>
                                <Avatar entry={entry} className="w-10 h-10 text-sm" />
                                <span className="flex-1 min-w-0">
                                    <span className="block text-sm font-bold text-navy-700 truncate group-hover:text-brand-700 transition-colors">{entry.username}</span>
                                    <span className="flex items-center gap-1.5 text-xs text-slate-400">
                                        Niv. {entry.level} · {entry.title}
                                        {(entry.rank_streak_days ?? 0) > 0 && (
                                            <span className="inline-flex items-center gap-0.5 font-semibold text-brand-700">
                                                <Flame className="w-3 h-3" aria-hidden="true" />
                                                {entry.rank_streak_days} j
                                            </span>
                                        )}
                                    </span>
                                </span>
                                <Roi value={roiOf(entry)} />
                            </Link>
                        </li>
                    ))}
                </ol>
            )}

            {!isLoading && entries.length > 0 && (
                <p className="mt-8 flex items-start gap-2 text-xs text-slate-500">
                    <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400" aria-hidden="true" />
                    Portefeuilles virtuels du simulateur AfriBourse — simulation pédagogique, sur la base des cours réels de la BRVM.
                </p>
            )}
        </div>
    );
}
