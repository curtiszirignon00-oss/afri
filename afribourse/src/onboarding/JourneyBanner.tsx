// src/onboarding/JourneyBanner.tsx
// Bandeau d'étape du parcours de démarrage, affiché en haut de la page concernée.

import type { ReactNode } from 'react';
import { Compass } from 'lucide-react';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import { analytics } from '../services/analytics';

interface Props {
  step: 1 | 2;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}

export default function JourneyBanner({ step, title, children, action }: Props) {
  const { skipJourney } = useOnboardingGuideContext();

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl bg-navy-700 px-4 py-4 sm:px-5 text-white shadow-lg shadow-navy-900/10" role="status">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500 text-navy-900">
          <Compass className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-400">Parcours de démarrage · étape {step} sur 2</p>
          <p className="mt-0.5 font-extrabold leading-snug">{title}</p>
          <p className="mt-1 text-sm leading-relaxed text-white/75">{children}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:shrink-0 pl-[52px] sm:pl-0">
        {action}
        <button
          type="button"
          onClick={() => { analytics.trackAction('journey_skipped', 'Parcours de démarrage arrêté', { from: 'banner', step }); skipJourney(); }}
          className="h-10 px-2 text-sm font-semibold text-white/60 hover:text-white cursor-pointer"
        >
          Passer
        </button>
      </div>
    </div>
  );
}
