// src/components/share/ShareablePerformanceCard.tsx
import { TrendingUp, TrendingDown, Activity, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import type { ShareablePerformanceData } from '../../types/share';
import { CardShell, CardStat, formatFcfa } from './CardBranding';

interface ShareablePerformanceCardProps {
    data: ShareablePerformanceData;
}

const signed = (n: number, digits = 2) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)} %`;

export default function ShareablePerformanceCard({ data }: ShareablePerformanceCardProps) {
    const isPositive = data.gainLoss >= 0;

    return (
        <CardShell
            icon={isPositive ? TrendingUp : TrendingDown}
            eyebrow="Performance"
            title="Ma performance"
            subtitle={data.timeFilter}
        >
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Rendement</p>
            <p className={`text-4xl font-extrabold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                {signed(data.gainLossPercent)}
            </p>
            <p className={`text-sm font-semibold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                {isPositive ? '+' : ''}{formatFcfa(data.gainLoss)}
            </p>

            <div className="mt-5 pt-4 border-t border-navy-700/10 grid grid-cols-2 gap-4">
                <CardStat label="Valeur actuelle" value={formatFcfa(data.totalValue)} />
                {data.dailyPerf && (
                    <div className="flex items-start gap-2">
                        <Activity className="w-4 h-4 text-brand-600 mt-0.5" aria-hidden="true" />
                        <CardStat
                            label="Aujourd'hui"
                            value={signed(data.dailyPerf.percent)}
                            tone={data.dailyPerf.percent >= 0 ? 'up' : 'down'}
                        />
                    </div>
                )}
            </div>

            {(data.bestDay || data.worstDay) && (
                <div className="mt-4 pt-4 border-t border-navy-700/10 grid grid-cols-2 gap-4">
                    {data.bestDay && (
                        <div className="flex items-start gap-2">
                            <ArrowUpRight className="w-4 h-4 text-green-600 mt-0.5" aria-hidden="true" />
                            <CardStat label="Meilleur jour" value={signed(data.bestDay.percent)} tone="up" />
                        </div>
                    )}
                    {data.worstDay && (
                        <div className="flex items-start gap-2">
                            <ArrowDownRight className="w-4 h-4 text-red-600 mt-0.5" aria-hidden="true" />
                            <CardStat label="Pire jour" value={signed(data.worstDay.percent)} tone="down" />
                        </div>
                    )}
                </div>
            )}
        </CardShell>
    );
}
