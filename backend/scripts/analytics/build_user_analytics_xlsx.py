"""
Classeur Excel d'analyse de l'activité et du comportement des utilisateurs AfriBourse.

Source : un export complet produit par scripts/exportFullDatabase.ts (un JSON par collection).
Usage  : python scripts/analytics/build_user_analytics_xlsx.py <dossier_export> <fichier_sortie.xlsx>

Exclus de toutes les analyses (listés dans l'onglet « Comptes exclus ») :
  - les 2 000 comptes fictifs créés par les anciens scripts seed-fake-users / seed-challenge-enrollment
    (repérés par user_profiles.discovery_channel renseigné : champ que seul ce seed remplissait) ;
  - le compte admin et les adresses @example.com.
"""
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from openpyxl import Workbook
from openpyxl.chart import BarChart, LineChart, Reference
from openpyxl.comments import Comment
from openpyxl.formatting.rule import ColorScaleRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName

SRC, OUT = sys.argv[1], sys.argv[2]

# ─── chargement ──────────────────────────────────────────────────────────────

def load(name):
    p = os.path.join(SRC, name + '.json')
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else []


def oid(v):
    if isinstance(v, dict) and '$oid' in v:
        return v['$oid']
    return v


def dt(v):
    if v is None:
        return None
    if isinstance(v, dict):
        v = v.get('$date', v)
        if isinstance(v, dict) and '$numberLong' in v:
            return datetime.utcfromtimestamp(int(v['$numberLong']) / 1000)
    if isinstance(v, (int, float)):
        return datetime.utcfromtimestamp(v / 1000)
    if isinstance(v, str):
        s = v.replace('Z', '')
        try:
            d = datetime.fromisoformat(s)
        except ValueError:
            return None
        return d.replace(tzinfo=None, microsecond=0)
    return None


def num(v):
    if v is None:
        return None
    if isinstance(v, dict):
        v = v.get('$numberLong') or v.get('$numberDouble') or v.get('$numberInt')
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


summary = json.load(open(os.path.join(SRC, '_summary.json'), encoding='utf-8'))
EXPORT_DT = dt(summary['date'])

users = load('users')
profiles = {oid(p['userId']): p for p in load('user_profiles')}
oauth = defaultdict(set)
for o in load('oauth_accounts'):
    oauth[oid(o['user_id'])].add(o['provider'])

# ─── comptes exclus ──────────────────────────────────────────────────────────

excluded = {}
for u in users:
    uid = oid(u['_id'])
    p = profiles.get(uid, {})
    if p.get('discovery_channel'):
        excluded[uid] = 'Compte fictif (seed challenge)'
    elif u.get('role') == 'admin':
        excluded[uid] = 'Compte administrateur'
    elif u.get('email', '').lower().endswith('@example.com'):
        excluded[uid] = 'Adresse de test (@example.com)'

real_users = [u for u in users if oid(u['_id']) not in excluded]
REAL = {oid(u['_id']) for u in real_users}
uname = {}
for u in users:
    uid = oid(u['_id'])
    uname[uid] = profiles.get(uid, {}).get('username') or (u.get('name') or '').strip() or uid[-6:]

# ─── événements d'activité ───────────────────────────────────────────────────

active_days = defaultdict(set)      # uid -> {date}
last_event = {}                      # uid -> datetime


def touch(uid, d):
    if uid not in REAL or d is None:
        return
    active_days[uid].add(d.date())
    if uid not in last_event or d > last_event[uid]:
        last_event[uid] = d


# pages vues
page_views = load('page_views')
pv_count = Counter()
pv_sessions = defaultdict(set)
pv_device = defaultdict(Counter)
pv_stock = Counter()
pv_news = Counter()
pv_comm = Counter()
pv_offer = Counter()
OFFER_PREFIX = ('/subscriptions', '/formation', '/webinaires', '/parcours', '/pricing', '/echelonner')
pv_kept = []                         # pages vues hors comptes exclus
for v in page_views:
    uid = oid(v.get('userId'))
    if uid and uid in excluded:
        continue
    v['_dt'] = dt(v['created_at'])
    v['_uid'] = uid if uid in REAL else None
    v['_path'] = (v.get('page_path') or '/').split('?')[0].split('#')[0] or '/'
    pv_kept.append(v)
    if v['_uid']:
        pv_count[uid] += 1
        if v.get('sessionId'):
            pv_sessions[uid].add(v['sessionId'])
        pv_device[uid][v.get('device_type') or 'inconnu'] += 1
        path = v['_path']
        if path.startswith('/stock/'):
            pv_stock[uid] += 1
        elif path.startswith('/news'):
            pv_news[uid] += 1
        elif path.startswith('/communit'):
            pv_comm[uid] += 1
        if path.startswith(OFFER_PREFIX):
            pv_offer[uid] += 1
        touch(uid, v['_dt'])

# actions suivies
actions = [a for a in load('user_action_tracking') if oid(a.get('userId')) in REAL]
act_by_user = defaultdict(Counter)
for a in actions:
    a['_dt'] = dt(a['created_at'])
    uid = oid(a['userId'])
    act_by_user[uid][a['action_type']] += 1
    touch(uid, a['_dt'])

# portefeuilles & transactions
stocks = load('stocks')
price = {s['symbol']: num(s.get('current_price')) for s in stocks}
stock_info = {s['symbol']: s for s in stocks}
portfolios = load('portfolios')
pf_owner = {oid(p['_id']): oid(p['userId']) for p in portfolios}
pf_wallet = {oid(p['_id']): p.get('wallet_type') for p in portfolios}
positions_by_pf = defaultdict(list)
for pos in load('positions'):
    positions_by_pf[oid(pos['portfolioId'])].append(pos)

pf_value = defaultdict(float)
pf_capital = defaultdict(float)
has_sandbox = set()
for p in portfolios:
    uid = oid(p['userId'])
    if uid not in REAL or p.get('wallet_type') != 'SANDBOX':
        continue
    has_sandbox.add(uid)
    val = num(p.get('cash_balance')) or 0
    for pos in positions_by_pf[oid(p['_id'])]:
        px = price.get(pos['stock_ticker']) or num(pos.get('average_buy_price')) or 0
        val += (num(pos.get('quantity')) or 0) * px
    pf_value[uid] += val
    pf_capital[uid] += num(p.get('initial_balance')) or 0

trades = []
for t in load('transactions'):
    uid = pf_owner.get(oid(t['portfolioId']))
    if uid not in REAL:
        continue
    t['_uid'] = uid
    t['_dt'] = dt(t['created_at'])
    t['_wallet'] = pf_wallet.get(oid(t['portfolioId']))
    trades.append(t)
    touch(uid, t['_dt'])
trades.sort(key=lambda t: t['_dt'])
tr_by_user = defaultdict(list)
for t in trades:
    tr_by_user[t['_uid']].append(t)

# apprentissage
modules = load('learning_modules')
mod_by_id = {oid(m['_id']): m for m in modules}
lp_by_user = defaultdict(list)
lp_all = []
for lp in load('learning_progress'):
    uid = oid(lp['userId'])
    if uid not in REAL:
        continue
    lp_by_user[uid].append(lp)
    lp_all.append(lp)
    for k in ('completed_at', 'last_quiz_attempt_at'):
        touch(uid, dt(lp.get(k)))

QUIZ_PASS = 70

# autres usages
watch = Counter(oid(w['userId']) for w in load('watchlist_items'))
for w in load('watchlists'):
    entries = w.get('entries')
    if isinstance(entries, list):
        watch[oid(w.get('userId'))] += len(entries)
alerts = Counter(oid(a['userId']) for a in load('price_alerts'))
posts = Counter(oid(p['author_id']) for p in load('posts'))
comments = Counter(oid(c['author_id']) for c in load('comments'))
follows = load('follows')
following = Counter(oid(f['followerId']) for f in follows if oid(f['followerId']) in REAL)
followers = Counter(oid(f['followingId']) for f in follows if oid(f['followerId']) in REAL)
communities = Counter(oid(m['user_id']) for m in load('community_members'))
tm_sessions = Counter(oid(s['userId']) for s in load('time_machine_sessions'))
email_to_uid = {u['email'].lower(): oid(u['_id']) for u in users if u.get('email')}
webinar = set()
for w in load('webinar_registrations'):
    uid = oid(w.get('userId')) or email_to_uid.get((w.get('email') or '').lower())
    if uid:
        webinar.add(uid)

payments = [p for p in load('payments') if oid(p.get('userId')) not in excluded]
pay_try = Counter()
pay_ok = Counter()
pay_amt = defaultdict(float)
for p in payments:
    uid = oid(p.get('userId'))
    pay_try[uid] += 1
    if p.get('status') == 'COMPLETED':
        pay_ok[uid] += 1
        pay_amt[uid] += num(p.get('amount')) or 0

for u in real_users:
    uid = oid(u['_id'])
    if u.get('last_login_at'):
        d = dt(u['last_login_at'])
        if uid not in last_event or (d and d > last_event[uid]):
            last_event[uid] = d

# ─── libellés ────────────────────────────────────────────────────────────────

Q1 = {'A': 'Apprendre les bases', 'B': 'Décider en connaissance de cause',
      'C': 'Faire fructifier son capital', 'D': 'Explorer les marchés africains'}
Q2 = {'A': 'Aucune expérience', 'B': 'Quelques notions', 'C': 'Intermédiaire',
      'D': 'Expérimenté', 'E': 'Expert / pro'}
