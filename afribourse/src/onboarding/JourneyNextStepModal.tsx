// src/onboarding/JourneyNextStepModal.tsx
// Après le premier achat du parcours de démarrage : félicitations + étape 2 (module 0).
// Montré une seule fois ; « Plus tard » laisse l'étape dans la liste « Premiers pas ».

import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, GraduationCap } from 'lucide-react';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import { MODULE_ZERO_URL } from '../hooks/useOnboardingGuide';
import { useQuietScreen } from '../hooks/useQuietScreen';
import { analytics } from '../services/analytics';

export default function JourneyNextStepModal() {
  const guide = useOnboardingGuideContext();
  const navigate = useNavigate();
  const wanted = guide.isActive && guide.stage === 'module0' && !guide.achatAcknowledged;
  // Laisse d'abord passer la confirmation d'achat et les autres fenêtres.
  const ready = useQuietScreen(wanted, { minDelayMs: 1500, quietMs: 1000, ignoreSelector: '[data-journey-modal]' });

  if (!wanted || !ready) return null;

  const later = () => {
    analytics.trackAction('journey_step2_later', 'Étape module 0 remise à plus tard');
    guide.acknowledgeAchat();
  };
  const open = () => {
    analytics.trackAction('journey_step2_cta', 'Vers le module 0', { from: 'after_first_trade' });
    guide.acknowledgeAchat();
    navigate(MODULE_ZERO_URL);
  };

  return createPortal(
    <div data-journey-modal="" className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="journey-next-title">
      <div className="absolute inset-0 bg-navy-900/60" onClick={later} aria-hidden="true" />
      <div className="relative w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl shadow-navy-900/30 overflow-hidden">
        <div className="h-1 bg-brand-500" aria-hidden="true" />
        <div className="p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <CheckCircle2 className="h-10 w-10 text-green-600" aria-hidden="true" />
          <h2 id="journey-next-title" className="mt-3 text-xl font-extrabold text-navy-700">Bravo, ta première action est achetée !</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Elle apparaît maintenant dans ton portefeuille et suit les vrais cours de la BRVM.
          </p>

          <div className="mt-5 flex items-center gap-4 rounded-xl bg-slate-50 p-4 ring-1 ring-navy-700/10">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-700 text-white">
              <GraduationCap className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-bold uppercase tracking-[0.14em] text-brand-700">Étape 2 sur 2</span>
              <span className="block font-bold text-navy-700">Termine le module 0</span>
              <span className="block text-sm text-slate-500">« Prêt pour le décollage ? » · 5 min · puis « Marquer comme terminé »</span>
            </span>
          </div>

          <button type="button" onClick={open} autoFocus
            className="mt-5 w-full h-12 rounded-xl bg-navy-700 font-bold text-white hover:bg-navy-800 cursor-pointer">
            Ouvrir le module 0
          </button>
          <button type="button" onClick={later}
            className="mt-2 w-full h-11 text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">
            Plus tard
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
