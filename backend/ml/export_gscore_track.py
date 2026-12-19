"""Score SIMBA (ex-classement G) — bilan historique publié + distributions de référence.

    python ml/export_gscore_track.py

Écrit :
  backend/src/data/gscore-track-record.json  bilan affiché aux investisseurs ;
  backend/src/data/gscore-reference.json     quantiles des 3 dernières années (8 variables + score),
                                              qui servent au calcul en direct de la note ABSOLUE.

Note ABSOLUE : chaque variable est placée dans la distribution de tous les titres sur les 3 années
précédentes (pas parmi les titres de la semaine) ; les quatre composantes sont moyennées à poids
égaux ; la moyenne est à son tour placée dans la distribution de ses 3 années précédentes. Une note
de 80 = meilleure situation que 80 % des situations observées sur le marché depuis 3 ans.
Le choix de la méthode s'est fait sur 2019-2023 : seuls les chiffres 2024-2026 sont hors échantillon.
"""
import json, os, warnings
from datetime import date
import numpy as np
import pandas as pd
warnings.filterwarnings('ignore')

HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date']).sort_values('date').reset_index(drop=True)
FEATS = ['score_fund', 'note_dcf', 'note_ddm', 'note_mult', 'int_ni_yoy', 'int_rev_yoy', 'implied_rev_growth', 'ret_26w']
W3 = np.timedelta64(3 * 365, 'D')
dates = df['date'].values

def trailing_pct(values):
    """Centile de chaque valeur contre les valeurs des 3 années précédant sa date (date exclue)."""
    out = np.full(len(values), np.nan)
    for d in np.unique(dates):
        now = dates == d
        hist = values[(dates < d) & (dates >= d - W3)]
        hist = np.sort(hist[~np.isnan(hist)])
        if len(hist) < 200: continue
        v = values[now]
        out[now] = np.where(np.isnan(v), np.nan, np.searchsorted(hist, v, side='right') / len(hist))
    return out

P = {c: pd.Series(trailing_pct(df[c].values.astype(float))).sub(0.5) for c in FEATS}   # absents conservés (NaN)
# Données absentes (méthode V2, ml/missing_data_test.py, déc. 2026) : chaque composante est la moyenne de
# ses seuls sous-critères présents ; le score est la somme des composantes présentes divisée par
# (nombre présent + 1) — une composante neutre fictive ramène vers 50 les titres peu documentés.
B = pd.concat([P['score_fund'],
               pd.concat([P['note_dcf'], P['note_ddm'], P['note_mult']], axis=1).mean(axis=1),
               pd.concat([P['int_ni_yoy'], P['int_rev_yoy'], P['implied_rev_growth']], axis=1).mean(axis=1),
               P['ret_26w']], axis=1)
df['G'] = (B.sum(axis=1) / (B.notna().sum(axis=1) + 1)).values
df['note'] = trailing_pct(df['G'].values) * 100
ok = df[(df['date'] >= '2019-01-01') & df['note'].notna()].copy()
LEVELS = [('très favorable', 80, 101), ('favorable', 60, 80), ('neutre', 40, 60), ('défavorable', 20, 40), ('très défavorable', 0, 20)]

def stats(d, h):
    exc, ret = f'tgt_excess_{h}w', f'tgt_ret_{h}w'
    d = d[d[exc].notna()]
    levels = []
    for name, lo, hi in LEVELS:
        x = d[(d['note'] >= lo) & (d['note'] < hi)]
        levels.append({'level': name, 'observations': int(len(x)), 'upShare': round(float((x[ret] > 0).mean()), 3),
                       'beatMedianShare': round(float((x[exc] > 0).mean()), 3),
                       'medianReturn': round(float(x[ret].median()), 4), 'medianExcess': round(float(x[exc].median()), 4)})
    ics = d.groupby('date').apply(lambda g: g['G'].rank().corr(g[exc].rank()) if len(g) >= 10 else np.nan).dropna()
    return {'levels': levels, 'allUpShare': round(float((d[ret] > 0).mean()), 3), 'rankCorrelation': round(float(ics.mean()), 3),
            'tStat': round(float(ics.mean() / ics.std() * np.sqrt(len(ics) / h)), 1), 'weeks': int(len(ics))}

def by_year(d):
    res = []
    for y, g in d[d['tgt_excess_13w'].notna()].groupby(d['date'].dt.year):
        ic = g.groupby('date').apply(lambda x: x['G'].rank().corr(x['tgt_excess_13w'].rank()) if len(x) >= 10 else np.nan).mean()
        top, bot = g[g['note'] >= 80], g[g['note'] < 20]
        res.append({'year': int(y), 'rankCorrelation': round(float(ic), 3),
                    'topUpShare': round(float((top['tgt_ret_13w'] > 0).mean()), 3), 'bottomUpShare': round(float((bot['tgt_ret_13w'] > 0).mean()), 3),
                    'topLevelMedianExcess': round(float(top['tgt_excess_13w'].median()), 4), 'bottomLevelMedianExcess': round(float(bot['tgt_excess_13w'].median()), 4)})
    return res

