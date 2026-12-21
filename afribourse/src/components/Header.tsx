import { TrendingUp, BookOpen, User, BarChart3, LogOut, LayoutDashboard, Activity, Users, Star, Wallet, CreditCard } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import React, { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { LearnMegaMenu, NewsMegaMenu, MarketsMegaMenu, CommunityMegaMenu } from './MegaMenus';
import NotificationDropdown from './notifications/NotificationDropdown';
import EmailVerificationBanner from './EmailVerificationBanner';
import { useRealPortfolioDiscovery } from '../hooks/useRealPortfolio';
import { useUnseenCommunityCount } from '../hooks/useCommunityUnseen';
import {
  useUnseenNewsCount,
  markNewsVisited,
  useUnseenCommunityPublicCount,
  markCommunityVisited,
} from '../hooks/useContentUnseen';

// Badge compact pour les indicateurs de nouveauté
function Badge({ count }: { count: number }) {
  const label = count > 99 ? '99+' : String(count);
  return (
    <span className="min-w-[18px] h-[18px] flex items-center justify-center px-1 text-[10px] font-bold leading-none text-white bg-red-500 rounded-full ring-2 ring-white">
      {label}
      <span className="sr-only">&nbsp;nouveauté{count > 1 ? 's' : ''}</span>
    </span>
  );
}

// --- MegaMenu Mapping ---
const MEGA_MENU_COMPONENTS: { [key: string]: React.FC<any> } = {
  learn: LearnMegaMenu,
  news: NewsMegaMenu,
  markets: MarketsMegaMenu,
  community: CommunityMegaMenu,
};

export default function Header() {
  const [activeMegaMenu, setActiveMegaMenu] = useState<string | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);

  // ✅ Hooks React Router
  const navigate = useNavigate();
  const location = useLocation();
  const currentPage = location.pathname.replace('/', '') || 'home';

  // --- Ouverture/fermeture des menus au survol avec délai de grâce ---
  // Sans délai, quitter le bouton pour descendre vers le méga-menu (rendu SOUS le header)
  // fermait le menu avant que le curseur ne l'atteigne → header inavigable.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);
  const openMegaMenu = useCallback((id: string) => { cancelClose(); setActiveMegaMenu(id); }, [cancelClose]);
  const scheduleCloseMegaMenu = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => setActiveMegaMenu(null), 300);
  }, [cancelClose]);
  const closeMegaMenuNow = useCallback(() => { cancelClose(); setActiveMegaMenu(null); }, [cancelClose]);

  const accountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const cancelAccountClose = () => {
    if (accountTimer.current) { clearTimeout(accountTimer.current); accountTimer.current = null; }
  };
  const scheduleAccountClose = () => {
    cancelAccountClose();
    accountTimer.current = setTimeout(() => setAccountMenuOpen(false), 400);
  };

  // Fermer les menus à chaque changement de page
  useEffect(() => {
    closeMegaMenuNow();
    setAccountMenuOpen(false);
    setMobileAccountOpen(false);
  }, [location.pathname, closeMegaMenuNow]);

  // Échap ferme tout ; clic en dehors ferme le menu compte
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeMegaMenuNow(); setAccountMenuOpen(false); }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [closeMegaMenuNow]);

  // Nettoyage des timers au démontage
  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (accountTimer.current) clearTimeout(accountTimer.current);
  }, []);

  // ✅ Utilisation du hook useAuth
  const { isLoggedIn, logout, loading, userProfile } = useAuth();

  // Badges de nouveauté
  const { data: unseenCommunityCount } = useUnseenCommunityCount(isLoggedIn);
  const unseenCommunityPublic          = useUnseenCommunityPublicCount(!isLoggedIn);
  const unseenNewsCount                = useUnseenNewsCount();

  // Compte effectif selon l'état de connexion
  const communityBadge = isLoggedIn ? (unseenCommunityCount ?? 0) : unseenCommunityPublic;

  // Portefeuille réel : pastille « Nouveau » tant que la fonctionnalité n'est pas découverte
  const { data: rpDiscovery } = useRealPortfolioDiscovery(isLoggedIn);
  const realPortfolioIsNew = !!rpDiscovery && !rpDiscovery.hasPortfolio && !rpDiscovery.bannerDismissed && !rpDiscovery.guideCompleted;
  const newPill = <span className="ml-auto px-1.5 py-0.5 rounded-full bg-brand-500 text-navy-900 text-[10px] font-bold uppercase leading-none">Nouveau</span>;

  // ✅ Fonction de déconnexion simplifiée
  const handleLogout = async () => {
    await logout();
    setAccountMenuOpen(false);
    navigate('/');
  };

  const navigation = [
    { name: 'Apprendre', id: 'learn', icon: BookOpen, hasMegaMenu: true },
    { name: 'Marchés', id: 'markets', icon: BarChart3, hasMegaMenu: true },
    { name: 'Actualités', id: 'news', icon: TrendingUp, hasMegaMenu: true },
    { name: 'Communauté', id: 'community', icon: Users, hasMegaMenu: true },
  ];

  const ActiveMegaMenuComponent = activeMegaMenu ? MEGA_MENU_COMPONENTS[activeMegaMenu] : null;

  // Mesure la hauteur réelle du bloc fixe (bannière + header) et l'expose en variable CSS.
  // Le <main> l'utilise comme padding-top → pas de chevauchement ni de saut quand la bannière
  // apparaît/disparaît. useLayoutEffect + ResizeObserver garantissent une mesure avant paint.
  const topBlockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = topBlockRef.current;
    if (!el) return;
    const setHeight = () => {
      document.documentElement.style.setProperty('--app-top-h', `${el.offsetHeight}px`);
    };
    setHeight();
    const ro = new ResizeObserver(setHeight);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--app-top-h');
    };
  }, []);

  return (
    <div className="fixed top-0 inset-x-0 z-50" translate="no">
      {/* Bloc mesuré = bannière + header uniquement (exclut les mega menus pour ne pas gonfler --app-top-h) */}
      <div ref={topBlockRef}>
      {/* Bandeau vérification email — dans le bloc fixe, au-dessus du header (retourne null si email vérifié) */}
      {isLoggedIn && <EmailVerificationBanner />}

      <header className="bg-white border-b border-navy-700/10">
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 lg:px-10 2xl:px-14">
          <div className="flex justify-between items-center gap-6 xl:gap-10 h-16 lg:h-20">
            {/* Logo */}
            <div className="flex items-center shrink-0">
              <Link
                to="/"
                onClick={closeMegaMenuNow}
                aria-label="AfriBourse — accueil"
                className="flex flex-col items-start"
              >
                <div className="flex items-center space-x-2">
                  <img
                    src="/images/logo_afribourse.png"
                    alt=""
                    className="w-12 h-12 object-contain"
                  />
                  <span className="text-2xl font-bold text-navy-700">AfriBourse</span>
                </div>
                <span className="text-xs text-brand-700 font-semibold ml-10">INVESTIR MIEUX</span>
              </Link>
            </div>

            {/* Desktop Navigation */}
            {/* self-stretch : la zone de survol couvre toute la hauteur du header,
                sans « trou » entre le bouton et le méga-menu affiché juste en dessous */}
            <nav aria-label="Navigation principale" className="hidden lg:flex self-stretch items-stretch gap-1 xl:gap-2">
              {navigation.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.id}
                    className="relative flex items-center"
                    onMouseEnter={() => item.hasMegaMenu && openMegaMenu(item.id)}
                    onMouseLeave={scheduleCloseMegaMenu}
                    onFocus={() => item.hasMegaMenu && openMegaMenu(item.id)}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        scheduleCloseMegaMenu();
                      }
                    }}
                    tabIndex={-1}
                  >
                    <Link
                      to={`/${item.id}`}
                      onClick={() => {
                        closeMegaMenuNow();
                        if (item.id === 'news')      markNewsVisited();
                        if (item.id === 'community') markCommunityVisited();
                      }}
                      aria-current={currentPage === item.id ? 'page' : undefined}
                      className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center space-x-2 ${
                        currentPage === item.id || activeMegaMenu === item.id
                          ? 'bg-navy-700/[0.06] text-navy-700'
                          : 'text-slate-600 hover:bg-navy-700/[0.04] hover:text-navy-700'
                      }`}
                      aria-haspopup={item.hasMegaMenu ? "true" : undefined}
                      aria-expanded={item.hasMegaMenu ? activeMegaMenu === item.id : undefined}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                      <span>{item.name}</span>
                      {item.id === 'news' && unseenNewsCount > 0 && (
                        <Badge count={unseenNewsCount} />
                      )}
                      {item.id === 'community' && communityBadge > 0 && (
                        <Badge count={communityBadge} />
                      )}
                    </Link>

                    {/* Panneau ancré sous l'onglet (pt-2 = pont de survol invisible) */}
                    {activeMegaMenu === item.id && ActiveMegaMenuComponent && (
                      <div
                        className="absolute left-1/2 top-full -translate-x-1/2 pt-1 z-50"
                        onMouseEnter={cancelClose}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('a,button')) closeMegaMenuNow();
                        }}
                      >
                        <ActiveMegaMenuComponent />
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            {/* Action Buttons (Login/Signup/Account/Logout) */}
            <div className="flex items-center gap-3 xl:gap-4 shrink-0">

              {/* Portefeuille réel - Desktop (icône seule en lg, libellé en xl). Sur mobile : bascule en tête du dashboard. */}
              {!loading && isLoggedIn && (
                <Link
                  to="/portefeuille-reel"
                  title="Portefeuille réel"
                  aria-label={realPortfolioIsNew ? 'Portefeuille réel (nouveau)' : 'Portefeuille réel'}
                  aria-current={location.pathname.startsWith('/portefeuille-reel') ? 'page' : undefined}
                  className={`relative hidden lg:flex items-center gap-2 px-3 xl:px-4 py-2 rounded-lg border text-sm font-semibold transition-colors ${
                    location.pathname.startsWith('/portefeuille-reel')
                      ? 'border-brand-500 bg-brand-50 text-navy-700'
                      : 'border-navy-700/15 text-navy-700 hover:border-brand-500'
                  }`}
                >
                  <Wallet className="w-4 h-4 text-brand-500" aria-hidden="true" />
                  <span className="hidden xl:inline" aria-hidden="true">Portefeuille réel</span>
                  {realPortfolioIsNew && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" aria-hidden="true" />}
                </Link>
              )}

              {/* Notification Bell - Only for logged in users */}
              {!loading && isLoggedIn && (
                <div className="hidden lg:block">
                  <NotificationDropdown />
                </div>
              )}

              {/* Desktop Account/Login Button */}
              {!loading && (
                <div
                  ref={accountRef}
                  className="hidden lg:relative lg:flex items-center"
                  onMouseEnter={cancelAccountClose}
                  onMouseLeave={() => { if (accountMenuOpen) scheduleAccountClose(); }}
                >
                  {isLoggedIn ? (
                    <div className="flex items-center gap-3">
                      {/* Bouton Profil */}
                      <Link
                        to="/profile"
                        aria-label="Mon profil"
                        title="Mon profil"
                        className="flex items-center justify-center w-10 h-10 rounded-full overflow-hidden border-2 border-navy-700/15 hover:border-brand-500 transition-colors"
                      >
                        {userProfile?.avatar_url ? (
                          <img src={userProfile.avatar_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full bg-navy-700 flex items-center justify-center">
                            <User className="w-5 h-5 text-brand-400" aria-hidden="true" />
                          </div>
                        )}
                      </Link>
                      {/* Bouton Mon Compte */}
                      <button
                        onClick={() => setAccountMenuOpen(!accountMenuOpen)}
                        aria-haspopup="menu"
                        aria-expanded={accountMenuOpen}
                        aria-controls="account-menu"
                        className="relative flex items-center space-x-2 px-6 py-2.5 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors font-semibold"
                      >
                        <span>Mon Compte</span>
                      </button>
                    </div>
                  ) : (
                    <Link
                      to="/login"
                      className="flex items-center space-x-2 px-6 py-2.5 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors font-semibold"
                    >
                      <User className="w-5 h-5" aria-hidden="true" />
                      <span>Connexion</span>
                    </Link>
                  )}
                  
                  {/* Dropdown Menu (Desktop) */}
                  {isLoggedIn && accountMenuOpen && (
                    <div
                      id="account-menu"
                      role="menu"
                      aria-label="Mon compte"
                      className="absolute right-0 top-full mt-2 w-56 bg-white border border-navy-700/10 rounded-lg shadow-lg py-1 before:absolute before:-top-2 before:inset-x-0 before:h-2 before:content-['']"
                    >
                      <Link
                        to="/dashboard"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center space-x-3 w-full px-4 py-2 text-sm text-slate-700 hover:bg-navy-700/[0.05]"
                      >
                        <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                        <span>Tableau de bord</span>
                      </Link>

                      <Link
                        to="/portefeuille-reel"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center space-x-3 w-full px-4 py-2 text-sm text-slate-700 hover:bg-navy-700/[0.05]"
                      >
                        <Wallet className="w-4 h-4 text-brand-500" aria-hidden="true" />
                        <span>Portefeuille réel</span>
                        {realPortfolioIsNew && newPill}
                      </Link>

                      <Link
                        to="/watchlist"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center space-x-3 w-full px-4 py-2 text-sm text-slate-700 hover:bg-navy-700/[0.05]"
                      >
                        <Star className="w-4 h-4 text-brand-500" aria-hidden="true" />
                        <span>Ma Watchlist</span>
                      </Link>

                      <Link
                        to="/mon-abonnement"
                        role="menuitem"
                        onClick={() => setAccountMenuOpen(false)}
                        className="flex items-center space-x-3 w-full px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05]"
                      >
                        <CreditCard className="w-4 h-4" aria-hidden="true" />
                        <span>Mon abonnement</span>
                      </Link>

                      {/* Admin Links - Only visible for admin users */}
                      {userProfile?.role === 'admin' && (
                        <>
                          <div className="border-t border-navy-700/10 my-1"></div>

                          <Link
                            to="/admin/dashboard"
                            role="menuitem"
                            onClick={() => setAccountMenuOpen(false)}
                            className="flex items-center space-x-3 w-full px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05]"
                          >
                            <BarChart3 className="w-4 h-4" aria-hidden="true" />
                            <span>Admin Dashboard</span>
                          </Link>

                          <Link
                            to="/admin/analytics"
                            role="menuitem"
                            onClick={() => setAccountMenuOpen(false)}
                            className="flex items-center space-x-3 w-full px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05]"
                          >
                            <Activity className="w-4 h-4" aria-hidden="true" />
                            <span>Analytics</span>
                          </Link>

                          <Link
                            to="/admin/subscription-stats"
                            role="menuitem"
                            onClick={() => setAccountMenuOpen(false)}
                            className="flex items-center space-x-3 w-full px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05]"
                          >
                            <CreditCard className="w-4 h-4" aria-hidden="true" />
                            <span>Abonnements</span>
                          </Link>

                          <Link
                            to="/admin/valorisations"
                            role="menuitem"
                            onClick={() => setAccountMenuOpen(false)}
                            className="flex items-center space-x-3 w-full px-4 py-2 text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05]"
                          >
                            <BarChart3 className="w-4 h-4" aria-hidden="true" />
                            <span>Valorisations</span>
                          </Link>
                        </>
                      )}

                      <div className="border-t border-navy-700/10 my-1"></div>

                      <button
                        onClick={handleLogout}
                        role="menuitem"
                        className="flex items-center space-x-3 w-full px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                      >
                        <LogOut className="w-4 h-4" aria-hidden="true" />
                        <span>Déconnexion</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
                
              {/* Mobile — cloche notifs si connecté */}
              {!loading && isLoggedIn && (
                <div className="lg:hidden">
                  <NotificationDropdown />
                </div>
              )}

              {/* Mobile — bouton Connexion / avatar profil */}
              {!loading && (
                <div className="lg:hidden relative">
                  {isLoggedIn ? (
                    <>
                      <button
                        onClick={() => setMobileAccountOpen(o => !o)}
                        className="flex items-center justify-center w-9 h-9 rounded-full overflow-hidden border-2 border-slate-200 active:border-brand-500 transition-all cursor-pointer"
                        aria-label={realPortfolioIsNew ? 'Mon compte (nouveauté : portefeuille réel)' : 'Mon compte'}
                        aria-haspopup="menu"
                        aria-expanded={mobileAccountOpen}
                        aria-controls="mobile-account-menu"
                      >
                        {userProfile?.avatar_url ? (
                          <img src={userProfile.avatar_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full bg-navy-700 flex items-center justify-center">
                            <User className="w-4 h-4 text-brand-400" aria-hidden="true" />
                          </div>
                        )}
                      </button>
                      {realPortfolioIsNew && <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" aria-hidden="true" />}

                      {/* Mini-menu mobile */}
                      {mobileAccountOpen && (
                        <>
                          {/* Backdrop */}
                          <div
                            className="fixed inset-0 z-40"
                            onClick={() => setMobileAccountOpen(false)}
                          />
                          <div id="mobile-account-menu" role="menu" aria-label="Mon compte" className="absolute right-0 top-full mt-2 w-44 bg-white border border-slate-100 rounded-xl shadow-xl py-1 z-50">
                            <Link
                              to="/profile"
                              role="menuitem"
                              onClick={() => setMobileAccountOpen(false)}
                              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <User className="w-4 h-4 text-slate-400" aria-hidden="true" />
                              Mon profil
                            </Link>
                            <Link
                              to="/mon-abonnement"
                              role="menuitem"
                              onClick={() => setMobileAccountOpen(false)}
                              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <CreditCard className="w-4 h-4 text-slate-400" aria-hidden="true" />
                              Mon abonnement
                            </Link>
                            <Link
                              to="/portefeuille-reel"
                              role="menuitem"
                              onClick={() => setMobileAccountOpen(false)}
                              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Wallet className="w-4 h-4 text-brand-500" aria-hidden="true" />
                              Portefeuille réel
                              {realPortfolioIsNew && <><span className="ml-auto w-2 h-2 rounded-full bg-brand-500" aria-hidden="true" /><span className="sr-only"> (nouveau)</span></>}
                            </Link>
                            <div className="border-t border-slate-100 my-1" />
                            <button
                              onClick={() => { handleLogout(); setMobileAccountOpen(false); }}
                              role="menuitem"
                              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <LogOut className="w-4 h-4" aria-hidden="true" />
                              Déconnexion
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  ) : (
                    <Link
                      to="/login"
                      className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 text-slate-700 bg-transparent rounded-lg text-sm font-semibold hover:border-brand-500 hover:text-navy-700 transition-colors cursor-pointer"
                    >
                      <User className="w-4 h-4" aria-hidden="true" />
                      Connexion
                    </Link>
                  )}
                </div>
              )}
            </div>
          </div>

        </div>
      </header>
      </div>
    </div>
  );
}