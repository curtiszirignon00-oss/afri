# -*- coding: utf-8 -*-
"""Consolidation des extractions d'un titre : une valeur retenue par (poste, période).

Règles de choix (reprises du classeur SHEC) :
  - exercice complet : états financiers avant rapports d'activité ; comptes audités avant
    comptes provisoires (la colonne N-1 des comptes de l'année suivante est l'audité) ;
  - arrêtés intra-annuels : publication d'origine avant la colonne N-1 révisée de l'année suivante ;
  - à égalité, la publication la plus récente (cas « annule et remplace »).
Les autres sources d'une même valeur servent de contrôle : tout écart est consigné.
"""

import csv
import json
import re
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from extraction import MODELE_IA, chemin_extraction, normaliser
from referentiel import MODELES, NOMBRE, PAR_ACTION, PAR_TICKER

FACTEUR_UNITE = {"unites": 1e-6, "milliers": 1e-3, "millions": 1.0, "milliards": 1e3}
RANG_SOURCE_ANNUELLE = {"etats_financiers": 0, "rapport_annuel": 0, "attestation_cac": 0,
                        "communique": 1, "rapport_activite": 2, "autre": 2}


@dataclass
class Fait:
    code: str                 # code du poste, ou identifiant d'indicateur (K1...)
    valeur: float
    periode: str              # FY, T1, S1, 9M (ou Q2.. pour un trimestre isolé)
    exercice: int
    date_fin: str
    devise: str
    perimetre: str
    referentiel: str
    role: str                 # principal | comparatif
    doc_type: str
    statut: str
    fichier: str
    page: int
    date_publication: str
    annule_remplace: bool
    libelle_source: str
    unite_source: str = ""
    retenu: bool = False

    @property
    def source(self):
        return f"{self.fichier} (p. {self.page})" if self.page else self.fichier


@dataclass
class Base:
    ticker: str
    modele: str
    devise: str = "FCFA"
    perimetre: str = "social"
    activite: str = ""
    valeurs: dict = field(default_factory=dict)        # (code, periode, exercice) -> Fait retenu
    candidats: dict = field(default_factory=dict)      # (code, periode, exercice) -> [Fait]
    indicateurs: list = field(default_factory=list)    # indicateurs canoniques (dict)
    kpi: dict = field(default_factory=dict)            # (id, periode, exercice) -> Fait retenu
    ecarts: list = field(default_factory=list)
    alertes: list = field(default_factory=list)
    documents: list = field(default_factory=list)
    tous_les_faits: list = field(default_factory=list)

    def v(self, code, periode, exercice):
        f = self.valeurs.get((code, periode, exercice))
        return f.valeur if f else None

    def kv(self, kid, periode, exercice):
        f = self.kpi.get((kid, periode, exercice))
        return f.valeur if f else None

    @property
    def indicateur_principal(self):
        return next((k for k in self.indicateurs if k.get("principal")), None)


def normaliser_devise(d):
    d = normaliser(d or "")
    if "usd" in d or "dollar" in d:
        return "USD"
    if "eur" in d:
        return "EUR"
    if "ghs" in d or "cedi" in d:
        return "GHS"
    return "FCFA"


def libelle_periode(date_fin, duree):
    try:
        mois = int(date_fin[5:7])
    except (TypeError, ValueError):
        return None
    if duree == 12:
        return "FY"
    if duree == 1:
        return f"M{mois:02d}"   # indicateur mensuel (prix à la pompe...)
    debut = (mois - duree) % 12 + 1
    if debut == 1:
        return {3: "T1", 6: "S1", 9: "9M"}.get(duree)
    return f"Q{(mois - 1) // 3 + 1}" if duree == 3 else None


# --------------------------------------------------------------------------- lecture des extractions

