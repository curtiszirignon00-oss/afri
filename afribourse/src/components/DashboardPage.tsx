// src/components/DashboardPage.tsx - VERSION AMÉLIORÉE
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  Wallet, PlusCircle, X, LineChart as ChartIcon, AlertCircle, TrendingUp, TrendingDown, Activity,
  PieChart as PieChartIcon, BarChart3, Clock, BookOpen, GraduationCap, Users2, MessageSquare, BarChart2,
  HelpCircle, Star, Heart, Palette, UserRound, Coins, ChevronDown, ArrowRight, Gift, Flame, Trophy, Check,
  CheckCircle, Users,
  type LucideIcon,
  Briefcase,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Stock, UserProfile, WatchlistItem, Transaction, MarketIndex } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { usePortfolio } from '../hooks/usePortfolio';
import { useBuyStock, useSellStock, apiFetch } from '../hooks/useApi';
import { useDashboardNudge } from '../hooks/useNudgeTriggers';
import { usePriceAlerts } from '../hooks/usePriceAlerts';
import toast from 'react-hot-toast';
import { Input, LoadingSpinner, ErrorMessage } from './ui';
import OptimizedImage from './ui/OptimizedImage';
import { useAnalytics, ACTION_TYPES } from '../hooks/useAnalytics';
import { trackPortfolioViewed } from '../lib/amplitude';
import DashboardPriceAlerts from './price-alerts/DashboardPriceAlerts';
import { ShareButton, ShareModal } from './share';
import { useShare } from '../hooks/useShare';
import type { ShareablePortfolioData, ShareablePositionData } from '../types/share';
import { WalletSwitcher } from './challenge';
import { useChallengeContext } from '../contexts/ChallengeContext';
import { getStockLogo } from '../utils/stockLogos';
import { isBRVMTradingDay } from '../utils/brvmSession';
import { useCanTrade } from '../hooks/useChallenge';
import { useEmailVerificationPhase } from '../hooks/useEmailVerificationPhase';
import EmailVerificationModal from './EmailVerificationModal';
import SimbaPortfolioAdvisor, { SimbaFab } from './SimbaPortfolioAdvisor';
import DashboardCustomizer from './dashboard/DashboardCustomizer';
import {
  accentSurface, glassBackground, lineOnWhite, loadDashboardTheme, saveDashboardTheme,
  type DashboardTheme,
} from './dashboard/dashboardTheme';
import WhatsAppGroupCTA from './WhatsAppGroupCTA';
import WelcomeModal from './onboarding/WelcomeModal';
import PageTour from '../onboarding/PageTour';
import { DASHBOARD_TOUR } from '../onboarding/tours';
import RealPortfolioDiscovery from './real-portfolio/discovery/RealPortfolioDiscovery';
import PortfolioSurfaceSwitch from './real-portfolio/PortfolioSurfaceSwitch';
import PulseDot from './onboarding/PulseDot';
import AchievementGlyph from './common/AchievementGlyph';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
// Gamification
import { useGamificationSummary, useMyChallengesProgress, useClaimChallengeReward, useClaimAllChallengeRewards, useMyRewards } from '../hooks/useGamification';
import { XPProgressBar, LevelBadge } from './gamification';
import type { GamificationChallengeType } from '../types';
import { useFeed } from '../hooks/useSocial';


interface LearningProgressSummary {
  completedModules: number;
  totalModules: number;
  completedQuizzes: number;
  averageScore: number;
  totalTimeSpent: number;
  progressPercent: number;
}

// Allocation : charte bleu marine / orange sur fond clair, teintes claires sur fond sombre
const ALLOCATION_COLORS = ['#0B375C', '#F48418', '#3A7CA5', '#F9B572', '#6B8FB0', '#B35609', '#9DB4C8', '#FCD9B0'];
const ALLOCATION_COLORS_DARK = ['#F48418', '#FFFFFF', '#FCD34D', '#7DD3FC', '#6EE7B7', '#F9A8D4', '#C4B5FD', '#FDBA74'];

// Menu dynamique des sections (ancres de la page)
const DASH_NAV = [
  { id: 'dash-overview', label: "Vue d'ensemble" },
  { id: 'dash-evolution', label: 'Évolution' },
  { id: 'dash-positions', label: 'Positions' },
  { id: 'dash-alerts', label: 'Alertes' },
  { id: 'dash-market', label: 'Marché' },
  { id: 'dash-progress', label: 'Progression' },
];

// <-- AJOUT: Type pour les filtres de temps du graphique
type TimeFilter = '1W' | '1M' | '3M' | '6M' | '1Y' | 'MAX';
const TIME_LABELS: Record<TimeFilter, string> = { '1W': '1 S', '1M': '1 M', '3M': '3 M', '6M': '6 M', '1Y': '1 A', 'MAX': 'Max' };

type DashData = [
  any,
  WatchlistItem[],
  Transaction[],
  MarketIndex[],
  { rank: number | null; totalParticipants: number; percentile?: number } | null,
  { success: boolean; data: LearningProgressSummary } | null,
];
// Dernières données du tableau de bord, par utilisateur et par portefeuille (mémoire de l'onglet uniquement)
const dashCache = new Map<string, DashData>();