Q3 = {'A': "Moins d'un an", 'B': '1 à 3 ans', 'C': 'Plus de 3 ans', 'D': 'Ne sait pas encore'}
PROFILE = {'apprenti': "L'Apprenti", 'decideur': 'Le Décideur', 'investisseur': "L'Investisseur",
           'explorateur': "L'Explorateur", 'curieux': 'Curieux'}
DEVICE = {'mobile': 'Mobile', 'desktop': 'Ordinateur', 'tablet': 'Tablette'}
TIER = {'free': 'Gratuit', 'premium': 'Premium', 'max': 'Max', None: 'Non renseigné'}
ACTION_LABEL = {
    'search_stock': "Recherche d'un titre", 'start_learning_module': 'Ouverture de module',
    'simulate_sell': 'Vente simulée', 'take_quiz': 'Début de quiz', 'ai_call': 'Question à SIMBA',
    'view_article': "Lecture d'article", 'filter_stocks': 'Filtre des titres',
    'complete_learning_module': 'Module terminé', 'add_to_watchlist': 'Ajout à la watchlist',
    'TIME_MACHINE': 'Time Machine', 'view_pricing': 'Visite page tarifs', 'quiz_passed': 'Quiz réussi',
    'page_tour_viewed': 'Guide de page affiché', 'quiz_failed': 'Quiz échoué',
    'page_tour_done': 'Guide de page terminé', 'welcome_tour_viewed': 'Présentation affichée',
    'start_checkout': 'Début de paiement', 'pack_referral_code_captured': 'Code parrainage saisi',
    'ai_feedback': 'Avis sur une réponse SIMBA', 'quiz_retry': 'Quiz relancé',
    'first_trade_viewed': 'Premier trade guidé affiché', 'survey_skipped': 'Questionnaire passé',
    'welcome_tour_done': 'Présentation terminée', 'simulate_buy': 'Achat simulé',
    'cohort_preregistered': 'Pré-inscription cohorte', 'first_trade_done': 'Premier trade guidé fait',
    'webinar_pack_click': 'Clic pack webinaire', 'page_tour_skipped': 'Guide de page passé',
    'cohort_payment_initiated': 'Paiement cohorte initié', 'first_quiz_cta': 'Clic premier quiz',
    'journey_step2_cta': 'Parcours étape 2 (clic)', 'formation_page_viewed': 'Page formation vue',
    'webinar_pack_payment_initiated': 'Paiement pack webinaire initié',
    'first_trade_skipped': 'Premier trade guidé passé', 'webinar_register_click': 'Clic inscription webinaire',
    'journey_skipped': 'Parcours passé', 'webinar_pack_payment_failed': 'Paiement pack webinaire échoué',
    'formation_operator_selected': 'Opérateur choisi (formation)',
    'formation_pricing_viewed': 'Tarifs formation vus', 'promo_popup_cta_click': 'Clic pop-up promo',
    'installment_mode_selected': 'Paiement en 3× choisi', 'installment_preregistered': 'Pré-inscription 3×',
    'presentiel_selected': 'Présentiel choisi', 'welcome_tour_skipped': 'Présentation passée',
    'news_poll_viewed': 'Sondage actualités affiché', 'news_poll_option_toggled': 'Sondage : action cochée',
    'news_poll_other_opened': 'Sondage : « Autre action » ouvert', 'news_poll_other_added': 'Sondage : autre action ajoutée',
    'news_poll_submit_clicked': 'Sondage : validation', 'news_poll_vote_saved': 'Sondage : vote enregistré',
    'news_poll_vote_failed': 'Sondage : échec du vote', 'news_poll_edit_clicked': 'Sondage : modifier mon choix',
}

# ─── mise en forme ───────────────────────────────────────────────────────────

FONT = 'Arial'
NAVY, ORANGE, LIGHT = '1F3864', 'F28C28', 'EEF2F8'
F_BASE = Font(name=FONT, size=10)
F_HEAD = Font(name=FONT, size=10, bold=True, color='FFFFFF')
F_TITLE = Font(name=FONT, size=14, bold=True, color=NAVY)
F_SUB = Font(name=FONT, size=11, bold=True, color=NAVY)
F_NOTE = Font(name=FONT, size=9, italic=True, color='595959')
F_BOLD = Font(name=FONT, size=10, bold=True)
FILL_HEAD = PatternFill('solid', fgColor=NAVY)
FILL_KPI = PatternFill('solid', fgColor=LIGHT)
THIN = Side(style='thin', color='D9D9D9')
BORDER = Border(bottom=THIN)
DATE = 'dd/mm/yyyy'
DATETIME = 'dd/mm/yyyy hh:mm'
INT = '#,##0'
PCT = '0.0%'
DEC = '#,##0.0'

wb = Workbook()
wb.remove(wb.active)


def sheet(title):
    ws = wb.create_sheet(title)
    ws.sheet_view.showGridLines = False
    return ws


def header(ws, row, col, labels, widths=None):
    for i, lab in enumerate(labels):
        c = ws.cell(row=row, column=col + i, value=lab)
        c.font, c.fill = F_HEAD, FILL_HEAD
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    ws.row_dimensions[row].height = 30
    if widths:
        for i, w in enumerate(widths):
            ws.column_dimensions[get_column_letter(col + i)].width = w


def put(ws, row, col, value, fmt=None, font=None):
    c = ws.cell(row=row, column=col, value=None if value == '' else value)
    c.font = font or F_BASE
    if fmt:
        c.number_format = fmt
    return c


def title(ws, text, sub=None):
    put(ws, 1, 1, text, font=F_TITLE)
    if sub:
        put(ws, 2, 1, sub, font=F_NOTE)


def write_table(ws, start_row, cols, rows):
    """cols: [(entête, largeur, format)] ; rows: listes de valeurs (str '=' → formule, fonction r → formule)."""
    header(ws, start_row, 1, [c[0] for c in cols], [c[1] for c in cols])
    for i, row in enumerate(rows):
        r = start_row + 1 + i
        for j, v in enumerate(row):
            if callable(v):
                v = v(r)
            put(ws, r, j + 1, v, cols[j][2])
    end = start_row + len(rows)
    ws.freeze_panes = ws.cell(row=start_row + 1, column=1)
    ws.auto_filter.ref = f'A{start_row}:{get_column_letter(len(cols))}{max(end, start_row + 1)}'
    return end


def style_chart(ch):
    ch.roundedCorners = False
    if ch.legend is not None:
        ch.legend.overlay = False
        ch.legend.position = 'b'
    if ch.title is not None:
        ch.title.overlay = False
    ch.x_axis.delete = False
    ch.y_axis.delete = False
    for ax in (ch.x_axis, ch.y_axis):
        if ax.title is not None:
            ax.title.overlay = False


# ═════════════════════════════════════════════════════════════════════════════
# Onglets (créés dans l'ordre d'affichage, remplis ensuite)
# ═════════════════════════════════════════════════════════════════════════════
ws_read = sheet('Lisez-moi')
ws_kpi = sheet('KPIs')
ws_fun = sheet('Entonnoir')
ws_seg = sheet('Segments')
ws_users = sheet('Utilisateurs')
ws_month = sheet('Activité mensuelle')
ws_day = sheet('Activité quotidienne')
ws_ret = sheet('Rétention')
ws_hours = sheet('Heures & jours')
ws_acq = sheet('Acquisition')
ws_feat = sheet('Fonctionnalités')
ws_pages = sheet('Pages')
ws_learn = sheet('Apprentissage')
ws_stocks = sheet('Titres')
ws_pay = sheet('Paiements')
ws_jact = sheet('Journal actions')
ws_jtr = sheet('Journal trades')
ws_jpv = sheet('Journal pages vues')
ws_excl = sheet('Comptes exclus')

# ─── Lisez-moi (porte la date de l'export, nommée DateExport) ────────────────
title(ws_read, "Analyse de l'activité et du comportement des utilisateurs — AfriBourse")
put(ws_read, 3, 1, 'Date de la photo de la base (UTC)', font=F_BOLD)
put(ws_read, 3, 2, EXPORT_DT, DATETIME, F_BOLD)
wb.defined_names['DateExport'] = DefinedName('DateExport', attr_text="'Lisez-moi'!$B$3")
ws_read.column_dimensions['A'].width = 34
ws_read.column_dimensions['B'].width = 110
readme = [
    ('Source', f"Export complet MongoDB (lecture seule) : backups/{os.path.basename(SRC.rstrip('/'))}"),
    ('Périmètre', f"{len(real_users)} utilisateurs réels. Exclus : {sum(1 for v in excluded.values() if 'fictif' in v)} comptes fictifs "
                  "(anciens scripts seed du challenge), le compte admin et les adresses @example.com — voir « Comptes exclus »."),
    ('Fuseau horaire', "Toutes les heures sont en GMT (= heure d'Abidjan, Dakar, Lomé ; +1 h pour Cotonou, Niamey, Douala)."),
    ('Début du suivi', "Pages vues et actions sont enregistrées depuis le 25/01/2026 : l'activité des comptes plus anciens "
                       "n'est pas visible avant cette date (jours actifs, rétention). Décembre 2026 est partiel."),
    ('Jour actif', "Jour où l'utilisateur a vu au moins une page connectée, fait une action suivie, passé un ordre, "
                   "terminé un module ou tenté un quiz."),
    ('Dernière activité', "Dernier de ces événements, ou la dernière connexion si elle est plus récente."),
    ('Actif 30 j', "Dernière activité il y a 30 jours ou moins (par rapport à la date de la photo)."),
    ('Segment', "Calculé par formule dans « Utilisateurs » : Client payant > Nouveau (≤ 7 j d'ancienneté) > "
                "Aucune activité suivie > Venu un seul jour > Actif (trader ≥ 5 ordres / apprenant ≥ 1 module terminé / "
                "explorateur) > En recul (31–90 j) > Perdu (> 90 j)."),
    ('Quiz réussi', f"Score ≥ {QUIZ_PASS} % (seuil de l'Académie)."),
    ('Valeur portefeuille', "Portefeuille(s) simulé(s) SANDBOX : liquidités + positions × dernier cours connu. "
                            "Le portefeuille du concours n'est pas valorisé."),
    ('Questionnaire', "Q1 objectif, Q2 niveau en bourse, Q3 horizon (« Quand comptez-vous utiliser ces fonds ? »)."),
    ('Formules', "KPIs, Entonnoir, Segments, Acquisition, les pourcentages et les colonnes calculées d'« Utilisateurs » "
                 "sont des formules : filtrer ou corriger « Utilisateurs » les met à jour."),
    ('Données personnelles', "Le classeur contient des e-mails : ne pas le diffuser hors de l'équipe."),
]
for i, (k, v) in enumerate(readme):
    put(ws_read, 5 + i, 1, k, font=F_BOLD)
    c = put(ws_read, 5 + i, 2, v)
    c.alignment = Alignment(wrap_text=True, vertical='top')