def charger_faits(sortie, docs, base):
    modele = MODELES[base.modele]
    faits = []
    for doc in docs:
        chemin = chemin_extraction(sortie, doc)
        if not chemin.exists():
            continue
        enreg = json.loads(chemin.read_text(encoding="utf-8"))
        res = enreg.get("resultat")
        resume = {"fichier": doc.fichier, "erreur": enreg.get("erreur"), "type": "", "statut": "",
                  "perimetre": "", "periodes": "", "valeurs": 0, "remarques": "",
                  "date_publication": doc.date_publication, "cout_usd": enreg.get("cout_usd", 0)}
        base.documents.append(resume)
        if not res:
            continue
        d = res["document"]
        devise = normaliser_devise(d.get("devise"))
        periodes = {p["id"]: p for p in res["periodes"]}
        tableaux = {t["id"]: t for t in res["tableaux"]}
        # Rôle de chaque période : comparatif si le document contient une période plus récente de même durée.
        role = {}
        for pid, p in periodes.items():
            plus_recente = any(q["duree_mois"] == p["duree_mois"] and q["date_fin"] > p["date_fin"]
                               for q in periodes.values())
            role[pid] = "comparatif" if plus_recente else "principal"
        resume.update(type=d["type"], statut=d["statut"], remarques=d.get("remarques", ""),
                      valeurs=len(res["valeurs"]),
                      perimetre="/".join(sorted({t["perimetre"] for t in tableaux.values()})),
                      periodes=", ".join(sorted({f"{libelle_periode(p['date_fin'], p['duree_mois']) or '?'} "
                                                 f"{p['exercice']}" for p in periodes.values()})))

        def periode_de(pid):
            p = periodes.get(pid)
            if not p:
                return None
            lib = libelle_periode(p["date_fin"], p["duree_mois"])
            if not lib:
                return None
            exercice = int(p["date_fin"][:4]) if lib == "FY" and p["date_fin"][5:7] == "12" else p["exercice"]
            return lib, exercice, p["date_fin"]

        commun = dict(doc_type=d["type"], statut=d["statut"], fichier=doc.fichier,
                      date_publication=doc.date_publication, annule_remplace=bool(d.get("annule_et_remplace")))
        # Lignes d'un même tableau rattachées au même code (ex. « Autres actifs circulants » sur BJ) : additionnées.
        cumul = {}
        for v in res["valeurs"]:
            cle = (v["tableau"], v["code"], v["periode"])
            if cle in cumul:
                cumul[cle]["valeur"] += v["valeur"]
                cumul[cle]["libelle"] += f" + {v['libelle']}"
            else:
                cumul[cle] = dict(v)
        for v in cumul.values():
            t, per = tableaux.get(v["tableau"]), periode_de(v["periode"])
            poste = modele.postes.get(v["code"])
            if not t or not per or not poste:
                continue
            facteur = 1.0 if poste.unite in (PAR_ACTION, NOMBRE) else FACTEUR_UNITE[t["unite"]]
            faits.append(Fait(v["code"], v["valeur"] * facteur, per[0], per[1], per[2], devise, t["perimetre"],
                              t["referentiel"], role[v["periode"]], page=t["page"], libelle_source=v["libelle"],
                              unite_source=t["unite"], **commun))
        # Indicateurs : code provisoire = libellé source, rattaché plus tard à un indicateur canonique.
        perimetre_doc = Counter(t["perimetre"] for t in tableaux.values()).most_common(1)
        perimetre_doc = perimetre_doc[0][0] if perimetre_doc else "social"
        for k in res["indicateurs"]:
            per = periode_de(k["periode"])
            if not per:
                continue
            f = Fait(f"?{k['nom']}|{k['unite']}|{k['nature']}", k["valeur"], per[0], per[1], per[2], devise,
                     perimetre_doc, "", role[k["periode"]], page=k["page"], libelle_source=k["nom"],
                     unite_source=k["unite"], **commun)
            faits.append(f)
    return faits


# --------------------------------------------------------------------------- choix des valeurs

