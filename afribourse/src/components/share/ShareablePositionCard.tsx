// src/components/share/ShareablePositionCard.tsx
import { TrendingUp, TrendingDown, BarChart3 } from 'lucide-react';
import type { ShareablePositionData } from '../../types/share';
import { CardShell, CardStat, formatFcfa } from './CardBranding';

interface ShareablePositionCardProps {
    data: ShareablePositionData;
}

export default function ShareablePositionCard({ data }: ShareablePositionCardProps) {
    const isPositive = data.gainLoss >= 0;
    const Trend = isPositive ? TrendingUp : TrendingDown;

    return (
        <CardShell
            icon={BarChart3}
            eyebrow="Ma position"
            title={data.ticker}
            subtitle={data.companyName}
            aside={data.logoUrl ? (
                <div className="w-11 h-11 rounded-xl bg-white p-1 flex-shrink-0">
                    <img src={data.logoUrl} alt="" className="w-full h-full object-contain" />
                </div>
            ) : undefined}
        >
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Plus ou moins-value</p>
            <p className={`flex items-center gap-2 text-3xl font-extrabold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                <Trend className="w-6 h-6" aria-hidden="true" />
                {isPositive ? '+' : ''}{data.gainLossPercent.toFixed(2)} %
            </p>
            <p className={`text-sm font-semibold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                {isPositive ? '+' : ''}{formatFcfa(data.gainLoss)}
            </p>

            <div className="mt-5 pt-4 border-t border-navy-700/10 grid grid-cols-2 gap-x-4 gap-y-3">
                <CardStat label="Quantité" value={`${data.quantity.toLocaleString('fr-FR')} actions`} />
                <CardStat label="Prix de revient" value={formatFcfa(data.averageBuyPrice)} />
                <CardStat label="Cours actuel" value={formatFcfa(data.currentPrice)} />
                <CardStat label="Valeur" value={formatFcfa(data.currentValue)} />
            </div>
        </CardShell>
    );
}
