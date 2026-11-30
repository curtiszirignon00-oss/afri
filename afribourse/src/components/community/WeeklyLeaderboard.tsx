// src/components/community/WeeklyLeaderboard.tsx
import { Trophy, TrendingUp, Loader2, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWeeklyLeaderboard } from '../../hooks/useWeeklyLeaderboard';
import RankStreak from '../common/RankStreak';

/** Rang : les 3 premiers en orange (charte), les suivants en gris. */
const rankClass = (rank: number) =>
    rank === 1 ? 'bg-brand-500 text-navy-900'
        : rank <= 3 ? 'bg-brand-100 text-brand-800'
            : 'bg-navy-700/[0.06] text-slate-500';

/** Top 5 des portefeuilles de la semaine — sans carte, posé dans la colonne de droite. */
export default function WeeklyLeaderboard() {
    const { data, isLoading } = useWeeklyLeaderboard(5);
    const entries = data?.entries || [];

    if (!isLoading && entries.length === 0) return null;

    return (
        <section aria-labelledby="weekly-top-title">
            <div className="flex items-center justify-between mb-3">
                <h2 id="weekly-top-title" className="flex items-center gap-2 text-sm font-extrabold text-navy-700">
                    <Trophy className="w-4 h-4 text-brand-500" aria-hidden="true" />
                    Top 5 portefeuilles
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Simulateur · semaine</span>
            </div>

            {isLoading ? (
                <div className="flex justify-center py-6">
                    <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
                </div>
            ) : (
                <ol className="divide-y divide-navy-700/[0.07]">
                    {entries.map((entry) => {
                        const roi = entry.total_xp / 100; // total_xp stocke ROI * 100
                        const isPositive = roi >= 0;
                        return (
                            <li key={entry.userId}>
                                <Link
                                    to={`/profile/${entry.userId}`}
                                    className="flex items-center gap-3 py-2.5 group"
                                >
                                    <span className={`w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 text-xs font-extrabold tabular-nums ${rankClass(entry.rank)}`}>
                                        {entry.rank}
                                    </span>
                                    <span className="w-8 h-8 rounded-full bg-navy-700 flex items-center justify-center flex-shrink-0 overflow-hidden">
                                        {entry.avatar_url ? (
                                            <img src={entry.avatar_url} alt="" className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="text-xs font-bold text-white">
                                                {entry.username.charAt(0).toUpperCase()}
                                            </span>
                                        )}
                                    </span>
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-semibold text-navy-700 truncate group-hover:text-brand-700 transition-colors">
                                            {entry.username}
                                        </span>
                                        {entry.rank <= 3 ? (
                                            <RankStreak rank={entry.rank} days={entry.rank_streak_days} className="mt-0.5" />
                                        ) : (
                                            <span className="block text-[11px] text-slate-400 truncate">
                                                Niv. {entry.level} · {entry.title}
                                            </span>
                                        )}
                                    </span>
                                    <span className={`flex items-center gap-1 text-sm font-bold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                                        <TrendingUp className={`w-3.5 h-3.5 ${!isPositive ? 'rotate-180' : ''}`} aria-hidden="true" />
                                        {isPositive ? '+' : ''}{roi.toFixed(1)} %
                                    </span>
                                </Link>
                            </li>
                        );
                    })}
                </ol>
            )}

            {(data?.total_participants || 0) > 5 && (
                <Link
                    to="/classement"
                    className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:text-brand-700"
                >
                    Voir le classement complet
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
            )}
        </section>
    );
}
