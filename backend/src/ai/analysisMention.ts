/**
 * Mention unique en bas des analyses SIMBA : Analyste, Conseiller, Reporting du portefeuille réel
 * et carte « Analyse par SIMBA » de la fiche titre. Aucune autre mise en garde n'est ajoutée
 * (ni rappel des risques, ni invitation au simulateur).
 */
export const ANALYSIS_MENTION = '_Analyse informative — pas un conseil en investissement réglementé._';
/** La même, pour une réponse entièrement rédigée en anglais */
export const ANALYSIS_MENTION_EN = '_Informational analysis — not regulated investment advice._';

// Lignes de fin que le modèle ajoutait d'office à la carte : rappel des risques, invitation au
// simulateur, mises en garde, ancienne mention.
const CLOSING_LINE = /simulateur|conseil en investissement|pas un conseil|ne constitue\w* (pas|ni) (un |une )?(conseil|recommandation)|investi\w* comporte (des|un) risques?|perte (du|en) capital|analyse (informative|[ée]ducative|et [ée]ducation)|informational analysis|^\W*rappel\b|⚠/i;
// Question adressée au lecteur (« Souhaitez-vous tester… ? ») : la carte n'est pas une conversation
const ENDS_WITH_QUESTION = /\?[^\p{L}\p{N}]*$/u;
const ADDRESSES_READER = /(?<!\p{L})(vous|votre|vos|tu|te|ton|ta|tes)(?!\p{L})|souhait/iu;
// Début d'un point numéroté : « **4. Indicateur clé** », « 4) … », « ### 4. … »
const POINT_START = /^\s*(#+\s*)?(\*\*)?\s*\d+\s*[.)]/;

const isClosingLine = (line: string) =>
  !/[\p{L}\p{N}]/u.test(line) // ligne vide, séparateur, emoji seul
  || CLOSING_LINE.test(line)
  || (ENDS_WITH_QUESTION.test(line) && ADDRESSES_READER.test(line));

/** « **4. Indicateur clé** » : un titre seul, son texte est au paragraphe suivant */
const isTitleOnly = (line: string) =>
  line.replace(POINT_START, '').replace(/[*#_:]/g, ' ').trim().split(/\s+/).filter(Boolean).length <= 6;

/**
 * Analyse sans conversation (carte de la fiche titre) : retire les lignes de fin ajoutées par le
 * modèle puis place la mention, une seule fois. Le dernier point numéroté et son premier paragraphe
 * ne sont jamais retirés. Idempotent : sert aussi aux analyses déjà en cache.
 */
export function withAnalysisMention(text: string): string {
  const lines = text.replace(/\s+$/, '').split('\n');
  let keep = 0; // index de la dernière ligne protégée
  const lastPoint = lines.reduce((acc, line, i) => (POINT_START.test(line) ? i : acc), -1);
  if (lastPoint >= 0) {
    keep = lastPoint;
    if (isTitleOnly(lines[lastPoint])) {
      let i = lastPoint + 1;
      while (i < lines.length - 1 && !lines[i].trim()) i++;
      keep = Math.min(i, lines.length - 1);
    }
  }
  while (lines.length - 1 > keep && isClosingLine(lines[lines.length - 1].trim())) lines.pop();
  return `${lines.join('\n').replace(/\s+$/, '')}\n\n${ANALYSIS_MENTION}`;
}
