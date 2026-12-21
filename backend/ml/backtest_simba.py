"""Backtest complet du Score SIMBA publié (méthode V2, note absolue) — le score garde-t-il son efficacité ?

    PYTHONIOENCODING=utf-8 python ml/backtest_simba.py

Lecture seule : dataset_weekly.csv (règle d'antériorité, voir DATASET.md). Rapport : ml/data/backtest-simba.txt.

Même calcul que export_gscore_track.py et gscore.service.ts : chaque variable placée dans la distribution des
3 années précédentes, composantes = moyenne des sous-critères présents, score = somme / (présentes + 1),
note = centile du score dans ses 3 années précédentes. Tout est causal (aucune donnée future).

1. Pouvoir de tri dans le temps : corrélation de rangs note → écart au titre médian, par année, semestre,
   trimestre récent ; entrée décalée d'une semaine (délai d'exécution).
2. Niveaux de note : hausse, bat la médiane, rendement médian, par période.
3. Portefeuilles revus tous les 13 semaines, frais 1 % par sens, rendement total (dividendes compris),
   moyenne des 13 dates de départ possibles ; univers complet et titres liquides ; tirage de paniers au hasard.
4. Robustesse : banques / entreprises, liquidité, taille, pays, marché haussier / baissier, composantes.
5. Période la plus récente sans recul de 13 semaines : cours seuls jusqu'à la dernière séance.
"""
import os, warnings
import numpy as np
import pandas as pd
warnings.filterwarnings('ignore')

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'data')
COST, H = 0.01, 13
RNG = np.random.default_rng(42)

df = pd.read_csv(os.path.join(OUT, 'dataset_weekly.csv'), parse_dates=['date']).sort_values(['date', 'symbol']).reset_index(drop=True)
FEATS = ['score_fund', 'note_dcf', 'note_ddm', 'note_mult', 'int_ni_yoy', 'int_rev_yoy', 'implied_rev_growth', 'ret_26w']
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

P = {c: pd.Series(trailing_pct(df[c].values.astype(float)), index=df.index) - 0.5 for c in FEATS}
valo = pd.concat([P['note_dcf'], P['note_ddm'], P['note_mult']], axis=1)
res = pd.concat([P['int_ni_yoy'], P['int_rev_yoy'], P['implied_rev_growth']], axis=1)
comp = pd.DataFrame({'fond': P['score_fund'], 'valo': valo.mean(axis=1), 'res': res.mean(axis=1), 'mom': P['ret_26w']})
df['G'] = comp.sum(axis=1) / (comp.notna().sum(axis=1) + 1)
df['note'] = trailing_pct(df['G'].values) * 100
df['G_V0'] = (P['score_fund'].fillna(0) + valo.fillna(0).sum(axis=1) / 3 + res.fillna(0).sum(axis=1) / 3 + P['ret_26w'].fillna(0)) / 4
df['couverture'] = comp.notna().sum(axis=1)
for c in comp:
    df['c_' + c] = comp[c]
    rest = comp.drop(columns=c)
    df['sans_' + c] = rest.sum(axis=1) / (rest.notna().sum(axis=1) + 1)

# Entrée décalée d'une semaine : cible de la ligne suivante du même titre
df = df.sort_values(['symbol', 'date'])
nxt = df.groupby('symbol')['date'].shift(-1)
okgap = (nxt - df['date']).dt.days <= 10
df['exc13_lag'] = df.groupby('symbol')['tgt_excess_13w'].shift(-1).where(okgap)
df = df.sort_values(['date', 'symbol']).reset_index(drop=True)

ok = df[(df['date'] >= '2019-01-01') & df['note'].notna()].copy()
ok['year'] = ok['date'].dt.year
LAST_TGT = ok.loc[ok['tgt_ret_13w'].notna(), 'date'].max()
OOS = '2024-01-01'
L = []
pct = lambda x: f'{x * 100:+.1f} %' if pd.notna(x) else '   —  '
pc0 = lambda x: f'{x * 100:.0f} %' if pd.notna(x) else ' — '