export default function DashboardPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { checkAuth, isLoggedIn, userProfile: authUser } = useAuth();

  useEffect(() => { trackPortfolioViewed(); }, []);

  // Gérer le retour OAuth — le cookie httpOnly est déjà set par le backend
  useEffect(() => {
    const oauthStatus = searchParams.get('oauth');
    const provider = searchParams.get('provider');

    if (oauthStatus === 'success') {
      const providerNames: Record<string, string> = {
        google: 'Google',
        twitter: 'X',
        linkedin: 'LinkedIn',
      };
      checkAuth().then(() => {
        toast.success(`Connecté via ${providerNames[provider!] || 'OAuth'} !`);
      });
      setSearchParams({}, { replace: true });
    }

    if (oauthStatus === 'error') {
      toast.error('Échec de la connexion OAuth. Réessayez.');
      setSearchParams({}, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Challenge wallet mode context
  const { walletMode, setWalletMode } = useChallengeContext();

  // ✅ React Query: Hook personnalisé pour le portfolio avec wallet type
  const {
    portfolio,
    stocksData,
    portfolioHistory,
    loading: portfolioLoading,
    error: portfolioError,
    refetch: reloadPortfolio,
    createPortfolio,
    calculateTotalValue,
    updatePortfolio,
  } = usePortfolio({ walletType: walletMode });

  // ✅ React Query: Hooks pour achat/vente
  const buyStock = useBuyStock();
  const sellStock = useSellStock();

  // ✅ Challenge: Vérification des horaires de trading
  const { canTrade, reason: tradingBlockedReason } = useCanTrade(walletMode);

  // Onboarding guidé nouveaux utilisateurs — ref pour accès toujours frais dans handleBuy
  const onboardingGuide = useOnboardingGuideContext();
  const { isActive, steps } = onboardingGuide;
  const onboardingRef = useRef(onboardingGuide);
  useEffect(() => { onboardingRef.current = onboardingGuide; });

  const [recentTransactions, setRecentTransactions] = useState<Transaction[]>([]);
  // Ordres passés aujourd'hui (jour GMT) : nécessaires à la variation du jour
  const [todayTransactions, setTodayTransactions] = useState<Transaction[]>([]);

  // (Achat déjà fait avant le parcours : vérifié une fois au chargement par OnboardingGuideProvider.)
  // ✅ Analytics: Hook pour tracker les actions
  const { trackAction } = useAnalytics();

  // ✅ Share: Hook pour le partage
  const { isShareModalOpen, shareData, openShareModal, closeShareModal } = useShare();

  // ✅ Gamification: Hooks pour XP, streak et défis
  const { data: gamificationSummary } = useGamificationSummary();
  const { data: challengesProgress } = useMyChallengesProgress();
  const claimChallengeMutation = useClaimChallengeReward();
  const claimAllMutation = useClaimAllChallengeRewards();
  const { data: myRewards } = useMyRewards();

  // ✅ Feed: Posts récents des personnes suivies
  const { data: feedData } = useFeed(1);

  const [learningProgress, setLearningProgress] = useState<LearningProgressSummary | null>(null);

  // États locaux
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [, setWatchlistStocks] = useState<Stock[]>([]);
  const [marketIndices, setMarketIndices] = useState<MarketIndex[]>([]); // <-- AJOUT: Indices du marché
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userRank, setUserRank] = useState<{ rank: number | null; totalParticipants: number; percentile?: number } | null>(null);

  // <-- AJOUT: État pour le filtre de temps du graphique
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('MAX');

  // États pour les modals
  const [sellModalOpen, setSellModalOpen] = useState(false);
  const [selectedPosition, setSelectedPosition] = useState<any>(null);
  const [sellQuantity, setSellQuantity] = useState(1);
  const [buyModalOpen, setBuyModalOpen] = useState(false);
  const [selectedStockToBuy] = useState<Stock | null>(null);
  const [buyQuantity, setBuyQuantity] = useState(1);
  const [showEmailVerifModal, setShowEmailVerifModal] = useState(false);

  const { phase: emailPhase } = useEmailVerificationPhase();

  // ✅ OPTIMISATION: Charger les données utilisateur une seule fois au montage
  // et mettre à jour la watchlist quand stocksData devient disponible
  const [userDataLoaded, setUserDataLoaded] = useState(false);
  const [watchlistTickers, setWatchlistTickers] = useState<string[]>([]);

  const { data: priceAlertsData } = usePriceAlerts();
  // Nudges contextuels — déclenchés après chargement des données watchlist
  useDashboardNudge(watchlistTickers, isLoggedIn && userDataLoaded, priceAlertsData?.length);

  useEffect(() => {
    loadUserData();
  }, [walletMode]); // Recharger quand le wallet change

  // ✅ Mettre à jour la watchlist filtrée quand stocksData change (sans recharger les données)
  useEffect(() => {
    if (Object.keys(stocksData).length > 0 && watchlistTickers.length > 0) {
      const filtered = watchlistTickers
        .map(ticker => stocksData[ticker])
        .filter((stock): stock is Stock => !!stock);
      setWatchlistStocks(filtered);
    }
  }, [stocksData, watchlistTickers]);

  // Affiche les données reçues (du cache mémoire ou du réseau)
  function applyDashData([profileData, watchlistItems, transactionsData, indicesData, rankData, learningData]: DashData) {
    if (profileData) {
      setUserProfile({ ...profileData, first_name: profileData.name });
    }
    // Stocker les tickers de la watchlist (la mise à jour des stocks se fait dans le useEffect)
    setWatchlistTickers(watchlistItems.map(item => item.stock_ticker));
    applyTransactions(transactionsData);
    setMarketIndices(indicesData);
    setUserRank(rankData);
    if (learningData?.data) setLearningProgress(learningData.data);
    setUserDataLoaded(true);
  }

  function applyTransactions(transactionsData: Transaction[]) {
    setRecentTransactions(transactionsData.slice(0, 5)); // Les 5 dernières
    const todayKey = new Date().toISOString().slice(0, 10);
    setTodayTransactions(transactionsData.filter(t => t.created_at && new Date(t.created_at).toISOString().slice(0, 10) === todayKey));
  }

  // Après un ordre : seules les transactions changent, pas besoin de tout recharger
  async function refreshTransactions() {
    try {
      applyTransactions(await apiFetch<Transaction[]>(`/portfolios/my/transactions?wallet_type=${walletMode}`));
    } catch { /* la liste sera rafraîchie au prochain chargement */ }
  }

  async function loadUserData() {
    // Retour sur le tableau de bord : on réaffiche tout de suite la dernière version connue,
    // puis on rafraîchit en arrière-plan (plus d'écran de chargement à chaque visite).
    const cacheKey = `${authUser?.id ?? ''}:${walletMode}`;
    const cached = authUser?.id ? dashCache.get(cacheKey) : undefined;
    if (cached) {
      applyDashData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      // Utiliser apiFetch qui ajoute automatiquement le token sur mobile
      const fresh: DashData = await Promise.all([
        apiFetch<any>('/users/me').catch(err => {
          console.error('Profile fetch error:', err);
          if (err.status === 401 || err.message.includes('401') || err.message.includes('Unauthorized')) {
            navigate('/login');
            throw err;
          }
          return null;
        }),
        apiFetch<WatchlistItem[]>('/watchlist/my').catch(err => {
          console.warn('Watchlist fetch error:', err);
          return [];
        }),
        apiFetch<Transaction[]>(`/portfolios/my/transactions?wallet_type=${walletMode}`).catch(err => {
          console.warn('Transactions fetch error:', err);
          return [];
        }),
        apiFetch<MarketIndex[]>('/indices/latest').catch(err => {
          console.warn('Indices fetch error:', err);
          return [];
        }),
        apiFetch<{ rank: number | null; totalParticipants: number; percentile?: number }>(
          `/portfolios/my/rank?wallet_type=${walletMode}`
        ).catch(() => null),
        apiFetch<{ success: boolean; data: LearningProgressSummary }>('/learning-modules/progress/summary').catch(() => null),
      ]);

      const freshId = fresh[0]?.id ?? authUser?.id;
      if (freshId) dashCache.set(`${freshId}:${walletMode}`, fresh);
      applyDashData(fresh);

    } catch (err: any) {
      console.error("❌ [DASHBOARD] Error loading data:", err);
      // Ne pas définir d'erreur si on a déjà redirigé vers login, ni si une version en cache est affichée
      if (!err.message?.includes('401') && !cached) {
        setError(err.message || "Une erreur est survenue.");
      }
    } finally {
      setLoading(false);
    }
  }

  // ✅ Vente avec optimistic update — modal se ferme immédiatement
  async function handleSell() {
    if (!selectedPosition || !portfolio) return;
    if (emailPhase >= 2) { setShowEmailVerifModal(true); return; }
    const stockMarketData = stocksData[selectedPosition.stock_ticker];
    if (!stockMarketData) return;

    const proceeds = sellQuantity * stockMarketData.current_price;

    // 1. Optimistic update + fermeture immédiate de la modal
    updatePortfolio(prev => {
      if (!prev) return prev;
      const newPositions = prev.positions
        .map(p => p.stock_ticker === selectedPosition.stock_ticker
          ? { ...p, quantity: p.quantity - sellQuantity }
          : p
        )
        .filter(p => p.quantity > 0);
      return { ...prev, cash_balance: prev.cash_balance + proceeds, positions: newPositions };
    });
    setSellModalOpen(false);

    // 2. Analytics (synchrones)
    trackAction(ACTION_TYPES.SIMULATE_SELL, 'Simulation de vente', {
      ticker: selectedPosition.stock_ticker,
      quantity: sellQuantity,
      price: stockMarketData.current_price,
      totalValue: proceeds,
      walletType: walletMode,
    });

    // 3. Requête réseau en arrière-plan
    try {
      await sellStock.mutateAsync({
        stockTicker: selectedPosition.stock_ticker,
        quantity: sellQuantity,
        pricePerShare: stockMarketData.current_price,
        walletType: walletMode,
      });
      reloadPortfolio();
      refreshTransactions();
    } catch (err) {
      reloadPortfolio(); // rollback via rechargement réel
      console.error('Erreur vente:', err);
    }
  }

  // ✅ Achat avec optimistic update — modal se ferme immédiatement
  async function handleBuy() {
    if (!selectedStockToBuy || !portfolio) return;
    if (emailPhase >= 2) { setShowEmailVerifModal(true); return; }

    const cost = buyQuantity * selectedStockToBuy.current_price;

    // 1. Optimistic update + fermeture immédiate de la modal
    updatePortfolio(prev => {
      if (!prev) return prev;
      const existingPos = prev.positions.find(p => p.stock_ticker === selectedStockToBuy.symbol);
      const newPositions = existingPos
        ? prev.positions.map(p =>
            p.stock_ticker === selectedStockToBuy.symbol
              ? { ...p, quantity: p.quantity + buyQuantity }
              : p
          )
        : [...prev.positions, {
            id: `optimistic-${selectedStockToBuy.symbol}`,
            portfolioId: prev.id,
            stock_ticker: selectedStockToBuy.symbol,
            quantity: buyQuantity,
            average_buy_price: selectedStockToBuy.current_price,
          }];
      return { ...prev, cash_balance: prev.cash_balance - cost, positions: newPositions };
    });
    setBuyModalOpen(false);

    // 2. Analytics (synchrone)
    trackAction(ACTION_TYPES.SIMULATE_BUY, "Simulation d'achat", {
      ticker: selectedStockToBuy.symbol,
      quantity: buyQuantity,
      price: selectedStockToBuy.current_price,
      totalValue: cost,
      walletType: walletMode,
    });

    // 3. Requête réseau — confirmation serveur
    try {
      await buyStock.mutateAsync({
        stockTicker: selectedStockToBuy.symbol,
        quantity: buyQuantity,
        pricePerShare: selectedStockToBuy.current_price,
        walletType: walletMode,
      });
      // Onboarding uniquement après confirmation serveur
      if (onboardingRef.current.isActive && !onboardingRef.current.steps.achat) {
        onboardingRef.current.completeStep('achat');
      }
      reloadPortfolio();
      refreshTransactions();
    } catch (err) {
      reloadPortfolio(); // rollback — restaure l'état réel
      console.error('Erreur achat:', err);
    }
  }

  function formatNumber(num: number | null | undefined): string {
    if (num == null) return 'N/A';
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(num);
  }

  // <-- AJOUT: Fonction pour formater les dates
  function formatDate(dateString: string | null): string {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(date);
  }

  // ✅ OPTIMISATION: Mémoiser le filtrage de l'historique
  const filteredHistory = useMemo(() => {
    if (!portfolioHistory.length) return [];

    const todayStr = new Date().toISOString().split('T')[0];
    const liveValue = calculateTotalValue();

    // Remplacer ou ajouter le point d'aujourd'hui avec la valeur live
    // pour que le graphique soit cohérent avec la valeur totale affichée
    let history = portfolioHistory.filter(p => p.date < todayStr);
    if (liveValue > 0) {
      history = [...history, { date: todayStr, value: liveValue }];
    }

    const now = new Date();
    let startDate = new Date();

    switch (timeFilter) {
      case '1W':
        startDate.setDate(now.getDate() - 7);
        break;
      case '1M':
        startDate.setMonth(now.getMonth() - 1);
        break;
      case '3M':
        startDate.setMonth(now.getMonth() - 3);
        break;
      case '6M':
        startDate.setMonth(now.getMonth() - 6);
        break;
      case '1Y':
        startDate.setFullYear(now.getFullYear() - 1);
        break;
      case 'MAX':
        return history;
    }

    return history.filter(point => new Date(point.date) >= startDate);
  }, [portfolioHistory, timeFilter, calculateTotalValue]);

  // Jour de cotation ? (lundi–vendredi hors fériés, en GMT — pas l'heure de l'appareil)
  const marketOpenToday = isBRVMTradingDay(new Date());

  // ✅ OPTIMISATION: Mémoiser le calcul de la performance journalière
  const dailyPerf = useMemo(() => {
    // Marché fermé (week-end ou jour férié, en GMT) : pas de variation du jour
    if (!marketOpenToday) return { value: 0, percent: 0 };

    if (!portfolio || Object.keys(stocksData).length === 0) return { value: 0, percent: 0 };

    // Ordres du jour, par titre
    const today = new Map<string, { bought: number; buyGain: number; sold: Transaction[] }>();
    for (const t of todayTransactions) {
      const stock = stocksData[t.stock_ticker];
      if (!stock) continue;
      const e = today.get(t.stock_ticker) ?? { bought: 0, buyGain: 0, sold: [] };
      if (t.type === 'BUY') {
        // Un titre acheté aujourd'hui se compte depuis son prix d'achat, pas depuis la clôture de la veille
        e.bought += t.quantity;
        e.buyGain += t.quantity * (stock.current_price - t.price_per_share);
      } else {
        e.sold.push(t);
      }
      today.set(t.stock_ticker, e);
    }

    let dailyChange = 0;

    // Titres encore en portefeuille : la part détenue depuis la veille varie depuis la clôture précédente
    portfolio.positions.forEach(position => {
      const stock = stocksData[position.stock_ticker];
      if (!stock || stock.is_active === false) return; // titre radié : plus de cotation
      const e = today.get(position.stock_ticker);
      const heldOvernight = Math.max(0, position.quantity - (e?.bought ?? 0));
      if (stock.previous_close > 0) dailyChange += heldOvernight * (stock.current_price - stock.previous_close);
      dailyChange += e?.buyGain ?? 0;
    });

    // Titres vendus aujourd'hui : écart entre le prix de vente et la clôture de la veille
    today.forEach((e, ticker) => {
      const stock = stocksData[ticker];
      if (!stock || !(stock.previous_close > 0)) return;
      e.sold.forEach(t => { dailyChange += t.quantity * (t.price_per_share - stock.previous_close); });
    });

    // Valeur de la veille = valeur actuelle − variation du jour
    const previousTotalValue = calculateTotalValue() - dailyChange;
    if (previousTotalValue <= 0) return { value: 0, percent: 0 };

    return { value: dailyChange, percent: (dailyChange / previousTotalValue) * 100 };
  }, [portfolio, stocksData, todayTransactions, marketOpenToday, calculateTotalValue]);

  // ✅ OPTIMISATION: Mémoiser les données d'allocation
  const allocationData = useMemo(() => {
    if (!portfolio || Object.keys(stocksData).length === 0) return [];

    const totalValue = calculateTotalValue();
    if (totalValue === 0) return [];

    const data: { name: string; value: number; percent: number }[] = [];

    portfolio.positions.forEach(position => {
      const stock = stocksData[position.stock_ticker];
      if (stock) {
        const value = position.quantity * stock.current_price;
        data.push({
          name: position.stock_ticker,
          value,
          percent: (value / totalValue) * 100
        });
      }
    });

    if (portfolio.cash_balance > 0) {
      data.push({
        name: 'Liquidités',
        value: portfolio.cash_balance,
        percent: (portfolio.cash_balance / totalValue) * 100
      });
    }

    return data.sort((a, b) => b.value - a.value);
  }, [portfolio, stocksData, calculateTotalValue]);


  // ── Personnalisation, panneaux flottants, sections repliables ─────────────
  const [theme, setTheme] = useState<DashboardTheme>(loadDashboardTheme);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [simbaOpen, setSimbaOpen] = useState(false);
  const [evolutionView, setEvolutionView] = useState<'chart' | 'history'>('chart');
  const [positionsOpen, setPositionsOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('afb:dashboard:positions:open') === '1'; } catch { return false; }
  });
  const [activeSection, setActiveSection] = useState<string>(DASH_NAV[0].id);

  const updateTheme = (next: DashboardTheme) => {
    setTheme(next);
    if (!saveDashboardTheme(next)) {
      toast.error("Image trop lourde pour être gardée sur cet appareil : elle disparaîtra au prochain chargement.");
    }
  };
  const togglePositions = () => setPositionsOpen(v => {
    try { localStorage.setItem('afb:dashboard:positions:open', v ? '0' : '1'); } catch { /* stockage indisponible */ }
    return !v;
  });
  const closeSimba = useCallback(() => setSimbaOpen(false), []);
  const closeCustomizer = useCallback(() => setCustomizerOpen(false), []);

  // Menu dynamique : la section visible au centre de l'écran est mise en avant
  const pageReady = !loading && !portfolioLoading && !!portfolio;
  useEffect(() => {
    if (!pageReady || typeof IntersectionObserver === 'undefined') return;
    const els = DASH_NAV.map(n => document.getElementById(n.id)).filter((el): el is HTMLElement => !!el);
    const io = new IntersectionObserver(
      entries => {
        const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveSection(visible[0].target.id);
      },
      { rootMargin: '-35% 0px -55% 0px' },
    );
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [pageReady]);

  const goTo = (id: string) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ✅ Loading avec LoadingSpinner component
  if (loading || portfolioLoading) {
    return <LoadingSpinner fullScreen text="Chargement du tableau de bord..." />;
  }

  // ✅ Error avec ErrorMessage component
  if (portfolioError && !portfolio) {
    return (
      <ErrorMessage
        fullScreen
        message="Impossible de charger votre portfolio"
        onRetry={reloadPortfolio}
      />
    );
  }

  // Pas de portfolio: afficher formulaire de création
  if (!portfolio) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] px-4">
        <div className="max-w-md w-full text-center">
          <div className="w-14 h-14 bg-navy-700 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Wallet className="w-7 h-7 text-brand-400" aria-hidden="true" />
          </div>
          <h2 className="text-2xl font-extrabold text-navy-700 mb-2">Créez votre portefeuille</h2>
          <p className="text-slate-500 mb-6">Commencez votre simulation d'investissement dès maintenant.</p>
          <button
            type="button"
            onClick={createPortfolio}
            disabled={portfolioLoading}
            className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-600 hover:text-white transition-colors disabled:opacity-60"
          >
            <PlusCircle className="w-5 h-5" aria-hidden="true" />
            {portfolioLoading ? 'Création…' : 'Créer mon portefeuille'}
          </button>
        </div>
      </div>
    );
  }

  // ✅ OPTIMISATION: Ces valeurs sont maintenant mémorisées via useMemo
  const totalValue = calculateTotalValue();
  const initialBalance = portfolio.initial_balance || 0;
  const totalGainLoss = totalValue - initialBalance;
  const totalGainLossPercent = initialBalance > 0 ? (totalGainLoss / initialBalance) * 100 : 0;
  // ✅ FIX: Calculate stocksValue from actual positions instead of subtraction
  const stocksValue = portfolio.positions.reduce((acc, pos) => {
    const stock = stocksData[pos.stock_ticker];
    return stock ? acc + (pos.quantity * stock.current_price) : acc;
  }, 0);

  // ✅ Plus-value latente (unrealized): valeur marché - coût d'achat des positions ouvertes
  const costBasis = portfolio.positions.reduce((acc, pos) => {
    const stock = stocksData[pos.stock_ticker];
    return stock ? acc + (pos.quantity * pos.average_buy_price) : acc;
  }, 0);
  const unrealizedGainLoss = stocksValue - costBasis;
  const unrealizedPercent = costBasis > 0 ? (unrealizedGainLoss / costBasis) * 100 : 0;
  // ✅ Plus-value réalisée: gain total - gain latent (dérivé mathématiquement)
  const realizedGainLoss = totalGainLoss - unrealizedGainLoss;
  const realizedPercent = initialBalance > 0 ? (realizedGainLoss / initialBalance) * 100 : 0;

  // ✅ Bonus financiers: tous les bonus appliqués au portefeuille incrémentent initial_balance.
  // Formule fiable : initialBalance - 1_000_000 (capital de départ fixe)
  const BASE_INITIAL = 1_000_000;
  const totalBonusCash = Math.max(0, initialBalance - BASE_INITIAL);

  // Détail des récompenses catalog réclamées (virtual_cash, claimed = true)
  // Note : les bonus de niveau (lvl 5, 65, 80) ne sont pas dans UserReward
  const claimedCashRewards = (myRewards ?? []).filter(
    r => r.reward.reward_type === 'virtual_cash' && (r as any).claimed === true
  );
  const currentLevel = gamificationSummary?.xp?.level ?? 0;
  const bonusRows = [
    ...(currentLevel >= 5 ? [{ id: 'lvl5', label: 'Bonus niveau 5', amount: 250_000 }] : []),
    ...(currentLevel >= 65 ? [{ id: 'lvl65', label: 'Bonus niveau 65', amount: 1_000_000 }] : []),
    ...(currentLevel >= 80 ? [{ id: 'lvl80', label: 'Bonus niveau 80', amount: 10_000_000 }] : []),
    ...claimedCashRewards.map(r => ({
      id: r.id,
      label: r.reward.title,
      amount: (r.reward.reward_data as { amount?: number })?.amount ?? 0,
    })),
  ];

  // ── Apparence ────────────────────────────────────────────────────────────
  const G = theme.style === 'glass';
  const isChallenge = walletMode === 'CONCOURS';
  // Bandeau « Vue d'ensemble » : couleur choisie (ajustée pour rester lisible), ou photo sous un voile sombre.
  // Texte principal ≥ 7:1 sur le fond, libellés secondaires à 80 % d'opacité (≥ 4,5:1).
  const surface = accentSurface(theme.accent);
  const heroDark = G || !!theme.image || surface.dark;
  const heroStyle: React.CSSProperties | undefined = G
    ? undefined
    : theme.image
      ? { backgroundImage: `linear-gradient(135deg, rgba(6,18,32,0.82), rgba(6,18,32,0.66)), url("${theme.image}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
      : { background: `linear-gradient(135deg, ${surface.bg} 0%, ${surface.end} 100%)` };
  const heroText = heroDark ? 'text-white' : 'text-navy-900';
  const heroMuted = heroDark ? 'text-white/80' : 'text-navy-900/80';
  // Hausse / baisse dans le bandeau : pastille blanche, lisible quel que soit le fond
  const perfPill = (n: number) => `inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 ${n >= 0 ? 'text-green-700' : 'text-red-700'}`;
  const allocColors = heroDark ? ALLOCATION_COLORS_DARK : ALLOCATION_COLORS;
  // Courbe et onglet actif : l'accent, foncé si besoin pour rester visible sur blanc ; orange clair sur verre
  const chartColor = G ? '#FDBA74' : lineOnWhite(theme.accent);
  const activeChip = { background: surface.bg, color: surface.fg };
  const chartGrid = G ? 'rgba(255,255,255,0.10)' : '#e2e8f0';
  const chartTick = G ? 'rgba(255,255,255,0.6)' : '#64748b';
  const tooltipStyle = G
    ? { contentStyle: { background: 'rgba(10,14,22,0.88)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10, color: '#fff' }, labelStyle: { color: 'rgba(255,255,255,0.7)' }, itemStyle: { color: '#fff' } }
    : { contentStyle: { borderRadius: 10, border: '1px solid rgba(11,55,92,0.12)' }, labelStyle: { color: '#0B375C', fontWeight: 600 } };
  // Sections : filets en classique, panneaux de verre en mode verre
  const col = G ? 'space-y-4 md:space-y-5' : 'divide-y divide-navy-700/10';
  const sec = G ? 'glass-card rounded-3xl p-5 md:p-6 scroll-mt-28' : 'py-7 first:pt-0 scroll-mt-28';
  // Widgets qui ouvrent une fenêtre « fixed » : pas de backdrop-filter autour (il la piégerait)
  const up = (n: number) => (n >= 0 ? 'text-green-600' : 'text-red-600');
  const sign = (n: number) => (n >= 0 ? '+' : '');

  const visibleAlloc = allocationData.slice(0, 6);
  const otherAlloc = allocationData.slice(6);
  const allocLegend = otherAlloc.length > 0
    ? [...visibleAlloc, { name: `${otherAlloc.length} autre${otherAlloc.length > 1 ? 's' : ''}`, value: otherAlloc.reduce((s, a) => s + a.value, 0), percent: otherAlloc.reduce((s, a) => s + a.percent, 0) }]
    : visibleAlloc;

  const openPortfolioShare = () => {
    const shareDataObj: ShareablePortfolioData = {
      totalValue,
      gainLoss: totalGainLoss,
      gainLossPercent: totalGainLossPercent,
      cashBalance: portfolio.cash_balance,
      stocksValue,
      topPositions: allocationData
        .filter(item => item.name !== 'Liquidités')
        .slice(0, 3)
        .map(item => ({
          ticker: item.name,
          companyName: stocksData[item.name]?.company_name || item.name,
          value: item.value,
          percent: item.percent,
        })),
      allocation: allocationData,
    };
    openShareModal({ type: 'PORTFOLIO_VALUE', data: shareDataObj, generatedContent: '' });
  };

  const recentFollowingPosts: any[] = (feedData?.data || feedData?.posts || []).slice(0, 3);

  // Défis de la semaine : non réclamés d'abord, puis par avancement
  const activeChallenges = (challengesProgress ?? [])
    .filter(c => c.challenge != null)
    .sort((x, y) => Number(x.claimed) - Number(y.claimed) || Number(y.completed && !y.claimed) - Number(x.completed && !x.claimed));
  const challengeTimeLeft = (() => {
    const end = activeChallenges.find(c => c.challenge.end_date)?.challenge.end_date;
    if (!end) return '';
    const ms = new Date(end).getTime() - Date.now();
    if (ms <= 0) return 'terminé';
    const d = Math.floor(ms / 86_400_000);
    const h = Math.floor((ms % 86_400_000) / 3_600_000);
    return d > 0 ? `${d} j ${h} h restants` : `${h} h restantes`;
  })();

  return (
    <>
      {/* Onboarding : modal de bienvenue pour les nouveaux utilisateurs */}
      <WelcomeModal />
      <PageTour id="dashboard" steps={DASHBOARD_TOUR} />

      <div
        className={G ? 'glass-theme glass-adapt dash-glass min-h-screen' : 'min-h-screen bg-white'}
        style={G ? glassBackground(theme) : undefined}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-8 pb-32">
          <PortfolioSurfaceSwitch active="sim" variant={G ? 'glass' : 'light'} className="mb-5" />

          {/* En-tête */}
          <header className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700">Tableau de bord</p>
              <h1 className="mt-1 text-2xl md:text-3xl font-extrabold text-navy-700 truncate">
                Bonjour, {userProfile?.name || 'Investisseur'}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <WalletSwitcher currentMode={walletMode} onModeChange={setWalletMode} />
              <button
                type="button"
                onClick={() => navigate('/portefeuilles')}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors"
              >
                <Briefcase className="w-4 h-4 text-brand-500" aria-hidden="true" />
                <span className="hidden sm:inline">Mes portefeuilles</span>
              </button>
              <button
                type="button"
                onClick={() => setCustomizerOpen(true)}
                data-tour="dash-customize"
                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors"
              >
                <Palette className="w-4 h-4 text-brand-500" aria-hidden="true" />
                <span className="hidden sm:inline">Personnaliser</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/profile')}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors"
              >
                <UserRound className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Mon profil</span>
              </button>
            </div>
          </header>

          {/* Menu des sections (mobile) : collé sous le header du site */}
          <nav
            aria-label="Sections du tableau de bord"
            className={`md:hidden sticky z-30 -mx-4 px-4 py-2 mb-5 flex gap-1.5 overflow-x-auto scrollbar-hide ${G ? 'bg-black/50 backdrop-blur-xl' : 'bg-white/95 backdrop-blur border-b border-navy-700/10'}`}
            style={{ top: 'var(--app-top-h, 4rem)' }}
          >
            {DASH_NAV.map(n => {
              const on = activeSection === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => goTo(n.id)}
                  aria-current={on ? 'true' : undefined}
                  className={`shrink-0 h-8 px-3 rounded-full text-[13px] font-semibold transition-colors ${on
                    ? (G ? 'bg-[#fff] text-navy-900' : '')
                    : (G ? 'text-white/75' : 'text-slate-600 bg-navy-700/[0.05]')}`}
                  style={on && !G ? activeChip : undefined}
                >
                  {n.label}
                </button>
              );
            })}
          </nav>

          {error && (
            <div role="alert" className="mb-5 flex items-start gap-3 border-l-2 border-red-500 bg-red-50 px-4 py-3">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-sm text-red-800 flex-1">{error}</p>
              <button type="button" onClick={() => setError(null)} aria-label="Masquer l'erreur" className="text-red-500 hover:text-red-700">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Portefeuille réel : encart « Nouveau » (comptes existants) + guide de découverte */}
          <RealPortfolioDiscovery />

          {/* ── Vue d'ensemble : valeur, performance, allocation ── */}
          <section
            id="dash-overview"
            aria-label="Vue d'ensemble"
            className={`scroll-mt-28 rounded-3xl p-5 md:p-7 mb-6 ${G ? 'glass-card' : ''} ${heroText}`}
            style={heroStyle}
          >
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-8">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-3">
                  <p className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${heroMuted}`}>
                    {isChallenge ? <Trophy className="w-4 h-4" aria-hidden="true" /> : <Wallet className="w-4 h-4" aria-hidden="true" />}
                    {isChallenge ? 'Portefeuille Challenge 2026' : 'Valeur totale du portefeuille'}
                  </p>
                  <ShareButton
                    onClick={openPortfolioShare}
                    variant="ghost"
                    size="sm"
                    label=""
                    className={heroDark ? 'text-white hover:bg-white/15' : 'text-navy-900 hover:bg-navy-900/10'}
                  />
                </div>
                <p className="mt-2 text-4xl md:text-5xl font-extrabold tracking-tight tabular-nums">
                  {formatNumber(totalValue)} <span className={`text-2xl md:text-3xl font-bold ${heroMuted}`}>FCFA</span>
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`${perfPill(totalGainLoss)} font-bold`}>
                      {totalGainLoss >= 0 ? <TrendingUp className="w-4 h-4" aria-hidden="true" /> : <TrendingDown className="w-4 h-4" aria-hidden="true" />}
                      {sign(totalGainLoss)}{formatNumber(totalGainLoss)} F
                      <span className="text-sm">({sign(totalGainLoss)}{totalGainLossPercent.toFixed(2)} %)</span>
                    </span>
                    <span className={`text-xs font-medium ${heroMuted}`}>depuis le début</span>
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={`${perfPill(dailyPerf.value)} font-bold`}>
                      <Activity className="w-4 h-4" aria-hidden="true" />
                      {sign(dailyPerf.value)}{formatNumber(dailyPerf.value)} F ({sign(dailyPerf.percent)}{dailyPerf.percent.toFixed(2)} %)
                    </span>
                    <span className={`text-xs font-medium ${heroMuted}`}>aujourd'hui</span>
                  </p>
                </div>

                <dl className={`mt-6 grid grid-cols-2 sm:grid-cols-3 gap-y-4 border-t pt-5 ${heroDark ? 'border-white/15' : 'border-navy-900/10'}`}>
                  <div>
                    <dt className={`flex items-center gap-1.5 text-xs ${heroMuted}`}><Coins className="w-3.5 h-3.5" aria-hidden="true" /> Liquidités</dt>
                    <dd className="mt-1 text-lg md:text-xl font-bold tabular-nums">{formatNumber(portfolio.cash_balance)} F</dd>
                  </div>
                  <div>
                    <dt className={`flex items-center gap-1.5 text-xs ${heroMuted}`}><BarChart3 className="w-3.5 h-3.5" aria-hidden="true" /> Valeur des actions</dt>
                    <dd className="mt-1 text-lg md:text-xl font-bold tabular-nums">{formatNumber(stocksValue)} F</dd>
                  </div>
                  {userRank && userRank.rank !== null && (
                    <div>
                      <dt className={`flex items-center gap-1.5 text-xs ${heroMuted}`}><Trophy className="w-3.5 h-3.5" aria-hidden="true" /> Classement {isChallenge ? 'Concours' : 'Sandbox'}</dt>
                      <dd className="mt-1 text-lg md:text-xl font-bold tabular-nums">
                        #{userRank.rank}<span className={`ml-1 text-sm font-medium ${heroMuted}`}>/ {userRank.totalParticipants}</span>
                      </dd>
                      {userRank.percentile !== undefined && (
                        <p className={`text-xs ${heroMuted}`}>Top {(100 - userRank.percentile).toFixed(0)} % des investisseurs</p>
                      )}
                    </div>
                  )}
                </dl>
              </div>

              {/* Allocation */}
              <div className={`min-w-0 lg:border-l lg:pl-8 ${heroDark ? 'lg:border-white/15' : 'lg:border-navy-900/10'}`}>
                <p className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${heroMuted}`}>
                  <PieChartIcon className="w-4 h-4" aria-hidden="true" /> Allocation
                </p>
                {allocationData.length > 0 ? (
                  <div className="mt-3 flex items-center gap-5 lg:block">
                    <div className="relative w-32 h-32 shrink-0 lg:mx-auto lg:w-40 lg:h-40">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={allocLegend} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="100%" paddingAngle={2} stroke="none">
                            {allocLegend.map((_, i) => <Cell key={i} fill={allocColors[i % allocColors.length]} />)}
                          </Pie>
                          <Tooltip formatter={(v: number | undefined) => `${formatNumber(v ?? 0)} F`} {...tooltipStyle} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className={`text-[10px] ${heroMuted}`}>Lignes</span>
                        <span className="text-lg font-bold">{portfolio.positions.length}</span>
                      </div>
                    </div>
                    <ul className="flex-1 min-w-0 space-y-1.5 lg:mt-4 text-sm">
                      {allocLegend.map((a, i) => (
                        <li key={a.name} className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: allocColors[i % allocColors.length] }} aria-hidden="true" />
                          <span className="flex-1 truncate">{a.name}</span>
                          <span className="font-semibold tabular-nums">{a.percent.toFixed(1)} %</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className={`mt-3 text-sm ${heroMuted}`}>Aucune donnée d'allocation.</p>
                )}
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-x-10 gap-y-4">
            {/* ── Colonne principale ── */}
            <div className={`min-w-0 ${col}`}>

              {/* Évolution du portefeuille (courbe / historique récent) */}
              <section id="dash-evolution" aria-labelledby="dash-evolution-title" className={sec}>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <SectionTitle id="dash-evolution-title" icon={ChartIcon} title="Évolution du portefeuille" />
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-navy-700/[0.06]" role="tablist" aria-label="Affichage">
                    {([['chart', 'Courbe', ChartIcon], ['history', 'Historique', Clock]] as const).map(([k, label, Icon]) => (
                      <button
                        key={k}
                        type="button"
                        role="tab"
                        aria-selected={evolutionView === k}
                        onClick={() => setEvolutionView(k)}
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-sm font-semibold transition-colors ${evolutionView === k ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'}`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" /> {label}
                      </button>
                    ))}
                  </div>
                </div>

                {evolutionView === 'chart' ? (
                  <>
                    <div className="flex gap-1 mb-3 overflow-x-auto scrollbar-hide" role="group" aria-label="Période">
                      {(['1W', '1M', '3M', '6M', '1Y', 'MAX'] as TimeFilter[]).map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          onClick={() => setTimeFilter(filter)}
                          aria-pressed={timeFilter === filter}
                          className={`shrink-0 h-8 px-3 rounded-md text-xs font-bold transition-colors ${timeFilter === filter ? 'bg-navy-700 text-white' : 'text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.06]'}`}
                        >
                          {TIME_LABELS[filter]}
                        </button>
                      ))}
                    </div>
                    {filteredHistory.length > 0 ? (
                      <ResponsiveContainer width="100%" height={300}>
                        <AreaChart data={filteredHistory} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
                          <defs>
                            <linearGradient id="dashValue" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={chartColor} stopOpacity={0.28} />
                              <stop offset="95%" stopColor={chartColor} stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
                          <XAxis
                            dataKey="date"
                            stroke={chartGrid}
                            tick={{ fontSize: 11, fill: chartTick }}
                            tickLine={false}
                            interval={Math.max(0, Math.ceil(filteredHistory.length / 6) - 1)}
                            tickFormatter={(dateStr: string) => new Date(dateStr).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}
                          />
                          <YAxis
                            stroke={chartGrid}
                            tick={{ fontSize: 11, fill: chartTick }}
                            tickLine={false}
                            axisLine={false}
                            width={52}
                            domain={['auto', 'auto']}
                            tickFormatter={(value) => `${(value / 1000).toFixed(0)}k`}
                          />
                          <Tooltip
                            formatter={(value: number | undefined) => [`${formatNumber(value ?? 0)} FCFA`, 'Valeur']}
                            labelFormatter={(dateStr: string) => new Date(dateStr).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}
                            {...tooltipStyle}
                          />
                          <Area type="monotone" dataKey="value" stroke={chartColor} strokeWidth={2} fill="url(#dashValue)" dot={false} activeDot={{ r: 4, fill: chartColor }} />
                        </AreaChart>
                      </ResponsiveContainer>
                    ) : (
                      <EmptyLine icon={ChartIcon} text="Aucune donnée d'historique disponible." />
                    )}
                  </>
                ) : (
                  <>
                    {recentTransactions.length > 0 ? (
                      <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                        {recentTransactions.map((transaction) => {
                          const buy = transaction.type === 'BUY';
                          return (
                            <li key={transaction.id} className="flex items-center gap-3 py-3">
                              <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${buy ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-600'}`}>
                                {buy ? <TrendingUp className="w-4 h-4" aria-hidden="true" /> : <TrendingDown className="w-4 h-4" aria-hidden="true" />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-navy-900">
                                  {buy ? 'Achat' : 'Vente'} · <Link to={`/stock/${transaction.stock_ticker}`} className="hover:text-brand-700">{transaction.stock_ticker}</Link>
                                </p>
                                <p className="text-xs text-slate-500">{formatDate(transaction.created_at)}</p>
                              </div>
                              <div className="text-right">
                                <p className="text-sm font-semibold text-navy-900 tabular-nums">{transaction.quantity} × {formatNumber(transaction.price_per_share)} F</p>
                                <p className={`text-xs font-semibold tabular-nums ${buy ? 'text-slate-500' : 'text-green-600'}`}>
                                  {buy ? '−' : '+'}{formatNumber(transaction.quantity * transaction.price_per_share)} F
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <EmptyLine icon={Clock} text="Aucune transaction récente." />
                    )}
                    <Link to="/transactions" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 hover:text-brand-700">
                      Tout l'historique <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </>
                )}
              </section>

              {/* Mes positions : plus-values en en-tête, liste déroulante */}
              <section id="dash-positions" aria-labelledby="dash-positions-title" className={sec}>
                <button
                  type="button"
                  onClick={togglePositions}
                  aria-expanded={positionsOpen}
                  aria-controls="dash-positions-list"
                  className="w-full flex items-center gap-3 text-left group"
                  disabled={portfolio.positions.length === 0}
                >
                  <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
                    <BarChart3 className="w-4 h-4 text-brand-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 id="dash-positions-title" className="font-extrabold text-navy-700 group-hover:text-brand-700 transition-colors">Mes positions</h2>
                    <p className="text-xs text-slate-500">
                      {portfolio.positions.length === 0
                        ? 'Aucune position ouverte'
                        : `${portfolio.positions.length} ligne${portfolio.positions.length > 1 ? 's' : ''} · ${formatNumber(stocksValue)} F investis au cours actuel`}
                    </p>
                  </div>
                  {portfolio.positions.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                      <span className="hidden sm:inline">{positionsOpen ? 'Masquer' : 'Afficher'}</span>
                      <ChevronDown className={`w-5 h-5 transition-transform motion-reduce:transition-none ${positionsOpen ? 'rotate-180 text-brand-500' : 'text-slate-400'}`} aria-hidden="true" />
                    </span>
                  )}
                </button>

                {/* Plus-values (toujours visibles) */}
                <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 border-y border-navy-700/10 divide-y sm:divide-y-0 sm:divide-x divide-navy-700/10">
                  <div className="py-3 sm:pr-4">
                    <dt className="text-xs text-slate-500">Plus-value latente <span className="text-slate-400">· positions ouvertes</span></dt>
                    <dd className={`mt-0.5 text-lg font-bold tabular-nums ${up(unrealizedGainLoss)}`}>
                      {sign(unrealizedGainLoss)}{formatNumber(unrealizedGainLoss)} F
                      <span className="ml-1.5 text-xs font-semibold">{sign(unrealizedGainLoss)}{unrealizedPercent.toFixed(2)} %</span>
                    </dd>
                    <p className="text-[11px] text-slate-400">coût d'achat {formatNumber(costBasis)} F</p>
                  </div>
                  <div className="py-3 sm:px-4">
                    <dt className="text-xs text-slate-500">Plus-value réalisée <span className="text-slate-400">· ventes</span></dt>
                    <dd className={`mt-0.5 text-lg font-bold tabular-nums ${up(realizedGainLoss)}`}>
                      {sign(realizedGainLoss)}{formatNumber(realizedGainLoss)} F
                      <span className="ml-1.5 text-xs font-semibold">{sign(realizedGainLoss)}{realizedPercent.toFixed(2)} %</span>
                    </dd>
                    <p className="text-[11px] text-slate-400">sur le capital initial</p>
                  </div>
                  <div className="py-3 sm:pl-4">
                    <dt className="flex items-center gap-1 text-xs text-slate-500"><Gift className="w-3.5 h-3.5 text-brand-500" aria-hidden="true" /> Bonus badges et niveaux</dt>
                    <dd className="mt-0.5 text-lg font-bold tabular-nums text-brand-700">+{formatNumber(totalBonusCash)} F</dd>
                    {bonusRows.length > 0 ? (
                      <details className="text-[11px] text-slate-500">
                        <summary className="cursor-pointer hover:text-navy-700">Détail ({bonusRows.length})</summary>
                        <ul className="mt-1 space-y-0.5">
                          {bonusRows.map(row => (
                            <li key={row.id} className="flex justify-between gap-2"><span className="truncate">{row.label}</span><span className="font-semibold tabular-nums">+{formatNumber(row.amount)} F</span></li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      <p className="text-[11px] text-slate-400">hors P/L · débloquez des badges</p>
                    )}
                  </div>
                </dl>

                {portfolio.positions.length === 0 ? (
                  <div className="pt-6 text-center">
                    <p className="text-sm text-slate-500">Vous n'avez aucune position pour le moment.</p>
                    <div className="relative inline-block mt-3">
                      <PulseDot visible={isActive && !steps.achat} />
                      <button
                        type="button"
                        onClick={() => navigate('/markets')}
                        className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white transition-colors"
                      >
                        Explorer le marché <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ) : positionsOpen && (
                  <div id="dash-positions-list" className="mt-2 overflow-x-auto -mx-1">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-[11px] uppercase tracking-wider text-slate-500 border-b border-navy-700/10">
                          <th scope="col" className="text-left font-bold py-2.5 px-1">Action</th>
                          <th scope="col" className="text-right font-bold py-2.5 px-1">Qté</th>
                          <th scope="col" className="hidden sm:table-cell text-right font-bold py-2.5 px-1">PRU</th>
                          <th scope="col" className="hidden sm:table-cell text-right font-bold py-2.5 px-1">Cours</th>
                          <th scope="col" className="text-right font-bold py-2.5 px-1">Valeur</th>
                          <th scope="col" className="text-right font-bold py-2.5 px-1">P/L</th>
                          <th scope="col" className="py-2.5 px-1"><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-navy-700/10">
                        {portfolio.positions.map((position) => {
                          const stockData = stocksData[position.stock_ticker];
                          if (!stockData) return null;
                          const currentValue = position.quantity * stockData.current_price;
                          const positionCost = position.quantity * position.average_buy_price;
                          const gainLoss = currentValue - positionCost;
                          const gainLossPercent = positionCost > 0 ? (gainLoss / positionCost) * 100 : 0;
                          const logoUrl = getStockLogo(position.stock_ticker, stockData.logo_url);
                          return (
                            <tr key={position.stock_ticker} className="hover:bg-navy-700/[0.03]">
                              <td className="py-3 px-1">
                                <Link to={`/stock/${position.stock_ticker}`} className="flex items-center gap-2.5 group min-w-0">
                                  <span className="w-9 h-9 rounded-lg bg-navy-700 text-brand-400 flex items-center justify-center text-xs font-bold overflow-hidden shrink-0">
                                    {logoUrl ? <OptimizedImage src={logoUrl} alt="" className="w-full h-full object-cover" /> : stockData.symbol.substring(0, 2)}
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block font-bold text-navy-700 group-hover:text-brand-700">
                                      {position.stock_ticker}
                                      {stockData.is_active === false && (
                                        <span className="ml-1.5 align-middle rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600" title="Titre radié de la cote : valorisé à son dernier cours, plus négociable">Radié</span>
                                      )}
                                    </span>
                                    <span className="hidden sm:block text-xs text-slate-500 truncate max-w-[180px]">{stockData.company_name}</span>
                                  </span>
                                </Link>
                              </td>
                              <td className="py-3 px-1 text-right tabular-nums text-slate-600">{position.quantity}</td>
                              <td className="hidden sm:table-cell py-3 px-1 text-right tabular-nums text-slate-600">{formatNumber(position.average_buy_price)}</td>
                              <td className="hidden sm:table-cell py-3 px-1 text-right tabular-nums font-semibold text-navy-900">{formatNumber(stockData.current_price)}</td>
                              <td className="py-3 px-1 text-right tabular-nums font-bold text-navy-900">{formatNumber(currentValue)}</td>
                              <td className={`py-3 px-1 text-right tabular-nums ${up(gainLoss)}`}>
                                <span className="block font-bold">{sign(gainLoss)}{formatNumber(gainLoss)}</span>
                                <span className="block text-[11px]">{sign(gainLoss)}{gainLossPercent.toFixed(2)} %</span>
                              </td>
                              <td className="py-3 px-1">
                                <div className="flex items-center justify-end gap-1">
                                  <ShareButton
                                    onClick={() => {
                                      const shareDataObj: ShareablePositionData = {
                                        ticker: position.stock_ticker,
                                        companyName: stockData.company_name,
                                        quantity: position.quantity,
                                        averageBuyPrice: position.average_buy_price,
                                        currentPrice: stockData.current_price,
                                        currentValue,
                                        gainLoss,
                                        gainLossPercent,
                                        logoUrl: stockData.logo_url || undefined,
                                      };
                                      openShareModal({ type: 'POSITION', data: shareDataObj, generatedContent: '' });
                                    }}
                                    variant="ghost"
                                    size="sm"
                                    label=""
                                  />
                                  {stockData.is_active !== false && <button
                                    type="button"
                                    onClick={() => {
                                      if (!canTrade) {
                                        toast.error(tradingBlockedReason || 'Trading non autorisé');
                                        return;
                                      }
                                      setSelectedPosition(position);
                                      setSellQuantity(1);
                                      setSellModalOpen(true);
                                    }}
                                    className="h-8 px-3 rounded-md border border-navy-700/15 text-xs font-bold text-navy-700 hover:border-red-500 hover:text-red-600 transition-colors"
                                  >
                                    Vendre
                                  </button>}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Alertes de prix : liste déroulante */}
              <div className={sec}>
                <DashboardPriceAlerts id="dash-alerts" />
              </div>
            </div>

            {/* ── Colonne latérale : marché → progression → relations → rendez-vous ── */}
            <aside className={`min-w-0 ${col} ${G ? '' : 'border-t lg:border-t-0 border-navy-700/10 [&>*:first-child]:!pt-7 lg:[&>*:first-child]:!pt-0'}`}>

              {/* Aperçu du marché */}
              <section id="dash-market" aria-labelledby="dash-market-title" className={sec}>
                <div className="flex items-center justify-between gap-3 mb-2">
                  <SectionTitle id="dash-market-title" icon={Activity} title="Aperçu du marché" />
                  <Link to="/indices" className="text-xs font-semibold text-navy-700 hover:text-brand-700">Indices</Link>
                </div>
                {marketIndices.length > 0 ? (
                  <ul className="divide-y divide-navy-700/10">
                    {marketIndices.map((index) => {
                      // Jour sans cotation : la variation du jour est nulle
                      const indexChange = marketOpenToday ? index.daily_change_percent : 0;
                      return (
                      <li key={index.id} className="flex items-baseline justify-between gap-3 py-2.5">
                        <span className="text-sm text-slate-600 truncate">{index.index_name}</span>
                        <span className="flex items-baseline gap-3 shrink-0">
                          <span className="font-bold text-navy-900 tabular-nums">{formatNumber(index.index_value)}</span>
                          <span className={`w-16 text-right text-sm font-bold tabular-nums ${up(indexChange)}`}>
                            {sign(indexChange)}{indexChange.toFixed(2)} %
                          </span>
                        </span>
                      </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="py-4 text-sm text-slate-500">Aucune donnée d'indice disponible.</p>
                )}
              </section>

              {/* Progression : niveau, défis de la semaine, apprentissage */}
              {(gamificationSummary?.xp || activeChallenges.length > 0 || learningProgress) && (
                <section id="dash-progress" aria-labelledby="dash-progress-title" className={sec}>
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <SectionTitle id="dash-progress-title" icon={Trophy} title="Ma progression" />
                    {gamificationSummary?.xp && <LevelBadge level={gamificationSummary.xp.level ?? 1} size="sm" />}
                  </div>

                  {gamificationSummary?.xp && (
                    <>
                      <XPProgressBar stats={gamificationSummary.xp} size="sm" />
                      <dl className="mt-4 grid grid-cols-2 border-y border-navy-700/10 divide-x divide-navy-700/10">
                        <div className="py-3 pr-3">
                          <dt className="flex items-center gap-1.5 text-xs text-slate-500"><Flame className="w-3.5 h-3.5 text-brand-500" aria-hidden="true" /> Série</dt>
                          <dd className="mt-0.5 text-lg font-extrabold text-navy-700 tabular-nums">
                            {gamificationSummary.streak?.current_streak ?? 0} <span className="text-xs font-medium text-slate-500">jours</span>
                          </dd>
                        </div>
                        <div className="py-3 pl-3 min-w-0">
                          <dt className="text-xs text-slate-500">Derniers badges</dt>
                          <dd className="mt-1 flex gap-1.5">
                            {(gamificationSummary.achievements?.recent ?? []).slice(0, 4).map((ua) => (
                              <span key={ua.id} title={ua.achievement?.name || ''} className="w-7 h-7 rounded-md bg-navy-700 flex items-center justify-center">
                                <AchievementGlyph icon={ua.achievement?.icon} className="w-3.5 h-3.5 text-brand-400" />
                                <span className="sr-only">{ua.achievement?.name}</span>
                              </span>
                            ))}
                            {(gamificationSummary.achievements?.recent ?? []).length === 0 && (
                              <Link to="/achievements" className="text-xs font-semibold text-navy-700 hover:text-brand-700">Voir les badges</Link>
                            )}
                          </dd>
                        </div>
                      </dl>
                    </>
                  )}

                  {/* Défis de la semaine */}
                  {activeChallenges.length > 0 && (
                    <div className="mt-5">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700">Défis de la semaine</h3>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {activeChallenges.filter(c => c.completed).length}/{activeChallenges.length}
                          {challengeTimeLeft && <> · {challengeTimeLeft}</>}
                        </span>
                      </div>
                      <ul className="divide-y divide-navy-700/10">
                        {activeChallenges.map(p => {
                          const pctDone = Math.min(100, (p.current / Math.max(1, p.challenge.target)) * 100);
                          const Icon = CHALLENGE_ICONS[p.challenge.challenge_type] ?? Gift;
                          const claimable = p.completed && !p.claimed;
                          return (
                            <li key={p.id} className="flex items-center gap-3 py-2.5">
                              <span className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${p.completed ? 'bg-green-50 text-green-600' : 'bg-navy-700/[0.06] text-navy-700'}`}>
                                {p.completed ? <Check className="w-4 h-4" aria-hidden="true" /> : <Icon className="w-3.5 h-3.5" aria-hidden="true" />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className={`text-sm font-semibold truncate ${p.claimed ? 'text-slate-400 line-through' : 'text-navy-900'}`} title={p.challenge.description}>{p.challenge.title}</p>
                                <div className="mt-1 flex items-center gap-2">
                                  <div className="flex-1 h-1 rounded-full bg-navy-700/10 overflow-hidden">
                                    <div className={`h-full rounded-full ${p.completed ? 'bg-green-500' : 'bg-brand-500'}`} style={{ width: `${pctDone}%` }} />
                                  </div>
                                  <span className="text-[11px] text-slate-500 tabular-nums">{Math.min(p.current, p.challenge.target)}/{p.challenge.target}</span>
                                </div>
                              </div>
                              {claimable ? (
                                <button
                                  type="button"
                                  onClick={() => claimChallengeMutation.mutate(p.challengeId)}
                                  disabled={claimChallengeMutation.isPending && claimChallengeMutation.variables === p.challengeId}
                                  className="shrink-0 h-7 px-2.5 rounded-md bg-brand-500 text-navy-900 text-xs font-bold hover:bg-brand-600 hover:text-white disabled:opacity-60"
                                >
                                  +{p.challenge.xp_reward} XP
                                </button>
                              ) : (
                                <span className="shrink-0 text-[11px] font-semibold text-slate-400 tabular-nums">+{p.challenge.xp_reward} XP</span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {activeChallenges.filter(c => c.completed && !c.claimed).length > 1 && (
                        <button
                          type="button"
                          onClick={() => claimAllMutation.mutate()}
                          disabled={claimAllMutation.isPending}
                          className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700 disabled:opacity-60"
                        >
                          <Gift className="w-4 h-4 text-brand-500" aria-hidden="true" /> Tout réclamer
                        </button>
                      )}
                    </div>
                  )}

                  {/* Apprentissage */}
                  {learningProgress && (
                    <div className="mt-5">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700">Apprentissage</h3>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {learningProgress.completedModules}/{learningProgress.totalModules} modules
                          {learningProgress.averageScore > 0 && <> · quiz {learningProgress.averageScore} %</>}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-navy-700/10 overflow-hidden">
                        <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${learningProgress.progressPercent}%` }} />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-3">
                        <p className="text-xs text-slate-500">
                          {learningProgress.totalModules - learningProgress.completedModules > 0
                            ? `Encore ${learningProgress.totalModules - learningProgress.completedModules} module${learningProgress.totalModules - learningProgress.completedModules > 1 ? 's' : ''} avant le certificat`
                            : 'Tous les modules sont terminés'}
                        </p>
                        <Link to="/learn" className="shrink-0 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 hover:text-brand-700">
                          <GraduationCap className="w-4 h-4" aria-hidden="true" /> Continuer
                        </Link>
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Fil de vos relations */}
              <section id="dash-feed" aria-labelledby="dash-feed-title" className={sec}>
                <div className="flex items-center justify-between gap-3 mb-2">
                  <SectionTitle id="dash-feed-title" icon={Users2} title="Fil de vos relations" />
                  <Link to="/community?following=true" className="text-xs font-semibold text-navy-700 hover:text-brand-700">Voir tout</Link>
                </div>
                {recentFollowingPosts.length === 0 ? (
                  <p className="py-3 text-sm text-slate-500">
                    Suivez des investisseurs pour voir leurs analyses ici.{' '}
                    <Link to="/community" className="font-semibold text-navy-700 hover:text-brand-700">Découvrir la communauté</Link>
                  </p>
                ) : (
                  <ul className="divide-y divide-navy-700/10">
                    {recentFollowingPosts.map((post: any) => {
                      const cfg = POST_TYPE_INFO[post.type as string] || { label: 'Publication', Icon: MessageSquare };
                      const { Icon } = cfg;
                      const authorName = post.author?.name
                        ? `${post.author.name}${post.author.lastname ? ' ' + post.author.lastname : ''}`
                        : post.author?.profile?.username || 'Un investisseur';
                      const avatarUrl = post.author?.profile?.avatar_url;
                      return (
                        <li key={post.id}>
                          <button
                            type="button"
                            onClick={() => navigate(`/community?postId=${post.id}`)}
                            className="w-full text-left py-3 flex gap-2.5 group"
                          >
                            <span className="w-8 h-8 rounded-full bg-navy-700 text-white flex items-center justify-center text-[11px] font-bold overflow-hidden shrink-0">
                              {avatarUrl ? <img src={avatarUrl} alt="" className="w-full h-full object-cover" /> : authorName.charAt(0).toUpperCase()}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 text-xs">
                                <span className="font-semibold text-navy-900 truncate">{authorName}</span>
                                <span className="text-slate-400 shrink-0">· {timeAgo(post.created_at)}</span>
                              </span>
                              <span className="block mt-0.5 text-sm text-slate-600 leading-snug line-clamp-2 group-hover:text-navy-700">
                                {post.title ? <span className="font-semibold text-navy-700">{post.title} — </span> : null}{post.content}
                              </span>
                              <span className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                                <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wide text-brand-700"><Icon className="w-3 h-3" aria-hidden="true" />{cfg.label}</span>
                                <span className="flex items-center gap-1"><Heart className="w-3 h-3" aria-hidden="true" />{post.likes_count ?? 0}</span>
                                <span className="flex items-center gap-1"><MessageSquare className="w-3 h-3" aria-hidden="true" />{post.comments_count ?? 0}</span>
                                {post.stock_symbol && <span className="ml-auto font-bold text-navy-700">{post.stock_symbol}</span>}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Rendez-vous : groupe WhatsApp (widget webinaire retiré, page webinaires fermée) */}
              <div className={sec}>
                <WhatsAppGroupCTA placement="dashboard" variant="row" />
              </div>
            </aside>
          </div>
        </div>

        {/* Menu flottant des sections (tablette / ordinateur) */}
        <nav
          aria-label="Sections du tableau de bord"
          className={`hidden md:flex fixed bottom-5 left-1/2 -translate-x-1/2 z-30 rounded-full p-1.5 gap-1 shadow-2xl ${G ? 'glass-pill !bg-black/40 shadow-black/40' : 'bg-white/95 backdrop-blur ring-1 ring-navy-700/10 shadow-navy-900/15'}`}
        >
          {DASH_NAV.map(n => {
            const on = activeSection === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => goTo(n.id)}
                aria-current={on ? 'true' : undefined}
                className={`px-3.5 lg:px-4 py-1.5 rounded-full text-sm font-semibold transition-colors ${on
                  ? (G ? 'bg-[#fff] text-navy-900' : '')
                  : (G ? 'text-white/75 hover:text-white' : 'text-slate-600 hover:text-navy-700')}`}
                style={on && !G ? activeChip : undefined}
              >
                {n.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setCustomizerOpen(true)}
            className={`ml-1 w-8 h-8 rounded-full flex items-center justify-center ${G ? 'bg-[#fff] text-navy-900 hover:bg-white/90' : 'bg-brand-500 text-navy-900 hover:bg-brand-600'}`}
            aria-label="Personnaliser le tableau de bord"
            title="Personnaliser"
          >
            <Palette className="w-4 h-4" />
          </button>
        </nav>
      </div>

      {/* SIMBA : bouton flottant + panneau (hors du thème pour garder ses couleurs) */}
      {!simbaOpen && <SimbaFab onClick={() => setSimbaOpen(true)} />}
      <SimbaPortfolioAdvisor walletType={walletMode} isOpen={simbaOpen} onClose={closeSimba} />

      <DashboardCustomizer open={customizerOpen} theme={theme} onChange={updateTheme} onClose={closeCustomizer} />

      {/* Modal de vente */}
      {sellModalOpen && selectedPosition && (
        <div className="fixed inset-0 z-[60] bg-navy-900/60 flex items-center justify-center p-4" onClick={() => setSellModalOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="sell-title" className="w-full max-w-md rounded-2xl bg-white text-navy-900 p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 id="sell-title" className="text-xl font-extrabold text-navy-700">Vendre {selectedPosition.stock_ticker}</h3>
              <button type="button" onClick={() => setSellModalOpen(false)} aria-label="Fermer" className="p-1 rounded-full text-slate-400 hover:text-navy-700">
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-sm text-slate-500 mb-1">Quantité disponible : {selectedPosition.quantity}</p>
                <Input
                  type="number"
                  min="1"
                  max={selectedPosition.quantity}
                  value={sellQuantity}
                  onChange={(e) => setSellQuantity(Math.max(1, Math.min(selectedPosition.quantity, parseInt(e.target.value) || 1)))}
                  label="Quantité à vendre"
                />
              </div>

              {stocksData[selectedPosition.stock_ticker] && (() => {
                const currentPrice = stocksData[selectedPosition.stock_ticker].current_price;
                const averageBuyPrice = selectedPosition.average_buy_price;
                const unitGainLoss = currentPrice - averageBuyPrice;
                const sellGainLoss = unitGainLoss * sellQuantity;
                const gainLossPercent = averageBuyPrice > 0 ? (unitGainLoss / averageBuyPrice) * 100 : 0;
                const isProfit = sellGainLoss >= 0;

                return (
                  <dl className="divide-y divide-navy-700/10 border-y border-navy-700/10 text-sm">
                    <div className="flex justify-between py-2"><dt className="text-slate-500">Prix de revient unitaire (PRU)</dt><dd className="font-semibold tabular-nums">{formatNumber(averageBuyPrice)} F</dd></div>
                    <div className="flex justify-between py-2"><dt className="text-slate-500">Cours actuel</dt><dd className="font-semibold tabular-nums">{formatNumber(currentPrice)} F</dd></div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">{isProfit ? 'Plus-value' : 'Moins-value'}</dt>
                      <dd className={`font-bold tabular-nums ${isProfit ? 'text-green-600' : 'text-red-600'}`}>
                        {isProfit ? '+' : ''}{formatNumber(sellGainLoss)} F ({isProfit ? '+' : ''}{gainLossPercent.toFixed(2)} %)
                      </dd>
                    </div>
                    <div className="flex justify-between py-2.5"><dt className="font-semibold text-navy-700">Total à recevoir</dt><dd className="text-lg font-extrabold text-navy-700 tabular-nums">{formatNumber(sellQuantity * currentPrice)} F</dd></div>
                  </dl>
                );
              })()}

              <div className="flex gap-3">
                <button type="button" onClick={() => setSellModalOpen(false)} className="flex-1 h-11 rounded-lg border border-navy-700/15 font-semibold text-navy-700 hover:border-brand-500">
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={handleSell}
                  disabled={sellStock.isPending}
                  className="flex-1 h-11 rounded-lg bg-navy-700 text-white font-bold hover:bg-navy-800 disabled:opacity-60"
                >
                  {sellStock.isPending ? 'Vente…' : 'Confirmer la vente'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal d'achat */}
      {buyModalOpen && selectedStockToBuy && (
        <div className="fixed inset-0 z-[60] bg-navy-900/60 flex items-center justify-center p-4" onClick={() => setBuyModalOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="buy-title" className="w-full max-w-md rounded-2xl bg-white text-navy-900 p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 id="buy-title" className="text-xl font-extrabold text-navy-700">Acheter {selectedStockToBuy.symbol}</h3>
              <button type="button" onClick={() => setBuyModalOpen(false)} aria-label="Fermer" className="p-1 rounded-full text-slate-400 hover:text-navy-700">
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="space-y-4">
              <Input
                type="number"
                min="1"
                value={buyQuantity}
                onChange={(e) => setBuyQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                label="Quantité"
              />

              <dl className="divide-y divide-navy-700/10 border-y border-navy-700/10 text-sm">
                <div className="flex justify-between py-2"><dt className="text-slate-500">Prix unitaire</dt><dd className="font-semibold tabular-nums">{formatNumber(selectedStockToBuy.current_price)} F</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-500">Total à payer</dt><dd className="font-bold text-navy-700 tabular-nums">{formatNumber(buyQuantity * selectedStockToBuy.current_price)} F</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-500">Liquidités disponibles</dt><dd className="font-semibold tabular-nums">{formatNumber(portfolio.cash_balance)} F</dd></div>
              </dl>

              {buyQuantity * selectedStockToBuy.current_price > portfolio.cash_balance && (
                <p role="alert" className="flex items-start gap-2 border-l-2 border-red-500 bg-red-50 px-3 py-2 text-sm text-red-800">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" /> Liquidités insuffisantes pour cet achat.
                </p>
              )}

              <div className="flex gap-3">
                <button type="button" onClick={() => setBuyModalOpen(false)} className="flex-1 h-11 rounded-lg border border-navy-700/15 font-semibold text-navy-700 hover:border-brand-500">
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={handleBuy}
                  disabled={buyStock.isPending || buyQuantity * selectedStockToBuy.current_price > portfolio.cash_balance}
                  className="flex-1 h-11 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {buyStock.isPending ? 'Achat…' : 'Acheter'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal vérification email (J+14) */}
      {showEmailVerifModal && (
        <EmailVerificationModal onClose={() => setShowEmailVerifModal(false)} />
      )}

      {/* Share Modal */}
      <ShareModal
        isOpen={isShareModalOpen}
        onClose={closeShareModal}
        shareData={shareData}
      />
    </>
  );
}

// ── Éléments de présentation ─────────────────────────────────────────────────

function SectionTitle({ id, icon: Icon, title, className = '' }: { id?: string; icon: LucideIcon; title: string; className?: string }) {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4 text-brand-400" aria-hidden="true" />
      </div>
      <h2 id={id} className="font-extrabold text-navy-700">{title}</h2>
    </div>
  );
}

function EmptyLine({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="py-10 text-center">
      <Icon className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
      <p className="mt-2 text-sm text-slate-500">{text}</p>
    </div>
  );
}

const CHALLENGE_ICONS: Partial<Record<GamificationChallengeType, LucideIcon>> = {
  module: BookOpen,
  quiz: CheckCircle,
  trade: TrendingUp,
  social: Users,
  streak: Flame,
};

const POST_TYPE_INFO: Record<string, { label: string; Icon: LucideIcon }> = {
  ANALYSIS: { label: 'Analyse', Icon: BarChart2 },
  OPINION: { label: 'Opinion', Icon: MessageSquare },
  QUESTION: { label: 'Question', Icon: HelpCircle },
  TRANSACTION: { label: 'Transaction', Icon: TrendingUp },
  ACHIEVEMENT: { label: 'Succès', Icon: Star },
  ARTICLE: { label: 'Article', Icon: BookOpen },
};

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.floor(h / 24)} j`;
}
