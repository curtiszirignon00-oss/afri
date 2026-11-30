import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Check, ArrowRight, Trophy, ChevronUp } from 'lucide-react';
import { useOnboardingGuideContext } from '../../context/OnboardingGuideContext';
import { MODULE_ZERO_URL } from '../../hooks/useOnboardingGuide';

// Ordre du parcours : d'abord choisir et acheter sa première action, puis le module 0.
const ITEMS = [
  {
    key: 'achat' as const,
    label: 'Choisir et acheter ta 1re action',
    xp: null,
    route: '/markets',
  },
  {
    key: 'cours' as const,
    label: 'Terminer le module 0',
    xp: '+200 XP',
    route: MODULE_ZERO_URL,
  },
];

const MS_48H = 48 * 60 * 60 * 1000;

export default function OnboardingChecklist() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isActive, steps, completedCount, isComplete, isChecklistVisible, startedAt, skipJourney } =
    useOnboardingGuideContext();
  // Sur téléphone, la liste démarre repliée (pastille) pour ne pas recouvrir la page.
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);

  if (!isActive || !isChecklistVisible) return null;
  if (pathname.startsWith('/onboarding') || pathname.startsWith('/survey') || pathname.startsWith('/premier-trade') || pathname.startsWith('/bienvenue')) return null;
  // Fiche action : le coin inférieur droit est occupé par les boutons « Acheter / vendre » et SIMBA,
  // et le bandeau d'étape y donne déjà la consigne.
  if (pathname.startsWith('/stock/')) return null;

  const progress = (completedCount / 2) * 100;
  const past48h = startedAt > 0 && Date.now() - startedAt >= MS_48H;

  /* ── Collapsed: floating pill tab ────────────────────────── */
  if (collapsed) {
    return (
      <>
        <button
          onClick={() => setCollapsed(false)}
          className="fixed z-40 flex items-center gap-2 px-4 py-2 rounded-full shadow-lg text-white text-xs font-semibold transition-transform hover:scale-105"
          style={{ bottom: '24px', right: '24px', backgroundColor: '#0A1628', animation: 'ob-slideUp 0.3s ease-out' }}
          aria-label="Ouvrir le guide premiers pas"
        >
          <span style={{ color: '#00D4A8' }}>●</span>
          Premiers Pas {completedCount}/2
          <ChevronUp className="w-3.5 h-3.5 opacity-60" />
        </button>
        <style>{`
          @keyframes ob-slideUp {
            from { opacity: 0; transform: translateY(12px); }
            to { opacity: 1; transform: translateY(0); }
          }
        `}</style>
      </>
    );
  }

  /* ── Expanded widget ─────────────────────────────────────── */
  return (
    <>
      <div
        className="fixed z-40 rounded-xl shadow-xl border border-slate-200 bg-white overflow-hidden"
        style={{
          bottom: '24px',
          right: '24px',
          width: '232px',
          animation: 'ob-slideUp 0.3s ease-out',
        }}
      >
        {/* Header */}
        <button
          onClick={() => setCollapsed(true)}
          className="w-full flex items-center justify-between px-3 py-2.5 text-white text-sm font-semibold"
          style={{ backgroundColor: '#0A1628' }}
        >
          <span>Premiers Pas</span>
          <div className="flex items-center gap-2">
            <span className="text-xs font-normal opacity-75">{completedCount}/2</span>
            <ChevronUp className="w-3.5 h-3.5 opacity-75 rotate-180" />
          </div>
        </button>

        {/* Progress bar */}
        <div className="h-1 bg-slate-100">
          <div
            className="h-1 transition-all duration-500"
            style={{ width: `${progress}%`, backgroundColor: '#00D4A8' }}
          />
        </div>

        {/* Body */}
        <div className="p-2">
          {isComplete ? (
            <div className="flex flex-col items-center gap-2 py-3 text-center">
              <Trophy className="w-8 h-8" style={{ color: '#00D4A8' }} />
              <p className="text-xs font-semibold text-navy-900">Parcours terminé !</p>
              <p className="text-xs text-slate-500">Bravo, tu es prêt(e) à investir</p>
            </div>
          ) : (
            <>
              <ul className="space-y-0.5">
                {ITEMS.map(({ key, label, xp, route }) => {
                  const done = steps[key];
                  return (
                    <li key={key}>
                      <button
                        disabled={done}
                        onClick={() => navigate(route)}
                        className={`w-full flex items-center gap-2 px-2 py-2 rounded-lg text-left text-xs transition-colors ${
                          done ? 'text-slate-400 cursor-default' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`flex-shrink-0 w-4 h-4 rounded-full border flex items-center justify-center ${
                            done ? 'border-transparent' : 'border-slate-300'
                          }`}
                          style={done ? { backgroundColor: '#00D4A8' } : {}}
                        >
                          {done && <Check className="w-2.5 h-2.5 text-white" strokeWidth={3} />}
                        </span>
                        <span className={`flex-1 ${done ? 'line-through' : ''}`}>{label}</span>
                        {!done && xp && (
                          <span className="text-xs font-semibold flex-shrink-0" style={{ color: '#00D4A8' }}>
                            {xp}
                          </span>
                        )}
                        {!done && !xp && (
                          <ArrowRight className="w-3 h-3 ml-auto text-slate-400 flex-shrink-0" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>

              {/* Bonus badge */}
              <div
                className="mt-2 mx-1 px-2 py-1.5 rounded-lg text-xs text-center"
                style={{ backgroundColor: 'rgba(0,212,168,0.08)', color: '#00b894' }}
              >
                Badge <strong>Éveillé</strong> débloqué à 2/2
              </div>

              <button
                type="button"
                onClick={skipJourney}
                className="mt-1.5 w-full py-1.5 text-[11px] text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                Passer le parcours
              </button>

              {/* 48h urgency */}
              {past48h && (
                <p className="mt-1.5 mx-1 text-xs text-center text-amber-600 font-medium">
                  ⏳ 2 100 investisseurs actifs cette semaine
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <style>{`
        @keyframes ob-slideUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </>
  );
}
