import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  CandlestickSeriesPartialOptions,
  LineSeriesPartialOptions,
  AreaSeriesPartialOptions,
  HistogramSeriesPartialOptions,
  ColorType,
  CrosshairMode,
  PriceScaleMode,
} from 'lightweight-charts-line-tools';
import type {
  ChartType,
  OHLCVData,
  CandlestickData,
  LineData,
  AreaData,
  HistogramData,
  ChartColors,
} from '../types/chart.types';
import {
  loadSavedDrawings, saveDrawings, buildStyleOptions, readDrawingStyle,
  parseSnapshot, stringifySnapshot, EMPTY_SNAPSHOT,
  type DrawingStyle, type FibGroupData,
} from '../utils/drawingTools';
import {
  colorForRatio, FIB_EXTENSION_RATIOS,
  type FibPoint, type FibConverters,
} from '../utils/fibonacciTools';
import {
  buildCompositeChildren, isComposite, anchorToolFor, anchorOptionsFor,
  type CompositeType, type CompositeBar,
} from '../utils/compositeTools';
import { ARROW_MARKS } from '../utils/drawingTools';
import {
  INDICATOR_BY_ID, OSCILLATOR_IDS, resolveParams, computeIndicator, type IndicatorParams,
} from '../utils/indicatorRegistry';
import { displayFactors } from '../utils/splitScale';

interface UseStockChartProps {
  chartType: ChartType;
  theme: 'light' | 'dark';
  data: OHLCVData[];
  indicators?: string[]; // Liste des indicateurs actifs
  /** Réglages de l'utilisateur par indicateur (périodes, seuils…) ; absents = valeurs par défaut */
  indicatorSettings?: Record<string, IndicatorParams>;
  /** Ignorer les séances sans échange dans les calculs (réalité d'un marché peu liquide) */
  skipIdleSessions?: boolean;
  /** Nombre de bougies visibles par défaut à l'ouverture (undefined = fitContent).
   *  L'utilisateur peut toujours scroller/dézoomer pour voir tout l'historique. */
  defaultVisibleBars?: number;
  /** Vrai quand les données sont intraday (time = timestamp Unix en secondes) :
   *  affiche l'heure sur l'axe du temps. */
  isIntraday?: boolean;
  /** Symbole affiché : isole et persiste les tracés par action */
  symbol?: string;
  /** Désactive les raccourcis clavier (quand une modale a le focus) */
  disableShortcuts?: boolean;
  /** Repères posés sur la série principale (dividendes : A = annonce, D = détachement).
   *  `time` doit être exactement celui d'une bougie affichée. */
  markers?: ChartMarker[];
  /** Vue « Brut » : mêmes bougies que `data`, mais aux cours ajustés. Les indicateurs sont
   *  calculés dessus (pas de faux krach au fractionnement) ; les courbes du panneau des cours
   *  sont ensuite ramenées à l'échelle de `data` bougie par bougie. */
  indicatorData?: OHLCVData[];
  /** Échelle des prix logarithmique (vue Brut à cheval sur un fractionnement) */
  logScale?: boolean;
  /** Traits verticaux posés AVANT la bougie `time` (opérations sur titres). Contrairement aux
   *  repères de la librairie, ils restent visibles quel que soit le zoom. */
  eventLines?: ChartEventLine[];
}

/** Trait vertical à la frontière entre la bougie `time` et la précédente */
export interface ChartEventLine {
  time: string | number;
  label: string;
  title?: string;
}

/** Position à l'écran d'un trait vertical (x en px depuis le bord gauche du tracé) */
export interface ChartEventLineX extends ChartEventLine {
  x: number;
}

/** Repère sur une bougie (sous-ensemble de SeriesMarker de lightweight-charts) */
export interface ChartMarker {
  time: string | number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'circle' | 'square' | 'arrowUp' | 'arrowDown';
  color: string;
  text?: string;
  id?: string;
}

/** Tracé finalisé présent sur le graphique */
export interface DrawingInfo {
  id: string;
  toolType: string;
  /** Panneau du tracé : graphique des cours ou panneau d'indicateurs */
  pane?: 'main' | 'osc';
}

// Couleurs AfriBourse (constante hors du hook)
const CHART_COLORS: ChartColors = {
  upColor: '#059669', // vert hausse (assez profond pour le fond clair)
  downColor: '#DC2626', // rouge baisse
  wickUpColor: '#059669',
  wickDownColor: '#DC2626',
  borderUpColor: '#059669',
  borderDownColor: '#DC2626',
};

