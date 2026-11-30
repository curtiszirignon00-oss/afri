# -*- coding: utf-8 -*-
"""Extraction des chiffres d'un PDF par Claude (sortie JSON contrainte par schéma).

Chaque PDF donne un fichier JSON dans <sortie>/extractions/<TICKER>/ : c'est le cache de la
facturation API. Un PDF déjà extrait n'est jamais renvoyé, sauf avec --forcer.
"""

import base64
import csv
import hashlib
import json
import os
import re
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from referentiel import MODELES, PAR_TICKER, SOCIETES

MODELE_IA = "claude-opus-5-5"
MAX_TOKENS = 64000
# Tarifs Claude Opus 5.5 en $ par million de jetons (le traitement par lots divise par deux).
PRIX = {"entree": 4.00, "sortie": 20.00, "cache_ecriture": 5.00, "cache_lecture": 0.20}

PAGES_MAX_SANS_FILTRE = 60     # au-delà, on ne garde que les pages utiles
PAGES_TEXTE_GARDEES = 40
PAGES_SCAN_GARDEES = 40
TAILLE_MAX_OCTETS = 20 * 1024 * 1024  # marge sous la limite de 32 Mo par requête (base64 +33 %)

RE_FICHIER = re.compile(r"^(\d{4})-(\d) (\S+) - (.*)\.pdf$", re.IGNORECASE)
# Période indiquée par le nom de fichier -> (libellé de période, durée en mois)
PERIODE_FICHIER = {"T1": ("T1", 3), "T2": ("S1", 6), "S1": ("S1", 6), "T3": ("9M", 9),
                   "T4": ("FY", 12), "S2": ("FY", 12), "Annuel": ("FY", 12)}


def normaliser(s):
    s = unicodedata.normalize("NFKD", s.replace("’", "'"))
    return re.sub(r"\s+", " ", "".join(c for c in s if not unicodedata.combining(c)).lower())


# --------------------------------------------------------------------------- inventaire des PDF

@dataclass
class Document:
    ticker: str
    dossier: str
    fichier: str
    chemin: Path
    annee: int
    periode_fichier: str     # T1, S1, T3, Annuel...
    titre: str
    date_publication: str    # AAAA-MM-JJ si connue, sinon estimation

    @property
    def cle(self):
        return f"{self.dossier}/{self.fichier}"

    @property
    def nom_json(self):
        h = hashlib.sha1(self.cle.encode("utf-8")).hexdigest()[:8]
        return f"{Path(self.fichier).stem[:80]}_{h}.json"


def _dates_publication(source):
    """Date de dépôt BRVM (préfixe AAAAMMJJ de l'URL) par fichier, d'après manifest.csv du téléchargement."""
    dates = {}
    manifest = source / "manifest.csv"
    if not manifest.exists():
        return dates
    with open(manifest, newline="", encoding="utf-8-sig") as f:
        for ligne in csv.DictReader(f, delimiter=";"):
            m = re.search(r"/(20\d{2})(\d{2})(\d{2})[_-]", ligne.get("url", ""))
            if ligne.get("fichier") and m:
                dates[ligne["fichier"].replace("\\", "/")] = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return dates


def inventaire(source, tickers=None):
    source = Path(source)
    dates = _dates_publication(source)
    # Estimation quand le fichier BRVM ne porte pas de date : mois typique de publication.
    mois_type = {"T1": 5, "T2": 8, "S1": 9, "T3": 11}
    docs = []
    for soc in SOCIETES:
        if tickers and soc.ticker not in tickers:
            continue
        for dossier in soc.dossiers:
            d = source / dossier
            if not d.is_dir():
                continue
            for f in sorted(os.listdir(d)):
                m = RE_FICHIER.match(f)
                if not m:
                    continue
                annee, code, titre = int(m.group(1)), m.group(3), m.group(4)
                date = dates.get(f"{dossier}/{f}")
                if not date:
                    date = (f"{annee + 1}-04-30" if code in ("Annuel", "T4", "S2")
                            else f"{annee}-{mois_type.get(code, 12):02d}-28")
                docs.append(Document(soc.ticker, dossier, f, d / f, annee, code, titre, date))
    return docs


def a_ignorer(doc):
    """Documents sans chiffres utiles : rapports RSE (développement durable)."""
    return re.search(r"\bRSE\b", doc.titre) is not None


