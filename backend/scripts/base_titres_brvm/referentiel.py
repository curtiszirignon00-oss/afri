# -*- coding: utf-8 -*-
"""Référentiel de la base « titres BRVM » : postes des deux modèles et sociétés couvertes.

Deux modèles de classeur :
  - entreprise : SYSCOHADA révisé (codes officiels TA, RA, XB, AD, ...), trame du classeur SHEC ;
  - banque     : plan comptable bancaire UMOA révisé (PNB, coût du risque, dépôts, crédits).

Les libellés restent sans accents, comme dans le classeur de référence SHEC.
"""

from dataclasses import dataclass, field

# Unités cibles : M = millions de la devise, FCFA = montant par action, N = nombre
M, PAR_ACTION, NOMBRE = "M", "FCFA", "N"


@dataclass(frozen=True)
class Poste:
    code: str
    libelle: str
    nature: str = "saisie"          # saisie | total | calcul (non extrait) | entete | info
    composants: tuple = ()           # pour total / calcul : somme de ces codes
    style: str = ""                  # "", sous_total, total, resultat
    unite: str = M
    tcam: bool = False               # colonne TCAM 20-25 sur cette ligne
    aide: str = ""                   # précision donnée au modèle d'extraction

    @property
    def extractible(self):
        return self.nature in ("saisie", "total", "info")


def H(libelle):
    return Poste("", libelle, "entete")


def S(code, libelle, aide="", unite=M):
    return Poste(code, libelle, "saisie", unite=unite, aide=aide)


def I(code, libelle, aide=""):
    return Poste(code, libelle, "info", style="", aide=aide)


def T(code, libelle, composants, style="total", tcam=False, aide=""):
    return Poste(code, libelle, "total", tuple(composants), style, tcam=tcam, aide=aide)


def C(code, libelle, composants, style="sous_total"):
    return Poste(code, libelle, "calcul", tuple(composants), style)


# --------------------------------------------------------------------------- entreprise (SYSCOHADA)

CR_ENTREPRISE = [
    H("PRODUITS D'EXPLOITATION"),
    S("TA", "Ventes de marchandises"),
    S("TB", "Ventes de produits fabriques"),
    S("TC", "Travaux, services vendus"),
    S("TD", "Produits accessoires"),
    T("XB", "CHIFFRE D'AFFAIRES", ["TA", "TB", "TC", "TD"], tcam=True),
    S("TE", "Production stockee (ou destockage)"),
    S("TF", "Production immobilisee"),
    S("TG", "Subventions d'exploitation"),
    S("TH", "Autres produits"),
    S("TI", "Transferts de charges d'exploitation"),
    C("PE", "Total produits d'exploitation", ["TA", "TB", "TC", "TD", "TE", "TF", "TG", "TH", "TI"]),
    H("CHARGES D'EXPLOITATION"),
    S("RA", "Achats de marchandises"),
    S("RB", "Variation de stocks de marchandises", "signe de la contribution au resultat"),
    S("RC", "Achats de matieres premieres et fournitures liees"),
    S("RD", "Variation de stocks de matieres premieres", "signe de la contribution au resultat"),
    S("RE", "Autres achats"),
    S("RF", "Variation de stocks d'autres approvisionnements", "signe de la contribution au resultat"),
    S("RG", "Transports"),
    S("RH", "Services exterieurs"),
    S("RI", "Impots et taxes"),
    S("RJ", "Autres charges"),
    T("XC", "VALEUR AJOUTEE", ["PE", "RA", "RB", "RC", "RD", "RE", "RF", "RG", "RH", "RI", "RJ"], tcam=True),
    S("RK", "Charges de personnel"),
    T("XD", "EXCEDENT BRUT D'EXPLOITATION", ["XC", "RK"], tcam=True),
    S("TJ", "Reprises d'amortissements, provisions & depreciations"),
    S("RL", "Dotations aux amortissements, provisions & depreciations"),
    T("XE", "RESULTAT D'EXPLOITATION", ["XD", "TJ", "RL"], tcam=True),
    S("TK", "Revenus financiers et assimiles"),
    S("TL", "Reprises de provisions financieres"),
    S("TM", "Transferts de charges financieres"),
    S("RM", "Frais financiers et charges assimilees"),
    S("RN", "Dotations aux provisions financieres"),
    T("XF", "RESULTAT FINANCIER", ["TK", "TL", "TM", "RM", "RN"]),
    T("XG", "RESULTAT DES ACTIVITES ORDINAIRES", ["XE", "XF"], tcam=True),
    S("TN", "Produits des cessions d'immobilisations"),
    S("TO", "Autres produits HAO"),
    S("RO", "Valeurs comptables des cessions d'immobilisations"),
    S("RP", "Autres charges HAO"),
    T("XH", "RESULTAT HAO", ["TN", "TO", "RO", "RP"]),
    S("RQ", "Participation des travailleurs"),
    S("RS", "Impots sur le resultat"),
    T("XI", "RESULTAT NET", ["XG", "XH", "RQ", "RS"], style="resultat", tcam=True),
    I("XI_PG", "dont part du groupe", "comptes consolides uniquement"),
    I("XI_MINO", "dont interets minoritaires", "comptes consolides uniquement"),
]