# ───────────────────────── 1. Pouvoir de tri ─────────────────────────
def ic_series(d, col, tgt='tgt_excess_13w'):
    d = d.loc[d[col].notna() & d[tgt].notna(), ['date', col, tgt]]
    d = d[d.groupby('date')[col].transform('size') >= 10]
    if d.empty: return pd.Series(dtype=float)
    x = pd.DataFrame({'date': d['date'], 'a': d.groupby('date')[col].rank(), 'b': d.groupby('date')[tgt].rank()})
    return x.groupby('date').apply(lambda g: g['a'].corr(g['b'])).dropna()

def ic(d, col, tgt='tgt_excess_13w', h=H):
    s = ic_series(d, col, tgt)
    if len(s) < 4: return np.nan, np.nan, len(s)
    return s.mean(), s.mean() / s.std() * np.sqrt(len(s) / h), len(s)

fmt_ic = lambda r: f'{r[0]:+.3f} (t {r[1]:4.1f})' if pd.notna(r[0]) else '        —        '

L += ['BACKTEST DU SCORE SIMBA (méthode publiée V2, note absolue)',
      f'Table : {ok["date"].min().date()} → {ok["date"].max().date()} · {ok["symbol"].nunique()} titres · {len(ok)} lignes · '
      f'dernière cible 13 sem. connue : {LAST_TGT.date()}',
      'Choix de la méthode sur 2019-2023 ; 2024-2026 hors échantillon (sauf le choix V2, fait en voyant aussi 2024-26 : V0 sert de contrôle).', '',
      '1. POUVOIR DE TRI — corrélation de rangs note → écart au titre médian (0 = hasard ; t > 2 = significatif)', '',
      f'{"Période":12s} {"13 sem.":>18s} {"26 sem.":>18s} {"entrée +1 sem.":>18s}   {"V0 (contrôle)":>18s} {"ancien score":>18s}']
periods = [('2019-2023', ok[ok['date'] < OOS]), ('2024-2026', ok[ok['date'] >= OOS]), ('2019-2026', ok)]
periods += [(str(y), g) for y, g in ok.groupby('year')]
for name, d in periods:
    L.append(f'{name:12s} {fmt_ic(ic(d, "G")):>18s} {fmt_ic(ic(d, "G", "tgt_excess_26w", 26)):>18s} {fmt_ic(ic(d, "G", "exc13_lag")):>18s}   '
             f'{fmt_ic(ic(d, "G_V0")):>18s} {fmt_ic(ic(d, "score")):>18s}')

L += ['', 'Par semestre (13 sem.) :']
for (y, s), d in ok.groupby([ok['year'], (ok['date'].dt.month > 6).astype(int) + 1]):
    r = ic(d, 'G')
    if r[2] >= 8: L.append(f'  {y} S{s} : {fmt_ic(r)}  · {r[2]} semaines')

ics = ic_series(ok, 'G')
yr = ics.groupby(ics.index.year).mean()
slope = np.polyfit(yr.index.values, yr.values, 1)[0]
roll = ics.rolling(52, min_periods=40).mean()
L += ['', f'Tendance : pente de la corrélation annuelle {slope:+.4f} par an · moyenne glissante 52 sem. : '
      f'min {roll.min():+.3f} ({roll.idxmin().date()}) · max {roll.max():+.3f} ({roll.idxmax().date()}) · dernière {roll.dropna().iloc[-1]:+.3f}',
      f'Semaines où la corrélation est positive : 2019-23 {pc0((ics[ics.index < OOS] > 0).mean())} · 2024-26 {pc0((ics[ics.index >= OOS] > 0).mean())}']

