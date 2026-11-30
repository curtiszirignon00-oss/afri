// src/components/common/RankStreak.tsx
// « 1er depuis 4 j » : nombre de jours consécutifs à la même place du classement (top 3 ROI).
// Le serveur ne calcule cette durée que pour le top 3 ; sans donnée, on affiche 1 j (place prise aujourd'hui).
import { Flame } from 'lucide-react';

interface Props {
    rank: number;
    days?: number | null;
    className?: string;
}

export default function RankStreak({ rank, days, className = '' }: Props) {
    if (rank > 3) return null;
    const d = Math.max(1, days ?? 1);
    const place = rank === 1 ? '1er' : `${rank}e`;
    return (
        <span
            className={`inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-800 tabular-nums whitespace-nowrap ${className}`}
            title={`${d} jour${d > 1 ? 's' : ''} consécutif${d > 1 ? 's' : ''} à la ${rank === 1 ? '1re' : place} place`}
        >
            <Flame className="w-3 h-3 text-brand-600" aria-hidden="true" />
            {place} depuis {d} j
        </span>
    );
}
