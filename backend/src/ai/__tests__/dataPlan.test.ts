import { describe, expect, it } from 'vitest';
import { ALL_TOOLS, buildCatalog, describePlan, detectPricePeriod, needsDateTool, planData, type DataPlan } from '../dataPlan';

// Noms tels qu'en base (15/12/2026), échantillon
const catalog = buildCatalog([
  { symbol: 'SNTS', company_name: 'SONATEL' },
  { symbol: 'ORAC', company_name: 'ORANGE CI' },
  { symbol: 'SGBC', company_name: 'SGBCI' },
  { symbol: 'BOAB', company_name: 'BANK OF AFRICA BENIN' },
  { symbol: 'BOAC', company_name: 'BANK OF AFRICA CI' },
  { symbol: 'ECOC', company_name: 'ECOBANK CI' },
  { symbol: 'TTLC', company_name: 'TOTAL CI' },
  { symbol: 'SICC', company_name: 'SICOR' },
  { symbol: 'LNBB', company_name: 'LOTERIE NATIONALE DU BENIN' },
  { symbol: 'BBGC', company_name: 'BRIDGE BANK GROUP COTE D’IVOIRE' },
  { symbol: 'CFAC', company_name: 'CFAO CI' },
]);

const analyst = (question: string, ticker: string | null = 'SNTS', history: { role: string; content: string }[] = []) =>
  planData(question, history, { ticker, surface: 'analyst', catalog });
const portfolio = (question: string, history: { role: string; content: string }[] = []) =>
  planData(question, history, { ticker: null, surface: 'portfolio', catalog });
const has = (p: DataPlan, ...topics: DataPlan['preload']) => topics.every((t) => p.preload.includes(t));

describe('catalogue des titres', () => {
  it('reconnaît les noms usuels, pas les mots génériques', () => {
    const keys = Object.fromEntries(catalog.map((e) => [e.symbol, e.keys]));
    expect(keys.SNTS).toContain('sonatel');
    expect(keys.ORAC).toContain('orange');
    expect(keys.LNBB).toContain('loterie nationale');
    expect(keys.BBGC).toContain('bridge');
    expect(keys.TTLC).not.toContain('total'); // « le total des dividendes » n'est pas TotalEnergies
    expect(keys.TTLC).toContain('totalenergies');
  });
});

describe('conversation : ni données ni outils', () => {
  it.each(['merci', 'Merci beaucoup !', 'ok super', 'Bonjour', "d'accord merci", 'non merci', 'top !'])('%s', (q) => {
    const p = analyst(q);
    expect(p.mode).toBe('conversation');
    expect(p.preload).toEqual([]);
    expect(p.tools).toEqual([]);
  });

  it('« oui » sans proposition préalable reste une conversation', () => {
    expect(analyst('oui', 'SNTS', [{ role: 'user', content: 'Quel est son PER ?' }, { role: 'assistant', content: 'Le PER est de 11,2.' }]).mode).toBe('conversation');
  });

  it('« oui » à une proposition reprend la proposition', () => {
    const p = analyst('oui vas-y', 'SNTS', [
      { role: 'user', content: 'Que penses-tu de ce titre ?' },
      { role: 'assistant', content: 'Le titre est solide. Veux-tu que je le compare à Orange CI sur 5 ans ?\n\n_Analyse informative — pas un conseil en investissement réglementé._' },
    ]);
    expect(p.mode).toBe('data');
    expect(p.otherStocks).toContain('ORAC');
    // Cours d'ORAC préchargé (performance sur 5 ans comprise) : pas d'outil de cours à rappeler
    expect(p.otherPreload).toEqual(expect.arrayContaining(['fiche', 'prix']));
    expect(p.tools).toContain('compareStocks');
    expect(p.tools).not.toContain('getPriceHistory');
  });
});

