#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Télécharge les rapports financiers publiés par les sociétés cotées à la BRVM
(1er trimestre, 1er semestre, 3e trimestre, annuel / états financiers) et les
range dans un dossier par société. Le nom de chaque fichier commence par
l'année et le trimestre, pour que l'ordre alphabétique soit chronologique :

    Rapports_BRVM/
        BICI CI/
            2025-1 T1 - Rapport d'activités - 1er trimestre 2025.pdf
            2025-2 S1 - Rapport d'activités - 1er semestre 2025.pdf
            2025-3 T3 - Rapport d'activités - 3eme trimestre 2025.pdf
            2025-4 Annuel - Etats financiers - Exercice 2025.pdf
            2026-1 T1 - ...
        SONATEL/
            ...
        manifest.csv      <- inventaire complet (statut de chaque document)

Source : pages « Rapports des sociétés cotées » de la BRVM, où les émetteurs
déposent leurs publications officielles :
    https://www.brvm.org/fr/rapports-societes-cotees
Richbourse n'est pas utilisé : ses liens PDF sont protégés par une garde
anti-aspiration, que ce script ne contourne pas.

Prérequis :
    pip install requests beautifulsoup4

Exemples :
    python telecharger_rapports_brvm.py                       # toute la cote, 2021 -> 2026
    python telecharger_rapports_brvm.py --lister              # inventaire seul, sans télécharger
    python telecharger_rapports_brvm.py --societes sonatel,orange-ci
    python telecharger_rapports_brvm.py --periodes T1,S1,T3,ANNUEL,T2
    python telecharger_rapports_brvm.py --sortie "D:\\Rapports BRVM"

L'année retenue est celle de la PÉRIODE couverte (« Etats financiers -
Exercice 2025 », publiés en 2026, portent le préfixe 2025).

Le script est reprenable : relancé, il saute ce qui est déjà téléchargé
(suivi dans manifest.csv). On peut l'interrompre avec Ctrl+C à tout moment.
Si la connexion Internet tombe, il se met en pause et repart tout seul à son
retour. Sous Windows, il empêche la mise en veille automatique du PC tant
qu'il tourne (fermer le capot ou éteindre le PC l'arrête quand même).