# --------------------------------------------------------------------------- préparation du PDF

MOTS_CLES = ["bilan", "actif", "passif", "compte de resultat", "chiffre d'affaires", "resultat net",
             "produit net bancaire", "flux de tresorerie", "tresorerie", "capitaux propres", "affectation",
             "dividende", "valeur ajoutee", "excedent brut", "resultat d'exploitation", "chiffres cles",
             "volume", "production", "tonnes", "abonnes", "effectif", "en millions", "fcfa", "exercice",
             "creances", "depots", "credits", "cout du risque", "tableau d'activite"]


def _score_page(texte):
    t = normaliser(texte)
    mots = sum(t.count(k) for k in MOTS_CLES)
    nombres = len(re.findall(r"\d[\d  .,]{3,}", t))
    return mots * 3 + min(nombres / 20, 10)


def preparer_pdf(chemin):
    """Renvoie (octets du PDF à envoyer, pages totales, pages envoyées)."""
    doc = pymupdf.open(chemin)
    n = doc.page_count
    textes = [doc[i].get_text("text") for i in range(n)]
    est_texte = [len(t.strip()) >= 200 for t in textes]
    if n > PAGES_MAX_SANS_FILTRE:
        pages_texte = sorted((i for i in range(n) if est_texte[i]), key=lambda i: -_score_page(textes[i]))
        pages_texte = [i for i in pages_texte[:PAGES_TEXTE_GARDEES] if _score_page(textes[i]) > 0]
        pages_scan = [i for i in range(n) if not est_texte[i]][:PAGES_SCAN_GARDEES]
        garder = sorted(set(pages_texte) | set(pages_scan))
    else:
        garder = list(range(n))

    if garder == list(range(n)) and os.path.getsize(chemin) <= TAILLE_MAX_OCTETS:
        doc.close()
        return Path(chemin).read_bytes(), n, n

    # Reconstruction : pages texte telles quelles, pages scannées ré-échantillonnées en JPEG 150 dpi.
    neuf = pymupdf.open()
    for i in garder:
        if est_texte[i]:
            neuf.insert_pdf(doc, from_page=i, to_page=i)
        else:
            page = doc[i]
            image = page.get_pixmap(dpi=150).tobytes("jpeg", jpg_quality=80)
            p = neuf.new_page(width=page.rect.width, height=page.rect.height)
            p.insert_image(p.rect, stream=image)
    octets = neuf.tobytes(garbage=3, deflate=True)
    neuf.close()
    doc.close()
    return octets, n, len(garder)


# --------------------------------------------------------------------------- consignes et schéma