describe('titre affiché : blocs utiles, sans outil', () => {
  it('un ratio → fiche seule', () => {
    const p = analyst('Quel est son PER ?');
    expect(p.preload).toEqual(['fiche']);
    expect(p.tools).toEqual([]);
  });

  it('rendement du dividende → fiche', () => {
    expect(analyst('Quel est le rendement du dividende ?').preload).toEqual(['fiche']);
  });

  it("chiffre d'affaires et résultat net (dernier exercice) → fiche", () => {
    const p = analyst("Quel est son chiffre d'affaires et son résultat net ?");
    expect(p.preload).toEqual(['fiche']);
    expect(p.tools).toEqual([]);
  });

  it('évolution du CA sur plusieurs années → comptes, sans la fiche', () => {
    const p = analyst("Comment a évolué son chiffre d'affaires sur les dernières années ?");
    expect(p.preload).toEqual(['comptes']);
    expect(p.tools).toEqual([]);
  });

  it('résultat net 2025 → comptes, sans outil (exercice déjà préchargé)', () => {
    const p = analyst('Quel est le résultat net 2025 de SONATEL ?');
    expect(p.preload).toContain('comptes');
    expect(p.otherStocks).toEqual([]);
    expect(p.tools).toEqual([]);
  });

  it('résultats semestriels → comptes', () => {
    expect(analyst('Quels sont ses derniers résultats trimestriels ou semestriels ?').preload).toContain('comptes');
  });

  it('performance sur 1 an vs marché → cours détaillé, sans outil', () => {
    const p = analyst('Quelle a été sa performance sur 1 an par rapport au marché ?', 'SGBC');
    expect(p.preload).toEqual(['prix']);
    expect(p.compact.prix).toBe(false);
    expect(p.tools).toEqual([]);
  });

  it("évolution du cours sur 3 ans → série trimestrielle", () => {
    const p = analyst('Comment a évolué le cours sur 3 ans ?');
    expect(p.preload).toEqual(['prix']);
    expect(p.pricePeriod).toBe('3Y');
  });

  it('plus haut 52 semaines → cours', () => {
    expect(analyst('Quel est son plus haut sur 52 semaines ?').preload).toEqual(['prix']);
  });

  it('cours depuis mars 2024 → outil de cours en plus du bloc', () => {
    const p = analyst('Combien a-t-il pris depuis mars 2024 ?');
    expect(p.preload).toContain('prix');
    expect(p.tools).toEqual(['getPriceHistory']);
  });

  it('liquidité → bloc détaillé', () => {
    const p = analyst('Ce titre est-il liquide ?', 'SICC');
    expect(p.preload).toEqual(['liquidite']);
    expect(p.compact.liquidite).toBe(false);
    expect(p.tools).toEqual([]);
  });

  it('volume moyen → liquidité', () => {
    expect(analyst('Quel est son volume moyen échangé ?').preload).toEqual(['liquidite']);
  });

  it('facile à revendre → liquidité', () => {
    expect(analyst('Est-ce facile à revendre si je veux sortir ?').preload).toContain('liquidite');
  });

  it('détention → situation de l\'utilisateur seule', () => {
    const p = analyst('Est-ce que je possède ce titre ?');
    expect(p.preload).toEqual(['portefeuille']);
    expect(p.tools).toEqual([]);
  });

  it('correction de l\'utilisateur → situation de l\'utilisateur, pas de tableau à refaire', () => {
    const p = analyst('je possede pas ce titre', 'ORAC', [{ role: 'user', content: 'Comparer avec le secteur BRVM' }, { role: 'assistant', content: '| PER | … |' }]);
    expect(p.preload).toEqual(['portefeuille']);
    expect(p.tools).toEqual([]);
  });

  it('question sur le score → score sans méthode', () => {
    const p = analyst('Pourquoi ce titre a cette note au Score SIMBA ?');
    expect(p.preload).toEqual(['score']);
    expect(p.scoreMethod).toBe(false);
  });

  it('méthode du score → score + méthode', () => {
    const p = analyst('Comment est calculé le Score SIMBA ?', 'SGBC');
    expect(p.preload).toEqual(['score']);
    expect(p.scoreMethod).toBe(true);
    expect(p.tools).toEqual([]);
  });

  it('valorisation → fiche, secteur, score', () => {
    const p = analyst('Cette action est-elle bien valorisée ?');
    expect(p.preload).toEqual(['fiche', 'secteur', 'score']);
    expect(p.tools).toEqual([]);
  });

  it('comparaison au secteur → secteur, sans outil', () => {
    const p = analyst('Comparer avec le secteur BRVM', 'BOAB');
    expect(p.preload).toContain('secteur');
    expect(p.tools).toEqual([]);
  });

  it('liste des concurrents → outils de comparaison', () => {
    expect(analyst('Quels sont ses concurrents ?').tools).toEqual(expect.arrayContaining(['screenFundamentals', 'compareStocks']));
  });

  it('avis général → blocs courts de cours et de liquidité', () => {
    const p = analyst('Que penses-tu de ce titre ?');
    expect(has(p, 'fiche', 'secteur', 'score', 'prix', 'liquidite')).toBe(true);
    expect(p.compact).toEqual({ prix: true, liquidite: true });
    expect(p.tools).toEqual([]);
  });

  it('décision d\'achat → situation de l\'utilisateur incluse', () => {
    const p = analyst('Dois-je acheter ce titre maintenant ?');
    expect(has(p, 'fiche', 'score', 'portefeuille')).toBe(true);
  });

  it('risques → blocs courts', () => {
    expect(has(analyst('Quels risques surveiller sur cette action ?', 'SGBC'), 'fiche', 'prix', 'liquidite')).toBe(true);
  });

  it('activité de l\'entreprise → profil', () => {
    expect(analyst('Que fait cette entreprise ?').preload).toEqual(['profil']);
  });

  it('PNB n\'est pas un profil', () => {
    expect(analyst('Quel est son produit net bancaire ?', 'SGBC').preload).not.toContain('profil');
  });

  it('notion de cours → pas d\'outil', () => {
    const p = analyst("C'est quoi le PER ?");
    expect(p.tools).toEqual([]);
    const q = analyst("C'est quoi une SGI ?");
    expect(q.preload).toEqual([]);
    expect(q.tools).toEqual([]);
  });

  it('question en anglais : ratio reconnu', () => {
    expect(analyst('What is the P/E ratio of this stock?').preload).toEqual(['fiche']);
  });

  it('sujet non reconnu → fiche + tous les outils (filet de sécurité)', () => {
    const p = analyst('Et pour la suite, tu vois quoi comme scénario ?');
    expect(p.preload).toContain('fiche');
    expect(p.tools).toEqual(ALL_TOOLS);
  });
});

