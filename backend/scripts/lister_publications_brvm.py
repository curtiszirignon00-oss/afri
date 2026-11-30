#!/usr/bin/env python3
"""
Dates de publication des résultats des sociétés cotées (BRVM) — LECTURE SEULE.

    python scripts/lister_publications_brvm.py [--depuis 2016] [--delai 10]

Parcourt les pages « Rapports sociétés cotées » de brvm.org (sans télécharger les PDF) en
réutilisant telecharger_rapports_brvm.py (liste des sociétés, pagination, reconnaissance de la
période et de l'exercice, délai de 10 s entre requêtes demandé par brvm.org).

Pour chaque document : ticker, exercice, période (ANNUEL, T1, S1, T3…), type de document et
date de publication (préfixe AAAAMMJJ du nom du fichier sur brvm.org).
La « publication des résultats » d'une période est le PREMIER document publié pour elle :
c'est elle qui fait réagir le cours (repère du graphique).

Sorties (backend/exports/, non versionné) :
  publications-brvm.csv            tous les documents
  publications-brvm-resultats.csv  une ligne par (ticker, exercice, période) : première publication
"""
import argparse
import csv
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).parent))
from telecharger_rapports_brvm import (  # noqa: E402
    Client, classer, lister_documents, lister_societes, normaliser, RE_DATE_FICHIER,
    EXCLUS_PREFIXES, EXCLUS_SLUGS, log,
)

SORTIE = Path(__file__).resolve().parent.parent / "exports"

# Slug brvm.org -> ticker. TRITRAF (émetteur obligataire) n'est pas une action.
TICKERS = {
    "air-liquide-ci": "SIVC", "bank-africa-bf": "BOABF", "bank-africa-bn": "BOAB", "bank-africa-ci": "BOAC",
    "bank-africa-ml": "BOAM", "bank-africa-ng": "BOAN", "bank-africa-sn": "BOAS", "bbgci": "BBGC",
    "bernabe-ci": "BNBC", "bici-ci": "BICC", "biic": "BICB", "bollore-transport-logistics": "SDSC",
    "cfao-motors-ci": "CFAC", "cie-ci": "CIEC", "coris-bank-international": "CBIBF", "crown-siem-ci": "SEMC",
    "ecobank-ci": "ECOC", "ecobank-tg": "ETIT", "filtisac-ci": "FTSC", "lnb": "LNBB", "movis-ci": "SVOC",
    "nei-ceda-ci": "NEIC", "nestle-ci": "NTLC", "nsbc": "NSBC", "onatel-bf": "ONTBF", "oragroup": "ORGT",
    "orange-ci": "ORAC", "palm-ci": "PALC", "safca-ci": "SAFC", "saph-ci": "SPHC", "servair-abidjan-ci": "ABJC",
    "setao-ci": "STAC", "sgci": "SGBC", "sib": "SIBC", "sicable": "CABC", "sicor": "SICC", "sitab": "STBC",
    "smb": "SMBC", "sodeci": "SDCC", "sogb": "SOGC", "solibra": "SLBC", "sonatel": "SNTS",
    "sucrivoire": "SCRC", "total": "TTLC", "total-senegal-sa": "TTLS", "totalenergies-marketing-sn": "TTLS",
    "tractafric-ci": "PRSC", "unilever-ci": "UNLC", "uniwax-ci": "UNXC", "vivo-energy-ci": "SHEC",
}

# Type de document, d'après le titre (minuscules sans accents)
TYPES = [
    ("EF_PROVISOIRES", r"etats?\s*financiers?.*provisoire|provisoire|resultats?\s*provisoires|efp\b"),
    ("EF_CERTIFIES", r"etats?\s*financiers?.*(approuve|certifie|audite|definitif|attestation)|attestation|commissaires?\s*aux\s*comptes|efa\b"),
    ("RAPPORT_ANNUEL", r"rapport\s*annuel|annual\s*report|\bra\b"),
    ("RAPPORT_ACTIVITE", r"rapport\s*d.?activites?|activity\s*report|commentaires?|indicateurs\s*d.?activite"),
    ("COMMUNIQUE", r"communique|press\s*release|resultats?|results"),
    ("ETATS_FINANCIERS", r"etats?\s*financiers?|financial\s*statements?|comptes"),
]
TYPES = [(code, re.compile(m)) for code, m in TYPES]

# Fin de la période couverte (mois, jour) : une publication la suit de quelques mois
FIN_PERIODE = {"T1": (3, 31), "T2": (6, 30), "S1": (6, 30), "T3": (9, 30), "T4": (12, 31), "S2": (12, 31), "ANNUEL": (12, 31)}


def type_document(titre):
    t = normaliser(titre)
    for code, motif in TYPES:
        if motif.search(t):
            return code
    return "AUTRE"