# Température du marché : note moyenne de la semaine → performance moyenne du marché à 13 semaines
w = ok.groupby('date').agg(temp=('note', 'mean'), mkt=('tgt_ret_13w', 'mean')).dropna()
wq = w.iloc[::13]
bands = []
for name, lo, hi in [('élevée', 60, 101), ('moyenne', 45, 60), ('basse', 0, 45)]:
    x = w[(w['temp'] >= lo) & (w['temp'] < hi)]
    bands.append({'band': name, 'from': lo, 'to': hi, 'weeks': int(len(x)), 'medianMarketReturn13w': round(float(x['mkt'].median()), 4) if len(x) else None,
                  'upShare': round(float((x['mkt'] > 0).mean()), 3) if len(x) else None})

hold = ok[ok['date'] >= '2024-01-01']
track = {
    'generatedAt': date.today().isoformat(),
    'name': 'Score SIMBA',
    'method': 'Moyenne à poids égaux des composantes disponibles (fondamentaux, valorisation, derniers résultats, tendance 6 mois), chacune placée dans la distribution des 3 dernières années de tout le marché, plus une composante neutre fictive ; note = centile de ce score dans ses 3 années précédentes.',
    'sample': {'from': str(ok['date'].min().date()), 'to': str(ok['date'].max().date()), 'stocks': int(ok['symbol'].nunique()), 'rows': int(len(ok))},
    'outOfSample': {'from': '2024-01-01', 'note': 'La méthode a été choisie sur 2019-2023 ; 2024-2026 n\'a pas servi au choix.', 'h13': stats(hold, 13), 'h26': stats(hold, 26)},
    'fullPeriod': {'note': 'Inclut la période de choix 2019-2023 : chiffres un peu flatteurs.', 'h13': stats(ok, 13), 'h26': stats(ok, 26)},
    'byYear': by_year(ok),
    'marketTemperature': {'correlationNextQuarter': round(float(wq['temp'].corr(wq['mkt'])), 2), 'quarters': int(len(wq)), 'bands': bands,
                          'note': 'Corrélation sur des trimestres sans chevauchement, période 2019-2026 dominée par une forte hausse : indication, pas prévision.'},
    'comparison': {'previousScoreRankCorrelationOutOfSample13w': 0.106},
    'example2025': {
        'date': '2025-01-03', 'top10': ['BOAC', 'NSBC', 'BOAS', 'BICC', 'SNTS', 'BOAM', 'STBC', 'BOAB', 'SGBC', 'ECOC'],
        'top10Return13w': 0.208, 'allReturn13w': 0.117, 'quarterlyPortfolio2025': 0.689, 'market2025': 0.790,
        'lesson': 'Au 1er trimestre 2025 les mieux notés ont nettement battu le marché ; au 2e semestre, les petites valeurs délaissées se sont envolées : sur l\'année, le portefeuille des dix mieux notés (+68,9 %) a fait moins bien que le marché (+79,0 %).'
    },
    'limits': [
        'Horizon de 3 à 6 mois : la note ne dit rien de la séance de demain.',
        'Même bien notée, une action peut baisser : environ 1 fois sur 5 à 3 mois sur 2024-2026.',
        'Les envolées spéculatives des petites valeurs peu liquides (2021, 2e semestre 2025) échappent au score.',
        'Une composante sans donnée n\'est pas utilisée : la note repose sur les autres et revient vers 50 d\'autant plus que les données manquent (voir la fiabilité affichée).',
        'Performances passées, hors frais de garde et impôts ; 1 % de frais par sens pour les portefeuilles.'
    ]
}

# Distributions de référence : 3 dernières années de la table
last = df['date'].max()
ref = df[df['date'] > last - pd.Timedelta(days=3 * 365)]
q = np.linspace(0, 1, 201)
reference = {
    'generatedAt': date.today().isoformat(), 'window': {'from': str(ref['date'].min().date()), 'to': str(last.date())},
    'quantiles': {c: np.quantile(ref[c].dropna().values, q).round(6).tolist() for c in FEATS},
    'gQuantiles': np.quantile(df.loc[df['date'] > last - pd.Timedelta(days=3 * 365), 'G'].dropna().values, q).round(6).tolist()
}
dst = os.path.join(HERE, '..', 'src', 'data')
os.makedirs(dst, exist_ok=True)
json.dump(track, open(os.path.join(dst, 'gscore-track-record.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump(reference, open(os.path.join(dst, 'gscore-reference.json'), 'w', encoding='utf-8'))
o = track['outOfSample']['h13']
print('Hors échantillon 13 sem. : corrélation', o['rankCorrelation'], 't', o['tStat'])
for l in o['levels']: print(f"  {l['level']:17s} hausse {l['upShare'] * 100:.0f} % · bat la médiane {l['beatMedianShare'] * 100:.0f} %")
print('Température :', track['marketTemperature']['correlationNextQuarter'], track['marketTemperature']['bands'])