REGLES = """Tu es analyste financier spécialiste des sociétés cotées à la BRVM (zone UEMOA). À partir d'une publication officielle (états financiers, rapport d'activité trimestriel ou semestriel, rapport annuel, rapport des commissaires aux comptes, communiqué), tu extrais les chiffres qui alimentent une base de données de valeurs mobilières. L'exactitude prime sur l'exhaustivité : tu ne recopies que ce qui est imprimé, tu ne calcules rien, tu ne complètes aucune case vide. Un chiffre absent ou illisible est omis.

## Ce qu'il faut extraire
1. Toutes les périodes présentes en colonnes : la période principale ET les comparatifs (exercice N-1, colonne « 31/12/N-1 » des rapports trimestriels, trimestre de l'année précédente...). Ignore les colonnes de budget, prévision, objectif, de variation (en valeur ou en %) et les ratios.
2. Les lignes des tableaux financiers, rattachées aux codes du référentiel ci-dessous (champ "valeurs").
3. Les indicateurs propres à l'activité de la société (champ "indicateurs") : volumes vendus, production, tonnages, capacités, parc d'abonnés ou de clients, énergie ou eau produite / vendue, nombre de véhicules vendus, mises des jeux, effectifs, nombre d'agences, prix moyens, etc. Ce sont, pour chaque entreprise, les équivalents des « volumes » d'un distributeur pétrolier : cherche-les dans les tableaux d'activité ET dans les commentaires de la direction, en recopiant le libellé et l'unité du document. Y vont aussi (nature "financier") les agrégats propres à la présentation de la société qui n'ont pas de code (marge brute avant transport, EBITDA, chiffre d'affaires par activité ou par pays...). Pour une banque, les encours de crédits et de dépôts vont dans les codes BA_CLIENT et BP_CLIENT, pas dans les indicateurs.
4. L'affectation du résultat et le dividende quand le document les donne (codes AF_*, DPA_*, NB_ACTIONS).

## Rattachement aux codes
- Prends le code dont le libellé correspond à la ligne du document. Les états SYSCOHADA révisés impriment souvent la référence officielle (TA, RA, XB, AD, DZ...) dans une colonne « REF » : sers-t'en.
- Un agrégat du document qui regroupe plusieurs postes du référentiel (ex. « Primes et réserves ») va sur le code du premier poste concerné ; ne le répartis jamais toi-même.
- Une ligne de montant sans code exact, fréquente dans les présentations résumées (« Autres immobilisations financières », « Autres actifs circulants », « Autres passifs circulants », « Autres capitaux propres »...), va sur le code du poste détaillé le plus proche qui l'englobe (AR, BJ, DM, CG...). Plusieurs lignes peuvent ainsi partager un code : extrais-les toutes, une entrée par ligne avec son libellé, la base les additionne. Ne mets jamais un sous-total et ses propres composantes sur le même code. Le but : la somme des postes extraits doit retomber sur les totaux publiés.
- Les totaux et soldes publiés (chiffre d'affaires, valeur ajoutée, EBE, résultats, totaux de bilan, PNB, variation de trésorerie...) s'extraient aussi avec leur code : ils servent de contrôle.
- Restent hors de "valeurs" les lignes qui ne sont pas des montants du tableau (ratios, pourcentages, effectifs, prix unitaires) : les indicateurs d'activité vont dans "indicateurs".
- "libelle" : libellé exact de la ligne dans le document, abrégé si long.

## Signes
- Produits et soldes : avec leur signe réel (une perte est négative).
- Charges : NÉGATIVES, même quand le document les imprime sans signe dans une section « charges ». Un montant entre parenthèses est négatif.
- Variations de stocks (RB, RD, RF) et production stockée (TE) : signe de leur contribution au résultat (+ si elle l'augmente). Contrôle-toi : avec tes signes, la somme des postes doit retomber sur les soldes publiés (marge, valeur ajoutée, EBE).
- Coût du risque bancaire : négatif pour une charge nette.
- Tableau des flux : encaissements positifs ; décaissements (acquisitions, remboursements, dividendes versés) négatifs.
- Bilan : montants NETS. Si le document donne Brut / Amortissements / Net, prends Net ; le brut du total de l'actif immobilisé va dans AZ_BRUT.

## Unités et devise
- Recopie les nombres tels qu'imprimés, sans conversion, et donne l'unité du tableau : "unites" (montants en FCFA entiers), "milliers", "millions" ou "milliards". Lis l'en-tête (« en millions de FCFA », « en milliers », « en FCFA ») ; à défaut, déduis-la de l'ordre de grandeur (un chiffre d'affaires de 600 707 830 161 est en unités).
- Un document qui mélange plusieurs unités : un tableau par unité.
- DPA_BRUT et DPA_NET sont en FCFA par action, NB_ACTIONS en nombre de titres : valeur telle qu'imprimée, quelle que soit l'unité du tableau.
- Devise : FCFA sauf mention contraire (certains groupes publient en dollars US ou en euros).

## Périodes
- Chaque période : date de fin (AAAA-MM-JJ), durée en mois du cumul depuis le début de l'exercice (3, 6, 9 ou 12) et exercice. Une colonne « 31/12/N-1 » d'un rapport trimestriel est une période de 12 mois.
- Un trimestre isolé (non cumulé) garde sa durée réelle de 3 mois et sa date de fin.
- Un indicateur mensuel (prix à la pompe du mois, volume d'un mois) : période de durée 1, date de fin = dernier jour du mois. Extrais tous les mois publiés.
- Identifiants libres et courts (P1, P2...), référencés par les valeurs et les indicateurs.

## Description du document
- type : etats_financiers (états financiers annuels ou semestriels, y compris ceux joints au rapport des commissaires aux comptes), rapport_activite (rapport ou tableau d'activité trimestriel, semestriel ou annuel), rapport_annuel (rapport annuel ou de gestion complet), communique, attestation_cac (attestation ou rapport des CAC sans états chiffrés), autre.
- statut : audite (comptes certifiés ou approuvés), provisoire (comptes arrêtés mais pas encore certifiés), non_audite (rapport d'activité), inconnu.
- Pour chaque tableau : perimetre "social" (comptes de la société) ou "consolide" (groupe) ; referentiel SYSCOHADA, PCB_UMOA (plan comptable bancaire), IFRS ou autre ; page (numéro de page dans le PDF reçu, à partir de 1).
- remarques : une ou deux phrases sur ce qui aide à exploiter le document (comparatif retraité, document « annule et remplace », chiffres illisibles, période inhabituelle, reclassement signalé). Chaîne vide sinon.

## Référentiel des codes ({modele})
{codes}
"""