put(ws_read, 6 + len(readme), 1, 'Onglets', font=F_SUB)
tabs = [
    ('KPIs', 'Chiffres clés.'), ('Entonnoir', "Étapes d'activation, en % des inscrits."),
    ('Segments', 'Répartition des utilisateurs par segment de cycle de vie.'),
    ('Utilisateurs', 'Une ligne par utilisateur réel avec tous ses indicateurs (base de toutes les formules).'),
    ('Activité mensuelle', 'Inscriptions, actifs mensuels, sessions, ordres, paiements par mois.'),
    ('Activité quotidienne', 'Actifs, sessions et pages vues par jour depuis le début du suivi.'),
    ('Rétention', "Cohortes par mois d'inscription : retours J1–J7, J8–J30, J31–J90 et grille mois par mois."),
    ('Heures & jours', 'Pages vues par jour de la semaine et heure (GMT).'),
    ('Acquisition', "Inscrits et engagement par méthode d'inscription, réponse au questionnaire, pays ; sources de trafic."),
    ('Fonctionnalités', 'Adoption de chaque fonctionnalité et détail des actions suivies.'),
    ('Pages', 'Pages les plus vues.'), ('Apprentissage', 'Ouverture, complétion et quiz par module.'),
    ('Titres', 'Intérêt par action BRVM : fiches vues, watchlist, ordres.'),
    ('Paiements', 'Toutes les tentatives de paiement.'),
    ('Journal actions / trades / pages vues', 'Événements bruts pour vos propres tableaux croisés.'),
    ('Comptes exclus', 'Comptes retirés de l\'analyse et motif.'),
]
for i, (k, v) in enumerate(tabs):
    put(ws_read, 7 + len(readme) + i, 1, k, font=F_BOLD)
    put(ws_read, 7 + len(readme) + i, 2, v)

# ─── Utilisateurs ────────────────────────────────────────────────────────────
U_COLS = [
    # clé, entête, largeur, format
    ('id', 'ID utilisateur', 26, None), ('username', "Nom d'utilisateur", 18, None),
    ('first', 'Prénom', 14, None), ('last', 'Nom', 14, None), ('email', 'E-mail', 28, None),
    ('signup', "Date d'inscription", 16, DATETIME), ('signup_month', "Mois d'inscription", 11, None),
    ('method', "Méthode d'inscription", 14, None), ('verified', 'E-mail vérifié', 10, None),
    ('survey', 'Questionnaire complété', 13, None), ('q1', 'Objectif (Q1)', 24, None),
    ('q2', 'Niveau déclaré (Q2)', 16, None), ('q3', 'Horizon (Q3)', 16, None),
    ('profile', 'Profil', 14, None), ('country', 'Pays', 14, None), ('tier', 'Abonnement', 12, None),
    ('last_login', 'Dernière connexion', 16, DATETIME), ('last_act', 'Dernière activité', 16, DATETIME),
    ('age', 'Ancienneté (jours)', 11, INT), ('since', 'Jours depuis dernière activité', 12, INT),
    ('active30', 'Actif 30 j', 9, None), ('segment', 'Segment', 22, None),
    ('days', 'Jours actifs', 9, INT), ('sessions', 'Sessions', 9, INT), ('pv', 'Pages vues', 9, INT),
    ('device', 'Appareil principal', 12, None), ('pv_stock', 'Fiches titres vues', 10, INT),
    ('pv_news', 'Pages actualités vues', 11, INT), ('pv_comm', 'Pages communauté vues', 11, INT),
    ('mod_open', 'Modules ouverts', 9, INT), ('mod_done', 'Modules terminés', 9, INT),
    ('quiz_try', 'Quiz tentés', 9, INT), ('quiz_ok', 'Quiz réussis', 9, INT),
    ('quiz_avg', 'Score quiz moyen', 9, DEC), ('learn_min', "Temps d'apprentissage (min)", 11, INT),
    ('trades', 'Ordres passés', 9, INT), ('buys', 'Achats', 8, INT), ('sells', 'Ventes', 8, INT),
    ('volume', 'Volume échangé (FCFA)', 14, INT), ('first_trade', 'Date 1er ordre', 16, DATETIME),
    ('to_trade', 'Délai inscription → 1er ordre (jours)', 13, INT), ('tickers', 'Titres différents tradés', 10, INT),
    ('capital', 'Capital initial (FCFA)', 13, INT), ('value', 'Valeur portefeuille (FCFA)', 14, INT),
    ('perf', 'Performance portefeuille', 11, PCT), ('watch', 'Titres en watchlist', 10, INT),
    ('alerts', 'Alertes prix', 8, INT), ('posts', 'Publications', 9, INT), ('comments', 'Commentaires', 9, INT),
    ('following', 'Abonnements', 9, INT), ('followers', 'Abonnés', 8, INT),
    ('communities', 'Communautés', 9, INT), ('simba', 'Questions SIMBA', 9, INT),
    ('tm', 'Sessions Time Machine', 10, INT), ('pv_offer', "Vues pages d'offres", 10, INT),
    ('pay_try', 'Paiements tentés', 9, INT), ('pay_ok', 'Paiements réussis', 9, INT),
    ('pay_amt', 'Montant payé (FCFA)', 12, INT), ('webinar', 'Inscrit webinaire / pack', 11, None),
    ('xp', 'XP total', 9, INT), ('level', 'Niveau', 7, INT), ('streak', 'Série max (jours)', 9, INT),
]
UL = {k: get_column_letter(i + 1) for i, (k, *_r) in enumerate(U_COLS)}


def F(tpl, r):
    return '=' + re.sub(r'\{(\w+)\}', lambda m: f'{UL[m.group(1)]}{r}', tpl)


U_FORMULAS = {
    'age': 'INT(DateExport-{signup})',
    'since': 'IF({last_act}="","",INT(DateExport-{last_act}))',
    'active30': 'IF({since}="","Non",IF({since}<=30,"Oui","Non"))',
    'segment': ('IF({pay_ok}>0,"Client payant",IF({age}<=7,"Nouveau (≤ 7 j)",IF({days}=0,"Aucune activité suivie",'
                'IF({days}=1,"Venu un seul jour",IF({since}<=30,IF({trades}>=5,"Actif – trader",'
                'IF({mod_done}>=1,"Actif – apprenant","Actif – explorateur")),'
                'IF({since}<=90,"En recul (31–90 j)","Perdu (> 90 j)"))))))'),
    'to_trade': 'IF({first_trade}="","",INT({first_trade})-INT({signup}))',
    'perf': 'IF(OR({value}="",{capital}="",{capital}=0),"",{value}/{capital}-1)',
}

