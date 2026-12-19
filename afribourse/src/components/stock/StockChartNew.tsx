import type React from 'react';
import { useState, useMemo, useRef, useEffect } from 'react';
import { Loader2, Maximize2, Minimize2, TrendingUp as Indicator, Lock, Share2, Info, LayoutGrid, X , CandlestickChart, AreaChart, LineChart as LineChartIcon, BarChartBig, ChevronDown } from 'lucide-react';
import { useStockChart } from '../../hooks/useStockChart';
import { useIntradayHistory, useStockDividends, useStockPublications } from '../../hooks/useStockDetails';
import { buildPublicationMarkers, describePublication, PUBLICATION_MARKER_COLOR } from '../../utils/publicationMarkers';
import { buildOperationMarkers, describeOperation, operationLabel, OPERATION_MARKER_COLOR } from '../../utils/operationMarkers';
import { reconstructCloseOnlyCandles, isReconstructedBar } from '../../utils/closeOnlyCandles';
import { toRawBars } from '../../utils/splitScale';
import { buildDividendMarkers, describeDividend, DIVIDEND_MARKER_COLORS, type BarDividendInfo } from '../../utils/dividendMarkers';
import { useAuth } from '../../contexts/AuthContext';
import type { ChartType, TimeInterval, OHLCVData, PriceChange } from '../../types/chart.types';
import type { CandleResolution } from '../../utils/chartDataAdapter';
import type { IntradayInterval, StockSplit, ResultPublication } from '../../services/stockApi';
import { applyResolution, RESOLUTION_LABEL } from '../../utils/chartDataAdapter';
import ChartShareModal from './ChartShareModal';
import ChartDrawingToolbar from './ChartDrawingToolbar';
import MultiTimeframePanel from './MultiTimeframePanel';
import IndicatorPicker from './IndicatorPicker';
import IndicatorLegend from './IndicatorLegend';
import IndicatorSettingsDialog from './IndicatorSettingsDialog';
import { INDICATOR_BY_ID, type IndicatorParams } from '../../utils/indicatorRegistry';
import {
  loadIndicatorSettings, saveIndicatorSettings, loadFavorites, saveFavorites,
  loadActiveIndicators, saveActiveIndicators, loadSkipIdle, saveSkipIdle,
} from '../../utils/indicatorPrefs';
import { FIB_EXTENSION_RATIOS, colorForRatio, isFibComposite } from '../../utils/fibonacciTools';
import {
  getToolLabel, getPlacementHint, isTextTool,
  LINE_STYLE_OPTIONS, DEFAULT_DRAWING_STYLE, type DrawingStyle,
} from '../../utils/drawingTools';
import AchievementGlyph from '../common/AchievementGlyph';

interface StockChartProps {
  symbol: string;
  data: OHLCVData[];
  dailyChangePercent?: number; // variation journalière stockée en base, utilisée pour l'intervalle 1J
  onIntervalChange?: (interval: TimeInterval) => void;
  onVariationChange?: (change: PriceChange) => void;
  currentInterval?: TimeInterval;
  isLoading?: boolean;
  theme?: 'light' | 'dark';
  /** Fractionnements du titre : la bascule Ajusté / Brut n'apparaît que s'il y en a */
  splits?: StockSplit[];
  adjusted?: boolean;
  onAdjustedChange?: (adjusted: boolean) => void;
  /** Boutons de la page (Suivre, Alerte, Comparer) placés dans la barre du graphique */
  toolbarActions?: React.ReactNode;
}

// Chaque entrée définit :
//   label          → texte affiché sur le bouton
//   resolution     → granularité de chaque bougie
//   backendPeriod  → période envoyée au backend pour récupérer les données
//   resolutionInfo → texte descriptif affiché dans le badge
type DisplayInterval = '15m' | '1H' | '1D' | '1W' | '1M' | '3M' | '6M' | '1Y';

interface IntervalConfig {
  value: DisplayInterval;
  label: string;
  resolution: CandleResolution;
  backendPeriod: TimeInterval;  // période demandée au backend
  premium?: boolean;
}

const DISPLAY_INTERVALS: IntervalConfig[] = [
  { value: '15m', label: '15m', resolution: 'quarterHour', backendPeriod: '5D', premium: true },
  { value: '1H', label: '1H',  resolution: 'hourly',     backendPeriod: '5D',  premium: true },
  { value: '1D', label: '1J',  resolution: 'daily',      backendPeriod: 'ALL' },
  { value: '1W', label: '5J',  resolution: 'weekly',     backendPeriod: 'ALL' },
  { value: '1M', label: '1M',  resolution: 'monthly',    backendPeriod: 'ALL' },
  { value: '3M', label: '3M',  resolution: 'quarterly',  backendPeriod: 'ALL' },
  { value: '6M', label: '6M',  resolution: 'semiannual', backendPeriod: 'ALL' },
  { value: '1Y', label: '1A',  resolution: 'annual',     backendPeriod: 'ALL' },
];

/**
 * Date de référence (YYYY-MM-DD, UTC) de la variation affichée pour un intervalle.
 * Mêmes règles que le screener et la carte de marché (backend utils/periodPerf) :
 * 1 semaine = 7 jours calendaires (soit 5 séances), sinon n mois civils glissants.
 */
const PERIOD_MONTHS: Partial<Record<DisplayInterval, number>> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 };
function periodReferenceDay(display: DisplayInterval, now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const months = PERIOD_MONTHS[display];
  if (months) d.setUTCMonth(d.getUTCMonth() - months);
  else d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString().slice(0, 10);
}

const CHART_TYPES: { value: ChartType; label: string; icon: typeof CandlestickChart }[] = [
  { value: 'candlestick', label: 'Chandeliers', icon: CandlestickChart },
  { value: 'area', label: 'Aires', icon: AreaChart },
  { value: 'line', label: 'Ligne', icon: LineChartIcon },
  { value: 'bar', label: 'Barres', icon: BarChartBig },
];

interface FibLevel {
  coeff: number;
  color: string;
  opacity: number;
  enabled: boolean;
}

const DEFAULT_FIB_LEVELS: FibLevel[] = [
  { coeff: 0,     color: '#787b86', opacity: 0.25, enabled: true },
  { coeff: 0.236, color: '#f7931e', opacity: 0.25, enabled: true },
  { coeff: 0.382, color: '#e91e63', opacity: 0.25, enabled: true },
  { coeff: 0.5,   color: '#2196f3', opacity: 0.25, enabled: true },
  { coeff: 0.618, color: '#4caf50', opacity: 0.25, enabled: true },
  { coeff: 0.786, color: '#9c27b0', opacity: 0.25, enabled: true },
  { coeff: 1,     color: '#787b86', opacity: 0.25, enabled: true },
];

/** Niveaux de projection : les coefficients > 1 dépassent le mouvement mesuré */
const EXTENSION_FIB_LEVELS: FibLevel[] = FIB_EXTENSION_RATIOS.map(coeff => ({
  coeff, color: colorForRatio(coeff), opacity: 0.25, enabled: true,
}));

// ── Séparation cours / indicateurs ──────────────────────────────────────────
const OSC_RATIO_KEY = 'afb_chart_osc_ratio';
const DEFAULT_OSC_RATIO = 0.28;
const MIN_OSC_PX = 70;     // le RSI reste lisible
const MIN_MAIN_PX = 140;   // les cours aussi
const SPLITTER_PX = 10;

