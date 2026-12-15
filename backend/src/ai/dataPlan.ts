/**
 * Plan de données de SIMBA : ce qu'il faut charger, et quels outils proposer, pour UNE question.
 *
 * Chaque bloc préchargé alourdit le prompt ; chaque outil proposé est renvoyé au modèle à chaque
 * tour et l'invite à consulter des données (un aller-retour de plus : le prompt entier renvoyé,
 * 1 à 3 s d'attente). Ici, une lecture de la question — sans appel au modèle, en moins d'une
 * milliseconde — décide :
 *   - conversation (merci, ok, bonjour…) : ni données ni outils ;
 *   - question sur le titre affiché : seuls les blocs utiles sont préchargés (fiche, secteur,
 *     score, cours, liquidité, comptes, profil, situation de l'utilisateur), sans outil ;
 *   - autre titre, classement, marché : les outils correspondants, et eux seuls ;
 *   - question de cours (« c'est quoi le PER ? ») : pas d'outil.
 * En cas de doute, on revient au comportement complet (fiche + tous les outils) : une question
 * mal classée coûte quelques tokens, jamais une réponse privée de données.
 *
 * Module pur (aucun accès base) : le catalogue des titres est fourni par stockCatalog.ts.
 */

import type { AnalystToolName } from './analystTools';
import type { PricePeriod } from './marketData';

export type PreloadTopic = 'fiche' | 'secteur' | 'score' | 'prix' | 'liquidite' | 'comptes' | 'profil' | 'portefeuille';

export interface CatalogEntry {
  symbol: string;
  /** Formes normalisées qui désignent ce titre : symbole, nom, noms usuels */
  keys: string[];
  /** Nom officiel, rappelé au modèle quand le titre est cité (« Orange CI » = ORAC, pas SNTS) */
  name?: string;
}

export interface PlanContext {
  /** Titre affiché (fiche titre) ; null pour le chat général ou le conseiller */
  ticker: string | null;
  surface: 'analyst' | 'portfolio';
  catalog: CatalogEntry[];
}

export interface DataPlan {
  mode: 'conversation' | 'data';
  preload: PreloadTopic[];
  /** Méthode du Score SIMBA (≈ 330 tokens) : seulement si la question porte dessus */
  scoreMethod: boolean;
  /** Versions courtes des blocs cours / liquidité (appréciation d'ensemble) */
  compact: { prix: boolean; liquidite: boolean };
  /** Période de cours à détailler (série de cours) */
  pricePeriod: PricePeriod | null;
  tools: AnalystToolName[];
  /** Titres cités autres que le titre affiché */
  otherStocks: string[];
  /** Blocs préchargés pour chacun des titres cités (deux au plus), comme pour le titre affiché */
  otherPreload: PreloadTopic[];
  /** Règles appliquées (journal, jeu d'évaluation) */
  reasons: string[];
}

export const ALL_TOOLS: AnalystToolName[] = [
  'getStockData', 'getPriceHistory', 'getLiquidity', 'compareStocks', 'getSectorBenchmark',
  'getTopPerformers', 'getSimbaScore', 'getFinancialHistory', 'screenFundamentals',
];