user_rows = []
for u in sorted(real_users, key=lambda x: dt(x['created_at'])):
    uid = oid(u['_id'])
    p = profiles.get(uid, {})
    ds = p.get('discovery_survey') or {}
    lps = lp_by_user[uid]
    scores = [num(l.get('quiz_score')) for l in lps if l.get('quiz_score') is not None]
    tr = tr_by_user[uid]
    signup = dt(u['created_at'])
    dev = pv_device[uid].most_common(1)
    prov = sorted(oauth.get(uid, []))
    v = {
        'id': uid, 'username': p.get('username') or '', 'first': (u.get('name') or '').strip(),
        'last': (u.get('lastname') or '').strip(), 'email': u.get('email'), 'signup': signup,
        'signup_month': signup.strftime('%Y-%m'),
        'method': ' + '.join(x.capitalize() for x in prov) if prov else 'E-mail',
        'verified': 'Oui' if u.get('email_verified_at') else 'Non',
        'survey': 'Oui' if p.get('survey_completed') else 'Non',
        'q1': Q1.get(ds.get('q1'), ''), 'q2': Q2.get(ds.get('q2'), ''), 'q3': Q3.get(ds.get('q3'), ''),
        'profile': PROFILE.get(ds.get('profile_type') or p.get('profile_type'), ds.get('profile_type') or p.get('profile_type') or ''),
        'country': p.get('country') or '', 'tier': TIER.get(u.get('subscriptionTier'), u.get('subscriptionTier')),
        'last_login': dt(u.get('last_login_at')), 'last_act': last_event.get(uid),
        'days': len(active_days[uid]), 'sessions': len(pv_sessions[uid]), 'pv': pv_count[uid],
        'device': DEVICE.get(dev[0][0], dev[0][0]) if dev else '',
        'pv_stock': pv_stock[uid], 'pv_news': pv_news[uid], 'pv_comm': pv_comm[uid],
        'mod_open': len(lps), 'mod_done': sum(1 for l in lps if l.get('is_completed')),
        'quiz_try': len(scores), 'quiz_ok': sum(1 for s in scores if s >= QUIZ_PASS),
        'quiz_avg': round(sum(scores) / len(scores), 1) if scores else None,
        'learn_min': sum(num(l.get('time_spent_minutes')) or 0 for l in lps),
        'trades': len(tr), 'buys': sum(1 for t in tr if t['type'] == 'BUY'),
        'sells': sum(1 for t in tr if t['type'] == 'SELL'),
        'volume': round(sum((num(t['quantity']) or 0) * (num(t['price_per_share']) or 0) for t in tr)),
        'first_trade': tr[0]['_dt'] if tr else None, 'tickers': len({t['stock_ticker'] for t in tr}),
        'capital': round(pf_capital[uid]) if uid in has_sandbox else None,
        'value': round(pf_value[uid]) if uid in has_sandbox else None,
        'watch': watch[uid], 'alerts': alerts[uid], 'posts': posts[uid], 'comments': comments[uid],
        'following': following[uid], 'followers': followers[uid], 'communities': communities[uid],
        'simba': act_by_user[uid]['ai_call'], 'tm': tm_sessions[uid], 'pv_offer': pv_offer[uid],
        'pay_try': pay_try[uid], 'pay_ok': pay_ok[uid], 'pay_amt': round(pay_amt[uid]),
        'webinar': 'Oui' if uid in webinar else 'Non',
        'xp': p.get('total_xp') or 0, 'level': p.get('level') or 1, 'streak': p.get('longest_streak') or 0,
    }
    row = []
    for k, *_r in U_COLS:
        if k in U_FORMULAS:
            row.append((lambda tpl: (lambda r: F(tpl, r)))(U_FORMULAS[k]))
        else:
            row.append(v.get(k))
    user_rows.append(row)

title(ws_users, 'Utilisateurs réels — une ligne par compte')
put(ws_users, 2, 1, 'Colonnes en orange : formules (ancienneté, récence, segment, délai, performance).', font=F_NOTE)
U_HEAD = 3
U_END = write_table(ws_users, U_HEAD, [(h, w, f) for _k, h, w, f in U_COLS], user_rows)
for k in U_FORMULAS:
    ws_users[f'{UL[k]}{U_HEAD}'].fill = PatternFill('solid', fgColor=ORANGE)
ws_users.freeze_panes = f'C{U_HEAD + 1}'
N1, N2 = U_HEAD + 1, U_END


def UR(k):
    """Plage absolue d'une colonne d'Utilisateurs."""
    return f"Utilisateurs!${UL[k]}${N1}:${UL[k]}${N2}"


# ─── Paiements ───────────────────────────────────────────────────────────────
pay_rows = []
for p in sorted(payments, key=lambda x: dt(x['created_at'])):
    uid = oid(p.get('userId'))
    d = dt(p['created_at'])
    pay_rows.append([d, d.strftime('%Y-%m'), uid or '', uname.get(uid, ''), p.get('planName') or '',
                     p.get('planId') or '', num(p.get('amount')), p.get('currency') or '',
                     p.get('correspondent') or '', p.get('status') or '', p.get('failureReason') and
                     (p['failureReason'] if isinstance(p['failureReason'], str) else json.dumps(p['failureReason'], ensure_ascii=False)[:200]) or ''])
title(ws_pay, 'Tentatives de paiement (PawaPay)')
PAY_END = write_table(ws_pay, 3, [('Date', 16, DATETIME), ('Mois', 9, None), ('ID utilisateur', 26, None),
                                  ('Utilisateur', 18, None), ('Offre', 40, None), ('Plan', 26, None),
                                  ('Montant', 11, INT), ('Devise', 8, None), ('Opérateur', 18, None),
                                  ('Statut', 12, None), ('Motif échec', 50, None)], pay_rows)
PAY_M, PAY_S, PAY_A = f'Paiements!$B$4:$B${PAY_END}', f'Paiements!$J$4:$J${PAY_END}', f'Paiements!$G$4:$G${PAY_END}'

# ─── Activité quotidienne ────────────────────────────────────────────────────
TRACK_START = min(v['_dt'] for v in pv_kept).date()
END_DAY = EXPORT_DT.date()
day_sessions = defaultdict(set)
day_pv = Counter()
for v in pv_kept:
    d = v['_dt'].date()
    day_pv[d] += 1
    if v.get('sessionId'):
        day_sessions[d].add(v['sessionId'])
day_active = defaultdict(set)
for uid, days in active_days.items():
    for d in days:
        day_active[d].add(uid)
day_trades = Counter(t['_dt'].date() for t in trades)

days_list = []
d = TRACK_START
while d <= END_DAY:
    days_list.append(d)
    d += timedelta(days=1)
daily_rows = []
for d in days_list:
    daily_rows.append([
        datetime(d.year, d.month, d.day), len(day_active[d]), len(day_sessions[d]), day_pv[d],
        lambda r: f'=COUNTIFS({UR("signup")},">="&A{r},{UR("signup")},"<"&A{r}+1)', day_trades[d],
    ])
title(ws_day, 'Activité quotidienne', f'Depuis le début du suivi ({TRACK_START:%d/%m/%Y}). Jour en GMT.')
DAY_END = write_table(ws_day, 3, [('Jour', 12, DATE), ('Utilisateurs actifs (DAU)', 13, INT),
                                  ('Sessions (visiteurs inclus)', 13, INT), ('Pages vues', 11, INT),
                                  ('Inscriptions', 11, INT), ('Ordres passés', 10, INT)], daily_rows)
ch = LineChart()
ch.title = 'Utilisateurs actifs par jour'
ch.y_axis.title = 'Utilisateurs'
ch.height, ch.width = 8, 26
ch.add_data(Reference(ws_day, min_col=2, min_row=3, max_row=DAY_END), titles_from_data=True)
ch.set_categories(Reference(ws_day, min_col=1, min_row=4, max_row=DAY_END))
ch.x_axis.number_format = 'mm/yy'
style_chart(ch)
ws_day.add_chart(ch, 'H3')

# ─── Activité mensuelle ──────────────────────────────────────────────────────
first_month = min(dt(u['created_at']) for u in real_users).strftime('%Y-%m')
months = []
y, m = int(first_month[:4]), int(first_month[5:])
while (y, m) <= (EXPORT_DT.year, EXPORT_DT.month):
    months.append(f'{y}-{m:02d}')
    m += 1
    if m == 13:
        y, m = y + 1, 1
signup_of = {oid(u['_id']): dt(u['created_at']) for u in real_users}
mon_active = defaultdict(set)
for uid, days in active_days.items():
    for d in days:
        mon_active[d.strftime('%Y-%m')].add(uid)
mon_sess, mon_sess_conn, mon_pv = defaultdict(set), defaultdict(set), Counter()
for v in pv_kept:
    k = v['_dt'].strftime('%Y-%m')
    mon_pv[k] += 1
    if v.get('sessionId'):
        mon_sess[k].add(v['sessionId'])
        if v['_uid']:
            mon_sess_conn[k].add(v['sessionId'])
mon_trades, mon_traders = Counter(), defaultdict(set)
for t in trades:
    k = t['_dt'].strftime('%Y-%m')
    mon_trades[k] += 1
    mon_traders[k].add(t['_uid'])
mon_mod = Counter(dt(l['completed_at']).strftime('%Y-%m') for l in lp_all if l.get('is_completed') and l.get('completed_at'))
mon_simba = Counter(a['_dt'].strftime('%Y-%m') for a in actions if a['action_type'] == 'ai_call')
mon_dau = {}
for k in months:
    ds_ = [d for d in days_list if d.strftime('%Y-%m') == k]
    mon_dau[k] = round(sum(len(day_active[d]) for d in ds_) / len(ds_), 1) if ds_ else None
tracked = lambda k: k >= TRACK_START.strftime('%Y-%m')
month_rows = []
for k in months:
    ms = datetime(int(k[:4]), int(k[5:]), 1)
    tr_ = tracked(k)
    month_rows.append([
        k,
        lambda r: f'=COUNTIFS({UR("signup_month")},A{r})',
        len(mon_active[k]) if tr_ else None,
        sum(1 for uid in mon_active[k] if signup_of[uid] < ms) if tr_ else None,
        mon_dau[k] if tr_ else None,
        (lambda r: f'=IF(OR(C{r}="",C{r}=0),"",E{r}/C{r})') if tr_ else None,
        len(mon_sess[k]) if tr_ else None, len(mon_sess_conn[k]) if tr_ else None,
        mon_pv[k] if tr_ else None, mon_trades[k], len(mon_traders[k]), mon_mod[k],
        mon_simba[k] if tr_ else None,
        lambda r: f'=COUNTIFS({PAY_M},A{r})',
        lambda r: f'=COUNTIFS({PAY_M},A{r},{PAY_S},"COMPLETED")',
        lambda r: f'=SUMIFS({PAY_A},{PAY_M},A{r},{PAY_S},"COMPLETED")',
    ])