def _liste_codes(modele):
    lignes = []
    for p in modele.tous_les_postes():
        if p.code and p.extractible:
            aide = f" ({p.aide})" if p.aide else ""
            lignes.append(f"{p.code} : {p.libelle}{aide}")
    return "\n".join(lignes)


def consignes(nom_modele):
    m = MODELES[nom_modele]
    titre = ("entreprises, SYSCOHADA révisé" if nom_modele == "entreprise"
             else "banques et établissements financiers, plan comptable bancaire UMOA ; "
                  "pour des comptes IFRS, rattache chaque ligne au poste équivalent")
    return REGLES.replace("{modele}", titre).replace("{codes}", _liste_codes(m))


def _objet(proprietes):
    return {"type": "object", "properties": proprietes, "required": list(proprietes), "additionalProperties": False}


def schema(nom_modele):
    m = MODELES[nom_modele]
    codes = [p.code for p in m.tous_les_postes() if p.code and p.extractible]
    texte, entier, nombre = {"type": "string"}, {"type": "integer"}, {"type": "number"}
    return _objet({
        "document": _objet({
            "type": {"type": "string", "enum": ["etats_financiers", "rapport_activite", "rapport_annuel",
                                                 "communique", "attestation_cac", "autre"]},
            "statut": {"type": "string", "enum": ["audite", "provisoire", "non_audite", "inconnu"]},
            "devise": texte,
            "annule_et_remplace": {"type": "boolean"},
            "remarques": texte,
        }),
        "periodes": {"type": "array", "items": _objet({
            "id": texte, "date_fin": {"type": "string", "format": "date"}, "duree_mois": entier, "exercice": entier})},
        "tableaux": {"type": "array", "items": _objet({
            "id": texte, "titre": texte, "page": entier,
            "perimetre": {"type": "string", "enum": ["social", "consolide"]},
            "referentiel": {"type": "string", "enum": ["SYSCOHADA", "PCB_UMOA", "IFRS", "autre"]},
            "unite": {"type": "string", "enum": ["unites", "milliers", "millions", "milliards"]}})},
        "valeurs": {"type": "array", "items": _objet({
            "tableau": texte, "code": {"type": "string", "enum": codes}, "periode": texte,
            "valeur": nombre, "libelle": texte})},
        "indicateurs": {"type": "array", "items": _objet({
            "nom": texte, "unite": texte, "nature": {"type": "string", "enum": ["operationnel", "financier"]},
            "periode": texte, "valeur": nombre, "page": entier})},
    })


def parametres_requete(doc, octets, effort):
    soc = PAR_TICKER[doc.ticker]
    consigne = (f"Société : {soc.nom} (BRVM : {soc.ticker}, {soc.pays}). Modèle : {soc.modele}.\n"
                f"Fichier : « {doc.fichier} » (rubrique BRVM : {doc.periode_fichier} {doc.annee}).\n"
                "Extrais les données de ce document selon les règles.")
    return {
        "model": MODELE_IA,
        "max_tokens": MAX_TOKENS,
        # Consignes identiques pour tous les PDF d'un même modèle : mises en cache.
        "system": [{"type": "text", "text": consignes(soc.modele), "cache_control": {"type": "ephemeral"}}],
        "messages": [{"role": "user", "content": [
            {"type": "document", "source": {"type": "base64", "media_type": "application/pdf",
                                            "data": base64.standard_b64encode(octets).decode("ascii")}},
            {"type": "text", "text": consigne},
        ]}],
        "output_config": {"effort": effort, "format": {"type": "json_schema", "schema": schema(soc.modele)}},
    }


# --------------------------------------------------------------------------- lecture via l'abonnement Claude

PAGES_PAR_MORCEAU = 10                    # limite de lecture directe d'un PDF dans Claude Code
TAILLE_MAX_MORCEAU = 8 * 1024 * 1024