# ───────────────────────── 2. Niveaux ─────────────────────────
LEVELS = [('très favorable', 80, 101), ('favorable', 60, 80), ('neutre', 40, 60), ('défavorable', 20, 40), ('très défavorable', 0, 20)]
def level_rows(d):
    d = d[d['tgt_excess_13w'].notna()]
    out = []
    for name, lo, hi in LEVELS:
        x = d[(d['note'] >= lo) & (d['note'] < hi)]
        out.append((name, len(x), (x['tgt_ret_13w'] > 0).mean(), (x['tgt_excess_13w'] > 0).mean(), x['tgt_ret_13w'].median(), x['tgt_excess_13w'].mean()))
    return out

L += ['', '2. NIVEAUX DE NOTE — à 13 semaines (rendement total)', '']
for name, d in periods[:3]:
    L.append(f'  {name}  {"lignes":>7s} {"hausse":>7s} {"bat méd.":>9s} {"rdt méd.":>9s} {"écart moy.":>10s}')
    for lv in level_rows(d):
        L.append(f'    {lv[0]:17s} {lv[1]:6d} {pc0(lv[2]):>7s} {pc0(lv[3]):>9s} {pct(lv[4]):>9s} {pct(lv[5]):>10s}')
L += ['', '  Par année : part battant le titre médian — très favorable / très défavorable (écart) · niveaux dans l\'ordre ?']
for y, d in ok.groupby('year'):
    lv = level_rows(d)
    beat = [x[3] for x in lv]
    mono = pd.Series(beat).dropna()
    order = pd.Series(range(len(mono), 0, -1)).corr(mono.reset_index(drop=True), method='spearman') if len(mono) >= 3 else np.nan
    L.append(f'    {y} : {pc0(lv[0][3]):>5s} / {pc0(lv[4][3]):>5s}  ({(lv[0][3] - lv[4][3]) * 100:+5.0f} pts) · ordre des 5 niveaux {order:+.2f}'
             f'  [{lv[0][1]} / {lv[4][1]} lignes]')

# ───────────────────────── 3. Portefeuilles ─────────────────────────
STRATS = {
    'Très favorable (≥ 80)': lambda g: list(g.loc[g['note'] >= 80, 'symbol']),
    'Favorable et mieux (≥ 60)': lambda g: list(g.loc[g['note'] >= 60, 'symbol']),
    '10 mieux notés': lambda g: list(g.nlargest(10, 'note')['symbol']),
    'Marché sans note < 40': lambda g: list(g.loc[g['note'] >= 40, 'symbol']),
    'Très défavorable (< 20)': lambda g: list(g.loc[g['note'] < 20, 'symbol']),
}
LIQ = lambda g: g[g['zero_vol_share_13w'] < 0.3]
BYDATE = {d: g for d, g in ok[ok['tgt_ret_13w'].notna()].groupby('date')}
ALLD = sorted(BYDATE)

def run(select, start, end, offset=0, univ=None):
    ds = [d for d in ALLD if start <= d <= end][offset::H]
    held, rows = {}, []
    for t in ds:
        g = BYDATE[t]
        if univ is not None: g = univ(g)
        if len(g) < 12: continue
        sel = select(g); fb = len(sel) == 0
        if fb: sel = list(g['symbol'])                       # panier vide : on reste sur le marché
        w = {s: 1 / len(sel) for s in sel}
        turn = sum(abs(w.get(s, 0) - held.get(s, 0)) for s in set(w) | set(held)) if held else 1.0
        gi = g.set_index('symbol')
        gross = gi.loc[sel, 'tgt_ret_13w'].mean()
        rows.append({'date': t, 'r': gross - turn * COST, 'gross': gross, 'mkt': g['tgt_ret_13w'].mean(), 'idx': g['tgt_mkt_13w'].iloc[0],
                     'n': len(sel), 'turn': turn, 'fb': fb, 'liq': np.exp(gi.loc[sel, 'log_value_13w']).median(), 'k': len(g)})
        held = w
    return pd.DataFrame(rows)

