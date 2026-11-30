# -*- coding: utf-8 -*-
"""Génération du classeur Excel d'un titre, sur la trame du classeur de référence SHEC.

Bleu = donnée source saisie ; noir = formule (soldes, totaux, ratios) ; vert clair = contrôle.
Un total s'écrit en formule quand la somme des postes affichés retombe sur le total publié ;
sinon le total publié est saisi (bleu) et l'écart apparaît sur la ligne de contrôle.
"""

import datetime as dt

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from referentiel import AFFECTATION, LIBELLES_INTRA, MODELES, NOMBRE, PAR_ACTION, PAR_TICKER

ANNEES_FY = list(range(2020, 2026))
ANNEES_INTRA = list(range(2020, 2027))

NUM = "#,##0;\\(#,##0\\);\\-"
NUM1 = "#,##0.0;\\(#,##0.0\\);\\-"
NUM2 = "#,##0.00;\\(#,##0.00\\);\\-"
PCT = "0.0%;\\(0.0%\\);\\-"
BLEU, NOIR, GRIS, VERT, BLANC = "FF0000FF", "FF000000", "FF595959", "FF006100", "FFFFFFFF"
FOND = {"titre": "FF1F3864", "section": "FF2E5496", "entete": "FF8EAADB", "total": "FFF2F2F2",
        "controle": "FFEDF7ED", "saison": "FFE2EFDA", "projection": "FFFFF2CC"}
TRAIT = Border(bottom=Side(style="thin", color="FFD9D9D9"))


def _fill(cle):
    return PatternFill("solid", fgColor=FOND[cle])


def _font(taille=10, gras=False, italique=False, couleur=NOIR):
    return Font(name="Arial", size=taille, bold=gras, italic=italique, color=couleur)


def tolerance(publie):
    return max(1.0, 0.0005 * abs(publie))


class Feuille:
    """Écriture d'une feuille au format SHEC."""

    def __init__(self, wb, titre, base, titre_section, annees, colonnes_extra=("Var. 25/24", "TCAM 20-25"),
                 largeur_a=46):
        self.ws = wb.create_sheet(titre)
        self.base, self.annees = base, annees
        self.extra = list(colonnes_extra)
        self.ncol = 1 + len(annees) + len(self.extra)
        ws = self.ws
        ws.sheet_view.showGridLines = False
        ws.column_dimensions["A"].width = largeur_a
        for c in range(2, self.ncol + 1):
            ws.column_dimensions[get_column_letter(c)].width = 12.5
        soc = PAR_TICKER[base.ticker]
        activite = f"   |   {base.activite}" if base.activite else ""
        self.bandeau(1, "BASE DE DONNEES  -  TITRES BRVM", "titre", 15, 25.5)
        self.bandeau(2, f"{soc.nom}   |   BRVM : {soc.ticker}{activite}   |   millions {base.devise}", "titre", 10, 18,
                     gras=False)
        self.bandeau(4, titre_section, "section", 10, 18.75)
        self.ligne = 5

    # ---- briques
    def col(self, annee):
        return get_column_letter(2 + self.annees.index(annee))

    def bandeau(self, ligne, texte, fond, taille, hauteur, gras=True):
        ws = self.ws
        ws.merge_cells(start_row=ligne, start_column=1, end_row=ligne, end_column=self.ncol)
        c = ws.cell(ligne, 1, texte)
        c.font, c.fill = _font(taille, gras, couleur=BLANC), _fill(fond)
        c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws.row_dimensions[ligne].height = hauteur

    def entete_colonnes(self, libelle="en millions FCFA", annees=None, extra=None, figer=True):
        ws, ln = self.ws, self.ligne
        annees = self.annees if annees is None else annees
        extra = self.extra if extra is None else extra
        valeurs = [libelle.replace("FCFA", self.base.devise)] + [str(a) for a in annees] + list(extra)
        for i, v in enumerate(valeurs, 1):
            c = ws.cell(ln, i, v)
            c.font = _font(gras=True, couleur=NOIR if i == 1 else BLANC)
            c.fill, c.border = _fill("entete"), TRAIT
            c.alignment = Alignment(horizontal="left" if i == 1 else "center", indent=1 if i == 1 else 0)
        if figer:
            ws.freeze_panes = ws.cell(ln + 1, 2)
        self.ligne += 1
        return ln

    def libelle(self, texte, style="", indent=None):
        ws, ln = self.ws, self.ligne
        c = ws.cell(ln, 1, texte)
        c.border = TRAIT
        if style in ("total", "resultat", "section"):
            c.font = _font(gras=True)
            c.fill = _fill("entete" if style == "resultat" else "total")
            c.alignment = Alignment(indent=1 if indent is None else indent)
        elif style == "sous_total":
            c.font, c.alignment = _font(gras=True), Alignment(indent=1 if indent is None else indent)
        elif style in ("note", "controle", "info"):
            c.font = _font(9, italique=True, couleur=GRIS)
            c.alignment = Alignment(indent=2 if indent is None else indent)
            if style == "controle":
                c.fill = _fill("controle")
                c.alignment = Alignment(indent=1)
        else:
            c.font, c.alignment = _font(), Alignment(indent=2 if indent is None else indent)
        for i in range(2, self.ncol + 1):
            cc = ws.cell(ln, i)
            cc.border = TRAIT
            if style in ("total", "resultat", "section"):
                cc.fill = _fill("entete" if style == "resultat" else "total")
            if style == "controle":
                cc.fill = _fill("controle")
        return ln

    def cellule(self, ligne, colonne, valeur, saisie, style="", fmt=NUM):
        c = self.ws.cell(ligne, colonne if isinstance(colonne, int) else self._idx(colonne), valeur)
        gras = style in ("total", "resultat", "sous_total", "controle")
        couleur = VERT if style == "controle" else (BLEU if saisie else NOIR)
        taille, ital = (9, True) if style in ("note", "info") and not saisie else (10, False)
        c.font = _font(taille, gras, ital, GRIS if (style == "note" and not saisie) else couleur)
        c.number_format, c.alignment = fmt, Alignment(horizontal="right")
        return c

    @staticmethod
    def _idx(lettre):
        from openpyxl.utils import column_index_from_string
        return column_index_from_string(lettre)

    def variations(self, ligne, tcam=False, fmt=PCT, gras=False):
        a1, a0 = self.col(self.annees[-1]), self.col(self.annees[-2])
        nv = len(self.annees)
        c = self.ws.cell(ligne, 2 + nv,
                         f'=IF(OR({a1}{ligne}="",{a0}{ligne}=""),"",IFERROR({a1}{ligne}/{a0}{ligne}-1,""))')
        c.font, c.number_format, c.alignment = _font(gras=gras), fmt, Alignment(horizontal="right")
        if tcam and len(self.extra) > 1:
            p = self.col(self.annees[0])
            n = len(self.annees) - 1
            c = self.ws.cell(ligne, 3 + nv,
                             f'=IF(OR({a1}{ligne}="",{p}{ligne}=""),"",IFERROR(({a1}{ligne}/{p}{ligne})^(1/{n})-1,""))')
            c.font, c.number_format, c.alignment = _font(gras=gras), fmt, Alignment(horizontal="right")

    def note(self, texte):
        self.ligne += 1
        c = self.ws.cell(self.ligne, 1, texte)
        c.font = _font(9, italique=True, couleur=GRIS)
        self.ligne += 1


