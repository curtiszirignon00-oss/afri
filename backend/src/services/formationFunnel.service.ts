// backend/src/services/formationFunnel.service.ts
//
// Entonnoir de conversion de la page /formation (Formation Complète, 14 700 FCFA)
// et prospects à relancer. Aucune collection dédiée : on recoupe ce qui existe déjà
//   - PageView            : visites de /formation (userId si connecté)
//   - UserActionTracking  : étapes `formation_*` envoyées par la page
//   - Payment             : tentatives de paiement (planId premium-modules)
//
// Notification : un e-mail récapitulatif (au plus 1 / heure, comme les erreurs client)
// liste les prospects « chauds » apparus dans l'heure écoulée.

import { prisma } from '../config/database';
import { log } from '../config/logger';
import config from '../config/environnement';
import { sendEmail } from './email.service';

const PLAN_ID = 'premium-modules';
const PAGE_PATH = '/formation';
const UNLOCK_TIERS = ['premium', 'max', 'pro', 'formation'];
const ALERT_EMAIL = process.env.FORMATION_LEAD_ALERT_EMAIL || process.env.CLIENT_ERROR_ALERT_EMAIL || 'contact@africbourse.com';

/** Étapes, de la plus froide à la plus chaude. */
export const STAGES = [
  'visited',            // a vu la page
  'engaged',            // a fait défiler jusqu'à l'offre / ouvert la FAQ
  'checkout_started',   // a cliqué « Débloquer » ou choisi un opérateur
  'payment_started',    // a saisi son numéro (paiement initié)
  'payment_failed',     // paiement refusé / échoué / abandonné
  'paid',
] as const;
export type Stage = typeof STAGES[number];

const ACTION_STAGE: Record<string, Stage> = {
  formation_pricing_viewed: 'engaged',
  formation_faq_opened: 'engaged',
  formation_cta_click: 'checkout_started',
  formation_signup_click: 'checkout_started',
  formation_login_click: 'checkout_started',
  formation_payment_submitted: 'payment_started',
  formation_operator_selected: 'checkout_started',
};

export interface FormationLead {
  userId: string;
  name: string;
  email: string | null;
  phone: string | null;
  stage: Stage;
  visits: number;
  firstSeen: string;
  lastSeen: string;
  lastPaymentStatus: string | null;
  failureReason: string | null;
  operator: string | null;
  source: string | null;
  alreadyOwner: boolean;
}

export interface FormationFunnel {
  days: number;
  totals: {
    anonymousVisits: number;   // sessions non connectées (impossibles à relancer)
    loggedVisitors: number;
    engaged: number;
    checkoutStarted: number;
    paymentStarted: number;
    paid: number;
  };
  conversionRate: number;      // payés / visiteurs connectés
  leads: FormationLead[];
}

const rank = (s: Stage) => STAGES.indexOf(s);
const upgrade = (cur: Stage, next: Stage): Stage => (rank(next) > rank(cur) ? next : cur);

/** Normalise un numéro pour un lien WhatsApp (chiffres seulement, indicatif inclus). */
export function waNumber(phone: string | null): string | null {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d : null;
}

