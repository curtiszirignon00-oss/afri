"""Score SIMBA — pistes d'amélioration (variantes définies À L'AVANCE) + mesure de la fiabilité.

    PYTHONIOENCODING=utf-8 python ml/improve_reliability_test.py      (~4 min, lecture seule)

Faiblesses relevées par backtest_simba.py (19/12/2026) :
  - la tendance 6 mois s'effondre dans les corrections (krach du momentum, fin 2026) ;
  - la note bouge beaucoup d'une semaine à l'autre (rotation du panier ≥ 80 : ~350 %/an) ;
  - le score ne trie presque rien sur les titres peu documentés ou peu liquides.

Variantes (tout le reste identique à la méthode publiée V2) :
  V2   méthode publiée
  T1   tendance = rendement 12 mois hors dernier mois (momentum classique, moins sensible aux emballements récents)
  T2   tendance = rendement 6 mois ÷ volatilité (momentum ajusté du risque, réputé moins exposé aux krachs)
  T3   tendance = moyenne des positions 6 mois et 12 mois hors dernier mois
  L4   score lissé : moyenne des 4 dernières semaines (même titre)
  L8   score lissé sur 8 semaines
  Q    score ramené vers neutre en proportion des séances sans échange
  T2L4 T2 + lissage 4 semaines
Critères : tri 13 sem. sur 2019-23 (choix) puis 2024-26 (confirmation), tri à 26 sem., tri dans les semaines
précédant une baisse du marché de plus de 8 %, stabilité de la note, rotation, portefeuille « éviter < 40 ».
Attention : la piste « tendance » vient d'un constat fait en 2026 (période de confirmation) — une variante
n'est retenue que si elle ne dégrade PAS 2019-2023.
"""
import os, warnings
import numpy as np
import pandas as pd
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'data')
H, COST, OOS = 13, 0.01, '2024-01-01'

df = pd.read_csv(os.path.join(OUT, 'dataset_weekly.csv'), parse_dates=['date']).sort_values(['symbol', 'date']).reset_index(drop=True)
df['mom_vol'] = df['ret_26w'] / df['vol_13w'].clip(lower=0.10)
W3 = np.timedelta64(3 * 365, 'D')
DATES = df['date'].values

def trailing_pct(values):
    out = np.full(len(values), np.nan)
    for d in np.unique(DATES):
        now = DATES == d
        hist = values[(DATES < d) & (DATES >= d - W3)]
        hist = np.sort(hist[~np.isnan(hist)])
        if len(hist) < 200: continue
        v = values[now]
        out[now] = np.where(np.isnan(v), np.nan, np.searchsorted(hist, v, side='right') / len(hist))
    return out

FEATS = ['score_fund', 'note_dcf', 'note_ddm', 'note_mult', 'int_ni_yoy', 'int_rev_yoy', 'implied_rev_growth', 'ret_26w', 'ret_52w_ex4w', 'mom_vol']
P = {c: pd.Series(trailing_pct(df[c].values.astype(float)), index=df.index) - 0.5 for c in FEATS}
fond = P['score_fund']
valo = pd.concat([P['note_dcf'], P['note_ddm'], P['note_mult']], axis=1).mean(axis=1)
res = pd.concat([P['int_ni_yoy'], P['int_rev_yoy'], P['implied_rev_growth']], axis=1).mean(axis=1)

def score(mom):
    B = pd.concat([fond, valo, res, mom], axis=1)
    return B.sum(axis=1) / (B.notna().sum(axis=1) + 1)

def smooth(s, k):
    return s.groupby(df['symbol']).transform(lambda x: x.rolling(k, min_periods=1).mean())

base = score(P['ret_26w'])
t2 = score(P['mom_vol'])
V = {
    'V2 publiée': base,
    'T1 tendance 12-1 mois': score(P['ret_52w_ex4w']),
    'T2 tendance ÷ volatilité': t2,
    'T3 tendance 6 + 12 mois': score(pd.concat([P['ret_26w'], P['ret_52w_ex4w']], axis=1).mean(axis=1)),
    'L4 lissage 4 sem.': smooth(base, 4),
    'L8 lissage 8 sem.': smooth(base, 8),
    'Q liquidité': base * (1 - df['zero_vol_share_13w'].fillna(0).clip(0, 1)),
    'T2L4 T2 + lissage 4 sem.': smooth(t2, 4),
}
# F : ramené vers neutre selon un indice de fiabilité (4 composantes, liquide, comptes ≤ 200 jours).
# Coefficient par niveau d'indice = corrélation du groupe / corrélation des titres 3/3, mesurée sur 2019-2023 SEULEMENT.
cov4 = pd.concat([fond, valo, res, P['ret_26w']], axis=1).notna().sum(axis=1) == 4
fiab = cov4.astype(int) + (df['zero_vol_share_13w'] < 0.3).astype(int) + (df['days_since_pub'] <= 200).astype(int)
sel = (df['date'] >= '2019-01-01') & (df['date'] < OOS) & df['tgt_excess_13w'].notna()
pc = {k: base[sel & (fiab == k)].rank().corr(df.loc[sel & (fiab == k), 'tgt_excess_13w'].rank()) for k in range(4)}
fac = {k: float(np.clip(pc[k] / pc[3], 0, 1)) for k in range(4)}
fac[0] = min(fac[0], fac[1])
V['F fiabilité (coef. 2019-23)'] = base * fiab.map(fac)
FAC_TXT = ' · '.join(f'{k}/3 → ×{fac[k]:.2f}' for k in range(4))
for k, s in V.items():
    df['G_' + k] = s.values
    df['N_' + k] = trailing_pct(s.values.astype(float)) * 100