title(ws_month, 'Activité mensuelle',
      f'Suivi de navigation depuis le {TRACK_START:%d/%m/%Y} (cases vides avant). '
      f'{EXPORT_DT:%B %Y} partiel (jusqu\'au {EXPORT_DT:%d/%m}).')
MON_END = write_table(ws_month, 3, [
    ('Mois', 10, None), ('Inscriptions', 11, INT), ('Utilisateurs actifs (MAU)', 12, INT),
    ('dont inscrits avant le mois', 12, INT), ('Actifs par jour en moyenne (DAU)', 12, DEC),
    ('DAU / MAU', 9, PCT), ('Sessions (visiteurs inclus)', 12, INT), ('Sessions connectées', 11, INT),
    ('Pages vues', 10, INT), ('Ordres passés', 9, INT), ('Traders actifs', 9, INT),
    ('Modules terminés', 9, INT), ('Questions SIMBA', 9, INT), ('Paiements tentés', 9, INT),
    ('Paiements réussis', 9, INT), ('Encaissé (FCFA)', 12, INT)], month_rows)
ch = LineChart()
ch.title = 'Inscriptions et utilisateurs actifs par mois'
ch.height, ch.width = 9, 24
ch.add_data(Reference(ws_month, min_col=2, max_col=3, min_row=3, max_row=MON_END), titles_from_data=True)
ch.set_categories(Reference(ws_month, min_col=1, min_row=4, max_row=MON_END))
style_chart(ch)
ws_month.add_chart(ch, f'A{MON_END + 3}')

# ─── Rétention ───────────────────────────────────────────────────────────────
cohorts = [k for k in months if tracked(k)]
coh_users = defaultdict(list)
for uid, s in signup_of.items():
    coh_users[s.strftime('%Y-%m')].append(uid)


def window(uid, a, b):
    s = signup_of[uid].date()
    return any(a <= (d - s).days <= b for d in active_days[uid])


def elapsed(uid, b):
    return (END_DAY - signup_of[uid].date()).days >= b


ret_rows = []
for k in cohorts:
    us = coh_users[k]
    row = [k, len(us)]
    for a, b in ((1, 7), (8, 30), (31, 90)):
        elig = [u for u in us if elapsed(u, b)]
        row += [len(elig) if elig else None, sum(1 for u in elig if window(u, a, b)) if elig else None]
    ret_rows.append(row)
title(ws_ret, "Rétention par cohorte de mois d'inscription",
      "« Mesurables » : comptes dont la fenêtre est entièrement écoulée à la date de la photo. "
      "Taux = revenus / mesurables. Cohortes avant le suivi (25/01/2026) non mesurables.")
RCOLS = [('Cohorte', 10, None), ('Inscrits', 9, INT),
         ('Mesurables J1–J7', 11, INT), ('Revenus J1–J7', 10, INT), ('% J1–J7', 9, PCT),
         ('Mesurables J8–J30', 11, INT), ('Actifs J8–J30', 10, INT), ('% J8–J30', 9, PCT),
         ('Mesurables J31–J90', 11, INT), ('Actifs J31–J90', 10, INT), ('% J31–J90', 9, PCT)]
full_rows = []
for row in ret_rows:
    k, n, m1, r1, m2, r2, m3, r3 = row
    pct = lambda mc, rc: (lambda r: f'=IF(OR({mc}{r}="",{mc}{r}=0),"",{rc}{r}/{mc}{r})')
    full_rows.append([k, n, m1, r1, pct('C', 'D'), m2, r2, pct('F', 'G'), m3, r3, pct('I', 'J')])
RET_END = write_table(ws_ret, 3, RCOLS, full_rows)
put(ws_ret, RET_END + 1, 1, 'Ensemble', font=F_BOLD)
for col in 'BCDFGIJ':
    put(ws_ret, RET_END + 1, ' ABCDEFGHIJK'.index(col), f'=SUM({col}4:{col}{RET_END})', INT, F_BOLD)
for mc, rc, pc in (('C', 'D', 'E'), ('F', 'G', 'H'), ('I', 'J', 'K')):
    r = RET_END + 1
    put(ws_ret, r, ' ABCDEFGHIJK'.index(pc), f'=IF({mc}{r}=0,"",{rc}{r}/{mc}{r})', PCT, F_BOLD)

# grille mois par mois
g0 = RET_END + 4
put(ws_ret, g0 - 1, 1, "Part de la cohorte active au mois M+k (M+0 = mois d'inscription)", font=F_SUB)
maxk = len(cohorts) - 1
header(ws_ret, g0, 1, ['Cohorte', 'Inscrits'] + [f'M+{i}' for i in range(maxk + 1)])
cnt0 = g0 + len(cohorts) + 3
put(ws_ret, cnt0 - 1, 1, 'Nombre de comptes actifs au mois M+k (base de la grille ci-dessus)', font=F_SUB)
header(ws_ret, cnt0, 1, ['Cohorte', 'Inscrits'] + [f'M+{i}' for i in range(maxk + 1)])
for i, k in enumerate(cohorts):
    us = coh_users[k]
    rp, rc = g0 + 1 + i, cnt0 + 1 + i
    put(ws_ret, rp, 1, k)
    put(ws_ret, rp, 2, f'=B{rc}', INT)
    put(ws_ret, rc, 1, k)
    put(ws_ret, rc, 2, len(us), INT)
    for j in range(maxk + 1):
        mi = cohorts.index(k) + j
        if mi >= len(cohorts):
            break
        mk = cohorts[mi]
        put(ws_ret, rc, 3 + j, sum(1 for u in us if u in mon_active[mk]), INT)
        cl = get_column_letter(3 + j)
        put(ws_ret, rp, 3 + j, f'=IF($B{rc}=0,"",{cl}{rc}/$B{rc})', PCT)
last_col = get_column_letter(3 + maxk)
ws_ret.conditional_formatting.add(
    f'C{g0 + 1}:{last_col}{g0 + len(cohorts)}',
    ColorScaleRule(start_type='num', start_value=0, start_color='FFFFFF', end_type='max', end_color='F28C28'))

# ─── Heures & jours ──────────────────────────────────────────────────────────
heat = Counter()
for v in pv_kept:
    heat[(v['_dt'].weekday(), v['_dt'].hour)] += 1
title(ws_hours, 'Pages vues par jour de la semaine et heure (GMT)',
      'Toutes les visites (connectées et anonymes), hors comptes exclus. Heure de Cotonou / Niamey / Douala = GMT + 1.')
header(ws_hours, 3, 1, ['Jour'] + [f'{h}h' for h in range(24)] + ['Total'], [11] + [6] * 24 + [9])
JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']
for i, j in enumerate(JOURS):
    put(ws_hours, 4 + i, 1, j, font=F_BOLD)
    for h in range(24):
        put(ws_hours, 4 + i, 2 + h, heat[(i, h)], INT)
    put(ws_hours, 4 + i, 26, f'=SUM(B{4 + i}:Y{4 + i})', INT, F_BOLD)
put(ws_hours, 11, 1, 'Total', font=F_BOLD)
for h in range(25):
    cl = get_column_letter(2 + h)
    put(ws_hours, 11, 2 + h, f'=SUM({cl}4:{cl}10)', INT, F_BOLD)
put(ws_hours, 12, 1, "Part de l'heure", font=F_BOLD)
for h in range(24):
    cl = get_column_letter(2 + h)
    put(ws_hours, 12, 2 + h, f'=IF($Z$11=0,"",{cl}11/$Z$11)', PCT)
ws_hours.conditional_formatting.add('B4:Y10', ColorScaleRule(start_type='min', start_color='FFFFFF',
                                                               mid_type='percentile', mid_value=50, mid_color='C9D5EA',
                                                               end_type='max', end_color='1F3864'))

# ─── Pages ───────────────────────────────────────────────────────────────────


def norm_path(p):
    segs = [s for s in p.split('/') if s]
    if not segs:
        return '/'
    if len(segs) == 1:
        return '/' + segs[0]
    if segs[0] == 'communities' and segs[1] == 'post':
        return '/communities/post/:id'
    if segs[0] == 'admin':
        return '/admin/' + segs[1]
    return f'/{segs[0]}/:détail'


pg_views, pg_sess, pg_users, pg_mobile = Counter(), defaultdict(set), defaultdict(set), Counter()
for v in pv_kept:
    k = norm_path(v['_path'])
    pg_views[k] += 1
    if v.get('sessionId'):
        pg_sess[k].add(v['sessionId'])
    if v['_uid']:
        pg_users[k].add(v['_uid'])
    if v.get('device_type') == 'mobile':
        pg_mobile[k] += 1
pg_rows = [[k, n, len(pg_sess[k]), len(pg_users[k]), lambda r: f'=IF(B{r}=0,"",F{r}/B{r})', pg_mobile[k],
            lambda r: f'=B{r}/SUM($B$4:$B${3 + len(pg_views)})']
           for k, n in pg_views.most_common()]