# --------------------------------------------------------------------------- tableaux de postes

class Grille:
    """Valeurs affichées et lignes des postes, partagées entre les feuilles (pour les formules)."""

    def __init__(self):
        self.val = {}        # (code, annee) -> valeur affichée
        self.lignes = {}     # code -> (feuille, ligne)
        self.ecarts_totaux = []


def ecrire_postes(f, postes, grille, periode="FY", controles=None):
    """Écrit une liste de postes ; renvoie {code: ligne}."""
    base, ws = f.base, f.ws
    controles = controles or {}
    entete_en_attente = None   # un titre de section ne s'écrit que si une ligne le suit
    for p in postes:
        if p.nature == "entete":
            entete_en_attente = p.libelle
            continue
        valeurs = {}
        if p.nature in ("saisie", "info"):
            for a in f.annees:
                v = base.v(p.code, periode, a)
                if v is not None:
                    valeurs[a] = (v, None)
            if not valeurs:
                continue
        else:
            presents = {a: [c for c in p.composants if (c, a) in grille.val and c in grille.lignes
                            and grille.lignes[c][0] is ws] for a in f.annees}
            couverture_max = max((len(c) for c in presents.values()), default=0)
            for a in f.annees:
                publie = base.v(p.code, periode, a) if p.nature == "total" else None
                comps = presents[a]
                if comps:
                    somme = sum(grille.val[(c, a)] for c in comps)
                    refs = "+".join(f"{f.col(a)}{grille.lignes[c][1]}" for c in comps)
                    if publie is None:
                        # Sans total publié, une année moins détaillée que les autres donnerait une somme partielle.
                        if len(comps) == couverture_max:
                            valeurs[a] = (somme, f"={refs}")
                    elif abs(somme - publie) <= tolerance(publie):
                        valeurs[a] = (somme, f"={refs}")
                    else:
                        valeurs[a] = (publie, None)
                        grille.ecarts_totaux.append((p.code, a, somme, publie))
                elif publie is not None:
                    valeurs[a] = (publie, None)
            if not valeurs:
                continue
        if entete_en_attente:
            f.libelle(entete_en_attente, "section")
            f.ligne += 1
            entete_en_attente = None
        style = "info" if p.nature == "info" else p.style
        ln = f.libelle(p.libelle, style, indent=3 if p.nature == "info" else None)
        fmt = NUM2 if p.unite == PAR_ACTION else NUM
        for a, (v, formule) in valeurs.items():
            f.cellule(ln, f.col(a), formule if formule else v, saisie=formule is None,
                      style=style if style != "info" else "", fmt=fmt)
            grille.val[(p.code, a)] = v
        grille.lignes[p.code] = (ws, ln)
        if p.unite not in (PAR_ACTION, NOMBRE) and len(f.extra) >= 1:
            f.variations(ln, tcam=p.tcam, gras=p.style in ("total", "resultat"))
        f.ligne += 1
        if p.code in controles:
            ligne_controle(f, p, grille, controles[p.code], periode)
    return grille