ACTIF_ENTREPRISE = [
    H("ACTIF IMMOBILISE"),
    S("AD", "Immobilisations incorporelles"),
    S("AI", "Immobilisations corporelles"),
    S("AQ", "Avances et acomptes verses sur immobilisations"),
    S("AR", "Immobilisations financieres"),
    T("AZ", "TOTAL ACTIF IMMOBILISE", ["AD", "AI", "AQ", "AR"], style="sous_total"),
    H("ACTIF CIRCULANT"),
    S("BA", "Actif circulant HAO"),
    S("BB", "Stocks et encours"),
    S("BH", "Fournisseurs, avances versees"),
    S("BI", "Clients"),
    S("BJ", "Autres creances"),
    T("BG", "Creances et emplois assimiles", ["BH", "BI", "BJ"], style="sous_total"),
    T("BK", "TOTAL ACTIF CIRCULANT", ["BA", "BB", "BG"], style="sous_total"),
    H("TRESORERIE - ACTIF"),
    S("BQ", "Titres de placement"),
    S("BR", "Valeurs a encaisser"),
    S("BS", "Banques, cheques postaux, caisse"),
    T("BT", "TOTAL TRESORERIE - ACTIF", ["BQ", "BR", "BS"], style="sous_total"),
    S("BU", "Ecart de conversion - Actif"),
    T("BZ", "TOTAL ACTIF", ["AZ", "BK", "BT", "BU"], style="resultat"),
    I("AZ_BRUT", "Pour memoire : actif immobilise brut", "valeur brute avant amortissements du total actif immobilise"),
]

