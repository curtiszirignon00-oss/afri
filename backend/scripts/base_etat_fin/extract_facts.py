"""Extrait des classeurs « BRVM_base_titres_*.xlsx » (format analyste, nov. 2026) des faits normalisés :
   {fichier, ticker_fichier, feuille, ligne, libelle, poste, annee, periode, valeur (millions), devise}
Lecture seule des classeurs (valeurs en cache des formules).

   python extract_facts.py <sortie.json> <dossier ou classeur> [<dossier ou classeur> ...]

Gère les mises en page rencontrées : blocs par période (T1/S1/9M/exercice) avec années
en colonnes, blocs par indicateur avec périodes en lignes, en-têtes « S1 2021 » ou
« rappel 9M 2025 », libellés « PNB 9M 2026 », blocs d'un seul arrêté (« Au 30 juin 2026 »).
Les trimestres isolés (T3 non cumulé) sont écartés. Les lignes « CTRL » sont gardées
(poste 'ctrl') pour juger de la cohérence interne du classeur."""
import sys, os, re, glob, json, unicodedata, openpyxl

OUT = sys.argv[1]
PATHS = []
for a in sys.argv[2:]:
    PATHS += sorted(glob.glob(os.path.join(a, '*.xlsx'))) if os.path.isdir(a) else [a]