def ligne_controle(f, p, grille, libelle_publie, periode):
    """Ligne « publié (source) » + ligne de contrôle (somme des postes - publié)."""
    base, ws = f.base, f.ws
    publies = {a: base.v(p.code, periode, a) for a in f.annees}
    if not any(v is not None for v in publies.values()):
        return
    lp = f.libelle(libelle_publie, "note")
    for a, v in publies.items():
        if v is not None:
            f.cellule(lp, f.col(a), v, saisie=True)
    f.ligne += 1
    lc = f.libelle("Controle (somme des postes - publie, ecart <= 1 = arrondi)", "controle")
    for a, v in publies.items():
        comps = [c for c in p.composants if (c, a) in grille.val and c in grille.lignes and grille.lignes[c][0] is ws]
        if v is None or not comps:
            continue
        refs = "+".join(f"{f.col(a)}{grille.lignes[c][1]}" for c in comps)
        f.cellule(lc, f.col(a), f"=({refs})-{f.col(a)}{lp}", saisie=False, style="controle")
    f.ligne += 1


def ligne_ratio(f, libelle, numerateur, denominateur, grille, signe=""):
    lignes = grille.lignes
    if numerateur not in lignes or denominateur not in lignes:
        return
    ln = f.libelle(libelle, "note")
    for a in f.annees:
        if (numerateur, a) in grille.val and (denominateur, a) in grille.val:
            n, d = lignes[numerateur][1], lignes[denominateur][1]
            c = f.col(a)
            f.cellule(ln, c, f'=IFERROR({signe}{c}{n}/{c}{d},"")', saisie=False, style="note", fmt=PCT)
    f.ligne += 1


# --------------------------------------------------------------------------- feuilles

def feuille_resultat(wb, base, modele, grille):
    titre = ("COMPTE DE RESULTAT  -  detail OHADA & soldes intermediaires de gestion" if base.modele == "entreprise"
             else "COMPTE DE RESULTAT  -  plan comptable bancaire UMOA")
    f = Feuille(wb, "Compte de resultat", base, titre, ANNEES_FY)
    f.entete_colonnes()
    ecrire_postes(f, modele.cr, grille, controles={modele.resultat_net: "Resultat net publie (source)"})
    f.ligne += 1
    f.libelle("Marges (% du chiffre d'affaires)" if base.modele == "entreprise" else "Ratios (% du PNB)", "sous_total")
    f.ligne += 1
    if base.modele == "entreprise":
        ligne_ratio(f, "Marge d'exploitation", "XE", "XB", grille)
        ligne_ratio(f, "Marge nette", "XI", "XB", grille)
        ligne_ratio(f, "Marge brute d'exploitation (EBE)", "XD", "XB", grille)
    else:
        ligne_ratio(f, "Coefficient d'exploitation (charges generales / PNB)", "B_CHG_GEN", "B_PNB", grille, "-")
        ligne_ratio(f, "Cout du risque / PNB", "B_COUT_RISQUE", "B_PNB", grille, "-")
        ligne_ratio(f, "Marge nette (RN / PNB)", "B_RN", "B_PNB", grille)
    return f


def feuille_bilan(wb, base, modele, grille):
    f = Feuille(wb, "Bilan", base, "BILAN  (actif / passif, montants nets)", ANNEES_FY, ("Var. 25/24",))
    f.entete_colonnes()
    f.libelle("ACTIF", "section")
    f.ligne += 1
    ecrire_postes(f, modele.actif, grille, controles={modele.total_actif: "Total actif publie (source)"})
    f.libelle("PASSIF", "section")
    f.ligne += 1
    ecrire_postes(f, modele.passif, grille, controles={modele.total_passif: "Total passif publie (source)"})
    if modele.total_actif in grille.lignes and modele.total_passif in grille.lignes:
        ln = f.libelle("Controle (Total Actif - Total Passif)", "controle")
        la, lp = grille.lignes[modele.total_actif][1], grille.lignes[modele.total_passif][1]
        for a in f.annees:
            if (modele.total_actif, a) in grille.val and (modele.total_passif, a) in grille.val:
                c = f.col(a)
                f.cellule(ln, c, f"={c}{la}-{c}{lp}", saisie=False, style="controle")
        f.ligne += 1
    return f