title(ws_pages, 'Pages vues par page', "Chemins regroupés (/stock/:détail = toutes les fiches titres, etc.). Hors comptes exclus.")
write_table(ws_pages, 3, [('Page', 30, None), ('Pages vues', 11, INT), ('Sessions', 10, INT),
                          ('Utilisateurs connectés', 12, INT), ('% sur mobile', 10, PCT),
                          ('Vues mobile', 10, INT), ('Part des vues', 10, PCT)], pg_rows)
ws_pages.column_dimensions['F'].hidden = True

# ─── Apprentissage ───────────────────────────────────────────────────────────
mod_stats = defaultdict(lambda: {'open': 0, 'done': 0, 'try': 0, 'ok': 0, 'scores': [], 'min': []})
for l in lp_all:
    s = mod_stats[oid(l['moduleId'])]
    s['open'] += 1
    s['done'] += 1 if l.get('is_completed') else 0
    if l.get('quiz_score') is not None:
        sc = num(l['quiz_score'])
        s['try'] += 1
        s['ok'] += 1 if sc >= QUIZ_PASS else 0
        s['scores'].append(sc)
    if l.get('time_spent_minutes'):
        s['min'].append(num(l['time_spent_minutes']))
learn_rows = []
for mod in sorted(modules, key=lambda m: m.get('order_index') or 0):
    s = mod_stats[oid(mod['_id'])]
    oi = mod.get('order_index') or 0
    learn_rows.append([
        oi, mod.get('title'), 'Gratuit' if oi < 9 else 'Formation complète',
        'Oui' if mod.get('is_published') else 'Non', s['open'], s['done'],
        lambda r: f'=IF(E{r}=0,"",F{r}/E{r})', s['try'], s['ok'], lambda r: f'=IF(H{r}=0,"",I{r}/H{r})',
        round(sum(s['scores']) / len(s['scores']), 1) if s['scores'] else None,
        round(sum(s['min']) / len(s['min']), 1) if s['min'] else None,
    ])
title(ws_learn, "Académie : progression par module",
      f"Utilisateurs réels uniquement. Quiz réussi = score ≥ {QUIZ_PASS} %. Modules 0 à 8 gratuits, 9 et + dans la Formation complète.")
write_table(ws_learn, 3, [('Ordre', 7, None), ('Module', 60, None), ('Accès', 16, None), ('Publié', 8, None),
                          ('Ouvert par', 10, INT), ('Terminé par', 10, INT), ('Taux de complétion', 11, PCT),
                          ('Quiz tentés', 9, INT), ('Quiz réussis', 9, INT), ('Taux de réussite', 10, PCT),
                          ('Score moyen', 9, DEC), ('Temps moyen (min)', 10, DEC)], learn_rows)

# ─── Titres ──────────────────────────────────────────────────────────────────
st_pv, st_users, st_watch = Counter(), defaultdict(set), Counter()
for v in pv_kept:
    segs = [s for s in v['_path'].split('/') if s]
    if len(segs) >= 2 and segs[0] == 'stock':
        tk = segs[1].upper()
        st_pv[tk] += 1
        if v['_uid']:
            st_users[tk].add(v['_uid'])
for w in load('watchlist_items'):
    if oid(w['userId']) in REAL:
        st_watch[w['stock_ticker']] += 1
st_tr = defaultdict(lambda: {'n': 0, 'b': 0, 's': 0, 'vol': 0.0, 'u': set()})
for t in trades:
    s = st_tr[t['stock_ticker']]
    s['n'] += 1
    s['b' if t['type'] == 'BUY' else 's'] += 1
    s['vol'] += (num(t['quantity']) or 0) * (num(t['price_per_share']) or 0)
    s['u'].add(t['_uid'])
tickers = sorted(set(stock_info) | set(st_tr) | {k for k in st_pv if k in stock_info}, key=lambda k: -st_pv[k])
stock_rows = []
for tk in tickers:
    si, s = stock_info.get(tk, {}), st_tr[tk]
    stock_rows.append([tk, (si.get('company_name') or '').replace('\xa0', ' '), si.get('sector') or '',
                       si.get('country') or '', st_pv[tk], len(st_users[tk]), st_watch[tk], s['n'], s['b'], s['s'],
                       len(s['u']), round(s['vol']), lambda r: f'=IF(F{r}=0,"",K{r}/F{r})'])
title(ws_stocks, 'Intérêt par titre BRVM', 'Fiches vues : toutes visites. Watchlist, ordres et traders : utilisateurs réels.')
write_table(ws_stocks, 3, [('Titre', 8, None), ('Société', 34, None), ('Secteur', 22, None), ('Pays', 14, None),
                           ('Fiches vues', 10, INT), ('Utilisateurs ayant vu la fiche', 13, INT),
                           ('En watchlist', 10, INT), ('Ordres', 8, INT), ('Achats', 8, INT), ('Ventes', 8, INT),
                           ('Traders distincts', 10, INT), ('Volume (FCFA)', 14, INT),
                           ('Traders / visiteurs connectés', 12, PCT)], stock_rows)

# ─── Fonctionnalités ─────────────────────────────────────────────────────────
title(ws_feat, 'Adoption des fonctionnalités', "Bloc 1 : formules sur « Utilisateurs ». Bloc 2 : détail des actions suivies.")
FEATS = [
    ('Fiches titres', 'pv_stock'), ('Actualités / analyses', 'pv_news'), ('Communauté (pages)', 'pv_comm'),
    ('Académie : module ouvert', 'mod_open'), ('Académie : module terminé', 'mod_done'), ('Quiz tenté', 'quiz_try'),
    ('Simulateur : ordre passé', 'trades'), ('Watchlist', 'watch'), ('Alertes prix', 'alerts'),
    ('SIMBA (IA)', 'simba'), ('Time Machine', 'tm'), ('Publication', 'posts'), ('Commentaire', 'comments'),
    ('Suit au moins un membre', 'following'), ('Membre d\'une communauté', 'communities'),
    ("Pages d'offres vues", 'pv_offer'), ('Paiement tenté', 'pay_try'), ('Paiement réussi', 'pay_ok'),
]
header(ws_feat, 4, 1, ['Fonctionnalité', 'Utilisateurs', '% des utilisateurs réels', 'dont actifs 30 j',
                       'Usage moyen par utilisateur'], [32, 12, 13, 12, 13])
for i, (lab, k) in enumerate(FEATS):
    r = 5 + i
    put(ws_feat, r, 1, lab)
    put(ws_feat, r, 2, f'=COUNTIFS({UR(k)},">0")', INT)
    put(ws_feat, r, 3, f'=IF(KPIs!$B$5=0,"",B{r}/KPIs!$B$5)', PCT)
    put(ws_feat, r, 4, f'=COUNTIFS({UR(k)},">0",{UR("active30")},"Oui")', INT)
    put(ws_feat, r, 5, f'=IF(B{r}=0,"",SUM({UR(k)})/B{r})', DEC)
f2 = 5 + len(FEATS) + 3
put(ws_feat, f2 - 1, 1, 'Actions suivies (détail)', font=F_SUB)
a_ev, a_us, a_first, a_last = Counter(), defaultdict(set), {}, {}
for a in actions:
    t = a['action_type']
    a_ev[t] += 1
    a_us[t].add(oid(a['userId']))
    a_first[t] = min(a_first.get(t, a['_dt']), a['_dt'])
    a_last[t] = max(a_last.get(t, a['_dt']), a['_dt'])
header(ws_feat, f2, 1, ['Action', 'Code', 'Événements', 'Utilisateurs', 'Première', 'Dernière'],
       [32, 12, 12, 12, 13, 16])
ws_feat.column_dimensions['F'].width = 16
for i, (t, n) in enumerate(a_ev.most_common()):
    r = f2 + 1 + i
    put(ws_feat, r, 1, ACTION_LABEL.get(t, t))
    put(ws_feat, r, 2, t)
    put(ws_feat, r, 3, n, INT)
    put(ws_feat, r, 4, len(a_us[t]), INT)
    put(ws_feat, r, 5, a_first[t], DATE)
    put(ws_feat, r, 6, a_last[t], DATE)
ws_feat.column_dimensions['B'].width = 26

# ─── Acquisition ─────────────────────────────────────────────────────────────
title(ws_acq, 'Acquisition et engagement par profil', "Tous les chiffres sont des formules sur « Utilisateurs ».")
ACQ_HEAD = ['Valeur', 'Inscrits', 'Part', 'Actifs 30 j', '% actifs 30 j', 'A passé un ordre',
            '% ordre', 'Module terminé', '% module', 'Paiement réussi', 'Jours actifs (moyenne)']
ws_acq.column_dimensions['A'].width = 34
for i, w in enumerate([10, 8, 10, 10, 11, 9, 11, 9, 11, 12]):
    ws_acq.column_dimensions[get_column_letter(2 + i)].width = w
r = 4