export async function getFormationFunnel(days = 30): Promise<FormationFunnel> {
  const since = new Date(Date.now() - days * 24 * 3600_000);

  const [views, actions, payments] = await Promise.all([
    prisma.pageView.findMany({
      where: { page_path: PAGE_PATH, created_at: { gte: since } },
      select: { userId: true, sessionId: true, created_at: true, referrer: true },
    }),
    prisma.userActionTracking.findMany({
      where: { action_type: { startsWith: 'formation_' }, created_at: { gte: since } },
      select: { userId: true, action_type: true, created_at: true, metadata: true },
    }),
    prisma.payment.findMany({
      where: { planId: PLAN_ID, created_at: { gte: since } },
      orderBy: { created_at: 'asc' },
      select: { userId: true, status: true, failureReason: true, correspondent: true, phone: true, created_at: true },
    }),
  ]);

  const anonymousVisits = new Set(views.filter(v => !v.userId).map(v => v.sessionId)).size;

  type Acc = {
    stage: Stage; sessions: Set<string>; first: Date; last: Date;
    pay: (typeof payments)[number] | null; source: string | null;
  };
  const byUser = new Map<string, Acc>();
  const touch = (userId: string, at: Date): Acc => {
    let a = byUser.get(userId);
    if (!a) {
      a = { stage: 'visited', sessions: new Set(), first: at, last: at, pay: null, source: null };
      byUser.set(userId, a);
    }
    if (at < a.first) a.first = at;
    if (at > a.last) a.last = at;
    return a;
  };

  for (const v of views) {
    if (!v.userId) continue;
    const a = touch(v.userId, v.created_at);
    a.sessions.add(v.sessionId);
    if (!a.source && v.referrer) a.source = v.referrer;
  }
  for (const act of actions) {
    const a = touch(act.userId, act.created_at);
    const st = ACTION_STAGE[act.action_type];
    if (st) a.stage = upgrade(a.stage, st);
    const src = (act.metadata as Record<string, unknown> | null)?.source;
    if (typeof src === 'string' && !a.source) a.source = src;
  }
  const paidUsers = new Set<string>();
  for (const p of payments) {
    if (!p.userId) continue;
    const a = touch(p.userId, p.created_at);
    a.pay = p; // tri ascendant : à la fin, c'est la dernière tentative
    if (p.status === 'COMPLETED') paidUsers.add(p.userId);
  }

  for (const [userId, a] of byUser) {
    if (paidUsers.has(userId)) { a.stage = 'paid'; continue; }
    if (!a.pay) continue;
    // État de la DERNIÈRE tentative ; restée PENDING plus de 15 min = abandonnée
    const abandoned = a.pay.status === 'PENDING' && Date.now() - a.pay.created_at.getTime() > 15 * 60_000;
    a.stage = upgrade(a.stage, a.pay.status === 'FAILED' || abandoned ? 'payment_failed' : 'payment_started');
  }

  const users = await prisma.user.findMany({
    where: { id: { in: [...byUser.keys()] } },
    select: { id: true, name: true, lastname: true, email: true, telephone: true, subscriptionTier: true, role: true },
  });
  const userById = new Map(users.map(u => [u.id, u]));

  const leads: FormationLead[] = [];
  for (const [userId, a] of byUser) {
    const u = userById.get(userId);
    if (!u || u.role === 'admin') continue;
    leads.push({
      userId,
      name: [u.name, u.lastname].filter(Boolean).join(' ') || '—',
      email: u.email ?? null,
      phone: a.pay?.phone || u.telephone || null,
      stage: a.stage,
      visits: Math.max(1, a.sessions.size),
      firstSeen: a.first.toISOString(),
      lastSeen: a.last.toISOString(),
      lastPaymentStatus: a.pay?.status ?? null,
      failureReason: a.pay?.failureReason ?? null,
      operator: a.pay?.correspondent ?? null,
      source: a.source,
      alreadyOwner: a.stage !== 'paid' && UNLOCK_TIERS.includes(u.subscriptionTier ?? 'free'),
    });
  }
  // Les plus chauds d'abord, puis les plus récents
  leads.sort((x, y) => rank(y.stage) - rank(x.stage) || y.lastSeen.localeCompare(x.lastSeen));

  const count = (min: Stage) => leads.filter(l => rank(l.stage) >= rank(min)).length;
  const loggedVisitors = leads.length;
  const paid = leads.filter(l => l.stage === 'paid').length;
  return {
    days,
    totals: {
      anonymousVisits,
      loggedVisitors,
      engaged: count('engaged'),
      checkoutStarted: count('checkout_started'),
      paymentStarted: leads.filter(l => ['payment_started', 'payment_failed', 'paid'].includes(l.stage)).length,
      paid,
    },
    conversionRate: loggedVisitors ? Math.round((paid / loggedVisitors) * 1000) / 10 : 0,
    leads,
  };
}

