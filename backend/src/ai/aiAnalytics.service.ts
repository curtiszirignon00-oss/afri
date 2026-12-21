/**
 * AI Analytics Service — Monitoring du Coach SIMBA
 *
 * Métriques trackées via UserActionTracking :
 *  - Temps de réponse          (action_type: 'ai_call')
 *  - Provider utilisé           (groq / huggingface / guardrail / fallback)
 *  - Tokens consommés           (metadata.tokensUsed)
 *  - Topics bloqués             (metadata.blocked, metadata.blockedReason)
 *  - Endpoint                   (metadata.endpoint)
 *  - Satisfaction utilisateur   (action_type: 'ai_feedback', metadata.rating)
 *  - Questions les plus posées  (agrégation sur metadata.question)
 */

import prisma from '../config/prisma';
import { recordSimbaAnswer } from '../services/simbaQuota.service';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AICallEvent {
  userId: string;
  sessionId: string;
  endpoint: string;
  provider: string;
  responseTimeMs: number;
  tokensUsed?: number;
  blocked: boolean;
  blockedReason?: string;
  question?: string;        // premiers 200 chars (anonymisé)
  success: boolean;
  /** Réponse interrompue par le client : true seulement s'il en a déjà reçu une partie */
  partiallyAnswered?: boolean;
  errorMessage?: string;    // cause de l'échec (status / message provider)
  model?: string;           // route ayant répondu, ex. « groq:openai/gpt-oss-120b »
  /** Contrôle des chiffres (numberCheck) : nombres cités / nombres introuvables dans les données fournies */
  numbersCited?: number;
  numbersUngrounded?: number;
  ungroundedSample?: string; // exemples, pour relecture
}

export interface AIFeedbackEvent {
  userId: string;
  sessionId: string;
  endpoint: string;
  messageId: string;        // ID côté frontend pour corréler question/réponse
  rating: 'positive' | 'negative';
}

// ─── Track un appel IA ────────────────────────────────────────────────────────

/** Conversations qui consomment le quota SIMBA de l'utilisateur (pas les analyses pré-calculées). */
const QUOTA_ENDPOINTS = new Set(['analyst', 'portfolio', 'real-portfolio', 'coach', 'tutor']);

export async function trackAICall(event: AICallEvent): Promise<void> {
  const answered = event.success && !event.blocked && (event.provider !== 'aborted' || event.partiallyAnswered === true);
  if (answered && QUOTA_ENDPOINTS.has(event.endpoint)) void recordSimbaAnswer(event.userId, event.tokensUsed ?? 0);
  try {
    await prisma.userActionTracking.create({
      data: {
        userId: event.userId,
        sessionId: event.sessionId,
        action_type: 'ai_call',
        action_name: `SIMBA — ${event.endpoint}`,
        metadata: {
          endpoint: event.endpoint,
          provider: event.provider,
          model: event.model ?? null,
          numbersCited: event.numbersCited ?? null,
          numbersUngrounded: event.numbersUngrounded ?? null,
          ungroundedSample: event.ungroundedSample ?? null,
          responseTimeMs: event.responseTimeMs,
          tokensUsed: event.tokensUsed ?? null,
          blocked: event.blocked,
          blockedReason: event.blockedReason ?? null,
          question: event.question ? event.question.slice(0, 200) : null,
          success: event.success,
          errorMessage: event.errorMessage ? event.errorMessage.slice(0, 300) : null,
        },
      },
    });
  } catch {
    // Ne jamais bloquer la réponse IA pour une erreur de tracking
  }
}

/**
 * Raccourci pour les fonctions IA hors chat (allocation, Time Machine, lecture de relevé) :
 * une ligne « cet utilisateur a utilisé cette fonction ». Les tokens et le modèle sont
 * dans le journal d'usage (usageLog.ts). Ne bloque jamais la réponse.
 */
export function trackAIFeature(userId: string | undefined, endpoint: string, startedAt: number, success: boolean, errorMessage?: string): void {
  if (!userId) return;
  trackAICall({
    userId,
    sessionId: 'feature',
    endpoint,
    provider: success ? 'groq' : 'fallback',
    responseTimeMs: Date.now() - startedAt,
    blocked: false,
    success,
    errorMessage,
  }).catch(() => {});
}

// ─── Track un feedback (👍 / 👎) ──────────────────────────────────────────────

export async function trackAIFeedback(event: AIFeedbackEvent): Promise<void> {
  await prisma.userActionTracking.create({
    data: {
      userId: event.userId,
      sessionId: event.sessionId,
      action_type: 'ai_feedback',
      action_name: `Feedback SIMBA — ${event.endpoint}`,
      metadata: {
        endpoint: event.endpoint,
        messageId: event.messageId,
        rating: event.rating,
      },
    },
  });
}