def acq_block(label, key, values, r):
    put(ws_acq, r, 1, label, font=F_SUB)
    header(ws_acq, r + 1, 1, ACQ_HEAD)
    first = r + 2
    for i, val in enumerate(values):
        rr = first + i
        put(ws_acq, rr, 1, val if val != '' else '(non renseigné)')
        crit = f'"{val}"' if val != '' else '""'
        base = f'{UR(key)},{crit}'
        put(ws_acq, rr, 2, f'=COUNTIFS({base})', INT)
        put(ws_acq, rr, 3, f'=IF(KPIs!$B$5=0,"",B{rr}/KPIs!$B$5)', PCT)
        put(ws_acq, rr, 4, f'=COUNTIFS({base},{UR("active30")},"Oui")', INT)
        put(ws_acq, rr, 5, f'=IF(B{rr}=0,"",D{rr}/B{rr})', PCT)
        put(ws_acq, rr, 6, f'=COUNTIFS({base},{UR("trades")},">0")', INT)
        put(ws_acq, rr, 7, f'=IF(B{rr}=0,"",F{rr}/B{rr})', PCT)
        put(ws_acq, rr, 8, f'=COUNTIFS({base},{UR("mod_done")},">0")', INT)
        put(ws_acq, rr, 9, f'=IF(B{rr}=0,"",H{rr}/B{rr})', PCT)
        put(ws_acq, rr, 10, f'=COUNTIFS({base},{UR("pay_ok")},">0")', INT)
        put(ws_acq, rr, 11, f'=IF(B{rr}=0,"",SUMIFS({UR("days")},{base})/B{rr})', DEC)
    return first + len(values) + 1


def vals(key, order=None):
    idx = [k for k, *_r in U_COLS].index(key)
    c = Counter(row[idx] for row in user_rows)
    if order:
        return [o for o in order if o in c] + sorted(k for k in c if k not in order)
    return [k for k, _n in c.most_common()]


r = acq_block("Méthode d'inscription", 'method', vals('method'), r)
r = acq_block('Objectif (Q1)', 'q1', vals('q1', list(Q1.values()) + ['']), r)
r = acq_block('Niveau déclaré (Q2)', 'q2', vals('q2', list(Q2.values()) + ['']), r)
r = acq_block('Horizon (Q3)', 'q3', vals('q3', list(Q3.values()) + ['']), r)
r = acq_block('Profil', 'profile', vals('profile'), r)
r = acq_block('Appareil principal', 'device', vals('device'), r)
r = acq_block('Pays', 'country', vals('country'), r)
r = acq_block('Abonnement', 'tier', vals('tier'), r)


def ref_source(ref):
    if not ref:
        return 'Accès direct / inconnu'
    host = re.sub(r'^https?://', '', ref).split('/')[0].lower().replace('www.', '')
    if 'afribourse' in host or host.startswith('localhost'):
        return None
    for key, lab in (('google', 'Google'), ('facebook', 'Facebook'), ('fb.', 'Facebook'), ('instagram', 'Instagram'),
                     ('whatsapp', 'WhatsApp'), ('wa.me', 'WhatsApp'), ('linkedin', 'LinkedIn'), ('lnkd', 'LinkedIn'),
                     ('t.co', 'X / Twitter'), ('twitter', 'X / Twitter'), ('x.com', 'X / Twitter'),
                     ('youtube', 'YouTube'), ('tiktok', 'TikTok'), ('bing', 'Bing'), ('chatgpt', 'ChatGPT'),
                     ('telegram', 'Telegram')):
        if key in host:
            return lab
    return host


sess_first = {}
for v in sorted(pv_kept, key=lambda x: x['_dt']):
    sid = v.get('sessionId')
    if sid and sid not in sess_first:
        sess_first[sid] = v
sess_login = {v.get('sessionId') for v in pv_kept if v['_uid']}
src_s, src_l, dev_s = Counter(), Counter(), Counter()
for sid, v in sess_first.items():
    src = ref_source(v.get('referrer'))
    if src is None:
        src = 'Navigation interne (session reprise)'
    src_s[src] += 1
    if sid in sess_login:
        src_l[src] += 1
    dev_s[DEVICE.get(v.get('device_type'), v.get('device_type') or 'inconnu')] += 1
put(ws_acq, r, 1, 'Sources de trafic (1re page de chaque session, visiteurs inclus)', font=F_SUB)
header(ws_acq, r + 1, 1, ['Source', 'Sessions', 'Part', 'Sessions avec compte connecté', '% connectées'])
first = r + 2
top_src = src_s.most_common(25)
autres = sum(src_s.values()) - sum(n for _k, n in top_src)
autres_l = sum(src_l.values()) - sum(src_l[k] for k, _n in top_src)
rows_src = top_src + ([('Autres', autres)] if autres else [])
for i, (k, n) in enumerate(rows_src):
    rr = first + i
    put(ws_acq, rr, 1, k)
    put(ws_acq, rr, 2, n, INT)
    put(ws_acq, rr, 3, f'=B{rr}/SUM($B${first}:$B${first + len(rows_src) - 1})', PCT)
    put(ws_acq, rr, 4, src_l[k] if k != 'Autres' else autres_l, INT)
    put(ws_acq, rr, 5, f'=IF(B{rr}=0,"",D{rr}/B{rr})', PCT)
r = first + len(rows_src) + 1
put(ws_acq, r, 1, 'Appareil des sessions (visiteurs inclus)', font=F_SUB)
header(ws_acq, r + 1, 1, ['Appareil', 'Sessions', 'Part'])
first = r + 2
for i, (k, n) in enumerate(dev_s.most_common()):
    rr = first + i
    put(ws_acq, rr, 1, k)
    put(ws_acq, rr, 2, n, INT)
    put(ws_acq, rr, 3, f'=B{rr}/SUM($B${first}:$B${first + len(dev_s) - 1})', PCT)

# ─── Journaux ────────────────────────────────────────────────────────────────
title(ws_jact, 'Journal des actions suivies (utilisateurs réels)')
jrows = []
for a in sorted(actions, key=lambda x: x['_dt']):
    uid = oid(a['userId'])
    md = a.get('metadata') or {}
    detail = md.get('question') or md.get('query') or md.get('article_id') or md.get('moduleSlug') or md.get('ticker') or ''
    jrows.append([a['_dt'], a['_dt'].strftime('%Y-%m'), uid, uname.get(uid, ''), a['action_type'],
                  ACTION_LABEL.get(a['action_type'], a['action_type']), a.get('action_name') or '',
                  str(detail)[:250], a.get('page_path') or ''])
write_table(ws_jact, 3, [('Date', 16, DATETIME), ('Mois', 9, None), ('ID utilisateur', 26, None),
                         ('Utilisateur', 18, None), ('Code action', 24, None), ('Action', 26, None),
                         ('Libellé', 40, None), ('Détail (recherche, question SIMBA…)', 50, None),
                         ('Page', 24, None)], jrows)

title(ws_jtr, 'Journal des ordres simulés (utilisateurs réels)')
trows = [[t['_dt'], t['_dt'].strftime('%Y-%m'), t['_uid'], uname.get(t['_uid'], ''),
          'Concours' if t['_wallet'] == 'CONCOURS' else 'Simulateur', t['stock_ticker'],
          'Achat' if t['type'] == 'BUY' else 'Vente', num(t['quantity']), num(t['price_per_share']),
          lambda r: f'=H{r}*I{r}'] for t in trades]
write_table(ws_jtr, 3, [('Date', 16, DATETIME), ('Mois', 9, None), ('ID utilisateur', 26, None),
                        ('Utilisateur', 18, None), ('Portefeuille', 11, None), ('Titre', 8, None),
                        ('Sens', 8, None), ('Quantité', 9, INT), ('Cours (FCFA)', 11, INT),
                        ('Montant (FCFA)', 13, INT)], trows)

title(ws_jpv, 'Journal des pages vues par les utilisateurs connectés (réels)',
      'Les visites anonymes sont comptées dans « Pages », « Activité » et « Acquisition » mais pas listées ici.')
prow = [[v['_dt'], v['_dt'].strftime('%Y-%m'), v['_uid'], uname.get(v['_uid'], ''), v.get('sessionId') or '',
         v['_path'], norm_path(v['_path']), DEVICE.get(v.get('device_type'), v.get('device_type') or ''),
         v.get('browser') or '', v.get('os') or ''] for v in sorted(pv_kept, key=lambda x: x['_dt']) if v['_uid']]
write_table(ws_jpv, 3, [('Date', 16, DATETIME), ('Mois', 9, None), ('ID utilisateur', 26, None),
                        ('Utilisateur', 18, None), ('Session', 20, None), ('Page', 34, None),
                        ('Page (regroupée)', 24, None), ('Appareil', 11, None), ('Navigateur', 12, None),
                        ('Système', 12, None)], prow)

# ─── Comptes exclus ──────────────────────────────────────────────────────────
title(ws_excl, "Comptes exclus de l'analyse")
erows = []
for u in users:
    uid = oid(u['_id'])
    if uid in excluded:
        erows.append([uid, uname.get(uid, ''), u.get('email'), dt(u['created_at']), excluded[uid],
                      dt(u.get('last_login_at'))])
erows.sort(key=lambda x: (x[4], x[3]))
write_table(ws_excl, 3, [('ID utilisateur', 26, None), ("Nom d'utilisateur", 18, None), ('E-mail', 30, None),
                         ("Date d'inscription", 16, DATETIME), ('Motif', 32, None),
                         ('Dernière connexion', 16, DATETIME)], erows)