// ─── Alerte « prospects à relancer » (au plus 1 e-mail / heure) ──────────────

const STAGE_LABEL: Record<Stage, string> = {
  visited: 'A visité',
  engaged: 'A lu l’offre',
  checkout_started: 'A cliqué « Débloquer »',
  payment_started: 'Paiement en cours',
  payment_failed: 'Paiement échoué / abandonné',
  paid: 'A payé',
};

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

/**
 * Envoie le récapitulatif des prospects chauds dont la dernière activité tombe dans
 * la fenêtre [now - 75 min, now - 15 min] (on laisse 15 min au paiement pour aboutir).
 * Fenêtre glissante d'une heure : appelée toutes les heures, chaque prospect n'est signalé
 * qu'une fois par épisode, sans rien stocker.
 */
export async function sendFormationLeadDigest(): Promise<number> {
  const now = Date.now();
  const from = now - 75 * 60_000;
  const to = now - 15 * 60_000;

  const funnel = await getFormationFunnel(7);
  const hot = funnel.leads.filter(l => {
    if (l.stage === 'paid' || l.alreadyOwner) return false;
    const last = new Date(l.lastSeen).getTime();
    if (last < from || last > to) return false;
    // Chaud = a commencé à payer, OU a cliqué « Débloquer », OU revient pour la 2e fois
    return rank(l.stage) >= rank('checkout_started') || l.visits >= 2;
  });
  if (!hot.length) return 0;

  const rows = hot.map(l => {
    const wa = waNumber(l.phone);
    const msg = encodeURIComponent(`Bonjour ${l.name.split(' ')[0] || ''}, c'est l'équipe AfriBourse. Vous vous intéressiez à la Formation Complète : avez-vous une question ou besoin d'aide pour le paiement ?`);
    return `<tr>
      <td style="padding:6px 8px"><strong>${esc(l.name)}</strong><br><span style="color:#64748b;font-size:12px">${esc(l.email ?? '')}</span></td>
      <td style="padding:6px 8px">${esc(STAGE_LABEL[l.stage])}${l.failureReason ? `<br><span style="color:#b91c1c;font-size:12px">${esc(l.failureReason)}</span>` : ''}</td>
      <td style="padding:6px 8px">${l.visits}</td>
      <td style="padding:6px 8px">${wa ? `<a href="https://wa.me/${wa}?text=${msg}">WhatsApp +${wa}</a>` : '—'}</td>
    </tr>`;
  }).join('');

  await sendEmail({
    to: ALERT_EMAIL,
    subject: `🎯 ${hot.length} prospect(s) Formation Complète à relancer`,
    html: `
      <h2 style="color:#0B375C">Prospects Formation Complète à relancer</h2>
      <p>${hot.length} personne(s) ont montré un intérêt fort pour la formation dans l'heure écoulée, sans payer.</p>
      <table border="1" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">
        <tr style="background:#0B375C;color:#fff"><th style="padding:6px 8px">Prospect</th><th style="padding:6px 8px">Étape</th><th style="padding:6px 8px">Visites</th><th style="padding:6px 8px">Contact</th></tr>
        ${rows}
      </table>
      <p>Entonnoir complet et export CSV dans <a href="${config.app.frontendUrl}/admin">le dashboard admin</a>, section « Formation — entonnoir & relances ».</p>
      <p style="color:#555;font-size:13px">Au plus un e-mail par heure.</p>`,
    text: hot.map(l => `${l.name} (${l.email ?? '—'}) — ${STAGE_LABEL[l.stage]} — ${l.phone ?? 'pas de numéro'}`).join('\n'),
  });
  log.info('[FORMATION-LEADS] Récapitulatif envoyé', { count: hot.length });
  return hot.length;
}