df['couv'] = pd.concat([fond, valo, res, P['ret_26w']], axis=1).notna().sum(axis=1).values   # avant le retri
df = df.sort_values(['date', 'symbol']).reset_index(drop=True)
ok = df[(df['date'] >= '2019-01-01') & df['N_V2 publiée'].notna()].copy()
mkt_fwd = ok.groupby('date')['tgt_ret_13w'].mean()
CORR = mkt_fwd[mkt_fwd < -0.08].index

def ic(d, col, tgt='tgt_excess_13w', h=H):
    d = d.loc[d[col].notna() & d[tgt].notna(), ['date', col, tgt]]
    d = d[d.groupby('date')[col].transform('size') >= 10]
    s = d.groupby('date').apply(lambda g: g[col].rank().corr(g[tgt].rank())).dropna()
    if len(s) < 4: return np.nan, np.nan
    return s.mean(), s.mean() / s.std() * np.sqrt(len(s) / h)

# Fenêtre récente sans recul (cours seuls jusqu'à la dernière séance)
last = df['date'].max(); LAST_TGT = ok.loc[ok['tgt_ret_13w'].notna(), 'date'].max()
px = df[df['date'] == last].set_index('symbol')['price']
rec = ok[(ok['date'] > LAST_TGT) & (ok['date'] <= last - pd.Timedelta(days=28))].copy()
rec['r'] = px.reindex(rec['symbol']).values / rec['price'].values - 1
rec['ex'] = rec['r'] - rec.groupby('date')['r'].transform('median')

BYDATE = {d: g for d, g in ok[ok['tgt_ret_13w'].notna()].groupby('date')}
ALLD = sorted(BYDATE)
def run(ncol, select, start, offset):
    held, out = {}, []
    for t in [d for d in ALLD if d >= start][offset::H]:
        g = BYDATE[t]
        sel = select(g, ncol)
        if not sel: sel = list(g['symbol'])
        w = {s: 1 / len(sel) for s in sel}
        turn = sum(abs(w.get(s, 0) - held.get(s, 0)) for s in set(w) | set(held)) if held else 1.0
        out.append((g.set_index('symbol').loc[sel, 'tgt_ret_13w'].mean() - turn * COST, g['tgt_ret_13w'].mean(), turn))
        held = w
    a = np.array(out); yrs = len(a) * H / 52
    return (np.prod(1 + a[:, 0]) ** (1 / yrs) - np.prod(1 + a[:, 1]) ** (1 / yrs)), a[1:, 2].mean() * 52 / H
avoid = lambda g, n: list(g.loc[g[n] >= 40, 'symbol'])
top = lambda g, n: list(g.loc[g[n] >= 80, 'symbol'])
def port(ncol, select, start):
    r = [run(ncol, select, pd.Timestamp(start), o) for o in range(H)]
    return np.mean([x[0] for x in r]), np.mean([x[1] for x in r])

def hit(n, lo, hi):
    d = ok[(ok['date'] >= OOS) & ok['tgt_excess_13w'].notna() & (ok[n] >= lo) & (ok[n] < hi)]
    return f'{(d["tgt_excess_13w"] > 0).mean() * 100:.0f} % ({len(d)})'
L = ['SCORE SIMBA — PISTES D\'AMÉLIORATION (variantes fixées à l\'avance)', '',
     f'{"Variante":26s} {"tri 19-23":>9s} {"tri 24-26":>9s} {"t 24-26":>7s} {"26 sem.":>8s} {"avant baisse":>12s} {"fin 2026*":>9s} '
     f'{"Δnote/sem":>9s} {"niveau change":>13s} {"≥80 rotation":>12s} {"éviter<40 19-26":>15s} {"24-26":>6s} {"≥80 bat méd. 24-26":>18s} {"<20":>5s}']
