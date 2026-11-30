"""Combinaisons de méthodes pour le score de confiance + test « si on était en 2025 ».

    python ml/combine_score.py

Combinaisons définies À L'AVANCE (pas de recherche de poids sur les rendements) ; sélection sur
2019-2023, confirmation sur 2024-2026. Les modèles statistiques sont réentraînés chaque année sur le
passé seulement (écart = horizon + 1 semaine), comme dans classical_models.py.
"""
import os, warnings
import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
warnings.filterwarnings('ignore')

H = 13
HERE = os.path.dirname(os.path.abspath(__file__))
raw = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date'])
EXC, RET, BEAT, RANK = f'tgt_excess_{H}w', f'tgt_ret_{H}w', f'tgt_beat_{H}w', f'tgt_rank_{H}w'
df = raw.copy()
rk = lambda c, s=1: (df.groupby('date')[c].rank(pct=True) - 0.5).fillna(0) * s

# Briques (rang centré dans la semaine, signe attendu appliqué)
df['b_fond'] = rk('score_fund')
df['b_valo'] = (rk('note_dcf') + rk('note_ddm') + rk('note_mult')) / 3
df['b_arretes'] = (rk('int_ni_yoy') + rk('int_rev_yoy') + rk('implied_rev_growth')) / 3
df['b_momentum'] = rk('ret_26w')
df['b_faible_vol'] = rk('vol_13w', -1)
df['b_valeur'] = (rk('pe', -1) + rk('pb', -1)) / 2
df['b_rendement'] = rk('div_yield_12m')
df['b_taille'] = rk('log_mcap')
df['b_dette'] = rk('net_debt_equity', -1)
df['b_rentab'] = rk('roe')
BLOCKS_G = ['b_fond', 'b_valo', 'b_arretes', 'b_momentum']
FACT = ['b_taille', 'b_valeur', 'b_rentab', 'b_rendement', 'b_dette', 'b_momentum', 'b_faible_vol', 'b_valo', 'b_arretes', 'b_fond']
df['G'] = df[BLOCKS_G].mean(axis=1)
df['G6'] = df[BLOCKS_G + ['b_faible_vol', 'b_valeur']].mean(axis=1)

lab = df[df[RANK].notna()].copy()
lab['y'] = lab[RANK] - 0.5
rows = []
for Y in range(2019, 2027):
    start = pd.Timestamp(f'{Y}-01-01')
    tr = lab[lab['date'] < start - pd.Timedelta(weeks=H + 1)]
    te = lab[(lab['date'] >= start) & (lab['date'] < pd.Timestamp(f'{Y + 1}-01-01'))].copy()
    if len(te) < 200: continue
    yb = (tr[BEAT] > 0.5).astype(int)
    te['logistique'] = LogisticRegression(C=0.5, max_iter=500).fit(tr[FACT], yb).predict_proba(te[FACT])[:, 1]
    te['LDA'] = LinearDiscriminantAnalysis().fit(tr[FACT], yb).predict_proba(te[FACT])[:, 1]
    te['MCO'] = LinearRegression().fit(tr[FACT], tr['y']).predict(te[FACT])
    # G pondéré : poids des 4 briques appris (logistique), seule part « apprise » de G
    te['G_pondéré'] = LogisticRegression(C=0.5, max_iter=500).fit(tr[BLOCKS_G], yb).predict_proba(te[BLOCKS_G])[:, 1]
    rows.append(te)
P = pd.concat(rows)
r = lambda c: P.groupby('date')[c].rank(pct=True)
P['G + logistique'] = (r('G') + r('logistique')) / 2
P['G + linéaires (log, LDA, MCO)'] = (r('G') + r('logistique') + r('LDA') + r('MCO')) / 4
P['G + faible vol + valeur'] = P['G6']
COMBOS = ['score', 'G', 'G_pondéré', 'G + faible vol + valeur', 'G + logistique', 'G + linéaires (log, LDA, MCO)', 'logistique']

def ics(Q, m): return Q.groupby('date').apply(lambda g: g[m].rank().corr(g[EXC].rank()) if len(g) >= 10 else np.nan).dropna()
def spread(Q, m):
    def f(g):
        q = g[m].rank(pct=True)
        return g.loc[q > 0.8, EXC].median() - g.loc[q <= 0.2, EXC].median()
    return Q.groupby('date').apply(f).mean()
def hit(Q, m):
    return Q.groupby('date').apply(lambda g: (g.loc[g[m].rank(pct=True) > 0.8, EXC] > 0).mean()).mean()