def _priorite(f):
    recence = -int(re.sub(r"\D", "", f.date_publication) or 0) - (1 if f.annule_remplace else 0)
    principal = 0 if f.role == "principal" else 1
    if f.periode == "FY":
        provisoire = 1 if (f.role == "principal" and f.statut == "provisoire") else 0
        return (RANG_SOURCE_ANNUELLE.get(f.doc_type, 2), provisoire, principal, recence)
    return (principal, recence)


def _ecart_significatif(a, b, code, modele):
    poste = modele.postes.get(code)
    if poste and poste.unite in (PAR_ACTION, NOMBRE):
        return abs(a - b) > 0.5
    return abs(a - b) > max(1.5, 0.005 * max(abs(a), abs(b)))


def choisir(faits, base, modele):
    groupes = defaultdict(list)
    for f in faits:
        groupes[(f.code, f.periode, f.exercice)].append(f)
    retenus = {}
    for cle, liste in groupes.items():
        liste.sort(key=_priorite)
        meilleur = liste[0]
        meilleur.retenu = True
        retenus[cle] = meilleur
        for autre in liste[1:]:
            if _ecart_significatif(meilleur.valeur, autre.valeur, cle[0], modele):
                base.ecarts.append({"code": cle[0], "periode": cle[1], "exercice": cle[2],
                                    "retenu": meilleur.valeur, "source_retenue": meilleur.source,
                                    "autre": autre.valeur, "autre_source": autre.source,
                                    "role_autre": autre.role})
    return retenus, groupes


# --------------------------------------------------------------------------- indicateurs spécifiques

SCHEMA_INDICATEURS = {
    "type": "object", "additionalProperties": False,
    "required": ["activite", "indicateurs", "correspondances"],
    "properties": {
        "activite": {"type": "string"},
        "indicateurs": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["id", "nom", "unite", "nature", "cumulatif", "principal"],
            "properties": {"id": {"type": "string"}, "nom": {"type": "string"}, "unite": {"type": "string"},
                           "nature": {"type": "string", "enum": ["operationnel", "financier"]},
                           "cumulatif": {"type": "boolean"}, "principal": {"type": "boolean"}}}},
        "correspondances": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["source", "id", "facteur"],
            "properties": {"source": {"type": "string"}, "id": {"type": "string"}, "facteur": {"type": "number"}}}},
    },
}

CONSIGNE_INDICATEURS = """Voici les indicateurs d'activité extraits des publications officielles de {societe} (BRVM : {ticker}), avec quelques valeurs d'exemple. Chaque ligne « source » est notée « nom|unite|nature ».

Construis la liste des indicateurs canoniques de cette société :
- Regroupe sous un même indicateur les libellés qui mesurent la même grandeur (synonymes, variantes d'intitulé, singulier/pluriel). Ne regroupe jamais deux grandeurs différentes (ex. volume vendu et volume produit).
- Donne à chacun un nom court sans accents, une unité commune, et pour chaque source le facteur de conversion vers cette unité (valeur canonique = valeur source x facteur ; 1 si même unité).
- Écarte (id vide) les ratios, pourcentages, variations, et les doublons d'agrégats standards déjà couverts par les états financiers (chiffre d'affaires total, résultat net, total bilan, PNB, dépôts et crédits d'une banque).
- cumulatif = true pour un flux qui s'additionne sur la période (volume vendu, production, énergie facturée) ; false pour un stock à une date (parc d'abonnés, effectif, nombre d'agences, capacité installée).
- principal = true pour au plus UN indicateur : la mesure d'activité physique la plus représentative du métier et publiée le plus régulièrement dans les rapports trimestriels (l'équivalent du volume vendu d'un distributeur pétrolier). Aucun si rien ne convient.
- activite : 2 à 4 mots sans accents décrivant le métier (ex. « Distribution petroliere », « Production de caoutchouc naturel », « Banque commerciale »).
- id : K1, K2... ; nature : reprise des sources.

Sources :
{sources}
"""