def norm(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    s = re.sub(r'^\s*\d+(\.\d+)*\s*[.)-]?\s+', '', s)  # numérotation « 5.1 »
    return re.sub(r'\s+', ' ', s).strip()

ANNUAL_SHEETS = ('compte de resultat', 'bilan', 'flux', 'affectation')
INTRA_SHEETS = ('intra', 'kpi')

METRICS = [  # (poste, débuts de libellé acceptés, mots interdits)
    ('net_income_group', ["resultat net part du groupe", "resultat net - part du groupe", "resultat net (part du groupe)", "rn part du groupe"], []),
    ('net_income_minority', ["resultat net part des minoritaires", "part des minoritaires", "interets minoritaires dans le resultat"], []),
    ('net_income', ["resultat net", "benefice net"], ['marge', '/', 'taux', 'points disponibles', 'minoritaire', 'part du groupe', 'par action']),
    ('revenue', ["chiffre d'affaires", "chiffres d'affaires"], ['/', 'taux', 'marge', 'via ', 'implicite', 'reel', 'par segment']),
    ('pnb', ["produit net bancaire", "pnb", "cumul pnb"], ['/', 'taux', 'marge', 'implicite', 'reel']),
    ('value_added', ["valeur ajoutee"], ['/', 'taux']),
    ('ebe', ["excedent brut d'exploitation", "ebe"], ['/', 'marge', 'taux']),
    ('rbe', ["resultat brut d'exploitation"], ['/', 'marge']),
    ('operating_income', ["resultat d'exploitation"], ['/', 'marge']),
    ('financial_income', ["resultat financier"], ['/']),
    ('ordinary_income', ["resultat des activites ordinaires", "rao"], ['/', 'taux']),
    ('hao_income', ["resultat hors activites ordinaires", "resultat hors ao", "resultat hao"], ['/']),
    ('pretax_income', ["resultat avant impot"], ['/']),
    ('income_tax', ["impot sur le resultat", "impots sur le resultat", "impots sur les benefices", "impot sur les benefices"], ['/', 'taux']),
    ('total_assets', ["total actif", "total de l'actif", "total bilan"], ['non courant', 'courant', 'circulant', 'immobilise', '/', 'ctrl', 'ifrs']),
    ('equity_group', ["capitaux propres - part du groupe", "capitaux propres part du groupe", "capitaux propres (part du groupe)"], ['/']),
    ('minority', ["interets minoritaires", "participations ne donnant pas le controle", "capitaux propres - participations ne donnant pas le controle",
                  "dont interets minoritaires", "dont participations ne donnant pas le controle"], ['/', 'ctrl']),
    ('equity', ["total capitaux propres", "capitaux propres", "situation nette"],['/', 'part du groupe', 'minoritaire', 'autonomie', 'controle']),
    # Postes de détail (bilan d'exploitation, amortissements) : complètent la base, ne la corrigent pas
    ('depreciation', ["dotations aux amortissements", "dotations aux amort", "dotations amort", "dotations amortissements"],
     ['financier', 'risque', 'creances', 'reprises d']),
    ('fixed_assets', ["total actif immobilise", "actif immobilise"], ['ctrl', 'hao', 'brut', '/']),
    ('intangible_assets', ["immobilisations incorporelles"], ['brutes', '/']),
    ('tangible_assets', ["immobilisations corporelles"], ['brutes', '/']),
    ('financial_assets', ["immobilisations financieres"], ['/']),
    ('fixed_advances', ["avances & acomptes sur immobilisations", "avances et acomptes sur immobilisations"], []),
    ('inventory', ["stocks"], ['variation', '/']),
    ('receivables', ["creances et emplois assimiles", "creances & emplois assimiles", "creances clients", "clients"], ['avances', '/', 'interbancaires']),
    ('current_assets', ["total actif circulant", "actif circulant"], ['hao', 'autre', 'ctrl', '/']),
    ('current_liabilities', ["total passif circulant", "passif circulant"], ['autres', 'ctrl', '/']),
    ('trade_payables', ["fournisseurs d'exploitation", "dettes fournisseurs", "fournisseurs"], ['/']),
    ('customer_advances', ["clients, avances recues", "clients, avances percues", "clients avances recues"], []),
    ('tax_social_payables', ["dettes fiscales et sociales", "dettes fiscales & sociales", "dettes fiscales, sociales"], ['/']),
    ('borrowings', ["emprunts et dettes financieres diverses", "emprunts & dettes financieres diverses", "emprunts"], ['subordonne', 'courant', 'titres', '/']),
    ('financial_debt', ["dettes financieres"], ['/', 'nettes', 'net', 'nouvelles', 'rembourse', 'emission']),
    ('cash_assets', ["tresorerie - actif", "tresorerie actif", "tresorerie-actif"], ['/']),
    ('cash_liabilities', ["tresorerie - passif", "tresorerie passif", "tresorerie-passif"], ['/']),
    # Banques (plan comptable bancaire UMOA)
    ('interest_income', ["interets et produits assimiles"], ['/']),
    ('interest_charges', ["interets et charges assimilees"], ['/']),
    ('commission_income', ["commissions (produits)", "commissions produits"], ['/']),
    ('commission_charges', ["commissions (charges)", "commissions charges"], ['/']),
    ('general_expenses', ["charges generales d'exploitation", "frais generaux"], ['/', 'autres']),
    ('cost_of_risk', ["cout du risque"], ['/', 'taux']),
    ('central_bank_cash', ["caisse, banque centrale", "caisse, banques centrales", "caisse, banques ce", "caisse & banque centrale"], ['/']),
    ('government_securities', ["effets publics"], ['/']),
    ('interbank_assets', ["creances interbancaires", "creances bancaires", "prets & creances sur etablissements de credit",
                          "prets et creances sur les etablissements de credit", "prets & creances sur les etablissements de credit"], ['/']),
    ('interbank_liabilities', ["dettes interbancaires", "dettes envers les etablissements de credit"], ['/']),
    ('subordinated_debt', ["emprunts & titres emis subordonnes", "emprunts et titres emis subordonnes"], ['/']),
    ('deposits', ["dettes a l'egard de la clientele", "depots clientele", "depots de la clientele"], ['/']),
    ('loans', ["creances sur la clientele", "credits a la clientele", "credits nets clientele", "credits clientele"], ['/', 'cout']),
    ('dividend_total', ["dividende brut", "dividendes bruts", "dividendes distribues", "dividende total", "dividende global", "dividendes"], ['par action', '/', 'taux', 'preleve', 'verses']),
    ('dps_gross', ["dividende brut par action", "dpa brut", "dividende par action (brut)", "dividende par action"], ['net']),
    ('dps_net', ["dividende net par action", "dpa net", "dividende par action (net)"], []),
]

def metric_of(label):
    n = norm(label)
    if n.startswith('ctrl') or n.startswith('controle'):
        return None
    for key, starts, banned in METRICS:
        if any(n.startswith(s) for s in starts) and not any(b in n for b in banned):
            return key
    return None

def period_tokens(text):
    n = norm(text)
    if 'non cumul' in n or ('isole' in n and '9 mois' not in n):
        return {'SKIP'}
    found = set()
    if 'annuel' in n and 'intra' not in n: found.add('FY')
    if re.search(r'\bt1\b|31 mars|31/03|3 mois|1er trimestre', n): found.add('T1')
    if re.search(r'\bs1\b|30 juin|30/06|6 mois|semest|janv-juin', n): found.add('S1')
    if re.search(r'\b9m\b|9 mois|30 sept|30/09|3e trim|3eme trim|t3', n): found.add('9M')
    if re.search(r'\bfy\b|31 dec|31/12|exercice', n): found.add('FY')
    return found

YEAR = re.compile(r'^(?:rappel\s+)?(?:(T1|S1|9M|FY)\s+)?(20[12]\d)(?:\s*\(.*\))?$', re.I)

def header_cols(vals):
    cols = {}
    for j, (f, v) in enumerate(vals):
        x = v if v is not None else f
        if isinstance(x, (int, float)) and 2010 <= x <= 2027 and float(x).is_integer():
            cols[j] = (int(x), None)
        elif isinstance(x, str):
            m = YEAR.match(x.strip())
            if m:
                cols[j] = (int(m.group(2)), m.group(1).upper() if m.group(1) else None)
    return cols if len(cols) >= 2 else None

def unit_of(text, cur):
    n = norm(text)
    if 'usd' in n or 'dollar' in n: cur = dict(cur, currency='USD')
    if 'fcfa' in n or 'mcfa' in n: cur = dict(cur, currency='XOF')
    if 'milliard' in n or '(md)' in n or ' mds' in n: cur = dict(cur, scale=1000.0)
    elif 'million' in n or 'mcfa' in n: cur = dict(cur, scale=1.0)
    return cur

TICKER_RE = re.compile(r'BRVM\s*:\s*([A-Z]{3,5})')
facts, files = [], []
for path in PATHS:
    fname = os.path.basename(path)
    wb = openpyxl.load_workbook(path, data_only=True)
    wbf = openpyxl.load_workbook(path, data_only=False)
    tick = None
    for ws in wb.worksheets[:3]:
        for r in range(1, 4):
            for c in range(1, 4):
                v = ws.cell(r, c).value
                if isinstance(v, str):
                    m = TICKER_RE.search(v)
                    if m and not tick: tick = m.group(1)
    company = str(wb.worksheets[1].cell(2, 1).value or wb.worksheets[0].cell(2, 1).value or '')
    files.append({'file': fname, 'ticker_in_file': tick, 'company': company.split('|')[0].strip(), 'sheets': wb.sheetnames})
    for ws in wb.worksheets:
        t = norm(ws.title)
        annual = any(t.startswith(s) for s in ANNUAL_SHEETS)
        intra = any(s in t for s in INTRA_SHEETS)
        if not (annual or intra):
            continue
        wsf = wbf[ws.title]
        cols, unit = None, {'currency': 'XOF', 'scale': 1.0}
        ctx_period, ctx_metric, override = None, None, None
        ifrs = False  # bloc « vue IFRS » (SODECI) : autre référentiel que le SYSCOHADA de la base, écarté
        for r in range(1, ws.max_row + 1):
            label = ws.cell(r, 1).value
            vals = [(wsf.cell(r, c).value, ws.cell(r, c).value) for c in range(2, min(ws.max_column, 12) + 1)]
            hc = header_cols(vals)
            if hc:
                ifrs = isinstance(label, str) and 'ifrs' in norm(label)
                cols, override = hc, None
                if isinstance(label, str):
                    unit = unit_of(label, unit)
                    m = metric_of(label)
                    if m: ctx_metric = m
                    p = period_tokens(label)
                    if len(p) == 1: ctx_period = next(iter(p))
                continue
            if not isinstance(label, str) or not label.strip():
                continue
            nums = {j: v for j, (f, v) in enumerate(vals) if isinstance(v, (int, float)) and not isinstance(v, bool)}
            if not nums:  # titre de bloc : contexte de période / d'indicateur / d'unité
                if 'ifrs' in norm(label): ifrs = True
                unit = unit_of(label, unit)
                p = period_tokens(label)
                ym = re.search(r'(20[12]\d)', label)
                override = (int(ym.group(1)), next(iter(p))) if intra and ym and len(p) == 1 and 'SKIP' not in p else None
                if p == {'SKIP'}: ctx_period = 'SKIP'
                elif len(p) == 1: ctx_period = next(iter(p))
                elif len(p) > 1: ctx_period = None
                m = metric_of(label)
                if m: ctx_metric = m
                continue
            if ifrs:
                continue
            if (norm(label).startswith('ctrl') or norm(label).startswith('controle')) and cols:
                for j, v in nums.items():
                    if j in cols:
                        facts.append({'file': fname, 'sheet': ws.title, 'row': r, 'label': label.strip(), 'metric': 'ctrl',
                                      'year': cols[j][0], 'period': 'FY' if annual else (cols[j][1] or ctx_period), 'value': v, 'currency': unit['currency']})
                continue
            metric = metric_of(label)
            # intérêts minoritaires : au compte de résultat, la part du résultat ; au bilan, les capitaux
            if metric == 'minority':
                metric = 'net_income_minority' if norm(ws.title).startswith('compte') else 'minority_interests'
            row_p = period_tokens(label) if intra else set()
            # « S1 2026 » : année et période dans le libellé, valeur en 1re colonne
            ym = re.search(r'\b(T1|S1|9M)\s+(20[12]\d)\b', label, re.I) if intra else None
            if not ym and override and intra:
                ym = re.match(r'(.*)', '')  # bloc d'un seul arrêté
                yr, pr = override
            elif ym:
                yr, pr = int(ym.group(2)), ym.group(1).upper()
            if ym:
                v = next(iter(nums.values()))
                facts.append({'file': fname, 'sheet': ws.title, 'row': r, 'label': label.strip(), 'metric': metric or ctx_metric,
                              'year': yr, 'period': pr, 'value': v * unit['scale'], 'currency': unit['currency']})
                continue
            if metric is None and intra and row_p and ctx_metric:
                metric = ctx_metric
            if metric is None or not cols:
                continue
            for j, v in nums.items():
                if j not in cols:
                    continue
                year, colp = cols[j]
                if annual:
                    period = 'FY'
                else:
                    if colp: period = colp
                    elif row_p == {'SKIP'}: continue
                    elif len(row_p) == 1: period = next(iter(row_p))
                    elif ctx_period: period = ctx_period
                    else: period = None
                if period in (None, 'SKIP'):
                    continue
                facts.append({'file': fname, 'sheet': ws.title, 'row': r, 'label': label.strip(), 'metric': metric,
                              'year': year, 'period': period, 'value': v * unit['scale'], 'currency': unit['currency']})

json.dump({'files': files, 'facts': facts}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print(f'{len(files)} fichiers, {len(facts)} faits')
import collections
c = collections.Counter((f['metric'], f['period']) for f in facts)
for k, v in sorted(c.items(), key=lambda x: -x[1])[:60]:
    print(f'  {v:5d}  {k}')
print('\nTickers déclarés dans les fichiers :')
for f in files:
    print(f"  {f['file']:40s} {str(f['ticker_in_file']):6s} {f['company'][:60]}")
