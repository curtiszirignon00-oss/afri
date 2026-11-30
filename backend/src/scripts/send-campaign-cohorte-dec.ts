/**
 * Relance « Cohorte de décembre » — une version d'e-mail par groupe (B1, B2, C, D, A).
 *
 * Le listing vient de list-campaign-cohorte-dec.ts (colonne email_a_envoyer).
 * Les places restantes sont lues en direct (même calcul que la page /webinaires-eco).
 *
 * Test (les 5 versions à une seule adresse, objet préfixé [TEST …]) :
 *   TEST_TO=moi@exemple.com npx tsx src/scripts/send-campaign-cohorte-dec.ts --csv <destinataires.csv>
 * Aperçu sans envoi (compte par version) :
 *   npx tsx src/scripts/send-campaign-cohorte-dec.ts --csv <destinataires.csv>
 * Envoi réel :
 *   SEND=true npx tsx src/scripts/send-campaign-cohorte-dec.ts --csv <destinataires.csv>
 *
 * L'envoi réel tient un journal (<csv>.sent.json) : relancer le script n'envoie jamais deux fois
 * à la même adresse. Les personnes ayant payé un pack entre-temps sont sautées.
 */
import dotenv from 'dotenv';
dotenv.config();
import fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { sendEmail } from '../services/email.service';
import { getBudgetReserved, BUDGET_SEAT_LIMIT } from '../controllers/webinar.controller';

const prisma = new PrismaClient();

type Pack = 'starter' | 'parcours' | 'investisseur';
type Variant = 'B1' | 'B2' | 'C' | 'D' | 'A';
type Seats = Record<Pack, number>;

const PACK_NAME: Record<Pack, string> = { starter: 'Starter', parcours: 'Parcours', investisseur: 'Investisseur' };
const PACK_3X: Record<Pack, string> = {
  starter: '3 × 25 000 FCFA',
  parcours: '3 × 35 000 FCFA',
  investisseur: '55 000 FCFA, puis 2 × 50 000 FCFA',
};
const UTM = 'utm_source=email&utm_medium=relance&utm_campaign=cohorte-dec-2026';
const PACKS_URL = (v: Variant) => `https://www.africbourse.com/webinaires-eco?profil=apprendre&${UTM}&utm_content=${v}`;
const CHECKOUT_URL = (p: Pack) => `https://www.africbourse.com/parcours/cohorte-juillet?pack=${p}&variant=budget&${UTM}&utm_content=B1`;

// ---------- Contenu ----------

interface Mail {
  subject: string;
  preheader: string;
  blocks: Block[];
  cta: { label: string; url: string };
  ps: string;
  closing?: string;
}
type Block =
  | { p: string }                       // paragraphe (texte, **gras** autorisé)
  | { list: string[] }                  // liste à puces
  | { box: { title: string; lines: string[] } }; // encadré

const pl = (n: number) => `${n} place${n > 1 ? 's' : ''}`;
const seatsLine = (s: Seats) => `${pl(s.starter)} en Starter, ${pl(s.parcours)} en Parcours et ${pl(s.investisseur)} en Investisseur`;
const total = (s: Seats) => s.starter + s.parcours + s.investisseur;

