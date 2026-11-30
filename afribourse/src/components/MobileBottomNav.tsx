import { Link, useLocation } from 'react-router-dom';
import { Users, BarChart2, LayoutDashboard, Newspaper, GraduationCap } from 'lucide-react';
import { useUnseenCommunityCount } from '../hooks/useCommunityUnseen';
import { useUnseenNewsCount, useUnseenCommunityPublicCount } from '../hooks/useContentUnseen';
import { useAuth } from '../contexts/AuthContext';
import { useRealPortfolioIsNew } from './real-portfolio/PortfolioSurfaceSwitch';
import { isGlassRoute } from '../utils/glassRoutes';

const TABS = [
  { key: 'community', label: 'Communauté', icon: Users,            path: '/community' },
  { key: 'markets',   label: 'Marché',      icon: BarChart2,        path: '/markets'   },
  { key: 'dashboard', label: 'Dashboard',   icon: LayoutDashboard,  path: '/dashboard' },
  { key: 'news',      label: 'Actualité',   icon: Newspaper,        path: '/news'      },
  { key: 'learn',     label: 'Apprendre',   icon: GraduationCap,    path: '/learn'     },
];

export default function MobileBottomNav() {
  const location  = useLocation();
  const { isLoggedIn } = useAuth();

  const { data: unseenCommunityCount } = useUnseenCommunityCount(isLoggedIn);
  const unseenCommunityPublic          = useUnseenCommunityPublicCount(!isLoggedIn);
  const unseenNewsCount                = useUnseenNewsCount();

  const communityBadge = isLoggedIn ? (unseenCommunityCount ?? 0) : unseenCommunityPublic;

  const badges: Record<string, number> = {
    community: communityBadge,
    news:      unseenNewsCount,
  };

  // Le portefeuille réel vit sous l'onglet central (bascule Simulateur / Réel en tête de page) :
  // le header mobile n'a plus de place pour un lien dédié.
  const realPortfolioIsNew = useRealPortfolioIsNew();
  const onRealPortfolio = isGlassRoute(location.pathname);
  // Sur les pages en verre, la barre passe en verre sombre pour prolonger le fond.
  const glass = onRealPortfolio;
  const active = onRealPortfolio
    ? TABS.findIndex(t => t.key === 'dashboard')
    : TABS.findIndex(t => location.pathname.startsWith(t.path));

  return (
    <nav
      aria-label="Navigation principale"
      className={`fixed bottom-0 inset-x-0 z-50 lg:hidden border-t ${
        glass
          ? 'bg-navy-900/60 border-white/10 backdrop-blur-xl shadow-[0_-8px_24px_rgba(0,0,0,0.35)]'
          : 'bg-white border-navy-700/10 shadow-[0_-1px_8px_rgba(6,31,54,0.06)]'
      }`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex items-stretch">
        {TABS.map((tab, idx) => {
          const isActive    = idx === active;
          const Icon        = tab.icon;
          const badge       = badges[tab.key] ?? 0;
          const isCenter    = tab.key === 'dashboard';

          return (
            <Link
              key={tab.key}
              to={tab.key === 'dashboard' && !isLoggedIn ? '/login' : tab.path}
              aria-current={isActive ? 'page' : undefined}
              className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-2 relative cursor-pointer transition-colors duration-150 ${
                glass
                  ? (isActive ? 'text-brand-400' : 'text-white/55 hover:text-white/80')
                  : (isActive ? 'text-navy-700' : 'text-slate-500 hover:text-navy-700')
              }`}
              aria-label={badge > 0 ? `${tab.label}, ${badge} nouveauté${badge > 1 ? 's' : ''}` : tab.label}
            >
              {/* Indicateur actif */}
              {isActive && (
                <span className={`absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full ${glass ? 'bg-orange-300' : 'bg-brand-500'}`} />
              )}

              {/* Icône centrale surélevée */}
              {isCenter ? (
                <span className={`relative w-12 h-12 -mt-5 rounded-2xl flex items-center justify-center shadow-lg transition-all duration-150 ${
                  glass
                    ? 'bg-white shadow-black/40'
                    : isActive
                      ? 'bg-brand-500 shadow-brand-200'
                      : 'bg-navy-700 shadow-navy-200'
                }`}>
                  <Icon className={`w-5 h-5 ${glass ? 'text-navy-900' : isActive ? 'text-navy-900' : 'text-white'}`} strokeWidth={1.8} aria-hidden="true" />
                  {realPortfolioIsNew && !onRealPortfolio && (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-brand-500 ring-2 ring-white" aria-label="Nouveau : portefeuille réel" />
                  )}
                </span>
              ) : (
                <div className="relative">
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
                  {badge > 0 && (
                    <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-[14px] h-3.5 flex items-center justify-center px-0.5 text-[9px] font-bold leading-none text-white bg-red-500 rounded-full">
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </div>
              )}

              <span className={`text-[10px] font-medium leading-none ${isCenter ? 'mt-1' : ''} ${isActive ? (glass ? 'text-brand-400' : 'text-navy-700 font-bold') : ''}`}>
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