def sources_indicateurs(faits_kpi):
    sources = defaultdict(list)
    for f in faits_kpi:
        sources[f.code[1:]].append(f)
    return sources


def consigne_indicateurs(soc, sources):
    lignes = []
    for cle in sorted(sources):
        exemples = sorted(sources[cle], key=lambda f: (f.exercice, f.periode))[-4:]
        ex = "; ".join(f"{f.periode} {f.exercice} = {f.valeur:g}" for f in exemples)
        lignes.append(f"- {cle}  ({len(sources[cle])} valeurs ; {ex})")
    return CONSIGNE_INDICATEURS.format(societe=soc.nom, ticker=soc.ticker, sources="\n".join(lignes))


def canoniser_indicateurs(client, sortie, base, faits_kpi, forcer=False):
    """Regroupe les indicateurs bruts en indicateurs canoniques (un appel Claude par titre, mis en cache)."""
    cache = Path(sortie) / "indicateurs" / f"{base.ticker}.json"
    sources = sources_indicateurs(faits_kpi)
    if not sources:
        return {"activite": "", "indicateurs": [], "correspondances": []}
    cles = sorted(sources)
    if cache.exists() and not forcer:
        donnees = json.loads(cache.read_text(encoding="utf-8"))
        # Sans clé API, un regroupement plus ancien reste utilisable : les sources nouvelles sont signalées.
        if donnees.get("sources") == cles or client is None:
            return donnees["reponse"]
    if client is None:
        return {"activite": "", "indicateurs": [], "correspondances": []}
    soc = PAR_TICKER[base.ticker]
    message = client.beta.messages.create(
        model=MODELE_IA, max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA_INDICATEURS}},
        messages=[{"role": "user", "content": consigne_indicateurs(soc, sources)}],
    )
    texte = next((b.text for b in message.content if b.type == "text"), "")
    reponse = json.loads(texte)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({"sources": cles, "reponse": reponse}, ensure_ascii=False, indent=1),
                     encoding="utf-8")
    return reponse


# --------------------------------------------------------------------------- contrôles de vraisemblance

def alertes_vraisemblance(base, modele):
    # Ordre de grandeur : un facteur proche de 1 000 avec la médiane du poste trahit une erreur d'unité
    # (milliers / millions / unités) ; les petits montants, naturellement volatils, ne sont pas testés.
    par_code = defaultdict(list)
    for (code, per, ex), f in base.valeurs.items():
        if per == "FY" and f.valeur:
            par_code[code].append((ex, f))
    for code, liste in par_code.items():
        poste = modele.postes.get(code)
        if len(liste) < 3 or (poste and poste.unite != "M"):
            continue
        med = statistics.median(abs(f.valeur) for _, f in liste)
        for ex, f in liste:
            if not med or max(abs(f.valeur), med) < 1000:
                continue
            rapport = max(abs(f.valeur), med) / max(min(abs(f.valeur), med), 1e-9)
            if 300 <= rapport <= 3000:
                base.alertes.append(f"{code} {ex} : {f.valeur:,.0f} hors de l'ordre de grandeur habituel "
                                    f"(mediane {med:,.0f}) - verifier l'unite ({f.source})")
    # Cumuls : T1 <= S1 <= 9M <= exercice pour le chiffre d'affaires / PNB.
    ca = modele.chiffre_affaires
    for ex in sorted({e for (_, _, e) in base.valeurs}):
        suite = [(p, base.v(ca, p, ex)) for p in ("T1", "S1", "9M", "FY")]
        suite = [(p, v) for p, v in suite if v is not None]
        for (p1, v1), (p2, v2) in zip(suite, suite[1:]):
            if v1 > v2 * 1.001 and v2 > 0:
                base.alertes.append(f"{ca} {ex} : cumul {p1} ({v1:,.0f}) superieur au cumul {p2} ({v2:,.0f})")


