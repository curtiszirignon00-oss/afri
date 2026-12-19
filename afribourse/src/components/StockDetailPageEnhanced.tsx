import React, { Suspense, useEffect, useState, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import { lazyWithRetry as lazy } from '../lib/lazyWithRetry';
import { Link, useParams, useLocation, useNavigate } from 'react-router-dom';
import { trackStockViewed } from '../lib/amplitude';
import { metaPixel } from '../utils/metaPixel';
import { ArrowLeft, TrendingUp, TrendingDown, Wallet, AlertTriangle, Star, Bell, Scale, X as XIcon, Loader2, Info, BarChart3, Newspaper, ShoppingCart, LineChart, Trophy } from 'lucide-react';
import { apiFetch, useStocks, type Stock as ApiStock } from '../hooks/useApi';
import toast from 'react-hot-toast';
import { API_BASE_URL, authFetch } from '../config/api';
import { Stock, Portfolio, WatchlistItem } from '../types';
import PriceAlertModal from './price-alerts/PriceAlertModal';
import PriceAlertList from './price-alerts/PriceAlertList';
import StockQuickSearch from './stock/StockQuickSearch';
import { useEmailVerificationPhase } from '../hooks/useEmailVerificationPhase';
import EmailVerificationModal from './EmailVerificationModal';
import { getStockLogo } from '../utils/stockLogos';
import { useAuth } from '../contexts/AuthContext';
import StockComparison from './markets/StockComparison';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import PageTour from '../onboarding/PageTour';
import JourneyBanner from '../onboarding/JourneyBanner';
import { stockTour } from '../onboarding/tours';

// Composants utilisés au render initial — eager
import StockChartNew from './stock/StockChartNew';
import { StockAnalystChat } from './stock/StockAnalystChat';
import { useScreenerSeries } from './markets/screenerUtils';
import type { TabId } from './stock/StockTabs';
import { BRVM_NEWS } from '../data/brvm2026News';
import { findNewsByTicker } from '../data/newsData';

// Contenus des onglets — lazy: seul l'onglet actif est chargé
const StockOverview = lazy(() => import('./stock/StockOverview'));
const StockNews = lazy(() => import('./stock/StockNews'));
import StockArticlesLinks from './stock/StockArticlesLinks';
const StockFundamentals = lazy(() => import('./stock/StockFundamentals'));
const StockAnalysis = lazy(() => import('./stock/StockAnalysis'));
import { convertToLightweightData } from '../utils/simpleLightweightAdapter';
import { hasBRVMSessionStarted } from '../utils/brvmSession';

// Import des hooks
import {
  useStockHistory,
  useStockFundamentals,
  useCompanyInfo,
  useStockNews,
  useAnnualFinancials,
} from '../hooks/useStockDetails';
import { useStockPageNudge, markComparatorUsed } from '../hooks/useNudgeTriggers';
import { flashButton, highlightSection, focusInput } from '../utils/nudgeUtils';
import { Period } from '../services/stockApi';
import type { StockSplit } from '../services/stockApi';
import { requestReviewPrompt } from '../lib/reviewPrompt';


export default function StockDetailPageEnhanced() {
  const { symbol } = useParams<{ symbol: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  // Récupérer le stock depuis le state ou depuis l'API
  const [stock, setStock] = useState<Stock | null>(location.state as Stock || null);
  // État local
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBuying, setIsBuying] = useState(false);
  const [isInWatchlist, setIsInWatchlist] = useState(false);
  const [isTogglingWatchlist, setIsTogglingWatchlist] = useState(false);
  const [isAlertModalOpen, setIsAlertModalOpen] = useState(false);

  // Multi-wallet support - Challenge AfriBourse 2026
  const [walletMode, setWalletMode] = useState<'SANDBOX' | 'CONCOURS'>('SANDBOX');

  // Onboarding guidé nouveaux utilisateurs
  const onboardingGuide = useOnboardingGuideContext();
  // Parcours de démarrage, étape 1 : l'utilisateur a choisi cette action sur /markets et va l'acheter.
  const firstBuy = onboardingGuide.stage === 'achat';
  // Version du guide figée à l'ouverture : après l'achat, on n'enchaîne pas un second guide sur la même page.
  const tourFirstBuy = React.useRef(firstBuy).current;
  const onboardingRef = React.useRef(onboardingGuide);
  React.useEffect(() => { onboardingRef.current = onboardingGuide; });

  // (Achat déjà fait avant le parcours : vérifié une fois au chargement par OnboardingGuideProvider.)
  // Nudges contextuels — déclenchés au mount une fois le stock chargé
  useStockPageNudge(symbol ?? '', stock, isInWatchlist, {
    OPEN_WATCHLIST: () => {
      flashButton('nudge-watchlist-btn');
      void handleToggleWatchlist();
      toast('Action ajoutée à ta watchlist', {
        duration: 4000,
        style: { background: '#0B375C', color: '#fff', fontWeight: '600', borderRadius: '12px' },
      });
    },
    OPEN_ALERT_MODAL: () => {
      flashButton('nudge-alert-btn');
      setIsAlertModalOpen(true);
      toast('Crée ton alerte de prix dans le formulaire', {
        duration: 4000,
        style: { background: '#0B375C', color: '#fff', fontWeight: '600', borderRadius: '12px' },
      });
    },
    OPEN_COMPARATOR: () => {
      openComparison();
      markComparatorUsed();
      flashButton('nudge-compare-btn');
      setTimeout(() => {
        highlightSection('nudge-comparison-panel', true);
        focusInput('nudge-compare-search');
        toast('Comparateur ouvert — ajoute une action à comparer', {
          duration: 5000,
          style: { background: '#0B375C', color: '#fff', fontWeight: '600', borderRadius: '12px' },
        });
      }, 350);
    },
  });

  // État pour les onglets et période
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [selectedPeriod, setSelectedPeriod] = useState<Period>('1Y');
  const [chartVariation, setChartVariation] = useState<{ percent: number; isPositive: boolean } | null>(null);

  // Hooks React Query pour charger les données
  // enabled: !!symbol empêche les requêtes si symbol est vide
  // Vue du graphique : cours bruts, tels que cotés (défaut — le fractionnement se voit sur les
  // bougies) ou ajustés à la base actuelle. L'historique est toujours chargé AJUSTÉ : les
  // performances et l'analyse en dépendent ; la vue Brut est reconstituée par le graphique.
  const [priceAdjusted, setPriceAdjustedState] = useState(() => {
    try { return localStorage.getItem('afb_chart_price_view') === 'adjusted'; } catch { return false; }
  });
  const setPriceAdjusted = (v: boolean) => {
    setPriceAdjustedState(v);
    try { localStorage.setItem('afb_chart_price_view', v ? 'adjusted' : 'raw'); } catch { /* navigation privée */ }
  };
  const { data: historyData, isLoading: historyLoading } = useStockHistory(symbol || '', selectedPeriod, true);
  // Derniers fractionnements connus : la bascule reste affichée pendant le rechargement
  const splitsRef = useRef<StockSplit[]>([]);
  const splitsSymbolRef = useRef<string | undefined>(symbol);
  if (splitsSymbolRef.current !== symbol) { splitsSymbolRef.current = symbol; splitsRef.current = []; }
  if (historyData?.splits) splitsRef.current = historyData.splits;
  const { data: fundamentals, isLoading: fundamentalsLoading } = useStockFundamentals(symbol || '');
  const { data: companyInfo } = useCompanyInfo(symbol || '');
  const { data: newsData, isLoading: newsLoading } = useStockNews(symbol || '', 10);
  const brvmNewsCount = symbol ? BRVM_NEWS.filter(a => a.tickers.some(t => t.ticker === symbol || t.ticker === symbol.split(' ')[0])).length : 0;
  const hasFundamentalsCard = !!findNewsByTicker(symbol || '');
  const newsCount = (newsData?.length || 0) + brvmNewsCount + (hasFundamentalsCard ? 1 : 0);
  const { data: annualFinancialsData } = useAnnualFinancials(symbol || '', 5);

  // Panneau « Passer un ordre » (sous le bouton sur ordinateur, tiroir sur mobile) — avant les early returns
  const [orderOpen, setOrderOpen] = useState(false);
  const orderRef = useRef<HTMLDivElement>(null);
  const [showSimba, setShowSimba] = useState(false);
  // Un seul panneau flottant à la fois (ordre ou SIMBA)
  const openOrder = () => { setShowSimba(false); setOrderOpen(true); };
  /** Halo qui attire l'œil sur le bouton d'ordre pendant les premières secondes de la visite */
  const [orderHint, setOrderHint] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOrderHint(false), 4000);
    return () => clearTimeout(t);
  }, []);
  const openSimba = () => { setOrderOpen(false); setShowSimba(true); };
  // Mobile : la page ne défile pas derrière un panneau ouvert
  useEffect(() => {
    if (!(orderOpen || showSimba) || window.innerWidth >= 1024) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [orderOpen, showSimba]);
  // Tiroir mobile : glisser la poignée vers le bas pour fermer
  const sheetStartY = useRef<number | null>(null);
  const [sheetDrag, setSheetDrag] = useState(0);
  useEffect(() => {
    if (!orderOpen) return;
    const onDown = (e: MouseEvent) => {
      // Sur ordinateur : clic hors du panneau = fermeture (le tiroir mobile a son propre fond)
      if (window.innerWidth >= 1024 && orderRef.current && !orderRef.current.contains(e.target as Node)) setOrderOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOrderOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [orderOpen]);
  const [showEmailVerifModal, setShowEmailVerifModal] = useState(false);
  const { phase: emailPhase } = useEmailVerificationPhase();

  // Comparaison de titres
  const { userProfile } = useAuth();
  const COMPARISON_LIMITS: Record<string, number> = {
    free: 2, premium: 4, 'investisseur-plus': Infinity, pro: Infinity, max: Infinity,
  };
  const subscriptionTier = (userProfile as any)?.subscriptionTier || 'free';
  const comparisonLimit = COMPARISON_LIMITS[subscriptionTier] ?? 2;

  const [showComparison, setShowComparison] = useState(false);
  const [comparisonStocks, setComparisonStocks] = useState<ApiStock[]>([]);
  // Toutes les actions (ajout au comparateur) + performances pour le tableau comparatif
  const { data: allStocks = [] } = useStocks({});
  const { data: screenerSeries } = useScreenerSeries();
  useEffect(() => {
    if (!showComparison) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowComparison(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showComparison]);

  useEffect(() => {
    if (symbol) {
      trackStockViewed(symbol, 'BRVM');
      metaPixel.viewContent(symbol);
    }
  }, [symbol]);

  // Charger le stock depuis l'API à chaque changement de symbole
  useEffect(() => {
    if (!symbol) return;

    // Si location.state correspond déjà au bon symbole, on l'utilise directement
    const stateStock = location.state as Stock | null;
    if (stateStock?.symbol === symbol) {
      setStock(stateStock);
      setLoading(false);
      return;
    }

    setStock(null);
    setLoading(true);
    setError(null);

    async function loadStock() {
      try {
        const stockData = await apiFetch<Stock>(`/stocks/${symbol}`);
        setStock(stockData);
      } catch (err) {
        console.error("Erreur chargement stock:", err);
        setError("Impossible de charger les informations de l'action");
      } finally {
        setLoading(false);
      }
    }

    void loadStock();
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  // Charger portfolio et watchlist status
  useEffect(() => {
    // S'assurer qu'on a un stock avant de charger
    if (!stock) return;

    // Capturer la valeur de stock pour éviter les problèmes de null check
    const currentStock = stock;

    async function loadData() {
      // Ne pas remettre loading à true ici, sinon on affiche le spinner
      setError(null);
      try {
        const [portfolioRes, watchlistRes] = await Promise.all([
          authFetch(`${API_BASE_URL}/portfolios/my?wallet_type=${walletMode}`),
          authFetch(`${API_BASE_URL}/watchlist/my`)
        ]);

        // Portfolio
        if (portfolioRes.ok) {
          const portfolioData = await portfolioRes.json();
          setPortfolio({
            id: portfolioData.id,
            userId: portfolioData.userId || '',
            name: portfolioData.name || 'Mon Portfolio',
            initial_balance: portfolioData.initial_balance || 0,
            cash_balance: portfolioData.cash_balance,
            wallet_type: portfolioData.wallet_type,
            positions: portfolioData.positions || []
          });
        } else if (portfolioRes.status === 401 || portfolioRes.status === 404) {
          setPortfolio(null);
        }

        // Watchlist
        if (watchlistRes.ok) {
          const watchlistItems: WatchlistItem[] = await watchlistRes.json();
          const found = watchlistItems.some(item => item.stock_ticker === currentStock.symbol);
          setIsInWatchlist(found);
        } else {
          setIsInWatchlist(false);
        }
      } catch (err: any) {
        console.error("Erreur chargement données:", err);
        setError("Impossible de charger certaines informations.");
      }
    }

    // Appeler la fonction async sans retourner la promesse
    void loadData();
  }, [stock?.symbol, symbol, stock, walletMode]);

  // Horloge à la minute : la bougie du jour n'existe qu'après le fixing
  // d'ouverture (09h45 GMT). Sans ce tick, une page ouverte avant l'ouverture
  // ne verrait pas la bougie apparaître (aucun refetchInterval sur ces requêtes).
  const [minuteTick, setMinuteTick] = React.useState(0);
  React.useEffect(() => {
    const id = setInterval(() => setMinuteTick(t => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // Préparer les données pour lightweight-charts (mémoïsées)
  // Ajoute/met à jour le dernier point avec le prix actuel pour éviter un décalage
  const lightweightData = React.useMemo(() => {
    if (!historyData?.data || historyData.data.length === 0) return [];
    const converted = convertToLightweightData(historyData.data);
    if (stock && converted.length > 0) {
      const lastPoint = converted[converted.length - 1];
      const todayStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

      if (lastPoint.time === todayStr) {
        // Même jour : mettre à jour le close avec le prix actuel
        lastPoint.close = stock.current_price;
        lastPoint.high = Math.max(lastPoint.high, stock.current_price);
        lastPoint.low = Math.min(lastPoint.low, stock.current_price);
      } else if (todayStr > lastPoint.time && hasBRVMSessionStarted()) {
        // Jour suivant : nouveau point avec le prix actuel.
        //
        // Conditionné au fixing d'ouverture (09h45 GMT, lun–ven) : avant, aucune
        // transaction n'a eu lieu, `current_price` est encore la clôture de la
        // veille et `previous_close` celle de l'avant-veille — la bougie
        // rejouait donc la séance précédente. Hors séance (week-end, avant
        // 09h45), on n'affiche aucune bougie du jour.
        //
        // open = clôture de la veille (proxy) pour que la bougie du jour montre
        // le mouvement au lieu d'un trait plat open=high=low=close.
        const open = stock.previous_close || stock.current_price;
        converted.push({
          date: todayStr,
          time: todayStr,
          open,
          high: Math.max(open, stock.current_price),
          low: Math.min(open, stock.current_price),
          close: stock.current_price,
          volume: stock.volume ?? 0,
        });
      }
    }
    return converted;
  }, [historyData?.data, stock?.current_price, stock?.volume, minuteTick]);

  // Afficher un loader si le stock est en cours de chargement
  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 flex justify-center items-center min-h-screen">
        <div className="animate-spin rounded-full h-10 w-10 border-[3px] border-navy-100 border-t-brand-500"></div>
      </div>
    );
  }

  // Afficher une erreur si le stock n'a pas pu être chargé
  if (!stock) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="py-16 text-center border-y border-navy-700/10">
          <p className="text-xl font-extrabold text-navy-700 mb-2">Action introuvable</p>
          <p className="text-slate-600">Impossible de charger les informations de l'action {symbol}.</p>
          <Link to="/markets" className="mt-6 inline-flex items-center gap-2 rounded-lg bg-navy-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-navy-800">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Retour aux marchés
          </Link>
        </div>
      </div>
    );
  }

  // Handler pour le toggle watchlist
  async function handleToggleWatchlist() {
    if (!stock) return;

    setIsTogglingWatchlist(true);
    setError(null);
    const currentStatus = isInWatchlist;
    const url = `${API_BASE_URL}/watchlist/my${currentStatus ? `/${stock.symbol}` : ''}`;
    const method = currentStatus ? 'DELETE' : 'POST';

    try {
      const response = await authFetch(url, {
        method: method,
        headers: currentStatus ? {} : { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: currentStatus ? null : JSON.stringify({ stockTicker: stock.symbol }),
      });

      if (response.status === 401) {
        toast.error("Veuillez vous connecter pour gérer la watchlist.");
        setIsTogglingWatchlist(false);
        return;
      }

      if (!response.ok && response.status !== 204) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Erreur serveur watchlist');
      }

      const newStatus = !currentStatus;
      setIsInWatchlist(newStatus);
      toast.success(newStatus ? 'Action ajoutée à la watchlist !' : 'Action retirée de la watchlist.');
    } catch (err: any) {
      console.error("Erreur watchlist toggle:", err);
      toast.error(`Erreur : ${err.message}`);
    } finally {
      setIsTogglingWatchlist(false);
    }
  }

  // Handler pour l'achat
  async function handleBuy() {
    if (!stock || isBuying) return;
    if (emailPhase >= 2) { setShowEmailVerifModal(true); return; }

    if (!portfolio) {
      return toast.error("Connectez-vous et créez un portefeuille pour acheter.");
    }
    const totalCost = quantity * stock.current_price;
    if (totalCost > portfolio.cash_balance) {
      return toast.error("Fonds insuffisants.");
    }

    // 1. Optimistic update immédiat — solde et position mis à jour avant l'appel réseau
    setPortfolio(prev => {
      if (!prev) return prev;
      const existingPos = prev.positions.find(p => p.stock_ticker === stock.symbol);
      const newPositions: typeof prev.positions = existingPos
        ? prev.positions.map(p =>
            p.stock_ticker === stock.symbol
              ? { ...p, quantity: p.quantity + quantity }
              : p
          )
        : [...prev.positions, {
            id: `optimistic-${stock.symbol}`,
            portfolioId: prev.id,
            stock_ticker: stock.symbol,
            quantity,
            average_buy_price: stock.current_price,
          }];
      return { ...prev, cash_balance: prev.cash_balance - totalCost, positions: newPositions };
    });

    // 2. Requête réseau (isBuying empêche le double-clic pendant le vol)
    setIsBuying(true);
    setError(null);

    try {
      const response = await authFetch(`${API_BASE_URL}/portfolios/my/buy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          stockTicker: stock.symbol,
          quantity: quantity,
          pricePerShare: stock.current_price,
          walletType: walletMode,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || result.message || "Erreur lors de l'achat");
      }

      const walletLabel = walletMode === 'CONCOURS' ? '(Challenge)' : '(Simulation)';
      toast.success(`Achat de ${quantity} action(s) de ${stock.symbol} réussi ! ${walletLabel}`);
      requestReviewPrompt('trade');

      // Onboarding uniquement après confirmation serveur
      if (onboardingRef.current.isActive && !onboardingRef.current.steps.achat) {
        onboardingRef.current.completeStep('achat');
      }

      // Sync serveur en arrière-plan
      authFetch(`${API_BASE_URL}/portfolios/my?wallet_type=${walletMode}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data) setPortfolio({
            id: data.id,
            userId: data.userId || '',
            name: data.name || 'Mon Portfolio',
            initial_balance: data.initial_balance || 0,
            cash_balance: data.cash_balance,
            wallet_type: data.wallet_type,
            positions: data.positions || [],
          });
        })
        .catch(() => {});
    } catch (error: any) {
      console.error("Erreur achat:", error);
      toast.error(error.message);
      setError(error.message);
      // Rollback : recharger le vrai état du serveur
      authFetch(`${API_BASE_URL}/portfolios/my?wallet_type=${walletMode}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data) setPortfolio({
            id: data.id,
            userId: data.userId || '',
            name: data.name || 'Mon Portfolio',
            initial_balance: data.initial_balance || 0,
            cash_balance: data.cash_balance,
            wallet_type: data.wallet_type,
            positions: data.positions || [],
          });
        })
        .catch(() => {});
    } finally {
      setIsBuying(false);
    }
  }

  // Fonctions utilitaires
  function formatNumber(num: number): string {
    return new Intl.NumberFormat('fr-FR').format(num);
  }

  const totalCost = stock ? quantity * stock.current_price : 0;

  // Le serveur refuse aussi ces ordres ; l'interface l'annonce avant la tentative
  const tradingBlockedReason = !stock
    ? null
    : stock.is_active === false
      ? "Ce titre n'est plus coté à la BRVM : aucun ordre n'est possible."
      : stock.trading_suspended_at
        ? "Cotation suspendue par la BRVM jusqu'à nouvel ordre : les ordres sont bloqués."
        : null;

  function openComparison() {
    if (!stock) return;
    setComparisonStocks([stock as unknown as ApiStock]);
    setShowComparison(true);
  }

  function addToComparison(s: ApiStock) {
    if (comparisonStocks.length >= comparisonLimit) {
      toast.error(
        `Limite atteinte (${comparisonLimit === Infinity ? '∞' : comparisonLimit} titres max).${subscriptionTier === 'free' || subscriptionTier === 'premium' ? ' Passez à un plan supérieur.' : ''}`,
        { duration: 4000 }
      );
      return;
    }
    if (comparisonStocks.some(cs => cs.id === s.id)) return;
    setComparisonStocks(prev => [...prev, s]);
  }

  function removeFromComparison(stockId: string) {
    const next = comparisonStocks.filter(s => s.id !== stockId);
    setComparisonStocks(next);
    if (next.length === 0) setShowComparison(false);
  }

  function closeComparison() {
    setShowComparison(false);
    setComparisonStocks([]);
  }

  const ogImageUrl = `https://afribourse-api.onrender.com/api/og/image/stock/${symbol ?? ''}`;
  const ogPageUrl  = `https://www.africbourse.com/stock/${(symbol ?? '').toUpperCase()}`;
  // Titre Google : nom de la société + ticker (le prix reste dans og:title pour les partages)
  const seoTitle = stock
    ? `${stock.symbol} — ${stock.company_name} : cours de l'action, analyse BRVM | AfriBourse`
    : `${symbol} — cours de l'action BRVM | AfriBourse`;
  const ogTitle = stock
    ? `${stock.symbol} — ${new Intl.NumberFormat('fr-FR').format(stock.current_price)} FCFA (${stock.daily_change_percent >= 0 ? '+' : ''}${stock.daily_change_percent?.toFixed(2)}%) | AfriBourse`
    : `${symbol} — AfriBourse`;
  const ogDescription = stock
    ? `Action ${stock.company_name} (${stock.symbol}) sur la BRVM : cours en temps réel, graphiques, fondamentaux, analyses et actualités.`
    : `Retrouvez le cours de ${symbol} sur AfriBourse.`;

  // ── Navigation latérale (remplace la barre d'onglets) ──
  const SECTIONS: { id: TabId; label: string; icon: typeof Info }[] = [
    { id: 'overview', label: "Vue d'ensemble", icon: Info },
    { id: 'analysis', label: 'Analyse', icon: TrendingUp },
    { id: 'fundamentals', label: 'Fondamentaux', icon: BarChart3 },
    { id: 'news', label: 'Actualités', icon: Newspaper },
  ];

  const pct = chartVariation ? chartVariation.percent : stock.daily_change_percent;
  const positive = chartVariation ? chartVariation.isPositive : (pct ?? 0) >= 0;
  const logo = getStockLogo(stock.symbol, stock.logo_url);
  const insufficient = !!portfolio && totalCost > portfolio.cash_balance;

  // ── Actions de la page affichées dans la barre du graphique ──
  const chartActions = (
    <>
      <button id="nudge-watchlist-btn" type="button" onClick={handleToggleWatchlist} disabled={isTogglingWatchlist} aria-pressed={isInWatchlist}
        className={`h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold transition-colors disabled:opacity-50 ${isInWatchlist ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04]'}`}
        title="Ajouter à / retirer de votre watchlist">
        <Star className={`w-4 h-4 ${isInWatchlist ? 'fill-brand-500 text-brand-500' : ''}`} aria-hidden="true" /> {isInWatchlist ? 'Suivie' : 'Suivre'}
      </button>
      <button id="nudge-alert-btn" type="button" onClick={() => setIsAlertModalOpen(true)}
        className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04] transition-colors"
        title="Être prévenu quand le cours atteint un prix">
        <Bell className="w-4 h-4" aria-hidden="true" /> Alerte
      </button>
      <button id="nudge-compare-btn" type="button" onClick={showComparison ? closeComparison : openComparison} aria-pressed={showComparison}
        className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-semibold text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04] transition-colors"
        title="Comparer avec d'autres actions">
        <Scale className="w-4 h-4" aria-hidden="true" /> Comparer
      </button>
    </>
  );

  // ── Formulaire d'ordre (panneau sous le bouton sur ordinateur, tiroir sur mobile) ──
  const orderForm = (
    <div className="space-y-4">
      <div className="flex rounded-lg bg-slate-100 p-1" role="group" aria-label="Portefeuille">
        <button type="button" aria-pressed={walletMode === 'SANDBOX'} onClick={() => setWalletMode('SANDBOX')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-sm font-semibold rounded-md transition cursor-pointer ${walletMode === 'SANDBOX' ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
          <LineChart className="w-4 h-4" aria-hidden="true" /> Simulation
        </button>
        <button type="button" aria-pressed={walletMode === 'CONCOURS'} onClick={() => setWalletMode('CONCOURS')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-sm font-semibold rounded-md transition cursor-pointer ${walletMode === 'CONCOURS' ? 'bg-brand-500 text-navy-900 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}>
          <Trophy className="w-4 h-4" aria-hidden="true" /> Challenge
        </button>
      </div>

      {portfolio ? (
        <div className="flex justify-between items-center text-sm py-2 border-b border-navy-700/10">
          <span className="inline-flex items-center gap-2 text-slate-500"><Wallet className="w-4 h-4" aria-hidden="true" /> Liquidités</span>
          <span className="font-bold text-navy-700 tabular-nums">{formatNumber(portfolio.cash_balance)} FCFA</span>
        </div>
      ) : (
        <p className="text-sm text-slate-600 py-2">
          <button type="button" onClick={() => { setOrderOpen(false); navigate('/login'); }} className="font-bold text-brand-700 hover:underline cursor-pointer">Connectez-vous</button> pour simuler un achat.
        </p>
      )}

      <div>
        <label htmlFor="order-quantity" className="block text-sm font-semibold text-navy-700 mb-1.5">Quantité</label>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setQuantity(Math.max(1, quantity - 1))} disabled={!portfolio} aria-label="Diminuer la quantité"
            className="w-11 h-11 rounded-lg ring-1 ring-navy-700/15 text-lg font-bold text-navy-700 hover:ring-navy-700/40 disabled:opacity-40 cursor-pointer">−</button>
          <input id="order-quantity" type="number" min="1" step="1" inputMode="numeric" value={quantity} disabled={!portfolio}
            onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
            className="flex-1 h-11 rounded-lg bg-white px-3 text-center text-lg font-bold text-navy-700 ring-1 ring-navy-700/15 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:bg-slate-50" />
          <button type="button" onClick={() => setQuantity(quantity + 1)} disabled={!portfolio} aria-label="Augmenter la quantité"
            className="w-11 h-11 rounded-lg ring-1 ring-navy-700/15 text-lg font-bold text-navy-700 hover:ring-navy-700/40 disabled:opacity-40 cursor-pointer">+</button>
        </div>
      </div>

      {/* Premier achat du parcours : montants ronds pour ne pas avoir à calculer une quantité */}
      {firstBuy && portfolio && walletMode === 'SANDBOX' && stock.current_price > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1.5">Montant suggéré pour un premier achat</p>
          <div className="grid grid-cols-3 gap-2">
            {[25_000, 50_000, 100_000].map((amount) => {
              const qty = Math.max(1, Math.floor(amount / stock.current_price));
              const on = qty === quantity;
              return (
                <button key={amount} type="button" onClick={() => setQuantity(qty)} aria-pressed={on}
                  className={`h-10 rounded-lg text-sm font-bold tabular-nums transition cursor-pointer ${on ? 'bg-brand-500 text-navy-900' : 'ring-1 ring-navy-700/15 text-navy-700 hover:ring-navy-700/40'}`}>
                  ≈ {(amount / 1000).toLocaleString('fr-FR')} k
                </button>
              );
            })}
          </div>
        </div>
      )}

      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Prix / action</dt><dd className="font-semibold text-navy-700 tabular-nums">{formatNumber(stock.current_price)} FCFA</dd></div>
        <div className="flex justify-between items-baseline pt-2 border-t border-navy-700/10">
          <dt className="font-bold text-navy-700">Total</dt>
          <dd className="text-xl font-extrabold text-navy-700 tabular-nums">{formatNumber(totalCost)} FCFA</dd>
        </div>
      </dl>

      {insufficient && <p className="text-sm text-red-600">Fonds insuffisants pour cet ordre.</p>}
      {tradingBlockedReason && (
        <p className="flex items-start gap-2 text-sm text-brand-800 border-l-4 border-brand-500 bg-brand-50/60 rounded-r-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" /> {tradingBlockedReason}
        </p>
      )}
      {error && (
        <p className="flex items-start gap-2 text-sm text-red-700 border-l-4 border-red-500 bg-red-50 rounded-r-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" /> {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => { void handleBuy(); setOrderOpen(false); }}
        disabled={!portfolio || !!tradingBlockedReason || insufficient || isBuying}
        className="w-full h-12 rounded-lg bg-navy-700 text-white font-bold hover:bg-navy-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        {isBuying ? 'Achat en cours…' : `Acheter ${quantity} action${quantity > 1 ? 's' : ''}`}
      </button>
      <p className="text-[11px] text-slate-400 text-center">
        {walletMode === 'CONCOURS' ? 'Portefeuille du Challenge AfriBourse' : 'Simulation — argent virtuel, sans risque'}
      </p>
    </div>
  );

  return (
    <>
    <Helmet>
      <title>{seoTitle}</title>
      <meta name="description"            content={ogDescription}/>
      {stock && <meta name="keywords" content={`${stock.symbol}, action ${stock.symbol}, cours ${stock.symbol}, ${stock.company_name}, action ${stock.company_name}, ${stock.symbol} BRVM, analyse ${stock.symbol}, BRVM`}/>}
      <meta property="og:type"            content="website"/>
      <meta property="og:site_name"       content="AfriBourse"/>
      <meta property="og:title"           content={ogTitle}/>
      <meta property="og:description"     content={ogDescription}/>
      <meta property="og:image"           content={ogImageUrl}/>
      <meta property="og:image:width"     content="1200"/>
      <meta property="og:image:height"    content="630"/>
      <meta property="og:url"             content={ogPageUrl}/>
      <link rel="canonical"               href={ogPageUrl}/>
      <meta name="twitter:card"           content="summary_large_image"/>
      <meta name="twitter:site"           content="@AfriBourse"/>
      <meta name="twitter:title"          content={ogTitle}/>
      <meta name="twitter:description"    content={ogDescription}/>
      <meta name="twitter:image"          content={ogImageUrl}/>
    </Helmet>
    <div className="min-h-screen bg-slate-50 pb-40 lg:pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">

        {firstBuy && (
          <div className="mb-6">
            <JourneyBanner step={1} title={`Tu as choisi ${stock.symbol} : achète-la !`}>
              Clique sur « Acheter / vendre {stock.symbol} » en bas de l’écran, choisis une quantité puis valide. Tu peux aussi revenir aux marchés pour choisir une autre action.
            </JourneyBanner>
          </div>
        )}
        <PageTour id={tourFirstBuy ? 'stock-first-buy' : 'stock'} steps={stockTour(tourFirstBuy)} enabled={!tourFirstBuy || firstBuy} />

        {/* Retour + recherche */}
        <div className="flex items-center justify-between gap-3 mb-6">
          <Link to="/markets" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-700 transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Marchés
          </Link>
          <StockQuickSearch currentSymbol={symbol} />
        </div>

        {/* ── En-tête de l'action, posé sur la page ── */}
        <header className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 pb-6 border-b border-navy-700/10">
          <div className="flex items-start gap-4 min-w-0">
            {logo ? (
              <img src={logo} alt="" className="w-14 h-14 rounded-xl object-contain bg-white ring-1 ring-navy-700/10 shrink-0"
                onError={e => ((e.target as HTMLImageElement).style.display = 'none')} />
            ) : (
              <span className="w-14 h-14 rounded-xl bg-navy-50 text-navy-700 text-base font-extrabold flex items-center justify-center shrink-0">{stock.symbol.slice(0, 2)}</span>
            )}
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-brand-700">
                {stock.sector ?? 'BRVM'}
              </p>
              <h1 className="text-3xl md:text-4xl font-extrabold text-navy-700 tracking-tight leading-tight">
                {stock.symbol} <span className="text-lg md:text-xl font-semibold text-slate-500">{stock.company_name}</span>
              </h1>
              <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-3xl md:text-4xl font-extrabold text-navy-700 tabular-nums tracking-tight">
                  {formatNumber(stock.current_price)} <span className="text-base font-semibold text-slate-400">FCFA</span>
                </span>
                <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-sm font-bold tabular-nums ${positive ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                  {positive ? <TrendingUp className="w-4 h-4" aria-hidden="true" /> : <TrendingDown className="w-4 h-4" aria-hidden="true" />}
                  {positive ? '+' : ''}{(pct ?? 0).toFixed(2)} %
                </span>
                {chartVariation && <span className="text-xs text-slate-400">sur la période affichée</span>}
              </p>
            </div>
          </div>

        </header>

        {/* ── Graphique (pleine largeur) ── */}
        <div className="py-6" data-tour="stock-chart">
          {!historyLoading && lightweightData.length === 0 ? (
            <div className="flex flex-col justify-center items-center h-64 sm:h-80 text-center border-y border-navy-700/10">
              <BarChart3 className="w-10 h-10 text-navy-700/20 mb-3" aria-hidden="true" />
              <p className="font-bold text-navy-700">Données de graphique indisponibles</p>
              <p className="text-sm text-slate-500 mt-1 max-w-md">Les données historiques de cette action ne sont pas disponibles pour le moment.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-1">{chartActions}</div>
            </div>
          ) : (
            <StockChartNew
              symbol={stock.symbol}
              data={lightweightData}
              dailyChangePercent={stock.daily_change_percent}
              isLoading={historyLoading}
              splits={splitsRef.current}
              adjusted={priceAdjusted}
              onAdjustedChange={setPriceAdjusted}
              theme="light"
              toolbarActions={chartActions}
              onVariationChange={(change) => setChartVariation({ percent: change.percent, isPositive: change.isPositive })}
              onIntervalChange={(interval) => {
                const periodMap: Record<string, Period> = { '1D': '1D', '5D': '5D', '1W': '1W', '1M': '1M', '3M': '3M', '6M': '6M', '1Y': '1Y', '5Y': '5Y', 'ALL': 'ALL' };
                setSelectedPeriod(periodMap[interval] || '1Y');
              }}
              currentInterval={selectedPeriod}
            />
          )}
        </div>

        {/* ── Navigation latérale + contenu ── */}
        <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12 pt-2">
          <aside className="mb-6 lg:mb-0">
            <nav aria-label={`Sections de la fiche ${stock.symbol}`} className="lg:sticky lg:top-24" data-tour="stock-sections">
              <ul className="flex lg:flex-col gap-1 overflow-x-auto scrollbar-hide -mx-4 px-4 lg:mx-0 lg:px-0 border-b border-navy-700/10 lg:border-b-0">
                {SECTIONS.map(({ id, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <li key={id} className="shrink-0">
                      <button type="button" aria-current={active ? 'page' : undefined} onClick={() => setActiveTab(id)}
                        className={`group relative flex items-center gap-3 w-full whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${active ? 'bg-navy-700/[0.06] text-navy-700' : 'text-slate-600 hover:bg-navy-700/[0.04] hover:text-navy-700'}`}>
                        {active && <span className="absolute left-3 right-3 -bottom-px h-0.5 rounded-full bg-brand-500 lg:left-0 lg:right-auto lg:top-2 lg:bottom-2 lg:h-auto lg:w-0.5" aria-hidden="true" />}
                        <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? 'text-brand-600' : 'text-slate-400 group-hover:text-brand-600'}`} aria-hidden="true" />
                        <span className="flex-1 text-left">{label}</span>
                        {id === 'news' && newsCount > 0 && (
                          <span className={`text-[11px] font-bold tabular-nums ${active ? 'text-brand-700' : 'text-slate-400'}`}>{newsCount}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>

              {/* Alertes de prix (bureau) */}
              <div className="hidden lg:block mt-8 pt-6 border-t border-navy-700/10 stock-anchored">
                <PriceAlertList stockTicker={stock.symbol} currentPrice={stock.current_price} companyName={stock.company_name} />
              </div>
            </nav>
          </aside>

          <main className="min-w-0 space-y-10 stock-anchored">
            {/* Contenu de la section active */}
            <Suspense fallback={<div className="flex items-center justify-center py-16"><Loader2 className="w-8 h-8 text-brand-500 animate-spin" /></div>}>
              {activeTab === 'overview' && <StockOverview stock={stock} companyInfo={companyInfo} />}
              {activeTab === 'analysis' && (
                <StockAnalysis data={lightweightData} fundamentals={fundamentals} annualFinancials={annualFinancialsData?.data} stock={stock} />
              )}
              {activeTab === 'fundamentals' && (
                <StockFundamentals fundamentals={fundamentals} isLoading={fundamentalsLoading} symbol={stock.symbol} />
              )}
              {activeTab === 'news' && (
                <StockNews
                  news={newsData || []}
                  isLoading={newsLoading}
                  ticker={symbol}
                  sector={stock.sector}
                  sectorPeers={stock.sector ? allStocks.filter(s => s.sector === stock.sector).map(s => s.symbol) : []}
                />
              )}
            </Suspense>

            <StockArticlesLinks symbol={stock.symbol} companyName={stock.company_name} />

            {/* Alertes de prix (mobile) */}
            <div className="lg:hidden">
              <PriceAlertList stockTicker={stock.symbol} currentPrice={stock.current_price} companyName={stock.company_name} />
            </div>
          </main>
        </div>
      </div>

      {/* ── Panneau d'ordre ──
          Ordinateur : panneau au-dessus des boutons flottants.
          Mobile : tiroir plein largeur, au-dessus de la barre de navigation du site. */}
      {orderOpen && (
        <>
          <div className="lg:hidden fixed inset-0 z-[60] bg-navy-900/50" onClick={() => setOrderOpen(false)} aria-hidden="true" />
          <div
            ref={orderRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Passer un ordre sur ${stock.symbol}`}
            className="fixed z-[61] inset-x-0 bottom-0 max-h-[88vh] overflow-y-auto rounded-t-2xl bg-white shadow-2xl shadow-navy-900/25 lg:inset-x-auto lg:right-8 lg:bottom-28 lg:w-[360px] lg:rounded-2xl lg:ring-1 lg:ring-navy-700/10 lg:max-h-[calc(100vh-9rem)]"
            style={sheetDrag ? { transform: `translateY(${sheetDrag}px)` } : undefined}
          >
            <div className="h-1 bg-brand-500 hidden lg:block" aria-hidden="true" />
            {/* Poignée (mobile) : glisser vers le bas pour fermer */}
            <div
              className="lg:hidden pt-3 pb-2 touch-none"
              onTouchStart={e => { sheetStartY.current = e.touches[0].clientY; }}
              onTouchMove={e => { if (sheetStartY.current != null) setSheetDrag(Math.max(0, e.touches[0].clientY - sheetStartY.current)); }}
              onTouchEnd={() => { if (sheetDrag > 90) setOrderOpen(false); setSheetDrag(0); sheetStartY.current = null; }}
            >
              <div className="w-12 h-1.5 bg-slate-300 rounded-full mx-auto" aria-hidden="true" />
            </div>
            <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:pt-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <p className="text-lg font-extrabold text-navy-700 leading-tight">Acheter {stock.symbol}</p>
                  <p className="text-xs text-slate-500">{formatNumber(stock.current_price)} FCFA · {stock.company_name}</p>
                </div>
                <button type="button" onClick={() => setOrderOpen(false)} aria-label="Fermer le panneau d'ordre"
                  className="w-10 h-10 -mr-2 flex items-center justify-center rounded-full text-slate-400 hover:text-navy-700 hover:bg-navy-700/5 cursor-pointer">
                  <XIcon className="w-5 h-5" />
                </button>
              </div>
              {orderForm}
            </div>
          </div>
        </>
      )}

      {/* ── Comparateur (fenêtre, comme sur la page Marchés) ── */}
      {showComparison && (
        <div id="nudge-comparison-panel" className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="comparison-title">
          <div className="absolute inset-0 bg-navy-900/60 backdrop-blur-[2px]" onClick={closeComparison} aria-hidden="true" />
          <div className="relative w-full max-w-6xl h-[92vh] supports-[height:100dvh]:h-[92dvh] sm:h-[90vh] sm:supports-[height:100dvh]:h-[90vh] overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl shadow-navy-900/30 flex flex-col">
            <div className="h-1 bg-brand-500 shrink-0" aria-hidden="true" />
            <StockComparison
              stocks={comparisonStocks}
              allStocks={allStocks}
              onRemove={removeFromComparison}
              onAdd={addToComparison}
              onClose={closeComparison}
              comparisonLimit={comparisonLimit}
              series={screenerSeries}
            />
          </div>
        </div>
      )}

      {/* ── Boutons flottants : Passer un ordre (orange) + SIMBA (bleu marine) ──
          Mobile : au-dessus de la barre de navigation du site. Masqués quand un panneau est ouvert. */}
      {!orderOpen && !showSimba && (
        <div className="fixed right-4 z-40 flex flex-col-reverse items-end gap-3 bottom-[calc(env(safe-area-inset-bottom)+5rem)] lg:right-8 lg:bottom-8">
          {/* Bouton d'ordre : toujours libellé (plus seulement une icône), avec le contexte en dessous */}
          {(() => {
            const held = portfolio?.positions?.find(p => p.stock_ticker === stock.symbol)?.quantity ?? 0;
            const context = walletMode === 'CONCOURS' ? 'Portefeuille Challenge' : 'Simulation · argent virtuel';
            return (
              <button
                type="button"
                onClick={openOrder}
                data-tour="stock-order"
                aria-label={`Acheter ou vendre ${stock.symbol} (${context})`}
                className="group relative flex h-14 items-center gap-3 rounded-full bg-brand-500 pl-2 pr-5 text-navy-900 shadow-xl shadow-navy-900/25 ring-4 ring-white transition hover:bg-brand-400 active:scale-95"
              >
                {orderHint && <span className="absolute inset-0 rounded-full bg-brand-500/60 motion-safe:animate-ping" aria-hidden="true" />}
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-900 text-brand-400">
                  <ShoppingCart className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="relative text-left leading-tight">
                  <span className="block text-sm font-extrabold">Acheter / vendre {stock.symbol}</span>
                  <span className="block text-[11px] font-semibold text-navy-900/70">
                    {held > 0 ? `Vous en détenez ${held.toLocaleString('fr-FR')} · ${walletMode === 'CONCOURS' ? 'Challenge' : 'simulation'}` : context}
                  </span>
                </span>
              </button>
            );
          })()}
          <button
            type="button"
            onClick={openSimba}
            data-tour="stock-simba"
            aria-label={`Demander à SIMBA, l'analyste IA, à propos de ${stock.symbol}`}
            className="group relative flex h-14 items-center gap-3 rounded-full bg-navy-700 pl-2 pr-5 text-white shadow-xl shadow-navy-900/30 ring-4 ring-white transition hover:bg-navy-800 active:scale-95"
          >
            {/* Même forme que le bouton d'ordre : toujours libellé, avec ce que fait SIMBA en dessous */}
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-lg font-black text-navy-700">
              S
              <span className="absolute -top-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-brand-500 ring-2 ring-navy-700" aria-hidden="true" />
            </span>
            <span className="text-left leading-tight">
              <span className="block text-sm font-extrabold">Poser une question à SIMBA</span>
              <span className="block text-[11px] font-semibold text-white/70">Analyste IA · sur {stock.symbol}</span>
            </span>
          </button>
        </div>
      )}
      <StockAnalystChat stock={stock} isOpen={showSimba} onClose={() => setShowSimba(false)} />

      {/* Alerte de prix */}
      <PriceAlertModal
        isOpen={isAlertModalOpen}
        onClose={() => setIsAlertModalOpen(false)}
        stockTicker={stock.symbol}
        currentPrice={stock.current_price}
        companyName={stock.company_name}
      />

      {showEmailVerifModal && (
        <EmailVerificationModal onClose={() => setShowEmailVerifModal(false)} />
      )}
    </div>
    </>
  );
}
