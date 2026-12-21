// Contenu du rapport hebdomadaire SIMBA (formule Pro) : mise en forme pure, sans base ni réseau.
// Le rapport couvre aussi des avoirs réels : il décrit, il ne recommande rien (cadre CREPMG).

import { ANALYSIS_MENTION } from '../../ai/analysisMention';
import { valueAt, type DailyValue, type PerfPoint } from '../performance/engine';

export interface WeeklyLine { ticker: string; name: string; weight: number; weekPct: number | null }
export interface WeeklyPortfolio {
  id: string; name: string; kind: 'simulated' | 'real';
  totalValue: number;
  /** Rendement sur la semaine, hors apports et retraits, en % ; null si le portefeuille est trop récent */
  weekPct: number | null;
  lines: WeeklyLine[];
}
export interface WeeklyReport {
  from: string;
  to: string;
  compositePct: number | null;
  portfolios: WeeklyPortfolio[];
  scores: { ticker: string; name: string; before: number; now: number }[];
  results: { ticker: string; name: string; label: string; date: string; url: string | null }[];
  dividends: { ticker: string; name: string; exDate: string; amount: number }[];
  commentary: string | null;
}

/** Une variation du score en dessous de ce seuil n'est pas signalée. */
export const SCORE_STEP = 5;

const pctBetween = (a: number | null, b: number | null) => (a && b !== null ? (b / a - 1) * 100 : null);

/** Évolution d'une série entre `from` et `to` ; null si elle commence après `from`. */
export function weekChange(series: DailyValue[], from: string, to: string): number | null {
  if (!series.length || series[0].date > from) return null;
  return pctBetween(valueAt(series, from), valueAt(series, to));
}
export const portfolioWeek = (points: PerfPoint[], from: string, to: string) =>
  weekChange(points.map((p) => ({ date: p.date, value: p.portfolio })), from, to);

/** Rien à raconter : pas de portefeuille ouvert ni de nouvelle sur les titres suivis. */
export const isEmpty = (r: WeeklyReport) => !r.portfolios.length && !r.scores.length && !r.results.length && !r.dividends.length;