describe('relances', () => {
  const valuation = [
    { role: 'user', content: 'Cette action est-elle bien valorisée ?' },
    { role: 'assistant', content: 'Le PER est inférieur à la médiane du secteur.' },
  ];

  it('« et le dividende ? » garde son propre sujet', () => {
    expect(analyst('et le dividende ?', 'SNTS', valuation).preload).toEqual(['fiche']);
  });

  it('« pourquoi ? » reprend le sujet précédent', () => {
    expect(analyst('pourquoi ?', 'SNTS', valuation).preload).toEqual(['fiche', 'secteur', 'score']);
  });

  it('relance après une comparaison : l\'autre titre reste dans le périmètre', () => {
    const p = analyst('et sur le dividende ?', 'SNTS', [
      { role: 'user', content: 'Compare-le à ORAC' },
      { role: 'assistant', content: '| | SNTS | ORAC |' },
    ]);
    expect(p.otherStocks).toEqual(['ORAC']);
    // Fiches des deux titres préchargées : le dividende se compare sans outil
    expect(p.preload).toContain('fiche');
    expect(p.otherPreload).toEqual(['fiche']);
    expect(p.tools).toEqual([]);
  });
});

describe('autres titres, classements, marché : outils ciblés', () => {
  it('comparaison à un autre titre', () => {
    const p = analyst('Compare-le à ORAC');
    expect(p.otherStocks).toEqual(['ORAC']);
    expect(p.tools).toEqual(expect.arrayContaining(['getStockData', 'compareStocks']));
    expect(p.tools.length).toBeLessThan(ALL_TOOLS.length);
  });

  it('nom usuel d\'un autre titre', () => {
    expect(analyst('Et Orange, son PER ?').otherStocks).toEqual(['ORAC']);
  });

  it('le nom du titre affiché n\'est pas « un autre titre »', () => {
    expect(analyst('Sonatel est-elle chère ?').otherStocks).toEqual([]);
  });

  it('« le total des dividendes » ne désigne pas TotalEnergies', () => {
    expect(analyst('Quel est le total des dividendes versés ?').otherStocks).toEqual([]);
  });

  it('score d\'un autre titre → outil getSimbaScore', () => {
    expect(analyst("Et quel est le Score SIMBA d'ORAC ?").tools).toContain('getSimbaScore');
  });

  it('performance d\'un autre titre → son cours préchargé, sans outil', () => {
    const p = analyst("Et la performance d'Ecobank depuis le début de l'année ?");
    expect(p.otherStocks).toEqual(['ECOC']);
    expect(p.otherPreload).toEqual(['prix']);
    expect(p.preload).not.toContain('prix');
    expect(p.tools).toEqual([]);
    expect(describePlan(p)).toContain('ECOC : prix');
  });

  it('autre titre avec une date précise → cours préchargé + outil de cours', () => {
    const p = analyst("Combien a pris Ecobank depuis mars 2024 ?");
    expect(p.otherPreload).toEqual(['prix']);
    expect(p.tools).toEqual(['getPriceHistory']);
  });

  it('nom usuel « Orange CI » sur la fiche SNTS → ORAC préchargé', () => {
    const p = analyst("Et la performance d'Orange CI depuis le début de l'année ?");
    expect(p.otherStocks).toEqual(['ORAC']);
    expect(p.otherPreload).toEqual(['prix']);
  });

  it('trois titres cités → pas de préchargement, outils de comparaison', () => {
    const p = analyst('Quel est le PER de ORAC, de SGBC et de ECOC ?');
    expect(p.otherPreload).toEqual([]);
    expect(p.tools).toEqual(expect.arrayContaining(['getStockData', 'compareStocks']));
  });

  it('sigle inconnu à côté d\'un titre connu → les outils restent proposés', () => {
    const p = analyst('Compare le PER de ORAC et de ZZZZ');
    expect(p.tools).toEqual(expect.arrayContaining(['getStockData', 'compareStocks']));
  });

  it('pas de série de cours sans cours préchargé (indice dans le chat général)', () => {
    const p = analyst('Comment a évolué le BRVM Composite sur 6 mois ?', null);
    expect(p.pricePeriod).toBeNull();
    expect(p.tools).toContain('getPriceHistory');
  });

  it('sigle inconnu → outils (vérifier que le titre existe)', () => {
    expect(analyst('Quel est le PER de ZZZZ ?').tools).toContain('getStockData');
    expect(analyst('Quel est le PER de ZZZZ ?', null).tools).toContain('getStockData');
  });

  it('classement de performance', () => {
    expect(analyst('Quels titres ont le plus monté ce mois-ci ?', null).tools).toEqual(['getTopPerformers']);
  });

  it('classement du score', () => {
    expect(analyst('Quels sont les titres les mieux notés au Score SIMBA ?', null).tools).toEqual(['getSimbaScore']);
  });

  it('classement par croissance du RN', () => {
    expect(analyst('Quelles entreprises ont la plus forte croissance du résultat net ?', null).tools).toContain('screenFundamentals');
  });

  it('classement de liquidité : « de la BRVM » n\'ajoute pas d\'outils de marché', () => {
    expect(analyst('Quels sont les titres les plus liquides de la BRVM ?', null).tools).toEqual(['getLiquidity']);
  });

  it('classement depuis une fiche titre : blocs du titre affiché inutiles', () => {
    const p = analyst('Quelles sont les 5 plus grandes entreprises de la BRVM par chiffre d\'affaires ?');
    expect(p.preload).not.toContain('comptes');
    expect(p.tools).toContain('screenFundamentals');
  });

  it('marché dans son ensemble → indice et classements', () => {
    expect(analyst('Comment se porte la BRVM cette année ?', null).tools).toEqual(expect.arrayContaining(['getPriceHistory', 'getTopPerformers']));
  });

  it('« meilleurs atouts » n\'est pas un classement', () => {
    expect(analyst('Quels sont ses meilleurs atouts ?').tools).not.toContain('getTopPerformers');
  });

  it('chat général sans titre : question de données → tous les outils', () => {
    expect(analyst('Donne-moi des idées de titres solides', null).tools.length).toBeGreaterThan(0);
  });
});

