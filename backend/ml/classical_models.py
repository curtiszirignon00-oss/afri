"""Forêts aléatoires et modèles statistiques classiques — même protocole que baseline.py.

    python ml/classical_models.py              # horizon 13 semaines
    python ml/classical_models.py --horizon 26

Validation glissante 2019 → 2026 : entraînement sur les lignes dont la cible est connue avant le
1er janvier de l'année de test (écart = horizon + 1 semaine). Variables en rangs dans la semaine.

  Statistiques classiques (10 facteurs fixés a priori) : MCO, Fama-MacBeth, logistique, LDA.
  Régularisés (toutes les variables) : Lasso, ElasticNet.
  Arbres (toutes les variables) : forêt aléatoire, Extra Trees (feuilles ≥ 200 lignes).
  Repères : score actuel, variante G (fondamental + valorisation + arrêtés + momentum 6 mois).
"""
import argparse, os, warnings
import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, LassoCV, ElasticNetCV, LogisticRegression
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
from sklearn.ensemble import RandomForestRegressor, ExtraTreesRegressor
warnings.filterwarnings('ignore')

ap = argparse.ArgumentParser()
ap.add_argument('--horizon', type=int, default=13, choices=[13, 26])
H = ap.parse_args().horizon
HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date'])
RANK, EXC, RET, BEAT = f'tgt_rank_{H}w', f'tgt_excess_{H}w', f'tgt_ret_{H}w', f'tgt_beat_{H}w'
df = df[df[RANK].notna()].copy()
COST = 0.01

NON = {'date', 'symbol', 'sector', 'country', 'price', 'fund_asof', 'last_fy'} | {c for c in df.columns if c.startswith('tgt_')}
FEATS = [c for c in df.columns if c not in NON]
R = (df.groupby('date')[FEATS].rank(pct=True) - 0.5).fillna(0)
R.columns = [f'r_{c}' for c in FEATS]
df = pd.concat([df, R], axis=1)
ALL = list(R.columns)
df['y'] = df[RANK] - 0.5

# Facteurs classiques, signe attendu appliqué (valeur : PER/PBR bas ; volatilité basse ; dette basse)
df['f_taille'] = df['r_log_mcap']
df['f_valeur'] = -(df['r_pe'] + df['r_pb']) / 2
df['f_rentab'] = df['r_roe']
df['f_rendement'] = df['r_div_yield_12m']
df['f_dette'] = -df['r_net_debt_equity']
df['f_momentum'] = df['r_ret_26w']
df['f_faible_vol'] = -df['r_vol_13w']
df['f_valo'] = (df['r_note_dcf'] + df['r_note_ddm'] + df['r_note_mult']) / 3
df['f_arretes'] = (df['r_int_ni_yoy'] + df['r_int_rev_yoy'] + df['r_implied_rev_growth']) / 3
df['f_fond'] = df['r_score_fund']
FACT = ['f_taille', 'f_valeur', 'f_rentab', 'f_rendement', 'f_dette', 'f_momentum', 'f_faible_vol', 'f_valo', 'f_arretes', 'f_fond']
df['ref_G'] = (df['f_fond'] + df['f_valo'] + df['f_arretes'] + df['f_momentum']) / 4

def fama_macbeth(train):
    coefs = []
    for _, g in train.groupby('date'):
        if len(g) < 20: continue
        c = np.linalg.lstsq(np.c_[np.ones(len(g)), g[FACT].values], g['y'].values, rcond=None)[0]
        coefs.append(c[1:])
    return np.mean(coefs, axis=0)

def fit_predict(tr, te):
    p = {'score_actuel': te['score'].values, 'G (repère)': te['ref_G'].values}
    Xf, Xfe = tr[FACT].values, te[FACT].values
    p['MCO (10 facteurs)'] = LinearRegression().fit(Xf, tr['y']).predict(Xfe)
    p['Fama-MacBeth'] = Xfe @ fama_macbeth(tr)
    yb = (tr[BEAT] > 0.5).astype(int)
    p['logistique'] = LogisticRegression(C=0.5, max_iter=500).fit(Xf, yb).predict_proba(Xfe)[:, 1]
    p['LDA'] = LinearDiscriminantAnalysis().fit(Xf, yb).predict_proba(Xfe)[:, 1]
    Xa, Xae = tr[ALL].values, te[ALL].values
    p['Lasso'] = LassoCV(cv=3, n_alphas=20, max_iter=3000).fit(Xa, tr['y']).predict(Xae)
    p['ElasticNet'] = ElasticNetCV(cv=3, l1_ratio=0.5, n_alphas=20, max_iter=3000).fit(Xa, tr['y']).predict(Xae)
    rf = RandomForestRegressor(n_estimators=300, min_samples_leaf=200, max_features=0.3, max_samples=0.5, n_jobs=-1, random_state=1).fit(Xa, tr['y'])
    p['forêt aléatoire'] = rf.predict(Xae)
    et = ExtraTreesRegressor(n_estimators=300, min_samples_leaf=200, max_features=0.3, n_jobs=-1, random_state=1).fit(Xa, tr['y'])
    p['Extra Trees'] = et.predict(Xae)
    return p, rf