def date_publication(url, annee, periode):
    """(date ISO, alerte) : date du nom de fichier, année recalée si elle est incohérente."""
    m = RE_DATE_FICHIER.match(Path(urlparse(url).path).name)
    if not m:
        return None, "date absente du nom du fichier"
    try:
        d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None, "date illisible dans le nom du fichier"
    if not annee or periode not in FIN_PERIODE:
        return d.isoformat(), ""
    mois, jour = FIN_PERIODE[periode]
    fin = date(annee, mois, jour)
    ecart = (d - fin).days
    if ecart >= 0:
        # Une publication tardive est plausible (SICOR, suspendu, publie ses comptes 2020 en 2023) :
        # on la garde telle quelle et on la signale seulement.
        return d.isoformat(), (f"publié {ecart} jours après la fin de période" if ecart > 400 else "")
    # Date antérieure à la fin de la période : impossible, l'année du fichier est fausse.
    # On garde le jour et le mois sur la première année qui suit la fin de période.
    for a in (fin.year, fin.year + 1):
        try:
            essai = date(a, d.month, d.day)
        except ValueError:
            continue
        if 0 <= (essai - fin).days <= 400:
            return essai.isoformat(), f"date {d.isoformat()} (avant la fin de période) recalée en {essai.isoformat()}"
    return None, f"date {d.isoformat()} antérieure à la fin de période"


def ecrire(chemin, lignes):
    if not lignes:
        return
    SORTIE.mkdir(parents=True, exist_ok=True)
    with open(chemin, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(lignes[0].keys()), delimiter=";")
        w.writeheader()
        w.writerows(lignes)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--depuis", type=int, default=2016, help="premier exercice retenu")
    p.add_argument("--delai", type=float, default=10.0, help="secondes entre deux requêtes (Crawl-delay de brvm.org)")
    p.add_argument("--retraiter", action="store_true",
                   help="ne rien télécharger : retraiter exports/publications-brvm.csv (après un changement de règle)")
    args = p.parse_args()

    inconnus = set()
    bruts = []  # (ticker, titre, url)
    if args.retraiter:
        # Pas de nouvelle collecte : on repart des titres et URL déjà relevés
        with open(SORTIE / "publications-brvm.csv", encoding="utf-8") as f:
            bruts = [(r["ticker"], r["titre"], r["url"]) for r in csv.DictReader(f, delimiter=";")]
        log(f"Retraitement de {len(bruts)} documents déjà relevés")
    else:
        client = Client(args.delai)
        societes = [(s, n) for s, n in lister_societes(client)
                    if not s.startswith(EXCLUS_PREFIXES) and s not in EXCLUS_SLUGS]
        log(f"{len(societes)} émetteurs")
        for i, (slug, nom) in enumerate(societes, 1):
            ticker = TICKERS.get(slug)
            if not ticker:
                inconnus.add(f"{slug} ({nom})")
                continue
            try:
                liste = lister_documents(client, slug, args.depuis)
            except RuntimeError as e:
                log(f"  [{i}/{len(societes)}] {ticker} : ÉCHEC {e}")
                continue
            bruts.extend((ticker, titre, url) for titre, url in liste)
            log(f"  [{i}/{len(societes)}] {ticker} : {len(liste)} documents")

    docs = []
    for ticker, titre, url in bruts:
        periode, annee = classer(titre, url)
        if annee is None or annee < args.depuis:
            continue
        publie, alerte = date_publication(url, annee, periode)
        docs.append({
            "ticker": ticker, "exercice": annee, "periode": periode, "type": type_document(titre),
            "publie_le": publie or "", "titre": titre, "url": url, "alerte": alerte,
        })

    docs.sort(key=lambda d: (d["ticker"], d["publie_le"]))
    ecrire(SORTIE / "publications-brvm.csv", docs)

    # Première publication de chaque (ticker, exercice, période) — hors documents « AUTRE »
    premieres = {}
    for d in docs:
        if d["periode"] == "AUTRE" or not d["publie_le"]:
            continue
        k = (d["ticker"], d["exercice"], d["periode"])
        if k not in premieres or d["publie_le"] < premieres[k]["publie_le"]:
            premieres[k] = d
    resultats = []
    for (t, a, per), d in sorted(premieres.items()):
        suivants = [x for x in docs if (x["ticker"], x["exercice"], x["periode"]) == (t, a, per) and x is not d]
        resultats.append({
            "ticker": t, "exercice": a, "periode": per, "publie_le": d["publie_le"], "type": d["type"],
            "titre": d["titre"], "url": d["url"], "alerte": d["alerte"],
            "autres_documents": " | ".join(f"{x['publie_le']} {x['type']}" for x in sorted(suivants, key=lambda x: x["publie_le"])),
        })
    ecrire(SORTIE / "publications-brvm-resultats.csv", resultats)

    log(f"\nDocuments : {len(docs)} — publications de résultats (première par période) : {len(resultats)}")
    if inconnus:
        log("Émetteurs sans ticker (ignorés) : " + ", ".join(sorted(inconnus)))
    log("Fichiers : exports/publications-brvm.csv, exports/publications-brvm-resultats.csv")


if __name__ == "__main__":
    main()
