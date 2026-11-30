// src/components/HomePage.tsx - VERSION REFONTE COMPLÈTE
import { useRef, useEffect, useLayoutEffect, useState, lazy, Suspense, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/home';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import OptimizedImage from './ui/OptimizedImage';
import {
  TrendingUp,
  TrendingDown,
  ArrowRight,
  BookOpen,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Star,
  Quote,
  Award,
  Heart,
  MessageCircle,
} from 'lucide-react';
import { useHomePageData, useRecentNews, type Stock } from '../hooks/useApi';
import { Button, LoadingSpinner, ErrorMessage } from './ui';
import { apiClient } from '../lib/api-client';
import { useAuth } from '../contexts/AuthContext';
import { API_BASE_URL, authFetch } from '../config/api';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { InstallInstructions } from './pwa/InstallPrompt';
import { BRVM_NEWS_META as BRVM_NEWS } from 'virtual:brvm-news-meta';
import SimulatorCarousel from './SimulatorCarousel';

// Graphique interactif chargé à la demande : la bibliothèque de graphiques
// n'est téléchargée que lorsque la section « Top & Flop » approche de l'écran.
const HomeStockChart = lazy(() => import('./home/HomeStockChart'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Scroll-reveal wrapper – respects prefers-reduced-motion */
/** Ne monte ses enfants que lorsque le bloc approche de l'écran (≈ 300 px avant). */
function WhenVisible({ children, height }: { children: ReactNode; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  return <div ref={ref} style={{ minHeight: height }}>{visible ? children : null}</div>;
}

// ── Habillage éditorial : les sections se posent sur la page, sans cartes ──
function Eyebrow({ children, center = false, live = false }: { children: ReactNode; center?: boolean; live?: boolean }) {
  return (
    <p className={`flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-4 ${center ? 'justify-center' : ''}`}>
      {live ? (
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full rounded-full bg-brand-500 opacity-60 animate-ping" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-500" />
        </span>
      ) : (
        <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
      )}
      {children}
    </p>
  );
}

function TextLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="group inline-flex items-center gap-1.5 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors whitespace-nowrap"
    >
      {children}
      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
    </Link>
  );
}

function SectionHeader({ eyebrow, title, subtitle, action, live = false }: {
  eyebrow: string; title: string; subtitle?: string; action?: ReactNode; live?: boolean;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-10 md:mb-12">
      <div>
        <Eyebrow live={live}>{eyebrow}</Eyebrow>
        <h2 className="text-3xl md:text-4xl font-extrabold text-navy-700 leading-tight tracking-tight">{title}</h2>
        {subtitle && <p className="text-slate-600 mt-2 max-w-2xl">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function AnimatedSection({
  children,
  className = '',
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }
    // Déjà dans le viewport au montage → afficher immédiatement (avant paint), sans flash opacity-0.
    // L'IntersectionObserver ne sert que pour les sections sous la ligne de flottaison (reveal au scroll).
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) { setVisible(true); obs.disconnect(); }
      },
      { threshold: 0.07, rootMargin: '0px 0px -40px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`transition-all duration-700 ease-out ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'} ${className}`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}

/** Styled country badge – replaces emoji flags */
function CountryBadge({ code, name }: { code: string; name: string }) {
  const palette: Record<string, string> = {
    SN: 'bg-green-50 text-green-700 border-green-200',
    GH: 'bg-amber-50  text-amber-700  border-amber-200',
    CI: 'bg-brand-50 text-brand-700 border-brand-200',
    BF: 'bg-red-50    text-red-700    border-red-200',
    ML: 'bg-yellow-50 text-yellow-700 border-yellow-200',
    TG: 'bg-lime-50   text-lime-700   border-lime-200',
    BJ: 'bg-green-50 text-green-700 border-green-200',
    NE: 'bg-brand-50 text-brand-700 border-brand-200',
  };
  const cls = palette[code] ?? 'bg-slate-50 text-slate-600 border-slate-200';
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${cls}`}>
      <span className="font-mono text-[9px] opacity-50 tracking-widest">{code}</span>
      {name}
    </span>
  );
}

// ---------------------------------------------------------------------------
// HomePage
// ---------------------------------------------------------------------------

export default function HomePage() {
  const { isLoggedIn } = useAuth();
  const { showInstructions, closeInstructions, platform } = useInstallPrompt();
  const newsContainerRef = useRef<HTMLDivElement>(null);

  const [currentBgIndex, setCurrentBgIndex] = useState(0);

  const backgroundImages = [
    '/images/brvm-growth.webp',
    '/images/financial-ratios.webp',
    '/images/sonatel-dividend.webp',
  ];

  const { data, isLoading, error, refetch } = useHomePageData();
  // Top & Flop du jour : plus forte hausse et plus forte baisse
  const topOfDay = data?.topStocks?.[0];
  const flopOfDay = (data?.flopStocks ?? []).find(st => st.symbol !== topOfDay?.symbol);
  const movers: { kind: 'top' | 'flop'; stock: Stock }[] = [
    ...(topOfDay ? [{ kind: 'top' as const, stock: topOfDay }] : []),
    ...(flopOfDay ? [{ kind: 'flop' as const, stock: flopOfDay }] : []),
  ];

  // Actualités : articles publiés en base (API /news) + dossiers éditoriaux BRVM,
  // fusionnés puis triés du plus récent au plus ancien (les 8 premiers).
  const { data: dbNews } = useRecentNews(12);
  const NEWS_CATEGORY_LABELS: Record<string, string> = {
    marches: 'Marchés', analyse: 'Analyse', economie: 'Économie', interview: 'Interview',
    resultats: 'Résultats', dividendes: 'Dividendes', startup: 'Startup',
  };
  const recentNewsItems = [
    ...(Array.isArray(dbNews) ? dbNews : [])
      .filter(a => a.published_at && a.title)
      .map(a => ({
        key: `db-${a.id}`,
        to: a.slug ? `/news/${a.slug}` : '/news',
        title: a.title,
        summary: a.summary ?? '',
        category: a.category ? (NEWS_CATEGORY_LABELS[a.category.toLowerCase()] ?? a.category) : 'Actualité',
        image_url: a.image_url ?? undefined,
        publishedAt: a.published_at as string,
        isFeatured: !!a.is_featured,
      })),
    ...BRVM_NEWS.map(a => ({
      key: `brvm-${a.id}`,
      to: `/news/${a.id}`,
      title: a.title,
      summary: a.summary,
      category: a.category,
      image_url: a.image_url,
      publishedAt: a.publishedAt,
      isFeatured: a.isFeatured,
    })),
  ]
    .sort((x, y) => new Date(y.publishedAt).getTime() - new Date(x.publishedAt).getTime())
    .slice(0, 8);

  const { data: communityData } = useQuery({
    queryKey: ['home-community-preview'],
    queryFn: async () => {
      const response = await apiClient.get('/social/community?page=1&limit=20');
      return response.data;
    },
    staleTime: 5 * 60 * 1000,
  });
  const topCommunityPosts = ((communityData?.data || communityData?.posts || []) as any[])
    .sort((a: any, b: any) => (b.likes_count + b.comments_count) - (a.likes_count + a.comments_count))
    .slice(0, 3);

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentBgIndex((prev) => (prev + 1) % backgroundImages.length);
    }, 6000);
    return () => clearInterval(interval);
  }, []);

  const testimonials = [
    {
      id: 1,
      name: 'Aminata Diallo',
      role: 'Investisseuse depuis 2 ans',
      countryCode: 'SN',
      countryName: 'Sénégal',
      avatar: '/avatars/aminata.webp',
      rating: 5,
      comment:
        "AfriBourse m'a permis de comprendre la BRVM et de faire mes premiers investissements en toute confiance. Les formations sont exceptionnelles !",
    },
    {
      id: 2,
      name: 'Kwame Mensah',
      role: 'Entrepreneur',
      countryCode: 'GH',
      countryName: 'Ghana',
      avatar: '/avatars/kwame.webp',
      rating: 5,
      comment:
        "Interface intuitive, données en temps réel et analyses pertinentes. C'est l'outil qu'il manquait pour investir en Afrique de l'Ouest.",
    },
    {
      id: 3,
      name: 'Fatou Koné',
      role: 'Cadre bancaire',
      countryCode: 'CI',
      countryName: "Côte d'Ivoire",
      avatar: '/avatars/fatou.webp',
      rating: 5,
      comment:
        "Grâce à AfriBourse, j'ai diversifié mon portefeuille et augmenté mes rendements de 35% en 1 an. Je recommande vivement !",
    },
  ];

  const faqData = [
    {
      id: 1,
      question: "Qu'est-ce que la BRVM ?",
      answer:
        "La BRVM (Bourse Régionale des Valeurs Mobilières) est la bourse des valeurs des pays de l'UEMOA (Union Économique et Monétaire Ouest Africaine). Elle permet d'investir dans des entreprises cotées d'Afrique de l'Ouest.",
    },
    {
      id: 2,
      question: 'Combien faut-il pour commencer à investir ?',
      answer:
        'Vous pouvez commencer avec aussi peu que 50 000 FCFA. AfriBourse vous aide à démarrer progressivement avec 9 modules de formation gratuits et un simulateur de portefeuille.',
    },
    {
      id: 3,
      question: 'Les formations sont-elles vraiment gratuites ?',
      answer:
        "Oui ! Tous nos modules d'apprentissage de base sont 100% gratuits. Nous proposons également des formations avancées premium pour ceux qui veulent aller plus loin.",
    },
    {
      id: 4,
      question: 'Comment puis-je suivre mes investissements ?',
      answer:
        "AfriBourse propose un tableau de bord complet avec suivi en temps réel de votre portefeuille, graphiques de performance, et alertes personnalisées sur vos actions préférées.",
    },
    {
      id: 5,
      question: "Est-ce que je peux investir depuis n'importe quel pays ?",
      answer:
        "Oui, AfriBourse est accessible depuis n'importe où dans le monde. Vous avez besoin d'un compte SGI (Société de Gestion et d'Intermédiation) local pour exécuter vos ordres.",
    },
  ];

  const [openFaqId, setOpenFaqId] = useState<number | null>(null);
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [hoveredStar, setHoveredStar] = useState(0);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  function formatNumber(num: number | null | undefined, options?: Intl.NumberFormatOptions): string {
    if (num == null) return 'N/A';
    return new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
      ...options,
    }).format(num);
  }

  const scrollNews = (direction: 'left' | 'right') => {
    if (!newsContainerRef.current) return;
    const scrollAmount = newsContainerRef.current.offsetWidth * 0.8;
    newsContainerRef.current.scrollBy({
      left: direction === 'right' ? scrollAmount : -scrollAmount,
      behavior: 'smooth',
    });
  };

  const handleSubmitReview = async () => {
    if (reviewRating === 0) { setReviewError('Veuillez sélectionner une note'); return; }
    if (reviewText.trim().length === 0) { setReviewError('Veuillez saisir votre avis'); return; }
    setReviewSubmitting(true);
    setReviewError(null);
    try {
      const res = await authFetch(`${API_BASE_URL}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: reviewRating, text: reviewText.trim() }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || "Erreur lors de l'envoi");
      }
      setReviewRating(0);
      setReviewText('');
      setIsReviewModalOpen(false);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Erreur inconnue');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const closeReviewModal = () => {
    setIsReviewModalOpen(false);
    setReviewRating(0);
    setReviewText('');
    setHoveredStar(0);
  };

  useEffect(() => {
    const interval = setInterval(() => {
      const container = newsContainerRef.current;
      if (container && !container.matches(':hover')) {
        const isAtEnd = container.scrollLeft + container.offsetWidth >= container.scrollWidth - 20;
        if (isAtEnd) container.scrollTo({ left: 0, behavior: 'smooth' });
        else scrollNews('right');
      }
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  if (isLoading) return <LoadingSpinner fullScreen text="Chargement de la page d'accueil..." />;
  if (error) {
    return (
      <ErrorMessage
        fullScreen
        title="Erreur de chargement"
        message={error.message}
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <>
      <Helmet>
        <title>AfriBourse (Africbourse) — Investissez sur la BRVM, la Bourse d'Afrique de l'Ouest</title>
        <meta name="description" content="AfriBourse (africbourse.com) — la plateforme BRVM pour apprendre à investir sur les actions brvm. Simulateur gratuit, cours brvm en temps réel, formations et analyses pour la Bourse Régionale des Valeurs Mobilières (UEMOA)." />
        <meta name="keywords" content="brvm, brvm action, brvm bourse, cours brvm, brvm aujourd'hui, brvm composite, investir brvm, bourse brvm, action brvm, brvm abidjan, simulateur bourse Afrique, bourse Afrique de l'Ouest, bourse Côte d'Ivoire, bourse UEMOA, formation investissement BRVM, AfriBourse, Africbourse" />
        <link rel="canonical" href={`${SITE_URL}/`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="AfriBourse — Investissez sur la BRVM, la Bourse d'Afrique de l'Ouest" />
        <meta property="og:description" content="Apprenez à investir sur la BRVM avec notre simulateur gratuit, nos formations et l'analyse des marchés boursiers d'Afrique de l'Ouest." />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={`${SITE_URL}/`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content="@AfriBourseStart" />
        <meta name="twitter:title" content="AfriBourse — Investissez sur la BRVM" />
        <meta name="twitter:description" content="Simulateur, formations et analyse des marchés BRVM pour les investisseurs d'Afrique de l'Ouest." />
        <meta name="twitter:image" content={OG_IMAGE} />
        <script type="application/ld+json">{JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          "mainEntity": [
            {
              "@type": "Question",
              "name": "Qu'est-ce que la BRVM ?",
              "acceptedAnswer": { "@type": "Answer", "text": "La BRVM (Bourse Régionale des Valeurs Mobilières) est la bourse commune des 8 pays de l'UEMOA : Côte d'Ivoire, Sénégal, Burkina Faso, Mali, Niger, Togo, Bénin et Guinée-Bissau. Son siège est à Abidjan." }
            },
            {
              "@type": "Question",
              "name": "Comment investir sur la BRVM depuis l'Afrique de l'Ouest ?",
              "acceptedAnswer": { "@type": "Answer", "text": "Pour investir sur la BRVM, vous devez ouvrir un compte titres auprès d'une SGI (Société de Gestion et d'Intermédiation) agréée. AfriBourse vous propose un simulateur gratuit pour vous entraîner avant de franchir le pas avec de l'argent réel." }
            },
            {
              "@type": "Question",
              "name": "AfriBourse est-il gratuit ?",
              "acceptedAnswer": { "@type": "Answer", "text": "Oui. L'accès au simulateur de portefeuille virtuel, aux modules de formation de base et aux cours de la BRVM est entièrement gratuit. Des fonctionnalités avancées sont disponibles en version premium." }
            }
          ]
        })}</script>
      </Helmet>
      {/* Keyframe animations */}
      <style>{`
        @keyframes floatOrb {
          from { transform: translate(0, 0) scale(1); }
          to   { transform: translate(24px, -32px) scale(1.06); }
        }
        @keyframes floatOrb2 {
          from { transform: translate(0, 0) scale(1); }
          to   { transform: translate(-18px, 20px) scale(1.04); }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-orb] { animation: none !important; }
        }
      `}</style>

      <div className="pb-16 md:pb-24">

        {/* === Hero === */}
        <section className="relative bg-navy-900 text-white pt-10 pb-10 md:pt-16 md:pb-14 overflow-hidden">
          {/* Rotating background images */}
          {backgroundImages.map((img, index) => (
            <img
              key={index}
              src={img}
              alt=""
              aria-hidden="true"
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ${index === currentBgIndex ? 'opacity-40' : 'opacity-0'}`}
            />
          ))}

          {/* Overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-navy-900 via-navy-900/60 to-navy-900/20" />

          {/* Animated gradient orbs */}
          <div
            data-orb
            className="absolute -top-32 -right-32 w-[640px] h-[640px] rounded-full pointer-events-none"
            style={{
              background: 'radial-gradient(circle, rgba(244,132,24,0.18) 0%, rgba(244,132,24,0.06) 50%, transparent 70%)',
              animation: 'floatOrb 9s ease-in-out infinite alternate',
            }}
          />
          <div
            data-orb
            className="absolute bottom-0 -left-24 w-[480px] h-[480px] rounded-full pointer-events-none"
            style={{
              background: 'radial-gradient(circle, rgba(58,124,165,0.22) 0%, transparent 70%)',
              animation: 'floatOrb2 13s ease-in-out infinite alternate',
            }}
          />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 z-10">
            <div className="max-w-4xl text-center mx-auto">
              <div className="inline-flex items-center space-x-2 bg-white/10 backdrop-blur-sm border border-white/20 text-white px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold mb-4">
                <Award className="w-4 h-4 text-brand-400" aria-hidden="true" />
                <span>Plateforme #1 pour maîtriser la Bourse en Afrique de l'Ouest.</span>
              </div>

              <h1 className="text-3xl md:text-5xl font-extrabold leading-tight mb-4 tracking-tight">
                Prenez des décisions éclairées pour votre{' '}
                <span className="text-brand-400">
                  avenir financier
                </span>
              </h1>

              <p className="text-base md:text-lg text-white/85 mb-7 max-w-2xl mx-auto leading-relaxed">
                9 modules de formation gratuits, 1M de cash virtuel pour créer votre premier portefeuille, données en temps réel et analyses d'experts pour vous aider à investir intelligemment sur la BRVM
              </p>

              <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
                <Button
                  variant="primary"
                  size="lg"
                  to={'/markets'}
                >
                  <BarChart3 className="w-5 h-5 mr-2" />
                  {isLoggedIn ? 'Explorer les marchés' : 'Commencer gratuitement'}
                  <ArrowRight className="w-5 h-5 ml-2" />
                </Button>

                <Button variant="secondary" size="lg" to={'/learn'}>
                  <BookOpen className="w-5 h-5 mr-2" />
                  Apprendre à investir
                </Button>

              </div>

              {/* Stats — ancrées dans le hero */}
              <div className="mt-8 pt-6 border-t border-white/15 flex justify-center gap-10 sm:gap-20">
                <div className="text-center">
                  <p className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">47</p>
                  <p className="text-xs text-white/75 mt-1 uppercase tracking-widest font-medium">actions BRVM</p>
                </div>
                <div className="w-px bg-white/15" />
                <div className="text-center">
                  <p className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">3 000+</p>
                  <p className="text-xs text-white/75 mt-1 uppercase tracking-widest font-medium">investisseurs</p>
                </div>
              </div>

            </div>
          </div>
        </section>

        {/* === Bannière annonce === */}
        <Link
          to={'/webinaires-eco'}
          className="block bg-navy-50 border-b border-navy-700/15 cursor-pointer hover:bg-navy-700/[0.06] transition-colors duration-150"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-center gap-3 text-sm">
            <span className="inline-flex items-center gap-1.5 bg-navy-700 text-white text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide shrink-0">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
              Nouveau
            </span>
            <p className="text-navy-700 font-medium text-center">
              Parcours certifiant BRVM — obtenez votre badge d'investisseur confirmé
            </p>
            <span className="hidden sm:flex items-center gap-1 text-brand-500 font-semibold shrink-0 text-xs">
              Découvrir
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
            </span>
          </div>
        </Link>

        {/* === Simulateur === */}
        <SimulatorCarousel />

        {/* === Académie === */}
        <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
          <div className="grid md:grid-cols-2 gap-12 md:gap-20 items-center">
            <div className="text-center md:text-left">
              <Eyebrow>Académie AfriBourse</Eyebrow>
              <h2 className="text-3xl md:text-5xl font-extrabold text-navy-700 leading-[1.1] tracking-tight mb-5">
                Apprenez à investir <span className="text-brand-600">intelligemment</span>
              </h2>
              <p className="text-slate-600 text-base md:text-lg leading-relaxed mb-8 max-w-xl mx-auto md:mx-0">
                Des guides complets, des tutoriels vidéo et des analyses pour maîtriser
                l'investissement boursier. Apprenez à votre rythme.
              </p>
              <Button variant="navy" size="lg" to={isLoggedIn ? '/learn' : '/signup'}>
                <BookOpen className="w-5 h-5 mr-2" aria-hidden="true" />
                {isLoggedIn ? "Accéder à l'Académie" : 'Créer un compte gratuit'}
                <ArrowRight className="w-5 h-5 ml-2" aria-hidden="true" />
              </Button>
            </div>

            {/* Thèmes : une liste filée, sans pastilles colorées */}
            <ul className="border-t border-navy-700/10">
              {['Connaissance BRVM', 'Analyse fondamentale', 'Analyse technique', 'Portefeuille', 'Psychologie'].map((label, i) => (
                <li key={label}>
                  <Link
                    to="/learn"
                    className="group flex items-center justify-between gap-4 py-4 border-b border-navy-700/10 text-navy-700 hover:text-brand-700 transition-colors"
                  >
                    <span className="flex items-center gap-5">
                      <span className="font-mono text-xs text-brand-700 tabular-nums">0{i + 1}</span>
                      <span className="text-lg font-semibold">{label}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-navy-700/30 group-hover:text-brand-600 group-hover:translate-x-1 transition" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </AnimatedSection>

        {/* === Top & Flop du jour === */}
        {movers.length > 0 && (
          <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
            <SectionHeader
              eyebrow="Marché du jour"
              title="Top & Flop du jour"
              subtitle="La plus forte hausse et la plus forte baisse de la séance BRVM"
              action={<TextLink to="/markets">Voir le marché</TextLink>}
            />

            <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-navy-700/10">
              {movers.map(({ kind, stock }, idx) => {
                const change = stock.daily_change_percent ?? 0;
                const isUp = change >= 0;
                const label = kind === 'top' ? 'Top du jour' : isUp ? 'Plus faible hausse' : 'Flop du jour';

                return (
                  <AnimatedSection key={stock.id} delay={idx * 60}>
                    <div className={idx === 0 ? 'pb-10 md:pb-0 md:pr-12' : 'pt-10 md:pt-0 md:pl-12'}>
                      <p className={`flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] mb-4 ${kind === 'top' ? 'text-green-700' : 'text-red-600'}`}>
                        {kind === 'top'
                          ? <TrendingUp className="w-4 h-4" aria-hidden="true" />
                          : <TrendingDown className="w-4 h-4" aria-hidden="true" />}
                        {label}
                      </p>

                      <Link to={`/stock/${stock.symbol}`} state={stock} className="group block">
                        <div className="flex justify-between items-start gap-4 mb-4">
                          <div className="flex items-center gap-4 min-w-0">
                            <div className="w-12 h-12 rounded-xl bg-navy-50 flex items-center justify-center font-bold text-navy-700 text-sm overflow-hidden shrink-0">
                              {stock.logo_url
                                ? <OptimizedImage src={stock.logo_url} alt="" className="w-full h-full object-cover" />
                                : stock.symbol.substring(0, 2)
                              }
                            </div>
                            <div className="min-w-0">
                              <p className="font-extrabold text-navy-700 text-lg leading-none group-hover:text-brand-700 transition-colors">{stock.symbol}</p>
                              <p className="text-sm text-slate-500 mt-1 truncate">{stock.company_name}</p>
                              {stock.sector && <p className="text-xs text-brand-700 mt-0.5 font-semibold">{stock.sector}</p>}
                            </div>
                          </div>
                          {/* Vert / rouge conservés : convention de lecture hausse / baisse */}
                          <span className={`text-sm font-bold tabular-nums shrink-0 ${isUp ? 'text-green-700' : 'text-red-600'}`}>
                            {isUp ? '+' : ''}{change.toFixed(2)} %
                          </span>
                        </div>

                        <p className="text-4xl md:text-5xl font-extrabold text-navy-700 tabular-nums tracking-tight">
                          {formatNumber(stock.current_price)}
                          <span className="text-base font-semibold text-slate-400 ml-2">FCFA</span>
                        </p>
                      </Link>

                      <div className="mt-5">
                        <WhenVisible height={216}>
                          <Suspense fallback={<div className="h-[216px]" />}>
                            <HomeStockChart symbol={stock.symbol} height={180} />
                          </Suspense>
                        </WhenVisible>
                      </div>
                    </div>
                  </AnimatedSection>
                );
              })}
            </div>
          </AnimatedSection>
        )}

        {/* === Communauté === */}
        {topCommunityPosts.length > 0 && (
          <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
            <SectionHeader
              eyebrow="Communauté"
              title="La Communauté en effervescence"
              subtitle="Les posts qui font le plus réagir en ce moment"
              action={<TextLink to="/community">Voir la communauté</TextLink>}
            />

            <div className="grid md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-navy-700/10">
              {topCommunityPosts.map((post: any, idx: number) => {
                const authorName =
                  post.author?.profile?.username ||
                  `${post.author?.name ?? ''} ${post.author?.lastname ?? ''}`.trim();
                const avatar = post.author?.profile?.avatar_url;
                const typeLabels: Record<string, string> = {
                  ANALYSIS: 'Analyse',
                  TRANSACTION: 'Transaction',
                  OPINION: 'Opinion',
                  QUESTION: 'Question',
                  ACHIEVEMENT: 'Succès',
                  ARTICLE: 'Article',
                };
                const pad = idx === 0 ? 'pb-8 md:pb-0 md:pr-8' : idx === topCommunityPosts.length - 1 ? 'pt-8 md:pt-0 md:pl-8' : 'py-8 md:py-0 md:px-8';
                return (
                  <AnimatedSection key={post.id} delay={idx * 80}>
                    <Link to="/community" className={`group flex flex-col h-full ${pad}`}>
                      {post.type && (
                        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-700 mb-3">
                          {typeLabels[post.type] ?? post.type}
                        </span>
                      )}
                      {post.title && (
                        <p className="text-lg font-bold text-navy-700 leading-snug mb-2 line-clamp-2 group-hover:text-brand-700 transition-colors">{post.title}</p>
                      )}
                      <p className="text-sm text-slate-600 leading-relaxed line-clamp-3 flex-1">{post.content}</p>

                      <div className="flex items-center gap-3 mt-5">
                        <div className="w-8 h-8 rounded-full bg-navy-50 flex items-center justify-center font-bold text-navy-700 text-xs overflow-hidden shrink-0">
                          {avatar
                            ? <OptimizedImage src={avatar} alt="" className="w-full h-full object-cover" />
                            : authorName.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-navy-700 truncate">{authorName}</p>
                          {post.author?.profile?.verified_investor && (
                            <p className="text-xs text-brand-700 font-medium">Investisseur vérifié</p>
                          )}
                        </div>
                        <span className="flex items-center gap-3 text-xs text-slate-500 tabular-nums shrink-0">
                          <span className="flex items-center gap-1">
                            <Heart className="w-3.5 h-3.5" aria-hidden="true" />
                            {post.likes_count ?? 0}
                            <span className="sr-only">j'aime</span>
                          </span>
                          <span className="flex items-center gap-1">
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            {post.comments_count ?? 0}
                            <span className="sr-only">commentaires</span>
                          </span>
                        </span>
                      </div>
                    </Link>
                  </AnimatedSection>
                );
              })}
            </div>
          </AnimatedSection>
        )}

        {/* === Actualités du Jour — BRVM_NEWS triées par date === */}
        <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
          <SectionHeader
            eyebrow="En direct"
            live
            title="Actualités du Jour"
            subtitle="Les dernières actualités des marchés financiers africains"
            action={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Actualités précédentes"
                  onClick={() => scrollNews('left')}
                  className="p-2 rounded-full text-navy-700 hover:text-brand-700 hover:bg-navy-700/5 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  aria-label="Actualités suivantes"
                  onClick={() => scrollNews('right')}
                  className="p-2 rounded-full text-navy-700 hover:text-brand-700 hover:bg-navy-700/5 transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <span className="ml-3"><TextLink to="/news">Voir tout</TextLink></span>
              </div>
            }
          />

          <div
            ref={newsContainerRef}
            className="flex gap-8 overflow-x-auto snap-x snap-mandatory scrollbar-hide pb-4"
            style={{ scrollPadding: '1rem' }}
          >
            {recentNewsItems.map((article) => {
              const timeAgo = (dateStr: string) => {
                const diffH = Math.floor((Date.now() - new Date(dateStr).getTime()) / 3_600_000);
                if (diffH < 1)  return "moins d'1h";
                if (diffH < 24) return `il y a ${diffH}h`;
                const diffD = Math.floor(diffH / 24);
                if (diffD < 7)  return `il y a ${diffD}j`;
                return new Date(dateStr).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
              };

              return (
                <Link
                  key={article.key}
                  to={article.to}
                  className="group snap-start flex-shrink-0 w-[80%] sm:w-[46%] md:w-[31%] lg:w-[23%] flex flex-col"
                >
                  <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-navy-800">
                    {article.image_url ? (
                      <img
                        src={article.image_url}
                        alt=""
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                        loading="lazy"
                      />
                    ) : (
                      <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 70% 40%, rgba(244,132,24,0.35), transparent 60%)' }} />
                    )}
                    {article.isFeatured && (
                      <span className="absolute top-2.5 left-2.5 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-brand-500 text-navy-900">
                        À la une
                      </span>
                    )}
                  </div>

                  <p className="mt-4 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em]">
                    <span className="text-brand-700">{article.category}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="flex items-center gap-1 font-medium normal-case tracking-normal text-slate-500">
                      <Clock size={11} aria-hidden="true" />
                      {timeAgo(article.publishedAt)}
                    </span>
                  </p>
                  <h3 className="mt-2 text-base font-bold text-navy-700 leading-snug line-clamp-3 group-hover:text-brand-700 transition-colors">
                    {article.title}
                  </h3>
                  <p className="mt-2 text-sm text-slate-500 line-clamp-2 leading-relaxed">
                    {article.summary}
                  </p>
                </Link>
              );
            })}
          </div>

          <p className="text-center text-xs text-slate-400 mt-3 sm:hidden">← Faites glisser pour voir plus →</p>
        </AnimatedSection>

        {/* === Témoignages === */}
        <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
          <SectionHeader
            eyebrow="Ils nous font confiance"
            title="Ce que disent nos utilisateurs"
            subtitle="Rejoignez des milliers d'investisseurs qui ont transformé leur avenir financier avec AfriBourse"
            action={
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(true)}
                className="inline-flex items-center gap-2 text-sm font-bold text-navy-700 border-b-2 border-brand-500 pb-0.5 hover:text-brand-700 transition-colors cursor-pointer"
              >
                <Star className="w-4 h-4 text-brand-500" aria-hidden="true" />
                Laisser un avis
              </button>
            }
          />

          <div className="grid md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-navy-700/10">
            {testimonials.map((testimonial, idx) => {
              const pad = idx === 0 ? 'pb-10 md:pb-0 md:pr-10' : idx === testimonials.length - 1 ? 'pt-10 md:pt-0 md:pl-10' : 'py-10 md:py-0 md:px-10';
              return (
                <AnimatedSection key={testimonial.id} delay={idx * 100}>
                  <figure className={`flex flex-col h-full ${pad}`}>
                    <div className="flex items-center justify-between mb-5">
                      <Quote className="w-8 h-8 text-brand-500" aria-hidden="true" />
                      <div className="flex" aria-label={`${testimonial.rating} étoiles sur 5`} role="img">
                        {[...Array(testimonial.rating)].map((_, i) => (
                          <Star key={i} className="w-4 h-4 text-brand-500 fill-current" aria-hidden="true" />
                        ))}
                      </div>
                    </div>

                    <blockquote className="text-navy-700 text-lg leading-relaxed flex-1">
                      « {testimonial.comment} »
                    </blockquote>

                    <figcaption className="flex items-center gap-4 mt-8">
                      <div className="w-11 h-11 rounded-full bg-navy-700 flex items-center justify-center text-white font-bold overflow-hidden shrink-0">
                        {testimonial.avatar ? (
                          <OptimizedImage src={testimonial.avatar} alt="" className="w-full h-full object-cover" />
                        ) : (
                          testimonial.name.charAt(0)
                        )}
                      </div>
                      <div>
                        <p className="font-bold text-navy-700">{testimonial.name}</p>
                        <p className="text-sm text-slate-500">{testimonial.role}</p>
                        <div className="mt-1.5">
                          <CountryBadge code={testimonial.countryCode} name={testimonial.countryName} />
                        </div>
                      </div>
                    </figcaption>
                  </figure>
                </AnimatedSection>
              );
            })}
          </div>
        </AnimatedSection>

        {/* === FAQ === */}
        <AnimatedSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36">
          <div className="grid md:grid-cols-[1fr_1.6fr] gap-10 md:gap-20">
            <div>
              <Eyebrow>FAQ</Eyebrow>
              <h2 className="text-3xl md:text-4xl font-extrabold text-navy-700 leading-tight tracking-tight mb-4">
                Questions fréquentes
              </h2>
              <p className="text-slate-600 leading-relaxed mb-6">
                Tout ce que vous devez savoir pour commencer à investir sur la BRVM.
              </p>
              <TextLink to="/help">Consulter notre centre d'aide</TextLink>
            </div>

            <div className="border-t border-navy-700/10">
              {faqData.map((faq) => {
                const isOpen = openFaqId === faq.id;
                return (
                  <div key={faq.id} className="border-b border-navy-700/10">
                    <h3>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={`faq-${faq.id}`}
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        className="group w-full flex justify-between items-center gap-6 py-5 text-left cursor-pointer"
                      >
                        <span className={`text-base md:text-lg font-semibold transition-colors ${isOpen ? 'text-brand-700' : 'text-navy-700 group-hover:text-brand-700'}`}>
                          {faq.question}
                        </span>
                        <span
                          className={`relative w-4 h-4 shrink-0 transition-transform duration-300 ${isOpen ? 'rotate-45' : ''}`}
                          aria-hidden="true"
                        >
                          <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-brand-500" />
                          <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-brand-500" />
                        </span>
                      </button>
                    </h3>
                    <div
                      id={`faq-${faq.id}`}
                      className="overflow-hidden transition-all duration-300 ease-in-out"
                      style={{ maxHeight: isOpen ? '240px' : '0px' }}
                    >
                      <p className="text-slate-600 leading-relaxed pb-5 pr-10">
                        {faq.answer}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </AnimatedSection>

        {/* === CTA Final === */}
        <AnimatedSection className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 mt-24 md:mt-36 text-center">
          <img src="/logo-512.png" alt="" className="w-14 h-14 mx-auto mb-6" loading="lazy" />
          <h2 className="text-3xl md:text-5xl font-extrabold text-navy-700 leading-[1.1] tracking-tight mb-5">
            Prêt à commencer votre <span className="text-brand-600">voyage d'investissement</span> ?
          </h2>
          <p className="text-lg text-slate-600 mb-9 max-w-2xl mx-auto">
            Rejoignez des milliers d'investisseurs qui font confiance à AfriBourse pour développer leur patrimoine.
          </p>
          <Button variant="brand" size="lg" to={isLoggedIn ? '/markets' : '/signup'}>
            {isLoggedIn ? 'Commencer à investir' : 'Créer un compte gratuit'}
            <ArrowRight className="w-5 h-5 ml-2" aria-hidden="true" />
          </Button>
        </AnimatedSection>

        {/* === Modal Avis === */}
        {isReviewModalOpen && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4 backdrop-blur-sm">
            <div
              className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-8 relative"
              style={{ animation: 'fadeUp 0.25s ease-out both' }}
            >
              <style>{`@keyframes fadeUp { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:translateY(0); } }`}</style>

              <button
                onClick={closeReviewModal}
                className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 transition-colors duration-200 cursor-pointer"
                aria-label="Fermer"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>

              <div className="text-center mb-6">
                <div className="inline-flex items-center justify-center w-16 h-16 bg-navy-700 rounded-full mb-4">
                  <Star className="w-8 h-8 text-white" />
                </div>
                <h3 className="text-2xl font-bold text-navy-900 mb-2">Partagez votre expérience</h3>
                <p className="text-slate-600">Votre avis nous aide à améliorer nos services</p>
              </div>

              <div className="mb-6">
                <label className="block text-sm font-semibold text-slate-700 mb-3 text-center">Votre note</label>
                <div className="flex justify-center space-x-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setReviewRating(star)}
                      onMouseEnter={() => setHoveredStar(star)}
                      onMouseLeave={() => setHoveredStar(0)}
                      className="transition-transform hover:scale-110 focus:outline-none cursor-pointer"
                    >
                      <Star
                        className={`w-10 h-10 transition-colors duration-150 ${star <= (hoveredStar || reviewRating) ? 'text-yellow-400 fill-current' : 'text-slate-300'}`}
                      />
                    </button>
                  ))}
                </div>
                {reviewRating > 0 && (
                  <p className="text-center text-sm text-slate-600 mt-2">
                    {['', 'Décevant', 'Peut mieux faire', 'Correct', 'Très bien', 'Excellent'][reviewRating]}
                  </p>
                )}
              </div>

              <div className="mb-6">
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Votre avis <span className="text-slate-500 font-normal">(max 200 caractères)</span>
                </label>
                <textarea
                  value={reviewText}
                  onChange={(e) => { if (e.target.value.length <= 200) setReviewText(e.target.value); }}
                  placeholder="Partagez votre expérience avec AfriBourse..."
                  className="w-full h-32 px-4 py-3 border-2 border-slate-200 rounded-xl focus:border-navy-700 focus:ring-2 focus:ring-brand-500 transition-all resize-none"
                />
                <div className="flex justify-between items-center mt-2">
                  <p className="text-xs text-slate-500">{reviewText.length}/200 caractères</p>
                  {reviewText.length === 200 && (
                    <p className="text-xs text-brand-700 font-medium">Limite atteinte</p>
                  )}
                </div>
              </div>

              {reviewError && <p className="text-sm text-red-600 text-center -mt-2 mb-3">{reviewError}</p>}

              <div className="flex space-x-4">
                <Button variant="ghost" onClick={closeReviewModal} className="flex-1" disabled={reviewSubmitting}>
                  Annuler
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSubmitReview}
                  disabled={reviewRating === 0 || reviewText.trim().length === 0 || reviewSubmitting}
                  className="flex-1"
                >
                  {reviewSubmitting ? 'Envoi...' : "Envoyer l'avis"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {showInstructions && <InstallInstructions platform={platform} onClose={closeInstructions} />}
    </>
  );
}
