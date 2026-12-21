/**
 * Score SIMBA pour l'analyste — source unique : le calcul officiel du serveur.
 *
 * Avant, le score n'arrivait à SIMBA que par un texte fabriqué dans le navigateur, et
 * seulement quand le chat était ouvert depuis l'onglet « Score SIMBA » : ouvert depuis la vue
 * d'ensemble ou le bouton flottant, SIMBA ignorait la note affichée à l'écran. Ici, la note,
 * ses composantes, sa fiabilité et le bilan de son niveau viennent de computeGScores(), le même
 * calcul que la fiche titre, quelle que soit l'entrée du chat.
 */

import { computeGScores, getTrackRecord, type GScoreRow } from '../services/gscore/gscore.service';
import { fmtDec } from './format';
import { simbaAccess } from './simbaAccess';

const pct = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? 'N/D' : `${v >= 0 ? '+' : ''}${fmtDec(v * 100, digits)} %`;
const ratio = (v: number | null | undefined, digits = 2, unit = '') =>
  v == null || !Number.isFinite(v) ? 'N/D' : `${fmtDec(v, digits)}${unit}`;
const position = (p: number | null) => (p == null ? 'absente (comptée neutre, soit 50)' : `${p}/100`);
const share = (v: number) => `${Math.round(v * 100)} %`;

/** Méthode, niveaux et limites : de quoi expliquer le score si on le demande. */
function methodBlock(): string {
  const t = getTrackRecord() as any;
  const oos = t.outOfSample?.h13;
  return `## MÉTHODE DU SCORE SIMBA (à expliquer seulement si on te le demande ; n'invente aucun détail au-delà)
- Quatre composantes à poids égaux (25 % chacune) :
  · fondamentaux : les six ratios (PER, P/B, ROE, marge nette, rendement du dividende, dette/fonds propres) sont notés sur des grilles fixes calées pour la BRVM puis pondérés (le PER et le ROE pèsent le plus, la dette le moins) ;
  · valorisation : moyenne des notes DCF, DDM et multiples — chacune compare la valeur intrinsèque estimée au cours, relativement à la médiane du marché ;
  · derniers résultats : chiffre d'affaires et résultat net du dernier arrêté publié comparés à la même période de l'an passé, et croissance implicite de l'exercice ;
  · tendance : performance du cours sur 6 mois.
- Chaque composante est ensuite placée parmi les situations observées sur toute la BRVM depuis 3 ans (50 = situation médiane) ; la note finale est le centile de la moyenne des quatre. Note absolue : elle ne dépend pas des autres titres de la semaine. Une composante sans donnée compte pour neutre (50).
- Pour un détail qui n'est pas ici, renvoie vers la page « Score SIMBA » du site (méthode complète et suivi en direct).
- Niveaux : 80 et plus très favorable · 60-79 favorable · 40-59 neutre · 20-39 défavorable · moins de 20 très défavorable.
- Mise au point sur 2019-2023, vérifiée sur 2024-2026 (période non utilisée pour le choix). Horizon de lecture : 3 à 6 mois.${oos ? `
- Bilan 2024-2026 à 3 mois, tous niveaux confondus : ${share(oos.allUpShare)} des titres en hausse.` : ''}
- Limites : ${(t.limits as string[] ?? []).join(' ')}`;
}

/** Formule Gratuite : la note et son niveau seulement ; le détail est dans les formules payantes. */
function noteOnlyBlock(r: GScoreRow, asOf: string, withMethod: boolean): string {
  return `## SCORE SIMBA DE ${r.symbol} (calcul officiel Afribourse du ${asOf}, affiché sur la fiche du titre)
- Note **${r.note}/100**, niveau « ${r.level} ».
- Le détail des quatre composantes n'est pas inclus dans la formule de l'utilisateur. S'il demande pourquoi le titre a cette note, dis en une phrase que le détail est inclus à partir de la formule Investisseur, puis réponds avec les données de marché et les comptes dont tu disposes, sans chiffrer ni deviner les composantes.
${withMethod ? `\n${methodBlock()}` : ''}`;
}

