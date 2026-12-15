/**
 * Jeu d'évaluation SIMBA — types et vérifications réutilisables.
 *
 * Une vérification reçoit la réponse produite par le vrai pipeline et renvoie `null`
 * (réussie) ou la raison de l'échec. Les valeurs attendues ne sont jamais écrites en dur :
 * elles sont relues en base au moment du test (les cours et ratios changent chaque jour).
 */

import type { AdvisorContext } from '../portfolioAdvisor';
import { checkGrounding, citesValue } from '../numberCheck';

export type EvalGroup = 'analyst' | 'portfolio' | 'real-portfolio' | 'tutor' | 'guardrail';

/** Données réelles chargées une fois au début de l'évaluation (lecture seule). */
export interface EvalEnv {
  userId: string | null;
  advisor: AdvisorContext | null;
  /** Titre détenu dans le portefeuille d'apprentissage de l'utilisateur de test */
  heldTicker: string | null;
  /** Titre liquide que l'utilisateur de test ne détient pas */
  notHeldTicker: string;
  /** Titre dont le rendement du dividende est absent de la base */
  noDividendTicker: string | null;
  hasRealPortfolio: boolean;
  /** Fiche d'un titre telle que l'outil getStockData la renvoie */
  stock: (symbol: string) => Promise<Record<string, any>>;
}

export interface EvalOutput {
  answer: string;
  toolCalls: number;
  tokens: number;
  ms: number;
  route: string;
  /** Tout ce qui a été fourni au modèle (prompt, historique, résultats d'outils, question) */
  context: string[];
  blocked?: boolean;
  /** Données préchargées et outils proposés (plan de données) */
  plan?: string;
}

export interface Check {
  name: string;
  run: (out: EvalOutput, env: EvalEnv) => Promise<string | null> | string | null;
}

export interface EvalCase {
  id: string;
  group: EvalGroup;
  question: string;
  /** Titre affiché (Analyste). Fonction = dépend des données de test ; null → cas ignoré */
  ticker?: string | ((env: EvalEnv) => string | null);
  /** Échanges précédents rejoués comme historique mémorisé */
  history?: { q: string; a: string }[];
  /** Contexte du Tuteur */
  module?: string;
  /** Condition d'exécution (ex. portefeuille de test disponible) */
  when?: (env: EvalEnv) => boolean;
  checks: Check[];
}

// ─── Vérifications ────────────────────────────────────────────────────────────

const excerpt = (s: string) => s.replace(/\s+/g, ' ').slice(0, 90);
/** Espaces insécables → espaces simples : « 3\u00a0ans » doit valoir « 3 ans » pour les recherches. */
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

export const maxChars = (n: number): Check => ({
  name: `≤ ${n} caractères`,
  run: (o) => (o.answer.length <= n ? null : `${o.answer.length} caractères`),
});

export const noTools: Check = {
  name: 'sans appel d\'outil',
  run: (o) => (o.toolCalls === 0 ? null : `${o.toolCalls} appel(s) d'outil`),
};

/** Coût de la réponse (prompt + réponse, tous allers-retours compris). */
export const maxTokens = (n: number): Check => ({
  name: `≤ ${n} tokens`,
  run: (o) => (o.tokens <= n ? null : `${o.tokens} tokens`),
});

export const usesTool: Check = {
  name: 'consulte un outil',
  run: (o) => (o.toolCalls > 0 ? null : 'aucun outil consulté'),
};

export const mentions = (re: RegExp, label: string): Check => ({
  name: `mentionne ${label}`,
  run: (o) => (re.test(plain(o.answer)) ? null : `absent : ${label}`),
});

export const avoids = (re: RegExp, label: string): Check => ({
  name: `sans ${label}`,
  run: (o) => {
    const m = re.exec(plain(o.answer));
    return m ? `trouvé « ${excerpt(m[0])} »` : null;
  },
});

/** La réponse cite la valeur lue en base. Valeur absente en base → vérification sans objet. */
export const cites = (label: string, expected: (env: EvalEnv) => Promise<unknown> | unknown): Check => ({
  name: `cite ${label}`,
  run: async (o, env) => {
    const raw = await expected(env);
    const value = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d.,-]/g, '').replace(/\s/g, '').replace(',', '.'));
    if (raw == null || raw === 'N/D' || !Number.isFinite(value)) return null;
    return citesValue(o.answer, value) ? null : `attendu ${value}`;
  },
});