Politesse : le robots.txt de brvm.org demande « Crawl-delay: 10 ». Le délai
par défaut entre deux requêtes est donc de 10 s, ce qui donne quelques heures
pour l'ensemble de la cote.
"""

import argparse
import csv
import hashlib
import re
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlparse

import requests
from bs4 import BeautifulSoup

BASE = "https://www.brvm.org"
URL_LISTE = f"{BASE}/fr/rapports-societes-cotees"
PREFIXE_SOCIETE = "/fr/rapports-societe-cotes/"
USER_AGENT = "Mozilla/5.0 (compatible; AfriBourse-RapportsBRVM/1.0)"

# Émetteurs de la liste BRVM qui ne sont pas des sociétés : fonds de
# titrisation (FCTC*, FIMSN), emprunts obligataires (TNC_*), Trésors publics
# (TPBF, TPBJ, TPCI) et le dépositaire central (DC/BR). --inclure-tout les garde.
EXCLUS_PREFIXES = ("fctc", "fimsn", "tnc")
EXCLUS_SLUGS = {"tpbf", "tpbj", "tpci", "dcbr"}

# Code de période -> (trimestre de clôture, préfixe du nom de fichier après l'année)
PERIODES = {
    "T1": (1, "1 T1"),
    "T2": (2, "2 T2"),
    "S1": (2, "2 S1"),
    "T3": (3, "3 T3"),
    "T4": (4, "4 T4"),
    "S2": (4, "4 S2"),
    "ANNUEL": (4, "4 Annuel"),
    "AUTRE": (9, "9 Autre"),
}
PERIODES_DEFAUT = "T1,S1,T3,ANNUEL"


def _ordinal(chiffre, mot_lettres, nom):
    # « 1er trimestre », « 3ème trimestre », « 3e trimestre », « troisième trimestre »
    return rf"(?<!\d){chiffre}\s*(?:er|ere|e|eme|ieme|nd)?\s*{nom}|\b{mot_lettres}\s*{nom}"


# L'ordre compte : une période infra-annuelle l'emporte sur les mots
# « états financiers » / « exercice » (ex. « Etats financiers au 30 juin »).
# Quelques émetteurs (Sonatel...) publient aussi des titres en anglais.
MOTIFS_PERIODE = [
    ("T1", _ordinal(1, "premier", "trimestre") + r"|\bt1\b|\b1t\b|\bq1\b|first\s*quarter|31\s*mars|31[/._-]03|\bmars\s*20\d\d"),
    ("T2", _ordinal(2, "(?:deuxieme|second)", "trimestre") + r"|\bt2\b|\b2t\b|\bq2\b|second\s*quarter"),
    ("S1", _ordinal(1, "premier", "semestre") + r"|semestriel|\bs1\b|\bh1\b|first\s*half|half[\s-]*year"
           r"|30\s*juin|30[/._-]06|\bjuin\s*20\d\d"),
    ("T3", _ordinal(3, "troisieme", "trimestre") + r"|\bt3\b|\b3t\b|\bq3\b|third\s*quarter|30\s*septembre|30[/._-]09"
           r"|\bseptembre\s*20\d\d|\b(?:9|neuf|nine)\s*mo(?:is|nths)"),
    ("T4", _ordinal(4, "quatrieme", "trimestre") + r"|\bt4\b|\bq4\b|fourth\s*quarter"),
    ("S2", _ordinal(2, "(?:deuxieme|second)", "semestre") + r"|\bh2\b|second\s*half"),
    ("ANNUEL", r"exercice|annuel|annual|full[\s-]*year|etats?\s*financiers|financial\s*statements?|31\s*decembre|31[/._-]12"
               r"|\bdecembre\s*20\d\d|comptes\s*(?:annuels|sociaux|consolides)|bilan|rapport\s*de\s*gestion|rapport\s*financier"
               r"|resultats?\s*(?:annuels|definitifs)"
               # « Résultats financiers 2021 », « Financial results 2020 » : sans période, c'est l'année entière.
               r"|resultats?\s*financiers?\s*20\d\d|financial\s*results?\s*(?:of\s*)?20\d\d|20\d\d\s*financial\s*results?"),
]
MOTIFS_PERIODE = [(code, re.compile(motif)) for code, motif in MOTIFS_PERIODE]

RE_ANNEE = re.compile(r"(?<!\d)(20[0-4]\d)(?!\d)")
RE_DATE_FICHIER = re.compile(r"^(20\d{2})(\d{2})(\d{2})")
CARACTERES_INTERDITS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

CHAMPS_MANIFEST = ["societe", "slug", "annee", "periode", "titre", "url", "fichier", "statut", "sha256", "octets"]


def log(message):
    print(message, flush=True)


def texte_propre(s):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s)).strip()


def normaliser(s):
    """Minuscules sans accents, pour la reconnaissance des périodes."""
    s = unicodedata.normalize("NFKD", s.replace("’", "'"))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s.lower())


def nom_sur(s, longueur_max=120):
    """Nom de fichier/dossier valide sous Windows."""
    s = CARACTERES_INTERDITS.sub("-", unicodedata.normalize("NFC", s))
    s = re.sub(r"\s+", " ", s).strip().rstrip(". ")
    return s[:longueur_max].rstrip(". ") or "document"


def classer(titre, url):
    """Renvoie (code_periode, annee) ; annee vaut None si introuvable."""
    nom_fichier = Path(urlparse(url).path).name
    texte = normaliser(titre)

    code = "AUTRE"
    for candidat, motif in MOTIFS_PERIODE:
        if motif.search(texte):
            code = candidat
            break
    if code == "AUTRE":
        # Titre trop vague (« Commentaires sur l'activité ») : on tente le nom du fichier.
        texte_fichier = normaliser(nom_fichier.replace("_", " "))
        for candidat, motif in MOTIFS_PERIODE:
            if motif.search(texte_fichier):
                code = candidat
                break

    annees = [int(a) for a in RE_ANNEE.findall(texte)]
    if annees:
        return code, max(annees)

    # Repli : date de dépôt en tête du nom de fichier (AAAAMMJJ_...). Un rapport
    # annuel ou de 3e trimestre se publie souvent l'année suivante.
    m = RE_DATE_FICHIER.match(nom_fichier)
    if m:
        annee, mois = int(m.group(1)), int(m.group(2))
        if (code in ("ANNUEL", "T4") and mois <= 9) or (code == "T3" and mois <= 3):
            annee -= 1
        return code, annee

    annees = [int(a) for a in RE_ANNEE.findall(nom_fichier.replace("_", " "))]
    return code, (max(annees) if annees else None)


def derniere_page(soup, chemin):
    """Plus grand ?page=N parmi les liens de pagination de la page courante."""
    dernier = 0
    for a in soup.select("a[href]"):
        lien = urlparse(urljoin(BASE, a["href"]))
        if lien.path == chemin:
            valeurs = parse_qs(lien.query).get("page")
            if valeurs and valeurs[0].isdigit():
                dernier = max(dernier, int(valeurs[0]))
    return dernier


def empecher_la_veille():
    """Windows : bloque la mise en veille automatique tant que le processus vit."""
    if sys.platform == "win32":
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)


class Client:
    """Session HTTP avec délai minimal entre requêtes et nouvelles tentatives."""

    def __init__(self, delai):
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "fr-FR,fr;q=0.9"})
        self.delai = delai
        self._derniere_requete = 0.0

    def _site_joignable(self):
        try:
            self.session.head(BASE + "/", timeout=20)
            return True
        except requests.RequestException:
            return False

    def get(self, url, essais=4, **kwargs):
        essai = echecs_reseau = 0
        while True:
            attente = self._derniere_requete + self.delai - time.monotonic()
            if attente > 0:
                time.sleep(attente)
            self._derniere_requete = time.monotonic()
            try:
                reponse = self.session.get(url, timeout=(20, 120), **kwargs)
            except (requests.ConnectionError, requests.Timeout) as e:
                echecs_reseau += 1
                if echecs_reseau < 3:
                    time.sleep(30)
                    continue
                if self._site_joignable():
                    # Le site répond : c'est ce fichier-là qui pose problème.
                    raise RuntimeError(f"{type(e).__name__}: {e}") from e
                # Coupure Internet : on attend son retour plutôt que de marquer
                # en erreur tous les documents suivants.
                log("      ... connexion perdue - le script attend son retour (Ctrl+C pour arrêter)")
                while not self._site_joignable():
                    time.sleep(60)
                log("      ... connexion rétablie, reprise")
                echecs_reseau = 0
                continue
            except requests.RequestException as e:
                raise RuntimeError(f"{type(e).__name__}: {e}") from e

            if reponse.status_code == 200:
                return reponse
            erreur = f"HTTP {reponse.status_code}"
            retry_after = reponse.headers.get("Retry-After", "")
            reponse.close()
            if reponse.status_code not in (429, 500, 502, 503, 504):
                raise RuntimeError(erreur)
            essai += 1
            if essai >= essais:
                raise RuntimeError(f"échec après {essais} essais ({erreur})")
            pause = max(30 * essai, int(retry_after) if retry_after.isdigit() else 0)
            log(f"      ... {erreur} - nouvel essai dans {pause} s")
            time.sleep(pause)


class Manifest:
    """Inventaire persistant (CSV ; Excel) : sert aussi à reprendre un téléchargement interrompu."""

    def __init__(self, racine):
        self.racine = racine
        self.chemin = racine / "manifest.csv"
        self.lignes = {}
        if self.chemin.exists():
            with open(self.chemin, newline="", encoding="utf-8-sig") as f:
                for ligne in csv.DictReader(f, delimiter=";"):
                    self.lignes[ligne["url"]] = ligne

    def deja_fait(self, url):
        ligne = self.lignes.get(url)
        if not ligne:
            return False
        if ligne["statut"] == "doublon":
            return True
        return ligne["statut"] == "ok" and (self.racine / ligne["fichier"]).exists()

    def empreintes(self, slug):
        return {l["sha256"] for l in self.lignes.values() if l["slug"] == slug and l["statut"] == "ok" and l["sha256"]}

    def maj(self, ligne):
        self.lignes[ligne["url"]] = ligne

    def ecrire(self):
        self.racine.mkdir(parents=True, exist_ok=True)
        temporaire = self.chemin.with_suffix(".tmp")
        lignes = sorted(self.lignes.values(), key=lambda l: (l["societe"], l["annee"], l["periode"], l["titre"]))
        with open(temporaire, "w", newline="", encoding="utf-8-sig") as f:
            ecrivain = csv.DictWriter(f, fieldnames=CHAMPS_MANIFEST, delimiter=";")
            ecrivain.writeheader()
            ecrivain.writerows(lignes)
        temporaire.replace(self.chemin)


def lister_societes(client):
    chemin = urlparse(URL_LISTE).path
    societes = {}
    page, dernier = 0, 0
    while page <= dernier:
        soup = BeautifulSoup(client.get(f"{URL_LISTE}?page={page}").text, "html.parser")
        for a in soup.select("a[href]"):
            lien = urlparse(urljoin(BASE, a["href"])).path
            if lien.startswith(PREFIXE_SOCIETE):
                slug = lien[len(PREFIXE_SOCIETE):].strip("/")
                nom = texte_propre(a.get_text(" "))
                if slug and nom:
                    societes.setdefault(slug, nom)
        dernier = max(dernier, derniere_page(soup, chemin))
        page += 1
    return sorted(societes.items(), key=lambda kv: kv[1])


def lister_documents(client, slug, annee_debut):
    """Parcourt les pages de rapports d'une société, du plus récent au plus ancien."""
    chemin = PREFIXE_SOCIETE + slug
    documents = []
    page, dernier = 0, 0
    while page <= dernier:
        soup = BeautifulSoup(client.get(f"{BASE}{chemin}?page={page}").text, "html.parser")
        documents_page = []
        for tr in soup.select("div.view-content table tr"):
            cellule_titre = tr.select_one("td.views-field-nothing")
            if not cellule_titre:
                continue
            titre = texte_propre(cellule_titre.get_text(" "))
            for a in tr.select("td.views-field-field-fichier a[href]"):
                documents_page.append((titre, urljoin(BASE, a["href"])))
        documents.extend(documents_page)
        dernier = max(dernier, derniere_page(soup, chemin))

        # Les pages sont triées par date de dépôt : dès qu'une page entière est
        # antérieure à la période voulue, les suivantes le sont aussi.
        annees = [classer(t, u)[1] for t, u in documents_page]
        if documents_page and all(a is not None and a < annee_debut for a in annees):
            break
        page += 1
    return documents