function readOscRatio(): number {
  try {
    const v = Number(window.localStorage.getItem(OSC_RATIO_KEY));
    return v > 0.05 && v < 0.9 ? v : DEFAULT_OSC_RATIO;
  } catch { return DEFAULT_OSC_RATIO; }
}

const fmtPrice = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(v);
const fmtVolume = (v: number) => new Intl.NumberFormat('fr-FR', { notation: v >= 100_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(v);

export default function StockChartNew({
  symbol,
  data,
  dailyChangePercent,
  onIntervalChange,
  onVariationChange,
  isLoading = false,
  theme = 'light',
  splits = [],
  adjusted = true,
  onAdjustedChange,
  toolbarActions,
}: StockChartProps) {
  const { userProfile } = useAuth();
  const isPremium = userProfile?.subscriptionTier && userProfile.subscriptionTier !== 'free';

  // Intervalle d'affichage (résolution des bougies)
  const [selectedDisplay, setSelectedDisplay] = useState<DisplayInterval>('1D');
  const [selectedChartType, setSelectedChartType] = useState<ChartType>('candlestick');
  const [isFullscreen, setIsFullscreen] = useState(false);
  /** Plein écran « maison » quand le navigateur refuse l'API (iPhone, webviews) */
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const fullscreen = isFullscreen || pseudoFullscreen;
  /** Part de la hauteur donnée au panneau d'indicateurs (réglable à la souris ou au doigt) */
  const [oscRatio, setOscRatio] = useState(readOscRatio);
  const [isResizing, setIsResizing] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 639px)').matches);
  /** Hauteur disponible pour le tracé en plein écran */
  const [areaHeight, setAreaHeight] = useState(0);
  const [showIndicators, setShowIndicators] = useState(false);
  // Indicateurs : affichés, réglages, favoris et traitement des séances sans échange,
  // mémorisés dans ce navigateur (voir utils/indicatorPrefs.ts)
  const [activeIndicators, setActiveIndicators] = useState<string[]>(loadActiveIndicators);
  const [indicatorSettings, setIndicatorSettings] = useState<Record<string, IndicatorParams>>(loadIndicatorSettings);
  const [favoriteIndicators, setFavoriteIndicators] = useState<string[]>(loadFavorites);
  const [skipIdleSessions, setSkipIdleSessions] = useState<boolean>(loadSkipIdle);
  /** Indicateur dont la fenêtre de réglages est ouverte */
  const [settingsIndicator, setSettingsIndicator] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [chartScreenshot, setChartScreenshot] = useState<string | null>(null);
  // Barre d'outils de dessin toujours affichée (fixée sur le côté du graphique)
  const showDrawingToolbar = true;
  const [showMultiTF, setShowMultiTF] = useState(false);
  /** Outil en attente de saisie dans une modale (Texte, Bulle, Fibonacci) */
  const [pendingModalTool, setPendingModalTool] = useState<string | null>(null);
  const [showTextModal, setShowTextModal] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [showFibModal, setShowFibModal] = useState(false);
  const [fibLevels, setFibLevels] = useState<FibLevel[]>(() => DEFAULT_FIB_LEVELS);
  const [newFibCoeff, setNewFibCoeff] = useState('');
  const [newFibColor, setNewFibColor] = useState('#ff0000');
  const containerRef = useRef<HTMLDivElement>(null);
  /** Zone du graphique : borne le déplacement de la barre de dessin */
  const chartAreaRef = useRef<HTMLDivElement>(null);
  const plotAreaRef = useRef<HTMLDivElement>(null);

  const activeConfig = DISPLAY_INTERVALS.find(i => i.value === selectedDisplay)!;

  // Bougies intraday — fetch uniquement quand un timeframe intraday (15m / 1H) est actif.
  // On demande toute la rétention disponible : le backend plafonne à 400 jours.
  const intradayInterval: IntradayInterval | null =
    selectedDisplay === '15m' ? '15m' : selectedDisplay === '1H' ? '1h' : null;
  const { data: intradayResp } = useIntradayHistory(
    symbol,
    intradayInterval !== null,
    400,
    intradayInterval ?? '1h',
    adjusted
  );
  const OP_TYPES: Record<string, string> = { SPLIT: 'fractionnement', BONUS: 'attribution gratuite', RIGHTS: 'augmentation de capital (DPS)', REVERSE_SPLIT: 'regroupement' };
  const splitsLabel = splits
    .map(s => {
      const what = s.parity ?? (s.ratio >= 1 ? `1:${+s.ratio.toFixed(3)}` : `${Math.round(1 / s.ratio)}:1`);
      return `${s.type ? `${OP_TYPES[s.type] ?? s.type} ` : ''}${what} le ${s.ex_date.split('-').reverse().join('/')}`;
    })
    .join(' ; ');
  const hasIntraday = intradayInterval !== null && (intradayResp?.data?.length ?? 0) > 0;

  // Période « clôture seule » (avant le vrai OHLC) : ouverture reconstituée avec la clôture
  // de la veille, pour des bougies pleines au lieu de tirets. Affichage seulement.
  // Reconstituée sur les cours AJUSTÉS (`data`) : l'ouverture d'une séance de fractionnement
  // vaut la clôture de la veille à la nouvelle échelle, pas une bougie géante.
  const reconstructed = useMemo(() => reconstructCloseOnlyCandles(data ?? []), [data]);
  // Vue « Brut » : cours tels que cotés (×10 avant un 10:1). Le saut d'échelle se voit sur les bougies.
  const rawView = !adjusted && splits.length > 0;
  const rawDaily = useMemo(
    () => (rawView ? toRawBars(reconstructed.data, splits) : reconstructed.data),
    [rawView, reconstructed, splits],
  );

  // Données agrégées selon la résolution de bougie sélectionnée
  const displayData = useMemo(() => {
    // 1H avec données intraday réelles : bougies horaires (time = timestamp Unix)
    if (hasIntraday && intradayResp) {
      return intradayResp.data.map((c): OHLCVData => ({
        date: new Date(c.time * 1000).toISOString(),
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      }));
    }
    if (!data || data.length === 0) return data;
    return applyResolution(rawDaily, activeConfig.resolution);
  }, [data, rawDaily, activeConfig.resolution, hasIntraday, intradayResp]);
  // Mêmes bougies aux cours ajustés : base de calcul des indicateurs en vue Brut
  const indicatorData = useMemo(() => {
    if (!rawView || hasIntraday || !data?.length) return undefined;
    return applyResolution(reconstructed.data, activeConfig.resolution);
  }, [rawView, hasIntraday, data, reconstructed, activeConfig.resolution]);

  // ── Dividendes : repères A (annonce) et D (détachement), si la case est cochée ──
  const showDividends = activeIndicators.includes('dividends');
  const { data: dividendsResp } = useStockDividends(symbol, showDividends, adjusted);
  /** Calage des repères (dividendes, résultats) selon l'unité de temps affichée */
  const markerMode = hasIntraday ? 'intraday'
    : (['daily', 'hourly', 'quarterHour'] as CandleResolution[]).includes(activeConfig.resolution) ? 'daily'
      : 'aggregated';
  const dividendMarks = useMemo(() => {
    const events = showDividends ? dividendsResp?.dividends ?? [] : [];
    if (events.length === 0 || !displayData?.length) return { markers: [], byBar: new Map<string, BarDividendInfo[]>() };
    return buildDividendMarkers(events, displayData.map(d => d.time), markerMode);
  }, [showDividends, dividendsResp, displayData, markerMode]);

  // ── Résultats : repères R (annuels) et T1 / S1 / T3 / T4, si la case est cochée ──
  const showResults = activeIndicators.includes('results');
  const { data: publicationsResp } = useStockPublications(symbol, showResults);
  const publicationMarks = useMemo(() => {
    const pubs = showResults ? publicationsResp?.publications ?? [] : [];
    if (pubs.length === 0 || !displayData?.length) return { markers: [], byBar: new Map<string, ResultPublication[]>() };
    return buildPublicationMarkers(pubs, displayData.map(d => d.time), markerMode);
  }, [showResults, publicationsResp, displayData, markerMode]);
  // ── Opérations sur titres : toujours visibles, elles expliquent le changement d'échelle ──
  const operationMarks = useMemo(() => {
    if (!splits.length || !displayData?.length) return { markers: [], byBar: new Map<string, StockSplit[]>() };
    return buildOperationMarkers(splits, displayData.map(d => d.time), markerMode);
  }, [splits, displayData, markerMode]);
  /** Trait vertical + étiquette par opération : visible à tout zoom, contrairement aux flèches */
  const eventLines = useMemo(
    () => Array.from(operationMarks.byBar.entries()).map(([time, ops]) => ({
      time: hasIntraday ? Number(time) : time,
      label: ops.map(operationLabel).join(' · '),
      title: ops.map(op => describeOperation(op, adjusted)).join('\n'),
    })),
    [operationMarks, hasIntraday, adjusted],
  );
  // Échelle log automatique quand la vue Brut affiche les deux côtés d'un changement d'échelle
  // (≥ ×1,5) ; l'utilisateur peut la forcer dans un sens ou dans l'autre.
  const [logPref, setLogPref] = useState<boolean | null>(null);
  const autoLog = useMemo(() => {
    if (!rawView || hasIntraday || !displayData?.length) return false;
    const first = String(displayData[0].time).slice(0, 10);
    const last = String(displayData[displayData.length - 1].time).slice(0, 10);
    const jump = splits.reduce((f, s) => (s.ex_date > first && s.ex_date <= last ? f * Math.max(s.ratio, 1 / s.ratio) : f), 1);
    return jump >= 1.5;
  }, [rawView, hasIntraday, displayData, splits]);
  const logScale = logPref ?? autoLog;
  const chartMarkers = useMemo(
    () => [...operationMarks.markers, ...dividendMarks.markers, ...publicationMarks.markers],
    [operationMarks, dividendMarks, publicationMarks],
  );
  /** Prochain détachement annoncé (pas encore de bougie pour le porter) */
  const nextDividend = useMemo(() => {
    if (!showDividends) return null;
    const today = new Date().toISOString().slice(0, 10);
    return (dividendsResp?.dividends ?? []).find(d => d.exDate > today) ?? null;
  }, [showDividends, dividendsResp]);

  // Zoom par défaut : les 300 dernières bougies du timeframe choisi (15 min, 1 h, jour,
  // semaine, mois…). S'il y en a moins, tout l'historique est affiché (fitContent).
  // Évite d'écraser tout l'historique — illisible, surtout après un fractionnement.
  const defaultVisibleBars = 300;

  const effectiveIndicators = useMemo(
    () => activeIndicators.filter(id => !(INDICATOR_BY_ID[id]?.premium && !isPremium)),
    [activeIndicators, isPremium],
  );

  const {
    chartContainerRef, oscillatorContainerRef, hasOscillator, isReady, takeScreenshot, hoverBar, indicatorReadout, eventLineXs,
    drawings, activeTool, continuousMode, setContinuousMode, canUndo,
    selectedDrawing, setSelectedDrawing,
    cancelActiveDrawing, startDrawing, deleteSelectedTools, removeDrawingById,
    clearAllDrawings, undoLastDrawing, getDrawingStyle, applyDrawingStyle,
  } = useStockChart({
    chartType: selectedChartType,
    theme,
    data: displayData,
    indicators: effectiveIndicators,
    indicatorSettings,
    skipIdleSessions,
    defaultVisibleBars,
    isIntraday: hasIntraday,
    symbol,
    // Les raccourcis ne doivent pas se déclencher quand une modale a le focus
    disableShortcuts: showTextModal || showFibModal,
    markers: chartMarkers,
    indicatorData,
    logScale,
    eventLines,
  });

  // Synchroniser l'état isFullscreen avec le vrai état du navigateur
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Gestion du plein écran : API du navigateur, sinon (iPhone, webviews) le graphique
  // couvre simplement la fenêtre.
  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (pseudoFullscreen) { setPseudoFullscreen(false); return; }
    if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
    if (typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => setPseudoFullscreen(true));
    } else {
      setPseudoFullscreen(true);
    }
  };

  // Plein écran maison : page figée derrière, Échap pour sortir
  useEffect(() => {
    if (!pseudoFullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPseudoFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [pseudoFullscreen]);

  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 639px)');
    if (!mq) return;
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // En plein écran, la zone de tracé prend toute la hauteur restante : on la mesure
  useEffect(() => {
    const el = chartAreaRef.current;
    if (!fullscreen || !el) return;
    const measure = () => setAreaHeight(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen]);

  // ── Hauteurs : cours + séparateur + indicateurs ───────────────────────────
  const totalHeight = fullscreen && areaHeight > 0
    ? areaHeight
    : isMobile ? (hasOscillator ? 470 : 380) : (hasOscillator ? 650 : 500);
  const oscHeight = hasOscillator
    ? Math.round(Math.min(Math.max(totalHeight * oscRatio, MIN_OSC_PX), totalHeight - MIN_MAIN_PX - SPLITTER_PX))
    : 0;
  const mainHeight = hasOscillator ? totalHeight - oscHeight - SPLITTER_PX : totalHeight;

  /** Glisser la séparation (souris, doigt ou stylet) */
  const startSplitDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startOsc = oscHeight;
    let ratio = oscRatio;
    setIsResizing(true);
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(Math.max(startOsc - (ev.clientY - startY), MIN_OSC_PX), totalHeight - MIN_MAIN_PX - SPLITTER_PX);
      ratio = next / totalHeight;
      setOscRatio(ratio);
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setIsResizing(false);
      try { window.localStorage.setItem(OSC_RATIO_KEY, String(ratio)); } catch { /* stockage indisponible */ }
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  /** Clavier sur la séparation : flèches haut/bas, Entrée pour revenir au réglage par défaut */
  const onSplitKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 0.04;
    let next: number | null = null;
    if (e.key === 'ArrowUp') next = oscRatio + step;
    else if (e.key === 'ArrowDown') next = oscRatio - step;
    else if (e.key === 'Enter' || e.key === 'Home') next = DEFAULT_OSC_RATIO;
    if (next === null) return;
    e.preventDefault();
    const clamped = Math.min(Math.max(next, 0.1), 0.75);
    setOscRatio(clamped);
    try { window.localStorage.setItem(OSC_RATIO_KEY, String(clamped)); } catch { /* stockage indisponible */ }
  };

  const resetSplit = () => {
    setOscRatio(DEFAULT_OSC_RATIO);
    try { window.localStorage.removeItem(OSC_RATIO_KEY); } catch { /* stockage indisponible */ }
  };

  // ── Légende OHLC : bougie survolée, sinon la dernière ─────────────────────
  const legend = useMemo(() => {
    if (!displayData || displayData.length === 0) return null;
    const bar = hoverBar ?? displayData[displayData.length - 1];
    const idx = hoverBar ? displayData.findIndex(d => String(d.time) === String(hoverBar.time)) : displayData.length - 1;
    // Variation calculée sur les cours ajustés : en vue Brut, la séance du fractionnement affiche
    // sa vraie performance (+7 %), pas −50 %
    const base = indicatorData?.length === displayData.length ? indicatorData : displayData;
    const prev = idx > 0 ? base[idx - 1] : null;
    const change = prev && prev.close && base[idx] ? (base[idx].close / prev.close - 1) * 100 : null;
    const dividends = dividendMarks.byBar.get(String(bar.time)) ?? [];
    const publications = publicationMarks.byBar.get(String(bar.time)) ?? [];
    const operations = operationMarks.byBar.get(String(bar.time)) ?? [];
    // Bougie de la période « clôture seule » : ouverture (et donc haut / bas) reconstituée
    const rebuilt = !hasIntraday && isReconstructedBar(bar.time, displayData[idx + 1]?.time, reconstructed.zones);
    return { bar, change, dividends, publications, operations, rebuilt };
  }, [hoverBar, displayData, indicatorData, dividendMarks, publicationMarks, operationMarks, hasIntraday, reconstructed.zones]);

  // Toggle indicateur
  const toggleIndicator = (indicator: string) => {
    setActiveIndicators(prev => {
      const next = prev.includes(indicator) ? prev.filter(i => i !== indicator) : [...prev, indicator];
      saveActiveIndicators(next);
      return next;
    });
  };
  const toggleFavoriteIndicator = (id: string) => {
    setFavoriteIndicators(prev => {
      const next = prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id];
      saveFavorites(next);
      return next;
    });
  };
  const updateIndicatorSettings = (id: string, params: IndicatorParams) => {
    setIndicatorSettings(prev => {
      const next = { ...prev, [id]: params };
      saveIndicatorSettings(next);
      return next;
    });
  };
  const toggleSkipIdleSessions = () => {
    setSkipIdleSessions(prev => { saveSkipIdle(!prev); return !prev; });
  };

  // Calculer la variation sur la période sélectionnée
  const periodChange = useMemo((): PriceChange => {
    if (!data || data.length < 2) {
      return { value: 0, percent: 0, isPositive: true };
    }

    let firstPrice: number;
    let lastPrice: number;

    if (selectedDisplay === '1D' || selectedDisplay === '1H' || selectedDisplay === '15m') {
      // Pour 1J : utiliser directement daily_change_percent stocké en base
      if (dailyChangePercent !== undefined) {
        const last = data[data.length - 1].close;
        const pct  = dailyChangePercent;
        // Écart en FCFA avec la veille : le % se rapporte au cours de la veille, pas au cours du jour
        const val  = pct > -100 ? last - last / (1 + pct / 100) : 0;
        return { value: val, percent: pct, isPositive: pct >= 0 };
      }
      // Fallback si non fourni
      firstPrice = data[data.length - 2].close;
      lastPrice  = data[data.length - 1].close;
    } else {
      // Base = dernière clôture connue À la date de référence (incluse). Prendre la
      // première bougie de la fenêtre ferait perdre le mouvement de la première séance
      // quand la date de référence tombe un week-end ou un jour férié.
      const refDay = periodReferenceDay(selectedDisplay);
      let base = data[0];
      for (const bar of data) {
        if (String(bar.time) <= refDay) base = bar; else break;
      }
      firstPrice = base.close;
      lastPrice  = data[data.length - 1].close;
    }

    const change = lastPrice - firstPrice;
    const changePercent = firstPrice !== 0 ? (change / firstPrice) * 100 : 0;
    return { value: change, percent: changePercent, isPositive: change >= 0 };
  }, [data, selectedDisplay, dailyChangePercent]);

  // Remonter la variation calculée vers le parent.
  // On stocke le callback dans un ref pour éviter que son changement de référence
  // (fonction inline recréée à chaque render parent) ne déclenche une boucle de renders.
  const onVariationChangeRef = useRef(onVariationChange);
  useEffect(() => { onVariationChangeRef.current = onVariationChange; });

  useEffect(() => {
    onVariationChangeRef.current?.(periodChange);
  }, [periodChange]); // Ne dépend PAS de onVariationChange pour briser la boucle

  // Un timeframe intraday sélectionné mais aucun snapshot collecté : fallback sur
  // des bougies journalières → le label doit rester honnête
  const isIntradayResolution =
    activeConfig.resolution === 'quarterHour' || activeConfig.resolution === 'hourly';

  const handleDisplayIntervalChange = (display: DisplayInterval) => {
    // Sortir du mode dessin avant de changer de timeframe
    cancelActiveDrawing();
    setPendingModalTool(null);
    const config = DISPLAY_INTERVALS.find(i => i.value === display)!;
    setSelectedDisplay(display);
    // Notifier le parent du backend period à fetcher
    if (onIntervalChange) {
      onIntervalChange(config.backendPeriod);
    }
  };

  const handleChartTypeChange = (chartType: ChartType) => {
    // Sortir du mode dessin avant de changer de type (évite le blocage)
    cancelActiveDrawing();
    setPendingModalTool(null);
    setSelectedChartType(chartType);
  };

  const handleShare = async () => {
    const screenshot = await takeScreenshot(symbol);
    setChartScreenshot(screenshot);
    setShowShareModal(true);
  };

  const handleDrawingToolSelect = (toolType: string) => {
    if (toolType === 'cursor') {
      cancelActiveDrawing();
      setPendingModalTool(null);
      return;
    }
    if (toolType === 'Text' || toolType === 'Callout') {
      setPendingModalTool(toolType);
      setTextInput('');
      setShowTextModal(true);
      return;
    }
    // Retracement et extension passent par la modale de niveaux
    if (toolType === 'FibRetracement' || toolType === 'FibExtension') {
      setPendingModalTool(toolType);
      setFibLevels(toolType === 'FibExtension' ? EXTENSION_FIB_LEVELS : DEFAULT_FIB_LEVELS);
      setShowFibModal(true);
      return;
    }
    // Éventail, zones temporelles et arcs : niveaux fixes, pose directe
    if (isFibComposite(toolType)) {
      setPendingModalTool(null);
      startDrawing(toolType);
      return;
    }
    setPendingModalTool(null);
    startDrawing(toolType);
  };

  const handleTextConfirm = () => {
    if (!textInput.trim()) return;
    // pendingModalTool peut être 'Text' ou 'Callout' (même flux de saisie)
    startDrawing(pendingModalTool ?? 'Text', textInput.trim());
    setPendingModalTool(null);
    setShowTextModal(false);
  };

  const handleFibConfirm = () => {
    const activeLevels = fibLevels.filter(l => l.enabled);
    startDrawing('FibRetracement', undefined, activeLevels);
    setPendingModalTool(null);
    setShowFibModal(false);
  };

  // ── Panneau de propriétés (ouvert au double-clic sur un tracé) ────────────
  const [drawingStyle, setDrawingStyle] = useState<DrawingStyle>(DEFAULT_DRAWING_STYLE);

  useEffect(() => {
    if (!selectedDrawing) return;
    const current = getDrawingStyle(selectedDrawing.id);
    if (current) setDrawingStyle(current);
  }, [selectedDrawing]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateDrawingStyle = (patch: Partial<DrawingStyle>) => {
    if (!selectedDrawing) return;
    const next = { ...drawingStyle, ...patch };
    setDrawingStyle(next);
    applyDrawingStyle(selectedDrawing.id, next);
  };

  const addFibLevel = () => {
    const coeff = parseFloat(newFibCoeff);
    if (isNaN(coeff) || coeff < 0 || coeff > 4.236) return;
    if (fibLevels.some(l => l.coeff === coeff)) return;
    setFibLevels(prev => [...prev, { coeff, color: newFibColor, opacity: 0.25, enabled: true }].sort((a, b) => a.coeff - b.coeff));
    setNewFibCoeff('');
  };

  // Formatter pour afficher les prix

  // Thème clair : posé sur la page (pas de carte) ; thème sombre inchangé
  const containerClasses = theme === 'dark'
    ? 'bg-navy-900 border-slate-700 rounded-xl shadow-sm border p-4 md:p-6'
    : 'bg-slate-50';

  const textClasses = theme === 'dark'
    ? 'text-slate-100'
    : 'text-navy-900';

  const mutedTextClasses = theme === 'dark'
    ? 'text-slate-400'
    : 'text-slate-500';


  // Pas d'early return pour isLoading : chartContainerRef doit toujours être dans le DOM
  // pour que useEffect([], []) puisse initialiser le chart correctement.

  return (
    <div
      ref={containerRef}
      className={`${containerClasses} ${fullscreen ? 'fixed inset-0 z-[60] flex flex-col rounded-none p-2 sm:p-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] overflow-hidden' : ''}`}
      style={fullscreen && theme !== 'dark' ? { background: '#F8FAFC' } : undefined}
    >
      {/* ── Barre unique : unité de temps · type · indicateurs · Multi-TF · partager · actions de la page ── */}
      <div className={`relative ${fullscreen ? 'mb-2 shrink-0' : 'mb-3'}`}>
        {fullscreen && (
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className={`text-base sm:text-lg font-extrabold ${textClasses}`}>{symbol}</p>
            {pseudoFullscreen && (
              <button
                type="button"
                onClick={toggleFullscreen}
                className="h-8 px-3 rounded-md flex items-center gap-1.5 text-[13px] font-semibold text-navy-700 bg-navy-700/[0.06]"
              >
                <Minimize2 className="w-4 h-4" aria-hidden="true" /> Quitter
              </button>
            )}
          </div>
        )}
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide border-y border-navy-700/10 py-1.5" role="toolbar" aria-label="Options du graphique">
          {/* Unité de temps */}
          <div className="flex items-center shrink-0" role="group" aria-label="Unité de temps">
            {DISPLAY_INTERVALS.map((interval) => {
              const isLocked = !!interval.premium && !isPremium;
              const isActive = selectedDisplay === interval.value;
              return (
                <button
                  key={interval.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => { if (!isLocked) handleDisplayIntervalChange(interval.value); }}
                  className={`h-8 px-2.5 rounded-md text-[13px] font-semibold transition-colors flex items-center gap-1 ${
                    isLocked ? 'text-slate-300 cursor-not-allowed'
                      : isActive ? 'bg-navy-700/[0.08] text-navy-700'
                        : 'text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.04]'
                  }`}
                  title={isLocked ? 'Disponible avec un abonnement Premium' : RESOLUTION_LABEL[interval.resolution]}
                >
                  {interval.label}
                  {isLocked && <Lock className="w-2.5 h-2.5" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {isIntradayResolution && !hasIntraday && (
            <span className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-brand-50 text-brand-800" title="Pas encore de bougies intraday : affichage des données journalières">
              <Info className="w-3 h-3" aria-hidden="true" /> Journalier
            </span>
          )}

          <span className="mx-1 h-5 w-px bg-navy-700/10 shrink-0" aria-hidden="true" />

          {/* Type de graphique */}
          <div className="flex items-center shrink-0" role="group" aria-label="Type de graphique">
            {CHART_TYPES.map((type) => {
              const Icon = type.icon;
              const isActive = selectedChartType === type.value;
              return (
                <button
                  key={type.value}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={type.label}
                  title={type.label}
                  onClick={() => handleChartTypeChange(type.value)}
                  className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
                    isActive ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.04]'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </button>
              );
            })}
          </div>

          {splits.length > 0 && onAdjustedChange && (
            <>
              <span className="mx-1 h-5 w-px bg-navy-700/10 shrink-0" aria-hidden="true" />
              <div
                className="flex items-center shrink-0"
                role="group"
                aria-label="Cours ajustés ou bruts"
                title={`Opérations sur titres : ${splitsLabel}. Brut : cours tels que cotés à l'époque (le fractionnement se voit sur les bougies ; indicateurs et variations restent calculés sur les cours ajustés). Ajusté : cours antérieurs ramenés à la base actuelle.`}
              >
                {([false, true] as const).map(value => (
                  <button
                    key={String(value)}
                    type="button"
                    aria-pressed={adjusted === value}
                    onClick={() => onAdjustedChange(value)}
                    className={`h-8 px-2.5 rounded-md text-[13px] font-semibold transition-colors ${
                      adjusted === value ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-500 hover:text-navy-700'
                    }`}
                  >
                    {value ? 'Ajusté' : 'Brut'}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={logScale}
                  onClick={() => setLogPref(!logScale)}
                  title={`Échelle logarithmique : une même variation en % occupe la même hauteur, avant comme après un fractionnement.${logPref === null ? ' Activée automatiquement en vue Brut quand un fractionnement est affiché.' : ''}`}
                  className={`ml-0.5 h-8 px-2 rounded-md text-[13px] font-semibold transition-colors ${
                    logScale ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-500 hover:text-navy-700'
                  }`}
                >
                  Log
                </button>
              </div>
            </>
          )}

          <span className="mx-1 h-5 w-px bg-navy-700/10 shrink-0" aria-hidden="true" />

          {/* Outils d'analyse */}
          <button
            type="button"
            onClick={() => setShowIndicators(!showIndicators)}
            aria-expanded={showIndicators}
            className={`shrink-0 h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold transition-colors ${
              showIndicators ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04]'
            }`}
            title="Indicateurs techniques"
          >
            <Indicator className="w-4 h-4" aria-hidden="true" />
            Indicateurs
            {effectiveIndicators.length > 0 && <span className="rounded-full bg-brand-500 px-1.5 text-[10px] font-bold text-navy-900">{effectiveIndicators.length}</span>}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showIndicators ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setShowMultiTF(!showMultiTF)}
            aria-pressed={showMultiTF}
            className={`shrink-0 h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold transition-colors ${
              showMultiTF ? 'bg-navy-700/[0.08] text-navy-700' : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04]'
            }`}
            title="Vue multi-timeframe 1J / 1S / 1M"
          >
            <LayoutGrid className="w-4 h-4" aria-hidden="true" /> Multi-TF
          </button>
          <button
            type="button"
            onClick={handleShare}
            disabled={!isReady || data.length === 0}
            className="shrink-0 h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04] transition-colors disabled:opacity-40"
            title="Partager le graphique"
          >
            <Share2 className="w-4 h-4" aria-hidden="true" /> Partager
          </button>

          {toolbarActions && (
            <>
              <span className="mx-1 h-5 w-px bg-navy-700/10 shrink-0" aria-hidden="true" />
              <div className="flex items-center gap-1 shrink-0">{toolbarActions}</div>
            </>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            className="ml-auto shrink-0 w-8 h-8 rounded-md flex items-center justify-center text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.04] transition-colors"
            title={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}
            aria-label={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>

        {/* Menu Indicateurs techniques : recherche, favoris, catégories */}
        {showIndicators && (
          <IndicatorPicker
            active={effectiveIndicators}
            favorites={favoriteIndicators}
            isPremium={!!isPremium}
            skipIdle={skipIdleSessions}
            onToggle={toggleIndicator}
            onToggleFavorite={toggleFavoriteIndicator}
            onToggleSkipIdle={toggleSkipIdleSessions}
            onOpenSettings={setSettingsIndicator}
            onClose={() => setShowIndicators(false)}
          />
        )}
      </div>

      {/* Panneau multi-timeframe */}
      {showMultiTF && data.length > 0 && (
        <div className={`px-1 pb-3 ${fullscreen ? 'shrink-0 max-h-[35%] overflow-y-auto' : ''}`}>
          <MultiTimeframePanel data={reconstructed.data} theme={theme} skipIdle={skipIdleSessions} />
        </div>
      )}

      {/* Graphique — chartContainerRef TOUJOURS dans le DOM pour que le chart
          soit initialisé une seule fois et que ses listeners restent valides.
          Ce conteneur borne aussi le déplacement de la barre de dessin. */}
      <div className={`relative flex items-start gap-1.5 ${fullscreen ? 'flex-1 min-h-0 overflow-hidden' : ''}`} ref={chartAreaRef}>
        {/* Barre d'outils de dessin — fixée sur le côté gauche du graphique */}
        {showDrawingToolbar && isReady && data.length > 0 && (
          <ChartDrawingToolbar
            onToolSelect={handleDrawingToolSelect}
            onDeleteSelected={deleteSelectedTools}
            onClearAll={clearAllDrawings}
            onUndo={undoLastDrawing}
            canUndo={canUndo}
            drawings={drawings}
            onRemoveDrawing={removeDrawingById}
            continuousMode={continuousMode}
            onToggleContinuous={() => setContinuousMode(v => !v)}
            activeTool={activeTool ?? pendingModalTool}
            theme={theme}
            boundsRef={plotAreaRef}
          />
        )}

        {/* Zone de tracé : sa hauteur (graphique + oscillateur) borne la barre d'outils */}
        <div className="relative flex-1 min-w-0" ref={plotAreaRef}>
        <div
          ref={chartContainerRef}
          className="w-full"
          style={{
            height: mainHeight,
            backgroundColor: theme === 'dark' ? '#1f2937' : '#F9FAFB'
          }}
        />

        {/* Opérations sur titres : trait pointillé à la frontière + étiquette, à tout niveau de zoom */}
        {isReady && eventLineXs.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-[5]" style={{ height: mainHeight }} aria-hidden="true">
            {eventLineXs.map(l => (
              <div key={String(l.time)} className="absolute top-0" style={{ left: l.x, bottom: hasOscillator ? 2 : 28 /* axe du temps, masqué sous un oscillateur */ }}>
                <div
                  className={`absolute inset-y-0 left-0 border-l border-dashed ${theme === 'dark' ? 'border-slate-400/70' : 'border-slate-600/60'}`}
                />
                <span
                  title={l.title}
                  className="pointer-events-auto absolute bottom-1 left-0 -translate-x-1/2 whitespace-nowrap rounded bg-slate-700 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm"
                >
                  ▼ {l.label}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Légende OHLC — bougie survolée, sinon la dernière — puis légende des indicateurs */}
        {legend && data.length > 0 && isReady && (
          <div className="pointer-events-none absolute left-2 top-1.5 z-10 flex flex-col items-start gap-1" style={{ maxWidth: 'calc(100% - 90px)' }}>
          <div
            className={`flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 rounded px-1.5 py-0.5 text-[11px] sm:text-xs tabular-nums ${
              theme === 'dark' ? 'bg-slate-800/70 text-slate-300' : 'bg-white/70 text-slate-600'
            }`}
            aria-hidden="true"
          >
            {([['O', legend.bar.open], ['H', legend.bar.high], ['B', legend.bar.low], ['C', legend.bar.close]] as const).map(([k, v]) => (
              <span key={k}>
                <span className="text-slate-400">{k}{legend.rebuilt && k !== 'C' ? '≈' : ''}</span>{' '}
                <span className={`font-semibold ${legend.bar.close >= legend.bar.open ? 'text-emerald-700' : 'text-red-600'}`}>{fmtPrice(v)}</span>
              </span>
            ))}
            {legend.change !== null && (
              <span className={`font-semibold ${legend.change >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {legend.change >= 0 ? '+' : ''}{legend.change.toFixed(2)} %
              </span>
            )}
            {legend.rebuilt && (
              <span className="text-slate-400" title="Avant cette période, la source ne publie que le cours de clôture : l'ouverture est la clôture de la séance précédente, le haut et le bas sont l'ouverture et la clôture.">
                ouverture = clôture de la veille
              </span>
            )}
            {legend.bar.volume > 0 && (
              <span className="hidden sm:inline"><span className="text-slate-400">Vol</span> {fmtVolume(legend.bar.volume)}</span>
            )}
            {/* Dividendes portés par la bougie survolée (repères A / D) */}
            {legend.dividends.map((info, i) => (
              <span key={i} className={`basis-full flex items-start gap-1.5 font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>
                <span
                  className="mt-[1px] inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ background: DIVIDEND_MARKER_COLORS[info.kind] }}
                >
                  {info.kind === 'announce' ? 'A' : 'D'}
                </span>
                <span className="whitespace-normal">{describeDividend(info)}</span>
              </span>
            ))}
            {/* Publications de résultats portées par la bougie survolée */}
            {/* Opérations sur titres portées par la bougie survolée */}
            {legend.operations.map((op, i) => (
              <span key={`op-${i}`} className={`basis-full flex items-start gap-1.5 font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>
                <span
                  className="mt-[1px] inline-flex h-3.5 shrink-0 items-center justify-center rounded-sm px-1 text-[9px] font-bold text-white whitespace-nowrap"
                  style={{ background: OPERATION_MARKER_COLOR }}
                >
                  {operationLabel(op)}
                </span>
                <span className="whitespace-normal">{describeOperation(op, adjusted)}</span>
              </span>
            ))}
            {legend.publications.map((p, i) => (
              <span key={`pub-${i}`} className={`basis-full flex items-start gap-1.5 font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>
                <span
                  className="mt-[1px] inline-flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-sm px-0.5 text-[9px] font-bold text-white"
                  style={{ background: PUBLICATION_MARKER_COLOR }}
                >
                  {p.label}
                </span>
                <span className="whitespace-normal">{describePublication(p)}</span>
              </span>
            ))}
          </div>
          <IndicatorLegend
            active={effectiveIndicators}
            values={indicatorReadout}
            settings={indicatorSettings}
            theme={theme}
            onOpenSettings={setSettingsIndicator}
            onRemove={toggleIndicator}
          />
          </div>
        )}

        {/* Séparation réglable cours / indicateurs (souris, doigt, clavier ; double-clic = défaut) */}
        {hasOscillator && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Hauteur du panneau d'indicateurs"
            aria-valuenow={Math.round(oscRatio * 100)}
            aria-valuemin={10}
            aria-valuemax={75}
            tabIndex={0}
            onPointerDown={startSplitDrag}
            onDoubleClick={resetSplit}
            onKeyDown={onSplitKey}
            title="Glisser pour agrandir ou réduire les indicateurs (double-clic : taille par défaut)"
            className="group relative flex cursor-row-resize select-none items-center justify-center outline-none"
            style={{ height: SPLITTER_PX, touchAction: 'none' }}
          >
            {/* Zone tactile élargie sans décaler la mise en page */}
            <span className="absolute inset-x-0 -top-2 -bottom-2" aria-hidden="true" />
            <span className={`h-px w-full ${theme === 'dark' ? 'bg-slate-600' : 'bg-navy-700/15'}`} aria-hidden="true" />
            <span
              className={`absolute h-1.5 w-10 rounded-full transition-colors ${
                isResizing ? 'bg-brand-500' : theme === 'dark' ? 'bg-slate-500 group-hover:bg-brand-400 group-focus-visible:bg-brand-400' : 'bg-navy-700/25 group-hover:bg-brand-500 group-focus-visible:bg-brand-500'
              }`}
              aria-hidden="true"
            />
          </div>
        )}

        {/* Panneau oscillateur — toujours dans le DOM, réduit à 0 quand inactif.
            Les outils de dessin s'y posent aussi : le premier clic choisit le panneau. */}
        <div style={{ height: oscHeight, overflow: 'hidden', transition: isResizing ? 'none' : 'height 0.2s ease' }}>
          <div
            ref={oscillatorContainerRef}
            className="w-full"
            style={{
              height: Math.max(oscHeight, 1),
              backgroundColor: theme === 'dark' ? '#1f2937' : '#F9FAFB',
            }}
          />
        </div>
        </div>

        {/* Consigne de placement pendant qu'un outil est armé */}
        {showDrawingToolbar && activeTool && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-navy-700 text-white text-xs shadow-lg">
              <span className="font-semibold">{getToolLabel(activeTool)}</span>
              <span className="opacity-90 hidden sm:inline">{getPlacementHint(activeTool)}</span>
              <span className="opacity-70 border-l border-white/30 pl-2">Échap pour annuler</span>
            </div>
          </div>
        )}

        {/* Propriétés du tracé double-cliqué */}
        {selectedDrawing && (
          <div className="absolute right-2 top-2 z-20 w-56 rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-slate-100">
              <span className="text-xs font-semibold text-navy-900 truncate">
                {getToolLabel(selectedDrawing.toolType)}
              </span>
              <button
                onClick={() => setSelectedDrawing(null)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                title="Fermer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-3 space-y-3">
              <label className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-600">Couleur</span>
                <input
                  type="color"
                  value={drawingStyle.color}
                  onChange={(e) => updateDrawingStyle({ color: e.target.value })}
                  className="w-8 h-7 rounded cursor-pointer border border-slate-200 p-0.5"
                />
              </label>

              <label className="block">
                <span className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>{isTextTool(selectedDrawing.toolType) ? 'Taille du texte' : 'Épaisseur'}</span>
                  <span className="font-mono text-slate-400">{drawingStyle.width}</span>
                </span>
                <input
                  type="range"
                  min={isTextTool(selectedDrawing.toolType) ? 8 : 1}
                  max={isTextTool(selectedDrawing.toolType) ? 32 : 6}
                  step={1}
                  value={drawingStyle.width}
                  onChange={(e) => updateDrawingStyle({ width: parseInt(e.target.value, 10) })}
                  className="w-full accent-navy-700"
                />
              </label>

              {!isTextTool(selectedDrawing.toolType) && (
                <label className="block">
                  <span className="block text-xs text-slate-600 mb-1">Style de trait</span>
                  <select
                    value={drawingStyle.lineStyle}
                    onChange={(e) => updateDrawingStyle({ lineStyle: parseInt(e.target.value, 10) })}
                    className="w-full border border-slate-200 rounded px-2 py-1 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-400"
                  >
                    {LINE_STYLE_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>
              )}

              <button
                onClick={() => removeDrawingById(selectedDrawing.id)}
                className="w-full px-2 py-1.5 text-xs font-medium rounded bg-red-50 text-red-600 hover:bg-red-100 transition-colors"
              >
                Supprimer ce tracé
              </button>
            </div>
          </div>
        )}

        {/* Overlay : loading ou absence de données */}
        {(isLoading || !isReady || data.length === 0) && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center"
            style={{ background: theme === 'dark' ? 'rgba(31,41,55,0.85)' : 'rgba(255,255,255,0.85)' }}
          >
            {isLoading || !isReady ? (
              <Loader2 className={`w-10 h-10 animate-spin ${theme === 'dark' ? 'text-navy-500' : 'text-navy-700'}`} />
            ) : (
              <>
                <svg className={`w-16 h-16 mb-4 ${mutedTextClasses}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
                <p className={`text-sm ${mutedTextClasses}`}>Aucune donnée d'historique disponible pour cette période</p>
              </>
            )}
          </div>
        )}
      </div>

      {/* Dividendes : signification des repères et prochain détachement annoncé */}
      {showDividends && (
        <div className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${mutedTextClasses} ${fullscreen ? 'shrink-0' : ''}`}>
          {(['announce', 'ex'] as const).map(kind => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span
                className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                style={{ background: DIVIDEND_MARKER_COLORS[kind] }}
                aria-hidden="true"
              >
                {kind === 'announce' ? 'A' : 'D'}
              </span>
              {kind === 'announce' ? 'Annonce du dividende (avis BRVM)' : 'Détachement (première séance sans le dividende)'}
            </span>
          ))}
          {nextDividend && (
            <span className={`font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-navy-700'}`}>
              Prochain détachement le {nextDividend.exDate.split('-').reverse().join('/')}
              {nextDividend.amount != null && ` · ${fmtPrice(nextDividend.amount)} FCFA net`}
            </span>
          )}
          {dividendsResp && dividendsResp.dividends.length === 0 && <span>Aucun dividende versé depuis 2016 pour ce titre.</span>}
        </div>
      )}

      {/* Résultats : signification des repères et dernière publication */}
      {showResults && (
        <div className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${mutedTextClasses} ${fullscreen ? 'shrink-0' : ''}`}>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-sm px-0.5 text-[9px] font-bold text-white"
              style={{ background: PUBLICATION_MARKER_COLOR }}
              aria-hidden="true"
            >
              R
            </span>
            Résultats annuels · T1, S1, T3, T4 : résultats trimestriels et semestriels (date de publication sur brvm.org)
          </span>
          {(() => {
            const pubs = publicationsResp?.publications ?? [];
            const last = pubs[pubs.length - 1];
            return last ? (
              <a
                href={last.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`font-medium underline-offset-2 hover:underline ${theme === 'dark' ? 'text-slate-200' : 'text-navy-700'}`}
              >
                Dernière publication : {last.periodLabel}, le {last.publishedAt.split('-').reverse().join('/')}
              </a>
            ) : null;
          })()}
          {publicationsResp && publicationsResp.publications.length === 0 && <span>Aucune publication de résultats trouvée pour ce titre.</span>}
        </div>
      )}

      {/* Légende */}
      <div className={`mt-4 text-xs ${mutedTextClasses} flex flex-wrap gap-4 justify-center ${fullscreen ? 'hidden' : ''}`}>
        <div className="flex items-center space-x-1">
          <div className="w-3 h-3 bg-green-500 rounded"></div>
          <span>Hausse</span>
        </div>
        <div className="flex items-center space-x-1">
          <div className="w-3 h-3 bg-red-500 rounded"></div>
          <span>Baisse</span>
        </div>
        <div className="flex items-center space-x-1">
          <span><AchievementGlyph icon="📊" className="w-[1em] h-[1em] inline-block" /></span>
          <span>Indicateurs</span>
        </div>
      </div>

      {/* Modal de partage du graphique */}
      <ChartShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        symbol={symbol}
        dataUrl={chartScreenshot}
        periodLabel={activeConfig.label}
        changePercent={periodChange.percent}
        changeValue={periodChange.value}
      />

      {/* Modal de saisie pour l'outil Texte */}
      {settingsIndicator && (
        <IndicatorSettingsDialog
          indicatorId={settingsIndicator}
          saved={indicatorSettings[settingsIndicator]}
          onChange={params => updateIndicatorSettings(settingsIndicator, params)}
          onClose={() => setSettingsIndicator(null)}
        />
      )}

      {showTextModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
          onClick={() => { setShowTextModal(false); setPendingModalTool(null); }}
        >
          <div
            className="bg-white rounded-xl shadow-xl p-5 w-80 max-w-[90vw]"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-sm font-semibold text-navy-900 mb-3">Ajouter une annotation</h4>
            <input
              autoFocus
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleTextConfirm();
                else if (e.key === 'Escape') { setShowTextModal(false); setPendingModalTool(null); }
              }}
              placeholder="Votre texte..."
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-400 mb-3"
            />
            <p className="text-xs text-slate-400 mb-3">Cliquez sur le graphique pour placer l'annotation.</p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => { setShowTextModal(false); setPendingModalTool(null); }}
                className="px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={handleTextConfirm}
                disabled={!textInput.trim()}
                className="px-3 py-1.5 text-sm bg-navy-700 text-white rounded-lg hover:bg-navy-700 transition-colors disabled:opacity-40"
              >
                Placer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de configuration Fibonacci */}
      {showFibModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
          onClick={() => { setShowFibModal(false); setPendingModalTool(null); }}
        >
          <div
            className="bg-white rounded-xl shadow-xl p-5 w-96 max-w-[95vw] max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-sm font-semibold text-navy-900">
                {pendingModalTool === 'FibExtension' ? 'Niveaux d’extension' : 'Niveaux de retracement'}
              </h4>
              <div className="flex items-center gap-1">
                {/* Bascule entre les deux jeux de niveaux sans fermer la modale */}
                <button
                  onClick={() => { setPendingModalTool('FibRetracement'); setFibLevels(DEFAULT_FIB_LEVELS); }}
                  className={`px-2 py-0.5 text-xs rounded transition-colors ${
                    pendingModalTool !== 'FibExtension'
                      ? 'bg-navy-50 text-navy-700'
                      : 'text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  Retracement
                </button>
                <button
                  onClick={() => { setPendingModalTool('FibExtension'); setFibLevels(EXTENSION_FIB_LEVELS); }}
                  className={`px-2 py-0.5 text-xs rounded transition-colors ${
                    pendingModalTool === 'FibExtension'
                      ? 'bg-navy-50 text-navy-700'
                      : 'text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  Extension
                </button>
              </div>
            </div>

            {/* Liste des niveaux */}
            <div className="overflow-y-auto flex-1 space-y-1.5 mb-4 pr-1">
              {fibLevels.map((level, idx) => (
                <div key={level.coeff} className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 hover:bg-slate-100 transition-colors">
                  <input
                    type="checkbox"
                    checked={level.enabled}
                    onChange={(e) => setFibLevels(prev => prev.map((l, i) => i === idx ? { ...l, enabled: e.target.checked } : l))}
                    className="w-3.5 h-3.5 accent-navy-700 flex-shrink-0"
                  />
                  <input
                    type="color"
                    value={level.color}
                    onChange={(e) => setFibLevels(prev => prev.map((l, i) => i === idx ? { ...l, color: e.target.value } : l))}
                    className="w-6 h-6 rounded cursor-pointer border-0 p-0 flex-shrink-0"
                    title="Couleur du niveau"
                  />
                  <span className={`text-xs font-mono flex-1 ${level.enabled ? 'text-navy-900' : 'text-slate-400'}`}>
                    {(level.coeff * 100).toFixed(1)}%
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={level.opacity}
                    onChange={(e) => setFibLevels(prev => prev.map((l, i) => i === idx ? { ...l, opacity: parseFloat(e.target.value) } : l))}
                    className="w-16 flex-shrink-0"
                    title={`Opacité : ${Math.round(level.opacity * 100)}%`}
                  />
                  <button
                    onClick={() => setFibLevels(prev => prev.filter((_, i) => i !== idx))}
                    className="text-slate-300 hover:text-red-500 transition-colors text-xs flex-shrink-0"
                    title="Supprimer ce niveau"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            {/* Ajouter un niveau personnalisé */}
            <div className="border-t border-slate-100 pt-3 mb-4">
              <p className="text-xs text-slate-500 mb-2">Ajouter un niveau personnalisé (0 – 4.236)</p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={newFibCoeff}
                  onChange={(e) => setNewFibCoeff(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addFibLevel()}
                  placeholder="ex: 1.618"
                  step="0.001"
                  min="0"
                  max="4.236"
                  className="flex-1 border border-slate-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-400"
                />
                <input
                  type="color"
                  value={newFibColor}
                  onChange={(e) => setNewFibColor(e.target.value)}
                  className="w-8 h-8 rounded cursor-pointer border border-slate-300 p-0.5 flex-shrink-0"
                />
                <button
                  onClick={addFibLevel}
                  disabled={!newFibCoeff || isNaN(parseFloat(newFibCoeff))}
                  className="px-3 py-1.5 text-xs bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-40"
                >
                  + Ajouter
                </button>
              </div>
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => { setShowFibModal(false); setPendingModalTool(null); }}
                className="px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={handleFibConfirm}
                disabled={!fibLevels.some(l => l.enabled)}
                className="px-3 py-1.5 text-sm bg-navy-700 text-white rounded-lg hover:bg-navy-700 transition-colors disabled:opacity-40"
              >
                Tracer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
