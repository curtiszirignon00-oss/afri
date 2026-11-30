"""Étape 1 — modèles de référence sur la table point-in-time (ml/data/dataset_weekly.csv).

    python ml/baseline.py                 # horizon 13 semaines
    python ml/baseline.py --horizon 26

Validation glissante : pour chaque année de test Y (2019 → 2026), entraînement sur les lignes dont
la cible est entièrement connue avant le 1er janvier Y (écart = horizon + 1 semaine, les cibles se
chevauchant d'une semaine à l'autre). Variables transformées en rangs dans la semaine (comparables
d'une année à l'autre, insensibles aux valeurs extrêmes).

Modèles : score de confiance actuel, pilier fondamental seul, régression ridge, LightGBM, moyenne
ridge + LightGBM. Mesures hors échantillon : corrélation de rangs hebdomadaire avec l'écart au titre
médian (IC), écart de performance quintile haut − quintile bas, portefeuille des 10 meilleurs revu à
chaque horizon (frais 1 % par sens) contre le marché équipondéré.
"""
import argparse, os, sys, warnings
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
import lightgbm as lgb

warnings.filterwarnings('ignore')
ap = argparse.ArgumentParser()
ap.add_argument('--horizon', type=int, default=13, choices=[13, 26])
args = ap.parse_args()
H = args.horizon
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data', 'dataset_weekly.csv')
OUT = os.path.join(HERE, 'data')
COST = 0.01

df = pd.read_csv(DATA, parse_dates=['date'])
TGT_RANK, TGT_EXC, TGT_RET = f'tgt_rank_{H}w', f'tgt_excess_{H}w', f'tgt_ret_{H}w'
NON_FEATURES = {'date', 'symbol', 'sector', 'country', 'price', 'fund_asof', 'last_fy'} | {c for c in df.columns if c.startswith('tgt_')}
FEATURES = [c for c in df.columns if c not in NON_FEATURES]
df = df[df[TGT_RANK].notna()].copy()

# Rangs dans la semaine, centrés : -0,5 … +0,5 (NaN conservés pour LightGBM, 0 pour la ridge)
R = df.groupby('date')[FEATURES].rank(pct=True) - 0.5
R.columns = [f'r_{c}' for c in FEATURES]
RF = list(R.columns)
df = pd.concat([df, R], axis=1)
sectors = pd.get_dummies(df['sector'], prefix='sec', dtype=float)
df = pd.concat([df, sectors], axis=1)
SEC = list(sectors.columns)
df['y'] = df[TGT_RANK] - 0.5
# Jeu restreint défini a priori : fondamentaux, valeur, croissance, arrêtés, banques (ni cours ni taille)
FUND = ['pe', 'pb', 'roe', 'net_margin', 'op_margin', 'ebe_margin', 'div_yield_12m', 'net_debt_equity', 'rev_growth', 'ni_growth',
        'int_rev_yoy', 'int_ni_yoy', 'implied_rev_growth', 'bank_cost_income', 'bank_cor_pnb', 'bank_ltd',
        'score_fund', 'score_growth', 'up_dcf', 'up_ddm', 'up_mult', 'note_dcf', 'note_ddm', 'note_mult', 'days_since_pub', 'is_bank']
RFUND = [f'r_{c}' for c in FUND]