def feuille_flux(wb, base, modele, grille):
    titre = ("TABLEAU DES FLUX DE TRESORERIE  (SYSCOHADA revise)" if base.modele == "entreprise"
             else "TABLEAU DES FLUX DE TRESORERIE")
    f = Feuille(wb, "Flux", base, titre, ANNEES_FY, ("Var. 25/24",))
    f.entete_colonnes()
    ecrire_postes(f, modele.flux, grille)
    ouv, var, clo = modele.flux_ouverture, modele.flux_variation, modele.cloture_flux.code
    f.ligne += 1
    if ouv in grille.lignes and var in grille.lignes:
        lc = f.libelle("Tresorerie a la cloture (calculee)", "sous_total")
        for a in f.annees:
            if (ouv, a) in grille.val and (var, a) in grille.val:
                c = f.col(a)
                f.cellule(lc, c, f"={c}{grille.lignes[ouv][1]}+{c}{grille.lignes[var][1]}", saisie=False,
                          style="sous_total")
        f.ligne += 1
        publies = {a: base.v(clo, "FY", a) for a in f.annees}
        if any(v is not None for v in publies.values()):
            lp = f.libelle("Tresorerie a la cloture (publiee)", "note")
            for a, v in publies.items():
                if v is not None:
                    f.cellule(lp, f.col(a), v, saisie=True)
            f.ligne += 1
            lk = f.libelle("Controle (cloture calculee - publiee)", "controle")
            for a, v in publies.items():
                if v is not None and (ouv, a) in grille.val and (var, a) in grille.val:
                    c = f.col(a)
                    f.cellule(lk, c, f"={c}{lc}-{c}{lp}", saisie=False, style="controle")
            f.ligne += 1
    return f


def feuille_affectation(wb, base, grille):
    f = Feuille(wb, "Affectation", base, "PROJET D'AFFECTATION DU RESULTAT & DIVIDENDE", ANNEES_FY, ("Var. 25/24",))
    f.entete_colonnes()
    ecrire_postes(f, AFFECTATION, grille)
    if "AF_DIVIDENDES" in grille.lignes and "AF_RESULTAT" in grille.lignes:
        ligne_ratio(f, "Taux de distribution (dividendes / RN)", "AF_DIVIDENDES", "AF_RESULTAT", grille)
    f.note(f"Dividende propose sur le resultat N, verse en N+1. Dividende par action en {base.devise}.")
    return f


TITRES_INTRA = [("T1", "Au 31 mars  (T1)"), ("S1", "Au 30 juin  (S1)"), ("9M", "Au 30 septembre  (9 mois)"),
                ("FY", "Au 31 decembre  (exercice complet)")]


def feuille_intra(wb, base, modele):
    f = Feuille(wb, "Intra-annuel", base, "DONNEES INTRA-ANNUELLES  (arretes trimestriels / semestriels)",
                ANNEES_INTRA, ())
    principal = base.indicateur_principal
    positions = {}
    for n, (per, titre) in enumerate(TITRES_INTRA, 1):
        f.libelle(f"5.{n}  {titre}", "section")
        f.ligne += 1
        f.entete_colonnes(figer=False)
        lignes = ([("KPI", f"{principal['nom']} ({principal['unite']})")] if principal else []) + \
                 [(c, LIBELLES_INTRA[c]) for c in modele.intra]
        for code, libelle in lignes:
            gras = code in (modele.chiffre_affaires, modele.resultat_net)
            ln = f.libelle(libelle, "")
            if gras:
                ws_cell = f.ws.cell(ln, 1)
                ws_cell.font = _font(gras=True)
            for a in f.annees:
                v = base.kv(principal["id"], per, a) if code == "KPI" else base.v(code, per, a)
                if v is not None:
                    c = f.cellule(ln, f.col(a), v, saisie=True, fmt=NUM1 if code == "KPI" else NUM)
                    if gras:
                        c.font = _font(gras=True, couleur=BLEU)
                    positions[(per, code)] = ln
            positions.setdefault((per, code), ln)
            f.ligne += 1
        f.ligne += 1
    f.note("Arretes intra-annuels : rapports d'activite (non audites) ; valeur retenue = publication d'origine. "
           "Exercice complet = etats financiers retenus.")
    return f, positions