def summ(p):
    yrs = len(p) * H / 52
    a = lambda s: (1 + s).prod() ** (1 / yrs) - 1
    curve = (1 + p['r']).cumprod()
    ex = p['r'] - p['mkt']
    return {'cagr': a(p['r']), 'mkt': a(p['mkt']), 'idx': a(p['idx']), 'dd': (curve / curve.cummax() - 1).min(),
            'mdd': ((1 + p['mkt']).cumprod() / (1 + p['mkt']).cumprod().cummax() - 1).min(),
            'beat': (p['r'] > p['mkt']).mean(), 'ir': ex.mean() / ex.std() * np.sqrt(52 / H) if ex.std() > 0 else np.nan,
            'n': p['n'].mean(), 'fb': p['fb'].mean(), 'turn': p['turn'].iloc[1:].mean() * 52 / H, 'liq': p['liq'].median()}

def multi(select, start, end, univ=None):
    S = [summ(run(select, start, end, o, univ)) for o in range(H)]
    m = {k: float(np.nanmean([s[k] for s in S])) for k in S[0]}
    exs = [s['cagr'] - s['mkt'] for s in S]
    m['ex_min'], m['ex_max'], m['ex_pos'] = min(exs), max(exs), np.mean(np.array(exs) > 0)
    return m

def random_p(select, start, end, univ=None, n_sim=2000):
    """Part des paniers tirés au hasard (même taille, mêmes dates, avant frais) qui font au moins aussi bien."""
    ps = []
    for o in range(H):
        p = run(select, start, end, o, univ)
        sims = np.ones(n_sim)
        for _, row in p.iterrows():
            g = BYDATE[row['date']]
            if univ is not None: g = univ(g)
            r = g['tgt_ret_13w'].values; k = int(row['n'])
            if row['fb'] or k >= len(r): sims *= 1 + r.mean(); continue
            idx = np.argsort(RNG.random((n_sim, len(r))), axis=1)[:, :k]
            sims *= 1 + r[idx].mean(axis=1)
        ps.append((sims >= (1 + p['gross']).prod()).mean())
    return float(np.median(ps))

END = LAST_TGT
L += ['', f'3. PORTEFEUILLES — revus toutes les 13 semaines, poids égaux, rendement total, frais 1 % par sens,',
      '   moyenne des 13 dates de départ possibles (évite la chance du calendrier). Marché = tous les titres à poids égaux ;',
      '   indice = indice reconstruit pondéré par la capitalisation. Panier vide → reste sur le marché ce trimestre-là.', '']
for univ_name, univ in [('Univers complet', None), ('Titres liquides seulement (< 30 % de séances sans échange)', LIQ)]:
    for pname, a, b in [('2019-2026', pd.Timestamp('2019-01-01'), END), ('2024-2026 (hors échantillon)', pd.Timestamp(OOS), END)]:
        L.append(f'  {univ_name} — {pname}')
        L.append(f'    {"Stratégie":27s} {"/an":>7s} {"marché":>7s} {"indice":>7s} {"écart":>7s} {"écart min/max":>15s} {"bat marché":>10s} '
                 f'{"baisse max":>10s} {"titres":>6s} {"rotation/an":>11s} {"hasard*":>7s}')
        for sname, sel in STRATS.items():
            m = multi(sel, a, b, univ)
            rp = random_p(sel, a, b, univ, 1000)
            L.append(f'    {sname:27s} {pct(m["cagr"]):>7s} {pct(m["mkt"]):>7s} {pct(m["idx"]):>7s} {(m["cagr"] - m["mkt"]) * 100:+6.1f}  '
                     f'{m["ex_min"] * 100:+5.1f} / {m["ex_max"] * 100:+5.1f}  {pc0(m["beat"]):>9s}  {m["dd"] * 100:+8.1f} %  {m["n"]:5.1f}  '
                     f'{m["turn"] * 100:9.0f} %  {rp:6.2f}')
        L.append(f'    (baisse max du marché : {m["mdd"] * 100:+.1f} % ; points de trimestre, la baisse en cours de trimestre n\'est pas vue)')
        L.append('')
