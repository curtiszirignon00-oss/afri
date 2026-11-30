// src/components/gamification/WeeklyChallengeCard.tsx
// Carte défi avec progression

import { Zap, CheckCircle, Gift, BookOpen, TrendingUp, Users, Flame } from 'lucide-react';
import type { ChallengeProgress, GamificationChallengeType } from '../../types';

interface WeeklyChallengeCardProps {
  progress: ChallengeProgress;
  onClaim?: () => void;
  isClaimLoading?: boolean;
  className?: string;
}

export function WeeklyChallengeCard({
  progress,
  onClaim,
  isClaimLoading = false,
  className = ''
}: WeeklyChallengeCardProps) {
  const { challenge, current, completed, claimed } = progress;

  // Pourcentage de progression
  const progressPercent = Math.min((current / challenge.target) * 100, 100);

  // Icône selon le type de défi
  const getChallengeIcon = (type: GamificationChallengeType): React.ReactNode => {
    switch (type) {
      case 'module':
        return <BookOpen className="w-5 h-5" />;
      case 'quiz':
        return <CheckCircle className="w-5 h-5" />;
      case 'trade':
        return <TrendingUp className="w-5 h-5" />;
      case 'social':
        return <Users className="w-5 h-5" />;
      case 'streak':
        return <Flame className="w-5 h-5" />;
      default:
        return <Gift className="w-5 h-5" />;
    }
  };

  // Couleur selon le type
  const getChallengeColor = (type: GamificationChallengeType): string => {
    switch (type) {
      case 'module':
        return 'from-navy-500 to-navy-400';
      case 'quiz':
        return 'from-green-500 to-green-400';
      case 'trade':
        return 'from-navy-500 to-navy-400';
      case 'social':
        return 'from-navy-500 to-navy-400';
      case 'streak':
        return 'from-brand-500 to-brand-400';
      default:
        return 'from-slate-500 to-slate-400';
    }
  };

  const gradientColor = getChallengeColor(challenge.challenge_type);
  const icon = getChallengeIcon(challenge.challenge_type);

  return (
    <div className={`bg-white rounded-xl border border-slate-200 p-4 ${className}`}>
      <div className="flex items-start justify-between mb-3">
        {/* Icône et titre */}
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-lg bg-gradient-to-br ${gradientColor} text-white`}>
            {icon}
          </div>
          <div>
            <h3 className="font-semibold text-navy-900">{challenge.title}</h3>
            <p className="text-sm text-slate-500">{challenge.description}</p>
          </div>
        </div>

        {/* Badge complété ou récompense */}
        {completed && !claimed && (
          <span className="px-2 py-1 bg-green-100 text-green-700 text-xs font-medium rounded-full animate-pulse">
            Terminé !
          </span>
        )}
        {claimed && (
          <span className="px-2 py-1 bg-slate-100 text-slate-500 text-xs font-medium rounded-full">
            Réclamé
          </span>
        )}
      </div>

      {/* Barre de progression */}
      <div className="mb-3">
        <div className="flex justify-between text-sm mb-1">
          <span className="text-slate-600">{current} / {challenge.target}</span>
          <span className="font-medium text-slate-700">{Math.round(progressPercent)}%</span>
        </div>
        <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
          <div
            className={`h-full bg-gradient-to-r ${gradientColor} rounded-full transition-all duration-500`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Récompense et bouton */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1 text-amber-600">
          <Zap className="w-4 h-4" />
          <span className="font-semibold">+{challenge.xp_reward} XP</span>
        </div>

        {completed && !claimed && onClaim && (
          <button
            onClick={onClaim}
            disabled={isClaimLoading}
            className={`
              flex items-center gap-1.5 px-4 py-2 rounded-lg
              bg-green-600 text-white font-medium
              hover:bg-green-700 transition-colors
              disabled:opacity-50 disabled:cursor-not-allowed
            `}
          >
            <Gift className="w-4 h-4" />
            {isClaimLoading ? 'Chargement...' : 'Réclamer'}
          </button>
        )}
      </div>
    </div>
  );
}

export default WeeklyChallengeCard;