PASSIF_ENTREPRISE = [
    H("CAPITAUX PROPRES & RESSOURCES ASSIMILEES"),
    S("CA", "Capital"),
    S("CB", "Apporteurs capital non appele"),
    S("CD", "Primes liees au capital social"),
    S("CE", "Ecarts de reevaluation"),
    S("CF", "Reserves indisponibles"),
    S("CG", "Reserves libres"),
    S("CH", "Report a nouveau"),
    S("CJ", "Resultat net de l'exercice"),
    S("CL", "Subventions d'investissement"),
    S("CM", "Provisions reglementees"),
    T("CP", "TOTAL CAPITAUX PROPRES", ["CA", "CB", "CD", "CE", "CF", "CG", "CH", "CJ", "CL", "CM"], style="sous_total"),
    I("CP_MINO", "dont interets minoritaires", "comptes consolides uniquement"),
    H("DETTES FINANCIERES & RESSOURCES ASSIMILEES"),
    S("DA", "Emprunts et dettes financieres diverses"),
    S("DB", "Dettes de location-acquisition"),
    S("DC", "Provisions pour risques et charges"),
    T("DD", "TOTAL DETTES FINANCIERES", ["DA", "DB", "DC"], style="sous_total"),
    T("DF", "TOTAL RESSOURCES STABLES", ["CP", "DD"], style="sous_total"),
    H("PASSIF CIRCULANT"),
    S("DH", "Dettes circulantes HAO"),
    S("DI", "Clients, avances recues"),
    S("DJ", "Fournisseurs d'exploitation"),
    S("DK", "Dettes fiscales et sociales"),
    S("DM", "Autres dettes"),
    S("DN", "Provisions pour risques a court terme"),
    T("DP", "TOTAL PASSIF CIRCULANT", ["DH", "DI", "DJ", "DK", "DM", "DN"], style="sous_total"),
    H("TRESORERIE - PASSIF"),
    S("DQ", "Banques, credits d'escompte"),
    S("DR", "Banques, credits de tresorerie"),
    T("DT", "TOTAL TRESORERIE - PASSIF", ["DQ", "DR"], style="sous_total"),
    S("DV", "Ecart de conversion - Passif"),
    T("DZ", "TOTAL PASSIF", ["DF", "DP", "DT", "DV"], style="resultat"),
]

FLUX_ENTREPRISE = [
    S("ZA", "Tresorerie nette au 1er janvier"),
    H("ACTIVITES OPERATIONNELLES"),
    S("FA", "Capacite d'autofinancement globale (CAFG)"),
    S("FB", "Variation actif circulant HAO"),
    S("FC", "Variation des stocks"),
    S("FD", "Variation des creances"),
    S("FE", "Variation du passif circulant"),
    T("ZB", "Flux des activites operationnelles", ["FA", "FB", "FC", "FD", "FE"], style="sous_total"),
    H("ACTIVITES D'INVESTISSEMENT"),
    S("FF", "Acquisitions d'immobilisations incorporelles"),
    S("FG", "Acquisitions d'immobilisations corporelles"),
    S("FH", "Acquisitions d'immobilisations financieres"),
    S("FI", "Cessions d'immobilisations corporelles et incorporelles"),
    S("FJ", "Cessions d'immobilisations financieres"),
    T("ZC", "Flux des activites d'investissement", ["FF", "FG", "FH", "FI", "FJ"], style="sous_total"),
    H("ACTIVITES DE FINANCEMENT"),
    S("FK", "Augmentations de capital"),
    S("FL", "Subventions d'investissement recues"),
    S("FM", "Prelevements sur le capital"),
    S("FN", "Dividendes verses"),
    T("ZD", "Flux des capitaux propres", ["FK", "FL", "FM", "FN"], style="sous_total"),
    S("FO", "Emprunts"),
    S("FP", "Autres dettes financieres"),
    S("FQ", "Remboursements des emprunts et autres dettes financieres"),
    T("ZE", "Flux des capitaux etrangers", ["FO", "FP", "FQ"], style="sous_total"),
    T("ZF", "Flux des activites de financement", ["ZD", "ZE"], style="sous_total"),
    T("ZG", "VARIATION DE LA TRESORERIE NETTE", ["ZB", "ZC", "ZF"], style="resultat"),
]
# Trésorerie de clôture publiée (contrôle : ZA + ZG = ZH)
CLOTURE_FLUX_ENTREPRISE = S("ZH", "Tresorerie nette au 31 decembre")

# --------------------------------------------------------------------------- banque (PCB UMOA)