describe('conseiller portefeuille', () => {
  it.each([
    'Combien de liquidités me reste-t-il ?',
    'Quelle est ma plus grosse ligne et quel est son poids ?',
    'Quelle est ma performance totale ?',
    'Suis-je trop concentré sur un secteur ?',
    'Fais le diagnostic complet de mon portefeuille',
    'Que dois-je vendre en priorité ?',
  ])('%s → pas d\'outil (tout est dans le prompt)', (q) => {
    expect(portfolio(q).tools).toEqual([]);
  });

  it('donnée de marché sur une ligne → outils', () => {
    expect(portfolio('Le PER de SICOR est-il élevé ?').tools).toEqual(expect.arrayContaining(['getStockData']));
  });

  it('liquidité des titres détenus → getLiquidity', () => {
    expect(portfolio('Mes titres sont-ils liquides ?').tools).toContain('getLiquidity');
  });
});

describe('périodes et dates', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  it.each([
    ['sur 5 ans', '5Y'], ['depuis 3 ans', '3Y'], ['sur un an', '1Y'], ['depuis le début de l\'année', 'YTD'],
    ['sur 6 mois', '6M'], ['ce mois-ci', '1M'], ['cette semaine', '1W'], ['depuis son introduction', 'MAX'], ['en 2026', 'YTD'],
  ])('%s → %s', (q, p) => {
    expect(detectPricePeriod(q, now)).toBe(p);
  });

  it('dates hors des blocs préchargés', () => {
    expect(needsDateTool('depuis mars 2024', now)).toBe(true);
    expect(needsDateTool('en 2018', now)).toBe(true);
    expect(needsDateTool('résultat 2025', now)).toBe(false);
    expect(needsDateTool('performance en 2023', now)).toBe(false);
  });
});
