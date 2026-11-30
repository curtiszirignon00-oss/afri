// Explications en langage simple des sections et des termes de la feuille de valorisation,
// affichées au survol (InfoTip). Pédagogiques, sans jargon inutile.

export const SECTION_HELP: Record<string, string> = {
  estimate:
    "Les comptes de l'exercice en cours ne sont pas encore publiés. On l'estime à partir des derniers chiffres trimestriels ou semestriels, en appliquant la part qu'ils représentent habituellement dans une année complète.",
  assumptions:
    "Les hypothèses sont les « réglages » du modèle : croissance, marges, investissements, part des bénéfices distribuée… Elles ne sont pas inventées : chacune est déduite des comptes passés de l'entreprise, et la colonne de droite indique comment.",
  capital:
    "Le coût du capital est le rendement minimum qu'un investisseur exige pour placer son argent dans cette entreprise plutôt qu'ailleurs. Plus l'entreprise est risquée, plus il est élevé, et plus la valeur actuelle de ses bénéfices futurs est faible.",
  projection:
    "Les colonnes passées viennent des comptes publiés. Les colonnes projetées (teintées) prolongent ces tendances avec les hypothèses ci-dessus ; elles servent de base au DCF et au DDM.",
  dcf:
    "DCF (actualisation des flux de trésorerie) : on additionne l'argent que l'entreprise devrait générer chaque année, ramené à sa valeur d'aujourd'hui, puis on retire les dettes. On obtient ce que vaut une action selon sa capacité à produire de la trésorerie.",
  ddm:
    "DDM (actualisation des dividendes) : une action vaut la somme des dividendes qu'elle versera, ramenés à leur valeur d'aujourd'hui. Méthode adaptée aux sociétés qui distribuent régulièrement, comme beaucoup de titres de la BRVM.",
  multiples:
    "Méthode des multiples : on compare l'entreprise à des sociétés similaires cotées. Si elles valent en moyenne 8 fois leur bénéfice (PER), on applique ce même multiple au bénéfice de l'entreprise.",
  synthesis:
    "Chaque méthode donne une valeur ; la valeur de synthèse en est la moyenne pondérée. Le potentiel compare cette valeur au cours du jour : positif, le modèle juge l'action sous-évaluée ; négatif, surévaluée.",
};

