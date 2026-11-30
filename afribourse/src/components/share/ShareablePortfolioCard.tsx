// src/components/share/ShareablePortfolioCard.tsx
import { Wallet, TrendingUp, TrendingDown, Banknote, BarChart3 } from 'lucide-react';
import type { ShareablePortfolioData } from '../../types/share';
import { CardShell, CardStat, formatFcfa } from './CardBranding';

interface ShareablePortfolioCardProps {
    data: ShareablePortfolioData;
}

export default function ShareablePortfolioCard({ data }: ShareablePortfolioCardProps) {
    const isPositive = data.gainLoss >= 0;
    const Trend = isPositive ? TrendingUp : TrendingDown;
    const total = data.cashBalance + data.stocksValue;
    const stocksPct = total > 0 ? (data.stocksValue / total) * 100 : 0;

    return (
        <CardShell icon={Wallet} eyebrow="Portefeuille virtuel" title="Mon portefeuille" subtitle="Simulateur AfriBourse">
            {/* Valeur + performance */}
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Valeur totale</p>
            <p className="text-3xl font-extrabold text-navy-700 tabular-nums">{formatFcfa(data.totalValue)}</p>
            <p className={`mt-1 inline-flex items-center gap-1.5 text-sm font-bold tabular-nums ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                <Trend className="w-4 h-4" aria-hidden="true" />
                {isPositive ? '+' : ''}{formatFcfa(data.gainLoss)} ({isPositive ? '+' : ''}{data.gainLossPercent.toFixed(2)} %)
            </p>

            {/* Répartition liquidités / actions */}
            <div className="mt-5 pt-4 border-t border-navy-700/10">
                <div className="h-2 rounded-full bg-navy-700/10 overflow-hidden flex">
                    <div className="h-full bg-brand-500" style={{ width: `${stocksPct}%` }} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4">
                    <div className="flex items-start gap-2">
                        <BarChart3 className="w-4 h-4 text-brand-600 mt-0.5" aria-hidden="true" />
                        <CardStat label="Actions" value={formatFcfa(data.stocksValue)} />
                    </div>
                    <div className="flex items-start gap-2">
                        <Banknote className="w-4 h-4 text-navy-400 mt-0.5" aria-hidden="true" />
                        <CardStat label="Liquidités" value={formatFcfa(data.cashBalance)} />
                    </div>
                </div>
            </div>

            {/* Principales positions */}
            {data.topPositions && data.topPositions.length > 0 && (
                <div className="mt-5 pt-4 border-t border-navy-700/10">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">Principales positions</p>
                    <ol className="divide-y divide-navy-700/[0.07]">
                        {data.topPositions.slice(0, 3).map((position, idx) => (
                            <li key={idx} className="flex items-center gap-3 py-2">
                                <span className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-extrabold ${idx === 0 ? 'bg-brand-500 text-navy-900' : 'bg-navy-700/[0.06] text-navy-700'}`}>
                                    {idx + 1}
                                </span>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-bold text-navy-700 font-mono">{position.ticker}</p>
                                    <p className="text-[11px] text-slate-500 truncate">{position.companyName}</p>
                                </div>
                                <div className="text-right">
                                    <p className="text-sm font-extrabold text-brand-700 tabular-nums">{position.percent.toFixed(1)} %</p>
                                    <p className="text-[11px] text-slate-500 tabular-nums">{formatFcfa(position.value)}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                </div>
            )}
        </CardShell>
    );
}