L += ['  * hasard : part des paniers tirés au hasard (même nombre de titres, mêmes dates, avant frais) qui font au moins aussi bien.',
      '    0,05 ou moins = le score fait mieux que la chance ; près de 1 = moins bien (attendu pour « très défavorable »).', '']

L.append('  Par année — « Très favorable (≥ 80) », départ début janvier, frais compris (2026 : trimestres dont le résultat est connu)')
L.append(f'    {"Année":6s} {"panier":>8s} {"marché":>8s} {"indice":>8s} {"écart":>8s} {"titres moy.":>11s} {"trim. vides":>11s}')
for y in range(2019, END.year + 1):
    p = run(STRATS['Très favorable (≥ 80)'], pd.Timestamp(f'{y}-01-01'), min(pd.Timestamp(f'{y}-12-31'), END), 0)
    p = p[p['date'].dt.year == y].head(4)
    if p.empty: continue
    pr = lambda s: (1 + s).prod() - 1
    L.append(f'    {y:<6d} {pct(pr(p["r"])):>8s} {pct(pr(p["mkt"])):>8s} {pct(pr(p["idx"])):>8s} {(pr(p["r"]) - pr(p["mkt"])) * 100:+7.1f}  '
             f'{p["n"][~p["fb"]].mean() if (~p["fb"]).any() else 0:10.1f}  {int(p["fb"].sum()):>6d}/{len(p)}')
L.append(f'  Montant échangé médian par séance des titres du panier « Très favorable » : {multi(STRATS["Très favorable (≥ 80)"], pd.Timestamp(OOS), END)["liq"] / 1e6:.1f} M FCFA')

# ───────────────────────── 4. Robustesse ─────────────────────────
ok['grande_cap'] = ok['log_mcap'] >= ok.groupby('date')['log_mcap'].transform('median')
mk = ok.groupby('date')['tgt_ret_13w'].transform('mean')
groups = [('banques', ok['is_bank'] == 1), ('entreprises', ok['is_bank'] == 0),
          ('liquides', ok['zero_vol_share_13w'] < 0.3), ('peu liquides', ok['zero_vol_share_13w'] >= 0.3),
          ('grandes capitalisations', ok['grande_cap']), ('petites capitalisations', ~ok['grande_cap']),
          ("Côte d'Ivoire", ok['country'].astype(str).str.contains('ivoire', case=False)),
          ('autres pays', ~ok['country'].astype(str).str.contains('ivoire', case=False)),
          ('4 composantes', ok['couverture'] == 4), ('3 composantes ou moins', ok['couverture'] <= 3),
          ('marché en hausse avant (13 sem.)', ok['mkt_ret_13w'] > 0), ('marché en baisse avant (13 sem.)', ok['mkt_ret_13w'] <= 0),
          ('trimestre suivant haussier', mk > 0), ('trimestre suivant baissier', mk <= 0)]
L += ['', '4. ROBUSTESSE — corrélation de rangs à 13 semaines dans chaque groupe', '',
      f'  {"Groupe":34s} {"2019-2023":>18s} {"2024-2026":>18s}  lignes 24-26  toutes lignes 24-26*']
def pooled(d):
    d = d[d['tgt_excess_13w'].notna()]
    return d['G'].rank().corr(d['tgt_excess_13w'].rank()) if len(d) >= 200 else np.nan
for name, m in groups:
    d = ok[m]
    L.append(f'  {name:34s} {fmt_ic(ic(d[d["date"] < OOS], "G")):>18s} {fmt_ic(ic(d[d["date"] >= OOS], "G")):>18s}  {int((d["date"] >= OOS).sum()):6d}'
             f'        {pooled(d[d["date"] >= OOS]):+.3f}')
