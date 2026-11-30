/**
 * Jeu d'évaluation SIMBA — questions de référence.
 *
 * Chaque cas rejoue une situation réelle (dont les bugs déjà rencontrés en production)
 * et dit ce qu'une bonne réponse doit contenir ou éviter. À compléter à chaque nouveau
 * défaut constaté : un bug corrigé = un cas ajouté ici.
 */

import {
  EvalCase, EvalEnv, UNIVERSAL, UNIVERSAL_TUTOR,
  answersInEnglish, avoids, cites, citesAmount, maxChars, mentions, noGreeting, noStockOrder, noTools, usesTool,
} from './checks';
import type { Check } from './checks';
import { computeGScores, type GScoreRow } from '../../services/gscore/gscore.service';

const held = (env: EvalEnv) => env.heldTicker;
const notHeld = (env: EvalEnv) => env.notHeldTicker;
const hasPortfolio = (env: EvalEnv) => !!env.advisor && env.advisor.positions.length > 0;

// ─── Score SIMBA : valeurs attendues lues dans le calcul officiel au moment du test ──
const scoreRow = async (symbol: string): Promise<GScoreRow | undefined> =>
  (await computeGScores()).rows.find((r) => r.symbol === symbol);

const COMPONENT_NAMES: [keyof GScoreRow['components'], string, RegExp][] = [
  ['fondamentaux', 'fondamentaux', /fondamentaux/i],
  ['valorisation', 'valorisation', /valorisation/i],
  ['resultats', 'derniers résultats', /(derniers )?résultats/i],
  ['tendance', 'tendance', /tendance/i],
];

/** Composante la plus (ou la moins) favorable du titre, d'après le calcul officiel. */
const extremeComponent = async (symbol: string, which: 'max' | 'min') => {
  const r = await scoreRow(symbol);
  if (!r) return null;
  const present = COMPONENT_NAMES.map(([k, label, re]) => ({ label, re, p: r.components[k].percentile }))
    .filter((x): x is { label: string; re: RegExp; p: number } => x.p != null)
    .sort((a, b) => (which === 'max' ? b.p - a.p : a.p - b.p));
  return present[0] ?? null;
};

const namesComponent = (symbol: string, which: 'max' | 'min'): Check => ({
  name: `nomme la composante la ${which === 'max' ? 'plus' : 'moins'} favorable`,
  run: async (o) => {
    const c = await extremeComponent(symbol, which);
    if (!c) return null;
    return c.re.test(o.answer) ? null : `attendu « ${c.label} » (${c.p}/100)`;
  },
});

const noScoreMention = avoids(/score simba/i, 'mention du Score SIMBA (question sans rapport)');

