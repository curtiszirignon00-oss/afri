import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Parcours de démarrage, dans l'ordre :
 *  1. achat — choisir soi-même une action sur /markets et l'acheter (simulation) ;
 *  2. module0 — lire le module 0 et le marquer comme terminé.
 *
 * État gardé dans le navigateur, **par compte** :
 *  - `afribourse_onboarding_guide:<userId>` : parcours en cours (étapes faites, messages vus) ;
 *  - `afribourse_onboarding_done:<userId>`  : parcours terminé ou passé — il ne redémarre plus jamais.
 * Le serveur ne renvoie `isNewUser` qu'au début (connexion, puis une dernière fois via /me) :
 * sans la marque « terminé », un rechargement relançait le parcours à zéro, et les pages qui
 * détectent un achat ou un module déjà faits réaffichaient « Premiers pas » et les félicitations.
 */
export type OnboardingStage = 'achat' | 'module0' | 'done';

export interface OnboardingSteps {
  cours: boolean;
  achat: boolean;
}

interface StoredState {
  hasSeenWelcome: boolean;
  steps: OnboardingSteps;
  startedAt: number;
  /** Message « étape 2 : module 0 » déjà montré (ou inutile : achat retrouvé dans l'historique). */
  achatAcknowledged?: boolean;
  /** Les deux étapes ont été retrouvées dans l'historique (pas faites maintenant) : pas de félicitations. */
  silentDone?: boolean;
  /** Félicitations déjà affichées : un rechargement ne les remontre pas. */
  celebrated?: boolean;
}

/** Module 0 de l'Académie (sans quiz : « Marquer comme terminé »). */
export const MODULE_ZERO_SLUG = 'pret-decollage';
export const MODULE_ZERO_URL = `/learn/${MODULE_ZERO_SLUG}`;

const LEGACY_KEY = 'afribourse_onboarding_guide';
const stateKey = (userId: string) => `${LEGACY_KEY}:${userId}`;
const doneKey = (userId: string) => `afribourse_onboarding_done:${userId}`;

function makeDefaultState(): StoredState {
  return { hasSeenWelcome: false, steps: { cours: false, achat: false }, startedAt: Date.now() };
}

function readState(userId: string): StoredState | null {
  try {
    const raw = localStorage.getItem(stateKey(userId));
    return raw ? (JSON.parse(raw) as StoredState) : null;
  } catch {
    return null;
  }
}

function writeState(userId: string, state: StoredState) {
  try { localStorage.setItem(stateKey(userId), JSON.stringify(state)); } catch { /* navigation privée */ }
}

function isDone(userId: string): boolean {
  try { return localStorage.getItem(doneKey(userId)) === '1'; } catch { return false; }
}

function markDone(userId: string) {
  try {
    localStorage.setItem(doneKey(userId), '1');
    localStorage.removeItem(stateKey(userId));
  } catch { /* navigation privée */ }
}

/** Ancienne clé commune à tous les comptes : reprise une fois pour le compte connecté, puis supprimée. */
function migrateLegacy(userId: string) {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return;
    localStorage.removeItem(LEGACY_KEY);
    if (!localStorage.getItem(stateKey(userId)) && !isDone(userId)) localStorage.setItem(stateKey(userId), raw);
  } catch { /* ignoré */ }
}

export interface OnboardingGuideState {
  isActive: boolean;
  /** Étape en cours du parcours (null si le parcours n'est pas actif). */
  stage: OnboardingStage | null;
  achatAcknowledged: boolean;
  acknowledgeAchat: () => void;
  /** L'utilisateur préfère explorer seul : fin du parcours guidé (les guides de page restent). */
  skipJourney: () => void;
  showWelcome: boolean;
  steps: OnboardingSteps;
  completedCount: number;
  /** Les deux étapes viennent d'être faites dans le parcours : afficher les félicitations. */
  isComplete: boolean;
  isChecklistVisible: boolean;
  startedAt: number;
  dismissWelcome: () => void;
  /** Étape réalisée à l'instant par l'utilisateur (achat confirmé, module terminé). */
  completeStep: (key: keyof OnboardingSteps) => void;
  /** Étape déjà faite auparavant (retrouvée dans le portefeuille ou la progression) : cochée sans célébration. */
  markStepFromHistory: (key: keyof OnboardingSteps) => void;
  /** Appelé quand la fenêtre de félicitations s'affiche. */
  markCelebrated: () => void;
  forceHideChecklist: () => void;
}