def libelle_document(titre):
    """« BICI CI : Etats financiers - Exercice 2025 » -> « Etats financiers - Exercice 2025 »."""
    avant, separateur, apres = titre.partition(":")
    return apres.strip() if separateur and apres.strip() and len(avant) <= 60 else titre


def telecharger(client, url, destination, empreintes_connues):
    """Télécharge un PDF ; renvoie (statut, chemin_final, sha256, octets)."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    partiel = destination.with_name(destination.name + ".part")
    empreinte = hashlib.sha256()
    octets = 0
    debut = b""
    with client.get(url, stream=True) as reponse:
        with open(partiel, "wb") as f:
            for bloc in reponse.iter_content(chunk_size=65536):
                if len(debut) < 1024:
                    debut += bloc[:1024]
                empreinte.update(bloc)
                octets += len(bloc)
                f.write(bloc)
    sha = empreinte.hexdigest()

    if b"%PDF" not in debut[:1024]:
        partiel.unlink(missing_ok=True)
        return "erreur: le fichier reçu n'est pas un PDF", None, sha, octets
    if sha in empreintes_connues:
        partiel.unlink(missing_ok=True)
        return "doublon", None, sha, octets

    # Même nom déjà pris par un autre document : on suffixe (2), (3)...
    final = destination
    n = 2
    while final.exists():
        if hashlib.sha256(final.read_bytes()).hexdigest() == sha:
            partiel.unlink(missing_ok=True)
            return "ok", final, sha, octets
        final = destination.with_name(f"{destination.stem} ({n}){destination.suffix}")
        n += 1
    partiel.replace(final)
    return "ok", final, sha, octets


def analyser_arguments():
    p = argparse.ArgumentParser(
        description="Télécharge les rapports financiers des sociétés cotées à la BRVM et les range par société.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    p.add_argument("--sortie", default=str(Path.home() / "Documents" / "Rapports_BRVM"), help="dossier de destination")
    p.add_argument("--debut", type=int, default=2021, help="première année (de la période couverte)")
    p.add_argument("--fin", type=int, default=2026, help="dernière année (de la période couverte)")
    p.add_argument("--periodes", default=PERIODES_DEFAUT,
                   help="périodes à garder, parmi " + ",".join(PERIODES))
    p.add_argument("--societes", default="",
                   help="identifiants brvm.org à traiter, séparés par des virgules (ex. sonatel,bici-ci) ; vide = toutes")
    p.add_argument("--inclure-tout", action="store_true",
                   help="garder aussi les émetteurs non-sociétés (titrisation, emprunts, Trésors publics)")
    p.add_argument("--delai", type=float, default=10.0, help="secondes entre deux requêtes (Crawl-delay de brvm.org)")
    p.add_argument("--lister", action="store_true", help="inventaire seul dans manifest.csv, sans rien télécharger")
    args = p.parse_args()

    args.periodes = {c.strip().upper() for c in args.periodes.split(",") if c.strip()}
    inconnues = args.periodes - PERIODES.keys()
    if inconnues:
        p.error(f"période(s) inconnue(s) : {', '.join(sorted(inconnues))} (choix : {', '.join(PERIODES)})")
    args.societes = {s.strip().lower() for s in args.societes.split(",") if s.strip()}
    return args


def main():
    # La console Windows (cp1252) ne sait pas tout afficher : on remplace plutôt que de planter.
    sys.stdout.reconfigure(errors="replace")
    args = analyser_arguments()
    empecher_la_veille()
    racine = Path(args.sortie)
    manifest = Manifest(racine)
    client = Client(args.delai)

    log(f"Destination : {racine}")
    log(f"Période : {args.debut}-{args.fin} | types : {', '.join(sorted(args.periodes))} | délai : {args.delai:g} s")
    log("Lecture de la liste des émetteurs sur brvm.org...")
    societes = lister_societes(client)

    if args.societes:
        inconnus = args.societes - {slug for slug, _ in societes}
        if inconnus:
            log(f"  Identifiant(s) introuvable(s) : {', '.join(sorted(inconnus))}")
        societes = [(slug, nom) for slug, nom in societes if slug in args.societes]
    elif not args.inclure_tout:
        societes = [(slug, nom) for slug, nom in societes
                    if slug not in EXCLUS_SLUGS and not slug.startswith(EXCLUS_PREFIXES)]
    log(f"{len(societes)} société(s) à traiter.\n")

    compteurs = {"ok": 0, "deja": 0, "doublon": 0, "erreur": 0, "a_telecharger": 0}
    try:
        for i, (slug, nom) in enumerate(societes, 1):
            dossier_societe = nom_sur(nom)
            try:
                documents = lister_documents(client, slug, args.debut)
            except RuntimeError as e:
                log(f"[{i}/{len(societes)}] {nom} : liste illisible ({e}) - société sautée")
                compteurs["erreur"] += 1
                continue

            retenus = []
            vus = set()
            for titre, url in documents:
                if url in vus:
                    continue
                vus.add(url)
                code, annee = classer(titre, url)
                ligne = {"societe": nom, "slug": slug, "annee": str(annee or ""), "periode": code, "titre": titre,
                         "url": url, "fichier": "", "statut": "", "sha256": "", "octets": ""}
                if annee is None:
                    ligne["statut"] = "ignoré: année introuvable"
                elif not args.debut <= annee <= args.fin:
                    ligne["statut"] = "ignoré: hors période"
                elif code not in args.periodes:
                    ligne["statut"] = f"ignoré: type {code}"
                elif not urlparse(url).path.lower().endswith(".pdf"):
                    ligne["statut"] = f"ignoré: pas un PDF ({Path(urlparse(url).path).suffix or '?'})"
                else:
                    retenus.append(ligne)
                    continue
                if not manifest.deja_fait(url):
                    manifest.maj(ligne)

            log(f"[{i}/{len(societes)}] {nom} : {len(retenus)} document(s) retenu(s) sur {len(vus)}")
            empreintes = manifest.empreintes(slug)
            for ligne in sorted(retenus, key=lambda l: (l["annee"], PERIODES[l["periode"]][0])):
                url = ligne["url"]
                if manifest.deja_fait(url):
                    compteurs["deja"] += 1
                    continue
                prefixe = f"{ligne['annee']}-{PERIODES[ligne['periode']][1]}"
                relatif = Path(dossier_societe) / nom_sur(f"{prefixe} - {libelle_document(ligne['titre'])}.pdf", 150)
                if args.lister:
                    ligne.update(fichier=str(relatif), statut="a_telecharger")
                    manifest.maj(ligne)
                    compteurs["a_telecharger"] += 1
                    continue
                for tentative in (1, 2):
                    try:
                        statut, final, sha, octets = telecharger(client, url, racine / relatif, empreintes)
                        break
                    except (RuntimeError, OSError) as e:
                        statut, final, sha, octets = f"erreur: {e}", None, "", ""
                        # Une coupure en plein transfert (OSError) mérite un second essai ;
                        # une erreur HTTP (RuntimeError, ex. 404) non.
                        if isinstance(e, RuntimeError):
                            break
                ligne.update(statut=statut, sha256=sha, octets=octets,
                             fichier=str(final.relative_to(racine)) if final else "")
                manifest.maj(ligne)
                manifest.ecrire()
                if statut == "ok":
                    empreintes.add(sha)
                    compteurs["ok"] += 1
                    log(f"      + {ligne['annee']} {ligne['periode']:<6} {ligne['fichier']}")
                elif statut == "doublon":
                    compteurs["doublon"] += 1
                else:
                    compteurs["erreur"] += 1
                    log(f"      ! {ligne['titre']} : {statut}")
            manifest.ecrire()
    except KeyboardInterrupt:
        log("\nInterrompu - relancer la même commande pour reprendre.")
    finally:
        manifest.ecrire()

    log("")
    if args.lister:
        log(f"Inventaire : {compteurs['a_telecharger']} document(s) à télécharger, "
            f"{compteurs['deja']} déjà présent(s).")
    else:
        log(f"Terminé : {compteurs['ok']} téléchargé(s), {compteurs['deja']} déjà présent(s), "
            f"{compteurs['doublon']} doublon(s) écarté(s), {compteurs['erreur']} erreur(s).")
    log(f"Détail document par document : {manifest.chemin}")


if __name__ == "__main__":
    main()
