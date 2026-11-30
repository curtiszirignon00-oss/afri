/**
 * Budget de tokens des chats SIMBA.
 *
 * Mesuré en production (nov. 2026) : 6 700 tokens par question Analyste et 8 600 par
 * question Conseiller, pour une limite gratuite Groq de 8 000 tokens/minute par modèle.
 * Deux leviers ici : un historique compacté et une réflexion réduite sur les questions simples.
 */

export interface PromptMessage {
  role: 'user' | 'assistant';
  content: string;
}

const HISTORY_MESSAGES = 6;       // 3 derniers échanges réinjectés
const LAST_ANSWER_CHARS = 1200;   // dernière réponse : assez pour un suivi (« et le dividende ? »)
const OLDER_ANSWER_CHARS = 400;   // réponses plus anciennes : l'essentiel seulement
const USER_CHARS = 400;

/** Coupe à la fin d'une phrase ou d'un mot, avec un marqueur d'abréviation. */
export function clip(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  // De préférence à la fin d'une phrase ou d'une ligne ; à défaut, à la fin d'un mot
  const sentence = Math.max(head.lastIndexOf('. ') + 1, head.lastIndexOf('\n'));
  const cut = sentence > max * 0.7 ? sentence : head.lastIndexOf(' ');
  return `${head.slice(0, cut > max * 0.5 ? cut : max).trimEnd()} […]`;
}

/** Historique réinjecté dans le prompt : court, et abrégé pour les réponses anciennes. */
export function compactHistory(messages: PromptMessage[]): PromptMessage[] {
  const recent = messages.slice(-HISTORY_MESSAGES);
  const lastAssistant = recent.map((m) => m.role).lastIndexOf('assistant');
  return recent.map((m, i) => ({
    role: m.role,
    content: m.role === 'user'
      ? clip(m.content, USER_CHARS)
      : clip(m.content, i === lastAssistant ? LAST_ANSWER_CHARS : OLDER_ANSWER_CHARS),
  }));
}

// Une question courte sans demande d'analyse (« Quel est son PER ? », « et le dividende ? »)
// n'a pas besoin d'une longue réflexion du modèle.
const ANALYSIS_HINTS = /compar|analys|diagnost|pourquoi|strat[ée]g|expliqu|risqu|valoris|sc[ée]nario|que penses|ton avis|perspectiv|versus|\bvs\b|faut-il|dois-je|recommand|[ée]valu|interpr[èe]t|diversifi|concentr/i;

export function isSimpleQuestion(question: string): boolean {
  const q = question.trim();
  return q.length <= 80 && !ANALYSIS_HINTS.test(q);
}

/** Niveau de réflexion demandé aux modèles gpt-oss (les tokens de réflexion sont facturés au quota). */
export function reasoningEffortFor(question: string | undefined): 'low' | 'medium' {
  return question && isSimpleQuestion(question) ? 'low' : 'medium';
}
