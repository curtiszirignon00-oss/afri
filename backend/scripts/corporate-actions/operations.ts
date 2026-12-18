/**
 * Opérations sur titres des sociétés cotées à la BRVM — référentiel sourcé (24/11/2026).
 *
 * Source principale : listes officielles brvm.org « Évènements sur valeurs » (Fractionnement,
 * Augmentation de capital ; Consolidation et Réduction de capital sont vides), et les avis
 * BRVM lus pour les parités manquantes. `ratio` = nombre d'actions après / avant pour un
 * actionnaire : le cours d'avant l'opération se divise par ce ratio.
 *   - fractionnement 10 pour 1 → 10 ; attribution 1 nouvelle pour 2 anciennes → 1,5 ;
 *   - augmentation en numéraire avec DPS : cours avant ÷ cours théorique après détachement.
 * `date` = date officielle (première séance ex-droit quand l'avis la donne, sinon date de
 * fractionnement / de fermeture des registres) ; la séance exacte du saut est relue dans
 * l'historique par analyzeOperations.ts.
 */
export type OperationType = 'SPLIT' | 'BONUS' | 'RIGHTS';

export interface Operation {
  ticker: string;
  type: OperationType;
  date: string;
  ratio: number;
  parity: string;
  source: string;
}

/**
 * Opérations dont l'historique reste BRUT en base et s'ajuste à la lecture (history_adjusted=false) :
 * le saut est présent à la bonne date. Toutes les autres sont remises à l'échelle en base.
 */
export const READ_TIME_OPS = [
  { ticker: 'SNTS', date: '2026-10-26' },
  { ticker: 'SAFC', date: '2026-04-24' },
];

const avis = (f: string) => `https://www.brvm.org/sites/default/files/${f}`;

