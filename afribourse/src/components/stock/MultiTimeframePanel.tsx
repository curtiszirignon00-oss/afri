// Lecture multi-horizons : synthèse rédigée + une carte par horizon (court, moyen, long terme).
// Logique dans utils/multiTimeframe.ts (testée).
import { useMemo } from 'react';
import {
  TrendingUp, TrendingDown, ArrowRight, AlertTriangle, CornerRightDown, CornerRightUp, Minus, Info,
} from 'lucide-react';
import type { OHLCVData } from '../../types/chart.types';
import {
  HORIZONS, analyzeHorizon, readMultiTimeframe,
  type HorizonAnalysis, type ReadingTone, type Trend, type RsiZone,
} from '../../utils/multiTimeframe';

// ── Mise en forme ─────────────────────────────────────────────────────────────

const fmtPrice = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: v < 100 ? 2 : 0 }).format(v);
const fmtPct = (v: number, signed = true, d = 1) =>
  `${signed && v > 0 ? '+' : v < 0 ? '−' : ''}${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(v))} %`;

const TREND_META: Record<Trend, { label: string; Icon: typeof TrendingUp; light: string; dark: string }> = {
  up: { label: 'Haussière', Icon: TrendingUp, light: 'bg-green-50 text-green-700 ring-green-600/20', dark: 'bg-green-900/30 text-green-300 ring-green-500/30' },
  down: { label: 'Baissière', Icon: TrendingDown, light: 'bg-red-50 text-red-700 ring-red-600/20', dark: 'bg-red-900/30 text-red-300 ring-red-500/30' },
  flat: { label: 'Neutre', Icon: ArrowRight, light: 'bg-slate-100 text-slate-600 ring-slate-400/20', dark: 'bg-slate-700/60 text-slate-300 ring-slate-500/30' },
};

const RSI_LABEL: Record<RsiZone, string> = { overbought: 'Surachat', oversold: 'Survente', neutral: 'Neutre' };

const TONE_META: Record<ReadingTone, { Icon: typeof TrendingUp; accent: string }> = {
  bullish: { Icon: TrendingUp, accent: 'text-green-600' },
  bearish: { Icon: TrendingDown, accent: 'text-red-600' },
  pullback: { Icon: CornerRightDown, accent: 'text-brand-600' },
  rebound: { Icon: CornerRightUp, accent: 'text-brand-600' },
  mixed: { Icon: AlertTriangle, accent: 'text-brand-600' },
  range: { Icon: Minus, accent: 'text-slate-500' },
};

// ── Mini-graphique : clôtures + moyenne de tendance ───────────────────────────