def fit_predict(train, test):
    preds = {}
    preds['score_actuel'] = test['score'].values
    preds['pilier_fondamental'] = test['score_fund'].fillna(test['score_fund'].median()).values
    Xtr = train[RF + SEC].fillna(0).values; Xte = test[RF + SEC].fillna(0).values
    ridge = Ridge(alpha=50.0).fit(Xtr, train['y'].values)
    preds['ridge'] = ridge.predict(Xte)
    gbm = lgb.LGBMRegressor(n_estimators=400, learning_rate=0.02, num_leaves=15, min_child_samples=300,
                            subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
    gbm.fit(train[RF], train['y'].values)
    preds['lightgbm'] = gbm.predict(test[RF])
    rk = lambda a: pd.Series(a).rank(pct=True).values
    preds['ridge+lightgbm'] = (rk(preds['ridge']) + rk(preds['lightgbm'])) / 2
    preds['ridge_fond'] = Ridge(alpha=50.0).fit(train[RFUND].fillna(0).values, train['y'].values).predict(test[RFUND].fillna(0).values)
    g2 = lgb.LGBMRegressor(n_estimators=300, learning_rate=0.02, num_leaves=7, min_child_samples=400,
                           subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=10.0, verbose=-1)
    preds['lightgbm_fond'] = g2.fit(train[RFUND], train['y'].values).predict(test[RFUND])
    return preds, ridge, gbm

years = range(2019, df['date'].dt.year.max() + 1)
out, imp, coefs = [], [], []
for Y in years:
    start = pd.Timestamp(f'{Y}-01-01')
    train = df[df['date'] < start - pd.Timedelta(weeks=H + 1)]
    test = df[(df['date'] >= start) & (df['date'] < pd.Timestamp(f'{Y + 1}-01-01'))]
    if len(test) < 200 or len(train) < 2000:
        continue
    preds, ridge, gbm = fit_predict(train, test)
    t = test[['date', 'symbol', TGT_EXC, TGT_RET, 'zero_vol_share_13w']].copy()
    for k, v in preds.items():
        t[k] = v
    t['year'] = Y
    out.append(t)
    imp.append(pd.Series(gbm.booster_.feature_importance('gain'), index=RF))
    coefs.append(pd.Series(ridge.coef_[:len(RF)], index=RF))
    print(f'  {Y} : entraînement {len(train):5d} lignes (jusqu’au {train["date"].max().date()}), test {len(test):4d}', flush=True)

P = pd.concat(out)
MODELS = ['score_actuel', 'pilier_fondamental', 'ridge', 'lightgbm', 'ridge+lightgbm', 'ridge_fond', 'lightgbm_fond']

def ic_stats(P, m):
    ics = P.groupby('date').apply(lambda g: g[m].rank().corr(g[TGT_EXC].rank()) if len(g) >= 10 else np.nan).dropna()
    n_eff = len(ics) / H  # semaines chevauchantes : ~1 observation indépendante par horizon
    return ics.mean(), ics.mean() / ics.std() * np.sqrt(n_eff), ics

def quintile_spread(P, m, how='median'):
    # Écart quintile haut − quintile bas de l'écart au titre médian, en médiane (robuste aux envolées)
    def f(g):
        if len(g) < 10: return np.nan
        q = g[m].rank(pct=True)
        a, b = g.loc[q > 0.8, TGT_EXC], g.loc[q <= 0.2, TGT_EXC]
        return (a.median() - b.median()) if how == 'median' else (a.mean() - b.mean())
    return P.groupby('date').apply(f).mean()

def hit_top(P, m):
    # Part des titres du quintile haut qui battent le titre médian
    def f(g):
        if len(g) < 10: return np.nan
        q = g[m].rank(pct=True)
        return (g.loc[q > 0.8, TGT_EXC] > 0).mean()
    return P.groupby('date').apply(f).mean()

def portfolio(P, m, k=10):
    dates = sorted(P['date'].unique())[::H]  # revue tous les H semaines, sans chevauchement
    nav, mkt, held, rets, mrets = 1.0, 1.0, set(), [], []
    for d in dates:
        g = P[P['date'] == d].dropna(subset=[TGT_RET])
        if len(g) < 15: continue
        top = g.nlargest(k, m)
        new = set(top['symbol'])
        turnover = (len(new - held) + len(held - new)) / k if held else 1.0
        r = top[TGT_RET].mean() - turnover * COST
        nav *= 1 + r; mkt *= 1 + g[TGT_RET].mean(); held = new
        rets.append(r); mrets.append(g[TGT_RET].mean())
    yrs = len(rets) * H / 52
    curve = np.cumprod(1 + np.array(rets)); dd = (curve / np.maximum.accumulate(curve) - 1).min()
    beat = np.mean(np.array(rets) > np.array(mrets))
    return nav ** (1 / yrs) - 1, mkt ** (1 / yrs) - 1, dd, beat

lines = [f'ÉTAPE 1 — modèles de référence, horizon {H} semaines, test {P["year"].min()}–{P["year"].max()} ({P["date"].nunique()} semaines, {len(P)} lignes)', '']
lines.append(f'{"Modèle":22s} {"IC moyen":>9s} {"t":>6s} {"Q5−Q1 méd.":>10s} {"Q5−Q1 moy.":>10s} {"Q5 bat méd.":>11s}   {"Top 10 /an":>10s} {"Marché /an":>10s} {"Baisse max":>10s} {"Bat marché":>10s}')
ics_by = {}
for m in MODELS:
    ic, t, ics = ic_stats(P, m); ics_by[m] = ics
    cagr, mcagr, dd, beat = portfolio(P, m)
    lines.append(f'{m:22s} {ic:9.3f} {t:6.1f} {quintile_spread(P, m) * 100:9.1f}% {quintile_spread(P, m, "mean") * 100:9.1f}% {hit_top(P, m) * 100:10.0f}%   {cagr * 100:9.1f}% {mcagr * 100:9.1f}% {dd * 100:9.1f}% {beat * 100:9.0f}%')
lines += ['', 'IC moyen par année de test :', f'{"Année":6s}' + ''.join(f'{m:>16s}' for m in MODELS)]
for Y, g in P.groupby('year'):
    row = f'{Y:<6d}'
    for m in MODELS:
        row += f'{ic_stats(g, m)[0]:16.3f}'
    lines.append(row)
liq = P[P['zero_vol_share_13w'] < 0.3]
lines += ['', f'Titres liquides seulement (moins de 30 % de séances sans échange) : {len(liq)} lignes']
for m in MODELS:
    ic, t, _ = ic_stats(liq, m)
    lines.append(f'  {m:22s} IC {ic:.3f} (t {t:.1f})')
gain = pd.concat(imp, axis=1).mean(axis=1).sort_values(ascending=False)
gain = gain / gain.sum()
lines += ['', 'LightGBM — 15 variables les plus utilisées (part du gain) :']
lines += [f'  {k[2:]:24s} {v * 100:5.1f} %' for k, v in gain.head(15).items()]
co = pd.concat(coefs, axis=1).mean(axis=1).sort_values()
lines += ['', 'Ridge — coefficients moyens (rang centré → rang de la cible) :', '  négatifs : ' + ', '.join(f'{k[2:]} {v:+.3f}' for k, v in co.head(8).items()),
          '  positifs : ' + ', '.join(f'{k[2:]} {v:+.3f}' for k, v in co.tail(8)[::-1].items())]
report = '\n'.join(lines)
print('\n' + report)
open(os.path.join(OUT, f'baseline-report-{H}w.txt'), 'w', encoding='utf-8').write(report)
P.to_csv(os.path.join(OUT, f'baseline-predictions-{H}w.csv'), index=False)