def feuille_saisonnalite(wb, base, modele, positions):
    f = Feuille(wb, "Saisonnalite", base,
                "ETUDE DE SAISONNALITE  -  poids de chaque arrete dans l'exercice (cle mediane)",
                ANNEES_FY, ("Cle mediane", "Min - Max"))
    for i, texte in enumerate(["Ratio = arrete cumule / exercice de la meme annee (feuille Intra-annuel). "
                               "Cle = mediane des annees disponibles.",
                               "Lignes de resultat : exercices deficitaires exclus."]):
        c = f.ws.cell(5 + i, 1, texte)
        c.font = _font(9, italique=True, couleur=GRIS)
    f.ligne = 7
    principal = base.indicateur_principal
    etudes = []
    for code in modele.saisonnalite:
        etudes.append((code, LIBELLES_INTRA[code]))
        if code == modele.chiffre_affaires and principal and principal.get("cumulatif"):
            etudes.append(("KPI", principal["nom"]))
    resultats = {"XE", "XI", "B_RBE", "B_RN"}
    cles = {}
    for code, libelle in etudes:
        valeur = (lambda p, a: base.kv(principal["id"], p, a)) if code == "KPI" else \
                 (lambda p, a, c=code: base.v(c, p, a))
        lignes_bloc = []
        for per in ("T1", "S1", "9M"):
            colonnes = [a for a in f.annees if valeur(per, a) is not None and valeur("FY", a) not in (None, 0)
                        and not (code in resultats and valeur("FY", a) <= 0)]
            if colonnes:
                lignes_bloc.append((per, colonnes))
        if not lignes_bloc:
            continue
        ln = f.ligne
        for i, v in enumerate([libelle] + [str(a) for a in f.annees] + ["Cle mediane", "Min - Max"], 1):
            c = f.ws.cell(ln, i, v)
            c.font, c.fill, c.border = _font(gras=True), _fill("saison"), TRAIT
            c.alignment = Alignment(horizontal="left" if i == 1 else "center", indent=1 if i == 1 else 0)
        f.ligne += 1
        for per, colonnes in lignes_bloc:
            lr = f.ligne
            f.ws.cell(lr, 1, f"{per} / exercice").font = _font()
            for i in range(1, f.ncol + 1):
                f.ws.cell(lr, i).fill, f.ws.cell(lr, i).border = _fill("saison"), TRAIT
            for a in colonnes:
                c = f.col(a)
                li, lf = positions[(per, code)], positions[("FY", code)]
                f.cellule(lr, c, f"=IFERROR('Intra-annuel'!{c}{li}/'Intra-annuel'!{c}{lf},\"\")", saisie=False,
                          fmt=PCT)
            plage = f"{f.col(f.annees[0])}{lr}:{f.col(f.annees[-1])}{lr}"
            k = f.ws.cell(lr, 2 + len(f.annees), f'=IFERROR(MEDIAN({plage}),"")')
            k.font, k.number_format = _font(gras=True), PCT
            m = f.ws.cell(lr, 3 + len(f.annees),
                          f'=IFERROR(TEXT(MIN({plage}),"0.0%")&" - "&TEXT(MAX({plage}),"0.0%"),"")')
            m.font, m.alignment = _font(9, italique=True, couleur=GRIS), Alignment(horizontal="center")
            cles[(code, per)] = (lr, 2 + len(f.annees))
            f.ligne += 1
        f.ligne += 1

    # Projection de l'exercice en cours à partir du dernier arrêté disponible.
    annee = ANNEES_INTRA[-1]
    dernier = next((per for per in ("9M", "S1", "T1")
                    if base.v(modele.chiffre_affaires, per, annee) is not None
                    and (modele.chiffre_affaires, per) in cles), None)
    if dernier:
        f.ligne += 1
        f.bandeau(f.ligne, f"PROJECTION EXERCICE {annee}  (illustration : arrete {dernier} {annee} / cle mediane "
                           f"{dernier})", "section", 10, 18.75)
        f.ligne += 1
        entetes = ["Indicateur", f"{dernier} {annee}", f"Cle mediane {dernier}", f"{annee} estime",
                   f"{annee - 1} reel", "Var. e/reel"]
        for i, v in enumerate(entetes, 1):
            c = f.ws.cell(f.ligne, i, v)
            c.font = _font(gras=True, couleur=BLANC)
            c.fill, c.border = _fill("entete"), TRAIT
        f.ligne += 1
        ci = get_column_letter(2 + ANNEES_INTRA.index(annee))
        cp = get_column_letter(2 + ANNEES_INTRA.index(annee - 1))
        for code, libelle in etudes:
            if (code, dernier) not in cles or positions.get((dernier, code)) is None:
                continue
            val = base.kv(principal["id"], dernier, annee) if code == "KPI" else base.v(code, dernier, annee)
            if val is None:
                continue
            ln = f.ligne
            lk, ck = cles[(code, dernier)]
            f.ws.cell(ln, 1, libelle).font = _font()
            f.cellule(ln, 2, f"='Intra-annuel'!{ci}{positions[(dernier, code)]}", saisie=False)
            f.cellule(ln, 3, f"={get_column_letter(ck)}{lk}", saisie=False, fmt=PCT)
            f.cellule(ln, 4, f'=IFERROR(B{ln}/C{ln},"")', saisie=False, style="sous_total")
            if positions.get(("FY", code)):
                f.cellule(ln, 5, f"='Intra-annuel'!{cp}{positions[('FY', code)]}", saisie=False)
                f.cellule(ln, 6, f'=IFERROR(D{ln}/E{ln}-1,"")', saisie=False, fmt=PCT)
            for i in range(1, 7):
                f.ws.cell(ln, i).fill, f.ws.cell(ln, i).border = _fill("projection"), TRAIT
            f.ligne += 1
        if dernier != "9M":
            f.note(f"La cle 9M (plus fiable) remplacera la cle {dernier} des l'arrete 30/09/{annee}.")
    return f


