// src/lib/reviewPrompt.ts
// Signale un « moment favorable » pour demander un avis (quiz réussi, trade exécuté).
// Le composant ReviewPromptHost écoute, attend un écran calme, puis demande au
// serveur s'il peut solliciter l'utilisateur (règles anti-harcèlement côté backend).

export type ReviewTrigger = 'quiz_passed' | 'trade';

export const REVIEW_PROMPT_EVENT = 'afb:review-prompt';

export function requestReviewPrompt(trigger: ReviewTrigger): void {
  try {
    window.dispatchEvent(new CustomEvent<ReviewTrigger>(REVIEW_PROMPT_EVENT, { detail: trigger }));
  } catch {
    /* jamais bloquant */
  }
}
