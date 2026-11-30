import { Clock, TrendingUp, ChevronRight, Timer } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

const TIER_BADGE: Record<string, { label: string; cls: string }> = {
  FREE:  { label: 'Gratuit',        cls: 'bg-green-100 text-green-700' },
  PLUS:  { label: 'Investisseur+',  cls: 'bg-navy-50 text-navy-700' },
  MAX:   { label: 'Max',            cls: 'bg-navy-50 text-navy-700' },
};

const CAT_COLOR: Record<string, string> = {
  WORLD_CRISIS:   'from-red-50 to-brand-50 border-red-200',
  BULL_RUN:       'from-green-50 to-green-50 border-green-200',
  BRVM_EVENT:     'from-navy-50 to-navy-50 border-navy-700/15',
  SECTOR_SHOCK:   'from-yellow-50 to-amber-50 border-yellow-200',
  STRATEGY:       'from-navy-50 to-navy-50 border-navy-700/15',
};

export interface StaticScenario {
  slug: string;
  title: string;
  description: string;
  category: string;
  tier: string;
  years: number[];
  startBudget: number;
  locked?: boolean;
  comingSoon?: boolean;
}

interface Props {
  scenario: StaticScenario;
}

export default function ScenarioCard({ scenario }: Props) {
  const navigate = useNavigate();
  const tier = TIER_BADGE[scenario.tier] ?? TIER_BADGE.FREE;
  const gradient = CAT_COLOR[scenario.category] ?? CAT_COLOR.BRVM_EVENT;
  const isLocked = !!scenario.comingSoon;

  function handleClick() {
    if (isLocked) return;
    navigate(`/time-machine/${scenario.slug}`);
  }

  return (
    <div
      onClick={handleClick}
      role="button"
      tabIndex={isLocked ? -1 : 0}
      aria-disabled={isLocked}
      aria-label={`${scenario.title}${isLocked ? ' — bientôt disponible' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className={`relative group rounded-2xl border bg-gradient-to-br ${gradient} p-5 flex flex-col gap-3 transition-all duration-200 ${
        isLocked
          ? 'opacity-75 cursor-not-allowed'
          : 'cursor-pointer hover:shadow-md hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy-700'
      }`}
    >
      {/* Coming soon overlay */}
      {scenario.comingSoon && (
        <div className="absolute inset-0 rounded-2xl bg-white/60 backdrop-blur-[1px] flex flex-col items-center justify-center z-10 gap-2">
          <div className="bg-white rounded-xl px-4 py-2.5 flex items-center gap-2 border border-navy-700/10">
            <Timer className="w-4 h-4 text-amber-500" />
            <span className="text-sm font-bold text-slate-700">Bientôt disponible</span>
          </div>
          <p className="text-[10px] text-slate-500 font-medium">En cours de développement</p>
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {!isLocked && (
            <span className="w-2 h-2 rounded-full bg-green-400 inline-block" title="Disponible" />
          )}
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${tier.cls}`}>
            {tier.label}
          </span>
        </div>
        {!isLocked && (
          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-colors shrink-0 mt-0.5" />
        )}
      </div>

      {/* Title */}
      <h3 className="font-bold text-navy-900 text-base leading-snug">{scenario.title}</h3>

      {/* Description */}
      <p className="text-sm text-slate-600 line-clamp-2 flex-1">{scenario.description}</p>

      {/* Footer */}
      <div className="flex items-center justify-between pt-1 border-t border-black/5">
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <Clock className="w-3.5 h-3.5" />
          <span>{scenario.years.length} étapes</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <TrendingUp className="w-3.5 h-3.5" />
          <span>{scenario.years[0]}–{scenario.years[scenario.years.length - 1]}</span>
        </div>
        <div className="text-xs text-slate-500 font-medium">
          {(scenario.startBudget / 1000).toFixed(0)}k FCFA
        </div>
      </div>

    </div>
  );
}