export const OPERATIONS: Operation[] = [
  // ── Fractionnements (brvm.org/fr/esv/fractionnement) ──────────────────────
  { ticker: 'SLBC', type: 'SPLIT', date: '2024-09-30', ratio: 10, parity: '10 pour 1', source: "AGE du 11/09/2024 (division du nominal par 10, 16 460 840 actions dont 3 062 240 cotées à partir du 30/09/2024) — Sika Finance / Daba Finance ; absent de brvm.org/fr/esv/fractionnement" },
  { ticker: 'SNTS', type: 'SPLIT', date: '2026-10-26', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°304-2026' },
  { ticker: 'PRSC', type: 'SPLIT', date: '2019-10-25', ratio: 64, parity: '64 pour 1', source: avis('20191010_-_avis_ndeg162_brvmdg_-_fractionnement_tmci.pdf') },
  { ticker: 'SMBC', type: 'SPLIT', date: '2019-02-25', ratio: 4, parity: '4 pour 1', source: avis('20190211_-_avis_ndeg016_brvmdg_-_fractionnement_smb_ci.pdf') },
  { ticker: 'ECOC', type: 'SPLIT', date: '2018-12-27', ratio: 5, parity: '5 pour 1', source: avis('20181211_-_avis_ndeg180_brvmdg_-_fractionnement_ecobank_ci.pdf') },
  { ticker: 'SAFC', type: 'SPLIT', date: '2018-12-24', ratio: 5, parity: '5 pour 1', source: avis('20181128_-_avis_ndeg178_brvmdg_-_fractionnement_safca.pdf') },
  { ticker: 'SEMC', type: 'SPLIT', date: '2018-12-20', ratio: 40, parity: '40 pour 1', source: avis('20181205_-_avis_ndeg179_brvmdg_-_fractionnement_crown_siem.pdf') },
  { ticker: 'ONTBF', type: 'SPLIT', date: '2018-08-29', ratio: 2, parity: '2 pour 1', source: avis('20180730_-_avis_ndeg123_brvmdg_-_fractionnement_onatel.pdf') },
  { ticker: 'STBC', type: 'SPLIT', date: '2018-07-27', ratio: 20, parity: '20 pour 1', source: avis('20180712_-_avis_ndeg115_brvmdg_-_fractionnement_sitab.pdf') },
  { ticker: 'SIBC', type: 'SPLIT', date: '2018-06-15', ratio: 5, parity: '5 pour 1', source: avis('20180518_-_avis_ndeg072_brvmdg_-_fractionnement_sib_ci.pdf') },
  { ticker: 'TTLC', type: 'SPLIT', date: '2018-02-12', ratio: 5, parity: '5 pour 1', source: 'Avis BRVM n°011-2018 (fractionnement Total CI)' },
  { ticker: 'FTSC', type: 'SPLIT', date: '2018-01-31', ratio: 4, parity: '4 pour 1', source: 'Avis BRVM n°009-2018 (fractionnement Filtisac)' },
  { ticker: 'SDCC', type: 'SPLIT', date: '2017-12-28', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°254-2017 (fractionnement SODECI)' },
  { ticker: 'BOAM', type: 'SPLIT', date: '2017-12-22', ratio: 5, parity: '5 pour 1', source: 'Avis BRVM n°252-2017 (fractionnement BOA Mali)' },
  { ticker: 'CBIBF', type: 'SPLIT', date: '2017-12-14', ratio: 5, parity: '5 pour 1', source: 'Avis BRVM n°240-2017 (fractionnement Coris Bank)' },
  { ticker: 'SCRC', type: 'SPLIT', date: '2017-12-04', ratio: 4, parity: '4 pour 1', source: 'Avis BRVM n°233-2017 (fractionnement Sucrivoire)' },
  { ticker: 'SIVC', type: 'SPLIT', date: '2017-12-01', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°243-2017 (fractionnement Air Liquide CI) ; valeur théorique : avis n°264-2017 du 20/12/2017' },
  { ticker: 'CFAC', type: 'SPLIT', date: '2017-11-13', ratio: 100, parity: '100 pour 1', source: 'Avis BRVM n°236-2017 (fractionnement CFAO Motors CI)' },
  { ticker: 'PALC', type: 'SPLIT', date: '2017-11-03', ratio: 2, parity: '2 pour 1', source: 'Avis BRVM n°208-2017 (fractionnement Palm CI)' },
  { ticker: 'TTLS', type: 'SPLIT', date: '2017-11-02', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°206-2017 (fractionnement Total Sénégal)' },
  { ticker: 'BOAB', type: 'SPLIT', date: '2017-10-31', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°203-2017' },
  { ticker: 'BOAS', type: 'SPLIT', date: '2017-10-30', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°204-2017' },
  { ticker: 'BOAN', type: 'SPLIT', date: '2017-10-27', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°200-2017' },
  { ticker: 'BOAC', type: 'SPLIT', date: '2017-10-26', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°199-2017' },
  { ticker: 'STAC', type: 'SPLIT', date: '2017-10-25', ratio: 100, parity: '100 pour 1', source: 'Avis BRVM n°196-2017 (fractionnement SETAO)' },
  { ticker: 'BOABF', type: 'SPLIT', date: '2017-10-24', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°197-2017' },
  { ticker: 'CIEC', type: 'SPLIT', date: '2017-10-19', ratio: 20, parity: '20 pour 1', source: 'Avis BRVM n°194-2017 (fractionnement CIE)' },
  { ticker: 'BICC', type: 'SPLIT', date: '2017-10-06', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°179-2017 (fractionnement BICICI)' },
  { ticker: 'NTLC', type: 'SPLIT', date: '2017-09-07', ratio: 20, parity: '20 pour 1', source: 'Avis BRVM n°164-2017 (valeur théorique, fractionnement Nestlé CI)' },
  { ticker: 'SGBC', type: 'SPLIT', date: '2017-08-25', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°139-2017 (fractionnement SGBCI)' },
  { ticker: 'SOGC', type: 'SPLIT', date: '2017-08-18', ratio: 10, parity: '10 pour 1', source: 'Avis BRVM n°126-2017 (fractionnement SOGB)' },
  { ticker: 'CABC', type: 'SPLIT', date: '2017-08-16', ratio: 40, parity: '40 pour 1', source: 'Avis BRVM n°122-2017 (fractionnement Sicable)' },
  { ticker: 'UNXC', type: 'SPLIT', date: '2017-08-10', ratio: 5, parity: '5 pour 1', source: 'Avis BRVM n°140-2017 (valeur théorique, fractionnement Uniwax)' },
  { ticker: 'NEIC', type: 'SPLIT', date: '2017-08-10', ratio: 25, parity: '25 pour 1', source: 'Avis BRVM n°124-2017 (fractionnement NEI-CEDA)' },
  { ticker: 'SDSC', type: 'SPLIT', date: '2017-07-28', ratio: 50, parity: '50 pour 1', source: 'Avis BRVM n°129-2017 (valeur théorique, fractionnement Bolloré)' },
  { ticker: 'BNBC', type: 'SPLIT', date: '2017-07-27', ratio: 20, parity: '20 pour 1', source: 'Avis BRVM n°106-2017 (fractionnement Bernabé)' },
  { ticker: 'SPHC', type: 'SPLIT', date: '2017-07-21', ratio: 5, parity: '5 pour 1', source: 'Avis BRVM n°105-2017 (fractionnement SAPH)' },
  { ticker: 'SHEC', type: 'SPLIT', date: '2016-11-04', ratio: 50, parity: '50 pour 1', source: 'https://www.financialafrik.com/2016/10/21/brvm-split-des-actions-de-vivo-energy/ ; https://african-markets.com/fr/bourse/brvm/brvm-fractionnement-des-actions-vivo-energy-ce-vendredi-4-novembre (antérieur aux listes en ligne de brvm.org)' },
  { ticker: 'ABJC', type: 'SPLIT', date: '2016-09-30', ratio: 20, parity: '20 pour 1', source: 'brvm.org/fr/esv/fractionnement (Servair Abidjan, valeur théorique 8 300 FCFA)' },

  // ── Augmentation de capital en numéraire avec DPS ──────────────────────────
  {
    ticker: 'SAFC', type: 'RIGHTS', date: '2026-04-24', ratio: 5505 / 3890, parity: '6 nouvelles pour 13 anciennes à 400 FCFA (DPS)',
    source: avis('20260423_-_avis_ndeg108_brvmdg_-_valeur_theorique_-_dps_-_augmentation_de_k_-_safca_ci.pdf') + ' : DPS 1 615 FCFA, cours de référence ex-droit 3 890 FCFA (clôture du 23/04/2026 : 5 505)',
  },

  // ── Attributions gratuites (brvm.org/fr/esv/augmentation-de-capital + avis lus) ──
  { ticker: 'SIBC', type: 'BONUS', date: '2024-11-14', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: avis('20241030_-_avis_ndeg273_brvmdg_-_augmentation_de_capital_-_sib_ci.pdf') + ' (fermeture des registres le 19/11/2024 ; ex-droit le 14/11 selon les cours)' },
  { ticker: 'BOAC', type: 'BONUS', date: '2024-10-25', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: avis('20241015_-_avis_ndeg257_brvmdg_-_augmentation_de_capital_-_boa_ci.pdf') + ' (fermeture des registres le 29/10/2024 ; ex-droit deux séances avant)' },
  { ticker: 'BOAN', type: 'BONUS', date: '2024-09-04', ratio: 1.6, parity: '3 nouvelles pour 5 anciennes', source: avis('20240823_-_avis_ndeg205_brvmdg_-_augmentation_de_capital_-_boa_niger.pdf') + ' (fermeture des registres le 06/09/2024 ; ex-droit deux séances avant)' },
  { ticker: 'BOAB', type: 'BONUS', date: '2024-09-03', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: avis('20240822_-_avis_ndeg204_brvmdg_-_augmentation_de_capital_-_boa_benin.pdf') },
  { ticker: 'BOAS', type: 'BONUS', date: '2024-08-29', ratio: 1.5, parity: '1 nouvelle pour 2 anciennes', source: avis('20240819_-_avis_ndeg200_brvmdg_-_augmentation_de_capital_-_boa_senegal.pdf') },
  { ticker: 'BOABF', type: 'BONUS', date: '2024-08-28', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: avis('20240816_-_avis_ndeg197_brvmdg_-_augmentation_de_capital_-_boa_burkina_faso.pdf') },
  { ticker: 'BOAM', type: 'BONUS', date: '2024-08-28', ratio: 1.5, parity: '1 nouvelle pour 2 anciennes', source: avis('20240816_-_avis_ndeg196_brvmdg_-_augmentation_de_capital_-_boa_mali.pdf') },
  { ticker: 'SAFC', type: 'BONUS', date: '2017-10-16', ratio: 2.5, parity: '3 nouvelles pour 2 anciennes', source: 'Avis BRVM n°192-2017 (augmentation de capital par incorporation, SAFCA)' },
  { ticker: 'CBIBF', type: 'BONUS', date: '2017-09-25', ratio: 128 / 125, parity: '3 nouvelles pour 125 anciennes', source: 'Avis BRVM n°152-2017 (incorporation de primes, CBI BF)' },
  { ticker: 'BOAM', type: 'BONUS', date: '2017-09-22', ratio: 1.5, parity: '1 nouvelle pour 2 anciennes', source: 'Avis BRVM n°165-2017' },
  { ticker: 'BOABF', type: 'BONUS', date: '2017-06-29', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: 'Avis BRVM n°077-2017 ; valeur théorique : n°091-2017' },
  { ticker: 'BOAS', type: 'BONUS', date: '2017-06-29', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: 'Avis BRVM n°078-2017 ; valeur théorique : n°090-2017' },
  { ticker: 'BOAN', type: 'BONUS', date: '2017-06-26', ratio: 1.3, parity: '3 nouvelles pour 10 anciennes', source: 'Avis BRVM n°073-2017' },
  { ticker: 'BOAB', type: 'BONUS', date: '2017-06-23', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: 'Avis BRVM n°071-2017' },
  { ticker: 'BOAC', type: 'BONUS', date: '2017-06-23', ratio: 2, parity: '1 nouvelle pour 1 ancienne', source: 'Avis BRVM n°072-2017' },
  { ticker: 'BOAC', type: 'BONUS', date: '2016-06-10', ratio: 50 / 41, parity: '9 nouvelles pour 41 anciennes', source: 'brvm.org/fr/esv/augmentation-de-capital (incorporation de réserves facultatives)' },
  { ticker: 'BOAN', type: 'BONUS', date: '2016-06-07', ratio: 20 / 19, parity: '1 nouvelle pour 19 anciennes', source: 'brvm.org/fr/esv/augmentation-de-capital (incorporation de primes)' },
];
