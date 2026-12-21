// src/App.tsx
import { HelmetProvider, Helmet } from 'react-helmet-async';
import { BrowserRouter, Routes, Route, useLocation, Navigate, Link } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { TrendingUp } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { lazyWithRetry as lazy } from './lib/lazyWithRetry';
import DefaultCanonical from './components/seo/DefaultCanonical';

// Query Client
import { queryClient } from './lib/queryClient';

// Context
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { TimeMachineProvider } from './contexts/TimeMachineContext';
import { ChallengeProvider } from './contexts/ChallengeContext';
import { CelebrationProvider } from './contexts/CelebrationContext';
import { OnboardingGuideProvider } from './context/OnboardingGuideContext';
import { NudgeProvider } from './contexts/NudgeContext';

// Error Boundary
import ErrorBoundary from './components/ErrorBoundary';
import SilentErrorBoundary from './components/SilentErrorBoundary';
import RouteErrorBoundary from './components/RouteErrorBoundary';

// Composants chemin critique (eager) — visibles dès le premier paint
import Header from './components/Header';
import MobileBottomNav from './components/MobileBottomNav';
import CookieConsent from './components/CookieConsent';
import { openConsentSettings } from './lib/consent';
import { isGlassRoute } from './utils/glassRoutes';
import HomePage from './components/HomePage';
import ProtectedRoute from './components/ProtectedRoute';
import AdminRoute from './components/AdminRoute';
import { OfflineBanner } from './components/pwa/OfflineBanner';
import WhatsAppGroupCTA from './components/WhatsAppGroupCTA';
// Fenêtres globales : rarement affichées, donc chargées à part (hors fichier de démarrage)
const WelcomePopup = lazy(() => import('./components/WelcomePopup'));
const CertificatePopup = lazy(() => import('./components/certificate/CertificatePopup'));
const UpgradeDialogHost = lazy(() => import('./components/plan/UpgradeDialog'));
const SessionExpiredModal = lazy(() => import('./components/ui/SessionExpiredModal').then(m => ({ default: m.SessionExpiredModal })));

// Time Machine — Apprentissage guidé historique
const TimeMachinePage = lazy(() => import('./pages/TimeMachinePage'));
const TimeMachineScenarioPage = lazy(() => import('./pages/TimeMachineScenarioPage'));
const TimeMachinePlayPage = lazy(() => import('./pages/TimeMachinePlayPage'));
const TimeMachineRecapPage = lazy(() => import('./pages/TimeMachineRecapPage'));

