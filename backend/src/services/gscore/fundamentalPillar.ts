/**
 * Pilier fondamental du score de confiance, SANS les notes de valorisation (elles forment une
 * composante distincte du classement G). Copie identique de fundScore() dans
 * afribourse/src/utils/signalScore.ts quand dcfScore / ddmScore / multiplesScore sont absents :
 * le backend ne compile que son propre dossier. Parité vérifiée par
 * afribourse/src/utils/__tests__/gscoreParity.test.ts — modifier les deux ensemble.
 * Module pur (aucun accès base) : importable par les tests du front.
 */
export interface FundamentalInputs {
  peRatio?: number | null;
  pbRatio?: number | null;
  roe?: number | null;           // %
  profitMargin?: number | null;  // %
  dividendYield?: number | null; // %
  debtToEquity?: number | null;
}

function normalizePER(v: number): number {
  if (v <= 0 || v > 80) return 12;
  if (v <= 5)  return 88; if (v <= 8)  return 82; if (v <= 12) return 74;
  if (v <= 15) return 66; if (v <= 20) return 57; if (v <= 25) return 47;
  if (v <= 30) return 38; if (v <= 40) return 28; if (v <= 60) return 18;
  return 12;
}
function normalizePBR(v: number): number {
  if (v <= 0) return 15;
  if (v <= 0.5) return 90; if (v <= 0.8) return 82; if (v <= 1.0) return 75;
  if (v <= 1.5) return 65; if (v <= 2.0) return 54; if (v <= 2.5) return 44;
  if (v <= 3.0) return 35; if (v <= 4.0) return 25;
  return 15;
}
function normalizeROE(v: number): number {
  if (v <= 0)  return 10; if (v <= 4)  return 22; if (v <= 8)  return 35;
  if (v <= 12) return 50; if (v <= 16) return 63; if (v <= 20) return 74;
  if (v <= 25) return 83; if (v <= 30) return 88;
  return 92;
}
function normalizeMargin(v: number): number {
  if (v <= 0)  return 8;  if (v <= 2)  return 20; if (v <= 5)  return 35;
  if (v <= 8)  return 48; if (v <= 12) return 60; if (v <= 15) return 70;
  if (v <= 20) return 78; if (v <= 25) return 84;
  return 90;
}
function normalizeDivYield(v: number): number {
  if (v <= 0) return 28; if (v <= 1)  return 38; if (v <= 2) return 48;
  if (v <= 3) return 56; if (v <= 4)  return 63; if (v <= 5) return 70;
  if (v <= 6) return 77; if (v <= 8)  return 83; if (v <= 10) return 88;
  return 90;
}
function normalizeDebt(v: number): number {
  if (v < 0)    return 5;
  if (v <= 0.2) return 90; if (v <= 0.5) return 80; if (v <= 0.8) return 70;
  if (v <= 1.0) return 60; if (v <= 1.5) return 50; if (v <= 2.0) return 40;
  if (v <= 3.0) return 28; if (v <= 5.0) return 16;
  return 8;
}

const W = { pe: 0.196, roe: 0.154, margin: 0.14, div: 0.105, pb: 0.07, dte: 0.035 };

/** Note sur 100 du pilier fondamental (ratios seuls) ; null sans aucun ratio. */
export function fundamentalPillarScore(inp: FundamentalInputs): number | null {
  const rows: [number, number][] = [];
  if (inp.peRatio != null) rows.push([normalizePER(inp.peRatio), W.pe]);
  if (inp.roe != null) rows.push([normalizeROE(inp.roe), W.roe]);
  if (inp.profitMargin != null) rows.push([normalizeMargin(inp.profitMargin), W.margin]);
  if (inp.dividendYield != null) rows.push([normalizeDivYield(inp.dividendYield), W.div]);
  if (inp.pbRatio != null) rows.push([normalizePBR(inp.pbRatio), W.pb]);
  if (inp.debtToEquity != null) rows.push([normalizeDebt(inp.debtToEquity), W.dte]);
  if (!rows.length) return null;
  const tw = rows.reduce((s, r) => s + r[1], 0);
  return Math.round(rows.reduce((s, r) => s + (r[0] * r[1]) / tw, 0));
}