def feuille_indicateurs(wb, base):
    f = Feuille(wb, "Indicateurs", base, "INDICATEURS D'ACTIVITE  (specifiques a la societe)", ANNEES_INTRA, ())
    if not base.indicateurs:
        f.note("Aucun indicateur d'activite chiffre dans les publications exploitees.")
        return f
    for nature, titre in (("operationnel", "INDICATEURS OPERATIONNELS"),
                          ("financier", "AGREGATS DE PRESENTATION DE LA SOCIETE (pour memoire)")):
        liste = [k for k in base.indicateurs if k.get("nature") == nature]
        if not liste:
            continue
        f.libelle(titre, "section")
        f.ligne += 1
        for k in liste:
            periodes = [(per, lib) for per, lib in (("T1", "Au 31 mars"), ("S1", "Au 30 juin"),
                                                    ("9M", "Au 30 septembre"), ("FY", "Exercice"))
                        if any(base.kv(k["id"], per, a) is not None for a in f.annees)]
            mensuel = {(a, m): base.kv(k["id"], f"M{m:02d}", a) for a in f.annees for m in range(1, 13)}
            annees_mois = [a for a in f.annees if any(mensuel[(a, m)] is not None for m in range(1, 13))]
            if not periodes and not annees_mois:
                continue
            type_ = "flux cumule" if k.get("cumulatif") else "stock a date"
            marque = "  [indicateur principal]" if k.get("principal") else ""
            if periodes:
                f.entete_colonnes(f"{k['nom']} ({k['unite']}) - {type_}{marque}", figer=False)
                for per, lib in periodes:
                    ln = f.libelle(lib, "")
                    for a in f.annees:
                        v = base.kv(k["id"], per, a)
                        if v is not None:
                            f.cellule(ln, f.col(a), v, saisie=True, fmt=NUM1)
                    f.ligne += 1
                f.ligne += 1
            if annees_mois:
                # Série mensuelle (ex. prix à la pompe) : une ligne par année, une colonne par mois.
                ln = f.ligne
                for i, v in enumerate([f"{k['nom']} ({k['unite']}) - mensuel"] + MOIS, 1):
                    c = f.ws.cell(ln, i, v)
                    c.font = _font(gras=True, couleur=NOIR if i == 1 else BLANC)
                    c.fill, c.border = _fill("entete"), TRAIT
                    c.alignment = Alignment(horizontal="left" if i == 1 else "center", indent=1 if i == 1 else 0)
                    if i > f.ncol:
                        f.ws.column_dimensions[get_column_letter(i)].width = 10
                f.ligne += 1
                for a in annees_mois:
                    ln = f.libelle(str(a), "")
                    for m in range(1, 13):
                        if mensuel[(a, m)] is not None:
                            f.cellule(ln, 1 + m, mensuel[(a, m)], saisie=True, fmt=NUM2)
                    f.ligne += 1
                f.ligne += 1
    return f


MOIS = ["Janv", "Fev", "Mars", "Avr", "Mai", "Juin", "Juil", "Aout", "Sept", "Oct", "Nov", "Dec"]