CR_BANQUE = [
    H("PRODUIT NET BANCAIRE"),
    S("B_INT_PROD", "Interets et produits assimiles"),
    S("B_INT_CHG", "Interets et charges assimilees"),
    T("B_MARGE_INT", "Marge d'interet", ["B_INT_PROD", "B_INT_CHG"], style="sous_total"),
    S("B_REV_TITRES", "Revenus des titres a revenu variable"),
    S("B_COM_PROD", "Commissions (produits)"),
    S("B_COM_CHG", "Commissions (charges)"),
    S("B_GAIN_NEGO", "Gains/pertes nets sur portefeuilles de negociation"),
    S("B_GAIN_PLAC", "Gains/pertes nets sur portefeuilles de placement"),
    S("B_AUT_PROD", "Autres produits d'exploitation bancaire"),
    S("B_AUT_CHG", "Autres charges d'exploitation bancaire"),
    T("B_PNB", "PRODUIT NET BANCAIRE",
      ["B_MARGE_INT", "B_REV_TITRES", "B_COM_PROD", "B_COM_CHG", "B_GAIN_NEGO", "B_GAIN_PLAC", "B_AUT_PROD", "B_AUT_CHG"],
      tcam=True),
    S("B_SUBV", "Subventions d'investissement"),
    S("B_CHG_GEN", "Charges generales d'exploitation"),
    I("B_FRAIS_PERS", "dont frais de personnel"),
    S("B_DOT_AMORT", "Dotations aux amortissements & depreciations des immobilisations"),
    T("B_RBE", "RESULTAT BRUT D'EXPLOITATION", ["B_PNB", "B_SUBV", "B_CHG_GEN", "B_DOT_AMORT"], tcam=True),
    S("B_COUT_RISQUE", "Cout du risque", "negatif pour une charge nette"),
    T("B_REX", "RESULTAT D'EXPLOITATION", ["B_RBE", "B_COUT_RISQUE"], tcam=True),
    S("B_GAIN_ACTIFS", "Gains ou pertes nets sur actifs immobilises"),
    S("B_MEE", "Quote-part des societes mises en equivalence", "comptes consolides"),
    T("B_RAI", "RESULTAT AVANT IMPOT", ["B_REX", "B_GAIN_ACTIFS", "B_MEE"]),
    S("B_IS", "Impots sur les benefices"),
    S("B_ACT_ABAND", "Resultat net des activites abandonnees", "comptes consolides"),
    T("B_RN", "RESULTAT NET", ["B_RAI", "B_IS", "B_ACT_ABAND"], style="resultat", tcam=True),
    I("B_RN_PG", "dont part du groupe", "comptes consolides uniquement"),
    I("B_RN_MINO", "dont interets minoritaires", "comptes consolides uniquement"),
]

ACTIF_BANQUE = [
    S("BA_CAISSE", "Caisse, banque centrale, CCP"),
    S("BA_EFFETS", "Effets publics et valeurs assimilees"),
    S("BA_INTERB", "Creances interbancaires et assimilees"),
    S("BA_CLIENT", "Creances sur la clientele", "encours net des credits a la clientele"),
    S("BA_OBLIG", "Obligations et autres titres a revenu fixe"),
    S("BA_ACTIONS", "Actions et autres titres a revenu variable"),
    S("BA_ACTIONNAIRES", "Actionnaires ou associes"),
    S("BA_AUTRES", "Autres actifs"),
    S("BA_REGUL", "Comptes de regularisation"),
    S("BA_PARTIC", "Participations et autres titres detenus a long terme"),
    S("BA_ENTLIEES", "Parts dans les entreprises liees"),
    S("BA_PRETS_SUB", "Prets subordonnes"),
    S("BA_IMMO_INC", "Immobilisations incorporelles"),
    S("BA_IMMO_CORP", "Immobilisations corporelles"),
    T("BA_TOTAL", "TOTAL ACTIF",
      ["BA_CAISSE", "BA_EFFETS", "BA_INTERB", "BA_CLIENT", "BA_OBLIG", "BA_ACTIONS", "BA_ACTIONNAIRES",
       "BA_AUTRES", "BA_REGUL", "BA_PARTIC", "BA_ENTLIEES", "BA_PRETS_SUB", "BA_IMMO_INC", "BA_IMMO_CORP"],
      style="resultat"),
]

