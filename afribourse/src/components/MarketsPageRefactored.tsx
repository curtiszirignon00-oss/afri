// src/components/MarketsPageRefactored.tsx
// Page Marchés — screener BRVM (charte du logo).
//  · Tableau à vues (Aperçu · Performance · Fondamentaux)  — modèle « Investing »
//  · Cartes à mini-graphiques (période, tri, groupement)   — modèle « TradingView »
//  · Carte de marché (heatmap)
// + comparateur : sélection depuis chaque ligne / carte, panneau « Comparer (n) » en bas.
import { useState, useMemo, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Search, Scale, X, ChevronRight, ChevronDown, SlidersHorizontal, Table2, LayoutGrid, Map as MapIcon, TrendingUp, TrendingDown, Layers,
} from 'lucide-react';
import { trackStockSearch } from '../lib/amplitude';
import { metaPixel } from '../utils/metaPixel';
import { useStocks, useWatchlist, useAddToWatchlist, useRemoveFromWatchlist, apiFetch, type StockFilters, type Stock } from '../hooks/useApi';
import type { MarketIndex } from '../types';
import { useDebounce } from '../hooks/useDebounce';
import { LoadingSpinner, ErrorMessage } from './ui';
import { useAnalytics, ACTION_TYPES } from '../hooks/useAnalytics';
// Comparateur (+ librairie de graphiques) : téléchargé seulement quand on s'en sert
const loadStockComparison = () => import('./markets/StockComparison');
const StockComparison = lazy(loadStockComparison);
import BRVMMarketMap from './markets/BRVMMarketMap';
import MarketHours from './markets/MarketHours';
import ScreenerTable, { type ScreenerView } from './markets/ScreenerTable';
import StockCardsWall from './markets/StockCardsWall';
import { INDEX_LABEL, INDEX_ORDER, fmt2, fmtPct, sectorLabel, toneText, useScreenerSeries } from './markets/screenerUtils';
import { useAuth } from '../contexts/AuthContext';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import PageTour from '../onboarding/PageTour';
import JourneyBanner from '../onboarding/JourneyBanner';
import { marketsTour } from '../onboarding/tours';
import { useMarketsPageNudge, markScreenerUsed } from '../hooks/useNudgeTriggers';
import { flashButton, highlightSection } from '../utils/nudgeUtils';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/markets';

// Limites de comparaison selon l'abonnement
const COMPARISON_LIMITS: Record<string, number> = {
  free: 2,
  premium: 4,
  'investisseur-plus': Infinity,
  pro: Infinity,
  max: Infinity,
};

type Display = 'table' | 'cards' | 'map';
type Move = 'all' | 'up' | 'down';

const TOAST_STYLE = { background: '#0B375C', color: '#fff', fontWeight: '600', borderRadius: '12px' };

