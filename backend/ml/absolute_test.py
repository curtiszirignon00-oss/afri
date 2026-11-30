"""Score relatif (rang dans la semaine) contre score « absolu » (rang contre l'historique des 3 années
précédentes, tous titres confondus) — le score peut-il être indépendant des autres titres ?

    python ml/absolute_test.py

Aucun paramètre ajusté : les deux versions combinent les mêmes quatre composantes à poids égaux.
Mesures (13 semaines, 2019-2026, et 2024-2026) :
  1. tri : corrélation de rangs hebdomadaire avec l'écart au titre médian ;
  2. décision absolue : part des cas où le titre a monté, par niveau de note ;
  3. moment : la note moyenne du marché annonce-t-elle la performance du marché ?
"""
import os, warnings
import numpy as np
import pandas as pd
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date']).sort_values('date')
EXC, RET = 'tgt_excess_13w', 'tgt_ret_13w'
FEATS = ['score_fund', 'note_dcf', 'note_ddm', 'note_mult', 'int_ni_yoy', 'int_rev_yoy', 'implied_rev_growth', 'ret_26w']

def rel(c): return (df.groupby('date')[c].rank(pct=True) - 0.5).fillna(0)
def absolute(c):
    """Centile de la valeur contre toutes les valeurs des 3 années précédant la date (exclue)."""
    out = pd.Series(np.nan, index=df.index)
    dates = df['date'].values
    vals = df[c].values
    for d in np.unique(dates):
        mask_now = dates == d
        hist = vals[(dates < d) & (dates >= d - np.timedelta64(3 * 365, 'D'))]
        hist = np.sort(hist[~np.isnan(hist)])
        if len(hist) < 200: continue
        v = vals[mask_now]
        out[mask_now] = np.where(np.isnan(v), np.nan, np.searchsorted(hist, v, side='right') / len(hist))
    return (out - 0.5).fillna(0)

for kind, f in (('rel', rel), ('abs', absolute)):
    R = {c: f(c) for c in FEATS}
    df[f'G_{kind}'] = (R['score_fund'] + (R['note_dcf'] + R['note_ddm'] + R['note_mult']) / 3
                       + (R['int_ni_yoy'] + R['int_rev_yoy'] + R['implied_rev_growth']) / 3 + R['ret_26w']) / 4
df = df[(df['date'] >= '2019-01-01') & df[EXC].notna()].copy()
# Notes 0-100 : relative = centile dans la semaine ; absolue = centile contre l'historique des G_abs passés
df['note_rel'] = df.groupby('date')['G_rel'].rank(pct=True) * 100
hist_abs = df[['date', 'G_abs']].copy()
df['note_abs'] = np.nan
for d in df['date'].unique():
    past = hist_abs.loc[(hist_abs['date'] < d) & (hist_abs['date'] >= d - pd.Timedelta(days=3 * 365)), 'G_abs'].sort_values().values
    m = df['date'] == d
    if len(past) >= 200:
        df.loc[m, 'note_abs'] = np.searchsorted(past, df.loc[m, 'G_abs'].values, side='right') / len(past) * 100
LEV = [('très favorable', 80, 101), ('favorable', 60, 80), ('neutre', 40, 60), ('défavorable', 20, 40), ('très défavorable', 0, 20)]

def report(d, title):
    L = [title]
    for k in ('rel', 'abs'):
        ic = d.groupby('date').apply(lambda g: g[f'G_{k}'].rank().corr(g[EXC].rank()) if len(g) >= 10 else np.nan).dropna()
        L.append(f'  Tri — note {"relative" if k == "rel" else "absolue "} : corrélation de rangs {ic.mean():.3f} (t {ic.mean() / ic.std() * np.sqrt(len(ic) / 13):.1f})')
    L.append(f'  {"Niveau":18s} | {"relative : titres en hausse / bat médiane (part des lignes)":58s} | absolue : idem')
    for name, lo, hi in LEV:
        cells = []
        for k in ('rel', 'abs'):
            x = d[(d[f'note_{k}'] >= lo) & (d[f'note_{k}'] < hi)]
            cells.append(f'{(x[RET] > 0).mean() * 100:5.0f} % / {(x[EXC] > 0).mean() * 100:4.0f} %  ({len(x) / max(1, d[f"note_{k}"].notna().sum()) * 100:4.0f} % des lignes)')
        L.append(f'  {name:18s} | {cells[0]:58s} | {cells[1]}')
    L.append(f'  (Tous titres : {(d[RET] > 0).mean() * 100:.0f} % en hausse à 13 semaines)')
    w = d.groupby('date').agg(g_abs=('note_abs', 'mean'), mkt=(RET, 'mean')).dropna()
    w = w.iloc[::13]  # une observation par trimestre, sans chevauchement
    L.append(f'  Moment — note absolue moyenne du marché vs performance du marché 13 sem. suivantes : corrélation {w["g_abs"].corr(w["mkt"]):.2f} sur {len(w)} trimestres')
    return L

out = report(df, 'TOUTE LA PÉRIODE 2019-2026') + [''] + report(df[df['date'] >= '2024-01-01'], 'HORS ÉCHANTILLON 2024-2026')
rep = '\n'.join(out); print(rep)
open(os.path.join(HERE, 'data', 'absolute-test.txt'), 'w', encoding='utf-8').write(rep)