PASSIF_BANQUE = [
    S("BP_BC", "Banques centrales, CCP"),
    S("BP_INTERB", "Dettes interbancaires et assimilees"),
    S("BP_CLIENT", "Dettes a l'egard de la clientele", "encours des depots de la clientele"),
    S("BP_TITRES", "Dettes representees par un titre"),
    S("BP_AUTRES", "Autres passifs"),
    S("BP_REGUL", "Comptes de regularisation"),
    S("BP_PROV", "Provisions"),
    S("BP_SUBORD", "Emprunts et titres emis subordonnes"),
    H("CAPITAUX PROPRES"),
    S("BP_CAPITAL", "Capital souscrit"),
    S("BP_PRIMES", "Primes liees au capital"),
    S("BP_RESERVES", "Reserves"),
    S("BP_REEVAL", "Ecarts de reevaluation"),
    S("BP_FONDS", "Fonds affectes / fonds pour risques bancaires generaux"),
    S("BP_PROV_REG", "Provisions reglementees"),
    S("BP_RAN", "Report a nouveau"),
    S("BP_RESULTAT", "Resultat de l'exercice"),
    S("BP_SUBV", "Subventions d'investissement"),
    T("BP_CP", "TOTAL CAPITAUX PROPRES",
      ["BP_CAPITAL", "BP_PRIMES", "BP_RESERVES", "BP_REEVAL", "BP_FONDS", "BP_PROV_REG", "BP_RAN", "BP_RESULTAT", "BP_SUBV"],
      style="sous_total"),
    S("BP_MINO", "Interets minoritaires", "comptes consolides"),
    T("BP_TOTAL", "TOTAL PASSIF",
      ["BP_BC", "BP_INTERB", "BP_CLIENT", "BP_TITRES", "BP_AUTRES", "BP_REGUL", "BP_PROV", "BP_SUBORD", "BP_CP", "BP_MINO"],
      style="resultat"),
]

FLUX_BANQUE = [
    S("BF_OUV", "Tresorerie a l'ouverture"),
    S("BF_EXPL", "Flux net lie aux activites operationnelles"),
    S("BF_INV", "Flux net lie aux operations d'investissement"),
    S("BF_FIN", "Flux net lie aux operations de financement"),
    T("BF_VAR", "VARIATION NETTE DE LA TRESORERIE", ["BF_EXPL", "BF_INV", "BF_FIN"], style="resultat"),
]
CLOTURE_FLUX_BANQUE = S("BF_CLOT", "Tresorerie a la cloture")

# --------------------------------------------------------------------------- commun

AFFECTATION = [
    H("ORIGINES"),
    S("AF_RAN_ANT", "Report a nouveau anterieur"),
    S("AF_RESULTAT", "Resultat net de l'exercice"),
    H("AFFECTATIONS"),
    S("AF_RES_LEGALE", "Reserve legale"),
    S("AF_RES_AUTRES", "Autres reserves"),
    S("AF_DIVIDENDES", "Dividendes bruts proposes", "montant total distribue"),
    S("AF_AUTRES", "Autres affectations (tantiemes, fonds...)"),
    S("AF_RAN_NOUV", "Report a nouveau"),
    H("PAR ACTION"),
    S("DPA_BRUT", "Dividende brut par action (FCFA)", "en FCFA par action, tel qu'imprime", unite=PAR_ACTION),
    S("DPA_NET", "Dividende net par action (FCFA)", "en FCFA par action, tel qu'imprime", unite=PAR_ACTION),
    S("NB_ACTIONS", "Nombre d'actions", "nombre de titres composant le capital", unite=NOMBRE),
]


@dataclass(frozen=True)
class Modele:
    nom: str
    cr: list
    actif: list
    passif: list
    flux: list
    cloture_flux: Poste
    intra: tuple            # codes des lignes de la feuille Intra-annuel
    saisonnalite: tuple     # codes étudiés dans la feuille Saisonnalite
    resultat_net: str
    chiffre_affaires: str
    total_actif: str
    total_passif: str
    flux_ouverture: str
    flux_variation: str
    postes: dict = field(default_factory=dict)

    def tous_les_postes(self):
        return self.cr + self.actif + self.passif + self.flux + [self.cloture_flux] + AFFECTATION