function build(v: Variant, prenom: string, s: Seats, pack?: Pack): Mail {
  const hello = prenom ? `Bonjour ${prenom},` : 'Bonjour,';
  switch (v) {
    case 'B1': {
      const p = pack!;
      return {
        subject: prenom ? `${prenom}, votre place ${PACK_NAME[p]} n'est pas encore confirmée` : `Votre place ${PACK_NAME[p]} n'est pas encore confirmée`,
        preheader: `Il ne reste que ${pl(s[p])} sur ce pack. Inscriptions closes le 10 décembre.`,
        blocks: [
          { p: hello },
          { p: `Vous aviez réservé une place dans le pack **${PACK_NAME[p]}** de notre formation. Votre réservation n'est pas encore payée, donc votre place n'est pas garantie.` },
          { p: `Il ne reste que **${pl(s[p])}** sur le pack ${PACK_NAME[p]}. Quand elles sont prises, le pack est fermé pour cette cohorte.` },
          { p: `**Si c'est le budget qui vous a retenu(e)** : vous pouvez payer en 3 fois (${PACK_3X[p]}). Vous accédez au programme dès le premier versement.` },
          { p: `**Si c'est la peur de vous tromper** : vous êtes satisfait(e) ou remboursé(e) pendant 7 jours. Si la formation ne vous convient pas, vous récupérez votre argent.` },
          { p: `Pourquoi maintenant ? Parce que 2026 a montré ce que la BRVM peut rapporter à ceux qui savent choisir :` },
          { list: ['Coris Bank International Burkina : **+139 %** depuis le 1er janvier', 'Bank of Africa Burkina Faso : **+95 %**', 'CIE Côte d\'Ivoire : **+80 %**', 'SODECI : **+73 %**'] },
          { p: `1 000 000 FCFA placés dans Coris Bank le 1er janvier vaudraient environ **2 390 000 FCFA** aujourd'hui (hors frais et dividendes). La formation vous apprend à repérer ce type d'entreprise avant que tout le monde en parle, pour préparer vos investissements de 2027.` },
          { p: `Première session le **samedi 12 décembre**.` },
        ],
        cta: { label: `Je confirme ma place ${PACK_NAME[p]}`, url: CHECKOUT_URL(p) },
        closing: 'À samedi, nous l\'espérons,',
        ps: 'Les inscriptions ferment le jeudi 10 décembre. Après cette date, il faudra attendre la prochaine cohorte.',
      };
    }
    case 'B2':
      return {
        subject: prenom ? `${prenom}, vous aviez fait le premier pas. Voici la suite` : 'Vous aviez fait le premier pas. Voici la suite',
        preheader: 'La cohorte de décembre ferme le 10. Paiement possible en 3 fois.',
        blocks: [
          { p: hello },
          { p: 'Vous vous étiez inscrit(e) à l\'un de nos webinaires sur la BRVM. Vous vouliez apprendre à investir, et c\'est toujours possible.' },
          { p: 'Depuis, la bourse n\'a pas attendu. Depuis le 1er janvier 2026, l\'indice BRVM Composite a gagné **environ 32 %**, et 35 actions sur 47 sont en hausse :' },
          { list: ['Coris Bank International Burkina : **+139 %**', 'Crown SIEM : **+114 %**', 'Bank of Africa Burkina Faso : **+95 %**', 'CIE Côte d\'Ivoire : **+80 %**', 'SODECI : **+73 %**'] },
          { p: 'La question n\'est plus de savoir si la BRVM peut rapporter. C\'est de savoir quoi acheter, quand, et combien. C\'est exactement ce que vous apprenez dans la cohorte de décembre :' },
          { list: ['5 webinaires en direct, et leurs replays à vie', 'Des plans d\'action personnalisés après chaque session', 'L\'ouverture de votre compte SGI, accompagnée pas à pas'] },
          { p: `Le programme démarre le **samedi 12 décembre**. Il reste ${seatsLine(s)}.` },
          { p: 'Le prix ne doit pas vous arrêter : vous pouvez **payer en 3 fois, dès 25 000 FCFA par mois**.' },
        ],
        cta: { label: 'Je réserve ma place', url: PACKS_URL('B2') },
        ps: 'Inscriptions closes le jeudi 10 décembre. Satisfait(e) ou remboursé(e) pendant 7 jours.',
      };
    case 'C':
      return {
        subject: prenom ? `Vous hésitez encore, ${prenom} ?` : 'Vous hésitez encore ?',
        preheader: 'Les 3 questions qu\'on nous pose le plus, et nos réponses.',
        blocks: [
          { p: hello },
          { p: 'Vous êtes passé(e) sur notre page formation récemment. Si vous n\'êtes pas allé(e) plus loin, c\'est sans doute pour l\'une de ces trois raisons.' },
          { box: { title: '« C\'est trop cher pour moi. »', lines: ['Vous pouvez payer en 3 fois, dès 25 000 FCFA par mois, et vous commencez dès le premier versement.'] } },
          { box: { title: '« Je ne suis pas sûr(e) que ce soit pour moi. »', lines: ['Le Starter est fait pour les débutants complets. Et vous êtes satisfait(e) ou remboursé(e) pendant 7 jours.'] } },
          { box: { title: '« Je n\'ai pas le temps. »', lines: ['Les sessions ont lieu le week-end, et vous gardez les replays à vie.'] } },
          { p: 'Ce que vous apprendrez à faire, c\'est repérer les entreprises qui progressent avant que tout le monde en parle. En 2026, Coris Bank Burkina a pris **+139 %**, CIE Côte d\'Ivoire **+80 %** et SODECI **+73 %**. 2027 se prépare maintenant.' },
          { p: `La cohorte de décembre démarre le **samedi 12 décembre**. Il reste ${seatsLine(s)}.` },
        ],
        cta: { label: 'Je choisis mon pack', url: PACKS_URL('C') },
        ps: 'Inscriptions closes le jeudi 10 décembre.',
      };
    case 'D':
      return {
        subject: `Plus que ${total(s)} places pour démarrer en bourse en 2027`,
        preheader: 'Cohorte du 12 décembre. Inscriptions closes le 10.',
        blocks: [
          { p: hello },
          { p: 'Vous avez regardé notre formation sur la BRVM. Avant qu\'elle soit complète, voici où on en est.' },
          { box: { title: 'Places restantes · cohorte de décembre', lines: [`Starter (70 000 FCFA) : **${pl(s.starter)}**`, `Parcours (100 000 FCFA) : **${pl(s.parcours)}**`, `Investisseur (150 000 FCFA) : **${pl(s.investisseur)}**`] } },
          { p: 'Vous ne savez pas lequel choisir ? **Le Parcours est le pack le plus choisi par nos inscrits.** Vous y apprenez à analyser une action, à construire votre portefeuille et à gérer votre risque. Vous ouvrez aussi votre compte SGI en groupe, guidé(e) étape par étape.' },
          { p: 'Pourquoi maintenant ? En 2026, l\'indice BRVM Composite a gagné **environ 32 %**. Coris Bank Burkina a pris **+139 %**, Bank of Africa Burkina Faso **+95 %**, CIE Côte d\'Ivoire **+80 %**. Ceux qui avaient une méthode ont su en profiter. La cohorte de décembre vous prépare pour 2027.' },
          { p: 'Et pour le budget : **paiement en 3 fois, dès 25 000 FCFA par mois**.' },
        ],
        cta: { label: 'Je réserve ma place', url: PACKS_URL('D') },
        ps: 'Les inscriptions ferment le jeudi 10 décembre, ou avant si les places partent.',
      };
    case 'A':
      return {
        subject: 'Ce que la BRVM a rapporté en 2026 (et comment préparer 2027)',
        preheader: '+139 % pour Coris Bank, +80 % pour CIE. Ce n\'était pas de la chance.',
        blocks: [
          { p: hello },
          { p: 'Merci d\'avoir rejoint AfriBourse. Vous vous êtes inscrit(e) pour comprendre la bourse : voici ce qu\'elle a fait cette année.' },
          { box: { title: 'Du 1er janvier au 30 novembre 2026', lines: [
            'Coris Bank International Burkina : 10 780 → 25 800 FCFA (**+139 %**)',
            'Bank of Africa Burkina Faso : 3 750 → 7 295 FCFA (**+95 %**)',
            'CIE Côte d\'Ivoire : 2 360 → 4 250 FCFA (**+80 %**)',
            'AGL Côte d\'Ivoire : 1 515 → 2 725 FCFA (**+80 %**)',
            'SODECI : 5 800 → 10 005 FCFA (**+73 %**)',
          ] } },
          { p: 'Ce n\'était pas de la chance. Ces entreprises publiaient des résultats en hausse et versaient des dividendes. Les signaux étaient là, pour ceux qui savaient les lire.' },
          { p: 'C\'est ce qu\'on apprend dans notre formation en direct. La prochaine cohorte démarre le **samedi 12 décembre**, juste à temps pour préparer vos investissements de 2027 :' },
          { list: ['5 webinaires en direct, et les replays à vie', 'Des plans d\'action personnalisés', 'L\'ouverture de votre compte SGI, accompagnée'] },
          { p: `Il reste **${total(s)} places** en tout (${s.starter} en Starter, ${s.parcours} en Parcours, ${s.investisseur} en Investisseur). Paiement possible en 3 fois, dès 25 000 FCFA par mois.` },
        ],
        cta: { label: 'Je découvre les packs', url: PACKS_URL('A') },
        ps: 'Inscriptions closes le jeudi 10 décembre. Satisfait(e) ou remboursé(e) pendant 7 jours.',
      };
  }
}