// Routes lazy — chargées à la demande
const MarketsPageRefactored = lazy(() => import('./components/MarketsPageRefactored'));
const IndicesPage = lazy(() => import('./components/IndicesPage'));
const StockDetailPageEnhanced = lazy(() => import('./components/StockDetailPageEnhanced'));
const ValuationPage = lazy(() => import('./pages/ValuationPage'));
const ValuationSheetPage = lazy(() => import('./pages/ValuationSheetPage'));
const GRankingPage = lazy(() => import('./pages/GRankingPage'));
const RealPortfolioPage = lazy(() => import('./pages/RealPortfolioPage'));
const SimulatedPortfoliosPage = lazy(() => import('./pages/SimulatedPortfoliosPage'));
const RealPortfolioImportPage = lazy(() => import('./pages/RealPortfolioImportPage'));
const UniWaxDashboardPage = lazy(() => import('./pages/UniWaxDashboardPage'));
const NewsPage = lazy(() => import('./components/NewsPage'));
const NewsDetailPage = lazy(() => import('./components/NewsDetailPage'));
const LearnPage = lazy(() => import('./components/LearnPage'));
const GlossaryPage = lazy(() => import('./components/GlossaryPage'));
const AboutPage = lazy(() => import('./components/AboutPage'));
const ContactPage = lazy(() => import('./components/ContactPage'));
const PrivacyPage = lazy(() => import('./components/PrivacyPage'));
const NotFoundPage = lazy(() => import('./components/NotFoundPage'));
const HelpCenterPage = lazy(() => import('./components/HelpCenterPage'));
const SubscriptionsPage = lazy(() => import('./pages/SubscriptionsPage'));
const MySubscriptionPage = lazy(() => import('./pages/MySubscriptionPage'));
const TermsOfSalePage = lazy(() => import('./pages/TermsOfSalePage'));
const CheckoutPage = lazy(() => import('./components/CheckoutPage'));
const DashboardPage = lazy(() => import('./components/DashboardPage'));
const TransactionsPage = lazy(() => import('./components/TransactionsPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const CommunityPage = lazy(() => import('./pages/CommunityPage'));
const CommunitiesPage = lazy(() => import('./pages/CommunitiesPage'));
const CommunityDetailPage = lazy(() => import('./pages/CommunityDetailPage'));
const CommunityJoinByInvitePage = lazy(() => import('./pages/CommunityJoinByInvitePage'));
const CommunityPostDetailPage = lazy(() => import('./pages/CommunityPostDetailPage'));
const TrialClaimPage = lazy(() => import('./pages/TrialClaimPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const WatchlistPage = lazy(() => import('./pages/WatchlistPage'));
const ChallengeCommunityPage = lazy(() => import('./pages/ChallengeCommunityPage'));
const AchievementsPage = lazy(() => import('./pages/AchievementsPage'));
const LeaderboardPage = lazy(() => import('./pages/LeaderboardPage'));
const SurveyPage = lazy(() => import('./pages/SurveyPage'));
const WelcomeTourPage = lazy(() => import('./pages/WelcomeTourPage'));
const OnboardingFlow = lazy(() => import('./components/onboarding/OnboardingFlow'));
const DiscoverySurvey = lazy(() => import('./components/onboarding/DiscoverySurvey'));
const AnalysisCheckoutPage = lazy(() => import('./pages/AnalysisCheckoutPage'));
const PaymentLinkPage = lazy(() => import('./pages/PaymentLinkPage'));
const InstallmentStartPage = lazy(() => import('./pages/InstallmentStartPage'));
const InstallmentPayPage = lazy(() => import('./pages/InstallmentPayPage'));
const PaymentReturnPage = lazy(() => import('./pages/PaymentReturnPage'));
const CohortCheckoutPage = lazy(() => import('./pages/CohortCheckoutPage'));
const CertificatePage = lazy(() => import('./pages/CertificatePage'));
const ParcoursPage = lazy(() => import('./pages/ParcoursPage'));
const WebinarPage = lazy(() => import('./pages/WebinarPage'));
// Page webinaires retirée de la navigation (déc. 2026) : seul le lien direct /webinaires-eco l'ouvre
// (aucun menu, absente du sitemap, noindex). Les autres anciennes URL renvoient vers l'Académie.
function WebinairesRedirect() {
  return <Navigate to="/learn" replace />;
}


// Pages auth lazy — l'utilisateur accepte un délai au moment du clic
const SignupPage = lazy(() => import('./components/SignupPage'));
const LoginPage = lazy(() => import('./components/LoginPage'));
const ConfirmEmailPage = lazy(() => import('./components/ConfirmEmailPage'));
const ResendConfirmationPage = lazy(() => import('./components/ResendConfirmationPage'));
const VerifyEmailPage = lazy(() => import('./components/VerifyEmailPage'));
const ForgotPasswordPage = lazy(() => import('./components/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./components/ResetPasswordPage'));

// Routes admin lazy — bundles séparés (très peu d'utilisateurs)
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const AdminAnalyticsDashboard = lazy(() => import('./components/AdminAnalyticsDashboard'));
const AdminSubscriptionStats = lazy(() => import('./components/AdminSubscriptionStats'));
const AdminValuationsPage = lazy(() => import('./pages/AdminValuationsPage'));
const AdminValuationSheetPage = lazy(() => import('./pages/AdminValuationSheetPage'));

// Composants globaux non critiques (modals/popups différés) — fallback null
const SurveyPopup = lazy(() => import('./components/survey/SurveyPopup'));
const OnboardingChecklist = lazy(() => import('./components/onboarding/OnboardingChecklist'));
const CelebrationModal = lazy(() => import('./components/onboarding/CelebrationModal'));
const JourneyNextStepModal = lazy(() => import('./onboarding/JourneyNextStepModal'));
const NudgeRenderer = lazy(() => import('./components/nudges/NudgeRenderer'));
const ReviewPromptHost = lazy(() => import('./components/ReviewPromptHost'));

// Hooks
import { useGoogleAnalytics } from './hooks/useGoogleAnalytics';
import { usePageTracking } from './hooks/useAnalytics';
import { useSessionCounter } from './hooks/useNudgeTriggers';

// Debug utilities (only in development)
if (import.meta.env.DEV) {
  import('./utils/testOnboarding');
}

// Composant pour gérer le scroll automatique lors du changement de route
function ScrollToTop() {
  const location = useLocation();
  const firstRender = useRef(true);

  useEffect(() => {
    // Premier montage : scroll instantané (évite l'animation de défilement au chargement sur mobile).
    // Navigations suivantes : scroll smooth conservé.
    window.scrollTo({ top: 0, behavior: firstRender.current ? 'auto' : 'smooth' });
    firstRender.current = false;
  }, [location.pathname]);

  return null;
}

// Fallback pour les routes lazy
function RouteLoader() {
  return (
    <div className="flex items-center justify-center min-h-[60vh]" role="status" aria-label="Chargement">
      <div className="w-10 h-10 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

// En-tête minimal si le vrai Header crashe : on garde au moins un moyen de naviguer
function FallbackHeader() {
  return (
    <header className="fixed top-0 inset-x-0 z-40 h-16 bg-white border-b border-navy-700/10 flex items-center px-4">
      <a href="/" className="flex items-center gap-2 font-bold text-navy-700">
        <TrendingUp className="w-6 h-6 text-brand-500" />
        AfriBourse
      </a>
    </header>
  );
}

// Composant Layout pour le Header et Footer
function Layout() {
  const location = useLocation();
  const { isLoggedIn } = useAuth();
  const [showWelcomePopup, setShowWelcomePopup] = useState(true);

  // Incrémenter le compteur de sessions (une seule fois par mount)
  useSessionCounter();

  // Initialiser Google Analytics pour tracker toutes les pages
  useGoogleAnalytics();

  // Initialiser le tracking automatique des pages
  usePageTracking();

  // Détermine si le Header/Footer doit être affiché
  const glass = isGlassRoute(location.pathname);
  const showLayout = !['/signup', '/login', '/survey', '/bienvenue', '/premier-trade', '/confirmer-inscription', '/renvoyer-confirmation', '/verifier-email', '/mot-de-passe-oublie', '/reinitialiser-mot-de-passe'].includes(location.pathname);

  return (
    <div className="min-h-screen bg-white flex flex-col overflow-x-clip">
      {/* PWA Offline Banner */}
      <OfflineBanner />
      <Toaster position="top-center" />
      <ScrollToTop />
      <SilentErrorBoundary name="CookieConsent">
        <CookieConsent aboveMobileNav={showLayout} />
      </SilentErrorBoundary>

      {/* Popups globaux isolés : leur crash ne doit jamais emporter toute l'app */}
      {/* Popup de bienvenue pour les utilisateurs récupérés */}
      {isLoggedIn && showWelcomePopup && (
        <SilentErrorBoundary name="WelcomePopup">
          <Suspense fallback={null}><WelcomePopup onClose={() => setShowWelcomePopup(false)} /></Suspense>
        </SilentErrorBoundary>
      )}

      {/* Popup certificat — affiché à la connexion si certificat en attente */}
      <SilentErrorBoundary name="CertificatePopup">
        <Suspense fallback={null}><CertificatePopup /></Suspense>
      </SilentErrorBoundary>

      {/* Modal session expirée — affiché globalement, hors flux de pages */}
      <SilentErrorBoundary name="SessionExpiredModal">
        <Suspense fallback={null}><SessionExpiredModal /></Suspense>
      </SilentErrorBoundary>

      {/* Action réservée à une formule d'abonnement */}
      <SilentErrorBoundary name="UpgradeDialog">
        <Suspense fallback={null}><UpgradeDialogHost /></Suspense>
      </SilentErrorBoundary>

      {/* Onboarding guidé nouveaux utilisateurs — global, persistant entre les pages */}
      <SilentErrorBoundary name="OnboardingChecklist">
        <Suspense fallback={null}>
          <OnboardingChecklist />
        </Suspense>
      </SilentErrorBoundary>
      <SilentErrorBoundary name="CelebrationModal">
        <Suspense fallback={null}>
          <CelebrationModal />
        </Suspense>
      </SilentErrorBoundary>
      {/* Parcours de démarrage : après le premier achat, invitation au module 0 */}
      {isLoggedIn && (
        <SilentErrorBoundary name="JourneyNextStepModal">
          <Suspense fallback={null}>
            <JourneyNextStepModal />
          </Suspense>
        </SilentErrorBoundary>
      )}
      <SilentErrorBoundary name="NudgeRenderer">
        <Suspense fallback={null}>
          <NudgeRenderer />
        </Suspense>
      </SilentErrorBoundary>
      {/* Demande d'avis après un moment de réussite (quiz réussi, trade) */}
      {isLoggedIn && (
        <SilentErrorBoundary name="ReviewPromptHost">
          <Suspense fallback={null}>
            <ReviewPromptHost />
          </Suspense>
        </SilentErrorBoundary>
      )}

      {showLayout && (
        <SilentErrorBoundary name="Header" fallback={<FallbackHeader />}>
          <Header />
        </SilentErrorBoundary>
      )}
      {showLayout && (
        <SilentErrorBoundary name="MobileBottomNav">
          <MobileBottomNav />
        </SilentErrorBoundary>
      )}

      {/* Discovery survey popup for users who haven't completed it */}
      <SilentErrorBoundary name="SurveyPopup">
        <Suspense fallback={null}>
          <SurveyPopup />
        </Suspense>
      </SilentErrorBoundary>

      {/* Portefeuille réel (dashboard + import) : un seul fond verre continu pour la page et le footer,
          sous la barre mobile comprise. Ailleurs, display:contents laisse le flex de la page intact. */}
      <div className={glass ? 'glass-theme flex-grow flex flex-col' : 'contents'}>
      <main className="flex-grow pb-16 lg:pb-0" style={{ paddingTop: 'var(--app-top-h, 4rem)' }}>
        <DefaultCanonical />
        <RouteErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
          {/* Routes publiques */}
          <Route path="/" element={<HomePage />} />
          <Route path="/markets" element={<MarketsPageRefactored />} />
          <Route path="/indices" element={<IndicesPage />} />
          <Route path="/stock/UNXC/UNIWAX_Dashboard_Analytique" element={<UniWaxDashboardPage />} />
          {/* Valorisation fondamentale : premium, accessible par lien direct uniquement
              (aucune entree de navigation pour l'instant). Declaree avant /stock/:symbol. */}
          <Route path="/score-simba" element={<GRankingPage />} />
          <Route path="/classement-g" element={<Navigate to="/score-simba" replace />} />
          <Route path="/stock/:symbol/valorisation/feuille" element={<ValuationSheetPage />} />
          <Route path="/stock/:symbol/valorisation" element={<ValuationPage />} />
          <Route path="/stock/:symbol" element={<StockDetailPageEnhanced />} />
          <Route path="/news/:slug" element={<NewsDetailPage />} />
          <Route path="/news" element={<NewsPage />} />
          {/* /learn (liste) · /learn/:slug (module) · /learn/:slug/quiz — une seule route : pas de remontage entre les vues */}
          <Route path="/learn/:slug?/:view?" element={<LearnPage />} />
          {/* Page webinaires accessible par lien direct uniquement : /webinaires-eco (noindex, aucun lien dans le site).
              Les autres anciennes URL renvoient vers /learn (redirection temporaire côté Vercel dans vercel.json). */}
          <Route path="/webinaires" element={<WebinairesRedirect />} />
          <Route
            path="/webinaires-eco"
            element={<>
              <Helmet><meta name="robots" content="noindex, nofollow" /></Helmet>
              <WebinarPage variant="budget" />
            </>}
          />
          <Route path="/webinaires-presentiel" element={<WebinairesRedirect />} />
          <Route path="/webinaires/*" element={<WebinairesRedirect />} />
          <Route path="/analyses/paiement" element={<AnalysisCheckoutPage />} />
          <Route path="/parcours" element={<ParcoursPage />} />
          <Route path="/pay/:token" element={<PaymentLinkPage />} />
          <Route path="/parcours/paiement-3-fois" element={<InstallmentStartPage />} />
          <Route path="/parcours/cohorte-juillet" element={<CohortCheckoutPage />} />
          <Route path="/echelonner/:token" element={<InstallmentPayPage />} />
          <Route path="/paiement/retour" element={<PaymentReturnPage />} />
          {/* Formation Complète retirée le 20/12/2026 : les anciens liens mènent à l'Académie */}
          <Route path="/formation/*" element={<Navigate to="/learn" replace />} />
          <Route path="/certificat/:uuid" element={<CertificatePage />} />

          {/* Time Machine — Apprentissage guidé historique */}
          <Route path="/time-machine" element={<ProtectedRoute requireOnboarding={false}><TimeMachinePage /></ProtectedRoute>} />
          <Route path="/time-machine/:slug" element={<ProtectedRoute requireOnboarding={false}><TimeMachineScenarioPage /></ProtectedRoute>} />
          <Route path="/time-machine/:slug/play" element={<ProtectedRoute requireOnboarding={false}><TimeMachinePlayPage /></ProtectedRoute>} />
          <Route path="/time-machine/:slug/recap" element={<ProtectedRoute requireOnboarding={false}><TimeMachineRecapPage /></ProtectedRoute>} />
          <Route path="/glossary" element={<GlossaryPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/help" element={<HelpCenterPage />} />
          <Route path="/subscriptions" element={<SubscriptionsPage />} />
          <Route path="/conditions-de-vente" element={<TermsOfSalePage />} />
          <Route path="/mon-abonnement" element={<ProtectedRoute requireOnboarding={false}><MySubscriptionPage /></ProtectedRoute>} />
          <Route path="/essai-gratuit" element={<TrialClaimPage />} />
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/communities" element={<CommunitiesPage />} />
          <Route path="/communities/join/:token" element={<CommunityJoinByInvitePage />} />
          <Route path="/communities/post/:postId" element={<CommunityPostDetailPage />} />
          <Route path="/communities/:slug" element={<CommunityDetailPage />} />

          {/* Challenge AfriBourse 2026 - Protected route */}
          <Route
            path="/challenge/community"
            element={
              <ProtectedRoute requireOnboarding={true}>
                <ChallengeCommunityPage />
              </ProtectedRoute>
            }
          />

          {/* Achievements - Badges */}
          <Route
            path="/achievements"
            element={
              <ProtectedRoute requireOnboarding={true}>
                <AchievementsPage />
              </ProtectedRoute>
            }
          />

          {/* Classement - Public */}
          <Route path="/classement" element={<LeaderboardPage />} />

          {/* Discovery survey — 3 questions post-inscription, déverrouille l'accès */}
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <DiscoverySurvey />
              </ProtectedRoute>
            }
          />

          {/* KYC complet (ADN Investisseur) — accessible via /profile */}
          <Route
            path="/onboarding/kyc"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <OnboardingFlow />
              </ProtectedRoute>
            }
          />

          {/* Profil public (avec userId optionnel) - Accessible sans onboarding */}
          <Route path="/profile/:userId?" element={<ProfilePage />} />

          {/* URL publique lisible /u/:username — Passeport Investisseur */}
          <Route path="/u/:username" element={<ProfilePage />} />

          {/* Paiement d'une formule : connexion requise, questionnaire d'accueil non */}
          <Route
            path="/checkout"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <CheckoutPage />
              </ProtectedRoute>
            }
          />

          {/* Routes d'authentification */}
          {/* Survey onboarding nouveaux utilisateurs — sans header */}
          <Route path="/survey" element={<SurveyPage />} />
          {/* Présentation de la plateforme (après le survey) → premier achat guidé sur /markets — sans header */}
          <Route
            path="/bienvenue"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <WelcomeTourPage />
              </ProtectedRoute>
            }
          />
          {/* Ancien premier trade imposé : remplacé par le choix libre sur /markets */}
          <Route path="/premier-trade" element={<Navigate to="/bienvenue" replace />} />

          {/* Routes d'authentification */}
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/confirmer-inscription" element={<ConfirmEmailPage />} />
          <Route path="/renvoyer-confirmation" element={<ResendConfirmationPage />} />
          <Route path="/verifier-email" element={<VerifyEmailPage />} />
          <Route path="/mot-de-passe-oublie" element={<ForgotPasswordPage />} />
          <Route path="/reinitialiser-mot-de-passe" element={<ResetPasswordPage />} />

          {/* Dashboard - Protégé (pas de vérif onboarding — le profil gère ça) */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <DashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Portefeuilles simulés : liste, puis un portefeuille */}
          {['/portefeuilles', '/portefeuilles/:id'].map((path) => (
            <Route key={path} path={path} element={<ProtectedRoute requireOnboarding={false}><SimulatedPortfoliosPage /></ProtectedRoute>} />
          ))}

          {/* Portefeuille réel importé - Protégé (surface distincte du dashboard de simulation) */}
          <Route
            path="/portefeuille-reel"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <RealPortfolioPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/portefeuille-reel/import"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <RealPortfolioImportPage />
              </ProtectedRoute>
            }
          />

          {/* Mon Profil - Protégé (KYC géré dans la page elle-même) */}
          <Route
            path="/profile"
            element={
              <ProtectedRoute requireOnboarding={false}>
                <ProfilePage />
              </ProtectedRoute>
            }
          />

          {/* Transactions - Protégé avec vérification onboarding */}
          <Route
            path="/transactions"
            element={
              <ProtectedRoute requireOnboarding={true}>
                <TransactionsPage />
              </ProtectedRoute>
            }
          />

          {/* Notifications - Protégé */}
          <Route
            path="/notifications"
            element={
              <ProtectedRoute requireOnboarding={true}>
                <NotificationsPage />
              </ProtectedRoute>
            }
          />

          {/* Watchlist - Protégé */}
          <Route
            path="/watchlist"
            element={
              <ProtectedRoute requireOnboarding={true}>
                <WatchlistPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/dashboard"
            element={
              <AdminRoute>
                <AdminDashboard />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/subscription-stats"
            element={
              <AdminRoute>
                <AdminSubscriptionStats />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/valorisations"
            element={
              <AdminRoute>
                <AdminValuationsPage />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/valorisations/:symbol"
            element={
              <AdminRoute>
                <AdminValuationSheetPage />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/analytics"
            element={
              <AdminRoute>
                <AdminAnalyticsDashboard />
              </AdminRoute>
            }
          />

          {/* Toute URL inconnue → vraie page 404 (noindex) */}
          <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
        </RouteErrorBoundary>
      </main>

      {showLayout && (
        <footer className={glass
          ? 'glass-adapt text-white mt-auto pb-24 lg:pb-20 border-t border-white/10 bg-black/25 backdrop-blur-xl'
          : 'bg-navy-900 text-white mt-auto'}>
          <div className="max-w-7xl mx-auto py-12 px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8">
              {/* Section AfriBourse */}
              <div>
                <div className="flex items-center space-x-2 mb-4">
                  <TrendingUp className="w-8 h-8 text-brand-500" aria-hidden="true" />
                  <h3 className="text-xl font-bold">AfriBourse</h3>
                </div>
                <p className="text-white/70 text-sm leading-relaxed">
                  Apprenez, simulez et investissez en toute confiance.
                </p>
                <WhatsAppGroupCTA placement="footer" variant="footer" />
              </div>

              {/* Section Navigation */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-brand-400 mb-4">Navigation</h4>
                <ul className="space-y-2 text-sm">
                  <li>
                    <Link to="/learn" className="text-white/70 hover:text-brand-400 transition-colors">
                      Apprendre
                    </Link>
                  </li>
                  <li>
                    <Link to="/markets" className="text-white/70 hover:text-brand-400 transition-colors">
                      Marchés
                    </Link>
                  </li>
                  <li>
                    <Link to="/news" className="text-white/70 hover:text-brand-400 transition-colors">
                      Actualités
                    </Link>
                  </li>
                  <li>
                    <Link to="/glossary" className="text-white/70 hover:text-brand-400 transition-colors">
                      Glossaire
                    </Link>
                  </li>
                </ul>
              </div>

              {/* Section Informations */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-brand-400 mb-4">Informations</h4>
                <ul className="space-y-2 text-sm">
                  <li>
                    <Link to="/subscriptions" className="text-white/70 hover:text-brand-400 transition-colors">
                      Formules et prix
                    </Link>
                  </li>
                  <li>
                    <Link to="/about" className="text-white/70 hover:text-brand-400 transition-colors">
                      À propos
                    </Link>
                  </li>
                  <li>
                    <Link to="/contact" className="text-white/70 hover:text-brand-400 transition-colors">
                      Contact
                    </Link>
                  </li>
                  <li>
                    <Link to="/privacy" className="text-white/70 hover:text-brand-400 transition-colors">
                      Confidentialité
                    </Link>
                  </li>
                  <li>
                    <Link to="/conditions-de-vente" className="text-white/70 hover:text-brand-400 transition-colors">
                      Conditions de vente
                    </Link>
                  </li>
                  <li>
                    <button type="button" onClick={openConsentSettings} className="text-white/70 hover:text-brand-400 transition-colors">
                      Gérer les cookies
                    </button>
                  </li>
                </ul>
              </div>
            </div>

            {/* Section Copyright et Avertissement */}
            <div className="border-t border-white/10 pt-8 space-y-4">
              <p className="text-center text-sm text-white/70">
                &copy; {new Date().getFullYear()} AfriBourse. Tous droits réservés.
              </p>
              <p className="text-center text-xs text-white/60">
                Avertissement : AfriBourse est une plateforme d'éducation financière indépendante et n'est pas une Société de Gestion et d'Intermédiation (SGI). Les investissements simulés ne constituent pas des transactions réelles.
              </p>
            </div>
          </div>
        </footer>
      )}
      </div>

    </div>
  );
}

// --- Composant racine avec tous les Providers ---
function App() {
  return (
    <HelmetProvider>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ChallengeProvider>
            <CelebrationProvider>
              <TimeMachineProvider>
                <BrowserRouter>
                  <OnboardingGuideProvider>
                  <NudgeProvider>
                    <Layout />
                  </NudgeProvider>
                  </OnboardingGuideProvider>
                </BrowserRouter>
              </TimeMachineProvider>
            </CelebrationProvider>
          </ChallengeProvider>
        </AuthProvider>
        {/* DevTools React Query (visible uniquement en développement) */}
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
      </QueryClientProvider>
    </ErrorBoundary>
    </HelmetProvider>
  );
}

export default App;