def _modele(**kw):
    m = Modele(**kw)
    for p in m.tous_les_postes():
        if p.code:
            m.postes[p.code] = p
    return m


ENTREPRISE = _modele(
    nom="entreprise", cr=CR_ENTREPRISE, actif=ACTIF_ENTREPRISE, passif=PASSIF_ENTREPRISE,
    flux=FLUX_ENTREPRISE, cloture_flux=CLOTURE_FLUX_ENTREPRISE,
    intra=("XB", "XE", "XF", "XG", "XH", "RS", "XI"),
    saisonnalite=("XB", "XE", "XI"),
    resultat_net="XI", chiffre_affaires="XB", total_actif="BZ", total_passif="DZ",
    flux_ouverture="ZA", flux_variation="ZG",
)

BANQUE = _modele(
    nom="banque", cr=CR_BANQUE, actif=ACTIF_BANQUE, passif=PASSIF_BANQUE,
    flux=FLUX_BANQUE, cloture_flux=CLOTURE_FLUX_BANQUE,
    intra=("BP_CLIENT", "BA_CLIENT", "B_PNB", "B_RBE", "B_COUT_RISQUE", "B_RAI", "B_RN"),
    saisonnalite=("B_PNB", "B_RBE", "B_RN"),
    resultat_net="B_RN", chiffre_affaires="B_PNB", total_actif="BA_TOTAL", total_passif="BP_TOTAL",
    flux_ouverture="BF_OUV", flux_variation="BF_VAR",
)

MODELES = {"entreprise": ENTREPRISE, "banque": BANQUE}

# Libellés courts des lignes de la feuille Intra-annuel (comme dans le classeur SHEC)
LIBELLES_INTRA = {
    "XB": "Chiffre d'affaires", "XE": "Resultat d'exploitation", "XF": "Resultat financier",
    "XG": "Resultat des activites ordinaires", "XH": "Resultat hors AO", "RS": "Impot sur le resultat",
    "XI": "Resultat net",
    "BP_CLIENT": "Depots de la clientele", "BA_CLIENT": "Credits a la clientele",
    "B_PNB": "Produit net bancaire", "B_RBE": "Resultat brut d'exploitation", "B_COUT_RISQUE": "Cout du risque",
    "B_RAI": "Resultat avant impot", "B_RN": "Resultat net",
}

# --------------------------------------------------------------------------- sociétés

@dataclass(frozen=True)
class Societe:
    ticker: str
    nom: str
    modele: str           # entreprise | banque
    pays: str
    dossiers: tuple       # dossiers de téléchargement (un titre peut en avoir plusieurs après un changement de nom)


