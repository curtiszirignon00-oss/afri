# Table d'entraînement `dataset_weekly.csv`

Construite par `npx tsx scripts/ml/buildDataset.ts` (lecture seule de la base) dans `ml/data/` (non versionné).
Une ligne par titre et par semaine (dernière séance de la semaine), depuis janvier 2015.

## Règle d'antériorité

Chaque variable n'utilise que ce qui était public à la date `date` :

- cours ajustés des fractionnements jusqu'à la séance `date` incluse ;
- états financiers dont la date de mise en ligne sur brvm.org (`FinancialPublication`) est ≤ `date`.
  Sans date connue : fin de période + 90ᵉ centile du délai observé pour ce type de période ;
- valorisations rejouées à la date de publication de chaque exercice ;
- indices reconstruits, calcul causal.

Le rapport `build-report.txt` vérifie deux choses. D'abord, qu'aucune donnée comptable n'est postérieure à la ligne (`fund_asof` ≤ `date`). Ensuite, que les indicateurs de cours recalculés sur un historique tronqué à `date` sont identiques.

## Nettoyage des cours (en mémoire, la base n'est pas modifiée)

L'historique brut d'avant 2018 contient une vague de fractionnements non enregistrés (2015-2017), des cours aberrants d'une séance et des séries incohérentes. `cleanSeries` (scripts/ml/lib.ts) applique trois règles :

1. **Pic** : une variation de plus de ±50 % suivie d'un retour à ±25 % est remplacée par le cours de la veille.
2. **Fractionnement** : une chute d'un facteur rond (1,25 ; 1,33 ; 1,5 ; 2 ; 4 ; 5 ; 10 ; 20 ; 25 ; 50 ; 100), suivie d'un cours stable, ajuste l'historique antérieur. Une chute le jour d'un détachement de dividende enregistré n'est pas un fractionnement.
3. **Coupure** : avant 2019, un saut de plus de 30 % resté inexpliqué fait démarrer la série après lui.

Bilan au 24/11/2026 : 33 fractionnements, 24 pics et 5 coupures (SEMC, ABJC, CABC, SLBC, PRSC).

Les dividendes de plus de 25 % du cours au détachement sont écartés : ce sont des montants d'avant fractionnement. Exception : quand le cours a baissé d'autant ce jour-là, le dividende est réel et il est gardé (FTSC 2025).

Les indices reconstruits (`ReconstructedIndexHistory`) suivent les indices officiels avec une corrélation quotidienne de 0,994 à 1,000 depuis février 2026. Une exception : Services Publics (−0,17), dont l'historique officiel en base est suspect.

## Colonnes

| Groupe | Colonnes | Définition |
|---|---|---|
| Clé | `date`, `symbol`, `sector`, `country`, `is_bank` | séance d'échantillonnage, titre, secteur, pays, 1 = banque |
| Taille | `price`, `log_mcap` | cours ajusté ; log(cours × nombre de titres actuel) |
| Rendements passés | `ret_4w`, `ret_13w`, `ret_26w`, `ret_52w`, `ret_52w_ex4w` | variation du cours sur 4 à 52 semaines ; 52 semaines hors le dernier mois |
| Risque | `vol_13w`, `dd_52w`, `beta_52w` | volatilité annualisée (séances), écart au plus haut 52 semaines, bêta hebdomadaire contre l'indice reconstruit |
| Technique | `rsi14`, `macd_hist_pct`, `bb_pos`, `ma20_dev`, `ma50_dev`, `ma200_dev` | mêmes calculs que le score de confiance |
| Liquidité | `zero_vol_share_13w`, `log_value_13w` | part des séances sans échange ; log du montant moyen échangé par séance |
| Relatif | `rel_mkt_13w`, `rel_mkt_52w`, `rel_sector_13w` | performance relative au marché et au secteur (indices reconstruits) |
| Marché | `mkt_ret_13w`, `mkt_ret_52w` | performance de l'indice reconstruit pondéré par la capitalisation |
| Fraîcheur | `fund_asof`, `days_since_pub`, `last_fy` | date de la dernière donnée comptable utilisée, ancienneté, dernier exercice publié |
| Valorisation | `pe`, `pb`, `div_yield_12m` | PER et PBR au cours du jour ; dividendes détachés sur 12 mois ÷ cours |
| Rentabilité | `roe`, `net_margin`, `op_margin`, `ebe_margin`, `net_debt_equity` | dernier exercice publié |
| Croissance | `rev_growth`, `ni_growth` | dernier exercice publié contre le précédent |
| Arrêtés | `int_period`, `int_rev_yoy`, `int_ni_yoy`, `implied_rev_growth` | dernier arrêté publié (1 = T1, 2 = S1, 3 = 9 mois) ; croissance sur la même période N−1 ; croissance de l'exercice implicite (cumul ÷ clé médiane de saisonnalité) |
| Banques | `bank_cost_income`, `bank_cor_pnb`, `bank_ltd` | coefficient d'exploitation, coût du risque ÷ PNB, crédits ÷ dépôts |
| Score actuel | `score`, `score_tech`, `score_fund`, `score_growth` | score de confiance (mode Équilibré) et piliers, sans les notes de valorisation |
| Valorisation intrinsèque | `up_dcf`, `up_ddm`, `up_mult`, `note_dcf`, `note_ddm`, `note_mult` | potentiel (valeur ÷ cours − 1) et note relative à la médiane du jour |
| **Cibles** | `tgt_ret_13w`, `tgt_ret_26w` | rendement total (cours + dividendes) de la séance suivant `date` à +13 / +26 semaines |
| | `tgt_excess_*`, `tgt_beat_*`, `tgt_rank_*` | écart au titre médian du jour, 1 si au-dessus, rang centile |
| | `tgt_mkt_*`, `tgt_vs_index_*` | rendement de l'indice reconstruit sur la même fenêtre, écart à l'indice |

## Précautions pour l'étape 1

- **Cibles qui se chevauchent** : une cible à 13 semaines prise chaque semaine recouvre les 12 lignes suivantes. La validation doit être glissante dans le temps, avec un écart d'au moins l'horizon entre l'entraînement et le test.
- **Cibles nulles** : elles sont nulles sur les 13 ou 26 dernières semaines, faute de recul.
- **Nombre de titres** : on utilise le nombre actuel. Les capitalisations et PER passés sont approchés pour les titres qui ont augmenté leur capital.
- **Biais du survivant** : les titres radiés sont présents seulement si leur historique de cours est en base.