def feuille_sources(wb, base, grille):
    ws = wb.create_sheet("Sources & ecarts")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEFG", (62, 18, 12, 12, 22, 9, 70)):
        ws.column_dimensions[col].width = w
    ligne = [1]

    def titre(texte):
        ws.merge_cells(start_row=ligne[0], start_column=1, end_row=ligne[0], end_column=7)
        c = ws.cell(ligne[0], 1, texte)
        c.font, c.fill = _font(gras=True, couleur=BLANC), _fill("section")
        ligne[0] += 1

    def entete(valeurs):
        for i, v in enumerate(valeurs, 1):
            c = ws.cell(ligne[0], i, v)
            c.font, c.fill, c.border = _font(gras=True), _fill("entete"), TRAIT
        ligne[0] += 1

    def rangee(valeurs, fmts=None):
        for i, v in enumerate(valeurs, 1):
            c = ws.cell(ligne[0], i, v)
            c.font, c.border = _font(9), TRAIT
            if fmts and fmts.get(i):
                c.number_format = fmts[i]
        ligne[0] += 1

    titre("DOCUMENTS EXPLOITES  (publications officielles brvm.org)")
    entete(["Fichier", "Type", "Statut", "Perimetre", "Periodes", "Valeurs", "Remarques / erreur"])
    for d in sorted(base.documents, key=lambda d: d["fichier"]):
        rangee([d["fichier"], d["type"], d["statut"], d["perimetre"], d["periodes"], d["valeurs"],
                d["erreur"] or d["remarques"]])
    ligne[0] += 1
    titre("ECARTS ENTRE SOURCES  (valeur retenue vs autre publication de la meme donnee)")
    entete(["Poste", "Periode", "Retenu", "Autre", "Ecart", "", "Sources (retenue | autre)"])
    modele = MODELES[base.modele]
    for e in sorted(base.ecarts, key=lambda e: (e["exercice"], e["periode"], e["code"])):
        poste = modele.postes.get(e["code"])
        libelle = f"{e['code']} - {poste.libelle}" if poste else e["code"]
        rangee([libelle, f"{e['periode']} {e['exercice']}", e["retenu"], e["autre"], e["retenu"] - e["autre"], "",
                f"{e['source_retenue']}  |  {e['autre_source']} ({e['role_autre']})"],
               {3: NUM1, 4: NUM1, 5: NUM1})
    if not base.ecarts:
        rangee(["Aucun ecart significatif entre sources."])
    ligne[0] += 1
    titre("TOTAUX PUBLIES DIFFERENTS DE LA SOMME DES POSTES  (total publie conserve)")
    entete(["Poste", "Exercice", "Somme postes", "Publie", "Ecart", "", ""])
    for code, a, somme, publie in grille.ecarts_totaux:
        poste = modele.postes.get(code)
        rangee([f"{code} - {poste.libelle if poste else ''}", a, somme, publie, somme - publie],
               {3: NUM1, 4: NUM1, 5: NUM1})
    if not grille.ecarts_totaux:
        rangee(["Aucun."])
    ligne[0] += 1
    titre("ALERTES A VERIFIER")
    for a in base.alertes or ["Aucune."]:
        rangee([a])
    return ws