// ─── Agrégations (Admin Dashboard) ───────────────────────────────────────────

export interface AISummary {
  totalCalls: number;
  avgResponseTimeMs: number;
  satisfactionRate: number;    // % de feedbacks positifs
  blockedRate: number;         // % de messages bloqués
  failureRate: number;         // % d'appels en échec (panne provider, modèle retiré…)
  failuresByEndpoint: Record<string, number>;
  recentErrors: Array<{ endpoint: string; error: string }>;
  totalTokens: number;         // tokens consommés sur la période
  callsByEndpoint: Record<string, number>;
  callsByProvider: Record<string, number>;
  topBlockedReasons: Array<{ reason: string; count: number }>;
  topQuestions: Array<{ question: string; count: number }>;
}

export async function getAISummary(since?: Date): Promise<AISummary> {
  const from = since ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 jours par défaut

  const [calls, feedbacks] = await Promise.all([
    prisma.userActionTracking.findMany({
      where: { action_type: 'ai_call', created_at: { gte: from } },
      select: { metadata: true },
    }),
    prisma.userActionTracking.findMany({
      where: { action_type: 'ai_feedback', created_at: { gte: from } },
      select: { metadata: true },
    }),
  ]);

  // Temps de réponse moyen
  const times = calls
    .map((c) => ((c.metadata ?? {}) as Record<string, unknown>)?.responseTimeMs as number)
    .filter(Boolean);
  const avgResponseTimeMs = times.length
    ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
    : 0;

  // Taux de satisfaction
  const positiveFeedbacks = feedbacks.filter((f) => ((f.metadata ?? {}) as Record<string, unknown>)?.rating === 'positive').length;
  const satisfactionRate = feedbacks.length
    ? Math.round((positiveFeedbacks / feedbacks.length) * 100)
    : 0;

  // Taux de blocage
  const blockedCalls = calls.filter((c) => ((c.metadata ?? {}) as Record<string, unknown>)?.blocked === true).length;
  const blockedRate = calls.length
    ? Math.round((blockedCalls / calls.length) * 100)
    : 0;

  // Échecs (success === false) et consommation de tokens
  const meta = (c: { metadata: unknown }) => (c.metadata ?? {}) as Record<string, unknown>;
  const failed = calls.filter((c) => meta(c).success === false);
  const failureRate = calls.length ? Math.round((failed.length / calls.length) * 100) : 0;
  const failuresByEndpoint: Record<string, number> = {};
  for (const c of failed) {
    const ep = String(meta(c).endpoint ?? 'unknown');
    failuresByEndpoint[ep] = (failuresByEndpoint[ep] ?? 0) + 1;
  }
  const recentErrors = failed
    .filter((c) => meta(c).errorMessage)
    .slice(-10)
    .map((c) => ({ endpoint: String(meta(c).endpoint ?? 'unknown'), error: String(meta(c).errorMessage) }));
  const totalTokens = calls.reduce((acc, c) => acc + (Number(meta(c).tokensUsed) || 0), 0);

  // Répartition par endpoint
  const callsByEndpoint: Record<string, number> = {};
  for (const c of calls) {
    const ep = String(((c.metadata ?? {}) as Record<string, unknown>)?.endpoint ?? 'unknown');
    callsByEndpoint[ep] = (callsByEndpoint[ep] ?? 0) + 1;
  }

  // Répartition par provider
  const callsByProvider: Record<string, number> = {};
  for (const c of calls) {
    const prov = String(((c.metadata ?? {}) as Record<string, unknown>)?.provider ?? 'unknown');
    callsByProvider[prov] = (callsByProvider[prov] ?? 0) + 1;
  }

  // Top raisons de blocage
  const blockedMap: Record<string, number> = {};
  for (const c of calls.filter((c) => ((c.metadata ?? {}) as Record<string, unknown>)?.blocked)) {
    const reason = String(((c.metadata ?? {}) as Record<string, unknown>)?.blockedReason ?? 'inconnu');
    blockedMap[reason] = (blockedMap[reason] ?? 0) + 1;
  }
  const topBlockedReasons = Object.entries(blockedMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([reason, count]) => ({ reason, count }));

  // Top questions
  const questionMap: Record<string, number> = {};
  for (const c of calls) {
    const q = ((c.metadata ?? {}) as Record<string, unknown>)?.question;
    if (q) { const qStr = String(q); questionMap[qStr] = (questionMap[qStr] ?? 0) + 1; }
  }
  const topQuestions = Object.entries(questionMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([question, count]) => ({ question, count }));

  return {
    totalCalls: calls.length,
    avgResponseTimeMs,
    satisfactionRate,
    blockedRate,
    failureRate,
    failuresByEndpoint,
    recentErrors,
    totalTokens,
    callsByEndpoint,
    callsByProvider,
    topBlockedReasons,
    topQuestions,
  };
}
