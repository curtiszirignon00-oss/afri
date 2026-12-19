"""Score SIMBA — traitement des données absentes ou incohérentes (variantes définies À L'AVANCE).

    python ml/missing_data_test.py

V0 actuel        : absent = neutre, diviseurs fixes (3 sous-critères par composante, 4 composantes).
V1 renormalisé   : moyenne des seules données présentes, dans chaque composante puis entre composantes.
V2 + a priori    : comme V1, mais la moyenne des composantes reçoit une composante neutre fictive
                   (somme / (nombre présent + 1)) : moins il y a de données, plus la note revient vers 50.
V3 + négatif     : comme V2, et un DCF / DDM calculé mais négatif reçoit la pire position au lieu
                   d'être compté absent.
Sélection 2019-2023, confirmation 2024-2026 (13 semaines). On mesure le tri (corrélation de rangs) et la
cohérence : à couverture de données égale ou non, la note doit avoir le même sens.
"""
import os, warnings
import numpy as np
import pandas as pd
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, 'data', 'dataset_weekly.csv'), parse_dates=['date'])
EXC = 'tgt_excess_13w'
df = df[df[EXC].notna() & (df['date'] >= '2019-01-01')].copy()
r = lambda c: df.groupby('date')[c].rank(pct=True) - 0.5   # NaN conservés

pos = {c: r(c) for c in ['score_fund', 'note_dcf', 'note_ddm', 'note_mult', 'int_ni_yoy', 'int_rev_yoy', 'implied_rev_growth', 'ret_26w']}
dcf_neg = df.get('dcf_neg', pd.Series(0, index=df.index)).fillna(0).astype(bool)
ddm_neg = df.get('ddm_neg', pd.Series(0, index=df.index)).fillna(0).astype(bool)

def blocks(neg_worst: bool):
    dcf, ddm = pos['note_dcf'].copy(), pos['note_ddm'].copy()
    if neg_worst:
        dcf[dcf_neg & dcf.isna()] = -0.5
        ddm[ddm_neg & ddm.isna()] = -0.5
    valo = pd.concat([dcf, ddm, pos['note_mult']], axis=1)
    res = pd.concat([pos['int_ni_yoy'], pos['int_rev_yoy'], pos['implied_rev_growth']], axis=1)
    return pos['score_fund'], valo, res, pos['ret_26w']

def variant(name):
    fond, valo, res, mom = blocks(neg_worst=(name == 'V3'))
    if name == 'V0':
        return (fond.fillna(0) + valo.fillna(0).sum(axis=1) / 3 + res.fillna(0).sum(axis=1) / 3 + mom.fillna(0)) / 4
    B = pd.concat([fond, valo.mean(axis=1), res.mean(axis=1), mom], axis=1)   # mean ignore les absents
    n = B.notna().sum(axis=1)
    if name == 'V1':
        return B.mean(axis=1).fillna(0)
    return B.sum(axis=1) / (n + 1)                                            # V2, V3 : a priori neutre

V = ['V0', 'V1', 'V2', 'V3']
for v in V:
    df[v] = variant(v).values
    df[f'note_{v}'] = df.groupby('date')[v].rank(pct=True) * 100
fond, valo, res, mom = blocks(False)
df['couverture'] = pd.concat([fond, valo.mean(axis=1), res.mean(axis=1), mom], axis=1).notna().sum(axis=1).values
df['valo_n'] = valo.notna().sum(axis=1).values

def ic(d, col):
    s = d.groupby('date').apply(lambda g: g[col].rank().corr(g[EXC].rank()) if len(g) >= 10 else np.nan).dropna()
    return s.mean(), s.mean() / s.std() * np.sqrt(len(s) / 13)

L = ['DONNÉES ABSENTES / INCOHÉRENTES — horizon 13 semaines', '',
     f'Couverture (composantes disponibles sur 4) : ' + ' · '.join(f'{k} : {v * 100:.0f} %' for k, v in df['couverture'].value_counts(normalize=True).sort_index().items()),
     f'DCF calculé mais négatif : {dcf_neg[df.index].mean() * 100:.1f} % des lignes · DDM négatif : {ddm_neg[df.index].mean() * 100:.1f} %', '',
     f'{"Variante":28s} {"Sélection 2019-23":>18s} {"Confirmation 2024-26":>21s}']
for v in V:
    a, ta = ic(df[df['date'] < '2024-01-01'], v); b, tb = ic(df[df['date'] >= '2024-01-01'], v)
    L.append(f'{v:28s} {a:8.3f} (t {ta:3.1f})   {b:9.3f} (t {tb:3.1f})')

L += ['', 'COHÉRENCE (2019-2026) — par couverture : part dans le quintile haut / bas, et pouvoir prédictif dans le groupe']
groups = [('4 composantes', df['couverture'] == 4), ('3 composantes', df['couverture'] == 3), ('2 ou moins', df['couverture'] <= 2),
          ('banques', df['is_bank'] == 1), ('entreprises', df['is_bank'] == 0), ('DCF négatif', dcf_neg[df.index])]
for v in V:
    L.append(f'  {v}')
    for name, m in groups:
        d = df[m]
        if len(d) < 200: continue
        top = (d[f'note_{v}'] > 80).mean(); bot = (d[f'note_{v}'] <= 20).mean()
        pooled = d[f'note_{v}'].rank().corr(d[EXC].rank())
        L.append(f'    {name:15s} {len(d):6d} lignes · note moy. {d[f"note_{v}"].mean():4.0f} · haut {top * 100:3.0f} % · bas {bot * 100:3.0f} % · corrélation note/écart {pooled:+.3f}')
L.append('  (Sans biais de couverture, chaque groupe aurait ~20 % en haut et ~20 % en bas.)')
rep = '\n'.join(L); print(rep)
open(os.path.join(HERE, 'data', 'missing-data-test.txt'), 'w', encoding='utf-8').write(rep)