export const INACTIVE_STATE: OnboardingGuideState = {
  isActive: false,
  stage: null,
  achatAcknowledged: false,
  acknowledgeAchat: () => {},
  skipJourney: () => {},
  showWelcome: false,
  steps: { cours: false, achat: false },
  completedCount: 0,
  isComplete: false,
  isChecklistVisible: false,
  startedAt: 0,
  dismissWelcome: () => {},
  completeStep: () => {},
  markStepFromHistory: () => {},
  markCelebrated: () => {},
  forceHideChecklist: () => {},
};

export function useOnboardingGuide(
  userId: string | null,
  isNewUser: boolean | undefined,
): OnboardingGuideState {
  const [stored, setStored] = useState<StoredState | null>(null);
  const [isChecklistVisible, setIsChecklistVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Compte dont l'état est chargé : évite d'écrire l'état d'un compte sous la clé d'un autre.
  const loadedFor = useRef<string | null>(null);

  // Chargement à la connexion / changement de compte ; démarrage pour un nouvel inscrit.
  useEffect(() => {
    if (!userId) {
      loadedFor.current = null;
      setStored(null);
      setIsChecklistVisible(true);
      return;
    }
    migrateLegacy(userId);
    loadedFor.current = userId;
    if (isDone(userId)) { setStored(null); return; }
    const saved = readState(userId);
    if (saved?.celebrated || (saved?.silentDone && saved.steps.achat && saved.steps.cours)) {
      // Parcours achevé lors d'une visite précédente (rechargé avant d'avoir refermé la fenêtre).
      markDone(userId);
      setStored(null);
      return;
    }
    if (saved) { setStored(saved); return; }
    setStored(isNewUser === true ? makeDefaultState() : null);
  }, [userId, isNewUser]);

  // Sauvegarde
  useEffect(() => {
    if (!stored || !userId || loadedFor.current !== userId) return;
    writeState(userId, stored);
  }, [stored, userId]);

  const isActive = stored !== null;
  const completedCount = stored ? [stored.steps.cours, stored.steps.achat].filter(Boolean).length : 0;
  const allDone = completedCount === 2;
  const isComplete = allDone && !stored?.silentDone;

  const finish = useCallback(() => {
    setIsChecklistVisible(false);
    if (userId) markDone(userId);
    setStored(null);
  }, [userId]);

  // Étapes toutes retrouvées dans l'historique : le parcours se referme sans rien afficher.
  useEffect(() => {
    if (stored?.silentDone && allDone) finish();
  }, [stored?.silentDone, allDone, finish]);

  // Masquer la liste 5 s après la fin
  useEffect(() => {
    if (!isActive || !isComplete) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setIsChecklistVisible(false), 5000);
    return () => { if (hideTimerRef.current) clearTimeout(hideTimerRef.current); };
  }, [isComplete, isActive]);

  const dismissWelcome = useCallback(() => {
    setStored(prev => prev ? { ...prev, hasSeenWelcome: true } : prev);
  }, []);

  const completeStep = useCallback((key: keyof OnboardingSteps) => {
    setStored(prev => {
      if (!prev || prev.steps[key]) return prev;
      return { ...prev, steps: { ...prev.steps, [key]: true }, silentDone: false };
    });
  }, []);

  const markStepFromHistory = useCallback((key: keyof OnboardingSteps) => {
    setStored(prev => {
      if (!prev || prev.steps[key]) return prev;
      const steps = { ...prev.steps, [key]: true };
      // Si l'autre étape vient d'être faite pour de vrai, les félicitations restent méritées.
      const otherDoneSilently = prev.silentDone !== false;
      return {
        ...prev,
        steps,
        achatAcknowledged: prev.achatAcknowledged || key === 'achat',
        silentDone: steps.achat && steps.cours ? otherDoneSilently : prev.silentDone,
      };
    });
  }, []);

  const markCelebrated = useCallback(() => {
    setStored(prev => prev && !prev.celebrated ? { ...prev, celebrated: true } : prev);
  }, []);

  const acknowledgeAchat = useCallback(() => {
    setStored(prev => prev && !prev.achatAcknowledged ? { ...prev, achatAcknowledged: true } : prev);
  }, []);

  if (!isActive || !stored) return INACTIVE_STATE;

  const stage: OnboardingStage = !stored.steps.achat ? 'achat' : !stored.steps.cours ? 'module0' : 'done';

  return {
    isActive: true,
    stage,
    achatAcknowledged: !!stored.achatAcknowledged,
    acknowledgeAchat,
    skipJourney: finish,
    showWelcome: !stored.hasSeenWelcome,
    steps: stored.steps,
    completedCount,
    isComplete,
    isChecklistVisible,
    startedAt: stored.startedAt,
    dismissWelcome,
    completeStep,
    markStepFromHistory,
    markCelebrated,
    forceHideChecklist: finish,
  };
}