// ---------- Rendu ----------

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rich = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong style="color:#0B375C;">$1</strong>');
const plain = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1');

const DISCLAIMER = 'Les performances passées ne préjugent pas des performances futures. Investir en bourse comporte un risque de perte en capital. Les exemples cités ne sont pas des recommandations d\'achat.';
const OPTOUT = 'Vous recevez cet e-mail parce que vous êtes inscrit(e) sur AfriBourse. Pour ne plus recevoir nos e-mails, répondez simplement « STOP ».';

function renderHtml(m: Mail): string {
  const P = 'margin:0 0 16px;font-size:15px;color:#374151;line-height:1.7;';
  const body = m.blocks.map((b) => {
    if ('p' in b) return `<p style="${P}">${rich(b.p)}</p>`;
    if ('list' in b) return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 16px;">${b.list.map((l) => `<tr><td style="width:18px;vertical-align:top;padding:3px 0;font-size:15px;color:#F48418;font-weight:900;">•</td><td style="padding:3px 0;font-size:15px;color:#374151;line-height:1.6;">${rich(l)}</td></tr>`).join('')}</table>`;
    return `<div style="background:#EEF3F8;border-left:4px solid #F48418;border-radius:8px;padding:14px 18px;margin:0 0 16px;"><p style="margin:0 0 6px;font-size:15px;font-weight:800;color:#0B375C;">${rich(b.box.title)}</p>${b.box.lines.map((l) => `<p style="margin:0 0 4px;font-size:14px;color:#374151;line-height:1.6;">${rich(l)}</p>`).join('')}</div>`;
  }).join('\n');
  const cta = `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 24px;"><tr><td align="center"><a href="${m.cta.url}" style="display:inline-block;padding:15px 34px;background-color:#F48418;color:#0B375C;text-decoration:none;border-radius:10px;font-size:16px;font-weight:800;">${esc(m.cta.label)} →</a></td></tr></table>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;">
<span style="display:none;max-height:0;overflow:hidden;">${esc(m.preheader)} &#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;</span>
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F1F5F9;"><tr><td align="center" style="padding:28px 12px;">
<table width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">
<tr><td style="background-color:#FFFFFF;border-radius:16px 16px 0 0;padding:24px 32px 18px;border-bottom:3px solid #F48418;text-align:center;"><span style="font-size:26px;font-weight:900;color:#0B375C;letter-spacing:-0.5px;">AFRI</span><span style="font-size:26px;font-weight:900;color:#F48418;">BOURSE</span></td></tr>
<tr><td style="background-color:#FFFFFF;padding:30px 32px 26px;">
${body}
${cta}
<p style="margin:0 0 20px;font-size:15px;color:#374151;line-height:1.6;">${esc(m.closing ?? 'À très vite,')}<br><strong style="color:#0B375C;">La Team AfriBourse</strong></p>
<p style="margin:0;font-size:14px;color:#4B5563;line-height:1.6;border-top:1px solid #E5E7EB;padding-top:16px;"><strong style="color:#0B375C;">P.S.</strong> ${rich(m.ps)} <a href="${m.cta.url}" style="color:#B35609;font-weight:700;">${esc(m.cta.label)}</a></p>
</td></tr>
<tr><td style="background-color:#F8FAFC;border-radius:0 0 16px 16px;padding:18px 32px;text-align:center;border-top:1px solid #E2E8F0;">
<p style="margin:0 0 8px;font-size:11px;color:#6B7280;line-height:1.5;">${esc(DISCLAIMER)}</p>
<p style="margin:0;font-size:11px;color:#9CA3AF;line-height:1.5;">AfriBourse · Marchés financiers africains<br>${esc(OPTOUT)}</p>
</td></tr></table></td></tr></table></body></html>`;
}

