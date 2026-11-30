"""Renforcement du score de confiance — variantes définies À L'AVANCE, mesurées hors échantillon.

    python ml/improve_score.py            # horizon 13 semaines
    python ml/improve_score.py --horizon 26

Chaque variante est une moyenne de rangs dans la semaine (−0,5 … +0,5 ; donnée absente = neutre),
sans paramètre ajusté sur les rendements : rien n'est « appris », donc pas de fenêtre d'entraînement.
Pour éviter de choisir après coup, la sélection se fait sur 2019-2023 et la confirmation sur
2024-2026, période non regardée pendant le choix.
"""
import argparse, os, warnings
import numpy as np
warnings.filterwarnings('ignore')
import pandas as pd

ap = argparse.ArgumentParser()
ap.add_argument('--horizon', type=int, default=13, choices=[13, 26])
H = ap.parse_args().horizon
HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date'])
EXC, RET = f'tgt_excess_{H}w', f'tgt_ret_{H}w'
df = df[df[EXC].notna() & (df['date'] >= '2019-01-01')].copy()
COST = 0.01

def r(col, sign=1):
    """Rang centré dans la semaine ; absent = 0 (neutre)."""
    return (df.groupby('date')[col].rank(pct=True) - 0.5).fillna(0) * sign

# Briques (signe : + = attendu favorable)
B = {
    'fond': r('score_fund'),                                     # pilier fondamental actuel (ratios)
    'valo': (r('note_dcf') + r('note_ddm') + r('note_mult')) / 3,  # valeur intrinsèque relative
    'arretes': (r('int_ni_yoy') + r('int_rev_yoy') + r('implied_rev_growth')) / 3,  # derniers arrêtés
    'croiss': r('score_growth'),
    'qualite_valeur': (r('pe', -1) + r('pb', -1) + r('roe') + r('div_yield_12m') + r('net_debt_equity', -1)) / 5,
    'momentum': r('ret_26w'),
    'faible_vol': r('vol_13w', -1),
    'tech': r('score_tech'),
}
VARIANTS = {
    'A score actuel (Équilibré)': r('score'),
    'B pilier fondamental seul': B['fond'],
    'C mode Investisseur (0,2 T / 0,5 F / 0,3 C)': 0.2 * B['tech'] + 0.5 * B['fond'] + 0.3 * B['croiss'],
    'D fondamental + valorisation': (B['fond'] + B['valo']) / 2,
    'E fond. + valo + arrêtés': (B['fond'] + B['valo'] + B['arretes']) / 3,
    'F qualité-valeur classique': B['qualite_valeur'],
    'G E + momentum 6 mois': (B['fond'] + B['valo'] + B['arretes'] + B['momentum']) / 4,
    'H G + faible volatilité': (B['fond'] + B['valo'] + B['arretes'] + B['momentum'] + B['faible_vol']) / 5,
}
for k, v in VARIANTS.items():
    df[k] = v.values

def ic_series(P, m):
    return P.groupby('date').apply(lambda g: g[m].rank().corr(g[EXC].rank()) if len(g) >= 10 else np.nan).dropna()

def spread(P, m):
    def f(g):
        if len(g) < 10: return np.nan
        q = g[m].rank(pct=True)
        return g.loc[q > 0.8, EXC].median() - g.loc[q <= 0.2, EXC].median()
    return P.groupby('date').apply(f).mean()

def portfolio(P, m, k=10):
    dates = sorted(P['date'].unique())[::H]
    nav = mkt = 1.0; held = set(); rets = []; mrets = []
    for d in dates:
        g = P[P['date'] == d].dropna(subset=[RET])
        if len(g) < 15: continue
        top = g.nlargest(k, m); new = set(top['symbol'])
        turn = (len(new - held) + len(held - new)) / k if held else 1.0
        rr = top[RET].mean() - turn * COST
        nav *= 1 + rr; mkt *= 1 + g[RET].mean(); held = new; rets.append(rr); mrets.append(g[RET].mean())
    yrs = len(rets) * H / 52
    c = np.cumprod(1 + np.array(rets))
    return nav ** (1 / yrs) - 1, mkt ** (1 / yrs) - 1, (c / np.maximum.accumulate(c) - 1).min(), np.mean(np.array(rets) > np.array(mrets))

def table(P, title):
    out = [title, f'{"Variante":44s} {"IC":>6s} {"t":>5s} {"Q5−Q1 méd.":>10s}  {"Top10/an":>8s} {"Marché":>7s} {"Baisse max":>10s} {"> marché":>8s}']
    for m in VARIANTS:
        ics = ic_series(P, m)
        t = ics.mean() / ics.std() * np.sqrt(len(ics) / H)
        cagr, mc, dd, beat = portfolio(P, m)
        out.append(f'{m:44s} {ics.mean():6.3f} {t:5.1f} {spread(P, m) * 100:9.1f}%  {cagr * 100:7.1f}% {mc * 100:6.1f}% {dd * 100:9.1f}% {beat * 100:7.0f}%')
    return out

sel = df[df['date'] < '2024-01-01']; hold = df[df['date'] >= '2024-01-01']
lines = [f'RENFORCEMENT DU SCORE — horizon {H} semaines', '']
lines += table(sel, 'SÉLECTION 2019-2023') + ['']
lines += table(hold, 'CONFIRMATION 2024-2026 (non regardée pendant le choix)') + ['']
lines += ['IC par année :', f'{"":6s}' + ''.join(f'{k[:1]:>8s}' for k in VARIANTS)]
for y, g in df.groupby(df['date'].dt.year):
    lines.append(f'{y:<6d}' + ''.join(f'{ic_series(g, m).mean():8.3f}' for m in VARIANTS))
rep = '\n'.join(lines)
print(rep)
open(os.path.join(HERE, 'data', f'improve-score-{H}w.txt'), 'w', encoding='utf-8').write(rep)