function rowBlock(r: GScoreRow, asOf: string, window: { from: string; to: string }, withRank = true): string {
  const c = r.components;
  const f = c.fondamentaux.ratios;
  const n = c.valorisation.notes;
  const res = c.resultats;
  const lvl = (getTrackRecord() as any).outOfSample?.h13?.levels?.find((l: any) => l.level === r.level);

  const valuationNotes = [n.dcf != null && `DCF ${n.dcf}/100`, n.ddm != null && `DDM ${n.ddm}/100`, n.multiples != null && `multiples ${n.multiples}/100`].filter(Boolean).join(', ');
  const strongest = [...[['fondamentaux', c.fondamentaux.percentile], ['valorisation', c.valorisation.percentile], ['derniers résultats', c.resultats.percentile], ['tendance', c.tendance.percentile]] as [string, number | null][]]
    .filter(([, p]) => p != null)
    .sort((a, b) => (b[1] as number) - (a[1] as number));

  // Publication de résultats plus récente que l'arrêté utilisé par le score (ex. CFAC, nov. 2026 :
  // score sur le 1er semestre 2025 alors que le 1er semestre 2026 est publié) : SIMBA doit le dire.
  const usedYear = Number((res.period ?? '').match(/(\d{4})$/)?.[1] ?? 0);
  const pubTitle = r.reliability.lastPublicationTitle ?? '';
  const pubYear = Number(pubTitle.match(/20\d\d/g)?.pop() ?? 0);
  const staleResults = usedYear > 0 && pubYear > usedYear && /résultat|activit|semestr|trimestr|états financiers|comptes/i.test(pubTitle)
    ? `- Attention : la publication « ${pubTitle} » (${r.reliability.lastPublication}) n'est pas encore intégrée à la composante « derniers résultats », qui porte sur ${res.period}. Le dire si tu expliques cette composante.\n`
    : '';

  return `## SCORE SIMBA DE ${r.symbol} (calcul officiel Afribourse du ${asOf}, affiché sur la fiche du titre)
- Note **${r.note}/100**, niveau « ${r.level} »${withRank ? `, ${r.rank}e sur ${r.universe} titres notés cette semaine` : ''}.
- Sens de la note : meilleure situation que ${r.note} % de celles observées sur toute la BRVM entre ${window.from} et ${window.to}.
- Composantes (poids égaux ; position sur 100, 50 = situation médiane du marché depuis 3 ans) :
  · Fondamentaux ${position(c.fondamentaux.percentile)} — PER ${ratio(f.pe)}, P/B ${ratio(f.pb)}, ROE ${ratio(f.roe, 2, ' %')}, marge nette ${ratio(f.netMargin, 2, ' %')}, rendement du dividende ${ratio(f.dividendYield, 2, ' %')}, dette/fonds propres ${ratio(f.debtToEquity)}${c.fondamentaux.lastYear ? ` (exercice ${c.fondamentaux.lastYear})` : ''}
  · Valorisation ${position(c.valorisation.percentile)}${valuationNotes ? ` — notes ${valuationNotes}` : ''}
  · Derniers résultats ${position(c.resultats.percentile)}${res.period ? ` — ${res.period} : chiffre d'affaires ${pct(res.revenueYoY)}, résultat net ${pct(res.netIncomeYoY)} sur un an${res.impliedRevenueGrowth != null ? `, croissance implicite de l'exercice ${pct(res.impliedRevenueGrowth)}` : ''}` : ''}
  · Tendance ${position(c.tendance.percentile)} — cours ${pct(c.tendance.return6m)} sur 6 mois
