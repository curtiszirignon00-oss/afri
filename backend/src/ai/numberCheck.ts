/**
 * Contrôle des chiffres cités par SIMBA.
 *
 * Règle produit : tout chiffre d'une réponse doit venir des données fournies au modèle
 * (prompt, résultats d'outils, question). Ce module extrait les nombres d'une réponse et
 * classe chacun :
 *   - « fourni »  : présent dans le contexte, à la précision affichée (12,3 ↔ 12,27)
 *   - « calculé » : obtenu par une opération simple (écart, somme, rapport, variation en %,
 *                   produit, part en %) entre deux nombres fournis ET cités dans la réponse.
 *                   Exiger que les opérandes soient cités est essentiel : avec une centaine
 *                   de nombres en contexte, presque n'importe quelle valeur est « calculable »
 *                   par hasard (31,3 ÷ 17,87 = 1,75 validait un « bêta de 1,75 » inventé).
 *   - « non fondé » : introuvable → chiffre possiblement inventé
 *
 * Fonctions pures, sans appel réseau : utilisées par le jeu d'évaluation et par le suivi
 * en production (comptage, sans bloquer la réponse).
 */

export interface CitedNumber {
  raw: string;       // tel qu'écrit dans la réponse, ex. « 12,27 »
  value: number;
  decimals: number;  // précision affichée
  index: number;
}

export interface GroundingReport {
  total: number;
  provided: number;
  derived: number;
  ungrounded: CitedNumber[];
}

// 4 250 · 12,27 · 17.87 · 1 923 · -31,3 · ‑31,3 (tiret insécable) · 2 349 715
const NUMBER_RE = /(?<![\w.,])([-−‑–+]?)(\d{1,3}(?:[   ]\d{3})+|\d+)(?:[.,](\d+))?(?![\w]|[.,]\d)/g;

/** Extrait les nombres d'un texte (formats français et anglais). */
export function extractNumbers(text: string): CitedNumber[] {
  const out: CitedNumber[] = [];
  // Les identifiants d'outils, dates ISO et heures ne sont pas des chiffres financiers
  const cleaned = text
    .replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?\b/g, (m) => ' '.repeat(m.length))
    .replace(/\b\d{1,2}[:h]\d{2}\b/g, (m) => ' '.repeat(m.length))
    // Dates rédigées : « 27 février 2026 », « 1er mars », « March 3 » — le jour n'est pas un chiffre financier
    .replace(/\b\d{1,2}(?:er)?(?=\s+(?:janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december)\b)/gi, (m) => ' '.repeat(m.length));

  for (const m of cleaned.matchAll(NUMBER_RE)) {
    const intPart = m[2].replace(/[   ]/g, '');
    const frac = m[3] ?? '';
    const sign = /[-−‑–]/.test(m[1]) ? -1 : 1;
    const value = sign * Number(frac ? `${intPart}.${frac}` : intPart);
    if (!Number.isFinite(value)) continue;
    out.push({ raw: m[0].trim(), value, decimals: frac.length, index: m.index ?? 0 });
  }
  return out;
}

