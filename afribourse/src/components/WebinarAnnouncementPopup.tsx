import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { X, ShieldCheck, Users, Zap } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import { installmentFirst } from '../config/packInstallments';
import AchievementGlyph from './common/AchievementGlyph';

// Versionné — incrémenter pour forcer le re-affichage sur tous les comptes
const POPUP_KEY = 'afb_webinar_announcement_v6'; // v6 = cohorte Décembre 2026 (ré-affiche une fois)

const PACKS = [
  {
    id: 'starter',
    label: 'Starter',
    emoji: '🌱',
    price: 70000,
    installmentAmount: 25000,
    gradient: '',
    popular: false,
    summary: '5 webinaires live W1→W5 · Certificat · Communauté',
  },
  {
    id: 'parcours',
    label: 'Parcours',
    emoji: '⭐',
    price: 100000,
    installmentAmount: 35000,
    gradient: '',
    popular: true,
    summary: 'Starter + W6 (portefeuille) · W7 (risque) · Q&A live mensuel',
  },
  {
    id: 'investisseur',
    label: 'Investisseur',
    emoji: '🏆',
    price: 150000,
    installmentAmount: 53000,
    gradient: '',
    popular: false,
    summary: 'Parcours + W8, W9 (IA & Finance) · Appel 1:1 Curtis · IPS',
  },
];

function formatPrice(n: number) {
  return n.toLocaleString('fr-FR') + ' XOF';
}

export default function WebinarAnnouncementPopup() {
  const { isLoggedIn } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isActive: journeyActive } = useOnboardingGuideContext();
  const [visible, setVisible] = useState(false);
  // Pas de promotion pendant l'inscription ni pendant le parcours de démarrage (premier achat, module 0),
  // fenêtre de félicitations finale comprise : la promo attend que le parcours soit refermé.
  const inOnboarding = ['/survey', '/bienvenue', '/onboarding', '/premier-trade'].some((p) => pathname.startsWith(p))
    || journeyActive
    || (() => { try { return sessionStorage.getItem('afribourse_journey_finished') === '1'; } catch { return false; } })();

  useEffect(() => {
    if (!isLoggedIn || inOnboarding) return;
    const dismissed = localStorage.getItem(POPUP_KEY);
    if (dismissed) return;
    const t = setTimeout(() => setVisible(true), 900);
    return () => clearTimeout(t);
  }, [isLoggedIn, inOnboarding]);

  const dismiss = () => {
    localStorage.setItem(POPUP_KEY, '1');
    setVisible(false);
  };

  const goToWebinars = () => {
    dismiss();
    navigate('/webinaires-eco');
  };

  if (!visible || inOnboarding) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Annonce webinaires Afribourse"
    >
      {/* Overlay */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={dismiss} />

      {/* Card */}
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-fade-in-up">

        <button
          onClick={dismiss}
          className="absolute top-3 right-3 z-10 text-white/70 hover:text-white transition-colors p-1"
          aria-label="Fermer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="bg-navy-700 px-6 pt-6 pb-5 text-white">
          <div className="flex items-center gap-2 mb-3">
            <span className="bg-navy-700/30 border border-navy-700/40 text-white/75 text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-widest">
              Cohorte Décembre 2026
            </span>
            <span className="text-white/75 text-[10px] font-medium">Formation live · BRVM</span>
          </div>
          <h2 className="text-xl font-extrabold leading-snug mb-1">
            Formation investissement BRVM
          </h2>
          <p className="text-white/75 text-sm leading-relaxed">
            3 niveaux disponibles — du <strong className="text-white">Starter ({formatPrice(70000)})</strong> à
            l'<strong className="text-white">Investisseur ({formatPrice(150000)})</strong>.
            Payable en 1 fois ou en 3 fois.
            1ère session le <strong className="text-white">samedi 12 décembre</strong>.
          </p>
        </div>

        {/* 3 packs */}
        <div className="px-5 py-4 space-y-2.5">
          {PACKS.map((p) => (
            <div
              key={p.id}
              className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${
                p.popular ? 'bg-navy-50 border-navy-700/15' : 'bg-slate-50 border-slate-100 hover:bg-slate-100'
              }`}
            >
              <div className={`flex-shrink-0 w-9 h-9 rounded-xl bg-navy-700 flex items-center justify-center text-base`}>
                <AchievementGlyph icon={p.emoji} className="w-[1em] h-[1em] inline-block text-brand-400" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className={`text-sm font-extrabold ${p.popular ? 'text-navy-700' : 'text-navy-900'}`}>{p.label}</p>
                  {p.popular && (
                    <span className="bg-navy-50 text-navy-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full uppercase tracking-wide">
                      Populaire
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-slate-400 leading-snug truncate">{p.summary}</p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className={`text-sm font-extrabold ${p.popular ? 'text-navy-700' : 'text-navy-900'}`}>{formatPrice(p.price)}</p>
                <p className="text-[10px] text-slate-400">ou 3 × dès {formatPrice(installmentFirst(p.id))}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Pied de card */}
        <div className="px-5 pb-2 flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Users className="w-3.5 h-3.5 text-slate-400" />
            <span>Places limitées · 20 par pack</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-green-700 ml-auto">
            <ShieldCheck className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />
            <span className="font-medium">Satisfait ou remboursé</span>
          </div>
        </div>

        {/* CTAs */}
        <div className="px-5 pb-5 pt-3 flex gap-3">
          <button
            onClick={goToWebinars}
            className="flex-1 py-3 bg-navy-700 text-white font-bold text-sm rounded-xl transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5"
          >
            <Zap className="w-4 h-4" />
            Voir les offres →
          </button>
          <button
            onClick={dismiss}
            className="px-4 py-3 border border-slate-200 hover:bg-slate-50 text-slate-500 text-sm rounded-xl transition-colors"
          >
            Plus tard
          </button>
        </div>
      </div>
    </div>
  );
}