def feuille_sommaire(wb, base, grille):
    ws = wb.active
    ws.title = "Sommaire"
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 22
    for c in "BCDEFGHI":
        ws.column_dimensions[c].width = 12.5
    soc = PAR_TICKER[base.ticker]
    modele = MODELES[base.modele]

    def bandeau(ligne, texte, fond, taille, gras=True):
        ws.merge_cells(start_row=ligne, start_column=1, end_row=ligne, end_column=9)
        c = ws.cell(ligne, 1, texte)
        c.font, c.fill = _font(taille, gras, couleur=BLANC), _fill(fond)
        c.alignment = Alignment(horizontal="left", vertical="center", indent=1)

    activite = f"   |   {base.activite}" if base.activite else ""
    bandeau(1, "BASE DE DONNEES  -  TITRES BRVM", "titre", 15)
    bandeau(2, f"{soc.nom}   |   BRVM : {soc.ticker}{activite}   |   millions {base.devise}", "titre", 10, gras=False)
    bandeau(4, "SOMMAIRE & NOTES", "section", 10)
    ws.row_dimensions[1].height = 25.5

    fy = sorted({a for (c, p, a) in base.valeurs if p == "FY" and a in ANNEES_FY})
    intra = sorted({(a, p) for (c, p, a) in base.valeurs if p in ("T1", "S1", "9M")})
    statuts = {}
    for a in fy:
        f = base.valeurs.get((modele.resultat_net, "FY", a)) or base.valeurs.get((modele.total_actif, "FY", a))
        if f:
            statuts[a] = ("provisoire" if (f.role == "principal" and f.statut == "provisoire") else
                          "rapport d'activite" if f.doc_type == "rapport_activite" else "audite / approuve")
    ecart_rn = max((abs(s - p) for c, a, s, p in grille.ecarts_totaux if c == modele.resultat_net), default=0)
    ecart_bilan = max((abs(grille.val.get((modele.total_actif, a), 0) - grille.val.get((modele.total_passif, a), 0))
                       for a in fy if (modele.total_actif, a) in grille.val and (modele.total_passif, a) in grille.val),
                      default=None)
    principal = base.indicateur_principal
    autres = len(base.indicateurs) - (1 if principal else 0)
    intra_txt = (f"arretes intra-annuels {intra[0][1]} {intra[0][0]} a {intra[-1][1]} {intra[-1][0]}" if intra
                 else "aucun arrete intra-annuel")
    feuilles = " | ".join(s.title for s in wb.worksheets if s.title != "Sommaire")
    lignes = [
        ("Perimetre", f"Comptes {'consolides' if base.perimetre == 'consolide' else 'sociaux'} {soc.nom} "
                      f"(BRVM : {soc.ticker}). Exercices {fy[0]} a {fy[-1]}, {intra_txt}." if fy else
                      f"{soc.nom} (BRVM : {soc.ticker}) : aucun exercice complet exploitable."),
        ("Unite", f"millions {base.devise} ; dividende par action en {base.devise} ; indicateurs d'activite dans leur "
                  f"unite propre."),
        ("Variations", "glissement annuel (vs meme periode N-1), conformement a la convention d'analyse de marche."),
        None,
        ("Feuilles", feuilles),
        ("Legende couleurs", "Bleu = donnee source saisie   -   Noir = formule (soldes, totaux, ratios)   -   "
                             "Vert clair = ligne de controle"),
        None,
        ("Sources - annuel", f"Publications officielles deposees sur brvm.org ({len(base.documents)} documents "
                             f"exploites, detail feuille 'Sources & ecarts')."),
        ("Statut", " ; ".join(f"{a} : {s}" for a, s in sorted(statuts.items(), reverse=True)) or "-"),
        ("Controles", f"CR : total publie conserve quand la somme des postes differe (ecart max {ecart_rn:,.0f}). "
                      + (f"Bilan : actif - passif = {ecart_bilan:,.0f} au plus." if ecart_bilan is not None
                         else "Bilan : totaux incomplets.")),
        None,
        ("Ecarts connus", f"{len(base.ecarts)} ecart(s) entre publications d'une meme donnee, "
                          f"{len(grille.ecarts_totaux)} total(aux) publie(s) different(s) de la somme des postes, "
                          f"{len(base.alertes)} alerte(s) : voir feuille 'Sources & ecarts'."),
        ("Choix des valeurs", "Exercice : etats financiers audites (y compris la colonne N-1 des comptes suivants) "
                              "avant comptes provisoires. Intra-annuel : publication d'origine avant colonne N-1 "
                              "revisee."),
        ("Indicateurs", (f"Indicateur principal : {principal['nom']} ({principal['unite']}). " if principal else
                         "Pas d'indicateur principal publie regulierement. ") + f"{autres} autre(s) : feuille "
                                                                               f"'Indicateurs'."),
        ("Intra-annuel", "Rapports d'activite trimestriels/semestriels (tableaux d'activite et de resultat), "
                         "non audites."),
        ("Saisonnalite", "Cle = mediane (arrete / exercice). Exercices deficitaires exclus des lignes de resultat."),
        ("Extraction", f"Automatique par IA (Claude Opus 5.5) depuis les PDF officiels, le "
                       f"{dt.date.today():%d/%m/%Y}. Verifier en priorite les alertes et les ecarts."),
        ("Extension", "Trame reproductible : meme structure que le classeur SHEC (Vivo Energy CI)."),
    ]
    ln = 5
    for item in lignes:
        if item is None:
            ln += 1
            continue
        a, b = item
        ws.cell(ln, 1, a).font = _font(gras=True)
        ws.cell(ln, 1).alignment = Alignment(indent=1, vertical="top")
        ws.merge_cells(start_row=ln, start_column=2, end_row=ln, end_column=9)
        c = ws.cell(ln, 2, b)
        c.font, c.alignment = _font(9, italique=True, couleur=GRIS), Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[ln].height = 15 if len(b) < 110 else 15 * (1 + len(b) // 110)
        ln += 1


def generer_classeur(base, chemin):
    modele = MODELES[base.modele]
    wb = Workbook()
    grille = Grille()
    feuille_resultat(wb, base, modele, grille)
    feuille_bilan(wb, base, modele, grille)
    feuille_flux(wb, base, modele, grille)
    feuille_affectation(wb, base, grille)
    _, positions = feuille_intra(wb, base, modele)
    feuille_saisonnalite(wb, base, modele, positions)
    feuille_indicateurs(wb, base)
    feuille_sources(wb, base, grille)
    feuille_sommaire(wb, base, grille)   # en dernier : il résume les autres feuilles
    chemin.parent.mkdir(parents=True, exist_ok=True)
    wb.save(chemin)
    return grille