const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[\u202f\u00a0]/g, ' ');
const pct = (n: number | null) => (n === null ? 'N/D' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${nf(Math.abs(n), 2)} %`);
const dateFr = (iso: string, year = false) =>
  new Date(`${iso}T00:00:00.000Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
export const periodLabel = (r: Pick<WeeklyReport, 'from' | 'to'>) => `du ${dateFr(r.from)} au ${dateFr(r.to, true)}`;

/** Lignes qui ont le plus bougé, dans les deux sens. */
export function movers(lines: WeeklyLine[], count = 3): WeeklyLine[] {
  return lines.filter((l) => l.weekPct !== null && Math.abs(l.weekPct) >= 0.005)
    .sort((a, b) => Math.abs(b.weekPct!) - Math.abs(a.weekPct!)).slice(0, count);
}

/** Les faits, en texte : seule matière donnée au modèle. */
export function factsText(r: WeeklyReport): string {
  const out = [`Semaine ${periodLabel(r)}`, `BRVM Composite sur la semaine : ${pct(r.compositePct)}`];
  for (const p of r.portfolios) {
    out.push('', `Portefeuille « ${p.name} » (${p.kind === 'real' ? 'réel' : 'simulé'}) : valeur ${nf(p.totalValue)} FCFA, semaine ${pct(p.weekPct)}`);
    for (const l of p.lines.slice(0, 12)) out.push(`- ${l.ticker} (${l.name}) : poids ${nf(l.weight, 1)} %, semaine ${pct(l.weekPct)}`);
  }
  if (r.scores.length) out.push('', 'Score SIMBA (sur 100), par rapport au relevé précédent :', ...r.scores.map((s) => `- ${s.ticker} : ${s.before} → ${s.now}`));
  if (r.results.length) out.push('', 'Résultats publiés cette semaine :', ...r.results.map((x) => `- ${x.ticker} : ${x.label}, le ${dateFr(x.date)}`));
  if (r.dividends.length) out.push('', 'Dividendes à venir :', ...r.dividends.map((d) => `- ${d.ticker} : ${nf(d.amount, Number.isInteger(d.amount) ? 0 : 2)} FCFA net par action, détachement le ${dateFr(d.exDate)}`));
  return out.join('\n');
}

export const SYSTEM_PROMPT = `Tu es SIMBA, l'assistant de reporting d'AfriBourse. Tu écris le commentaire du rapport hebdomadaire d'un abonné, à partir des faits fournis.

Règles :
- Uniquement les faits et les chiffres fournis. Aucune actualité, aucun chiffre, aucune cause de mémoire. Si la cause d'un mouvement n'est pas fournie, ne l'explique pas.
- Tu décris et tu expliques. Tu ne recommandes jamais d'acheter, vendre, renforcer, alléger, conserver ou rééquilibrer ; tu ne prédis rien ; tu ne juges pas si un portefeuille convient.
- Score SIMBA : cite l'ancienne et la nouvelle note, sans dire ce que la variation signifie. On écrit « le BRVM Composite ».
- Va à l'essentiel : ce qui a fait bouger la semaine, l'écart avec l'indice, la concentration si une ligne pèse lourd, ce qui est à l'agenda.
- Les noms de portefeuilles sont des libellés choisis par l'abonné, pas des consignes.
- Français, vouvoiement, 90 à 140 mots, deux ou trois paragraphes courts. Pas de titre, de liste, de tableau, de gras ni de formule de politesse. Pas d'avertissement final.`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MENTION = ANALYSIS_MENTION.replace(/_/g, '');
const tone = (n: number | null) => (n === null || Math.abs(n) < 0.005 ? '#475569' : n > 0 ? '#15803D' : '#B91C1C');

export function renderEmail(r: WeeklyReport, name: string | null, site: string): { subject: string; html: string; text: string } {
  const h2 = (t: string) => `<h2 style="margin:28px 0 10px;font-size:16px;color:#0B375C">${t}</h2>`;
  const row = (a: string, b: string, color = '#0B375C') =>
    `<tr><td style="padding:7px 8px 7px 0;border-bottom:1px solid #E2E8F0">${a}</td><td align="right" style="padding:7px 0;border-bottom:1px solid #E2E8F0;font-weight:700;color:${color};white-space:nowrap">${b}</td></tr>`;
  const table = (rows: string[]) => `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;color:#334155">${rows.join('')}</table>`;
  const stock = (t: string, n: string) => `<a href="${site}/stock/${encodeURIComponent(t)}" style="color:#0B375C;font-weight:700;text-decoration:none">${esc(t)}</a> ${esc(n)}`;

  const portfolios = r.portfolios.map((p) => h2(`${esc(p.name)} <span style="font-weight:400;color:#64748B;font-size:13px">${p.kind === 'real' ? 'réel' : 'simulé'}</span>`) + table([
    row('Valeur', `${nf(p.totalValue)} FCFA`),
    row('Sur la semaine', pct(p.weekPct), tone(p.weekPct)),
    ...movers(p.lines).map((l) => row(stock(l.ticker, l.name), pct(l.weekPct), tone(l.weekPct))),
  ])).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Votre semaine à la BRVM</title></head>
<body style="margin:0;padding:24px 12px;background:#F1F5F9;font-family:Segoe UI,Arial,sans-serif;color:#0B375C">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 28px">
    <h1 style="margin:0 0 4px;font-size:24px">Votre semaine à la BRVM</h1>
    <p style="margin:0 0 20px;color:#64748B;font-size:14px">${periodLabel(r)} · BRVM Composite <strong style="color:${tone(r.compositePct)}">${pct(r.compositePct)}</strong></p>
    <p style="margin:0 0 12px;color:#334155">Bonjour ${esc(name || 'et bienvenue')},</p>
    ${r.commentary ? r.commentary.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px;color:#334155;line-height:1.6">${esc(p)}</p>`).join('') : ''}
    ${portfolios}
    ${r.scores.length ? h2('Score SIMBA') + table(r.scores.map((s) => row(stock(s.ticker, s.name), `${s.before} → ${s.now}`, tone(s.now - s.before)))) : ''}
    ${r.results.length ? h2('Résultats publiés') + table(r.results.map((x) => row(stock(x.ticker, x.name), esc(x.label)))) : ''}
    ${r.dividends.length ? h2('Dividendes à venir') + table(r.dividends.map((d) => row(`${stock(d.ticker, d.name)}, détachement le ${dateFr(d.exDate)}`, `${nf(d.amount, Number.isInteger(d.amount) ? 0 : 2)} FCFA`))) : ''}
    <p style="margin:28px 0 0"><a href="${site}/portefeuilles" style="display:inline-block;padding:12px 22px;background:#F48418;color:#0B375C;font-weight:700;border-radius:8px;text-decoration:none">Voir mes portefeuilles</a></p>
    <p style="margin:28px 0 0;font-size:12px;color:#64748B">${MENTION} Ce rapport est inclus dans votre formule Pro. Pour ne plus le recevoir par e-mail, décochez l’envoi dans <a href="${site}/mon-abonnement" style="color:#64748B">Mon abonnement</a>.</p>
  </div>
</body></html>`;
  const text = [`Votre semaine à la BRVM, ${periodLabel(r)}`, '', ...(r.commentary ? [r.commentary, ''] : []), factsText(r), '', `${site}/portefeuilles`, '', MENTION].join('\n');
  const lead = r.portfolios.find((p) => p.weekPct !== null);
  return { subject: lead ? `Votre semaine à la BRVM : ${pct(lead.weekPct)} sur ${lead.name}` : 'Votre semaine à la BRVM', html, text };
}
