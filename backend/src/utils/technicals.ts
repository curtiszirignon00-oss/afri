/**
 * Indicateurs techniques simples sur des clôtures quotidiennes (séances réelles, ajustées des
 * fractionnements). Partagés par le screener (/stocks/screener-series) et les alertes multicritères.
 */

/** Moyenne mobile simple des n dernières valeurs, ou null si l'historique est trop court. */
export function smaLast(values: number[], n: number): number | null {
  if (values.length < n || n <= 0) return null;
  let s = 0;
  for (let i = values.length - n; i < values.length; i++) s += values[i];
  return s / n;
}

/** RSI de Wilder sur `period` séances (dernière valeur), ou null si moins de period + 1 clôtures. */
export function rsiLast(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgG = gain / period, avgL = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + Math.max(d, 0)) / period;
    avgL = (avgL * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgL === 0) return avgG === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgG / avgL);
}

export interface Technicals {
  rsi14: number | null;
  ma50: number | null;
  ma200: number | null;
  /** Volume moyen des 20 séances précédant la dernière (référence du « volume inhabituel »). */
  avgVolume20: number | null;
  /** Plus haut / plus bas des 52 semaines AVANT la dernière clôture (pour « nouveau plus haut »). */
  prevHigh52: number | null;
  prevLow52: number | null;
}

/**
 * Indicateurs à partir des clôtures (la dernière = cours actuel) et des volumes alignés.
 * `yearCount` = nombre de clôtures couvrant les 52 dernières semaines (dernière incluse).
 */
export function computeTechnicals(closes: number[], volumes: number[], yearCount: number): Technicals {
  const prevYear = closes.slice(Math.max(0, closes.length - yearCount), closes.length - 1);
  const prevVol = volumes.slice(Math.max(0, volumes.length - 21), volumes.length - 1);
  return {
    rsi14: rsiLast(closes, 14),
    ma50: smaLast(closes, 50),
    ma200: smaLast(closes, 200),
    avgVolume20: prevVol.length >= 10 ? prevVol.reduce((t, v) => t + v, 0) / prevVol.length : null,
    prevHigh52: prevYear.length ? Math.max(...prevYear) : null,
    prevLow52: prevYear.length ? Math.min(...prevYear) : null,
  };
}
