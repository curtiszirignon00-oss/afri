import { createContext, useContext, useEffect, useRef, ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useOnboardingGuide, OnboardingGuideState } from '../hooks/useOnboardingGuide';
import { apiFetch } from '../hooks/useApi';

const OnboardingGuideContext = createContext<OnboardingGuideState | undefined>(undefined);

export function OnboardingGuideProvider({ children }: { children: ReactNode }) {
  const { userProfile, isLoggedIn } = useAuth();
  const userId = isLoggedIn ? userProfile?.id ?? null : null;
  const guide = useOnboardingGuide(userId, userProfile?.isNewUser);

  // Recalage sur le serveur, une fois par compte et par chargement : une étape déjà faite
  // (achat présent dans le portefeuille, module terminé) est cochée sans être redemandée,
  // même si l'état local a été perdu (autre navigateur, données effacées…).
  const syncedFor = useRef<string | null>(null);
  const { isActive, markStepFromHistory } = guide;
  useEffect(() => {
    if (!isActive || !userId || syncedFor.current === userId) return;
    syncedFor.current = userId;
    // Pas d'annulation : markStepFromHistory ne fait rien si le parcours s'est refermé entre-temps.
    apiFetch<{ positions?: unknown[] }>('/portfolios/my?wallet_type=SANDBOX')
      .then((p) => { if ((p?.positions?.length ?? 0) > 0) markStepFromHistory('achat'); })
      .catch(() => { /* hors ligne : les pages feront la vérification */ });
    apiFetch<Array<{ is_completed?: boolean }>>('/learning-modules/progress')
      .then((rows) => { if (Array.isArray(rows) && rows.some((r) => r.is_completed)) markStepFromHistory('cours'); })
      .catch(() => { /* idem */ });
  }, [isActive, userId, markStepFromHistory]);

  return (
    <OnboardingGuideContext.Provider value={guide}>
      {children}
    </OnboardingGuideContext.Provider>
  );
}

export function useOnboardingGuideContext(): OnboardingGuideState {
  const ctx = useContext(OnboardingGuideContext);
  if (!ctx) throw new Error('useOnboardingGuideContext must be used within OnboardingGuideProvider');
  return ctx;
}