function Sparkline({ a, isDark }: { a: HorizonAnalysis; isDark: boolean }) {
  const { closes, maLine } = a;
  if (closes.length < 2) return <div style={{ height: 72 }} />;
  const values = [...closes, ...maLine.filter((v): v is number => v !== null)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || closes[0] * 0.01 || 1;
  const W = 300, H = 72, px = 2, py = 6;
  const x = (i: number) => px + (i / (closes.length - 1)) * (W - 2 * px);
  const y = (v: number) => py + (1 - (v - min) / range) * (H - 2 * py);
  const line = closes.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const ma = maLine.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(' ');
  const color = a.changePct >= 0 ? '#16a34a' : '#dc2626';
  const gid = `mtf-${a.config.id}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full" style={{ height: 72 }} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`${x(0)},${H} ${line} ${x(closes.length - 1)},${H}`} fill={`url(#${gid})`} />
      {ma && <polyline points={ma} fill="none" stroke={isDark ? '#F6962F' : '#F48418'} strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
      <polyline points={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// ── Carte d'un horizon ────────────────────────────────────────────────────────

function HorizonCard({ a, isDark }: { a: HorizonAnalysis; isDark: boolean }) {
  const t = TREND_META[a.trend];
  const main = isDark ? 'text-slate-100' : 'text-navy-700';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-700' : 'border-navy-700/10';
  const rsiColor = a.rsiZone === 'overbought' ? 'text-red-600' : a.rsiZone === 'oversold' ? 'text-green-600' : main;
  const unit = a.config.id === 'daily' ? 'séances' : a.config.id === 'weekly' ? 'semaines' : 'mois';

  return (
    <article className={`rounded-xl border ${isDark ? 'border-slate-700 bg-slate-800/40' : 'border-navy-700/10 bg-white'} overflow-hidden`}>
      <header className="flex items-start justify-between gap-2 px-3 pt-3">
        <div>
          <p className={`text-[11px] font-bold uppercase tracking-wider ${isDark ? 'text-brand-400' : 'text-brand-700'}`}>{a.config.label} · {a.config.name}</p>
          <p className={`text-xs ${muted}`}>{a.config.windowLabel}</p>
        </div>
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${isDark ? t.dark : t.light}`}>
          <t.Icon className="w-3.5 h-3.5" aria-hidden="true" /> {t.label}
        </span>
      </header>

      <div className="flex items-baseline justify-between px-3 pt-2">
        <span className={`text-lg font-extrabold tabular-nums ${main}`}>{fmtPrice(a.last)} <span className="text-xs font-semibold">FCFA</span></span>
        <span className={`text-sm font-bold tabular-nums ${a.changePct >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmtPct(a.changePct)}</span>
      </div>

      <Sparkline a={a} isDark={isDark} />

      <dl className={`mx-3 mb-3 divide-y ${isDark ? 'divide-slate-700' : 'divide-navy-700/10'} border-t ${line} text-xs`}>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className={muted}>
            <span className="inline-block w-3 border-t-2 border-dashed border-brand-500 align-middle mr-1.5" aria-hidden="true" />
            {a.config.maLabel}
          </dt>
          <dd className={`text-right font-semibold tabular-nums ${main}`}>
            {a.ma !== null ? `${fmtPrice(a.ma)}` : '—'}
            {a.distToMaPct !== null && (
              <span className={`ml-1.5 font-medium ${a.distToMaPct >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                ({fmtPct(a.distToMaPct)})
              </span>
            )}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className={muted}>RSI 14</dt>
          <dd className={`font-semibold tabular-nums ${rsiColor}`}>
            {a.rsi !== null ? `${Math.round(a.rsi)} · ${RSI_LABEL[a.rsiZone]}` : '—'}
          </dd>
        </div>
        <div className="py-2">
          <div className="flex items-center justify-between gap-2">
            <dt className={muted}>Position dans la fourchette</dt>
            <dd className={`font-semibold tabular-nums ${main}`}>{Math.round(a.rangePos * 100)} %</dd>
          </div>
          <div className={`relative mt-1.5 h-1.5 rounded-full ${isDark ? 'bg-slate-700' : 'bg-navy-700/10'}`} aria-hidden="true">
            <div className="absolute inset-y-0 left-0 rounded-full bg-navy-700/30" style={{ width: `${a.rangePos * 100}%` }} />
            <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand-500 shadow" style={{ left: `${a.rangePos * 100}%` }} />
          </div>
          <div className={`mt-1 flex justify-between tabular-nums ${muted}`}>
            <span>+ bas {fmtPrice(a.low)}</span>
            <span>+ haut {fmtPrice(a.high)}</span>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className={muted}>Volatilité annualisée</dt>
          <dd className={`font-semibold tabular-nums ${main}`}>{a.volatility !== null ? fmtPct(a.volatility, false, 0) : '—'}</dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className={muted}>Liquidité</dt>
          <dd className={`font-semibold tabular-nums ${a.liquidity < 50 ? 'text-brand-700' : main}`}>
            {fmtPct(a.liquidity, false, 0)} des {unit}
          </dd>
        </div>
      </dl>
    </article>
  );
}

// ── Panneau ───────────────────────────────────────────────────────────────────

interface MultiTimeframePanelProps {
  data: OHLCVData[];
  theme: 'light' | 'dark';
  /** Ignorer les séances sans échange dans les calculs (même réglage que les indicateurs) */
  skipIdle?: boolean;
}

export default function MultiTimeframePanel({ data, theme, skipIdle = true }: MultiTimeframePanelProps) {
  const isDark = theme === 'dark';
  const analyses = useMemo(
    () => (data && data.length >= 5
      ? HORIZONS.map(h => analyzeHorizon(data, h, skipIdle)).filter((a): a is HorizonAnalysis => a !== null)
      : []),
    [data, skipIdle],
  );
  const reading = useMemo(() => readMultiTimeframe(analyses), [analyses]);
  if (analyses.length === 0 || !reading) return null;

  const tone = TONE_META[reading.tone];
  const main = isDark ? 'text-slate-100' : 'text-navy-700';
  const muted = isDark ? 'text-slate-400' : 'text-slate-600';

  return (
    <section className="space-y-3" aria-label="Lecture multi-horizons">
      {/* Synthèse */}
      <div className={`rounded-xl border p-4 ${isDark ? 'border-slate-700 bg-slate-800/40' : 'border-navy-700/10 bg-navy-50/60'}`}>
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${isDark ? 'bg-slate-700' : 'bg-navy-700'}`}>
            <tone.Icon className={`w-5 h-5 ${isDark ? tone.accent : 'text-brand-400'}`} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className={`text-[11px] font-bold uppercase tracking-wider ${isDark ? 'text-brand-400' : 'text-brand-700'}`}>Lecture multi-horizons</p>
            <h3 className={`text-base font-extrabold ${main}`}>{reading.title}</h3>
            <p className={`mt-1 text-sm ${muted}`}>{reading.text}</p>
            {reading.notes.length > 0 && (
              <ul className={`mt-2 space-y-1 text-sm ${muted}`}>
                {reading.notes.map(n => (
                  <li key={n} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 w-3.5 h-3.5 shrink-0 text-brand-600" aria-hidden="true" />
                    <span>{n}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {/* Alignement des trois horizons en un coup d'œil */}
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Tendance par horizon">
          {analyses.map(a => {
            const t = TREND_META[a.trend];
            return (
              <span key={a.config.id} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${isDark ? t.dark : t.light}`}>
                {a.config.label} <t.Icon className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            );
          })}
        </div>
      </div>

      {/* Une carte par horizon */}
      <div className="grid gap-3 md:grid-cols-3">
        {analyses.map(a => <HorizonCard key={a.config.id} a={a} isDark={isDark} />)}
      </div>

      <details className={`text-xs ${muted}`}>
        <summary className="cursor-pointer inline-flex items-center gap-1.5 font-semibold hover:text-brand-700">
          <Info className="w-3.5 h-3.5" aria-hidden="true" /> Comment cette lecture est calculée
        </summary>
        <ul className="mt-2 ml-5 list-disc space-y-1">
          <li>Tendance haussière : cours au-dessus de sa moyenne de tendance (MM 50 jours, 20 semaines, 12 mois) et moyenne en hausse. Baissière : l'inverse. Sinon neutre.</li>
          <li>RSI 14 calculé sur les bougies de l'horizon : surachat à partir de 70, survente sous 30.</li>
          <li>Position dans la fourchette : 0 % = plus bas de la période, 100 % = plus haut.</li>
          <li>Volatilité : écart-type des rendements, annualisé (250 séances, 52 semaines ou 12 mois par an).</li>
          <li>Liquidité : part des séances (ou semaines, mois) où le titre a réellement été échangé{skipIdle ? ' ; les séances sans échange sont ignorées dans les autres calculs' : ''}.</li>
          <li>Lecture technique automatique, à visée pédagogique : ce n'est pas un conseil d'investissement.</li>
        </ul>
      </details>
    </section>
  );
}