def _en_images(pdf):
    """Même PDF, chaque page ré-échantillonnée en JPEG 150 dpi (allège les scans très lourds)."""
    neuf = pymupdf.open()
    for page in pdf:
        image = page.get_pixmap(dpi=150).tobytes("jpeg", jpg_quality=80)
        p = neuf.new_page(width=page.rect.width, height=page.rect.height)
        p.insert_image(p.rect, stream=image)
    octets = neuf.tobytes(garbage=3, deflate=True)
    neuf.close()
    return octets


def decouper_pour_lecture(doc, dossier):
    """Écrit le PDF préparé en morceaux de 10 pages au plus ; renvoie (morceaux, pages totales, pages envoyées)."""
    octets, n, envoyees = preparer_pdf(doc.chemin)
    source = pymupdf.open(stream=octets, filetype="pdf")
    racine = Path(doc.nom_json).stem
    morceaux = []
    for debut in range(0, source.page_count, PAGES_PAR_MORCEAU):
        fin = min(debut + PAGES_PAR_MORCEAU, source.page_count)
        morceau = pymupdf.open()
        morceau.insert_pdf(source, from_page=debut, to_page=fin - 1)
        donnees = morceau.tobytes(garbage=3, deflate=True)
        if len(donnees) > TAILLE_MAX_MORCEAU:
            donnees = _en_images(morceau)
        morceau.close()
        nom = f"{racine}_p{debut + 1:03d}-{fin:03d}.pdf"
        (Path(dossier) / nom).write_bytes(donnees)
        morceaux.append({"fichier": nom, "premiere_page": debut + 1, "derniere_page": fin})
    source.close()
    return morceaux, n, envoyees


def _verifier(valeur, sch, chemin, erreurs):
    if len(erreurs) >= 25:
        return
    t = sch.get("type")
    if t == "object":
        if not isinstance(valeur, dict):
            erreurs.append(f"{chemin} : objet attendu")
            return
        for cle in sch["required"]:
            if cle not in valeur:
                erreurs.append(f"{chemin} : champ « {cle} » manquant")
        for cle in valeur:
            if cle not in sch["properties"]:
                erreurs.append(f"{chemin} : champ « {cle} » non prevu")
        for cle, sous in sch["properties"].items():
            if cle in valeur:
                _verifier(valeur[cle], sous, f"{chemin}.{cle}", erreurs)
    elif t == "array":
        if not isinstance(valeur, list):
            erreurs.append(f"{chemin} : liste attendue")
            return
        for i, v in enumerate(valeur):
            _verifier(v, sch["items"], f"{chemin}[{i}]", erreurs)
    elif t == "string":
        if not isinstance(valeur, str):
            erreurs.append(f"{chemin} : texte attendu")
        elif "enum" in sch and valeur not in sch["enum"]:
            erreurs.append(f"{chemin} : « {valeur} » hors liste autorisee")
        elif sch.get("format") == "date" and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", valeur):
            erreurs.append(f"{chemin} : date AAAA-MM-JJ attendue")
    elif t == "integer":
        if not isinstance(valeur, int) or isinstance(valeur, bool):
            erreurs.append(f"{chemin} : entier attendu")
    elif t == "number":
        if not isinstance(valeur, (int, float)) or isinstance(valeur, bool):
            erreurs.append(f"{chemin} : nombre attendu")
    elif t == "boolean" and not isinstance(valeur, bool):
        erreurs.append(f"{chemin} : booleen attendu")


def verifier_resultat(res, nom_modele):
    """Contrôle d'un résultat écrit à la main contre le schéma de l'API et ses renvois internes."""
    erreurs = []
    _verifier(res, schema(nom_modele), "resultat", erreurs)
    if erreurs:
        return erreurs
    periodes = {p["id"] for p in res["periodes"]}
    tableaux = {t["id"] for t in res["tableaux"]}
    for p in res["periodes"]:
        if p["duree_mois"] not in (1, 3, 6, 9, 12):
            erreurs.append(f"periode {p['id']} : duree_mois {p['duree_mois']} (1, 3, 6, 9 ou 12)")
    for i, v in enumerate(res["valeurs"]):
        if v["tableau"] not in tableaux:
            erreurs.append(f"valeurs[{i}] : tableau « {v['tableau']} » inconnu")
        if v["periode"] not in periodes:
            erreurs.append(f"valeurs[{i}] : periode « {v['periode']} » inconnue")
    for i, k in enumerate(res["indicateurs"]):
        if k["periode"] not in periodes:
            erreurs.append(f"indicateurs[{i}] : periode « {k['periode']} » inconnue")
    vus = set()
    for v in res["valeurs"]:
        # Deux lignes distinctes peuvent partager un code (elles s'additionnent) ; la même ligne deux fois, non.
        cle = (v["tableau"], v["code"], v["periode"], v["libelle"], v["valeur"])
        if cle in vus:
            erreurs.append(f"doublon : code {v['code']} periode {v['periode']} « {v['libelle']} » saisi deux fois")
        vus.add(cle)
    return erreurs[:25]