def consolider(client, sortie, docs, ticker, forcer_indicateurs=False):
    soc = PAR_TICKER[ticker]
    modele = MODELES[soc.modele]
    base = Base(ticker=ticker, modele=soc.modele)
    faits = charger_faits(sortie, docs, base)
    postes = [f for f in faits if not f.code.startswith("?")]
    kpis = [f for f in faits if f.code.startswith("?")]

    # Devise et périmètre dominants (une seule série cohérente par classeur).
    if postes:
        base.devise = Counter(f.devise for f in postes).most_common(1)[0][0]
        couverture = defaultdict(set)
        for f in postes:
            if f.devise == base.devise:
                couverture[f.perimetre].add((f.periode, f.exercice))
        base.perimetre = max(sorted(couverture), key=lambda p: (len(couverture[p]), p == "social"))
    garder = [f for f in postes if f.devise == base.devise and f.perimetre == base.perimetre]
    base.valeurs, base.candidats = choisir(garder, base, modele)

    # Indicateurs : regroupement canonique puis même règle de choix.
    canon = canoniser_indicateurs(client, sortie, base, kpis, forcer_indicateurs)
    base.activite = canon.get("activite", "")
    base.indicateurs = [k for k in canon.get("indicateurs", []) if k.get("id")]
    corr = {c["source"]: c for c in canon.get("correspondances", [])}
    faits_kpi, non_regroupes = [], set()
    for f in kpis:
        c = corr.get(f.code[1:])
        if c is None:
            non_regroupes.add(f.code[1:])
        if not c or not c.get("id"):
            continue
        f.code, f.valeur = c["id"], f.valeur * (c.get("facteur") or 1)
        faits_kpi.append(f)
    if non_regroupes:
        base.alertes.append(f"{len(non_regroupes)} indicateur(s) brut(s) non regroupe(s) : relancer le regroupement "
                            f"des indicateurs ({', '.join(sorted(non_regroupes)[:3])}...)")
    base.kpi, _ = choisir(faits_kpi, base, modele)

    alertes_vraisemblance(base, modele)
    base.tous_les_faits = postes + faits_kpi
    for d in base.documents:
        if d["erreur"]:
            base.alertes.append(f"Document non exploite ({d['erreur']}) : {d['fichier']}")
    return base


# --------------------------------------------------------------------------- base de données à plat

CHAMPS_BASE = ["ticker", "societe", "modele", "code", "libelle", "periode", "exercice", "date_fin", "valeur",
               "unite", "devise", "perimetre", "referentiel", "retenu", "role", "type_document", "statut",
               "fichier", "page", "date_publication", "libelle_source"]


def lignes_base(base):
    soc = PAR_TICKER[base.ticker]
    modele = MODELES[base.modele]
    noms_kpi = {k["id"]: k for k in base.indicateurs}
    for f in base.tous_les_faits:
        poste = modele.postes.get(f.code)
        if poste:
            libelle = poste.libelle
            unite = {PAR_ACTION: f"{f.devise} par action", NOMBRE: "nombre"}.get(poste.unite, f"millions {f.devise}")
        else:
            k = noms_kpi.get(f.code, {})
            libelle, unite = k.get("nom", f.libelle_source), k.get("unite", f.unite_source)
        yield {"ticker": base.ticker, "societe": soc.nom, "modele": base.modele, "code": f.code,
               "libelle": libelle, "periode": f.periode, "exercice": f.exercice, "date_fin": f.date_fin,
               "valeur": round(f.valeur, 6), "unite": unite, "devise": f.devise, "perimetre": f.perimetre,
               "referentiel": f.referentiel, "retenu": int(f.retenu), "role": f.role,
               "type_document": f.doc_type, "statut": f.statut, "fichier": f.fichier, "page": f.page,
               "date_publication": f.date_publication, "libelle_source": f.libelle_source}


def ecrire_base_plate(chemin, bases):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    with open(chemin, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=CHAMPS_BASE, delimiter=";")
        w.writeheader()
        for b in bases:
            w.writerows(lignes_base(b))