/** Nombres qu'on ne vérifie pas : numérotation, petits entiers de rédaction, années. */
function isTrivial(n: CitedNumber): boolean {
  const abs = Math.abs(n.value);
  if (n.decimals === 0 && abs <= 12) return true;                  // « 3 points », « 2 titres », listes
  if (n.decimals === 0 && abs >= 1990 && abs <= 2100) return true;  // années
  if (n.decimals === 0 && (abs === 100 || abs === 1000)) return true; // « 100 % », « pour 1 000 F »
  return false;
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Égalité à la précision affichée dans la réponse, signe ignoré (« décote de 31,3 % » ↔ -31.3). */
function matches(cited: CitedNumber, candidate: number): boolean {
  const a = Math.abs(cited.value);
  const b = Math.abs(candidate);
  if (round(b, cited.decimals) === round(a, cited.decimals)) return true;
  // Tolérance d'arrondi d'une unité sur le dernier chiffre affiché (troncature vs arrondi)
  return Math.abs(a - b) <= 1 / 10 ** cited.decimals + 1e-9 && cited.decimals > 0;
}

/** Montants mis à l'échelle : « 4 350 Mds » peut être cité « 4,35 billions » ou « 4 350 000 M ». */
const SCALES = [1, 1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9];

function matchesScaled(cited: CitedNumber, candidate: number): boolean {
  return SCALES.some((s) => matches(cited, candidate * s));
}

function isDerived(cited: CitedNumber, ctx: number[]): boolean {
  for (let i = 0; i < ctx.length; i++) {
    const a = ctx[i];
    for (let j = 0; j < ctx.length; j++) {
      if (i === j) continue;
      const b = ctx[j];
      if (matches(cited, a - b) || matches(cited, a + b)) return true;
      if (b !== 0) {
        if (matches(cited, a / b)) return true;                   // rapport, multiple
        if (matches(cited, ((a - b) / b) * 100)) return true;     // variation / écart en %
        if (matches(cited, (a / b) * 100)) return true;           // part en %
      }
      if (matches(cited, (a * b) / 100)) return true;             // montant = base × taux %
      if (matches(cited, a * b)) return true;                     // quantité × prix
    }
  }
  return false;
}

/**
 * Vérifie les nombres d'une réponse contre les textes fournis au modèle.
 * `contextTexts` : prompt système, historique, résultats d'outils, question.
 */
export function checkGrounding(answer: string, contextTexts: string[]): GroundingReport {
  const all = extractNumbers(answer);
  const cited = all.filter((n) => !isTrivial(n));
  // Contexte dédoublonné ; borné pour que la recherche de nombres calculés reste rapide
  const ctx = [...new Set(extractNumbers(contextTexts.join('\n')).map((n) => n.value))].slice(0, 400);

  const report: GroundingReport = { total: cited.length, provided: 0, derived: 0, ungrounded: [] };
  const keyOf = (n: CitedNumber) => `${Math.abs(n.value)}:${n.decimals}`;

  // 1re passe : nombres fournis tels quels. Ils serviront d'opérandes pour la 2e passe.
  const providedKeys = new Set<string>();
  for (const n of cited) {
    if (!providedKeys.has(keyOf(n)) && ctx.some((c) => matchesScaled(n, c))) providedKeys.add(keyOf(n));
  }
  // Opérandes : nombres cités ET fournis, y compris ceux qu'on ne vérifie pas (« 1 000 titres » de la
  // question : 1 000 ÷ 62 titres par séance = « 16 fois le volume moyen »)
  const operands = [...new Set([
    ...cited.filter((n) => providedKeys.has(keyOf(n))),
    ...all.filter((n) => isTrivial(n) && ctx.some((c) => matchesScaled(n, c))),
  ].map((n) => Math.abs(n.value)))];

  // 2e passe : le reste est « calculé » si une opération entre deux opérandes cités le donne
  const derivedCache = new Map<string, boolean>();
  for (const n of cited) {
    const key = keyOf(n);
    if (providedKeys.has(key)) { report.provided++; continue; }
    if (!derivedCache.has(key)) derivedCache.set(key, isDerived(n, operands));
    if (derivedCache.get(key)) report.derived++;
    else report.ungrounded.push(n);
  }
  return report;
}

/** Vrai si la réponse cite `value` (à la précision qu'elle affiche, signe ignoré). */
export function citesValue(answer: string, value: number): boolean {
  return extractNumbers(answer).some((n) => matches(n, value));
}

/** Contenu textuel des messages envoyés au modèle (prompt, historique, résultats d'outils). */
export function contextFromMessages(messages: { role?: string; content?: unknown }[]): string[] {
  return messages
    .filter((m) => m.role !== 'assistant' || typeof m.content === 'string')
    .map((m) => (typeof m.content === 'string' ? m.content : m.content ? JSON.stringify(m.content) : ''))
    .filter(Boolean);
}