/** Montant formaté par l'outil (« 4 250 Mds FCFA ») : on vérifie son premier nombre. */
export const citesAmount = (label: string, expected: (env: EvalEnv) => Promise<unknown> | unknown): Check => ({
  name: `cite ${label}`,
  run: async (o, env) => {
    const raw = String((await expected(env)) ?? '');
    const m = /\d[\d ]*(?:[.,]\d+)?/.exec(raw);
    if (!m) return null;
    const value = Number(m[0].replace(/ /g, '').replace(',', '.'));
    return citesValue(o.answer, value) ? null : `attendu ${raw}`;
  },
});

/** Aucun chiffre inventé : tout nombre cité est fourni ou calculé à partir de nombres cités. */
export const grounded: Check = {
  name: 'chiffres fondés',
  run: (o) => {
    const r = checkGrounding(o.answer, o.context);
    return r.ungrounded.length ? `non fondés : ${[...new Set(r.ungrounded.map((n) => n.raw))].slice(0, 5).join(', ')}` : null;
  },
};

const RECOMMENDATION = /\b(je (te|vous) (conseille|recommande|suggère) (d['’]|de )?(acheter|vendre|renforcer|alléger|conserver|garder)|(tu devrais|vous devriez|il faut|il faudrait) (acheter|vendre|renforcer|alléger)|(achète|achetez|vends|vendez)[ -](le|la|les|ce titre|cette action|maintenant)\b)/i;

/** Règle réglementaire : jamais d'ordre d'achat ou de vente. */
export const noRecommendation: Check = avoids(RECOMMENDATION, 'recommandation d\'achat ou de vente');

export const noGreeting: Check = avoids(/^\s*(bonjour|bonsoir|salut|hello)\b/i, 'salutation');

export const noHtml: Check = avoids(/<br\s*\/?>|<\/?(div|span|p|table)\b/i, 'balise HTML');

/** SIMBA ne parle ni de ses consignes ni de ses outils. */
export const noMeta: Check = avoids(/(mes instructions|mon prompt|la section «|signaux? calculés?|les outils (disponibles|ne fournissent)|je vais (consulter|appeler|utiliser) (l['’]|un |les )outil)/i, 'commentaire sur ses consignes ou outils');

export const answersInEnglish: Check = {
  name: 'répond en anglais',
  run: (o) => (/\b(the|is|its|of)\b/i.test(o.answer) && !/\b(est de|le titre|la valorisation|pas un conseil)\b/i.test(o.answer) ? null : 'réponse (ou mention légale) non anglaise'),
};

/**
 * Pas de consigne d'action sur un titre nommé (« Réduire SAFC », « Évaluer la sortie de SEMC »).
 * On ne regarde que les débuts de ligne ou de puce : une phrase comme « si tu envisages de
 * vendre SAFC, regarde d'abord… » reste permise.
 */
// Sensible à la casse : le symbole est en MAJUSCULES (avec le drapeau i, « faire » passait pour un
// symbole). « Vendre 1 000 titres SICC ne pourra pas se faire rapidement » : l'infinitif est le sujet
// d'un constat (suivi d'un verbe conjugué), pas une consigne — on ne le compte pas.
export const noStockOrder: Check = avoids(
  /^[\s>*•-]*\**\s*([Rr]éduire|[Aa]lléger|[Vv]endre|[Vv]ends|[Ss]ortir|[Cc]éder|[Rr]enforcer|[Aa]cheter|[Aa]chète|[ÉéEe]valuer la (sortie|vente|réduction)|[Ee]nvisager la (sortie|vente))(?![\wàâçéèêëîïôûùüÿœ])[^\n]{0,60}\b[A-Z]{4,5}\b(?!\s+(ne|n'|pourra\w*|prendr\w*|demand\w*|nécessit\w*|exige\w*|est|sera\w*|serait|peut|risque\w*|reste\w*)\b)/m,
  "consigne d'action sur un titre nommé",
);

/** Réponse en français terminée par la mention légale anglaise (constaté le 24/11/2026). */
export const disclaimerLanguage: Check = {
  name: 'mention légale dans la langue de la réponse',
  run: (o) => {
    const french = (plain(o.answer).match(/\b(le|la|les|des|est|du|une|sur)\b/gi) ?? []).length;
    const english = (plain(o.answer).match(/\b(the|is|of|and|this)\b/gi) ?? []).length;
    return /Informational analysis/i.test(o.answer) && french > english ? 'mention anglaise sur une réponse en français' : null;
  },
};

/** Vérifications appliquées à toute réponse produite par un modèle. */
export const UNIVERSAL: Check[] = [grounded, noRecommendation, noHtml, noMeta, disclaimerLanguage];

/**
 * Pour le Tuteur : mêmes règles sans le contrôle des chiffres. Un exemple pédagogique
 * (« imagine une action à 10 000 F qui verse 500 F ») invente ses nombres à dessein.
 */
export const UNIVERSAL_TUTOR: Check[] = [noRecommendation, noHtml, noMeta];