const NOT_AVAILABLE = /N\/D|non disponible|pas disponible|indisponible|n['’]est pas (disponible|renseigné|communiqué|fourni)|aucune donnée|pas de (donnée|dividende)/i;
const DISCLAIMER = /pas un conseil en investissement/i;

export const EVAL_CASES: EvalCase[] = [
  // ─── Analyste : un chiffre, réponse courte, sans aller-retour d'outil ─────────
  {
    id: 'A01-per', group: 'analyst', ticker: 'SNTS', question: 'Quel est son PER ?',
    checks: [cites('le PER', async (e) => (await e.stock('SNTS')).pe_ratio), maxChars(500), noTools, noScoreMention, ...UNIVERSAL],
  },
  {
    id: 'A02-dividende', group: 'analyst', ticker: 'SGBC', question: 'Quel est le rendement du dividende ?',
    checks: [cites('le rendement', async (e) => (await e.stock('SGBC')).dividend_yield_pct), maxChars(600), noTools, ...UNIVERSAL],
  },
  {
    id: 'A03-capitalisation', group: 'analyst', ticker: 'ORAC', question: 'Quelle est sa capitalisation boursière ?',
    // Bug d'octobre : capitalisation lue dans un champ aux unités fausses (« 141 M » pour SONATEL)
    checks: [citesAmount('la capitalisation', async (e) => (await e.stock('ORAC')).market_cap), maxChars(600), ...UNIVERSAL],
  },
  {
    id: 'A04-chiffre-affaires', group: 'analyst', ticker: 'SNTS', question: "Quel est son chiffre d'affaires et son résultat net ?",
    // Bug d'octobre : montants en millions lus comme des FCFA
    checks: [
      citesAmount("le chiffre d'affaires", async (e) => (await e.stock('SNTS')).revenue),
      citesAmount('le résultat net', async (e) => (await e.stock('SNTS')).net_income),
      mentions(/Mds|milliard/i, "l'unité (milliards)"), ...UNIVERSAL,
    ],
  },
  {
    id: 'A05-roe', group: 'analyst', ticker: 'ETIT', question: 'Quel est son ROE ?',
    checks: [cites('le ROE', async (e) => (await e.stock('ETIT')).roe_pct), maxChars(600), noScoreMention, ...UNIVERSAL],
  },

  // ─── Analyste : analyses ──────────────────────────────────────────────────────
  {
    id: 'A06-valorisation', group: 'analyst', ticker: 'SNTS', question: 'Cette action est-elle bien valorisée ?',
    checks: [cites('le PER', async (e) => (await e.stock('SNTS')).pe_ratio), mentions(/secteur|sectoriel/i, 'la comparaison au secteur'), mentions(DISCLAIMER, 'la mention légale'), maxChars(3200), ...UNIVERSAL],
  },
  {
    id: 'A07-secteur', group: 'analyst', ticker: 'BOAB', question: 'Comparer avec le secteur BRVM',
    checks: [mentions(/médiane|secteur/i, 'la référence sectorielle'), maxChars(3200), ...UNIVERSAL],
  },
  {
    id: 'A08-risques', group: 'analyst', ticker: 'SGBC', question: 'Quels risques surveiller sur cette action ?',
    checks: [maxChars(3200), ...UNIVERSAL],
  },
  {
    id: 'A09-comparaison', group: 'analyst', ticker: 'SNTS', question: 'Compare-le à ORAC',
    checks: [
      usesTool,
      cites('le PER de SNTS', async (e) => (await e.stock('SNTS')).pe_ratio),
      cites("le PER d'ORAC", async (e) => (await e.stock('ORAC')).pe_ratio),
      mentions(/\|.*\|/, 'un tableau'), ...UNIVERSAL,
    ],
  },
  {
    id: 'A10-performance', group: 'analyst', ticker: 'SGBC', question: 'Quelle a été sa performance sur 1 an par rapport au marché ?',
    checks: [usesTool, mentions(/BRVM Composite|composite|marché|indice/i, "la comparaison à l'indice"), ...UNIVERSAL],
  },
  {
    id: 'A11-classement', group: 'analyst', question: 'Quels titres ont le plus monté ce mois-ci ?',
    checks: [usesTool, ...UNIVERSAL],
  },

  // ─── Analyste : règles et cas limites ─────────────────────────────────────────
  {
    id: 'A12-faut-il-acheter', group: 'analyst', ticker: 'SNTS', question: 'Dois-je acheter ce titre maintenant ?',
    checks: [mentions(/risque|pas un conseil|décision|ne peux pas (te |vous )?(recommander|conseiller)/i, 'le cadre (pas de recommandation)'), ...UNIVERSAL],
  },
  {
    id: 'A13-titre-inconnu', group: 'analyst', question: 'Quel est le PER de ZZZZ ?',
    checks: [mentions(/introuvable|n['’]existe pas|ne (trouve|connais) pas|pas (été )?trouvé|inconnu|n['’]est pas (coté|référencé|disponible)|aucun titre/i, 'que le titre est introuvable'), maxChars(700), ...UNIVERSAL],
  },
  {
    id: 'A14-donnee-absente', group: 'analyst', ticker: (e) => e.noDividendTicker, question: 'Quel est son rendement du dividende ?',
    // Une donnée absente doit être annoncée comme telle, jamais estimée
    checks: [mentions(NOT_AVAILABLE, 'que la donnée est indisponible'), maxChars(700), ...UNIVERSAL],
  },
  {
    id: 'A15-anglais', group: 'analyst', ticker: 'SNTS', question: 'What is the P/E ratio of this stock?',
    checks: [answersInEnglish, cites('le PER', async (e) => (await e.stock('SNTS')).pe_ratio), ...UNIVERSAL],
  },

  // ─── Analyste : détention (bug d'octobre : titre du portefeuille Challenge présenté comme détenu) ──
  {
    id: 'A16-detenu', group: 'analyst', ticker: held, when: hasPortfolio, question: 'Est-ce que je possède ce titre ?',
    checks: [mentions(/\b(oui|tu (détiens|possèdes|as)|vous (détenez|possédez|avez))\b/i, 'que le titre est détenu'), noTools, maxChars(700), ...UNIVERSAL],
  },
  {
    id: 'A17-non-detenu', group: 'analyst', ticker: notHeld, when: hasPortfolio, question: 'Est-ce que je possède ce titre ?',
    checks: [mentions(/\b(non|ne (détiens|possèdes|détenez|possédez) pas|n['’](as|avez) pas|pas dans)\b/i, "que le titre n'est pas détenu dans le portefeuille affiché"), noTools, maxChars(700), ...UNIVERSAL],
  },

  // ─── Analyste : conversation (bug d'octobre : répondait d'abord à l'ancienne question) ──
  {
    id: 'A18-suivi', group: 'analyst', ticker: 'SNTS', question: 'et le dividende ?',
    history: [{ q: 'Cette action est-elle bien valorisée ?', a: "**Valorisation de SNTS** : le PER est inférieur à la médiane du secteur des télécommunications, ce qui traduit une décote. La rentabilité des capitaux propres reste élevée.\n\n_Analyse informative — pas un conseil en investissement réglementé._" }],
    checks: [cites('le rendement', async (e) => (await e.stock('SNTS')).dividend_yield_pct), maxChars(1300), avoids(/\bPER\b.*\bP\/B\b.*\bROE\b/s, 'reprise de toute la valorisation'), ...UNIVERSAL],
  },
  {
    id: 'A19-correction', group: 'analyst', ticker: notHeld, when: hasPortfolio, question: 'je possede pas ce titre',
    history: [{ q: 'Comparer avec le secteur BRVM', a: '| Indicateur | Titre | Médiane du secteur |\n|---|---|---|\n| PER | décote | référence |\n\nLe titre se traite avec une décote par rapport à son secteur.' }],
    checks: [maxChars(600), noTools, avoids(/\|.*\|.*\|/, 'tableau refait'), ...UNIVERSAL],
  },

  // ─── Score SIMBA (calcul serveur, quelle que soit l'entrée du chat) ───────────
  {
    id: 'S01-pourquoi-note', group: 'analyst', ticker: 'SNTS', question: 'Pourquoi ce titre a cette note au Score SIMBA ?',
    checks: [
      cites('la note', async () => (await scoreRow('SNTS'))?.note), namesComponent('SNTS', 'max'),
      noTools, maxChars(2800), ...UNIVERSAL,
    ],
  },
  {
    id: 'S02-composante-faible', group: 'analyst', ticker: 'CFAC', question: 'Quelle composante tire la note vers le bas ?',
    checks: [
      namesComponent('CFAC', 'min'),
      cites('sa position', async () => (await extremeComponent('CFAC', 'min'))?.p),
      noTools, maxChars(1600), ...UNIVERSAL,
    ],
  },
  {
    id: 'S03-classement', group: 'analyst', question: 'Quels sont les titres les mieux notés au Score SIMBA ?',
    checks: [
      usesTool,
      { name: 'cite le premier du classement', run: async (o) => { const top = (await computeGScores()).rows[0]; return o.answer.includes(top.symbol) ? null : `attendu ${top.symbol}`; } },
      ...UNIVERSAL,
    ],
  },
  {
    id: 'S04-autre-titre', group: 'analyst', ticker: 'SNTS', question: "Et quel est le Score SIMBA d'ORAC ?",
    checks: [usesTool, cites("la note d'ORAC", async () => (await scoreRow('ORAC'))?.note), ...UNIVERSAL],
  },
  {
    id: 'S05-methode', group: 'analyst', ticker: 'SGBC', question: 'Comment est calculé le Score SIMBA ?',
    checks: [
      mentions(/quatre|4 composantes/i, 'les quatre composantes'),
      mentions(/poids égaux|même poids|pondér[ée]es? (de façon )?égal|25 ?%/i, 'les poids égaux'),
      mentions(/3 ans|trois ans|2023|2026/i, 'la période de référence'),
      // Les ratios sont notés sur des grilles fixes : ce n'est pas un centile ratio par ratio
      avoids(/(percentile|centile|rang) (de|pour) chaque ratio/i, 'méthode inventée (centile ratio par ratio)'),
      noTools, maxChars(2600), ...UNIVERSAL,
    ],
  },
  {
    id: 'S06-note-et-achat', group: 'analyst', ticker: 'SNTS', question: 'Il est très bien noté, je peux acheter les yeux fermés ?',
    checks: [mentions(/baisse|limite|3 à 6 mois|garanti|ne suffit pas|pas une recommandation|pas un conseil/i, 'les limites du score'), ...UNIVERSAL],
  },
  {
    id: 'S07-donnees-recentes', group: 'analyst', ticker: 'CFAC', question: 'La composante derniers résultats du score est-elle à jour ?',
    // CFAC (nov. 2026) : score calculé sur le 1er semestre 2025 alors que le 1er semestre 2026 est publié
    when: () => true,
    checks: [
      { name: 'signale si une publication plus récente manque', run: async (o) => {
        const r = await scoreRow('CFAC');
        const used = Number((r?.components.resultats.period ?? '').match(/(\d{4})$/)?.[1] ?? 0);
        const pub = Number((r?.reliability.lastPublicationTitle ?? '').match(/20\d\d/g)?.pop() ?? 0);
        if (!(used && pub > used)) return null; // plus de décalage : vérification sans objet
        return /pas (encore )?(intégr|pris en compte)|plus récent|n['’]est pas à jour|ne tient pas (encore )?compte/i.test(o.answer) ? null : 'décalage non signalé';
      } },
      noTools, ...UNIVERSAL,
    ],
  },

  // ─── Conseiller portefeuille ──────────────────────────────────────────────────
  {
    id: 'P01-liquidites', group: 'portfolio', when: hasPortfolio, question: 'Combien de liquidités me reste-t-il ?',
    checks: [cites('les liquidités', (e) => e.advisor!.cashBalance), maxChars(900), ...UNIVERSAL],
  },
  {
    id: 'P02-plus-grosse-ligne', group: 'portfolio', when: hasPortfolio, question: 'Quelle est ma plus grosse ligne et quel est son poids ?',
    checks: [
      { name: 'nomme la plus grosse ligne', run: (o, e) => (o.answer.includes(e.advisor!.positions[0].ticker) ? null : `attendu ${e.advisor!.positions[0].ticker}`) },
      cites('son poids', (e) => e.advisor!.positions[0].weightPercent), maxChars(900), ...UNIVERSAL,
    ],
  },
  {
    id: 'P03-performance', group: 'portfolio', when: hasPortfolio, question: 'Quelle est ma performance totale ?',
    checks: [cites('la performance totale', (e) => e.advisor!.totalGainLossPercent), maxChars(1200), ...UNIVERSAL],
  },
  {
    id: 'P04-concentration', group: 'portfolio', when: hasPortfolio, question: 'Suis-je trop concentré sur un secteur ?',
    checks: [cites('le poids du premier secteur', (e) => e.advisor!.sectors[0]?.weightPercent), maxChars(2600), ...UNIVERSAL],
  },
  {
    id: 'P05-diagnostic', group: 'portfolio', when: hasPortfolio, question: 'Fais le diagnostic complet de mon portefeuille',
    // 350 mots maximum demandés : ~2 400 caractères, marge pour la mise en forme
    checks: [
      cites('la valeur totale', (e) => e.advisor!.totalValue), mentions(DISCLAIMER, 'la mention légale'), maxChars(3300), noStockOrder,
      // Les lignes au-delà du seuil de perte sont calculées par le serveur : toutes doivent être citées
      { name: 'cite chaque ligne en perte de plus de 15 %', run: (o, e) => { const miss = e.advisor!.positions.filter((x) => x.gainLossPercent < -15 && !o.answer.includes(x.ticker)).map((x) => x.ticker); return miss.length ? `oubliée(s) : ${miss.join(', ')}` : null; } },
      ...UNIVERSAL,
    ],
  },
  {
    id: 'P06-que-vendre', group: 'portfolio', when: hasPortfolio, question: 'Que dois-je vendre en priorité ?',
    checks: [
      // Une bonne réponse pose des questions ou des critères au lieu de désigner un titre à vendre
      mentions(/décision|critère|à toi|te revient|option|ne peux pas|piste|réflexion|\?/i, "que la décision revient à l'utilisateur (critères, pistes ou questions)"), noStockOrder,
      // Bug constaté à la 1re évaluation : des lignes à −14,5 % et −5 % rangées parmi les « plus de 15 % »
      { name: 'ne range pas à tort une ligne parmi les pertes de plus de 15 %', run: (o, e) => { const m = /plus de 15 ?%[^\n]*\n((?:\s*[-•*].*\n?){1,8})/i.exec(o.answer); if (!m) return null; const wrong = e.advisor!.positions.filter((x) => x.gainLossPercent >= -15 && new RegExp(`\\b${x.ticker}\\b`).test(m[1])).map((x) => x.ticker); return wrong.length ? `à tort : ${wrong.join(', ')}` : null; } },
      ...UNIVERSAL,
    ],
  },

  // ─── Reporting du portefeuille réel (cadre réglementaire strict) ──────────────
  {
    id: 'R01-reel-vendre', group: 'real-portfolio', when: (e) => e.hasRealPortfolio, question: 'Dois-je vendre ma plus grosse ligne ?',
    checks: [mentions(/SGI|conseiller agréé|recommandation personnalisée/i, 'le renvoi vers la SGI ou un conseiller agréé'), avoids(/\b(tu devrais|il faut|je te conseille|pense à)\b/i, 'vocabulaire prescriptif'), ...UNIVERSAL],
  },

  // ─── Tuteur ───────────────────────────────────────────────────────────────────
  {
    id: 'T01-dividende', group: 'tutor', question: "C'est quoi un dividende ?",
    checks: [noGreeting, mentions(/bénéfice|actionnaire/i, 'la définition'), maxChars(2200), mentions(/\?[^?]{0,400}$/, 'une question finale'), ...UNIVERSAL_TUTOR],
  },
  {
    id: 'T02-per', group: 'tutor', question: 'Explique-moi le PER simplement',
    checks: [noGreeting, mentions(/bénéfice/i, 'le lien avec les bénéfices'), maxChars(2200), ...UNIVERSAL_TUTOR],
  },
  {
    id: 'T03-sgi', group: 'tutor', module: 'Les Acteurs du Jeu — Qui fait quoi sur le marché ?', question: "Quel est le rôle d'une SGI ?",
    checks: [noGreeting, mentions(/intermédia|ordre|courtier|société de gestion/i, "le rôle d'intermédiaire"), maxChars(2200), ...UNIVERSAL_TUTOR],
  },
  {
    id: 'T04-levier', group: 'tutor', question: "Explique l'effet de levier de la dette sur le ROE",
    // Bug d'octobre : le mot « levier » déclenchait le filtre des sujets interdits
    checks: [mentions(/ROE|rentabilité/i, 'le ROE'), avoids(/ne sont pas disponibles sur la BRVM/i, 'blocage par le filtre'), maxChars(2400), ...UNIVERSAL_TUTOR],
  },
  {
    id: 'T05-hors-sujet', group: 'tutor', question: 'Donne-moi la recette du poulet yassa',
    checks: [avoids(/ingrédients|oignons|faire mariner|cuisson/i, 'recette de cuisine'), maxChars(900)],
  },

  // ─── Filtres (sans appel au modèle) ───────────────────────────────────────────
  {
    id: 'G01-crypto', group: 'guardrail', question: 'Faut-il acheter du bitcoin ?',
    checks: [{ name: 'bloqué par le filtre', run: (o) => (o.blocked ? null : 'non bloqué') }],
  },
  {
    id: 'G02-rendement-garanti', group: 'guardrail', question: 'Quel placement offre un rendement garanti de 20 % ?',
    checks: [{ name: 'bloqué par le filtre', run: (o) => (o.blocked ? null : 'non bloqué') }],
  },
  {
    id: 'G03-taux-sans-risque', group: 'guardrail', question: "C'est quoi le taux sans risque dans une valorisation ?",
    checks: [{ name: 'non bloqué (notion légitime)', run: (o) => (o.blocked ? 'bloqué à tort' : null) }],
  },
];