/** Explications par terme, cherchées par mot-clé dans le libellé de la ligne (minuscules, sans accents) */
const TERMS: [RegExp, string][] = [
  [/valeur de synthese/, "Moyenne pondérée des valeurs obtenues par chaque méthode (DCF, DDM, multiples). C'est l'estimation de ce que vaut une action selon le modèle."],
  [/^cours$/, 'Dernier cours de bourse de l’action, en FCFA.'],
  [/potentiel/, "Écart entre la valeur de synthèse et le cours : +20 % signifie que le modèle estime l'action 20 % au-dessus de son prix actuel."],
  [/notes du score/, "Note de 0 à 100 par méthode : le potentiel de cette action comparé à celui des autres titres de la BRVM avec la même méthode. 50 = dans la moyenne du marché."],
  [/fiabilite/, "Degré de confiance dans le calcul : il baisse quand les données sont incomplètes, anciennes ou quand les méthodes divergent fortement."],
  [/taux sans risque/, "Rendement d'un placement jugé sans risque, comme une obligation d'État de la zone UEMOA. C'est le point de départ du rendement exigé."],
  [/prime de risque du marche/, "Rendement supplémentaire exigé pour investir en actions plutôt que dans un placement sans risque."],
  [/prime de risque pays/, "Supplément de rendement demandé pour le risque propre au pays (stabilité politique, monnaie, économie)."],
  [/beta desendette/, "Sensibilité du secteur aux mouvements du marché, sans l'effet de l'endettement. 1 = autant que le marché ; plus de 1 = plus volatil."],
  [/beta/, "Sensibilité de l'action aux mouvements du marché, en tenant compte de son endettement. Un bêta de 1,2 signifie qu'elle varie en moyenne 20 % plus fort que le marché."],
  [/cout des fonds propres/, "Rendement annuel exigé par les actionnaires : taux sans risque + bêta × primes de risque. Sert à actualiser les dividendes (DDM)."],
  [/endettement retenu/, "Part de la dette dans le financement de l'entreprise. Elle pèse dans le coût moyen du capital car la dette coûte en général moins cher que les fonds propres."],
  [/cout de la dette/, "Taux d'intérêt moyen payé par l'entreprise sur ses emprunts, avant déduction fiscale."],
  [/impot/, "Taux d'impôt sur les sociétés : les intérêts de la dette étant déductibles, il réduit le coût réel de l'endettement."],
  [/cout moyen pondere|cmpc|wacc/, "Coût moyen pondéré du capital (CMPC) : moyenne du coût des fonds propres et du coût de la dette, pondérée par leur poids. Sert à actualiser les flux du DCF."],
  [/croissance a l.infini/, "Croissance annuelle supposée pour toujours après la période projetée. Elle reste prudente (souvent proche de l'inflation) car aucune entreprise ne croît vite indéfiniment."],
  [/flux de tresorerie disponible|flux disponible/, "Argent réellement disponible après avoir payé les charges, les impôts, les investissements et la variation du besoin en fonds de roulement."],
  [/flux actualise|dividende actualise/, "Montant futur ramené à sa valeur d'aujourd'hui : 100 F reçus dans 5 ans valent moins que 100 F aujourd'hui."],
  [/flux normatif/, "Flux de trésorerie « de croisière » utilisé pour calculer la valeur terminale."],
  [/valeur terminale actualisee/, "Valeur terminale ramenée à aujourd'hui."],
  [/valeur terminale/, "Valeur de tous les flux au-delà de la période projetée, calculée en une seule fois. Elle représente souvent l'essentiel de la valeur."],
  [/actif economique/, "Valeur de l'entreprise entière (dettes comprises) : somme des flux actualisés et de la valeur terminale."],
  [/dette nette/, "Dettes financières moins la trésorerie disponible. On la retire car elle revient aux prêteurs, pas aux actionnaires."],
  [/minoritaires/, "Part des filiales détenue par d'autres actionnaires que le groupe : elle ne revient pas aux actionnaires de la société cotée."],
  [/valeur des fonds propres/, "Ce qui revient aux actionnaires une fois la dette et les minoritaires retirés."],
  [/nombre de titres/, "Nombre d'actions existantes : on divise la valeur des fonds propres par ce nombre pour obtenir une valeur par action."],
  [/valeur par action/, "Estimation de ce que vaut une action selon cette méthode."],
  [/gordon/, "Formule de Gordon-Shapiro : valeur = dividende de l'an prochain ÷ (rendement exigé − croissance). Simple, valable pour une société stable."],
  [/deux phases/, "Dividendes projetés année par année, puis une valeur terminale : plus précis que Gordon-Shapiro quand la croissance change."],
  [/dividende anticipe/, "Dividende attendu l'an prochain, point de départ de la formule de Gordon-Shapiro."],
  [/\bper\b/,"PER (Price Earnings Ratio) : cours ÷ bénéfice par action. Un PER de 10 signifie qu'on paie 10 années de bénéfices."],
  [/\bpbr\b|actif net/,"PBR (Price to Book) : cours ÷ actif net par action. Un PBR de 1,5 signifie qu'on paie l'action 1,5 fois la valeur de ses fonds propres comptables."],
  [/\broe\b/,"ROE (rentabilité des fonds propres) : bénéfice ÷ fonds propres. Mesure ce que l'entreprise gagne avec l'argent des actionnaires."],
  [/bfr/, "Besoin en fonds de roulement : argent immobilisé dans les stocks et les créances clients. Sa hausse consomme de la trésorerie."],
  [/amortissements/, "Usure comptable des équipements : une charge sans sortie d'argent, que l'on réintègre dans le flux de trésorerie."],
  [/investissements/, "Dépenses pour maintenir ou développer l'outil de production (usines, réseaux, équipements)."],
  [/marge d.exploitation/, "Résultat d'exploitation ÷ chiffre d'affaires : ce que l'activité courante rapporte sur 100 F de ventes."],
  [/marge nette/, "Résultat net ÷ chiffre d'affaires : ce qui reste au final sur 100 F de ventes."],
  [/part du groupe/, "Part du résultat qui revient aux actionnaires de la société cotée (hors minoritaires des filiales)."],
  [/taux de distribution/, "Part du bénéfice versée en dividendes."],
  [/produit net bancaire/, "PNB : l'équivalent du chiffre d'affaires pour une banque (marge d'intérêts et commissions)."],
  [/chiffre d.affaires/, "Total des ventes de l'année. Pour une banque, on utilise le produit net bancaire (PNB)."],
  [/^croissance/, "Hausse attendue du chiffre d'affaires d'une année sur l'autre ; elle converge ensuite vers la croissance à l'infini, plus prudente."],
  [/resultat d.exploitation/, "Bénéfice tiré de l'activité courante, avant les frais financiers et l'impôt."],
  [/^resultat net/, "Bénéfice final de l'année, après toutes les charges, les intérêts et l'impôt."],
  [/benefice par action/, "Résultat net divisé par le nombre d'actions : la part du bénéfice qui revient à chaque action."],
  [/dividende par action/, "Montant versé à l'actionnaire pour chaque action détenue."],
  [/somme des flux|somme des dividendes/, "Total des montants projetés, une fois ramenés à leur valeur d'aujourd'hui."],
  [/poids/,"Importance donnée à chaque méthode dans la valeur de synthèse ; une méthode inutilisable cède son poids aux autres."],
];

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Explication d'un terme d'après le libellé de sa ligne, ou null */
export function explainTerm(label: string): string | null {
  const key = normalize(label).replace(/^[−\-=+\s]+/, '');
  for (const [re, text] of TERMS) if (re.test(key)) return text;
  return null;
}
