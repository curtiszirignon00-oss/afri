// Encart affiché à la place d'un contenu réservé : dit ce qui manque et quelle formule l'ouvre.
import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { PLAN_LABELS } from '../../hooks/usePlan';
import { openUpgrade, type PlanId } from '../../lib/planGate';

interface Props {
  feature: string;
  requiredPlan: Exclude<PlanId, 'free'>;
  title: string;
  children?: ReactNode;
  className?: string;
}

export default function PlanLock({ feature, requiredPlan, title, children, className = '' }: Props) {
  return (
    <div className={`flex flex-col gap-4 rounded-xl border border-navy-700/10 bg-navy-50 p-5 sm:flex-row sm:items-center sm:justify-between ${className}`}>
      <div className="flex gap-3">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-navy-500" aria-hidden="true" />
        <div>
          <p className="font-bold text-navy-700">{title}</p>
          {children && <div className="mt-1 text-sm leading-relaxed text-slate-600">{children}</div>}
        </div>
      </div>
      <button
        type="button"
        onClick={() => openUpgrade({ feature, requiredPlan, message: title })}
        className="inline-flex shrink-0 items-center justify-center rounded-lg bg-brand-500 px-4 py-2 text-sm font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white"
      >
        Formule {PLAN_LABELS[requiredPlan]}
      </button>
    </div>
  );
}

/** Petit bouton cadenas, pour une action réservée au milieu d'une barre d'outils. */
export function LockedAction({ feature, requiredPlan, message, children, className = '' }: {
  feature: string; requiredPlan: Exclude<PlanId, 'free'>; message: string; children: ReactNode; className?: string;
}) {
  return (
    <button type="button" title={`Formule ${PLAN_LABELS[requiredPlan]}`} onClick={() => openUpgrade({ feature, requiredPlan, message })} className={className}>
      <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {children}
    </button>
  );
}
