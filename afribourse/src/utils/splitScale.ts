// Vue « Brut » du graphique : cours tels que cotés à l'époque, reconstitués à partir des cours
// ajustés (seule série chargée). Avant un fractionnement 10:1, les bougies sont donc dix fois
// plus hautes qu'après : le changement d'échelle se voit au premier coup d'œil.
//
// Les indicateurs, eux, restent calculés sur les cours ajustés (une moyenne mobile ou un RSI
// ne doivent pas « voir » un krach de −90 %), puis les courbes posées sur les cours sont
// ramenées à l'échelle affichée bougie par bougie.

import type { StockSplit } from '../services/stockApi';

type Time = string | number;

interface Bar {
  time: Time;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/** Jour (AAAA-MM-JJ) d'une bougie : date du journalier ou timestamp Unix (secondes) de l'intraday */
function dayOf(time: Time): string {
  return typeof time === 'number' ? new Date(time * 1000).toISOString().slice(0, 10) : String(time).slice(0, 10);
}

/**
 * Multiplicateur cours ajusté → cours brut d'une séance : produit des ratios des opérations
 * dont la date ex est postérieure à la séance (1 si aucune).
 */
export function rawFactorAt(splits: StockSplit[], time: Time): number {
  const day = dayOf(time);
  return splits.reduce((f, s) => (s.ratio > 0 && day < s.ex_date ? f * s.ratio : f), 1);
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Bougies ajustées → bougies brutes (cours × ratio, volume ÷ ratio). Même tableau si aucune opération. */
export function toRawBars<T extends Bar>(bars: T[], splits: StockSplit[]): T[] {
  if (!splits.length || !bars.length) return bars;
  return bars.map(b => {
    const f = rawFactorAt(splits, b.time);
    if (f === 1) return b;
    return {
      ...b,
      open: round2(b.open * f),
      high: round2(b.high * f),
      low: round2(b.low * f),
      close: round2(b.close * f),
      ...(typeof b.volume === 'number' ? { volume: Math.round(b.volume / f) } : {}),
    };
  });
}

/**
 * Multiplicateur par bougie entre la série affichée et la série de calcul des indicateurs
 * (mêmes bougies, même ordre). Calculé sur les clôtures : une bougie hebdomadaire qui
 * contient le fractionnement prend l'échelle de sa clôture, comme la bougie elle-même.
 */
export function displayFactors(display: Bar[], calc: Bar[]): Map<string, number> {
  const out = new Map<string, number>();
  if (display.length !== calc.length) return out;
  for (let i = 0; i < display.length; i++) {
    const d = display[i];
    const c = calc[i];
    if (String(d.time) !== String(c.time)) return new Map();
    const f = c.close > 0 ? d.close / c.close : 1;
    out.set(String(d.time), Math.abs(f - 1) < 1e-6 ? 1 : f);
  }
  return out;
}
