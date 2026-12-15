import { describe, expect, it } from 'vitest';
import { checkGrounding, extractNumbers } from '../numberCheck';

const values = (text: string) => extractNumbers(text).map((n) => n.value);

describe('extractNumbers', () => {
  it('lit les formats français : milliers espacés, virgule décimale, signes', () => {
    expect(values('Cours : 4 250 FCFA, PER 12,27 x, écart ‑31,3 %, total 2 349 715 F')).toEqual([4250, 12.27, -31.3, 2349715]);
  });

  it('lit les espaces insécables et le point décimal', () => {
    expect(values('43 500 FCFA et 17.87')).toEqual([43500, 17.87]);
  });

  it('ignore dates ISO, heures et identifiants collés à des lettres', () => {
    expect(values('Le 2026-11-13 à 14h30, modèle qwen3 et gpt-oss-120b')).toEqual([]);
  });

  it('ignore le jour d\'une date rédigée, pas un montant voisin', () => {
    expect(values('Ligne ouverte le 27 février 2026 pour 12 000 F, soldée le 1er mars.')).toEqual([2026, 12000]);
  });

  it('garde la précision affichée', () => {
    const [n] = extractNumbers('rendement de 4,15 %');
    expect(n.decimals).toBe(2);
  });
});

describe('checkGrounding', () => {
  const context = [
    'Fiche : {"current_price":"4 250 FCFA","pe_ratio":12.27,"dividend_yield_pct":4.15,"roe_pct":29.46,"market_cap":"4 250 Mds FCFA"}',
    'Secteur : {"pe_ratio":{"stock":12.27,"sector_median":17.87,"vs_sector_pct":"-31.3%"}}',
    'ORAC : {"pe_ratio":23.33,"current_price":"20 500 FCFA"}',
  ];

  it('accepte les chiffres fournis, y compris arrondis à la précision affichée', () => {
    const r = checkGrounding('Le PER est de **12,27** (12,3 arrondi), contre 17,87 pour le secteur, soit une décote de 31,3 %.', context);
    expect(r.ungrounded).toEqual([]);
    expect(r.provided).toBe(4);
  });

  it('accepte un chiffre calculé quand ses opérandes sont cités (écart, dividende estimé)', () => {
    const r = checkGrounding('PER de 12,27 contre 23,33 pour ORAC, soit un écart de 11,06 points. Dividende estimé : 4 250 FCFA × 4,15 % ≈ 176 FCFA.', context);
    expect(r.ungrounded).toEqual([]);
    expect(r.derived).toBe(2);
  });

  it('refuse un chiffre « calculable par hasard » dont les opérandes ne sont pas cités', () => {
    // 31,3 ÷ 17,87 ≈ 1,75 : sans cette règle, un bêta inventé passait pour un calcul
    const r = checkGrounding('Le titre affiche un bêta de 1,75.', context);
    expect(r.ungrounded.map((n) => n.value)).toEqual([1.75]);
  });

  it('signale un chiffre absent des données', () => {
    const r = checkGrounding('Le PER est de 12,27 et le bêta de 1,75. Objectif de cours : 5 800 FCFA.', context);
    expect(r.ungrounded.map((n) => n.value)).toEqual([1.75, 5800]);
  });

  it('ne compte pas la numérotation, les petits entiers ni les années', () => {
    const r = checkGrounding('1. En 2025, 3 points à retenir sur 2 titres. 100 % des données sont à jour.', context);
    expect(r.total).toBe(0);
  });

  it('accepte un rapport dont un opérande est un nombre rond de la question', () => {
    // « 1 000 » n'est pas vérifié (nombre rond) mais sert d'opérande : 1 000 ÷ 62 ≈ 16
    const r = checkGrounding('1 000 titres représentent plus de 16 fois le volume moyen de 62 titres par séance.',
      ['Si je veux vendre 1 000 titres, est-ce rapide ?', '{"volume_par_seance":{"3 mois":"62 titres"}}']);
    expect(r.ungrounded).toEqual([]);
    expect(r.derived).toBe(1);
  });

  it('reconnaît un montant cité à une autre échelle', () => {
    const r = checkGrounding('Capitalisation : 4,25 billions de FCFA.', context);
    expect(r.ungrounded).toEqual([]);
  });
});
