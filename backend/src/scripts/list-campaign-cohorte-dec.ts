/**
 * Listing des destinataires de la relance « Cohorte décembre » (lecture seule, rien n'est envoyé).
 *
 * Segments :
 *   A  inscrit_recent       — les 100 derniers inscrits sur la plateforme
 *   B  webinaire_non_paye   — pré-inscriptions webinaire/pack jamais payées + tentatives de paiement échouées
 *   C  visite_formation     — utilisateurs connectés passés par /formation (vues, actions formation_*, paiement non abouti)
 *   D  visite_webinaires    — (optionnel) connectés passés par /webinaires* sans pré-inscription
 *
 * Exclus : pack déjà payé (en 1 fois ou échelonné), e-mails désactivés dans le profil, admins, e-mails invalides.
 *
 * Usage : npx tsx src/scripts/list-campaign-cohorte-dec.ts --out <dossier>
 */
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';

const prisma = new PrismaClient();
const PACK_IDS = ['pack-parcours-investisseur', 'cohorte-juillet-2026'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEST_RE = /(^|[._+-])test|example\.|mailinator|yopmail|@afribourse/i;

type Row = {
  email: string;
  prenom: string;
  nom: string;
  telephone: string;
  segments: Set<string>;
  details: string[];
  inscrit_le: string;
  email_confirme: string;
  userId?: string;
  pack?: string; // dernier pack choisi (groupe B)
  packAt?: number;
};

const day = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
const norm = (e: string) => e.trim().toLowerCase();

async function main() {
  const outIdx = process.argv.indexOf('--out');
  if (outIdx < 0 || !process.argv[outIdx + 1]) throw new Error('--out <dossier> requis');
  const outDir = process.argv[outIdx + 1];
  fs.mkdirSync(outDir, { recursive: true });

  const rows = new Map<string, Row>();
  const users = await prisma.user.findMany({
    select: { id: true, email: true, name: true, lastname: true, telephone: true, created_at: true, email_verified_at: true, role: true },
  });
  const userById = new Map(users.map((u) => [u.id, u]));
  const userByEmail = new Map(users.map((u) => [norm(u.email), u]));

  const add = (email: string | null | undefined, seg: string, detail: string, extra: Partial<Row> = {}) => {
    if (!email) return;
    const key = norm(email);
    const u = userByEmail.get(key);
    let r = rows.get(key);
    if (!r) {
      r = {
        email: key,
        prenom: u?.name ?? '',
        nom: u?.lastname ?? '',
        telephone: u?.telephone ?? '',
        segments: new Set(),
        details: [],
        inscrit_le: day(u?.created_at),
        email_confirme: u ? (u.email_verified_at ? 'oui' : 'non') : 'sans compte',
        userId: u?.id,
      };
      rows.set(key, r);
    }
    if (!r.prenom && extra.prenom) r.prenom = extra.prenom;
    if (!r.nom && extra.nom) r.nom = extra.nom;
    if (!r.telephone && extra.telephone) r.telephone = extra.telephone;
    r.segments.add(seg);
    if (detail && !r.details.includes(detail)) r.details.push(detail);
  };

  // A — 100 derniers inscrits (hors comptes admin)
  const recent = users
    .filter((u) => u.role === 'user' && u.created_at && EMAIL_RE.test(u.email) && !TEST_RE.test(u.email))
    .sort((a, b) => b.created_at!.getTime() - a.created_at!.getTime())
    .slice(0, 100);
  for (const u of recent) add(u.email, 'A', `inscrit le ${day(u.created_at)}`);

  // B — pré-inscriptions webinaire/pack non payées
  const regs = await prisma.webinarRegistration.findMany({
    select: { email: true, firstName: true, lastName: true, phone: true, webinarId: true, pack: true, paymentStatus: true, created_at: true },
  });
  const paidPack = new Set<string>();
  for (const r of regs) {
    if (PACK_IDS.includes(r.webinarId) && (r.paymentStatus === 'paid' || r.paymentStatus === 'partial')) paidPack.add(norm(r.email));
  }
  for (const r of regs) {
    if (r.paymentStatus === 'paid' || r.paymentStatus === 'partial') continue;
    if (r.webinarId.startsWith('presentiel-')) continue; // formation présentielle passée, hors sujet
    add(r.email, 'B', `pré-inscrit ${r.webinarId}${r.pack ? ` (${r.pack})` : ''} le ${day(r.created_at)}`, {
      prenom: r.firstName ?? '', nom: r.lastName ?? '', telephone: r.phone ?? '',
    });
    const row = rows.get(norm(r.email))!;
    if (r.pack && (!row.packAt || r.created_at.getTime() > row.packAt)) { row.pack = r.pack; row.packAt = r.created_at.getTime(); }
  }

  // Paiements : packs payés (exclusion) + tentatives non abouties (B ou C)
  const payments = await prisma.payment.findMany({ select: { userId: true, planId: true, status: true, created_at: true } as any }) as any[];
  for (const p of payments) {
    const u = p.userId ? userById.get(p.userId) : undefined;
    if (!u) continue;
    if (p.status === 'COMPLETED' && PACK_IDS.includes(p.planId)) paidPack.add(norm(u.email));
  }
  for (const p of payments) {
    const u = p.userId ? userById.get(p.userId) : undefined;
    if (!u || p.status === 'COMPLETED' || p.planId.startsWith('presentiel-')) continue;
    const label = `paiement ${p.planId} ${p.status === 'FAILED' ? 'échoué' : 'non finalisé'} le ${day(p.created_at)}`;
    if (p.planId === 'premium-modules') add(u.email, 'C', label);
    else if (p.planId !== 'investisseur-plus') add(u.email, 'B', label);
  }

  // C — visites /formation (connectés) + actions formation_*
  const fViews = await prisma.pageView.findMany({
    where: { page_path: { startsWith: '/formation' }, userId: { not: null } },
    select: { userId: true, created_at: true },
    orderBy: { created_at: 'desc' },
  });
  const fActs = await prisma.userActionTracking.findMany({
    where: { action_type: { startsWith: 'formation_' } },
    select: { userId: true, created_at: true },
    orderBy: { created_at: 'desc' },
  });
  for (const v of [...fViews, ...fActs]) {
    const u = v.userId ? userById.get(v.userId) : undefined;
    if (u) add(u.email, 'C', `visite /formation le ${day(v.created_at)}`);
  }

  // D — (optionnel) visites /webinaires* sans pré-inscription
  const regEmails = new Set(regs.map((r) => norm(r.email)));
  const wViews = await prisma.pageView.findMany({
    where: { page_path: { startsWith: '/webinaires' }, userId: { not: null } },
    select: { userId: true, created_at: true },
    orderBy: { created_at: 'desc' },
  });
  const seenD = new Set<string>();
  for (const v of wViews) {
    const u = v.userId ? userById.get(v.userId) : undefined;
    if (!u || seenD.has(u.id) || regEmails.has(norm(u.email))) continue;
    seenD.add(u.id);
    add(u.email, 'D', `dernière visite /webinaires le ${day(v.created_at)}`);
  }

  // Exclusions
  const optedOut = new Set(
    (await prisma.investorProfile.findMany({ where: { email_notifications: false }, select: { user_id: true } })).map((p) => p.user_id),
  );
  const keep: Row[] = [];
  const excluded: (Row & { raison: string })[] = [];
  for (const r of rows.values()) {
    const u = userByEmail.get(r.email);
    let raison = '';
    if (!EMAIL_RE.test(r.email)) raison = 'e-mail invalide';
    else if (paidPack.has(r.email)) raison = 'pack déjà payé';
    else if (u && u.role !== 'user') raison = `compte ${u.role}`;
    else if (u && optedOut.has(u.id)) raison = 'e-mails désactivés dans le profil';
    else if (TEST_RE.test(r.email)) raison = 'adresse de test probable';
    if (raison) excluded.push({ ...r, raison });
    else keep.push(r);
  }

  // Un seul e-mail par personne : celui du groupe le plus « chaud ».
  const primary = (r: Row) => (r.segments.has('B') ? 'B' : r.segments.has('C') ? 'C' : r.segments.has('D') ? 'D' : 'A');
  const order = (r: Row) => 'BCDA'.indexOf(primary(r));
  keep.sort((a, b) => order(a) - order(b) || b.inscrit_le.localeCompare(a.inscrit_le));

  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const SEG_LABEL: Record<string, string> = { A: '100 derniers inscrits', B: 'webinaire non payé', C: 'visite /formation', D: 'visite /webinaires (optionnel)' };
  const toCsv = (list: (Row & { raison?: string })[], withReason: boolean) =>
    '﻿' +
    ['email', 'prenom', 'nom', 'telephone', 'email_a_envoyer', 'pack_choisi', 'segments', 'detail', 'inscrit_le', 'email_confirme', ...(withReason ? ['raison_exclusion'] : [])].join(';') + '\n' +
    list.map((r) => [
      r.email, r.prenom.trim(), r.nom.trim(), r.telephone, primary(r), r.pack ?? '',
      [...r.segments].sort().map((s) => SEG_LABEL[s]).join(' + '),
      r.details.slice(0, 4).join(' | '), r.inscrit_le, r.email_confirme,
      ...(withReason ? [r.raison ?? ''] : []),
    ].map((x) => esc(String(x ?? ''))).join(';')).join('\n');

  fs.writeFileSync(path.join(outDir, 'destinataires-cohorte-dec.csv'), toCsv(keep, false), 'utf8');
  fs.writeFileSync(path.join(outDir, 'exclus-cohorte-dec.csv'), toCsv(excluded, true), 'utf8');

  const count = (seg: string, list: Row[]) => list.filter((r) => r.segments.has(seg)).length;
  const parEmail = keep.reduce<Record<string, number>>((m, r) => ((m[primary(r)] = (m[primary(r)] ?? 0) + 1), m), {});
  const packsB = keep.filter((r) => primary(r) === 'B').reduce<Record<string, number>>((m, r) => ((m[r.pack ?? 'aucun'] = (m[r.pack ?? 'aucun'] ?? 0) + 1), m), {});
  const onlyD = keep.filter((r) => r.segments.size === 1 && r.segments.has('D')).length;
  console.log(JSON.stringify({
    destinataires: keep.length,
    par_email: parEmail,
    packs_groupe_B: packsB,
    hors_D_seul: keep.length - onlyD,
    D_seul: onlyD,
    par_segment: { A: count('A', keep), B: count('B', keep), C: count('C', keep), D: count('D', keep) },
    email_non_confirme: keep.filter((r) => r.email_confirme === 'non').length,
    sans_compte: keep.filter((r) => r.email_confirme === 'sans compte').length,
    avec_telephone: keep.filter((r) => r.telephone).length,
    exclus: excluded.length,
    exclus_par_raison: excluded.reduce<Record<string, number>>((m, r) => ((m[r.raison] = (m[r.raison] ?? 0) + 1), m), {}),
  }, null, 2));
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