# --------------------------------------------------------------------------- appels API

def cout_dollars(usage, lot=False):
    c = (usage.get("input_tokens", 0) * PRIX["entree"] + usage.get("output_tokens", 0) * PRIX["sortie"]
         + usage.get("cache_creation_input_tokens", 0) * PRIX["cache_ecriture"]
         + usage.get("cache_read_input_tokens", 0) * PRIX["cache_lecture"]) / 1e6
    return c / 2 if lot else c


def _usage(message):
    u = message.usage
    return {k: getattr(u, k, 0) or 0 for k in
            ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")}


def lire_reponse(message):
    """(résultat JSON, erreur) d'après un message de l'API."""
    if message.stop_reason == "refusal":
        return None, "refus du modele"
    if message.stop_reason == "max_tokens":
        return None, "reponse tronquee (max_tokens)"
    texte = next((b.text for b in message.content if b.type == "text"), "")
    try:
        return json.loads(texte), None
    except json.JSONDecodeError as e:
        return None, f"JSON invalide : {e}"


def chemin_extraction(sortie, doc):
    return Path(sortie) / "extractions" / doc.ticker / doc.nom_json


def enregistrer(sortie, doc, resultat, erreur, usage, pages, mode):
    chemin = chemin_extraction(sortie, doc)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    enreg = {
        "source": {"ticker": doc.ticker, "dossier": doc.dossier, "fichier": doc.fichier, "annee": doc.annee,
                   "periode_fichier": doc.periode_fichier, "titre": doc.titre,
                   "date_publication": doc.date_publication},
        "modele_ia": MODELE_IA, "mode": mode, "pages": pages, "usage": usage,
        "cout_usd": round(cout_dollars(usage, lot=(mode == "lot")), 4),
        "erreur": erreur, "resultat": resultat,
    }
    temporaire = chemin.with_suffix(".tmp")
    temporaire.write_text(json.dumps(enreg, ensure_ascii=False, indent=1), encoding="utf-8")
    temporaire.replace(chemin)
    return enreg


def a_extraire(sortie, docs, forcer=False):
    restants = []
    for doc in docs:
        if a_ignorer(doc):
            continue
        chemin = chemin_extraction(sortie, doc)
        if forcer or not chemin.exists():
            restants.append(doc)
            continue
        if json.loads(chemin.read_text(encoding="utf-8")).get("erreur"):
            restants.append(doc)   # une erreur précédente se retente
    return restants


def extraire_direct(client, sortie, docs, effort, paralleles=4, log=print):
    """Appels immédiats (pilote, reprises) : streaming + repli serveur en cas de refus."""
    total = {"cout": 0.0, "ok": 0, "erreurs": 0}

    def traiter(doc):
        octets, n, envoyees = preparer_pdf(doc.chemin)
        params = parametres_requete(doc, octets, effort)
        with client.beta.messages.stream(
            betas=["server-side-fallback-2026-07-01"], fallbacks="default", **params,
        ) as flux:
            message = flux.get_final_message()
        resultat, erreur = lire_reponse(message)
        return enregistrer(sortie, doc, resultat, erreur, _usage(message), {"total": n, "envoyees": envoyees}, "direct")

    with ThreadPoolExecutor(max_workers=paralleles) as pool:
        futurs = {pool.submit(traiter, d): d for d in docs}
        for i, futur in enumerate(as_completed(futurs), 1):
            doc = futurs[futur]
            try:
                enreg = futur.result()
            except Exception as e:  # erreur réseau / API après les tentatives du SDK
                enreg = enregistrer(sortie, doc, None, f"{type(e).__name__}: {e}", {}, {}, "direct")
            total["cout"] += enreg["cout_usd"]
            if enreg["erreur"]:
                total["erreurs"] += 1
                log(f"  [{i}/{len(docs)}] ERREUR {doc.cle} : {enreg['erreur']}")
            else:
                total["ok"] += 1
                r = enreg["resultat"]
                log(f"  [{i}/{len(docs)}] {doc.ticker} {doc.fichier[:70]} : {len(r['valeurs'])} valeurs, "
                    f"{len(r['indicateurs'])} indicateurs, {enreg['cout_usd']:.3f} $")
    return total


# --------------------------------------------------------------------------- traitement par lots (-50 %)

TAILLE_LOT_OCTETS = 150 * 1024 * 1024   # sous la limite de 256 Mo par lot


def soumettre_lots(client, sortie, docs, effort, log=print):
    from anthropic.types.message_create_params import MessageCreateParamsNonStreaming
    from anthropic.types.messages.batch_create_params import Request

    etat_chemin = Path(sortie) / "lots.json"
    etat = json.loads(etat_chemin.read_text(encoding="utf-8")) if etat_chemin.exists() else []
    requetes, correspondance, taille = [], {}, 0

    def envoyer():
        nonlocal requetes, correspondance, taille
        if not requetes:
            return
        lot = client.messages.batches.create(requests=requetes)
        etat.append({"id": lot.id, "cree": time.strftime("%Y-%m-%d %H:%M"), "recupere": False,
                     "requetes": correspondance})
        etat_chemin.write_text(json.dumps(etat, ensure_ascii=False, indent=1), encoding="utf-8")
        log(f"  lot {lot.id} soumis : {len(requetes)} PDF ({taille / 1e6:.0f} Mo)")
        requetes, correspondance, taille = [], {}, 0

    for doc in docs:
        octets, n, envoyees = preparer_pdf(doc.chemin)
        params = parametres_requete(doc, octets, effort)
        poids = len(params["messages"][0]["content"][0]["source"]["data"]) + 60_000
        if taille + poids > TAILLE_LOT_OCTETS:
            envoyer()
        # len(etat) augmente à chaque lot envoyé : l'identifiant reste unique d'un lot à l'autre.
        cid = f"L{len(etat):03d}-{len(correspondance):04d}"
        requetes.append(Request(custom_id=cid, params=MessageCreateParamsNonStreaming(**params)))
        correspondance[cid] = {"cle": doc.cle, "ticker": doc.ticker, "pages": {"total": n, "envoyees": envoyees}}
        taille += poids
    envoyer()
    return etat


def recuperer_lots(client, sortie, docs_par_cle, log=print):
    """Récupère les lots terminés ; renvoie le nombre de lots encore en cours."""
    etat_chemin = Path(sortie) / "lots.json"
    if not etat_chemin.exists():
        log("Aucun lot soumis.")
        return 0
    etat = json.loads(etat_chemin.read_text(encoding="utf-8"))
    en_cours = 0
    for lot in etat:
        if lot["recupere"]:
            continue
        info = client.messages.batches.retrieve(lot["id"])
        if info.processing_status != "ended":
            c = info.request_counts
            log(f"  lot {lot['id']} : en cours ({c.succeeded} reussis, {c.processing} en traitement)")
            en_cours += 1
            continue
        ok = ko = 0
        for res in client.messages.batches.results(lot["id"]):
            ref = lot["requetes"].get(res.custom_id)
            doc = docs_par_cle.get(ref["cle"]) if ref else None
            if doc is None:
                continue
            if res.result.type == "succeeded":
                message = res.result.message
                resultat, erreur = lire_reponse(message)
                enregistrer(sortie, doc, resultat, erreur, _usage(message), ref["pages"], "lot")
            else:
                erreur = f"lot : {res.result.type}"
                if res.result.type == "errored":
                    erreur += f" ({res.result.error.type})"
                enregistrer(sortie, doc, None, erreur, {}, ref["pages"], "lot")
                resultat = None
            ok, ko = (ok + 1, ko) if resultat else (ok, ko + 1)
        lot["recupere"] = True
        etat_chemin.write_text(json.dumps(etat, ensure_ascii=False, indent=1), encoding="utf-8")
        log(f"  lot {lot['id']} recupere : {ok} reussis, {ko} en erreur")
    return en_cours
