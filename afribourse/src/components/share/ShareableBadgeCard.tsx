// src/components/share/ShareableBadgeCard.tsx
import { Zap, Award } from 'lucide-react';
import type { Achievement } from '../../types';
import { CardShell } from './CardBranding';
import AchievementGlyph from '../common/AchievementGlyph';

interface ShareableBadgeCardProps {
    achievement: Achievement;
    unlockedDate?: string;
}

const RARITY_LABELS: Record<string, string> = {
    common: 'Commun',
    rare: 'Rare',
    epic: 'Épique',
    legendary: 'Légendaire',
};

/** Rareté rendue par l'intensité de l'orange plutôt que par des couleurs arc-en-ciel. */
const RARITY_STYLE: Record<string, { ring: string; chip: string }> = {
    common: { ring: 'bg-navy-700/[0.06] text-navy-700', chip: 'bg-navy-700/[0.06] text-navy-700' },
    rare: { ring: 'bg-brand-100 text-brand-700', chip: 'bg-brand-100 text-brand-800' },
    epic: { ring: 'bg-brand-500 text-navy-900', chip: 'bg-brand-500 text-navy-900' },
    legendary: { ring: 'bg-navy-700 text-brand-400 ring-4 ring-brand-500', chip: 'bg-navy-700 text-brand-300' },
};

export default function ShareableBadgeCard({ achievement, unlockedDate }: ShareableBadgeCardProps) {
    const style = RARITY_STYLE[achievement.rarity] || RARITY_STYLE.common;

    return (
        <CardShell icon={Award} eyebrow="Badge débloqué" title={achievement.name} subtitle="Académie AfriBourse">
            <div className="text-center">
                <div className={`w-24 h-24 rounded-full mx-auto mb-3 flex items-center justify-center ${style.ring}`}>
                    <AchievementGlyph icon={achievement.icon} className="w-11 h-11" />
                </div>
                <span className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${style.chip}`}>
                    {RARITY_LABELS[achievement.rarity] || achievement.rarity}
                </span>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">{achievement.description}</p>

                {achievement.xp_reward > 0 && (
                    <p className="mt-3 inline-flex items-center gap-1.5 text-sm font-extrabold text-brand-700">
                        <Zap className="w-4 h-4" aria-hidden="true" />
                        +{achievement.xp_reward} XP
                    </p>
                )}

                {unlockedDate && (
                    <p className="mt-2 text-xs text-slate-500">
                        Débloqué le {new Date(unlockedDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                    </p>
                )}

                <p className="mt-4 pt-4 border-t border-navy-700/10 text-xs font-bold text-navy-700">
                    Rejoins AfriBourse et débloque tes badges
                    <span className="block text-[10px] font-medium text-slate-400">africbourse.com/register</span>
                </p>
            </div>
        </CardShell>
    );
}