for k in V:
    g, n = 'G_' + k, 'N_' + k
    a = ic(ok[ok['date'] < OOS], g); b = ic(ok[ok['date'] >= OOS], g)
    c26 = ic(ok[ok['date'] >= OOS], g, 'tgt_excess_26w', 26)[0]
    cc = ic(ok[ok['date'].isin(CORR)], g)[0]
    rc = rec.groupby('date').apply(lambda x: x[n].rank().corr(x['ex'].rank())).mean()
    s = ok.sort_values(['symbol', 'date'])
    dn = s.groupby('symbol')[n].diff().abs().median()
    lv = pd.cut(s[n], [-1, 20, 40, 60, 80, 101], labels=False)
    chg = (lv.groupby(s['symbol']).diff().fillna(0) != 0).mean()
    _, rot = port(n, top, '2019-01-01')
    av_all, _ = port(n, avoid, '2019-01-01'); av_oos, _ = port(n, avoid, OOS)
    L.append(f'{k:26s} {a[0]:+9.3f} {b[0]:+9.3f} {b[1]:7.1f} {c26:+8.3f} {cc:+12.3f} {rc:+9.3f} {dn:9.1f} {chg * 100:12.0f} % {rot * 100:11.0f} % '
             f'{av_all * 100:+14.1f}  {av_oos * 100:+5.1f} {hit(n, 80, 101):>14s} {hit(n, 0, 20):>8s}')
L += ['', f'  F : coefficients appris sur 2019-2023 — {FAC_TXT}']
L += [f'* fin 2026 : notes du {rec["date"].min().date()} au {rec["date"].max().date()} → cours du {last.date()} (cours seuls), indicatif.',
      f'  avant baisse : {len(CORR)} semaines suivies d\'une baisse du marché équipondéré de plus de 8 % en 13 semaines.',
      '  Δnote/sem : variation médiane de la note d\'une semaine à l\'autre ; niveau change : part des semaines où le niveau affiché change.',
      '  éviter < 40 : écart annuel au marché du panier « tout sauf les notes < 40 », frais compris, moyenne des 13 dates de départ (pts).']

# ── Fiabilité : la précision varie-t-elle selon la qualité des données du titre ? ──
o = ok[ok['tgt_excess_13w'].notna()].copy()
o['f_couv'] = o['couv'] == 4
o['f_liq'] = o['zero_vol_share_13w'] < 0.3
o['f_frais'] = o['days_since_pub'] <= 200
o['f_dcf'] = o['dcf_neg'].fillna(0) == 0
o['fiab'] = o[['f_couv', 'f_liq', 'f_frais']].sum(axis=1)
n = 'N_V2 publiée'
def acc(d):
    hi, lo = d[d[n] >= 60], d[d[n] < 40]
    pooled = d[n].rank().corr(d['tgt_excess_13w'].rank())
    return len(d), pooled, (hi['tgt_excess_13w'] > 0).mean(), (lo['tgt_excess_13w'] > 0).mean(), len(hi), len(lo)
L += ['', 'FIABILITÉ — précision de la note selon la qualité des données du titre (2019-2026, 13 sem.)', '',
      f'  {"Condition":38s} {"lignes":>7s} {"corr.":>6s} {"≥60 bat méd.":>12s} {"<40 bat méd.":>12s} {"écart":>6s}']
conds = [('4 composantes présentes', o['f_couv']), ('3 composantes ou moins', ~o['f_couv']),
         ('liquide (< 30 % séances sans échange)', o['f_liq']), ('peu liquide', ~o['f_liq']),
         ('comptes publiés il y a ≤ 200 jours', o['f_frais']), ('comptes plus anciens', ~o['f_frais']),
         ('DCF positif ou absent', o['f_dcf']), ('DCF négatif', ~o['f_dcf'])]
for k in range(4):
    conds.append((f'indice de fiabilité {k}/3 (couverture, liquidité, fraîcheur)', o['fiab'] == k))
for name, m in conds:
    d = o[m]
    if len(d) >= 150:
        nn, pc, hb, lb, nh, nl = acc(d)
        L.append(f'  {name:38s} {nn:7d} {pc:+6.3f} {hb * 100:11.0f} % {lb * 100:11.0f} % {(hb - lb) * 100:+5.0f}')
L.append('  (écart = points entre la part des ≥ 60 et des < 40 qui battent le titre médian ; 0 = la note ne distingue rien)')
for per, d in [('2019-2023', o[o['date'] < OOS]), ('2024-2026', o[o['date'] >= OOS])]:
    row = [f'{acc(d[d["fiab"] == k])[1]:+.3f}' if (d['fiab'] == k).sum() >= 150 else '  —  ' for k in range(4)]
    L.append(f'  corrélation par indice 0/1/2/3 — {per} : ' + ' · '.join(row))
L.append(f'  Répartition 2024-2026 de l\'indice 0/1/2/3 : ' + ' · '.join(f'{(o.loc[o["date"] >= OOS, "fiab"] == k).mean() * 100:.0f} %' for k in range(4)))

rep = '\n'.join(L); print(rep)
open(os.path.join(OUT, 'improve-reliability.txt'), 'w', encoding='utf-8').write(rep)