export default function MarketsPageRefactored() {
  const { trackAction } = useAnalytics();
  const { userProfile, isLoggedIn } = useAuth();
  const subscriptionTier = (userProfile as any)?.subscriptionTier || 'free';
  const comparisonLimit = COMPARISON_LIMITS[subscriptionTier] ?? COMPARISON_LIMITS.free;

  // ── Affichage & filtres ──
  const [display, setDisplay] = useState<Display>('table');
  const [view, setView] = useState<ScreenerView>('apercu');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSector, setSelectedSector] = useState<string>('all');
  const [move, setMove] = useState<Move>('all');
  const [showSectors, setShowSectors] = useState(false);

  // Filtres avancés (appliqués côté serveur)
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [minMarketCap, setMinMarketCap] = useState<number | undefined>(undefined);
  const [maxMarketCap, setMaxMarketCap] = useState<number | undefined>(undefined);
  const [minPE, setMinPE] = useState<number | undefined>(undefined);
  const [maxPE, setMaxPE] = useState<number | undefined>(undefined);
  const [minDividend, setMinDividend] = useState<number | undefined>(undefined);
  const [maxDividend, setMaxDividend] = useState<number | undefined>(undefined);

  // Liens profonds (menu du header) : ?vue=carte|liste|cartes · ?onglet=hausses|baisses|secteurs|toutes
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const vue = searchParams.get('vue');
    if (vue === 'carte') setDisplay('map');
    else if (vue === 'cartes') setDisplay('cards');
    else if (vue === 'liste') setDisplay('table');
    const onglet = searchParams.get('onglet');
    if (onglet === 'hausses') { setMove('up'); setDisplay('table'); }
    else if (onglet === 'baisses') { setMove('down'); setDisplay('table'); }
    else if (onglet === 'toutes' || onglet === 'secteurs') { setMove('all'); setDisplay('table'); }
    if (onglet === 'secteurs') setShowSectors(true);
  }, [searchParams]);

  // Aides contextuelles
  useMarketsPageNudge({
    OPEN_HEATMAP: () => {
      setDisplay('map');
      flashButton('heatmap-tab-btn');
      setTimeout(() => {
        highlightSection('heatmap-section', true);
        toast('Carte de marché activée — visualisez les performances BRVM', { duration: 4000, style: TOAST_STYLE });
      }, 350);
    },
    OPEN_SCREENER: () => {
      setShowAdvancedFilters(true);
      flashButton('screener-section');
      setTimeout(() => {
        highlightSection('nudge-screener-panel', true);
        toast('Filtres avancés ouverts — affinez votre recherche', { duration: 4000, style: TOAST_STYLE });
      }, 150);
    },
  });

  // Parcours de démarrage : à l'étape 1, l'utilisateur choisit lui-même sa première action ici.
  const { stage: journeyStage } = useOnboardingGuideContext();
  const pickingFirstStock = journeyStage === 'achat';

  // ── Comparaison ──
  const [comparisonStocks, setComparisonStocks] = useState<Stock[]>([]);
  const [showComparison, setShowComparison] = useState(false);

  // ── Données ──
  const debouncedSearchTerm = useDebounce(searchTerm, 250);
  const filters: StockFilters = useMemo(() => ({
    sort: 'change',
    ...(minMarketCap !== undefined && { minMarketCap: minMarketCap.toString() }),
    ...(maxMarketCap !== undefined && { maxMarketCap: maxMarketCap.toString() }),
    ...(minPE !== undefined && { minPE: minPE.toString() }),
    ...(maxPE !== undefined && { maxPE: maxPE.toString() }),
    ...(minDividend !== undefined && { minDividend: minDividend.toString() }),
    ...(maxDividend !== undefined && { maxDividend: maxDividend.toString() }),
  }), [minMarketCap, maxMarketCap, minPE, maxPE, minDividend, maxDividend]);

  const { data: rawStocks = [], isLoading, error, refetch } = useStocks(filters);
  const { data: series, isLoading: seriesLoading } = useScreenerSeries();

  const [marketIndices, setMarketIndices] = useState<MarketIndex[]>([]);
  useEffect(() => {
    apiFetch<MarketIndex[]>('/indices/latest?limit=3')
      .then(list => setMarketIndices([...list].sort((a, b) => INDEX_ORDER.indexOf(a.index_name) - INDEX_ORDER.indexOf(b.index_name))))
      .catch(() => {});
  }, []);

  // Recherche + secteur + hausse/baisse (côté navigateur : instantané, compteurs justes)
  const q = debouncedSearchTerm.trim().toLowerCase();
  const searched = useMemo(() => rawStocks.filter(s => !q
    || s.symbol.toLowerCase().includes(q)
    || s.company_name.toLowerCase().includes(q)
    || sectorLabel(s.sector).toLowerCase().includes(q)), [rawStocks, q]);
  const stocks = useMemo(() => searched.filter(s =>
    (selectedSector === 'all' || s.sector === selectedSector)
    && (move === 'all' || (move === 'up' ? s.daily_change_percent > 0 : s.daily_change_percent < 0)),
  ), [searched, selectedSector, move]);

  const sectorChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of searched) if (s.sector) counts.set(s.sector, (counts.get(s.sector) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [searched]);

  // Ampleur du marché (toutes les actions)
  const breadth = useMemo(() => {
    let up = 0, dn = 0, fl = 0;
    for (const s of rawStocks) { if (s.daily_change_percent > 0) up++; else if (s.daily_change_percent < 0) dn++; else fl++; }
    const t = up + dn + fl || 1;
    return { up, dn, fl, upW: (up / t) * 100, dnW: (dn / t) * 100, flW: (fl / t) * 100 };
  }, [rawStocks]);

  const { data: watchlist = [] } = useWatchlist(isLoggedIn);
  const addToWatchlist = useAddToWatchlist();
  const removeFromWatchlist = useRemoveFromWatchlist();
  const watchlistTickers = useMemo(() => new Set(watchlist.map(item => item.stock_ticker)), [watchlist]);
  const isWatched = useCallback((sym: string) => watchlistTickers.has(sym), [watchlistTickers]);

  // ── Suivi ──
  const isFirstSearch = useRef(true);
  useEffect(() => {
    if (isFirstSearch.current) { isFirstSearch.current = false; return; }
    if (debouncedSearchTerm) {
      trackStockSearch(debouncedSearchTerm);
      metaPixel.search(debouncedSearchTerm);
      trackAction(ACTION_TYPES.SEARCH_STOCK, "Recherche d'action", { query: debouncedSearchTerm });
    }
  }, [debouncedSearchTerm]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (selectedSector !== 'all') trackAction(ACTION_TYPES.FILTER_STOCKS, 'Filtre par secteur', { sector: selectedSector });
  }, [selectedSector]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeFiltersCount = [minMarketCap, maxMarketCap, minPE, maxPE, minDividend, maxDividend].filter(v => v !== undefined).length;
  const resetFilters = () => {
    setSearchTerm(''); setSelectedSector('all'); setMove('all');
    setMinMarketCap(undefined); setMaxMarketCap(undefined);
    setMinPE(undefined); setMaxPE(undefined);
    setMinDividend(undefined); setMaxDividend(undefined);
  };

  // ── Comparaison ──
  const isInComparison = (stock: Stock) => comparisonStocks.some(s => s.id === stock.id);
  const addToComparison = (stock: Stock) => {
    if (isInComparison(stock)) return;
    if (comparisonStocks.length >= comparisonLimit) {
      toast.error(
        `Limite de comparaison atteinte (${comparisonLimit} actions).${subscriptionTier === 'free' || subscriptionTier === 'premium' ? " Passez à un plan supérieur pour comparer plus d'actions." : ''}`,
        { duration: 4000 },
      );
      return;
    }
    setComparisonStocks(prev => [...prev, stock]);
  };
  const removeFromComparison = (stockId: string) => {
    setComparisonStocks(prev => {
      const next = prev.filter(s => s.id !== stockId);
      if (next.length === 0) setShowComparison(false);
      return next;
    });
  };
  const toggleComparison = (stock: Stock) => (isInComparison(stock) ? removeFromComparison(stock.id) : addToComparison(stock));
  // Dès qu'une action est sélectionnée, on précharge le comparateur pour qu'il s'ouvre sans attente
  useEffect(() => { if (comparisonStocks.length > 0) void loadStockComparison().catch(() => {}); }, [comparisonStocks.length]);
  const closeComparison = () => setShowComparison(false);

  // Comparaison partagée par lien (?compare=id1,id2)
  useEffect(() => {
    const compareIds = new URLSearchParams(window.location.search).get('compare');
    if (!compareIds || rawStocks.length === 0 || comparisonStocks.length) return;
    const ids = compareIds.split(',');
    const toCompare = rawStocks.filter(s => ids.includes(s.id));
    if (toCompare.length > 0) {
      setComparisonStocks(toCompare);
      setShowComparison(true);
    }
  }, [rawStocks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fenêtre du comparateur : Échap ferme, défilement de la page bloqué
  useEffect(() => {
    if (!showComparison) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowComparison(false); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [showComparison]);

  // ── Watchlist ──
  const handleToggleWatchlist = async (stockTicker: string) => {
    if (!isLoggedIn) { toast('Connectez-vous pour suivre une action', { style: TOAST_STYLE }); return; }
    const inList = watchlistTickers.has(stockTicker);
    try {
      if (inList) {
        await removeFromWatchlist.mutateAsync(stockTicker);
        trackAction(ACTION_TYPES.REMOVE_FROM_WATCHLIST, 'Retrait de la watchlist', { ticker: stockTicker });
      } else {
        await addToWatchlist.mutateAsync(stockTicker);
        trackAction(ACTION_TYPES.ADD_TO_WATCHLIST, 'Ajout à la watchlist', { ticker: stockTicker });
      }
    } catch (err) {
      console.error('Erreur watchlist:', err);
    }
  };

  // Pas d'écran de chargement bloquant : l'en-tête, les indices et la barre d'outils s'affichent
  // tout de suite, la liste arrive à la place du squelette.
  if (error && !isLoading) return <ErrorMessage fullScreen message={error.message} onRetry={() => refetch()} />;

  const fieldCls = 'w-full rounded-lg bg-white px-3 py-2.5 text-sm text-navy-700 ring-1 ring-navy-700/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-400 transition';
  const DISPLAYS: { key: Display; label: string; icon: typeof Table2; id?: string }[] = [
    { key: 'table', label: 'Tableau', icon: Table2 },
    { key: 'cards', label: 'Cartes', icon: LayoutGrid },
    { key: 'map', label: 'Heatmap', icon: MapIcon, id: 'heatmap-tab-btn' },
  ];
  const VIEWS: { key: ScreenerView; label: string }[] = [
    { key: 'apercu', label: 'Aperçu' },
    { key: 'perf', label: 'Performance' },
    { key: 'fond', label: 'Fondamentaux' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-28">
      <Helmet>
        <title>Marchés BRVM — Cours des Actions en Temps Réel | AfriBourse</title>
        <meta name="description" content="Cours en temps réel de toutes les actions BRVM. Screener avec performances 1 semaine à 1 an, fondamentaux (P/E, P/B, ROE, dividende), heatmap du marché et comparateur d'actions." />
        <meta name="keywords" content="brvm, brvm action, cours brvm, action brvm, brvm bourse, brvm cours, brvm aujourd'hui, brvm composite, brvm prestige, cours actions brvm, bourse brvm, toutes les actions brvm, screener brvm, bourse Afrique de l'Ouest, UEMOA bourse" />
        <link rel="canonical" href={`${SITE_URL}/markets`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="Marchés BRVM — Cours des Actions en Temps Réel | AfriBourse" />
        <meta property="og:description" content="Tous les cours de la BRVM : screener, performances, fondamentaux, heatmap et comparateur." />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={`${SITE_URL}/markets`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content="@AfriBourse" />
        <meta name="twitter:title" content="Marchés BRVM — Cours en Temps Réel | AfriBourse" />
        <meta name="twitter:description" content="Screener BRVM : performances, fondamentaux, heatmap et comparateur." />
        <meta name="twitter:image" content={OG_IMAGE} />
        <script type="application/ld+json">{JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FinancialService",
          "@id": "https://www.africbourse.com/markets#financialservice",
          "name": "AfriBourse — Marchés BRVM",
          "description": "Suivi des cours de la BRVM (Bourse Régionale des Valeurs Mobilières) en temps réel pour les investisseurs d'Afrique de l'Ouest.",
          "url": "https://www.africbourse.com/markets",
          "provider": { "@id": "https://www.africbourse.com/#organization" },
          "areaServed": { "@type": "Place", "name": "UEMOA — Union Économique et Monétaire Ouest-Africaine" },
          "serviceType": "Suivi des marchés boursiers BRVM",
          "inLanguage": "fr"
        })}</script>
      </Helmet>

      <MarketHours />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 space-y-5">

        {pickingFirstStock && (
          <JourneyBanner step={1} title="Choisis et achète ta première action">
            Parcours la liste et clique sur l’entreprise qui t’intéresse. Sur sa fiche, le bouton « Acheter / vendre » te permet de l’acheter avec tes 1 000 000 FCFA virtuels, sans aucun risque.
          </JourneyBanner>
        )}
        <PageTour id="markets" steps={marketsTour(pickingFirstStock)} enabled={!isLoading} />

        {/* ── En-tête : titre + indices + ampleur du marché ── */}
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-2">
              <span className="h-0.5 w-7 bg-brand-500" aria-hidden="true" /> Bourse Régionale des Valeurs Mobilières
            </p>
            <h1 className="text-3xl md:text-[40px] font-extrabold text-navy-700 tracking-tight leading-tight">Marchés BRVM</h1>
            <p className="mt-1 text-[15px] text-slate-500">{isLoading ? 'Chargement des cours…' : `${rawStocks.length} actions · cours de la dernière séance`}</p>
          </div>

          <div className="flex flex-wrap gap-3">
            {marketIndices.map(idx => (
              <Link key={idx.id} to="/indices" className="group rounded-xl bg-white ring-1 ring-navy-700/10 px-4 py-3 min-w-[150px] hover:ring-navy-700/30 transition">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 group-hover:text-brand-700 transition-colors">{INDEX_LABEL[idx.index_name] ?? idx.index_name}</p>
                <p className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-[22px] font-extrabold text-navy-700 tabular-nums">{fmt2(idx.index_value)}</span>
                  <span className={`text-[13px] font-bold tabular-nums ${toneText(idx.daily_change_percent)}`}>{fmtPct(idx.daily_change_percent)}</span>
                </p>
              </Link>
            ))}
            <div className="rounded-xl bg-white ring-1 ring-navy-700/10 px-4 py-3 min-w-[230px] flex flex-col gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Ampleur du marché</p>
              <div className="flex h-2 rounded-full overflow-hidden gap-0.5" role="img" aria-label={`${breadth.up} hausses, ${breadth.fl} stables, ${breadth.dn} baisses`}>
                <span className="bg-green-600" style={{ width: `${breadth.upW}%` }} />
                <span className="bg-slate-300" style={{ width: `${breadth.flW}%` }} />
                <span className="bg-red-600" style={{ width: `${breadth.dnW}%` }} />
              </div>
              {isLoading ? (
                <p className="h-5 w-40 rounded bg-slate-100 animate-pulse" aria-hidden="true" />
              ) : (
              <p className="flex gap-3 text-[13px] font-semibold">
                <button type="button" onClick={() => { setMove(m => (m === 'up' ? 'all' : 'up')); setDisplay('table'); }} className="text-green-700 hover:underline cursor-pointer">{breadth.up} hausses</button>
                <span className="text-slate-500">{breadth.fl} stables</span>
                <button type="button" onClick={() => { setMove(m => (m === 'down' ? 'all' : 'down')); setDisplay('table'); }} className="text-red-600 hover:underline cursor-pointer">{breadth.dn} baisses</button>
              </p>
              )}
            </div>
          </div>
        </div>

        {/* ── Barre d'outils ── */}
        <div className="rounded-2xl bg-white ring-1 ring-navy-700/10 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="relative flex-[1_1_300px]" data-tour="markets-search">
              <span className="sr-only">Rechercher une action</span>
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-slate-400 pointer-events-none" aria-hidden="true" />
              <input type="search" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Rechercher (SNTS, Sonatel, banque…)"
                className={`${fieldCls} h-11 pl-10`} />
            </label>

            {/* Vues du tableau */}
            {display === 'table' && (
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Colonnes du tableau">
                {VIEWS.map(v => (
                  <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}
                    className={`h-9 px-3.5 rounded-md text-sm font-semibold transition cursor-pointer ${view === v.key ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}

            {/* Mode d'affichage */}
            <div className="flex gap-1 rounded-lg bg-navy-700/[0.06] p-1" role="group" aria-label="Affichage" data-tour="markets-display">
              {DISPLAYS.map(({ key, label, icon: Icon, id }) => (
                <button key={key} id={id} type="button" aria-pressed={display === key} onClick={() => setDisplay(key)}
                  className={`flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold transition cursor-pointer ${display === key ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-white'}`}>
                  <Icon className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 ml-auto" data-tour="markets-filters">
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Variation du jour">
                <button type="button" aria-pressed={move === 'up'} onClick={() => setMove(m => (m === 'up' ? 'all' : 'up'))}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-[13px] font-semibold transition cursor-pointer ${move === 'up' ? 'bg-green-700 text-white' : 'text-green-700 hover:bg-white'}`}>
                  <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" /> En hausse
                </button>
                <button type="button" aria-pressed={move === 'down'} onClick={() => setMove(m => (m === 'down' ? 'all' : 'down'))}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-[13px] font-semibold transition cursor-pointer ${move === 'down' ? 'bg-red-600 text-white' : 'text-red-600 hover:bg-white'}`}>
                  <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" /> En baisse
                </button>
              </div>
              <button type="button" aria-expanded={showSectors} aria-controls="sector-panel"
                onClick={() => setShowSectors(v => !v)}
                className={`inline-flex items-center gap-2 h-9 rounded-lg px-3 text-sm font-semibold transition cursor-pointer ${showSectors ? 'bg-navy-700 text-white' : 'text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40'}`}>
                <Layers className="w-4 h-4" aria-hidden="true" /> Secteurs
                {selectedSector !== 'all' && <span className="rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-navy-900">1</span>}
                <ChevronDown className={`w-4 h-4 transition-transform ${showSectors ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              <button id="screener-section" type="button" aria-expanded={showAdvancedFilters}
                onClick={() => { setShowAdvancedFilters(v => !v); markScreenerUsed(); }}
                className={`inline-flex items-center gap-2 h-9 rounded-lg px-3 text-sm font-semibold transition cursor-pointer ${showAdvancedFilters ? 'bg-navy-700 text-white' : 'text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40'}`}>
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> Filtres
                {activeFiltersCount > 0 && <span className="rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-navy-900">{activeFiltersCount}</span>}
              </button>
              <button type="button" onClick={() => setShowComparison(true)}
                className="inline-flex items-center gap-2 h-9 rounded-lg bg-brand-500 px-3.5 text-sm font-bold text-navy-900 hover:bg-brand-400 transition cursor-pointer">
                <Scale className="w-4 h-4" aria-hidden="true" /> Comparer
                {comparisonStocks.length > 0 && <span className="rounded-full bg-navy-700 px-1.5 text-[11px] font-bold text-white tabular-nums">{comparisonStocks.length}</span>}
              </button>
            </div>
          </div>

          {/* Secteurs — repliés derrière le bouton « Secteurs » */}
          {showSectors ? (
            <div id="sector-panel" className="pt-3.5 border-t border-navy-700/10">
              <div className="flex flex-wrap gap-2">
              {[{ key: 'all', label: 'Tous les secteurs', n: searched.length }, ...sectorChips.map(([k, n]) => ({ key: k, label: sectorLabel(k), n }))].map(c => {
                const on = selectedSector === c.key;
                return (
                  <button key={c.key} type="button" aria-pressed={on} onClick={() => setSelectedSector(c.key)}
                    className={`h-[34px] px-3 rounded-full text-[13px] font-semibold transition cursor-pointer ${on ? 'bg-navy-700 text-white' : 'bg-white text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40'}`}>
                    {c.label} <span className="opacity-70 font-medium">{c.n}</span>
                  </button>
                );
              })}
              {(activeFiltersCount > 0 || selectedSector !== 'all' || move !== 'all' || searchTerm) && (
                <button type="button" onClick={resetFilters} className="h-[34px] px-2 text-[13px] font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">Tout effacer</button>
              )}
            </div>
            </div>
          ) : (selectedSector !== 'all' || activeFiltersCount > 0) && (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-slate-500">Filtres actifs :</span>
              {selectedSector !== 'all' && (
                <button type="button" onClick={() => setSelectedSector('all')} aria-label={`Retirer le filtre ${sectorLabel(selectedSector)}`}
                  className="inline-flex items-center gap-1 rounded-full bg-navy-700 pl-3 pr-2 h-7 font-semibold text-white cursor-pointer">
                  {sectorLabel(selectedSector)} <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={resetFilters} className="px-1 font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">Tout effacer</button>
            </div>
          )}

          {/* Filtres avancés (serveur) */}
          {showAdvancedFilters && (
            <section id="nudge-screener-panel" className="pt-4 border-t border-navy-700/10" aria-label="Filtres avancés">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {[
                  { label: 'Capitalisation (FCFA)', hint: '1 Md = 1 000 000 000', min: minMarketCap, max: maxMarketCap, setMin: setMinMarketCap, setMax: setMaxMarketCap },
                  { label: 'Ratio P/E', hint: 'Valeurs courantes : 10 à 20', min: minPE, max: maxPE, setMin: setMinPE, setMax: setMaxPE },
                  { label: 'Rendement du dividende (%)', hint: 'Valeurs courantes : 2 à 10 %', min: minDividend, max: maxDividend, setMin: setMinDividend, setMax: setMaxDividend },
                ].map(f => (
                  <fieldset key={f.label}>
                    <legend className="text-sm font-bold text-navy-700 mb-2">{f.label}</legend>
                    <div className="grid grid-cols-2 gap-2">
                      <input type="number" inputMode="decimal" placeholder="Min" aria-label={`${f.label} minimum`} value={f.min ?? ''} onChange={e => f.setMin(e.target.value ? parseFloat(e.target.value) : undefined)} className={fieldCls} />
                      <input type="number" inputMode="decimal" placeholder="Max" aria-label={`${f.label} maximum`} value={f.max ?? ''} onChange={e => f.setMax(e.target.value ? parseFloat(e.target.value) : undefined)} className={fieldCls} />
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5">{f.hint}</p>
                  </fieldset>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* ── Contenu ── */}
        {isLoading && display !== 'map' && <ScreenerSkeleton />}
        {!isLoading && display !== 'map' && (
          <div data-tour="markets-list">
        {display === 'table' && (
          <ScreenerTable
            stocks={stocks}
            total={rawStocks.length}
            series={series}
            seriesLoading={seriesLoading}
            view={view}
            isInComparison={isInComparison}
            onToggleComparison={toggleComparison}
            isWatched={isWatched}
            onToggleWatch={handleToggleWatchlist}
          />
        )}
        {display === 'cards' && (
          <StockCardsWall stocks={stocks} series={series} seriesLoading={seriesLoading} isInComparison={isInComparison} onToggleComparison={toggleComparison} />
        )}
          </div>
        )}
        {display === 'map' && (
          <div id="heatmap-section"><BRVMMarketMap stocks={stocks} loading={isLoading} /></div>
        )}

        <p className="text-xs text-slate-500">
          Cours de la dernière séance BRVM. Performances en glissement (1 an = 12 mois glissants), cours ajustés des fractionnements.{' '}
          {isLoggedIn && watchlist.length > 0 && <Link to="/watchlist" className="font-semibold text-navy-700 hover:text-brand-700">Ma watchlist ({watchlist.length}) <ChevronRight className="inline w-3 h-3" aria-hidden="true" /></Link>}
        </p>
      </div>

      {/* ── Panneau de sélection pour comparer (bas d'écran) ── */}
      {comparisonStocks.length > 0 && !showComparison && (
        <div className="fixed inset-x-0 bottom-16 lg:bottom-4 z-40 px-3 pointer-events-none">
          <div className="pointer-events-auto mx-auto max-w-3xl flex items-center gap-3 rounded-2xl bg-navy-700 px-4 py-3 shadow-2xl shadow-navy-900/30">
            <Scale className="hidden sm:block w-5 h-5 text-brand-400 shrink-0" aria-hidden="true" />
            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
              {comparisonStocks.map(s => (
                <span key={s.id} className="inline-flex items-center gap-1 rounded-md bg-white/10 pl-2 pr-1 py-1 text-xs font-bold text-white shrink-0">
                  {s.symbol}
                  <button type="button" onClick={() => removeFromComparison(s.id)} aria-label={`Retirer ${s.symbol}`} className="p-0.5 rounded text-white/60 hover:text-white cursor-pointer"><X className="w-3 h-3" /></button>
                </span>
              ))}
              {comparisonStocks.length < 2 && <span className="text-xs text-navy-200 shrink-0">Ajoutez au moins une autre action</span>}
            </div>
            <button type="button" onClick={() => setShowComparison(true)}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-bold text-navy-900 hover:bg-brand-400 transition cursor-pointer">
              Comparer ({comparisonStocks.length})
            </button>
          </div>
        </div>
      )}

      {/* ── Comparateur (fenêtre) ── */}
      {showComparison && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="comparison-title">
          <div className="absolute inset-0 bg-navy-900/60 backdrop-blur-[2px]" onClick={closeComparison} aria-hidden="true" />
          <div className="relative w-full max-w-6xl h-[92vh] supports-[height:100dvh]:h-[92dvh] sm:h-[90vh] sm:supports-[height:100dvh]:h-[90vh] overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl shadow-navy-900/30 flex flex-col">
            <div className="h-1 bg-brand-500 shrink-0" aria-hidden="true" />
            <Suspense fallback={<div className="flex-1 flex items-center justify-center"><LoadingSpinner text="Ouverture du comparateur…" /></div>}>
              <StockComparison
                stocks={comparisonStocks}
                allStocks={rawStocks}
                onRemove={removeFromComparison}
                onAdd={addToComparison}
                onClose={closeComparison}
                comparisonLimit={comparisonLimit}
                series={series}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

/** Squelette de la liste pendant le premier chargement (garde la mise en page stable). */
function ScreenerSkeleton() {
  return (
    <div className="rounded-2xl bg-white ring-1 ring-navy-700/10 overflow-hidden" role="status" aria-live="polite">
      <span className="sr-only">Chargement des marchés…</span>
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3 border-b border-navy-700/5 last:border-0 animate-pulse" aria-hidden="true">
          <div className="w-9 h-9 rounded-lg bg-slate-100 shrink-0" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="h-3.5 w-20 rounded bg-slate-200" />
            <div className="h-3 w-40 max-w-full rounded bg-slate-100" />
          </div>
          <div className="hidden sm:block h-3.5 w-16 rounded bg-slate-100" />
          <div className="h-3.5 w-14 rounded bg-slate-200" />
        </div>
      ))}
    </div>
  );
}
