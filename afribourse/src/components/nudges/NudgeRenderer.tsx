// src/components/nudges/NudgeRenderer.tsx
// Pont entre NudgeContext et NudgeBanner

import { useNudgeContext } from '../../contexts/NudgeContext';
import NudgeBanner from './NudgeBanner';
import { useOnboardingGuideContext } from '../../context/OnboardingGuideContext';

export default function NudgeRenderer() {
  const { activeNudge } = useNudgeContext();
  // Pendant le parcours de démarrage (premier achat, module 0, puis fenêtre de félicitations),
  // une seule consigne à la fois : les suggestions reprennent une fois le parcours refermé.
  const { isActive: journeyActive } = useOnboardingGuideContext();

  if (!activeNudge || journeyActive) return null;

  return <NudgeBanner nudge={activeNudge} />;
}