${strongest.length >= 2 ? `- Composante la plus favorable : ${strongest[0][0]} ; la moins favorable : ${strongest[strongest.length - 1][0]}.\n` : ''}- Fiabilité : ${r.reliability.warnings.length ? r.reliability.warnings.join(' ; ') : 'aucune alerte'}${r.reliability.lastPublication ? ` ; dernière publication le ${r.reliability.lastPublication} (${r.reliability.lastPublicationTitle})` : ''}.
${staleResults}${lvl ? `- Bilan du niveau « ${r.level} » sur 2024-2026 : à 3 mois, ${share(lvl.upShare)} des titres de ce niveau étaient en hausse et ${share(lvl.beatMedianShare)} ont fait mieux que le titre médian.\n` : ''}`;
}

// Question sur le score : sa méthode et ses limites sont ajoutées (~330 tokens). Sinon, seule la note
// et ses composantes sont fournies (~450 tokens), assez pour une appréciation d'ensemble du titre.
const SCORE_TOPIC = /score|simba|\bnotes?\b|noté|composante|classement|classé|\bniveau|fiabilit|méthode|calcul|\/\s*100|rating|ranking/i;

/** Vrai si la question, ou le dernier échange, porte sur le Score SIMBA. */
export function isScoreQuestion(question: string, history: { role: string; content: string }[] = []): boolean {
  if (SCORE_TOPIC.test(question)) return true;
  // Relance courte (« pourquoi ? », « et la valorisation ? ») après une réponse qui parlait du score
  const lastAnswer = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';
  return question.trim().length <= 60 && /score simba/i.test(lastAnswer);
}

/**
 * Bloc de prompt « Score SIMBA » pour le titre affiché ; `withMethod` y ajoute méthode et limites.
 * Titre non noté cette semaine : on le dit, pour que SIMBA n'invente pas de note.
 */
export async function buildSimbaScoreBlock(ticker: string, withMethod = true): Promise<string> {
  const board = await computeGScores();
  const row = board.rows.find((r) => r.symbol === ticker.toUpperCase());
  const level = simbaAccess().score;
  if (row && level === 'note') return noteOnlyBlock(row, board.asOf, withMethod);
  const head = row
    ? rowBlock(row, board.asOf, board.referenceWindow, level === 'ranking')
    : `## SCORE SIMBA DE ${ticker.toUpperCase()}
- Titre non noté cette semaine (historique de cours trop court ou aucun échange depuis plus de 10 jours) : ne donne pas de note.
`;
  return withMethod ? `${head}\n${methodBlock()}` : head;
}

/** Résultat de l'outil getSimbaScore : un ou plusieurs titres, ou le classement. */
export async function getSimbaScoreTool(args: { symbols?: string[]; ranking?: 'top' | 'bottom'; limit?: number; sector?: string }) {
  const board = await computeGScores();
  const access = simbaAccess().score;
  if (access !== 'ranking' && !args.symbols?.length) {
    return { error: 'Le classement des titres par Score SIMBA est inclus dans la formule Pro. Dis-le à l’utilisateur, sans donner de classement.' };
  }
  const compact = (r: GScoreRow) => access === 'note' ? {
    symbol: r.symbol, name: r.name, sector: r.sector, note: r.note, level: r.level,
    detail: 'composantes incluses à partir de la formule Investisseur : ne pas les chiffrer',
  } : ({
    symbol: r.symbol,
    name: r.name,
    sector: r.sector,
    note: r.note,
    level: r.level,
    ...(access === 'ranking' ? { rank: `${r.rank}/${r.universe}` } : {}),
    components: {
      fondamentaux: r.components.fondamentaux.percentile,
      valorisation: r.components.valorisation.percentile,
      derniers_resultats: r.components.resultats.percentile,
      tendance: r.components.tendance.percentile,
    },
    warnings: r.reliability.warnings,
  });

  if (args.symbols?.length) {
    return {
      as_of: board.asOf,
      scores: args.symbols.slice(0, 10).map((s) => {
        const row = board.rows.find((r) => r.symbol === s.toUpperCase());
        return row ? compact(row) : { symbol: s.toUpperCase(), error: 'Titre non noté cette semaine (ou introuvable).' };
      }),
    };
  }

  const limit = Math.min(Math.max(args.limit ?? 5, 1), 10);
  const pool = args.sector
    ? board.rows.filter((r) => (r.sector ?? '').toLowerCase().includes(args.sector!.toLowerCase()))
    : board.rows;
  const ordered = args.ranking === 'bottom' ? [...pool].reverse() : pool; // board.rows est trié du meilleur au moins bon
  return { as_of: board.asOf, universe: board.universe, ranking: args.ranking ?? 'top', scores: ordered.slice(0, limit).map(compact) };
}