out, imp, fm = [], [], []
for Y in range(2019, df['date'].dt.year.max() + 1):
    start = pd.Timestamp(f'{Y}-01-01')
    tr = df[df['date'] < start - pd.Timedelta(weeks=H + 1)]
    te = df[(df['date'] >= start) & (df['date'] < pd.Timestamp(f'{Y + 1}-01-01'))]
    if len(te) < 200: continue
    p, rf = fit_predict(tr, te)
    t = te[['date', 'symbol', EXC, RET]].copy()
    for k, v in p.items(): t[k] = v
    t['year'] = Y
    out.append(t); imp.append(pd.Series(rf.feature_importances_, index=ALL)); fm.append(pd.Series(fama_macbeth(tr), index=FACT))
    print(f'  {Y} : entraînement {len(tr)} lignes, test {len(te)}', flush=True)
P = pd.concat(out)
MODELS = [c for c in P.columns if c not in ('date', 'symbol', EXC, RET, 'year')]

def ics(P, m): return P.groupby('date').apply(lambda g: g[m].rank().corr(g[EXC].rank()) if len(g) >= 10 else np.nan).dropna()
def spread(P, m):
    def f(g):
        if len(g) < 10: return np.nan
        q = g[m].rank(pct=True)
        return g.loc[q > 0.8, EXC].median() - g.loc[q <= 0.2, EXC].median()
    return P.groupby('date').apply(f).mean()
def portfolio(P, m, k=10):
    nav = mkt = 1.0; held = set(); rets = []; mrets = []
    for d in sorted(P['date'].unique())[::H]:
        g = P[P['date'] == d].dropna(subset=[RET])
        if len(g) < 15: continue
        top = g.nlargest(k, m); new = set(top['symbol'])
        turn = (len(new - held) + len(held - new)) / k if held else 1.0
        r = top[RET].mean() - turn * COST
        nav *= 1 + r; mkt *= 1 + g[RET].mean(); held = new; rets.append(r); mrets.append(g[RET].mean())
    yrs = len(rets) * H / 52; c = np.cumprod(1 + np.array(rets))
    return nav ** (1 / yrs) - 1, mkt ** (1 / yrs) - 1, (c / np.maximum.accumulate(c) - 1).min(), np.mean(np.array(rets) > np.array(mrets))

def block(P, title):
    L = [title, f'{"Modèle":22s} {"IC":>6s} {"t":>5s} {"Q5−Q1 méd.":>10s}  {"Top10/an":>8s} {"Marché":>7s} {"Baisse max":>10s} {"> marché":>8s}']
    for m in MODELS:
        s = ics(P, m); t = s.mean() / s.std() * np.sqrt(len(s) / H)
        cagr, mc, dd, beat = portfolio(P, m)
        L.append(f'{m:22s} {s.mean():6.3f} {t:5.1f} {spread(P, m) * 100:9.1f}%  {cagr * 100:7.1f}% {mc * 100:6.1f}% {dd * 100:9.1f}% {beat * 100:7.0f}%')
    return L

lines = [f'FORÊTS ET MODÈLES CLASSIQUES — horizon {H} semaines, test 2019-{P["year"].max()}', '']
lines += block(P, 'TOUTE LA PÉRIODE 2019-2026') + ['']
lines += block(P[P['year'] >= 2024], 'SOUS-PÉRIODE 2024-2026') + ['']
lines += ['IC par année :', f'{"":6s}' + ''.join(f'{m[:10]:>11s}' for m in MODELS)]
for Y, g in P.groupby('year'):
    lines.append(f'{Y:<6d}' + ''.join(f'{ics(g, m).mean():11.3f}' for m in MODELS))
lines += ['', 'Fama-MacBeth — prime moyenne par facteur (rang → rang de la cible), moyenne des plis :']
lines += [f'  {k:14s} {v:+.3f}' for k, v in pd.concat(fm, axis=1).mean(axis=1).sort_values(ascending=False).items()]
gi = pd.concat(imp, axis=1).mean(axis=1).sort_values(ascending=False)
lines += ['', 'Forêt aléatoire — 12 variables les plus importantes :'] + [f'  {k[2:]:24s} {v * 100:5.1f} %' for k, v in gi.head(12).items()]
rep = '\n'.join(lines)
print('\n' + rep)
open(os.path.join(HERE, 'data', f'classical-models-{H}w.txt'), 'w', encoding='utf-8').write(rep)