export const useStockChart = ({
  chartType, theme, data, indicators, defaultVisibleBars, isIntraday, symbol, disableShortcuts, markers,
  indicatorSettings, skipIdleSessions = true, indicatorData, logScale = false, eventLines,
}: UseStockChartProps) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const oscillatorContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const oscillatorChartRef = useRef<IChartApi | null>(null);
  const syncingRef = useRef(false);
  /** Jusqu'à cet instant, le panneau inférieur ne pilote pas les cours (séries tout juste recréées) */
  const oscSyncMutedUntilRef = useRef(0);
  const seriesRef = useRef<ISeriesApi<any> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  // Indicateurs du panneau inférieur : voir le registre (pane: 'osc')
  const hasOscillator = !!(indicators?.some(id => OSCILLATOR_IDS.includes(id)));
  /** Jeu d'oscillateurs affiché (« rsi+mfi »), '' si le panneau est vide */
  const oscKeyOf = (ids?: string[]) => OSCILLATOR_IDS.filter(id => ids?.includes(id)).join('+');
  /** Jeu dont les tracés sont actuellement posés sur le panneau d'indicateurs */
  const oscKeyRef = useRef('');
  /** Tracés des jeux d'oscillateurs non affichés (JSON exportLineTools par jeu) */
  const oscStoreRef = useRef<Record<string, string>>({});

  /** Séries affichées par indicateur (id → panneau, séries par sortie, lignes de niveau) */
  const renderedIndicatorsRef = useRef<Map<string, {
    pane: 'price' | 'osc' | 'volume';
    series: Map<string, ISeriesApi<any>>;
    priceLines: any[];
    /** Valeurs calculées par sortie, indexées par date : lues par la légende */
    values: Map<string, Map<string, number>>;
  }>>(new Map());
  /** Incrémenté après chaque calcul : la légende relit alors les valeurs */
  const [indicatorVersion, setIndicatorVersion] = useState(0);
  /**
   * Plage de la bande du premier oscillateur. Avec plusieurs oscillateurs empilés, l'axe de droite
   * ne gradue que cette bande (sinon il afficherait des valeurs fausses en face des autres).
   */
  const oscAxisRangeRef = useRef<{ min: number; max: number } | null>(null);
  const formatOscPrice = (price: number) => {
    const r = oscAxisRangeRef.current;
    if (r && (price < r.min || price > r.max)) return '';
    return price.toFixed(2);
  };

  const [isReady, setIsReady] = useState(false);

  // ── Zoom par défaut ────────────────────────────────────────────────────────
  /** Vrai une fois le zoom initial appliqué (premier passage largeur 0 → >0) */
  const hasInitialZoomRef = useRef(false);

  /**
   * Affiche les `defaultVisibleBars` dernières bougies (mèches lisibles) au lieu
   * d'écraser tout l'historique avec fitContent. Le chart oscillateur suit via
   * la synchronisation des échelles de temps déjà en place.
   */
  const applyDefaultZoom = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const len = data.length;
    if (defaultVisibleBars && len > defaultVisibleBars) {
      // +2 : petite marge à droite de la dernière bougie
      chart.timeScale().setVisibleLogicalRange({ from: len - defaultVisibleBars, to: len + 2 });
    } else {
      chart.timeScale().fitContent();
      oscillatorChartRef.current?.timeScale().fitContent();
    }
  };
  // Version ref pour les callbacks créés une seule fois (ResizeObserver, fullscreen)
  const applyDefaultZoomRef = useRef(applyDefaultZoom);
  applyDefaultZoomRef.current = applyDefaultZoom;

  // ── Suivi des tracés (API publique uniquement) ────────────────────────────
  /** IDs des tracés terminés : tout ce qui n'y figure pas est un tracé interrompu */
  const finishedIdsRef = useRef<Set<string>>(new Set());
  /** Tracés finalisés, pour la liste et le compteur affichés dans la barre d'outils */
  const [drawings, setDrawings] = useState<DrawingInfo[]>([]);
  /** Outil actuellement armé (en attente de clics), null = curseur */
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  /** Version stable de pruneUnfinished pour les écouteurs DOM posés une fois */
  const pruneUnfinishedRef = useRef<(only?: 'main' | 'osc') => void>(() => {});
  /** Mode continu : réarme le même outil après chaque tracé terminé */
  const [continuousMode, setContinuousMode] = useState(false);
  const continuousModeRef = useRef(continuousMode);
  continuousModeRef.current = continuousMode;
  /** Dernier tracé double-cliqué → ouvre le panneau de propriétés */
  const [selectedDrawing, setSelectedDrawing] = useState<DrawingInfo | null>(null);
  /** Options du dernier outil armé, pour pouvoir le réarmer en mode continu */
  const lastToolRef = useRef<{ toolType: string; textValue?: string; fibLevels?: unknown } | null>(null);
  /** Composites Fibonacci : idAncre → { type, idsEnfants } */
  const fibGroupsRef = useRef<Map<string, FibGroupData>>(new Map());
  /** Composite en attente de son ancre (l'utilisateur est en train de la poser) */
  const pendingCompositeRef = useRef<CompositeType | null>(null);
  /** Pile d'états (JSON exportLineTools) pour l'annulation */
  const historyRef = useRef<string[]>([stringifySnapshot(EMPTY_SNAPSHOT)]);
  const [canUndo, setCanUndo] = useState(false);

  // Utiliser une clé pour détecter les vrais changements de données
  // La 1re clôture distingue aussi la vue Brut de la vue Ajusté (mêmes bougies, autre échelle)
  const dataKey = data.length > 0
    ? `${data.length}-${data[0]?.time}-${data[data.length - 1]?.time}-${data[0]?.close}`
    : 'empty';
  const prevDataKeyRef = useRef<string>('');
  const prevChartTypeRef = useRef<ChartType>(chartType);

  // Convertir les données OHLCV en format approprié selon le type de graphique
  const convertData = () => {
    if (!data || data.length === 0) return [];

    switch (chartType) {
      case 'candlestick':
        return data.map((d): CandlestickData => ({
          time: d.time,
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
        }));
      case 'line':
        return data.map((d): LineData => ({
          time: d.time,
          value: d.close,
        }));
      case 'area':
        return data.map((d): AreaData => ({
          time: d.time,
          value: d.close,
        }));
      case 'bar':
        return data.map((d): CandlestickData => ({
          time: d.time,
          open: d.open,
          high: d.high,
          low: d.low,
          close: d.close,
        }));
      default:
        return [];
    }
  };

  // Convertir les données de volume
  const convertVolumeData = (): HistogramData[] => {
    if (!data || data.length === 0) return [];

    return data.map((d, index) => ({
      time: d.time,
      value: d.volume,
      color:
        index > 0 && d.close >= data[index - 1].close
          ? CHART_COLORS.upColor + '40' // 40 = opacité 25%
          : CHART_COLORS.downColor + '40',
    }));
  };

  // Configuration du graphique
  const getChartOptions = () => {
    const isDark = theme === 'dark';
    return {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#1f2937' : '#F9FAFB' }, // clair = fond de la page
        textColor: isDark ? '#9ca3af' : '#64748B',
        fontFamily: 'Inter, system-ui, sans-serif',
      },
      grid: {
        // Clair : pas de lignes verticales, repères horizontaux très discrets
        vertLines: {
          color: isDark ? '#374151' : 'rgba(11,55,92,0)',
          style: 1,
        },
        horzLines: {
          color: isDark ? '#374151' : 'rgba(11,55,92,0.06)',
          style: 1,
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          width: 1 as const,
          color: isDark ? '#6b7280' : 'rgba(11,55,92,0.45)',
          style: 3 as const,
          labelBackgroundColor: isDark ? '#374151' : '#0B375C',
        },
        horzLine: {
          width: 1 as const,
          color: isDark ? '#6b7280' : 'rgba(11,55,92,0.45)',
          style: 3 as const,
          labelBackgroundColor: isDark ? '#374151' : '#0B375C',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#374151' : 'rgba(11,55,92,0.12)',
        // Le volume occupe le dernier cinquième : les bougies s'arrêtent au-dessus
        scaleMargins: {
          top: 0.08,
          bottom: 0.22,
        },
      },
      timeScale: {
        borderColor: isDark ? '#374151' : 'rgba(11,55,92,0.12)',
        rightOffset: 4, // un peu d'air après la dernière bougie
        timeVisible: !!isIntraday, // heure affichée uniquement pour les bougies intraday
        secondsVisible: false,
        // Empêche les bougies intraday de s'écraser en traits d'un pixel quand
        // on dézoome sur plusieurs séances
        minBarSpacing: isIntraday ? 2 : 0.5,
        tickMarkFormatter: (time: { year: number; month: number; day: number } | number, tickMarkType: number) => {
          // time est un number (timestamp Unix s) pour l'intraday,
          // sinon un BusinessDay {year, month, day} (dates YYYY-MM-DD)
          const d = typeof time === 'number'
            ? new Date(time * 1000)
            : new Date(Date.UTC(time.year, time.month - 1, time.day));
          // Les horaires BRVM sont en GMT (siège à Abidjan) : on force UTC pour
          // que l'axe affiche l'heure de la séance et non celle du visiteur
          switch (tickMarkType) {
            case 0: // Year
              return String(d.getUTCFullYear());
            case 1: // Month
              return d.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
            case 2: // DayOfMonth
              return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', timeZone: 'UTC' });
            default: // Time / TimeWithSeconds (intraday)
              return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
          }
        },
      },
      localization: {
        locale: 'fr-FR',
        priceFormatter: (price: number) => {
          return new Intl.NumberFormat('fr-FR', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }).format(price) + ' FCFA';
        },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    };
  };

  // Configuration des séries selon le type
  const getSeriesOptions = ():
    | CandlestickSeriesPartialOptions
    | LineSeriesPartialOptions
    | AreaSeriesPartialOptions => {
    switch (chartType) {
      case 'candlestick':
      case 'bar':
        return {
          upColor: CHART_COLORS.upColor,
          downColor: CHART_COLORS.downColor,
          wickUpColor: CHART_COLORS.wickUpColor,
          wickDownColor: CHART_COLORS.wickDownColor,
          borderUpColor: CHART_COLORS.borderUpColor,
          borderDownColor: CHART_COLORS.borderDownColor,
          borderVisible: true,
        } as CandlestickSeriesPartialOptions;
      case 'line':
        return {
          color: CHART_COLORS.upColor,
          lineWidth: 2,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: 6,
          lastValueVisible: true,
          priceLineVisible: true,
        } as LineSeriesPartialOptions;
      case 'area':
        return {
          topColor: CHART_COLORS.upColor + '40',
          bottomColor: CHART_COLORS.upColor + '00',
          lineColor: CHART_COLORS.upColor,
          lineWidth: 2,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: 6,
          lastValueVisible: true,
          priceLineVisible: true,
        } as AreaSeriesPartialOptions;
      default:
        return {};
    }
  };

  // Initialisation du graphique (uniquement à la première création)
  useEffect(() => {
    if (!chartContainerRef.current) {
      console.log('useStockChart: chartContainerRef not ready');
      return;
    }

    console.log('useStockChart: Initializing chart');

    // Créer le graphique
    const chart = createChart(chartContainerRef.current, {
      ...getChartOptions(),
      width: chartContainerRef.current.clientWidth,
      height: chartContainerRef.current.clientHeight || 500,
    });

    chartRef.current = chart;
    console.log('useStockChart: Chart created');

    // Graphique oscillateur (panneau séparé en dessous)
    if (oscillatorContainerRef.current) {
      const isDark = theme === 'dark';
      const oscOpts = getChartOptions();
      const oscChart = createChart(oscillatorContainerRef.current, {
        ...oscOpts,
        width: chartContainerRef.current.clientWidth,
        height: oscillatorContainerRef.current.clientHeight || 150,
        localization: {
          locale: 'fr-FR',
          priceFormatter: formatOscPrice,
        },
        rightPriceScale: {
          borderColor: isDark ? '#374151' : '#e2e8f0',
          scaleMargins: { top: 0.1, bottom: 0.1 },
        },
        timeScale: {
          ...oscOpts.timeScale,
          visible: true,
        },
      });
      oscillatorChartRef.current = oscChart;

      // Synchronisation bidirectionnelle des échelles de temps
      chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (syncingRef.current || !range) return;
        syncingRef.current = true;
        oscChart.timeScale().setVisibleLogicalRange(range);
        syncingRef.current = false;
      });
      oscChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        // Après une création de séries, la première plage du panneau est sa vue par défaut :
        // elle ne doit pas déplacer le graphique des cours
        if (syncingRef.current || !range || performance.now() < oscSyncMutedUntilRef.current) return;
        syncingRef.current = true;
        chart.timeScale().setVisibleLogicalRange(range);
        syncingRef.current = false;
      });
    }

    // ResizeObserver : couvre le premier rendu (clientWidth peut être 0) + tous les redimensionnements
    // Largeur ET hauteur suivent leur conteneur : la hauteur change en plein écran et
    // quand l'utilisateur déplace la séparation entre les cours et les indicateurs.
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        const height = Math.floor(entry.contentRect.height);
        if (entry.target === chartContainerRef.current && chartRef.current) {
          if (width > 0) {
            chartRef.current.applyOptions(height > 0 ? { width, height } : { width });
            oscillatorChartRef.current?.applyOptions({ width });
            // Zoom par défaut uniquement au premier passage largeur 0 → >0.
            // Les resizes suivants préservent le zoom/scroll de l'utilisateur.
            if (!hasInitialZoomRef.current) {
              hasInitialZoomRef.current = true;
              applyDefaultZoomRef.current();
            }
          }
        } else if (entry.target === oscillatorContainerRef.current && oscillatorChartRef.current) {
          if (width > 0 && height > 0) oscillatorChartRef.current.applyOptions({ width, height });
        }
      }
    });

    if (chartContainerRef.current) {
      resizeObserver.observe(chartContainerRef.current);
    }
    if (oscillatorContainerRef.current) {
      resizeObserver.observe(oscillatorContainerRef.current);
    }

    // Plein écran : petit délai pour laisser le DOM se stabiliser
    const handleFullscreenChange = () => {
      setTimeout(() => {
        if (chartContainerRef.current && chartRef.current) {
          const w = chartContainerRef.current.clientWidth;
          chartRef.current.applyOptions({ width: w });
          oscillatorChartRef.current?.applyOptions({ width: w });
          // Changement volontaire de vue → réappliquer le zoom par défaut
          applyDefaultZoomRef.current();
        }
      }, 100);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    setIsReady(true);
    console.log('useStockChart: Chart ready');

    // Cleanup
    return () => {
      resizeObserver.disconnect();
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      if (oscillatorChartRef.current) {
        oscillatorChartRef.current.remove();
        oscillatorChartRef.current = null;
      }
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
        seriesRef.current = null;
        volumeSeriesRef.current = null;
      }
      setIsReady(false);
    };
  }, []); // Ne se réinitialise jamais

  // Mise à jour du type de graphique ET des données
  useEffect(() => {
    console.log('useStockChart: Effect triggered', {
      isReady,
      hasChart: !!chartRef.current,
      dataLength: data.length,
      dataKey,
      prevDataKey: prevDataKeyRef.current
    });

    if (!isReady || !chartRef.current) {
      console.log('useStockChart: Skipping - chart not ready');
      return;
    }

    // Ignorer les données vides - garder le graphique précédent
    if (data.length === 0) {
      console.log('useStockChart: Skipping - empty data, keeping previous chart');
      return;
    }

    // Ne rien faire si ni le type ni les données n'ont changé
    const chartTypeChanged = prevChartTypeRef.current !== chartType;
    const dataChanged = prevDataKeyRef.current !== dataKey;

    if (!chartTypeChanged && !dataChanged) {
      console.log('useStockChart: Skipping - no changes detected');
      return;
    }

    console.log('useStockChart: Updating chart', {
      chartTypeChanged,
      dataChanged,
      type: chartType,
      dataLength: data.length,
      firstDate: data[0]?.date,
      lastDate: data[data.length - 1]?.date
    });

    try {
      const chartApi = chartRef.current as any;

      // Créer/recréer la série si le type a changé OU si elle n'existe pas encore (premier rendu)
      if (chartTypeChanged || !seriesRef.current) {
        // ── Type de graphique changé ou série absente : sortir du mode dessin ──
        cancelActiveDrawing();

        // ── Exporter et retirer temporairement les line tools avant de supprimer les séries ──
        // Raison : quand removeSeries() retire la série principale, les line tools deviennent
        // dataSources[0], faisant planter _internal_minMove() → "unexpected base" dans le RAF.
        const savedLineTools: string | undefined = chartApi.exportLineTools?.();
        const hasLineTools = savedLineTools && savedLineTools !== '[]';
        if (hasLineTools) {
          chartApi.removeAllLineTools?.();
        }

        // ── Recréer la série principale ──
        if (seriesRef.current) {
          chartRef.current.removeSeries(seriesRef.current);
          seriesRef.current = null;
        }
        if (volumeSeriesRef.current) {
          chartRef.current.removeSeries(volumeSeriesRef.current);
          volumeSeriesRef.current = null;
        }
        // Supprimer les indicateurs du graphique PRINCIPAL (recréés par l'effet indicateurs,
        // qui dépend du type de graphique). Les oscillateurs sont sur l'autre graphique.
        for (const [id, r] of Array.from(renderedIndicatorsRef.current.entries())) {
          if (r.pane === 'osc') continue;
          r.series.forEach(sr => { try { chartRef.current?.removeSeries(sr); } catch { /* déjà retirée */ } });
          renderedIndicatorsRef.current.delete(id);
        }

        let mainSeries: ISeriesApi<any>;
        switch (chartType) {
          case 'candlestick':
            mainSeries = chartApi.addCandlestickSeries(getSeriesOptions() as CandlestickSeriesPartialOptions);
            break;
          case 'bar':
            mainSeries = chartApi.addBarSeries(getSeriesOptions() as CandlestickSeriesPartialOptions);
            break;
          case 'line':
            mainSeries = chartApi.addLineSeries(getSeriesOptions() as LineSeriesPartialOptions);
            break;
          case 'area':
            mainSeries = chartApi.addAreaSeries(getSeriesOptions() as AreaSeriesPartialOptions);
            break;
          default:
            mainSeries = chartApi.addCandlestickSeries(getSeriesOptions() as CandlestickSeriesPartialOptions);
        }
        seriesRef.current = mainSeries;
        mainSeries.setData(convertData() as any);

        // ── Réimporter les line tools une fois la nouvelle série en place ──
        if (hasLineTools) {
          chartApi.importLineTools?.(savedLineTools);
          // Les ids sont conservés à l'import : resynchroniser la liste affichée
          markAllFinished();
          refreshDrawings();
        }

      } else {
        // ── Seules les données ont changé (changement de timeframe) ──
        // Sortir du mode dessin pour libérer le chart avant setData
        cancelActiveDrawing();
        // On met à jour les données SANS supprimer la série existante
        // → les line tools (dessins) finalisés sont préservés
        if (seriesRef.current) {
          seriesRef.current.setData(convertData() as any);
        }

        // Mettre à jour le volume en place
        if (volumeSeriesRef.current) {
          volumeSeriesRef.current.setData(convertVolumeData() as any);
        }

        // Les indicateurs sont recalculés par leur propre effet (dépend de dataKey)
      }

      // Zoom par défaut après mise à jour des données (65 dernières bougies en 1J
      // au lieu d'écraser tout l'historique — mèches et corps lisibles)
      requestAnimationFrame(() => {
        applyDefaultZoomRef.current();
      });

      prevChartTypeRef.current = chartType;
      prevDataKeyRef.current = dataKey;
    } catch (error) {
      console.error('useStockChart: Error updating chart:', error);
    }
  }, [chartType, dataKey, isReady]);

  // Repères (dividendes) : la série principale est recréée à chaque changement de type et
  // reçoit de nouvelles données au changement d'unité de temps → on les repose à chaque fois.
  // Déclaré APRÈS l'effet des données : il s'exécute donc sur la série à jour.
  const markersKey = JSON.stringify(markers ?? []);
  useEffect(() => {
    const series = seriesRef.current as any;
    if (!isReady || !series?.setMarkers) return;
    try {
      // La librairie exige un tableau trié par temps croissant
      const sorted = [...(markers ?? [])].sort((a, b) =>
        typeof a.time === 'number' && typeof b.time === 'number'
          ? a.time - b.time
          : String(a.time).localeCompare(String(b.time)));
      series.setMarkers(sorted);
    } catch (e) {
      console.warn('[markers]', e);
    }
  }, [markersKey, isReady, chartType, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Échelle logarithmique : de part et d'autre d'un fractionnement 10:1, une hausse de 10 %
  // occupe la même hauteur à 95 000 qu'à 9 500 — les cours d'après ne sont plus écrasés.
  useEffect(() => {
    if (!isReady || !chartRef.current) return;
    try {
      chartRef.current.priceScale('right').applyOptions({
        mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      });
    } catch (e) {
      console.warn('[échelle]', e);
    }
  }, [logScale, isReady]);

  // Traits verticaux des opérations sur titres : position recalculée à chaque défilement / zoom
  const [eventLineXs, setEventLineXs] = useState<ChartEventLineX[]>([]);
  const eventLinesKey = JSON.stringify(eventLines ?? []);
  useEffect(() => {
    const chart = chartRef.current;
    if (!isReady || !chart || !eventLines?.length || !data.length) {
      setEventLineXs([]);
      return;
    }
    const indexOf = new Map(data.map((d, i) => [String(d.time), i]));
    let frame = 0;
    const update = () => {
      frame = 0;
      const ts = chart.timeScale() as any;
      const width: number = ts.width?.() ?? chartContainerRef.current?.clientWidth ?? 0;
      const out: ChartEventLineX[] = [];
      for (const line of eventLines) {
        const i = indexOf.get(String(line.time));
        if (i === undefined) continue;
        // À mi-chemin entre la dernière séance d'avant et la première d'après
        const x: number | null = i > 0 && ts.logicalToCoordinate
          ? ts.logicalToCoordinate(i - 0.5)
          : ts.timeToCoordinate(line.time);
        if (x == null || x < 0 || x > width) continue;
        out.push({ ...line, x });
      }
      setEventLineXs(prev => (JSON.stringify(prev) === JSON.stringify(out) ? prev : out));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
    const ro = new ResizeObserver(schedule);
    if (chartContainerRef.current) ro.observe(chartContainerRef.current);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(schedule);
      ro.disconnect();
    };
  }, [eventLinesKey, isReady, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mise à jour du thème
  useEffect(() => {
    if (!isReady || !chartRef.current) return;
    const isDark = theme === 'dark';

    chartRef.current.applyOptions(getChartOptions());

    if (oscillatorChartRef.current) {
      const oscOpts = getChartOptions();
      oscillatorChartRef.current.applyOptions({
        ...oscOpts,
        localization: {
          locale: 'fr-FR',
          priceFormatter: formatOscPrice,
        },
        rightPriceScale: {
          borderColor: isDark ? '#374151' : '#e2e8f0',
          scaleMargins: { top: 0.1, bottom: 0.1 },
        },
      });
    }

    // Mettre à jour les couleurs de la série
    if (seriesRef.current) {
      seriesRef.current.applyOptions(getSeriesOptions());
    }
  }, [theme, isReady, isIntraday]); // isIntraday : bascule timeVisible + format des ticks

  // ── Indicateurs techniques (définis dans utils/indicatorRegistry.ts) ──────
  // Clés de dépendance : la liste, les réglages, et la dernière clôture (mise à jour en séance)
  const indicatorsKey = (indicators ?? []).join(',');
  const indicatorSettingsKey = JSON.stringify(indicatorSettings ?? {});
  const lastCloseKey = data.length > 0 ? data[data.length - 1].close : 0;

  useEffect(() => {
    if (!isReady || !chartRef.current || !data || data.length === 0) return;

    const chartApi = chartRef.current as any;
    const oscApi = oscillatorChartRef.current as any;

    // Axe des dates du graphique principal masqué quand le panneau d'indicateurs est affiché
    chartRef.current.applyOptions({ timeScale: { ...(getChartOptions().timeScale as object), visible: !hasOscillator } });

    // ── Tracés du panneau d'indicateurs ──────────────────────────────────────
    // Les tracés s'appuient sur la première série du panneau : on les met de côté
    // (par jeu d'oscillateurs) AVANT de retirer une série, puis on pose ceux du
    // nouveau jeu une fois les séries en place.
    const nextOscKey = oscKeyOf(indicators);
    const oscKeyChanged = nextOscKey !== oscKeyRef.current;
    if (oscKeyChanged) {
      cancelActiveDrawing();
      if (oscKeyRef.current && oscillatorChartRef.current) {
        const saved = serializeFinished('osc');
        if (saved !== '[]') oscStoreRef.current[oscKeyRef.current] = saved;
        else delete oscStoreRef.current[oscKeyRef.current];
        (oscillatorChartRef.current as any).removeAllLineTools?.();
      }
    }

    const rendered = renderedIndicatorsRef.current;
    const wanted = (indicators ?? []).filter(id => INDICATOR_BY_ID[id]);
    const apiFor = (pane: 'price' | 'osc' | 'volume') => (pane === 'osc' ? oscillatorChartRef.current : chartRef.current);

    // 1. Retirer les indicateurs désactivés (les tracés du panneau inférieur ont été mis de côté ci-dessus)
    // Quand le jeu d'oscillateurs change, ils sont tous recréés : chacun reçoit sa bande et son
    // échelle selon son rang (le premier garde l'axe de droite, qui porte aussi les tracés du panneau).
    for (const [id, r] of Array.from(rendered.entries())) {
      if (wanted.includes(id) && !(oscKeyChanged && r.pane === 'osc')) continue;
      const api = apiFor(r.pane);
      r.series.forEach(sr => { try { api?.removeSeries(sr); } catch { /* déjà retirée */ } });
      rendered.delete(id);
    }

    // 2. Créer les séries manquantes, puis (re)calculer : données, réglages ou unité de temps ont pu changer
    const toBar = (d: OHLCVData) => ({ time: d.time, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume });
    const bars = data.map(toBar);
    // Vue « Brut » : cours et oscillateurs calculés sur les cours ajustés, puis les courbes posées
    // sur les cours remises à l'échelle affichée (× ratio avant chaque opération sur titres)
    const factors = indicatorData ? displayFactors(data, indicatorData) : new Map<string, number>();
    const calcBars = factors.size > 0 && indicatorData ? indicatorData.map(toBar) : bars;
    // Les deux graphiques sont synchronisés par numéro de barre : dans le panneau inférieur, chaque
    // série doit couvrir toutes les séances (points vides là où l'indicateur n'a pas de valeur),
    // sinon un RSI 14 serait décalé de 14 barres par rapport aux cours.
    const padToBars = (points: { time: string | number }[]) => {
      const byTime = new Map(points.map(pt => [String(pt.time), pt]));
      return bars.map(b => byTime.get(String(b.time)) ?? { time: b.time });
    };
    const oscIds = wanted.filter(id => INDICATOR_BY_ID[id].pane === 'osc');
    // Le panneau inférieur émet sa vue par défaut pendant la mise à jour de ses séries (de façon
    // synchrone) : on l'empêche de déplacer les cours, puis on le recale sur eux (voir plus bas)
    if (oscIds.length > 0) oscSyncMutedUntilRef.current = performance.now() + 400;
    for (const id of wanted) {
      const def = INDICATOR_BY_ID[id];
      const api = def.pane === 'osc' ? oscApi : chartApi;
      if (!api) continue;
      let entry = rendered.get(id);
      if (!entry) {
        const series = new Map<string, ISeriesApi<any>>();
        for (const o of def.outputs) {
          const oscRank = oscIds.indexOf(id);
          const axisLabels = !!o.lastValue && !(def.pane === 'osc' && oscRank > 0);
          const common = {
            color: o.color,
            title: axisLabels ? o.label : '',
            lastValueVisible: axisLabels,
            priceLineVisible: false,
            ...(def.pane === 'volume' ? { priceScaleId: 'volume', scaleMargins: { top: 0.8, bottom: 0 } } : {}),
            ...(def.pane === 'osc' && oscRank > 0 ? { priceScaleId: `osc-${id}` } : {}),
          };
          series.set(o.key, o.kind === 'histogram'
            ? api.addHistogramSeries({ ...common, priceFormat: id === 'tradedvalue' ? { type: 'volume' } : undefined })
            : api.addLineSeries({ ...common, lineWidth: o.lineWidth ?? 1, lineStyle: o.lineStyle ?? 0, crosshairMarkerVisible: false }));
        }
        entry = { pane: def.pane, series, priceLines: [], values: new Map() };
        rendered.set(id, entry);

        // Bandes du panneau inférieur : un oscillateur par bande, comme les sous-fenêtres de TradingView
        if (def.pane === 'osc') {
          const k = oscIds.length;
          const j = oscIds.indexOf(id);
          const gap = k > 1 ? 0.06 : 0.1;
          const margins = { top: j / k + gap, bottom: (k - 1 - j) / k + gap };
          try { (series.values().next().value as any)?.priceScale().applyOptions({ scaleMargins: margins }); } catch { /* échelle absente */ }
        }
      }

      const params = resolveParams(def, indicatorSettings?.[id]);
      // Volumes : toujours ceux affichés ; cours et oscillateurs : série de calcul (ajustée en vue Brut)
      const out = computeIndicator(def, def.pane === 'volume' ? bars : calcBars, params, { skipIdle: skipIdleSessions, isIntraday: !!isIntraday });
      const rescale = def.pane === 'price' && calcBars !== bars;
      entry.values = new Map();
      for (const o of def.outputs) {
        const rawPoints = out[o.key] ?? [];
        const points = rescale
          ? rawPoints.map(pt => (pt.value === undefined ? pt : { ...pt, value: pt.value * (factors.get(String(pt.time)) ?? 1) }))
          : rawPoints;
        // Indexer AVANT setData : la librairie réécrit les dates des points qu'on lui passe
        entry.values.set(o.key, new Map(points.filter(pt => pt.value !== undefined).map(pt => [String(pt.time), pt.value as number])));
        entry.series.get(o.key)?.setData((def.pane === 'osc' ? padToBars(points) : points) as any);
      }

      // Lignes de niveau (surachat / survente…), recréées car elles dépendent des réglages
      const host = entry.series.get(def.outputs[0].key) as any;
      entry.priceLines.forEach(pl => { try { host?.removePriceLine(pl); } catch { /* déjà retirée */ } });
      const firstOsc = def.pane === 'osc' && oscIds[0] === id;
      entry.priceLines = (def.levels?.(params) ?? []).map(l => host?.createPriceLine({
        price: l.value, color: l.color, lineWidth: 1, lineStyle: 2,
        axisLabelVisible: !!l.label && (def.pane !== 'osc' || firstOsc), title: l.label ?? '',
      })).filter(Boolean);

      // Plage graduée par l'axe quand plusieurs oscillateurs sont empilés
      if (firstOsc) {
        if (oscIds.length > 1) {
          let min = Infinity;
          let max = -Infinity;
          entry.values.forEach(m => m.forEach(v => { if (v < min) min = v; if (v > max) max = v; }));
          (def.levels?.(params) ?? []).forEach(l => { min = Math.min(min, l.value); max = Math.max(max, l.value); });
          const pad = (max - min) * 0.08 || 1;
          oscAxisRangeRef.current = Number.isFinite(min) ? { min: min - pad, max: max + pad } : null;
        } else {
          oscAxisRangeRef.current = null;
        }
      }
    }
    if (oscIds.length === 0) oscAxisRangeRef.current = null;
    setIndicatorVersion(v => v + 1);

    if (oscKeyChanged) {
      oscKeyRef.current = nextOscKey;
      if (nextOscKey) {
        loadOscTools();
        markAllFinished();
      }
      refreshDrawings();
    }

    // Recaler le panneau inférieur sur la fenêtre affichée des cours, une fois ses séries en place
    if (oscIds.length > 0 && oscillatorChartRef.current) {
      requestAnimationFrame(() => {
        const range = chartRef.current?.timeScale().getVisibleLogicalRange();
        if (range && oscillatorChartRef.current) {
          syncingRef.current = true;
          oscillatorChartRef.current.timeScale().setVisibleLogicalRange(range);
          syncingRef.current = false;
        }
      });
    }

    // Volume - Histogramme
    if (indicators?.includes('volume')) {
      if (!volumeSeriesRef.current) {
        const volumeSeries = chartApi.addHistogramSeries({
          color: CHART_COLORS.upColor + '40',
          priceFormat: { type: 'volume' },
          priceScaleId: 'volume',
          scaleMargins: { top: 0.8, bottom: 0 },
        } as HistogramSeriesPartialOptions);
        const volumeData = convertVolumeData();
        volumeSeries.setData(volumeData);
        volumeSeriesRef.current = volumeSeries;
      }
    } else if (volumeSeriesRef.current) {
      chartRef.current.removeSeries(volumeSeriesRef.current);
      volumeSeriesRef.current = null;
    }
  }, [indicatorsKey, indicatorSettingsKey, skipIdleSessions, isReady, dataKey, lastCloseKey, chartType, hasOscillator, indicatorData]); // eslint-disable-line react-hooks/exhaustive-deps

  const takeScreenshot = async (symbol?: string): Promise<string | null> => {
    if (!chartRef.current) return null;
    try {
      const mainCanvas: HTMLCanvasElement = (chartRef.current as any).takeScreenshot();
      // Panneau d'indicateurs (et ses tracés) collé sous les cours quand il est affiché
      let chartCanvas = mainCanvas;
      if (oscKeyRef.current && oscillatorChartRef.current) {
        const oscCanvas: HTMLCanvasElement = (oscillatorChartRef.current as any).takeScreenshot();
        if (oscCanvas.height > 0) {
          const stacked = document.createElement('canvas');
          stacked.width = Math.max(mainCanvas.width, oscCanvas.width);
          stacked.height = mainCanvas.height + oscCanvas.height;
          const sctx = stacked.getContext('2d');
          if (sctx) {
            sctx.drawImage(mainCanvas, 0, 0);
            sctx.drawImage(oscCanvas, 0, mainCanvas.height);
            chartCanvas = stacked;
          }
        }
      }

      // Bande de branding en bas (48px)
      const FOOTER_H = 48;
      const composited = document.createElement('canvas');
      composited.width = chartCanvas.width;
      composited.height = chartCanvas.height + FOOTER_H;

      const ctx = composited.getContext('2d');
      if (!ctx) return chartCanvas.toDataURL('image/png');

      // Dessiner le graphique
      ctx.drawImage(chartCanvas, 0, 0);

      // Footer blanc
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, chartCanvas.height, composited.width, FOOTER_H);

      // Ligne de séparation
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, chartCanvas.height);
      ctx.lineTo(composited.width, chartCanvas.height);
      ctx.stroke();

      // Nom du symbole à gauche
      if (symbol) {
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 15px Inter, system-ui, sans-serif';
        ctx.fillText(symbol, 16, chartCanvas.height + 30);
      }

      // Logo AfriBourse à droite
      await new Promise<void>((resolve) => {
        const logo = new Image();
        logo.onload = () => {
          const logoH = 28;
          const logoW = Math.round((logo.naturalWidth / logo.naturalHeight) * logoH);
          const x = composited.width - logoW - 16;
          const y = chartCanvas.height + (FOOTER_H - logoH) / 2;
          ctx.drawImage(logo, x, y, logoW, logoH);
          resolve();
        };
        logo.onerror = () => {
          // Fallback texte si le logo ne charge pas
          ctx.fillStyle = '#1d4ed8';
          ctx.font = 'bold 14px Inter, system-ui, sans-serif';
          const text = 'AfriBourse';
          const tw = ctx.measureText(text).width;
          ctx.fillText(text, composited.width - tw - 16, chartCanvas.height + 30);
          resolve();
        };
        logo.src = '/images/logo_afribourse.png';
      });

      return composited.toDataURL('image/png');
    } catch {
      return null;
    }
  };

  // ── Outils de dessin (ligne-outils) ──────────────────────────────────────
  // N'utilise que l'API publique de la librairie (exportLineTools,
  // importLineTools, removeLineToolsById, subscribeLineToolsAfterEdit…),
  // compatible avec le build de production minifié.

  type Pane = 'main' | 'osc';
  interface ExportedTool { id?: string; toolType?: string; options?: any; points?: unknown[]; pane?: Pane }

  /** Le panneau d'indicateurs accepte des tracés dès qu'il porte au moins une série */
  const oscDrawable = () => !!oscillatorChartRef.current && oscKeyRef.current !== '';
  const paneChart = (pane: Pane): any =>
    pane === 'main' ? chartRef.current : (oscDrawable() ? oscillatorChartRef.current : null);
  const PANES: Pane[] = ['main', 'osc'];

  /** Tracés présents sur un panneau (ou les deux), terminés ou non */
  const readTools = (only?: Pane): ExportedTool[] => {
    const out: ExportedTool[] = [];
    for (const pane of only ? [only] : PANES) {
      const chartApi = paneChart(pane);
      if (!chartApi) continue;
      try {
        const tools = JSON.parse(chartApi.exportLineTools?.() || '[]') as ExportedTool[];
        tools.forEach(t => out.push({ ...t, pane }));
      } catch { /* export illisible : panneau ignoré */ }
    }
    return out;
  };

  /** JSON des seuls tracés terminés d'un panneau — base de l'historique et de la sauvegarde */
  const serializeFinished = (pane: Pane = 'main'): string => {
    const tools = readTools(pane)
      .filter(t => t.id && finishedIdsRef.current.has(t.id))
      .map(({ pane: _pane, ...t }) => t);
    return JSON.stringify(tools);
  };

  /** Marque tous les tracés présents comme terminés (après un import) */
  const markAllFinished = () => {
    readTools().forEach(t => { if (t.id) finishedIdsRef.current.add(t.id); });
  };

  /** Supprime les tracés commencés mais jamais finalisés (sur un panneau ou les deux) */
  const pruneUnfinished = (only?: Pane) => {
    for (const pane of only ? [only] : PANES) {
      const chartApi = paneChart(pane);
      if (!chartApi) continue;
      const toRemove = readTools(pane)
        .map(t => t.id)
        .filter((id): id is string => !!id && !finishedIdsRef.current.has(id));
      if (toRemove.length > 0) chartApi.removeLineToolsById?.(toRemove);
    }
  };

  pruneUnfinishedRef.current = pruneUnfinished;

  /** Applique un appel de l'API des tracés aux deux panneaux */
  const onPanes = (fn: (chartApi: any) => void) => {
    PANES.forEach(p => { const c = paneChart(p); if (c) fn(c); });
  };

  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  /** Symbole dont les tracés sont actuellement chargés (évite les fuites entre actions) */
  const loadedSymbolRef = useRef<string | null>(null);

  /** Instantané complet : tracés terminés + composites Fibonacci */
  const snapshotNow = () => {
    const osc: Record<string, string> = { ...oscStoreRef.current };
    if (oscKeyRef.current) osc[oscKeyRef.current] = serializeFinished('osc');
    for (const k of Object.keys(osc)) if (!osc[k] || osc[k] === '[]') delete osc[k];
    return {
      tools: serializeFinished('main'),
      groups: Array.from(fibGroupsRef.current.entries()),
      ...(Object.keys(osc).length ? { osc } : {}),
    };
  };

  /** Pose sur le panneau d'indicateurs les tracés du jeu affiché */
  const loadOscTools = () => {
    const chartApi = paneChart('osc');
    if (!chartApi) return;
    chartApi.removeAllLineTools?.();
    const saved = oscStoreRef.current[oscKeyRef.current];
    if (saved && saved !== '[]') chartApi.importLineTools?.(saved);
  };

  const persistDrawings = () => {
    const sym = symbolRef.current;
    if (!sym || loadedSymbolRef.current !== sym) return;
    saveDrawings(sym, stringifySnapshot(snapshotNow()));
  };

  const refreshDrawings = () => {
    const present = new Set(readTools().map(t => t.id).filter(Boolean) as string[]);

    // Écarter les groupes dont l'ancre a disparu (annulation, suppression…)
    for (const [anchorId, group] of Array.from(fibGroupsRef.current.entries())) {
      if (!present.has(anchorId)) {
        const chartApi = chartRef.current as any;
        const orphans = group.childIds.filter(id => present.has(id));
        if (orphans.length > 0) chartApi?.removeLineToolsById?.(orphans);
        orphans.forEach(id => finishedIdsRef.current.delete(id));
        fibGroupsRef.current.delete(anchorId);
      }
    }

    // Les enfants d'un composite ne sont pas listés : le groupe compte pour un
    const childIds = new Set<string>();
    fibGroupsRef.current.forEach(g => g.childIds.forEach(id => childIds.add(id)));

    const list = readTools()
      .filter(t => t.id && finishedIdsRef.current.has(t.id) && !childIds.has(t.id))
      .map(t => ({
        id: t.id as string,
        // Une ancre s'affiche sous le nom de son composite (Éventail, Arcs…)
        toolType: fibGroupsRef.current.get(t.id as string)?.type || t.toolType || 'TrendLine',
        pane: t.pane,
      }));
    setDrawings(list);
  };

  /** Empile l'état courant pour permettre l'annulation */
  const pushHistory = () => {
    const snapshot = stringifySnapshot(snapshotNow());
    const stack = historyRef.current;
    if (stack[stack.length - 1] === snapshot) return;
    stack.push(snapshot);
    if (stack.length > 50) stack.shift();
    setCanUndo(stack.length > 1);
  };

  /**
   * À appeler après toute modification des tracés.
   * skipHistory : pour les changements de style (un glissement de curseur émet
   * des dizaines d'événements — ils satureraient la pile d'annulation).
   */
  const commitChange = (options?: { skipHistory?: boolean }) => {
    if (!options?.skipHistory) pushHistory();
    refreshDrawings();
    persistDrawings();
  };

  /** Remplace tous les tracés du graphique par ceux d'un instantané */
  const restoreFrom = (raw: string) => {
    const chartApi = chartRef.current as any;
    if (!chartApi) return;
    const snapshot = parseSnapshot(raw);
    chartApi.removeAllLineTools?.();
    finishedIdsRef.current = new Set();
    fibGroupsRef.current = new Map(snapshot.groups);
    if (snapshot.tools && snapshot.tools !== '[]') {
      chartApi.importLineTools?.(snapshot.tools);
    }
    oscStoreRef.current = { ...(snapshot.osc ?? {}) };
    loadOscTools();
    markAllFinished();  // les ids sont conservés à l'import : les groupes restent valides
    refreshDrawings();
  };

  // ── Outils composites (Fibonacci, Gann, fourchette, régression, position) ──
  // Générés à partir d'une ancre (ligne ou triangle) : la déplacer recalcule le tracé.
  // Voir utils/compositeTools.ts.

  /** Clôtures affichées, en timestamps (secondes) : base du canal de régression */
  const getBars = (): CompositeBar[] => data.map(bar => ({
    timestamp: typeof bar.time === 'number' ? bar.time : Date.parse(`${bar.time}T00:00:00Z`) / 1000,
    close: bar.close,
  }));

  /** Conversions prix/temps ↔ pixels, nécessaires aux arcs */
  const getConverters = (): FibConverters => {
    const series = seriesRef.current as any;
    const timeScale = chartRef.current?.timeScale() as any;
    return {
      priceToY: (price) => series?.priceToCoordinate?.(price) ?? null,
      yToPrice: (y) => series?.coordinateToPrice?.(y) ?? null,
      timeToX: (t) => timeScale?.timeToCoordinate?.(t) ?? null,
      xToTime: (x) => {
        // Sur un graphique journalier, coordinateToTime renvoie un BusinessDay
        // { year, month, day } et non un timestamp : il faut le convertir,
        // sinon tous les points calcules sont rejetes (arcs invisibles).
        const time = timeScale?.coordinateToTime?.(x);
        if (typeof time === 'number') return time;
        if (time && typeof time === 'object' && typeof time.year === 'number') {
          return Date.UTC(time.year, time.month - 1, time.day) / 1000;
        }
        return null;
      },
    };
  };

  /** Crée les tracés enfants et retourne leurs ids (repérés par différence) */
  const createChildren = (anchorPoints: FibPoint[], type: CompositeType): string[] => {
    const chartApi = chartRef.current as any;
    if (!chartApi) return [];
    const children = buildCompositeChildren(type, anchorPoints, { conv: getConverters(), bars: getBars() });
    if (children.length === 0) return [];

    const before = new Set(readTools().map(t => t.id).filter(Boolean) as string[]);
    children.forEach(child => {
      try {
        chartApi.addLineTool?.(child.toolType, child.points, child.options);
      } catch (e) {
        console.warn('[composite] tracé enfant impossible', child.toolType, e);
      }
    });
    const created = readTools()
      .map(t => t.id)
      .filter((id): id is string => !!id && !before.has(id));
    created.forEach(id => finishedIdsRef.current.add(id));
    return created;
  };

  const removeChildren = (childIds: string[]) => {
    const chartApi = chartRef.current as any;
    if (!chartApi || childIds.length === 0) return;
    chartApi.removeLineToolsById?.(childIds);
    childIds.forEach(id => finishedIdsRef.current.delete(id));
  };

  /** Recalcule un composite après déplacement de son ancre */
  const rebuildComposite = (anchorId: string) => {
    const group = fibGroupsRef.current.get(anchorId);
    if (!group) return;
    const anchor = readTools().find(t => t.id === anchorId);
    if (!anchor) return;
    removeChildren(group.childIds);
    const childIds = createChildren((anchor.points || []) as FibPoint[], group.type as CompositeType);
    fibGroupsRef.current.set(anchorId, { ...group, childIds });
  };

  /**
   * Sort du mode dessin : désarme l'outil et supprime le tracé interrompu.
   * Les tracés déjà finalisés sont conservés.
   */
  const cancelActiveDrawing = () => {
    if (!chartRef.current) return;
    try {
      onPanes(c => c.setActiveLineTool?.(null, {})); // efface _activeType côté librairie
      pruneUnfinished();
      pendingCompositeRef.current = null;
      lastToolRef.current = null;
      setActiveTool(null);
      setSelectedDrawing(null); // Échap ferme aussi le panneau de propriétés
    } catch (e) {
      console.warn('[cancelActiveDrawing]', e);
    }
  };

  interface FibLevelInput { coeff: number; color: string; opacity: number }

  const startDrawing = (
    toolType: string,
    textValue?: string,
    fibLevels?: FibLevelInput[],
  ): void => {
    if (!chartRef.current) return;
    try {
      const chartApi = chartRef.current as any;

      // Un seul tracé en attente à la fois : jeter celui qui n'a pas été posé
      pruneUnfinished();

      // « Fibonacci étendu » n'existe pas dans la librairie : c'est un
      // FibRetracement dont les coefficients dépassent 1 (projection).
      if (toolType === 'FibExtension') {
        const levels = fibLevels ?? FIB_EXTENSION_RATIOS.map(coeff => ({
          coeff, color: colorForRatio(coeff), opacity: 0.25,
        }));
        startDrawingRef.current('FibRetracement', undefined, levels as FibLevelInput[]);
        return;
      }

      // Marques ▲ ▼ : un texte d'un seul caractère, centré sur le clic
      const mark = ARROW_MARKS[toolType];
      if (mark) {
        const markOptions = {
          text: {
            value: mark.glyph,
            font: { color: mark.color, size: 22, bold: true },
            box: { alignment: { vertical: 'middle', horizontal: 'center' } },
          },
        };
        lastToolRef.current = { toolType, textValue, fibLevels };
        chartApi.addLineTool?.('Text', [], markOptions);
        paneChart('osc')?.addLineTool?.('Text', [], markOptions);
        setActiveTool(toolType);
        return;
      }

      const options: Record<string, unknown> = {};
      // Text et Callout partagent la même option text.value
      if ((toolType === 'Text' || toolType === 'Callout') && textValue) {
        options.text = { value: textValue };
      }
      // FibRetracement : on passe les niveaux directement dans addLineTool.
      // La lib a été patchée pour remplacer le tableau levels au lieu de le merger
      // par index (ce qui laissait les niveaux par défaut 1.618–4.236 intacts).
      if (toolType === 'FibRetracement' && fibLevels) {
        options.levels = fibLevels.map((l: FibLevelInput) => ({
          coeff: l.coeff,
          color: l.color,
          opacity: l.opacity,
          distanceFromCoeffEnabled: false,
          distanceFromCoeff: 0,
        }));
      }

      lastToolRef.current = { toolType, textValue, fibLevels };

      // Outils composites : on arme une ancre (ligne ou triangle), les tracés seront
      // générés une fois ses points posés (voir le gestionnaire afterEdit).
      if (isComposite(toolType)) {
        pendingCompositeRef.current = toolType;
        chartApi.addLineTool?.(anchorToolFor(toolType), [], anchorOptionsFor(toolType));
        setActiveTool(toolType);
        return;
      }

      // Créer l'outil en mode placement (points vides = attend les clics de l'utilisateur).
      // Il est armé sur les deux panneaux : le premier clic choisit le panneau, l'autre
      // exemplaire est alors retiré (voir armedPaneDown).
      chartApi.addLineTool?.(toolType, [], options);
      paneChart('osc')?.addLineTool?.(toolType, [], options);
      setActiveTool(toolType);
    } catch (e) {
      console.warn('[startDrawing]', e);
    }
  };
  const startDrawingRef = useRef(startDrawing);
  startDrawingRef.current = startDrawing;

  /** Supprime les tracés sélectionnés. Retourne vrai si quelque chose a été supprimé. */
  const deleteSelectedTools = (): boolean => {
    if (!chartRef.current) return false;
    let selection: ExportedTool[] = [];
    onPanes(c => {
      try {
        const sel = JSON.parse(c.getSelectedLineTools?.() || '[]');
        if (Array.isArray(sel)) selection = selection.concat(sel);
      } catch { /* pas de sélection exploitable */ }
    });
    if (selection.length === 0) return false;

    // Une ancre sélectionnée entraîne ses enfants
    selection.forEach(t => {
      const group = t.id ? fibGroupsRef.current.get(t.id) : undefined;
      if (t.id && group) { removeChildren(group.childIds); fibGroupsRef.current.delete(t.id); }
    });
    onPanes(c => c.removeSelectedLineTools?.());
    selection.forEach(t => { if (t.id) finishedIdsRef.current.delete(t.id); });
    commitChange();
    return true;
  };

  const removeDrawingById = (id: string) => {
    const chartApi = chartRef.current as any;
    if (!chartApi || !id) return;
    // Supprimer une ancre emporte tous les tracés de son composite
    const group = fibGroupsRef.current.get(id);
    if (group) {
      removeChildren(group.childIds);
      fibGroupsRef.current.delete(id);
    }
    onPanes(c => c.removeLineToolsById?.([id]));
    finishedIdsRef.current.delete(id);
    setSelectedDrawing(prev => (prev?.id === id ? null : prev));
    commitChange();
  };

  const clearAllDrawings = () => {
    const chartApi = chartRef.current as any;
    if (!chartApi) return;
    onPanes(c => c.removeAllLineTools?.());
    oscStoreRef.current = {};
    finishedIdsRef.current = new Set();
    fibGroupsRef.current = new Map();
    pendingCompositeRef.current = null;
    lastToolRef.current = null;
    setActiveTool(null);
    setSelectedDrawing(null);
    commitChange();
  };

  /** Annule la dernière modification (création, déplacement, suppression) */
  const undoLastDrawing = () => {
    const stack = historyRef.current;
    if (stack.length < 2) return;
    stack.pop();
    restoreFrom(stack[stack.length - 1]);
    setCanUndo(stack.length > 1);
    setSelectedDrawing(null);
    persistDrawings();
  };

  /** Style courant d'un tracé, pour initialiser le panneau de propriétés */
  const getDrawingStyle = (id: string): DrawingStyle | null => {
    const tool = readTools().find(t => t.id === id);
    if (!tool?.toolType) return null;
    return readDrawingStyle(tool.toolType, tool.options);
  };

  /** Applique couleur / épaisseur / style de trait à un tracé existant */
  const applyDrawingStyle = (id: string, style: DrawingStyle) => {
    // Relire les points à jour : applyLineToolOptions les réapplique tels quels
    const tool = readTools().find(t => t.id === id);
    if (!tool?.toolType) return;
    const chartApi = paneChart(tool.pane ?? 'main');
    if (!chartApi) return;
    const options = buildStyleOptions(tool.toolType, style) as Record<string, any>;
    // L'ancre triangulaire d'un composite (fourchette, position) reste sans fond
    if (fibGroupsRef.current.has(id) && options.triangle) {
      options.triangle = { border: options.triangle.border };
    }
    chartApi.applyLineToolOptions?.({
      id,
      toolType: tool.toolType,
      points: tool.points || [],
      options,
    });
    commitChange({ skipHistory: true });
  };

  // ── Légende OHLC : bougie sous le curseur (sur l'un ou l'autre panneau) ─────
  /** Bougie survolée ; null = dernière bougie (affichée par défaut) */
  const [hoverBar, setHoverBar] = useState<OHLCVData | null>(null);

  /** Valeurs des indicateurs à la séance survolée (sinon la dernière), pour la légende */
  const indicatorReadout = useMemo(() => {
    const time = hoverBar ? String(hoverBar.time) : data.length ? String(data[data.length - 1].time) : '';
    const out: Record<string, { label: string; color: string; value: number | null }[]> = {};
    renderedIndicatorsRef.current.forEach((entry, id) => {
      const def = INDICATOR_BY_ID[id];
      if (!def) return;
      out[id] = def.outputs.map(o => {
        const byTime = entry.values.get(o.key);
        let value = byTime?.get(time) ?? null;
        // Séance ignorée (sans échange) ou pas encore de valeur : dernière valeur connue à cette date
        if (value === null && byTime && byTime.size > 0) {
          const before = (k: string) => (/^\d+$/.test(k) && /^\d+$/.test(time) ? Number(k) <= Number(time) : k <= time);
          for (const [k, v] of byTime) { if (before(k)) value = v; else break; }
        }
        return { label: o.label, color: o.color, value };
      });
    });
    return out;
  }, [hoverBar, indicatorVersion, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!isReady || !chartRef.current) return;
    const byTime = new Map(data.map(d => [String(d.time), d]));
    const keyOf = (t: unknown): string | null => {
      if (t == null) return null;
      if (typeof t === 'number' || typeof t === 'string') return String(t);
      const b = t as { year: number; month: number; day: number };
      return `${b.year}-${String(b.month).padStart(2, '0')}-${String(b.day).padStart(2, '0')}`;
    };
    const onMove = (param: { time?: unknown; point?: { x: number; y: number } }) => {
      const k = param?.point ? keyOf(param.time) : null;
      setHoverBar(k ? byTime.get(k) ?? null : null);
    };
    const apis = [chartRef.current, oscillatorChartRef.current].filter(Boolean) as IChartApi[];
    apis.forEach(api => api.subscribeCrosshairMove(onMove as any));
    return () => apis.forEach(api => api.unsubscribeCrosshairMove(onMove as any));
  }, [isReady, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Abonnements au cycle de vie des tracés ────────────────────────────────
  // Un handler « frais » est appelé via ref pour ne s'abonner qu'une seule fois.
  const afterEditRef = useRef<(event: any) => void>(() => {});
  afterEditRef.current = (event: { selectedLineTool?: ExportedTool; stage?: string }) => {
    const id = event?.selectedLineTool?.id;
    const stage = event?.stage;
    if (!id) return;

    if (stage === 'lineToolFinished' || stage === 'pathFinished') {
      finishedIdsRef.current.add(id);

      // L'ancre d'un composite vient d'être posée : générer les tracés
      const pending = pendingCompositeRef.current;
      if (pending) {
        pendingCompositeRef.current = null;
        const points = (event.selectedLineTool?.points || []) as FibPoint[];
        const childIds = createChildren(points, pending);
        if (childIds.length > 0) {
          fibGroupsRef.current.set(id, { type: pending, childIds });
        } else {
          // Géométrie impossible (points confondus) : ne pas laisser d'ancre orpheline
          const chartApi = chartRef.current as any;
          chartApi?.removeLineToolsById?.([id]);
          finishedIdsRef.current.delete(id);
        }
      }
      // Le mode placement de la librairie s'arrête ici : réarmer ou revenir au curseur
      const repeat = continuousModeRef.current ? lastToolRef.current : null;
      if (repeat) {
        // Différé : ne pas créer un outil pendant le traitement de l'événement courant
        setTimeout(() => startDrawingRef.current(repeat.toolType, repeat.textValue, repeat.fibLevels as FibLevelInput[]), 0);
      } else {
        lastToolRef.current = null;
        setActiveTool(null);
      }
    }
    // Déplacement de l'ancre : le composite se recalcule
    if (stage === 'lineToolEdited' && fibGroupsRef.current.has(id)) {
      rebuildComposite(id);
    }

    // Création comme édition (déplacement d'un point) modifient l'état à sauvegarder
    commitChange();
  };

  useEffect(() => {
    if (!isReady || !chartRef.current) return;
    const chartApi = chartRef.current as any;

    const onAfterEdit = (event: any) => afterEditRef.current(event);
    const onDoubleClick = (event: { selectedLineTool?: ExportedTool }) => {
      const tool = event?.selectedLineTool;
      if (!tool?.id) return;
      // L ancre d un composite s affiche sous le nom du composite
      const group = fibGroupsRef.current.get(tool.id);
      setSelectedDrawing({ id: tool.id, toolType: group?.type || tool.toolType || 'TrendLine' });
    };

    // Les deux panneaux : le panneau d'indicateurs reçoit aussi des tracés
    const apis = [chartApi, oscillatorChartRef.current as any].filter(Boolean);
    apis.forEach(api => {
      api.subscribeLineToolsAfterEdit?.(onAfterEdit);
      api.subscribeLineToolsDoubleClick?.(onDoubleClick);
    });

    // Outil armé sur les deux panneaux : au premier appui, on retire l'exemplaire de
    // l'autre panneau (capture : passe avant le gestionnaire de la librairie)
    const armedPaneDown = (pane: Pane) => () => {
      if (!activeToolRef.current) return;
      // Les composites Fibonacci ne s'arment que sur les cours : rien à arbitrer
      if (pendingCompositeRef.current) return;
      pruneUnfinishedRef.current(pane === 'main' ? 'osc' : 'main');
    };
    const mainEl = chartContainerRef.current;
    const oscEl = oscillatorContainerRef.current;
    const onMainDown = armedPaneDown('main');
    const onOscDown = armedPaneDown('osc');
    mainEl?.addEventListener('pointerdown', onMainDown, true);
    oscEl?.addEventListener('pointerdown', onOscDown, true);
    return () => {
      apis.forEach(api => {
        api.unsubscribeLineToolsAfterEdit?.(onAfterEdit);
        api.unsubscribeLineToolsDoubleClick?.(onDoubleClick);
      });
      mainEl?.removeEventListener('pointerdown', onMainDown, true);
      oscEl?.removeEventListener('pointerdown', onOscDown, true);
    };
  }, [isReady]);

  // ── Isolation + restauration des tracés par symbole ───────────────────────
  // Sans cela, les tracés d'une action resteraient affichés sur la suivante :
  // StockChartNew n'est pas démonté quand on navigue vers un autre titre.
  useEffect(() => {
    if (!isReady || !chartRef.current || !symbol) return;
    if (!seriesRef.current) return;       // l'import exige une série présente
    if (loadedSymbolRef.current === symbol) return;

    try {
      restoreFrom(loadSavedDrawings(symbol) || '[]');
      historyRef.current = [stringifySnapshot(snapshotNow())];
      setCanUndo(false);
      setActiveTool(null);
      setSelectedDrawing(null);
      lastToolRef.current = null;
      loadedSymbolRef.current = symbol;
    } catch (e) {
      console.warn('[drawings] restauration impossible', e);
      loadedSymbolRef.current = symbol;
    }
  }, [symbol, isReady, dataKey]);

  // ── Raccourcis clavier ────────────────────────────────────────────────────
  const shortcutsRef = useRef({ cancelActiveDrawing, deleteSelectedTools, undoLastDrawing });
  shortcutsRef.current = { cancelActiveDrawing, deleteSelectedTools, undoLastDrawing };

  useEffect(() => {
    if (!isReady || disableShortcuts) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

      if (e.key === 'Escape') {
        shortcutsRef.current.cancelActiveDrawing();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (shortcutsRef.current.deleteSelectedTools()) e.preventDefault();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        shortcutsRef.current.undoLastDrawing();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReady, disableShortcuts]);

  return {
    chartContainerRef,
    oscillatorContainerRef,
    hasOscillator,
    chart: chartRef.current,
    oscChart: oscillatorChartRef.current,
    indicatorReadout,
    series: seriesRef.current,
    volumeSeries: volumeSeriesRef.current,
    isReady,
    takeScreenshot,
    hoverBar,
    eventLineXs,
    // Dessins
    drawings,
    activeTool,
    continuousMode,
    setContinuousMode,
    canUndo,
    selectedDrawing,
    setSelectedDrawing,
    cancelActiveDrawing,
    startDrawing,
    deleteSelectedTools,
    removeDrawingById,
    clearAllDrawings,
    undoLastDrawing,
    getDrawingStyle,
    applyDrawingStyle,
  };
};