L.append('  * toutes lignes : corrélation sur l\'ensemble des lignes du groupe (utile quand il y a moins de 10 titres par semaine).')

L += ['', '  Composantes — seule / score sans elle (2024-2026, puis par année)', f'  {"":14s} {"seule":>18s} {"score sans elle":>18s}']
for c, nm in [('fond', 'fondamentaux'), ('valo', 'valorisation'), ('res', 'résultats'), ('mom', 'tendance')]:
    d = ok[ok['date'] >= OOS]
    L.append(f'  {nm:14s} {fmt_ic(ic(d, "c_" + c)):>18s} {fmt_ic(ic(d, "sans_" + c)):>18s}')
L.append(f'  {"score complet":14s} {fmt_ic(ic(ok[ok["date"] >= OOS], "G")):>18s}')
L.append('')
L.append(f'  {"Année":6s}' + ''.join(f'{n:>14s}' for n in ['fondamentaux', 'valorisation', 'résultats', 'tendance', 'score']))
for y, d in ok.groupby('year'):
    L.append(f'  {y:<6d}' + ''.join(f'{ic(d, c)[0]:+14.3f}' for c in ['c_fond', 'c_valo', 'c_res', 'c_mom', 'G']))

# ───────────────────────── 5. Période récente ─────────────────────────
L += ['', '5. PÉRIODE RÉCENTE', '', '  Par trimestre de calcul de la note (13 sem.) :']
for q, d in ok[ok['date'] >= '2025-01-01'].groupby(ok['date'].dt.to_period('Q')):
    r = ic(d, 'G')
    lv = level_rows(d)
    if r[2] >= 4:
        L.append(f'    {q} : {fmt_ic(r)} · très favorable bat la médiane {pc0(lv[0][3])} ({lv[0][1]} l.) · très défavorable {pc0(lv[4][3])} ({lv[4][1]} l.)')

last = df['date'].max()
px_last = df[df['date'] == last].set_index('symbol')['price']
rec = ok[(ok['date'] > LAST_TGT) & (ok['date'] <= last - pd.Timedelta(days=28))].copy()
if not rec.empty:
    rec['r'] = px_last.reindex(rec['symbol']).values / rec['price'].values - 1
    rec = rec[rec['r'].notna()]
    rec['ex'] = rec['r'] - rec.groupby('date')['r'].transform('median')
    L += ['', f'  Notes calculées après le {LAST_TGT.date()} (pas encore 13 semaines de recul) → cours du {last.date()} (cours seuls, hors dividendes) :',
          f'    {"note du":10s} {"semaines":>8s} {"corr.":>7s} {"≥ 60 : méd.":>12s} {"bat méd.":>8s} {"< 40 : méd.":>12s} {"bat méd.":>8s} {"titre méd.":>10s} {"note moy.":>9s}']
    for d0, s in rec.groupby('date'):
        top, bot = s[s['note'] >= 60], s[s['note'] < 40]
        L.append(f'    {str(d0.date()):10s} {(last - d0).days // 7:8d} {s["note"].rank().corr(s["ex"].rank()):+7.3f} {pct(top["r"].median()):>12s} {pc0((top["ex"] > 0).mean()):>8s} '
                 f'{pct(bot["r"].median()):>12s} {pc0((bot["ex"] > 0).mean()):>8s} {pct(s["r"].median()):>10s} {s["note"].mean():9.0f}')
    L.append(f'    Indice reconstruit sur 13 semaines au {last.date()} : {pct(df.loc[df["date"] == last, "mkt_ret_13w"].iloc[0])} (correction de fin 2026).')

ok.drop(columns=[c for c in ok.columns if c.startswith('sans_')]).to_csv(os.path.join(OUT, 'backtest-simba-notes.csv'), index=False)
rep = '\n'.join(L)
print(rep)
open(os.path.join(OUT, 'backtest-simba.txt'), 'w', encoding='utf-8').write(rep)
