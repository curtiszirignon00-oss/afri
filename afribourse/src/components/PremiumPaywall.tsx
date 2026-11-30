import { useEffect } from 'react';
import { X, Check, Clock, Lock, ArrowRight, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import PremiumWaitlist from './PremiumWaitlist';
import { FORMATION_PRICE_LABEL, FORMATION_PREMIUM_RANGE, FORMATION_PREMIUM_COUNT } from '../config/formation';

interface PremiumPaywallProps {
  isOpen: boolean;
  onClose: () => void;
  feature: string;
  plan?: 'investisseur-plus' | 'pro' | 'premium-modules';
}

// Deux cas :
// - premium-modules (Formation Complète, voir config/formation.ts) : achat unique disponible → page de paiement /formation
// - investisseur-plus / pro (abonnement) : indisponible pour le moment → liste d'attente
// Charte : couleurs du logo (orange brand / bleu marine navy), sans dégradés.
export default function PremiumPaywall({ isOpen, onClose, feature, plan = 'investisseur-plus' }: PremiumPaywallProps) {
  const navigate = useNavigate();

  // Fermeture au clavier
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isFormation = plan === 'premium-modules';
  const planName = isFormation ? 'Formation Complète' : plan === 'pro' ? 'Pro' : 'Investisseur+';

  const features = isFormation
    ? [
        `${FORMATION_PREMIUM_COUNT} modules avancés (${FORMATION_PREMIUM_RANGE}) débloqués à vie`,
        'Tous les quiz inclus',
        'Analyse fondamentale, valorisation, analyse technique',
        'Gestion du risque & stratégie de portefeuille',
      ]
    : [
        'Coach IA illimité',
        'Données en temps réel',
        'Alertes personnalisées',
        'Screener avancé',
        'Certificats téléchargeables',
      ];

  const goToFormation = () => {
    onClose();
    navigate('/formation?src=paywall');
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="paywall-title">
      {/* Voile */}
      <div className="fixed inset-0 bg-navy-900/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />

      <div className="flex min-h-full items-center justify-center p-4">
        <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl shadow-navy-900/30 animate-fade-in-up">
          {/* Filet orange, comme les modules */}
          <div className="h-1 bg-brand-500" aria-hidden="true" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="absolute top-4 right-4 p-1 rounded-full text-slate-400 hover:text-navy-700 hover:bg-navy-700/5 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="px-6 pt-7 pb-6 sm:px-8 sm:pt-8">
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-4">
              {isFormation
                ? <Lock className="w-4 h-4 text-brand-500" aria-hidden="true" />
                : <Clock className="w-4 h-4 text-brand-500" aria-hidden="true" />}
              {isFormation ? 'Contenu Premium' : 'Bientôt de retour'}
            </p>

            <h2 id="paywall-title" className="text-2xl sm:text-3xl font-extrabold text-navy-700 leading-tight tracking-tight pr-6">
              {isFormation
                ? <>Débloquez la <span className="text-brand-600">{planName}</span></>
                : <>L’abonnement <span className="text-brand-600">{planName}</span> revient bientôt</>}
            </h2>

            <p className="mt-3 text-sm text-slate-600 leading-relaxed">
              {isFormation
                ? <>{feature}.</>
                : <>{feature}. L’abonnement est momentanément indisponible : inscrivez-vous à la liste d’attente pour être prévenu(e) de son retour.</>}
            </p>

            {/* Prix */}
            {isFormation && (
              <div className="mt-6 flex items-end justify-between gap-4 border-y border-navy-700/10 py-4">
                <div>
                  <p className="text-3xl font-extrabold text-navy-700 tabular-nums tracking-tight">{FORMATION_PRICE_LABEL}</p>
                  <p className="text-xs text-slate-500 mt-0.5">Paiement unique · accès à vie</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700">
                  <ShieldCheck className="w-4 h-4 text-brand-600" aria-hidden="true" />
                  Sans abonnement
                </span>
              </div>
            )}

            {/* Contenu */}
            <ul className={`space-y-2.5 ${isFormation ? 'mt-5' : 'mt-6 border-t border-navy-700/10 pt-5'}`}>
              {features.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                  <Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>

            {/* Actions */}
            <div className="mt-7 space-y-3">
              {isFormation ? (
                <button
                  type="button"
                  onClick={goToFormation}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-6 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-400 transition-colors cursor-pointer"
                >
                  Débloquer la {planName}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : (
                <PremiumWaitlist feature={feature} />
              )}

              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 text-sm font-semibold text-slate-500 hover:text-navy-700 transition-colors cursor-pointer"
              >
                Plus tard
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
