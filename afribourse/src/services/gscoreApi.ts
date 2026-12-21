import { API_BASE_URL, authFetch } from '../config/api';

/** Score SIMBA (ex-classement G) — miroir des types de backend/src/services/gscore/gscore.service.ts. */
export type GLevel = 'très favorable' | 'favorable' | 'neutre' | 'défavorable' | 'très défavorable';

export interface GScoreRow {
  symbol: string;
  name: string;
  sector: string | null;
  price: number;
  note: number;
  level: GLevel;
  /** Absent sans la formule Pro */
  rank?: number;
  universe: number;
  /** PER, PBR, ROE… : servis dans toutes les formules */
  ratios: { pe: number | null; pb: number | null; roe: number | null; netMargin: number | null; dividendYield: number | null; debtToEquity: number | null };
  /** Absents avec la note seule (formule Gratuite) */
  components?: {
    fondamentaux: { percentile: number | null; pillar: number | null; ratios: { pe: number | null; pb: number | null; roe: number | null; netMargin: number | null; dividendYield: number | null; debtToEquity: number | null }; lastYear: number | null };
    valorisation: { percentile: number | null; notes: { dcf: number | null; ddm: number | null; multiples: number | null } };
    resultats: { percentile: number | null; period: string | null; revenueYoY: number | null; netIncomeYoY: number | null; impliedRevenueGrowth: number | null };
    tendance: { percentile: number | null; return6m: number | null };
  };
  reliability?: { lastPublication: string | null; lastPublicationTitle: string | null; daysSincePublication: number | null; missing: string[]; zeroVolumeShare3m: number | null; warnings: string[] };
}

export interface LevelStats { level: GLevel; observations: number; upShare: number; beatMedianShare: number; medianExcess: number; medianReturn: number }
export interface HorizonStats { levels: LevelStats[]; allUpShare: number; rankCorrelation: number; tStat: number; weeks: number }
export interface TrackRecord {
  generatedAt: string;
  method: string;
  sample: { from: string; to: string; stocks: number; rows: number };
  outOfSample: { from: string; note: string; h13: HorizonStats; h26: HorizonStats };
  fullPeriod: { note: string; h13: HorizonStats; h26: HorizonStats };
  name: string;
  byYear: { year: number; rankCorrelation: number; topUpShare: number; bottomUpShare: number; topLevelMedianExcess: number; bottomLevelMedianExcess: number }[];
  comparison: { previousScoreRankCorrelationOutOfSample13w: number };
  example2025: { date: string; top10: string[]; top10Return13w: number; allReturn13w: number; quarterlyPortfolio2025: number; market2025: number; lesson: string };
  limits: string[];
}

/** Ce que la formule du lecteur ouvre : note seule, détail des 4 composantes, ou classement. */
export type ScoreAccess = 'note' | 'detail' | 'ranking';

export interface GScoreBoard { access: ScoreAccess; filters: boolean; asOf: string; universe: number; referenceWindow: { from: string; to: string }; rows: GScoreRow[]; trackRecord: TrackRecord }
export type GScoreOne = { access: ScoreAccess; asOf: string; universe: number; trackRecord: TrackRecord } & ({ available: true; row: GScoreRow } | { available: false });
export interface GLiveTrack { since: string | null; points: { date: string; top10: string[]; top10Return: number | null; allReturn: number | null }[] }

async function get<T>(path: string): Promise<T> {
  const r = await authFetch(`${API_BASE_URL}${path}`);
  if (!r.ok) throw new Error(`Score SIMBA indisponible (${r.status})`);
  return r.json();
}
export const fetchGScoreBoard = () => get<GScoreBoard>('/gscore');
export const fetchGScore = (symbol: string) => get<GScoreOne>(`/gscore/${encodeURIComponent(symbol)}`);
export const fetchGLiveTrack = () => get<GLiveTrack>('/gscore/track/live');

/** Niveaux du Score SIMBA, du plus favorable au moins favorable (mêmes teintes que l'ancien score). */
export const LEVELS: { level: GLevel; range: string; from: number }[] = [
  { level: 'très défavorable', range: '0–19', from: 0 },
  { level: 'défavorable', range: '20–39', from: 20 },
  { level: 'neutre', range: '40–59', from: 40 },
  { level: 'favorable', range: '60–79', from: 60 },
  { level: 'très favorable', range: '80–100', from: 80 }
];
export const LEVEL_STYLE: Record<GLevel, { text: string; chip: string; hex: string; bg: string; fg: string }> = {
  'très favorable': { text: 'text-emerald-800', chip: 'bg-emerald-100 text-emerald-900', hex: '#047857', bg: '#dcfce7', fg: '#14532d' },
  favorable: { text: 'text-emerald-700', chip: 'bg-emerald-50 text-emerald-800', hex: '#059669', bg: '#f0fdf4', fg: '#166534' },
  neutre: { text: 'text-slate-700', chip: 'bg-slate-100 text-slate-700', hex: '#64748B', bg: '#F1F5F9', fg: '#334155' },
  'défavorable': { text: 'text-orange-800', chip: 'bg-orange-50 text-orange-800', hex: '#D86C0B', bg: '#FEF4E8', fg: '#8C430B' },
  'très défavorable': { text: 'text-red-800', chip: 'bg-red-50 text-red-800', hex: '#DC2626', bg: '#fef2f2', fg: '#991b1b' }
};
/** Couleur d'une position 0-100 (barres des composantes), comme les indicateurs de la plateforme. */
export const positionColor = (p: number) => (p >= 60 ? '#059669' : p >= 40 ? '#D86C0B' : '#DC2626');

export const fmtPct = (x: number | null | undefined, signed = true, digits = 1) =>
  x == null || !Number.isFinite(x) ? '—' : `${signed && x >= 0 ? '+' : ''}${(x * 100).toFixed(digits).replace('.', ',')} %`;
export const fmtNum = (x: number | null | undefined, digits = 1) =>
  x == null || !Number.isFinite(x) ? '—' : x.toFixed(digits).replace('.', ',');