# ─── KPIs ────────────────────────────────────────────────────────────────────
title(ws_kpi, 'Chiffres clés', "Formules sur « Utilisateurs », « Activité quotidienne » et « Paiements ».")
ws_kpi.column_dimensions['A'].width = 52
ws_kpi.column_dimensions['B'].width = 16
ws_kpi.column_dimensions['C'].width = 70
DCOL = f"'Activité quotidienne'!$B${DAY_END - 29}:$B${DAY_END}"
kpis = [
    ('Base', None, None, None),
    ('Utilisateurs réels', f'=COUNTA({UR("id")})', INT, 'Hors comptes fictifs, admin et tests.'),
    ('Comptes exclus', f"=COUNTA('Comptes exclus'!$A$4:$A${3 + len(erows)})", INT, 'Voir l\'onglet « Comptes exclus ».'),
    ('Inscrits sur les 30 derniers jours', f'=COUNTIFS({UR("signup")},">="&(DateExport-30))', INT, None),
    ('Activité', None, None, None),
    ('Actifs sur 7 jours', f'=COUNTIFS({UR("since")},"<=7")', INT, None),
    ('Actifs sur 30 jours (MAU)', f'=COUNTIFS({UR("since")},"<=30")', INT, None),
    ('% des utilisateurs actifs sur 30 jours', '=IF(B5=0,"",B10/B5)', PCT, None),
    ('Actifs par jour en moyenne (30 derniers jours)', f'=AVERAGE({DCOL})', DEC, None),
    ('DAU / MAU (fidélité quotidienne)', '=IF(B10=0,"",B12/B10)', PCT, 'Au-delà de 20 % : usage quotidien solide.'),
    ('Jours actifs en moyenne (utilisateurs avec ≥ 1 jour)', f'=IFERROR(AVERAGEIFS({UR("days")},{UR("days")},">0"),"")', DEC,
     'Les comptes sans activité suivie sont listés dans « Segments ».'),
    ('Venus au moins 2 jours', f'=COUNTIFS({UR("days")},">=2")', INT, None),
    ('Activation', None, None, None),
    ('% e-mail vérifié', f'=IF(B5=0,"",COUNTIFS({UR("verified")},"Oui")/B5)', PCT, None),
    ('% questionnaire complété', f'=IF(B5=0,"",COUNTIFS({UR("survey")},"Oui")/B5)', PCT, None),
    ('% ayant terminé au moins un module', f'=IF(B5=0,"",COUNTIFS({UR("mod_done")},">0")/B5)', PCT, None),
    ('% ayant passé au moins un ordre', f'=IF(B5=0,"",COUNTIFS({UR("trades")},">0")/B5)', PCT, None),
    ('Délai médian inscription → 1er ordre (jours)', f'=MEDIAN({UR("to_trade")})', DEC, None),
    ('% ayant posé une question à SIMBA', f'=IF(B5=0,"",COUNTIFS({UR("simba")},">0")/B5)', PCT, None),
    ('Monétisation', None, None, None),
    ('Utilisateurs ayant vu une page d\'offre', f'=COUNTIFS({UR("pv_offer")},">0")', INT, None),
    ('Utilisateurs ayant tenté un paiement', f'=COUNTIFS({UR("pay_try")},">0")', INT, None),
    ('Clients payants', f'=COUNTIFS({UR("pay_ok")},">0")', INT, None),
    ('Taux de conversion payante', '=IF(B5=0,"",B26/B5)', PCT, None),
    ('Taux de réussite des paiements', f'=IF(COUNTA({PAY_S})=0,"",COUNTIFS({PAY_S},"COMPLETED")/COUNTA({PAY_S}))',
     PCT, 'Tentatives réussies / toutes les tentatives (onglet « Paiements »).'),
    ('Encaissé total (FCFA)', f'=SUMIFS({PAY_A},{PAY_S},"COMPLETED")', INT, None),
]
for i, (lab, f, fmt, note) in enumerate(kpis):
    r = 4 + i
    if f is None:
        put(ws_kpi, r, 1, lab, font=F_SUB)
        continue
    put(ws_kpi, r, 1, lab)
    c = put(ws_kpi, r, 2, f, fmt, F_BOLD)
    c.fill = FILL_KPI
    if note:
        put(ws_kpi, r, 3, note, font=F_NOTE)
# vérification des renvois de lignes utilisés dans les formules ci-dessus
assert ws_kpi['A5'].value == 'Utilisateurs réels' and ws_kpi['A10'].value.startswith('Actifs sur 30')
assert ws_kpi['A12'].value.startswith('Actifs par jour') and ws_kpi['A26'].value == 'Clients payants'

# ─── Entonnoir ───────────────────────────────────────────────────────────────
title(ws_fun, "Étapes d'activation", "Chaque étape compte les utilisateurs l'ayant atteinte au moins une fois "
      "(étapes non strictement successives). Formules sur « Utilisateurs ».")
steps = [
    ('Inscrits', f'=COUNTA({UR("id")})'),
    ('E-mail vérifié', f'=COUNTIFS({UR("verified")},"Oui")'),
    ('Questionnaire complété', f'=COUNTIFS({UR("survey")},"Oui")'),
    ('Revenus au moins 2 jours', f'=COUNTIFS({UR("days")},">=2")'),
    ('Module ouvert', f'=COUNTIFS({UR("mod_open")},">0")'),
    ('Module terminé', f'=COUNTIFS({UR("mod_done")},">0")'),
    ('1er ordre simulé', f'=COUNTIFS({UR("trades")},">0")'),
    ('5 ordres ou plus', f'=COUNTIFS({UR("trades")},">=5")'),
    ('Question à SIMBA', f'=COUNTIFS({UR("simba")},">0")'),
    ("Page d'offre vue", f'=COUNTIFS({UR("pv_offer")},">0")'),
    ('Paiement tenté', f'=COUNTIFS({UR("pay_try")},">0")'),
    ('Paiement réussi', f'=COUNTIFS({UR("pay_ok")},">0")'),
]
header(ws_fun, 4, 1, ['Étape', 'Utilisateurs', '% des inscrits'], [30, 12, 13])
for i, (lab, f) in enumerate(steps):
    r = 5 + i
    put(ws_fun, r, 1, lab)
    put(ws_fun, r, 2, f, INT)
    put(ws_fun, r, 3, f'=IF($B$5=0,"",B{r}/$B$5)', PCT)
ch = BarChart()
ch.type = 'bar'
ch.title = 'Utilisateurs par étape'
ch.height, ch.width = 9, 18
ch.add_data(Reference(ws_fun, min_col=2, min_row=4, max_row=4 + len(steps)), titles_from_data=True)
ch.set_categories(Reference(ws_fun, min_col=1, min_row=5, max_row=4 + len(steps)))
ch.x_axis.scaling.orientation = 'maxMin'
ch.legend = None
style_chart(ch)
ws_fun.add_chart(ch, 'E4')

# ─── Segments ────────────────────────────────────────────────────────────────
title(ws_seg, 'Segments de cycle de vie', "Formules sur la colonne « Segment » d'« Utilisateurs » (définition dans « Lisez-moi »).")
SEGS = ['Client payant', 'Nouveau (≤ 7 j)', 'Actif – trader', 'Actif – apprenant', 'Actif – explorateur',
        'En recul (31–90 j)', 'Perdu (> 90 j)', 'Venu un seul jour', 'Aucune activité suivie']
header(ws_seg, 4, 1, ['Segment', 'Utilisateurs', 'Part', 'Jours actifs (moyenne)', 'Ordres (moyenne)',
                      'Modules terminés (moyenne)', 'Pages vues (moyenne)'], [26, 12, 10, 13, 12, 14, 12])
for i, s in enumerate(SEGS):
    r = 5 + i
    base = f'{UR("segment")},A{r}'
    put(ws_seg, r, 1, s)
    put(ws_seg, r, 2, f'=COUNTIFS({base})', INT)
    put(ws_seg, r, 3, f'=IF(SUM($B$5:$B${4 + len(SEGS)})=0,"",B{r}/SUM($B$5:$B${4 + len(SEGS)}))', PCT)
    for j, k in enumerate(('days', 'trades', 'mod_done', 'pv')):
        put(ws_seg, r, 4 + j, f'=IF(B{r}=0,"",SUMIFS({UR(k)},{base})/B{r})', DEC)
rt = 5 + len(SEGS)
put(ws_seg, rt, 1, 'Total', font=F_BOLD)
put(ws_seg, rt, 2, f'=SUM(B5:B{rt - 1})', INT, F_BOLD)
put(ws_seg, rt + 1, 1, 'Contrôle : total = utilisateurs réels', font=F_NOTE)
put(ws_seg, rt + 1, 2, f'=IF(B{rt}=KPIs!B5,"OK","Écart")', None, F_NOTE)
ch = BarChart()
ch.type = 'bar'
ch.title = 'Utilisateurs par segment'
ch.height, ch.width = 9, 18
ch.add_data(Reference(ws_seg, min_col=2, min_row=4, max_row=4 + len(SEGS)), titles_from_data=True)
ch.set_categories(Reference(ws_seg, min_col=1, min_row=5, max_row=4 + len(SEGS)))
ch.x_axis.scaling.orientation = 'maxMin'
ch.legend = None
style_chart(ch)
ws_seg.add_chart(ch, 'I4')

# couleurs d'onglets
for ws in (ws_kpi, ws_fun, ws_seg):
    ws.sheet_properties.tabColor = ORANGE
for ws in (ws_jact, ws_jtr, ws_jpv, ws_excl):
    ws.sheet_properties.tabColor = '8EA9DB'

wb.save(OUT)
print(f'OK {OUT}')
print(f'utilisateurs réels {len(real_users)} | exclus {len(excluded)} ({Counter(excluded.values())})')
print(f'actions {len(actions)} | trades {len(trades)} | pages vues gardées {len(pv_kept)} | journal pv {len(prow)}')