SOCIETES = [
    Societe("SIVC", "Erium CI (ex Air Liquide CI)", "entreprise", "Cote d'Ivoire", ("AIR LIQUIDE CI",)),
    Societe("BOABF", "Bank of Africa Burkina Faso", "banque", "Burkina Faso", ("BANK OF AFRICA BF",)),
    Societe("BOAB", "Bank of Africa Benin", "banque", "Benin", ("BANK OF AFRICA BN",)),
    Societe("BOAC", "Bank of Africa Cote d'Ivoire", "banque", "Cote d'Ivoire", ("BANK OF AFRICA CI",)),
    Societe("BOAM", "Bank of Africa Mali", "banque", "Mali", ("BANK OF AFRICA ML",)),
    Societe("BOAN", "Bank of Africa Niger", "banque", "Niger", ("BANK OF AFRICA NG",)),
    Societe("BOAS", "Bank of Africa Senegal", "banque", "Senegal", ("BANK OF AFRICA SN",)),
    Societe("BBGC", "Bridge Bank Group Cote d'Ivoire", "banque", "Cote d'Ivoire", ("BBGCI",)),
    Societe("BNBC", "Bernabe Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("BERNABE CI",)),
    Societe("BICC", "BICI Cote d'Ivoire", "banque", "Cote d'Ivoire", ("BICI CI",)),
    Societe("BICB", "BIIC Benin", "banque", "Benin", ("BIIC",)),
    Societe("SDSC", "Africa Global Logistics CI (ex Bollore T&L)", "entreprise", "Cote d'Ivoire", ("BOLLORE TRANSPORT & LOGISTICS",)),
    Societe("CFAC", "CFAO Motors Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("CFAO MOTORS CI",)),
    Societe("CIEC", "CIE Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("CIE CI",)),
    Societe("CBIBF", "Coris Bank International", "banque", "Burkina Faso", ("CORIS BANK INTERNATIONAL",)),
    Societe("SEMC", "Eviosys Packaging Siem CI (ex Crown Siem)", "entreprise", "Cote d'Ivoire", ("CROWN SIEM CI",)),
    Societe("ECOC", "Ecobank Cote d'Ivoire", "banque", "Cote d'Ivoire", ("ECOBANK CI",)),
    Societe("ETIT", "Ecobank Transnational Incorporated", "banque", "Togo", ("ECOBANK TG",)),
    Societe("FTSC", "Filtisac Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("FILTISAC CI",)),
    Societe("LNBB", "Loterie Nationale du Benin", "entreprise", "Benin", ("LNB",)),
    Societe("NEIC", "NEI-CEDA Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("NEI-CEDA CI",)),
    Societe("NTLC", "Nestle Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("NESTLE CI",)),
    Societe("NSBC", "NSIA Banque Cote d'Ivoire", "banque", "Cote d'Ivoire", ("NSBC",)),
    Societe("ONTBF", "Onatel Burkina Faso", "entreprise", "Burkina Faso", ("ONATEL BF",)),
    Societe("ORGT", "Oragroup", "banque", "Togo", ("ORAGROUP",)),
    Societe("ORAC", "Orange Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("ORANGE CI",)),
    Societe("PALC", "Palm Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("PALM CI",)),
    Societe("SAFC", "SAFCA Cote d'Ivoire", "banque", "Cote d'Ivoire", ("SAFCA CI",)),
    Societe("SPHC", "SAPH Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SAPH CI",)),
    Societe("ABJC", "Servair Abidjan Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SERVAIR ABIDJAN CI",)),
    Societe("STAC", "SETAO Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SETAO CI",)),
    Societe("SGBC", "Societe Generale Cote d'Ivoire", "banque", "Cote d'Ivoire", ("SGCI",)),
    Societe("SIBC", "Societe Ivoirienne de Banque", "banque", "Cote d'Ivoire", ("SIB",)),
    Societe("CABC", "Sicable Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SICABLE",)),
    Societe("SICC", "SICOR Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SICOR",)),
    Societe("STBC", "SITAB Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SITAB",)),
    Societe("SMBC", "SMB Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SMB",)),
    Societe("SDCC", "SODECI Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SODECI",)),
    Societe("SOGC", "SOGB Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SOGB",)),
    Societe("SLBC", "Solibra Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SOLIBRA",)),
    Societe("SNTS", "Sonatel", "entreprise", "Senegal", ("SONATEL",)),
    Societe("SCRC", "Sucrivoire Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("SUCRIVOIRE",)),
    Societe("TTLC", "TotalEnergies Marketing Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("TOTAL",)),
    Societe("TTLS", "TotalEnergies Marketing Senegal", "entreprise", "Senegal",
            ("TOTAL SENEGAL S.A", "TOTALENERGIES MARKETING SN")),
    Societe("PRSC", "Tractafric Motors Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("TRACTAFRIC CI",)),
    Societe("UNLC", "Unilever Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("UNILEVER CI",)),
    Societe("UNXC", "Uniwax Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("UNIWAX CI",)),
    # Titre de référence déjà traité à la main : extrait uniquement pour valider le pipeline.
    Societe("SHEC", "Vivo Energy Cote d'Ivoire", "entreprise", "Cote d'Ivoire", ("VIVO ENERGY CI",)),
]
PAR_TICKER = {s.ticker: s for s in SOCIETES}
REFERENCE_VALIDATION = "SHEC"