function renderText(m: Mail): string {
  const body = m.blocks.map((b) => {
    if ('p' in b) return plain(b.p);
    if ('list' in b) return b.list.map((l) => `• ${plain(l)}`).join('\n');
    return [plain(b.box.title), ...b.box.lines.map((l) => `  ${plain(l)}`)].join('\n');
  }).join('\n\n');
  return `${body}\n\n${m.cta.label} → ${m.cta.url}\n\n${m.closing ?? 'À très vite,'}\nLa Team AfriBourse\n\nP.S. ${plain(m.ps)}\n\n—\n${DISCLAIMER}\n${OPTOUT}`;
}

// ---------- Données ----------

function parseCsv(file: string): Record<string, string>[] {
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const rows: string[][] = [];
  let cur: string[] = [], f = '', q = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q) {
      if (c === '"' && raw[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ';') { cur.push(f); f = ''; }
    else if (c === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || cur.length) { cur.push(f); rows.push(cur); }
  const [head, ...data] = rows;
  return data.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const titleCase = (s: string) => s.trim().split(/\s+/).filter(Boolean)
  .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

async function liveSeats(): Promise<Seats> {
  const s = {} as Seats;
  for (const p of ['starter', 'parcours', 'investisseur'] as Pack[]) s[p] = Math.max(0, BUDGET_SEAT_LIMIT - await getBudgetReserved(p));
  return s;
}

async function paidPackEmails(): Promise<Set<string>> {
  const regs = await prisma.webinarRegistration.findMany({
    where: { webinarId: { in: ['pack-parcours-investisseur', 'cohorte-juillet-2026'] }, paymentStatus: { in: ['paid', 'partial'] } },
    select: { email: true },
  });
  return new Set(regs.map((r) => r.email.trim().toLowerCase()));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const csvIdx = process.argv.indexOf('--csv');
  const csv = csvIdx >= 0 ? process.argv[csvIdx + 1] : '';
  const testTo = process.env.TEST_TO?.trim();
  const send = process.env.SEND === 'true';
  const delayMs = Number(process.env.DELAY_MS ?? 1500);

  const seats = await liveSeats();
  console.log('Places restantes (en direct) :', seats);

  if (testTo) {
    const u = await prisma.user.findUnique({ where: { email: testTo }, select: { name: true } });
    const prenom = titleCase(u?.name ?? '');
    const variants: [Variant, Pack?][] = [['B1', 'parcours'], ['B2'], ['C'], ['D'], ['A']];
    for (const [v, p] of variants) {
      const m = build(v, prenom, seats, p);
      await sendEmail({ to: testTo, subject: `[TEST ${v}] ${m.subject}`, html: renderHtml(m), text: renderText(m) });
      console.log(`✅ ${v} envoyé à l'adresse de test`);
      await sleep(delayMs);
    }
    return;
  }

  if (!csv) throw new Error('--csv <destinataires.csv> requis');
  const rows = parseCsv(csv);
  const logFile = `${csv}.sent.json`;
  const sent: Record<string, { v: Variant; at: string }> = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : {};
  const paid = await paidPackEmails();

  const plan: { email: string; v: Variant; prenom: string; pack?: Pack }[] = [];
  const skipped: Record<string, number> = {};
  for (const r of rows) {
    const email = r.email.trim().toLowerCase();
    if (sent[email]) { skipped['déjà envoyé'] = (skipped['déjà envoyé'] ?? 0) + 1; continue; }
    if (paid.has(email)) { skipped['a payé entre-temps'] = (skipped['a payé entre-temps'] ?? 0) + 1; continue; }
    const g = r.email_a_envoyer as 'A' | 'B' | 'C' | 'D';
    const pack = (['starter', 'parcours', 'investisseur'] as Pack[]).includes(r.pack_choisi as Pack) ? (r.pack_choisi as Pack) : undefined;
    // B1 seulement si le pack choisi a encore des places, sinon B2.
    const v: Variant = g === 'B' ? (pack && seats[pack] > 0 ? 'B1' : 'B2') : g;
    plan.push({ email, v, prenom: titleCase(r.prenom), pack });
  }
  const byV = plan.reduce<Record<string, number>>((m, x) => ((m[x.v] = (m[x.v] ?? 0) + 1), m), {});
  console.log('À envoyer :', plan.length, byV, '| sautés :', skipped);
  if (!send) { console.log('Aperçu seulement. Relancer avec SEND=true pour envoyer.'); return; }

  let ok = 0, ko = 0;
  for (const [i, x] of plan.entries()) {
    const m = build(x.v, x.prenom, seats, x.pack);
    try {
      await sendEmail({ to: x.email, subject: m.subject, html: renderHtml(m), text: renderText(m) });
      sent[x.email] = { v: x.v, at: new Date().toISOString() };
      fs.writeFileSync(logFile, JSON.stringify(sent, null, 1));
      ok++;
    } catch (e: any) {
      ko++;
      console.error(`❌ ${x.email} : ${e.message}`);
    }
    if ((i + 1) % 20 === 0) console.log(`… ${i + 1}/${plan.length}`);
    if (i < plan.length - 1) await sleep(delayMs);
  }
  console.log(`Terminé : ${ok} envoyés, ${ko} échecs. Journal : ${logFile}`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); setTimeout(() => process.exit(), 500); });
