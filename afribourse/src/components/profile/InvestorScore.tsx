// src/components/profile/InvestorScore.tsx
// Score Investisseur composite (Passeport) — affichage explicable des 5 composantes.
import { useQuery } from '@tanstack/react-query';
import { Gauge, Lock, ChevronRight } from 'lucide-react';
import { apiClient } from '../../lib/api-client';

interface ScoreComponent {
    key: string;
    label: string;
    weight: number;
    score: number;
    available: boolean;
    action: string;
}

interface PassportScore {
    total: number;
    percentile: number | null;
    summary: string;
    components: ScoreComponent[];
}

interface InvestorScoreProps {
    /** Score déjà disponible (profil public) ; sinon le composant le charge (profil perso). */
    score?: PassportScore | null;
    enabled?: boolean;
}

function scoreColor(score: number): string {
    if (score >= 50) return 'text-navy-700';
    if (score >= 25) return 'text-brand-700';
    return 'text-slate-500';
}

function barColor(score: number): string {
    if (score >= 50) return 'bg-brand-500';
    if (score >= 25) return 'bg-brand-400';
    return 'bg-brand-200';
}

export default function InvestorScore({ score: scoreProp, enabled = true }: InvestorScoreProps) {
    const { data: fetched, isLoading } = useQuery({
        queryKey: ['passport-score'],
        queryFn: async () => {
            const res = await apiClient.get('/investor-profile/passport-score');
            return res.data.data as PassportScore;
        },
        enabled: enabled && !scoreProp,
        staleTime: 2 * 60 * 1000,
    });

    const score = scoreProp ?? fetched;

    if (!score) {
        if (isLoading) {
            return (
                <div className="py-6 animate-pulse">
                    <div className="h-5 w-40 bg-navy-700/[0.06] rounded mb-4" />
                    <div className="h-16 bg-navy-700/[0.06] rounded" />
                </div>
            );
        }
        return null;
    }

    return (
        <section className="py-6">
            <div className="flex items-center gap-3 mb-4">
                <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center">
                    <Gauge className="w-4 h-4 text-brand-400" aria-hidden="true" />
                </div>
                <div>
                    <h3 className="font-extrabold text-navy-700">Score Investisseur</h3>
                    <p className="text-slate-500 text-xs">Bons comportements, pas gains rapides</p>
                </div>
            </div>

            <div>
                {/* Score principal */}
                <div className="flex items-end gap-3">
                    <div className={`text-4xl font-extrabold tabular-nums ${scoreColor(score.total)}`}>{score.total}</div>
                    <div className="text-slate-400 text-lg font-medium mb-1">/100</div>
                    {score.percentile != null && (
                        <span className="ml-auto mb-1 inline-flex items-center px-2.5 py-1 bg-brand-50 text-brand-800 rounded-full text-xs font-bold">
                            Top {score.percentile}%
                        </span>
                    )}
                </div>
                {score.summary && <p className="text-sm text-slate-500 mt-1">{score.summary}</p>}

                {/* Décomposition des 5 composantes */}
                <div className="mt-5 space-y-3">
                    {score.components.map((c) => (
                        <div key={c.key}>
                            <div className="flex items-center justify-between text-sm mb-1">
                                <span className="flex items-center gap-1.5 text-slate-700">
                                    {!c.available && <Lock className="w-3 h-3 text-slate-400" />}
                                    {c.label}
                                    <span className="text-slate-400 text-xs">· {Math.round(c.weight * 100)}%</span>
                                </span>
                                <span className={`font-semibold ${c.available ? 'text-navy-700' : 'text-slate-400'}`}>
                                    {c.available ? c.score : '—'}
                                </span>
                            </div>
                            <div className="h-1.5 w-full bg-navy-700/[0.06] rounded-full overflow-hidden">
                                <div
                                    className={`h-full rounded-full transition-all ${c.available ? barColor(c.score) : 'bg-navy-700/10'}`}
                                    style={{ width: c.available ? `${c.score}%` : '0%' }}
                                />
                            </div>
                            {/* Action concrète pour progresser */}
                            {c.score < 100 && (
                                <p className="flex items-center gap-1 text-xs text-slate-400 mt-1">
                                    <ChevronRight className="w-3 h-3" />
                                    {c.action}
                                </p>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}
