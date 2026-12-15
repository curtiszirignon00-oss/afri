import { describe, it, expect } from 'vitest';
import { ANALYSIS_MENTION, withAnalysisMention } from '../analysisMention';

const CARD = `**1. Tendance de marché**
Le cours (2 500 FCFA) est proche du plus haut sur 52 semaines.

**2. Santé financière**
Le résultat net progresse de 12 % sur 3 ans.

**3. Point de vigilance**
La marge nette recule.

**4. Indicateur clé**
Le **ROE** est l’indicateur à surveiller : une baisse signalerait une dégradation de la rentabilité.`;

const ending = (text: string) => text.split('\n').slice(-3).join('\n');

describe('withAnalysisMention', () => {
  it('ajoute la mention, une seule fois, à une analyse qui n’en a pas', () => {
    const out = withAnalysisMention(CARD);
    expect(out).toBe(`${CARD}\n\n${ANALYSIS_MENTION}`);
    expect(out.split(ANALYSIS_MENTION)).toHaveLength(2);
  });

  it('retire le rappel des risques et l’invitation au simulateur des anciennes analyses', () => {
    const old = `${CARD}  \nInvestir comporte des risques. Souhaitez‑vous tester cette action avec le simulateur Afribourse ? 🚀`;
    expect(withAnalysisMention(old)).toBe(`${CARD}\n\n${ANALYSIS_MENTION}`);
  });

  it('retire plusieurs lignes de fin : conseil, puis question au lecteur', () => {
    const old = `${CARD}\n💡 Pensez à tester différents scénarios avec le simulateur Afribourse avant toute décision.  \nQuel aspect de la performance de SUCRIVOIRE souhaitez‑vous approfondir ?`;
    expect(withAnalysisMention(old)).toBe(`${CARD}\n\n${ANALYSIS_MENTION}`);
  });

  it('remplace les autres mentions et avertissements', () => {
    const old = `${CARD}\n\n---\n⚠️ *Rappel : tout investissement comporte des risques, y compris la perte du capital investi.*\n_Analyse et éducation uniquement — pas un conseil en investissement réglementé._`;
    expect(withAnalysisMention(old)).toBe(`${CARD}\n\n${ANALYSIS_MENTION}`);
  });

  it('est idempotente', () => {
    const once = withAnalysisMention(`${CARD}\nInvestir comporte des risques.`);
    expect(withAnalysisMention(once)).toBe(once);
  });

  it('ne retire jamais le texte du point 4, même s’il parle de risque', () => {
    const card = CARD.replace('une baisse signalerait', 'un investissement comporte des risques si le ROE recule, et une baisse signalerait');
    expect(withAnalysisMention(card)).toBe(`${card}\n\n${ANALYSIS_MENTION}`);
  });

  it('garde une question de contenu qui ne s’adresse pas au lecteur', () => {
    const card = `${CARD}\nLa demande en Côte d’Ivoire tiendra-t-elle ?`;
    expect(ending(withAnalysisMention(card))).toBe(`La demande en Côte d’Ivoire tiendra-t-elle ?\n\n${ANALYSIS_MENTION}`);
  });

  it('point 4 écrit sur une seule ligne : la ligne est gardée', () => {
    const card = '1. **Tendance** : stable.\n4. **Indicateur clé** : le PER, à suivre. Souhaitez-vous le comparer ?';
    expect(withAnalysisMention(card)).toBe(`${card}\n\n${ANALYSIS_MENTION}`);
  });

  it('texte sans point numéroté : la première ligne est toujours gardée', () => {
    expect(withAnalysisMention('Investir comporte des risques.')).toBe(`Investir comporte des risques.\n\n${ANALYSIS_MENTION}`);
  });
});
