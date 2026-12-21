import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { PLAN_LABELS, useMySubscription } from '../../hooks/usePlan';
import { PLAN_REQUIRED_EVENT, type PlanId, type PlanRefusal } from '../../lib/planGate';
import UpgradeActions from './UpgradeActions';

interface DialogProps { message: string; feature: string; requiredPlan: PlanId | null; onClose: () => void }

export function UpgradeDialog({ message, feature, requiredPlan, onClose }: DialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="upgrade-title">
      <div className="fixed inset-0 bg-navy-900/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl shadow-navy-900/30">
          <div className="h-1 bg-brand-500" aria-hidden="true" />
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Fermer"
            className="absolute right-4 top-4 rounded-full p-1 text-slate-400 transition-colors hover:bg-navy-700/5 hover:text-navy-700">
            <X className="h-5 w-5" />
          </button>
          <div className="px-6 pb-6 pt-7 sm:px-8 sm:pt-8">
            <h2 id="upgrade-title" className="pr-8 text-2xl font-extrabold leading-tight tracking-tight text-navy-700">
              {requiredPlan ? `Inclus dans la formule ${PLAN_LABELS[requiredPlan]}` : 'Limite de votre formule atteinte'}
            </h2>
            <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600">{message}</p>
            {requiredPlan && <UpgradeActions feature={feature} requiredPlan={requiredPlan} onNavigate={onClose} />}
            <button type="button" onClick={onClose} className="mt-3 w-full py-2 text-sm font-semibold text-slate-500 transition-colors hover:text-navy-700">
              {requiredPlan ? 'Plus tard' : 'J’ai compris'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Réponses du serveur dont le contenu dépend de la formule du lecteur. */
const PLAN_DEPENDENT_KEYS = ['gscore', 'gscore-board', 'gscore-live', 'valuation-board', 'valuation-summary', 'valuation-workbench', 'detailed-statements', 'annual-financials'];

/** Monté une fois dans App : s'ouvre dès que le serveur refuse une action pour raison de formule. */
export default function UpgradeDialogHost() {
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  const [close] = useState(() => () => setRefusal(null));
  // Connexion, déconnexion ou changement de formule : le serveur n'envoie plus la même chose
  const queryClient = useQueryClient();
  const { data: mine } = useMySubscription();
  const plan = mine?.plan ?? 'free';
  const known = useRef(plan);
  useEffect(() => {
    if (known.current === plan) return;
    known.current = plan;
    PLAN_DEPENDENT_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
  }, [plan, queryClient]);

  useEffect(() => {
    const onRefusal = (e: Event) => setRefusal((e as CustomEvent<PlanRefusal>).detail);
    window.addEventListener(PLAN_REQUIRED_EVENT, onRefusal);
    return () => window.removeEventListener(PLAN_REQUIRED_EVENT, onRefusal);
  }, []);
  return refusal ? <UpgradeDialog {...refusal} onClose={close} /> : null;
}
