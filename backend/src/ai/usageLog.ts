/**
 * Journal d'usage de l'IA — une ligne par appel à un modèle.
 *
 * Écrit par la couche de routage (providers.ts), donc pour TOUTES les fonctions IA, y compris
 * celles sans utilisateur (pré-calcul du soir, question Pulse, résumé watchlist). Répond aux
 * questions que le suivi par utilisateur (aiAnalytics) ne couvre pas : combien de tokens par
 * jour et par modèle, combien de réponses obtenues en relais, quel modèle tombe.
 */

import { log } from '../config/logger';
import { prisma } from '../config/database';

export interface ModelCallEvent {
  source: string;
  provider: string;
  model: string;
  ok: boolean;
  failure?: string;
  attempt?: number;
  tokens?: number;
  durationMs?: number;
}

/** Ne bloque et n'échoue jamais : le journal ne doit pas pouvoir casser une réponse. */
export function logModelCall(e: ModelCallEvent): void {
  if (process.env.AI_USAGE_LOG_DISABLED === 'true') return;
  prisma.aIUsageLog
    .create({
      data: {
        source: e.source.slice(0, 60),
        provider: e.provider,
        model: e.model.slice(0, 80),
        ok: e.ok,
        failure: e.failure ?? null,
        attempt: e.attempt ?? 1,
        tokens: Math.max(0, Math.round(e.tokens ?? 0)),
        duration_ms: Math.max(0, Math.round(e.durationMs ?? 0)),
      },
    })
    .catch((err: any) => log.debug('[AI-Usage] écriture impossible :', err?.message));
}

// ─── Agrégations pour le tableau de bord admin ────────────────────────────────

export interface UsageRow {
  source: string;
  provider: string;
  model: string;
  ok: boolean;
  failure: string | null;
  attempt: number;
  tokens: number;
  duration_ms: number;
  created_at: Date;
}

export interface UsageSummary {
  days: number;
  totals: { answers: number; tokens: number; relayed: number; rateLimited: number; failed: number };
  byModel: { route: string; answers: number; relayed: number; rateLimited: number; failed: number; tokens: number; avgMs: number }[];
  bySource: { source: string; answers: number; tokens: number; avgTokens: number; avgMs: number; relayed: number }[];
  byDay: { date: string; answers: number; tokens: number; relayed: number; rateLimited: number; failed: number }[];
}

/** Fonction pure (testable sans base) : agrège les lignes du journal. */
export function summarizeUsage(rows: UsageRow[], days: number): UsageSummary {
  const totals = { answers: 0, tokens: 0, relayed: 0, rateLimited: 0, failed: 0 };
  const models = new Map<string, { answers: number; relayed: number; rateLimited: number; failed: number; tokens: number; ms: number }>();
  const sources = new Map<string, { answers: number; tokens: number; ms: number; relayed: number }>();
  const dayMap = new Map<string, { answers: number; tokens: number; relayed: number; rateLimited: number; failed: number }>();

  for (const r of rows) {
    const route = `${r.provider}:${r.model}`;
    const m = models.get(route) ?? { answers: 0, relayed: 0, rateLimited: 0, failed: 0, tokens: 0, ms: 0 };
    const date = r.created_at.toISOString().slice(0, 10);
    const d = dayMap.get(date) ?? { answers: 0, tokens: 0, relayed: 0, rateLimited: 0, failed: 0 };

    if (r.ok) {
      const relayed = r.attempt > 1 ? 1 : 0;
      m.answers++; m.tokens += r.tokens; m.ms += r.duration_ms; m.relayed += relayed;
      d.answers++; d.tokens += r.tokens; d.relayed += relayed;
      totals.answers++; totals.tokens += r.tokens; totals.relayed += relayed;
      const s = sources.get(r.source) ?? { answers: 0, tokens: 0, ms: 0, relayed: 0 };
      s.answers++; s.tokens += r.tokens; s.ms += r.duration_ms; s.relayed += relayed;
      sources.set(r.source, s);
    } else if (r.failure === 'rate-limit') {
      m.rateLimited++; d.rateLimited++; totals.rateLimited++;
    } else {
      m.failed++; d.failed++; totals.failed++;
    }
    models.set(route, m);
    dayMap.set(date, d);
  }

  return {
    days,
    totals,
    byModel: [...models.entries()]
      .map(([route, m]) => ({ route, answers: m.answers, relayed: m.relayed, rateLimited: m.rateLimited, failed: m.failed, tokens: m.tokens, avgMs: m.answers ? Math.round(m.ms / m.answers) : 0 }))
      .sort((a, b) => b.tokens - a.tokens || b.answers - a.answers),
    bySource: [...sources.entries()]
      .map(([source, s]) => ({ source, answers: s.answers, tokens: s.tokens, avgTokens: s.answers ? Math.round(s.tokens / s.answers) : 0, avgMs: s.answers ? Math.round(s.ms / s.answers) : 0, relayed: s.relayed }))
      .sort((a, b) => b.tokens - a.tokens || b.answers - a.answers),
    byDay: [...dayMap.entries()].map(([date, d]) => ({ date, ...d })).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export async function getUsageSummary(days: number): Promise<UsageSummary> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await prisma.aIUsageLog.findMany({
    where: { created_at: { gte: since } },
    select: { source: true, provider: true, model: true, ok: true, failure: true, attempt: true, tokens: true, duration_ms: true, created_at: true },
  });
  return summarizeUsage(rows, days);
}

/** Supprime les lignes de plus de `days` jours (appelé par la tâche de purge nocturne). */
export async function purgeOldUsageLogs(days = 90): Promise<number> {
  const { count } = await prisma.aIUsageLog.deleteMany({
    where: { created_at: { lt: new Date(Date.now() - days * 24 * 60 * 60 * 1000) } },
  });
  return count;
}