// ─── Normalisation ────────────────────────────────────────────────────────────

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/[«»"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Catalogue des titres (noms usuels) ───────────────────────────────────────

const COUNTRY_WORDS = /\b(cote d'ivoire|cote divoire|ci|benin|burkina faso|burkina|bf|mali|niger|senegal|togo|tg|abidjan)\b/g;
const GENERIC_NAME_WORDS = new Set([
  'societe', 'generale', 'banque', 'bank', 'africa', 'afrique', 'africaine', 'international', 'internationale',
  'industrielle', 'industries', 'nationale', 'compagnie', 'group', 'groupe', 'holding', 'total', 'services', 'energie',
  'energy', 'motors', 'commerce',
]);
const TRAILING_STOP = /\s+(du|de|des|la|le|les|pour|et)$/;

// Noms usuels absents du nom officiel
const ALIASES: Record<string, string[]> = {
  SGBC: ['societe generale', 'sgci'],
  SIBC: ['sib'],
  SDSC: ['agl', 'bollore'],
  SIVC: ['air liquide'],
  TTLC: ['total ci', 'totalenergies', 'total energies', "total cote d'ivoire"],
  TTLS: ['total senegal', 'totalenergies senegal'],
  PALC: ['palm ci'],
  NEIC: ['nei-ceda', 'neiceda'],
  BICB: ['biic'],
  BOAB: ['boa'], BOABF: ['boa'], BOAC: ['boa'], BOAM: ['boa'], BOAN: ['boa'], BOAS: ['boa'],
  ETIT: ['ecobank transnational'],
  ORAC: ['orange ci', "orange cote d'ivoire"],
  SHEC: ['shell'],
};

/** Catalogue des noms à reconnaître dans les questions, à partir des titres cotés. */
export function buildCatalog(stocks: { symbol: string; company_name: string }[]): CatalogEntry[] {
  return stocks.map((s) => {
    const keys = new Set<string>([s.symbol.toLowerCase()]);
    let core = normalizeText(s.company_name).replace(COUNTRY_WORDS, ' ').replace(/\s+/g, ' ').trim();
    while (TRAILING_STOP.test(core)) core = core.replace(TRAILING_STOP, '');
    if (core.length >= 3 && !GENERIC_NAME_WORDS.has(core)) keys.add(core);
    const first = core.split(' ')[0];
    if (first && first.length >= 4 && !GENERIC_NAME_WORDS.has(first)) keys.add(first);
    for (const a of ALIASES[s.symbol] ?? []) keys.add(a);
    return { symbol: s.symbol, keys: [...keys], name: s.company_name };
  });
}

const wordRe = (key: string) => new RegExp(`(^|[^a-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
const patternCache = new WeakMap<CatalogEntry, RegExp[]>();
const patternsOf = (e: CatalogEntry) => {
  let p = patternCache.get(e);
  if (!p) { p = e.keys.map(wordRe); patternCache.set(e, p); }
  return p;
};

// Sigles courants écrits en majuscules qui ne sont pas des titres
const NOT_TICKERS = new Set([
  'BRVM', 'UEMOA', 'CEDEAO', 'FCFA', 'CFA', 'XOF', 'EUR', 'USD', 'SGI', 'PER', 'ROE', 'ROA', 'BPA', 'EPS', 'PNB', 'DCF', 'DDM',
  'OPCVM', 'FCP', 'SICAV', 'IPO', 'OPA', 'OPV', 'OPE', 'SIMBA', 'PDF', 'ETF', 'EBITDA', 'EBE', 'CAGR', 'TCAM', 'RSI', 'MACD',
  'YTD', 'PIB', 'BCEAO', 'AMF', 'CREPMG', 'DPS', 'TVA', 'BVMAC', 'MM50', 'MM200', 'SWOT', 'PDG', 'TOP', 'MERCI', 'STP',
]);

// ─── Lecture de la question ───────────────────────────────────────────────────

// Indicateurs de marché de la fiche (cours, capitalisation, multiples, dividende)
const MARKET_SHEET = /\b(per|pe|p\/e|p ?\/ ?b|pbr|price.to.book|bpa|eps|benefice par action|capitalisation|capi|dividendes?|rendement|coupon|distribu\w*|payout|cours (actuel|du jour|aujourd'hui)|quel est (le |son )?cours|a combien (cote|est)|cote-t-il|prix (de l'action|actuel|du titre)|combien (coute|vaut)|ratios?|multiples?)\b/;
// Postes des comptes : fiche (dernier exercice) ou historique des comptes s'il est demandé
const ACCOUNTS = /\b(chiffre d'affaires|\bca\b|resultats?( net)?|\brn\b|benefices?|pertes?|ebitda|ebe|marges?|roe|roa|rentab\w*|dettes?|endettement|gearing|levier|fonds propres|capitaux propres|valeur comptable|actif net|cash[- ]?flow|flux de tresorerie|tresorerie|pnb|produit net bancaire|charges|couts?)\b/;
const SECTOR = /\b(secteurs?|sectoriel\w*|mediane|concurren\w*|pairs|homologues|comparables?|du meme secteur|autres (banques|valeurs|titres|societes|entreprises|operateurs|telecoms?))\b/;
const PEERS_LIST = /\b(concurren\w*|pairs|homologues|autres (banques|valeurs|titres|societes|entreprises|operateurs)|lesquel\w*|liste)\b/;
const SCORE = /\b(score|notes?|notee?s?|composantes?|rating)\b|\/ ?100\b/;
const SCORE_METHOD = /\b(methode|calcul\w*|pondera\w*|ponder\w*|poids|construit|etabli|obtenu|elabore|fonctionne|fiabilit\w*|fiable|limites?|backtest|track.record)\b/;
// Mots propres au cours ; les mots génériques (évolution, performance…) ne comptent pour le cours
// que sans poste comptable (« évolution du CA » = comptes) ou avec un nom comme « cours » / « action »
const PRICE_GENERIC = /\b(evolu\w*|historique|performances?|perf|variations?|tendances?)\b/;
const PRICE = /\b(plus (haut|bas)|52 semaines|sommets?|records?|creux|ytd|depuis (le debut|janvier|le 1er janvier|son introduction|sa cotation|l'introduction)|cette annee|volatil\w*|drawdown|moyennes? mobiles?|mm ?50|mm ?200|rsi|techniques?|graphiques?|courbes?|supports?|resistances?|momentum|trajectoire|composite|indices?|surperform\w*|sous-?perform\w*|battu le marche|(par rapport|compare|face) (au|a l'indice|a la) (marche|brvm|composite)|que le marche|il y a (\d+|un|une|deux|trois|cinq|dix) (ans?|annees?|mois|semaines?))\b/;
const MOVEMENT = /\b(hausses?|baisses?|monte\w*|grimpe\w*|chute\w*|recul\w*|progress\w*|degringol\w*|envol\w*|plonge\w*|rebond\w*|gagne|perdu|pris|rapporte)\b/;
const YEAR = /\b20[12]\d\b/;
const PRICE_NOUN = /\b(cours|action|titre|valeur boursiere|prix|bourse)\b/;
const PERIOD_PHRASE = /\bsur (les? )?(\d+|un|une|deux|trois|quatre|cinq|six|dix|douze) (derniers? |dernieres? )?(ans?|annees?|mois|semaines?|exercices?)\b/;
const LIQUIDITY = /\b(liquidite|liquides?|illiquides?|volumes?|echang\w*|nombre de transactions|se (vend|negocie|traite|revend)|facile\w* (a |de )?(vendre|acheter|revendre|sortir|ceder|trouver)|acheteurs?|vendeurs?|contreparties?|carnet|rotation|turnover|seances? sans|flottant|suspendu\w*|suspension)\b/;
const ACCOUNTS_HISTORY = /\b(dernieres annees|annees? precedentes?|historique (financier|des resultats|des comptes|du ca|du chiffre|des benefices)|croissances?|resultats? (annuels?|semestriels?|trimestriels?|du (premier|1er|second|2e|troisieme|3e) (trimestre|semestre))|derniers resultats|exercices?|trimestr\w*|semestr\w*|9 mois|neuf mois|[ts][1-4]|comptes|etats financiers|publications?|cagr|tcam)\b/;
const PROFILE = /\b(que fait|activites?|metiers?|c'est quoi (cette|ce|la|le) (entreprise|societe|boite|titre|valeur|groupe)|qui est (cette|ce|la|le) (entreprise|societe|groupe)|qui (dirige|est derriere)|filiales?|actionna\w*|maison mere|histoire|produits?(?! net)|implant\w*|fonde\w*|creation|description|siege|dirigeants?|pdg|directeur general|employes|effectifs?)\b/;
const OVERVIEW = /\b(presente[- ]?(moi|nous)?|presentation|vue d'ensemble|que sais-tu|tout savoir|en bref)\b/;
const USER = /\b(je|j|moi|mon|ma|mes|nous|notre|nos)\b|\b(possede\w*|detien\w*|portefeuille|positions?|pru|plus-?values?|moins-?values?|liquidites|horizon|mon profil)\b/;
const VALUATION = /\b(valoris\w*|sous-?evalu\w*|sur-?evalu\w*|surcote|decote|prime|cher|chere|bon marche|juste prix|valeur intrinseque|dcf|ddm|potentiel de hausse|objectif de cours)\b/;
const APPRAISAL = /\b(avis|analys\w*|que pens\w*|qu'en pens\w*|penses-tu|pense-tu|bon (titre|placement|investissement|choix|moment|plan)|bonne (action|valeur|affaire|opportunite)|interessant\w*|attracti\w*|opportunit\w*|vaut (le coup|la peine)|perspectives?|potentiel|avenir|points? (forts?|faibles?)|forces?|faiblesses?|atouts?|swot|these|synthese|resume|diagnostic|bilan|parle[- ]moi|dis[- ]m'en|dis-moi tout|que retenir|solide|robuste|sain|fiable|qualite)\b/;
const RISK = /\b(risques?|risque\w*|dangers?|pieges?|inquiet\w*|prudence|menaces?|vulnerab\w*)\b/;
const DECISION = /\b(faut-il|dois-je|devrais-je|puis-je|acheter|achete|vendre|vends|investir|placer|renforcer|alleger|conserver|garder|entrer|sortir|revendre|prendre (mes|des) benefices)\b/;
const RANKING = /\b(quel(le)?s (sont (les )?|seraient (les )?)?(titres?|valeurs?|actions?|entreprises?|societes?|banques?|secteurs?|boites?)|quel(le)? (est (le |la )?)?(titre|valeur|action|entreprise|societe|banque|secteur) (le|la|les|qui|a|ont|offre)|lesquel(le)?s|classement|class(e|er|ez)|palmares|top ?\d+|top (cinq|dix|trois)|(meilleur(e)?s|pires|plus gros|plus grandes?) (titres?|valeurs?|actions?|entreprises?|societes?|banques?|performances?|performeurs?|rendements?|dividendes?|notes?|scores?|capitalisations?)|toutes les (valeurs|actions|societes|entreprises|banques)|tous les titres|ensemble (du|des) (marche|titres|valeurs))\b/;
const MARKET = /\b(le marche|du marche|au marche|sur le marche|la bourse|la brvm|de la brvm|sur la brvm|brvm composite|composite|brvm ?30|brvm prestige|indices?|ensemble de la cote)\b/;
const CONCEPT = /^(c'est quoi|qu'est-ce que|qu'est ce que|que (signifie|veut dire|represente)|definition|defini(r|s|t)|explique[- ]?(moi)?|comment (fonctionne|marche|se calcule|calcule-t-on|on calcule|interpreter|interprete-t-on|lire|lit-on)|a quoi (sert|servent)|quelle (est la )?difference|pourquoi (un|une|le|la|les|des) )/;
const STOCK_REF = /\b(ce titre|cette action|cette valeur|cette entreprise|cette societe|ce groupe|son|sa|ses|le titre|l'action)\b/;
const SERIES = /\b(evolu\w*|historique|trajectoire|courbe|graphique|mois par mois|annee par annee|chaque (mois|annee|trimestre)|detail\w*|tableau|chronolog\w*)\b/;
const PRECISE_DATE = /\b(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|depuis le \d+)\b|\bentre .+ et /;

/**
 * Date hors des blocs préchargés (5 dernières années civiles, 5 derniers exercices, périodes
 * standard) : un mois précis, « depuis le 12 », « entre … et … », ou une année plus ancienne.
 */
export function needsDateTool(raw: string, now = new Date()): boolean {
  const q = normalizeText(raw);
  if (PRECISE_DATE.test(q)) return true;
  const oldest = now.getUTCFullYear() - 5;
  return (q.match(/\b(19|20)\d\d\b/g) ?? []).some((y) => Number(y) < oldest);
}
const LONG_HORIZON = /\b((6|7|8|9|10|11|12|15|20|dix|douze|quinze|vingt) (ans|annees|exercices)|depuis (son introduction|sa cotation|l'introduction|toujours|le debut de (sa|son) (cotation|historique)))\b/;

const SMALL_TALK_WORDS = new Set([
  'merci', 'beaucoup', 'bien', 'tres', 'ok', 'okay', "d'accord", 'daccord', 'dac', 'parfait', 'super', 'genial', 'top', 'cool',
  'recu', 'compris', 'je', 'vois', 'ah', 'oh', 'simba', 'bonjour', 'bonsoir', 'salut', 'hello', 'coucou', 'bonne', 'journee',
  'soiree', 'au', 'revoir', 'bye', 'thanks', 'thank', 'you', 'great', 'nice', "c'est", 'clair', 'entendu', 'nickel',
  'excellent', 'bravo', 'yes', 'oui', 'non', 'vas-y', 'go', 'volontiers', 'avec', 'plaisir', 'veux', 'ca', 'marche', 'sans',
  'souci', 'pas', 'besoin', 'bon', 'allez', 'stp', 'carrement', 'evidemment', 'bien sur', 'sur', 'a', 'plus', 'tard', 'demain',
]);
const ACCEPT = /^(oui|ok|okay|d'accord|vas-y|go|volontiers|je veux bien|avec plaisir|yes|bien sur|carrement|allez|pourquoi pas|ca marche|parfait|stp|s'il te plait)\b/;
const FOLLOW_UP = /^(et|mais|pourquoi|comment ca|c'est-a-dire|donc|alors|ok et|du coup|par contre|aussi|egalement|plus de details|detaille|developpe|precise|explique|continue|encore|idem|meme question|pareil|sinon)\b/;

interface Reading {
  topics: Set<PreloadTopic>;
  /** Cours / liquidité demandés explicitement (sinon versions courtes) */
  explicitPrice: boolean;
  explicitLiquidity: boolean;
  scoreMethod: boolean;
  otherStocks: Set<string>;
  unknownTickers: boolean;
  ranking: boolean;
  market: boolean;
  concept: boolean;
  series: boolean;
  dateHint: boolean;
  longHorizon: boolean;
  peers: boolean;
  reasons: string[];
}

function read(raw: string, ctx: PlanContext): Reading {
  const q = normalizeText(raw);
  const r: Reading = {
    topics: new Set(), explicitPrice: false, explicitLiquidity: false, scoreMethod: false, otherStocks: new Set(),
    unknownTickers: false, ranking: false, market: false, concept: false, series: false, dateHint: false,
    longHorizon: false, peers: false, reasons: [],
  };
  const add = (label: string, ...topics: PreloadTopic[]) => { topics.forEach((t) => r.topics.add(t)); r.reasons.push(label); };

  const accounts = ACCOUNTS.test(q);
  const priceNoun = PRICE_NOUN.test(q);
  const accountsHistory = ACCOUNTS_HISTORY.test(q) || (accounts && (PERIOD_PHRASE.test(q) || YEAR.test(q)));
  const priceWords = PRICE.test(q)
    || ((PRICE_GENERIC.test(q) || MOVEMENT.test(q) || PERIOD_PHRASE.test(q) || YEAR.test(q)) && (!accounts || priceNoun) && !(ACCOUNTS_HISTORY.test(q) && !priceNoun));

  if (MARKET_SHEET.test(q)) add('fiche', 'fiche');
  if (accounts) add(accountsHistory ? 'comptes' : 'fiche (comptes)', accountsHistory ? 'comptes' : 'fiche');
  else if (accountsHistory) add('comptes', 'comptes');
  if (SECTOR.test(q)) add('secteur', 'secteur');
  if (SCORE.test(q)) { add('score', 'score'); r.scoreMethod = SCORE_METHOD.test(q); }
  if (priceWords) { add('cours', 'prix'); r.explicitPrice = true; }
  if (LIQUIDITY.test(q)) { add('liquidité', 'liquidite'); r.explicitLiquidity = true; }
  if (PROFILE.test(q)) add('profil', 'profil');
  if (OVERVIEW.test(q)) add('présentation', 'profil', 'fiche');
  if (USER.test(q)) add('utilisateur', 'portefeuille');
  if (VALUATION.test(q)) add('valorisation', 'fiche', 'secteur', 'score');
  if (APPRAISAL.test(q)) add('appréciation', 'fiche', 'secteur', 'score', 'prix', 'liquidite');
  if (RISK.test(q)) add('risques', 'fiche', 'secteur', 'score', 'prix', 'liquidite');
  if (DECISION.test(q)) add('décision', 'fiche', 'score', 'prix', 'liquidite', 'portefeuille');

  // Titres cités (symbole ou nom), hors titre affiché
  for (const e of ctx.catalog) {
    if (e.symbol === ctx.ticker) continue;
    if (patternsOf(e).some((p) => p.test(q))) r.otherStocks.add(e.symbol);
  }
  // Sigle en majuscules inconnu du catalogue (« le PER de ZZZZ ») : peut-être un titre, à vérifier par outil
  const known = new Set(ctx.catalog.map((e) => e.symbol));
  r.unknownTickers = (raw.match(/\b[A-Z]{4,5}\b/g) ?? []).some((w) => !NOT_TICKERS.has(w) && w !== ctx.ticker && !known.has(w));
  if (r.otherStocks.size) r.reasons.push(`autres titres : ${[...r.otherStocks].join(', ')}`);
  if (r.unknownTickers) r.reasons.push('sigle inconnu');

  r.ranking = RANKING.test(q);
  r.market = MARKET.test(q);
  r.concept = CONCEPT.test(q) && !STOCK_REF.test(q) && !r.otherStocks.size;
  r.series = SERIES.test(q);
  r.dateHint = needsDateTool(raw);
  r.longHorizon = LONG_HORIZON.test(q);
  r.peers = PEERS_LIST.test(q);
  if (r.ranking) r.reasons.push('classement');
  if (r.market) r.reasons.push('marché');
  if (r.concept) r.reasons.push('notion');
  return r;
}

const isEmpty = (r: Reading) => !r.topics.size && !r.otherStocks.size && !r.unknownTickers && !r.ranking && !r.market;

/** Période de cours citée dans la question (pour la série détaillée). */
export function detectPricePeriod(raw: string, now = new Date()): PricePeriod | null {
  const q = normalizeText(raw);
  if (/\b(depuis (son introduction|sa cotation|l'introduction|toujours|le debut de (sa|son) (cotation|historique))|(10|dix|15|quinze|20|vingt) ans)\b/.test(q)) return 'MAX';
  if (/\b(5|cinq) (ans|annees)\b/.test(q)) return '5Y';
  if (/\b(3|trois) (ans|annees)\b/.test(q)) return '3Y';
  if (/\b(1|un|une) an(nee)?\b|\b12 (derniers )?mois\b|\bdouze mois\b|52 semaines/.test(q)) return '1Y';
  if (new RegExp(`\\b(depuis (le debut de l'annee|janvier|le 1er janvier|le premier janvier)|cette annee|ytd|en ${now.getUTCFullYear()})\\b`).test(q)) return 'YTD';
  if (/\b(6|six) mois\b|\bsemestre\b/.test(q)) return '6M';
  if (/\b(3|trois) (derniers )?mois\b|\btrimestre\b/.test(q)) return '3M';
  if (/\b(1|un) mois\b|\bce mois\b|\b30 jours\b|\b4 semaines\b/.test(q)) return '1M';
  if (/\bsemaine\b|\b7 jours\b|\bhebdo/.test(q)) return '1W';
  return null;
}

/** Dernière proposition de SIMBA (« Veux-tu que je compare… ? »), pour comprendre un « oui ». */
function lastOffer(answer: string): string | null {
  const body = answer.replace(/_?(analyse informative|informational analysis|analyse [ée]ducative)[^\n]*$/i, '');
  const questions = body.slice(-400).match(/[^.!?\n]*\?/g);
  return questions?.length ? questions.slice(-2).join(' ') : null;
}

// ─── Plan ─────────────────────────────────────────────────────────────────────

const TOPIC_TOOLS: Record<PreloadTopic, AnalystToolName[]> = {
  fiche: ['getStockData', 'compareStocks'],
  secteur: ['getSectorBenchmark', 'compareStocks'],
  score: ['getSimbaScore'],
  prix: ['getPriceHistory'],
  liquidite: ['getLiquidity'],
  comptes: ['getFinancialHistory', 'screenFundamentals'],
  profil: ['getStockData'],
  portefeuille: [],
};

const RANKING_TOOLS: Partial<Record<PreloadTopic, AnalystToolName[]>> = {
  prix: ['getTopPerformers'],
  liquidite: ['getLiquidity'],
  comptes: ['screenFundamentals'],
  fiche: ['screenFundamentals', 'compareStocks'],
  secteur: ['screenFundamentals'],
  score: ['getSimbaScore'],
};

const PORTFOLIO_STOCK_WORDS = /\b(titres?|actions?|valeurs?|lignes?|societes?|entreprises?|positions?)\b/;

/** Blocs qu'on précharge aussi pour un titre cité (les autres sujets passent par les outils) */
const OTHER_PRELOAD: PreloadTopic[] = ['fiche', 'prix', 'liquidite', 'comptes'];

/** Ancien comportement (route non diffusée, question inconnue) : tout charger, tout proposer. */
export function fullPlan(reason = 'plan complet'): DataPlan {
  return {
    mode: 'data', preload: ['fiche', 'secteur', 'score', 'portefeuille'], scoreMethod: true,
    compact: { prix: true, liquidite: true }, pricePeriod: null, tools: [...ALL_TOOLS], otherStocks: [], otherPreload: [], reasons: [reason],
  };
}

export function planData(
  question: string,
  history: { role: string; content: string }[],
  ctx: PlanContext,
): DataPlan {
  const q = normalizeText(question);
  const lastUser = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lastAnswer = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';

  // 1. Conversation : remerciement, accord, salutation — sauf « oui » à une proposition de SIMBA
  const words = q.replace(/[^a-z0-9' -]/g, ' ').split(/\s+/).filter(Boolean);
  const smallTalk = words.length > 0 && words.length <= 8 && words.every((w) => SMALL_TALK_WORDS.has(w));
  const offer = smallTalk && ACCEPT.test(q) ? lastOffer(lastAnswer) : null;
  if (smallTalk && !offer) {
    return {
      mode: 'conversation', preload: [], scoreMethod: false, compact: { prix: true, liquidite: true },
      pricePeriod: null, tools: [], otherStocks: [], otherPreload: [], reasons: ['conversation'],
    };
  }

  // 2. Lecture de la question ; une relance courte (« et le dividende ? », « pourquoi ? », « oui »)
  //    reprend le sujet ou les titres de la question précédente.
  const readText = offer ? `${lastUser} ${offer}` : question;
  let r = read(readText, ctx);
  let followUp = false;
  if (offer) r.reasons.unshift('accord à une proposition');
  else if (lastUser && q.length <= 80 && (FOLLOW_UP.test(q) || isEmpty(r))) {
    followUp = true;
    const prev = read(lastUser, ctx);
    if (!r.topics.size) { prev.topics.forEach((t) => r.topics.add(t)); r.explicitPrice ||= prev.explicitPrice; r.explicitLiquidity ||= prev.explicitLiquidity; r.scoreMethod ||= prev.scoreMethod; }
    prev.otherStocks.forEach((s) => r.otherStocks.add(s));
    if (isEmpty(r) || !r.topics.size) { r.ranking ||= prev.ranking; r.market ||= prev.market; }
    r.unknownTickers ||= prev.unknownTickers;
    r.reasons.push('relance de la question précédente');
  }

  const tools = new Set<AnalystToolName>();
  const addTools = (list: readonly AnalystToolName[]) => list.forEach((t) => tools.add(t));
  const topics = [...r.topics];
  const others = r.otherStocks.size > 0 || r.unknownTickers;

  // 3. Conseiller portefeuille : le portefeuille est déjà dans le prompt ; outils seulement pour des
  //    données de marché sur des titres (« le PER de SAFC », « mes titres sont-ils liquides ? »)
  if (ctx.surface === 'portfolio') {
    const stockTopics = topics.filter((t) => t !== 'portefeuille');
    const needsMarketData = others || r.ranking || r.market || (stockTopics.length > 0 && PORTFOLIO_STOCK_WORDS.test(q));
    if (needsMarketData) {
      addTools(['getStockData', 'compareStocks']);
      stockTopics.forEach((t) => addTools(TOPIC_TOOLS[t]));
      if (r.ranking) stockTopics.forEach((t) => addTools(RANKING_TOOLS[t] ?? []));
      if (r.market) addTools(['getPriceHistory', 'getTopPerformers']);
    }
    return {
      mode: 'data', preload: [], scoreMethod: false, compact: { prix: true, liquidite: true }, pricePeriod: null,
      tools: ALL_TOOLS.filter((t) => tools.has(t)), otherStocks: [...r.otherStocks], otherPreload: [],
      reasons: [...r.reasons, needsMarketData ? 'données de marché' : 'portefeuille seul'],
    };
  }

  // 4. Analyste : blocs du titre affiché
  let preload = new Set<PreloadTopic>(ctx.ticker ? topics : []);
  if (ctx.ticker && !r.topics.size && !others && !r.ranking && !r.market && !r.concept) {
    // Question de données sans sujet reconnu : fiche + tous les outils (filet de sécurité)
    preload = new Set(['fiche']);
    addTools(ALL_TOOLS);
    r.reasons.push('sujet non reconnu : fiche + tous les outils');
  }
  // Classement ou autre titre seul : inutile de charger les blocs du titre affiché pour ces sujets-là
  if (ctx.ticker && (r.ranking || others) && !STOCK_REF.test(q) && !new RegExp(`\\b${ctx.ticker.toLowerCase()}\\b`).test(q)) {
    preload.delete('secteur'); preload.delete('comptes'); preload.delete('liquidite'); preload.delete('prix');
  }

  // Titre cité (deux au plus, hors classement) : ses blocs utiles sont préchargés comme ceux du titre
  // affiché — réponse en un seul appel, sans risque de confondre les symboles (« Orange CI » ≠ SNTS)
  const otherPreload = r.otherStocks.size >= 1 && r.otherStocks.size <= 2 && !r.ranking
    ? topics.filter((t) => OTHER_PRELOAD.includes(t)) : [];
  if (otherPreload.length) r.reasons.push(`préchargé pour ${[...r.otherStocks].join(', ')}`);

  // 5. Outils : seulement si la question sort de ce qui est préchargé
  if (others) {
    // Un sigle inconnu n'a rien de préchargé : il lui faut les outils de chaque sujet
    const covered = new Set<PreloadTopic>(r.unknownTickers ? [] : otherPreload);
    const uncovered = topics.filter((t) => !covered.has(t) && t !== 'portefeuille');
    if (!covered.size || uncovered.length) addTools(['getStockData', 'compareStocks']);
    uncovered.forEach((t) => addTools(TOPIC_TOOLS[t]));
    // Au-delà des blocs préchargés : autre période de cours, historique des comptes plus long
    if (covered.has('prix') && (r.dateHint || r.longHorizon)) addTools(['getPriceHistory']);
    if (covered.has('comptes') && (r.dateHint || r.longHorizon)) addTools(['getFinancialHistory']);
  }
  if (r.ranking) {
    const ranked = topics.flatMap((t) => RANKING_TOOLS[t] ?? []);
    addTools(ranked.length ? ranked : ALL_TOOLS);
  }
  // « de la BRVM » dans un classement délimite seulement l'univers : pas d'outils de marché en plus
  if (r.market && !r.ranking && !(ctx.ticker && r.topics.has('prix'))) addTools(['getPriceHistory', 'getTopPerformers', 'getLiquidity']);
  if (ctx.ticker) {
    // Au-delà des blocs préchargés : autre période de cours, historique des comptes plus long, liste des pairs
    if (r.topics.has('prix') && (r.dateHint || r.longHorizon)) addTools(['getPriceHistory']);
    if (r.topics.has('comptes') && (r.longHorizon || r.dateHint)) addTools(['getFinancialHistory']);
    if (r.topics.has('secteur') && r.peers) addTools(['screenFundamentals', 'compareStocks']);
  } else if (!r.concept && !tools.size && !otherPreload.length) {
    // Chat général sans titre affiché : la question vise forcément des données à consulter
    addTools(ALL_TOOLS);
    r.reasons.push('sans titre affiché : tous les outils');
  }

  const pricePreloaded = preload.has('prix') || otherPreload.includes('prix');
  // Période : celle de la question, sinon celle de la proposition acceptée ou de la question relancée
  const period = pricePreloaded ? detectPricePeriod(readText) ?? (followUp ? detectPricePeriod(lastUser) : null) : null;
  return {
    mode: 'data',
    preload: (['fiche', 'secteur', 'score', 'prix', 'liquidite', 'comptes', 'profil', 'portefeuille'] as PreloadTopic[]).filter((t) => preload.has(t)),
    scoreMethod: preload.has('score') && r.scoreMethod,
    compact: { prix: !r.explicitPrice, liquidite: !r.explicitLiquidity },
    // Série de cours seulement si l'évolution est demandée (ou depuis l'introduction : absente du résumé)
    pricePeriod: pricePreloaded && (period === 'MAX' || (r.series && r.explicitPrice)) ? period ?? '1Y' : null,
    tools: ALL_TOOLS.filter((t) => tools.has(t)),
    otherStocks: [...r.otherStocks],
    otherPreload,
    reasons: r.reasons.length ? r.reasons : ['aucune règle'],
  };
}

/** Résumé d'une ligne pour le journal et le jeu d'évaluation. */
export function describePlan(p: DataPlan): string {
  if (p.mode === 'conversation') return 'conversation : ni données ni outils';
  const pre = p.preload.map((t) => (t === 'prix' && p.compact.prix ? 'prix (court)' : t === 'liquidite' && p.compact.liquidite ? 'liquidité (courte)' : t === 'score' && p.scoreMethod ? 'score + méthode' : t));
  const others = p.otherPreload.length ? ` · ${p.otherStocks.join(', ')} : ${p.otherPreload.join(', ')}` : '';
  return `préchargé : ${pre.join(', ') || 'rien'}${others}${p.pricePeriod ? ` [série ${p.pricePeriod}]` : ''} · outils : ${p.tools.length === ALL_TOOLS.length ? 'tous' : p.tools.join(', ') || 'aucun'}`;
}