def table(Q, title):
    L = [title, f'{"Combinaison":32s} {"IC":>6s} {"t":>5s} {"Q5−Q1 méd.":>10s} {"Q5 bat la médiane":>17s}']
    for m in COMBOS:
        s = ics(Q, m)
        L.append(f'{m:32s} {s.mean():6.3f} {s.mean() / s.std() * np.sqrt(len(s) / H):5.1f} {spread(Q, m) * 100:9.1f}% {hit(Q, m) * 100:16.0f}%')
    return L
L = ['COMBINAISONS — horizon 13 semaines', '']
L += table(P[P['date'] < '2024-01-01'], 'SÉLECTION 2019-2023') + ['']
L += table(P[P['date'] >= '2024-01-01'], 'CONFIRMATION 2024-2026') + ['']

# ── Test « si on était en 2025 » : G calculé avec les seules données connues à chaque date ──
def snapshot(day, k=10):
    d = df[df['date'] == df.loc[df['date'] >= day, 'date'].min()].copy()
    d['rang_G'] = d['G'].rank(ascending=False).astype(int)
    d['pct'] = (d['G'].rank(pct=True) * 100).round().astype(int)
    return d.sort_values('G', ascending=False), d['date'].iloc[0]
# Performance réalisée jusqu'à fin 2025 (cours, dividendes inclus via cibles chaînées par 13 semaines)
def realized(sym, start, end):
    s = raw[(raw['symbol'] == sym) & (raw['date'] >= start) & (raw['date'] <= end)].sort_values('date')
    if len(s) < 2: return np.nan
    return s['price'].iloc[-1] / s['price'].iloc[0] - 1
snap, d0 = snapshot(pd.Timestamp('2025-01-01'))
end = pd.Timestamp('2025-12-31')
mkt = np.nanmedian([realized(s, d0, end) for s in snap['symbol']])
L += [f'SI ON ÉTAIT LE {d0.date()} — classement G (données connues ce jour-là), cours jusqu\'au 31/12/2025', '',
      f'{"Rang":>4s} {"Titre":6s} {"Centile":>7s} {"Fond.":>6s} {"Valo":>6s} {"Arrêtés":>7s} {"Mom.":>6s}   {"13 sem.":>8s} {"vs méd.":>8s}   {"→ fin 2025":>10s}']
def line(x):
    f = lambda v: f'{(v + 0.5) * 100:5.0f}'
    rr = realized(x['symbol'], d0, end)
    return (f'{x["rang_G"]:4d} {x["symbol"]:6s} {x["pct"]:6d}e {f(x["b_fond"])} {f(x["b_valo"])} {f(x["b_arretes"]):>7s} {f(x["b_momentum"])}'
            f'   {x[RET] * 100:7.1f}% {x[EXC] * 100:7.1f}%   {rr * 100:9.1f}%')
L += [line(x) for _, x in snap.head(10).iterrows()] + ['   …'] + [line(x) for _, x in snap.tail(5).iterrows()]
top, bot = snap.head(10), snap.tail(10)
L += ['', f'Moyennes : 10 premiers {top[RET].mean() * 100:.1f} % à 13 sem. (écart méd. {top[EXC].median() * 100:+.1f} pts) · '
      f'10 derniers {bot[RET].mean() * 100:.1f} % (écart méd. {bot[EXC].median() * 100:+.1f} pts) · tous {snap[RET].mean() * 100:.1f} %',
      f'Jusqu\'au 31/12/2025 (cours seuls) : 10 premiers médiane {np.nanmedian([realized(s, d0, end) for s in top["symbol"]]) * 100:.1f} % · '
      f'10 derniers {np.nanmedian([realized(s, d0, end) for s in bot["symbol"]]) * 100:.1f} % · titre médian {mkt * 100:.1f} %']

# Portefeuille G 2025 revu chaque trimestre (10 premiers, frais 1 % par sens)
nav = navm = 1.0; held = set(); L += ['', 'Portefeuille G 2025, revu chaque trimestre (10 premiers, frais 1 %/sens) :']
for q in pd.date_range('2025-01-01', '2025-12-31', freq='QS'):
    s, d = snapshot(q)
    s = s.dropna(subset=[RET])
    t = s.head(10); new = set(t['symbol'])
    turn = (len(new - held) + len(held - new)) / 10 if held else 1.0
    rr = t[RET].mean() - turn * 0.01; rm = s[RET].mean()
    nav *= 1 + rr; navm *= 1 + rm; held = new
    L.append(f'  {d.date()} : {", ".join(t["symbol"])}  →  {rr * 100:+.1f} % (marché {rm * 100:+.1f} %)')
L.append(f'  Année 2025 : portefeuille G {(nav - 1) * 100:+.1f} % · marché équipondéré {(navm - 1) * 100:+.1f} %')

rep = '\n'.join(L)
print(rep)
open(os.path.join(HERE, 'data', 'combine-score.txt'), 'w', encoding='utf-8').write(rep)
