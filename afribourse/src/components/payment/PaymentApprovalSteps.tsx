import { Loader2, Smartphone } from 'lucide-react';
import type { PaymentApproval } from '../../hooks/usePawaPayment';

interface Props {
  approval: PaymentApproval | null;
  /** Montant déjà mis en forme, ex. « 5 800 XOF » */
  amount?: string;
  operatorLabel?: string;
}

/**
 * Écran d'attente après l'envoi d'un paiement Mobile Money.
 * Orange et MTN (Côte d'Ivoire), Orange et Free (Sénégal) n'affichent pas toujours de demande de
 * PIN : le client doit composer un code lui-même. Les étapes viennent de PawaPay.
 */
export default function PaymentApprovalSteps({ approval, amount, operatorLabel }: Props) {
  const manual = approval?.mode === 'manual' && approval.steps.length > 0;
  const code = manual ? approval.steps[0].match(/[*#][\d*#]+#/)?.[0] : undefined;

  // iPhone refuse les liens tel: contenant * ou # : le bouton n'y ferait rien
  const canDial = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  return (
    <div className="text-center py-4 space-y-4" role="status" aria-live="polite">
      <div className="w-14 h-14 bg-navy-50 rounded-full flex items-center justify-center mx-auto">
        <Smartphone className="w-7 h-7 text-navy-700" aria-hidden="true" />
      </div>
      <div>
        <p className="font-bold text-navy-900 text-lg">Validez sur votre téléphone</p>
        {amount && <p className="text-sm text-slate-600 mt-0.5">Montant : <strong>{amount}</strong></p>}
      </div>

      {manual ? (
        <div className="text-left bg-brand-50 border border-brand-200 rounded-xl p-4">
          <p className="text-sm font-semibold text-navy-900 mb-2">
            Si aucune demande ne s’affiche{operatorLabel ? ` de ${operatorLabel}` : ''}, faites-le vous-même :
          </p>
          <ol className="space-y-1.5">
            {approval.steps.map((step, i) => (
              <li key={i} className="flex gap-2 text-sm text-slate-700">
                <span className="shrink-0 w-5 h-5 rounded-full bg-navy-700 text-white text-xs font-bold flex items-center justify-center">{i + 1}</span>
                <span className={i === 0 ? 'font-bold text-navy-900' : ''}>{step}</span>
              </li>
            ))}
          </ol>
          {code && canDial && (
            <a
              href={`tel:${encodeURIComponent(code)}`}
              className="mt-3 flex items-center justify-center h-11 rounded-lg bg-navy-700 text-white text-sm font-bold"
            >
              Composer {code}
            </a>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          Une demande de paiement vous a été envoyée. <strong>Entrez votre code PIN{operatorLabel ? ` ${operatorLabel}` : ''}</strong> pour confirmer.
        </p>
      )}

      <p className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        En attente de votre validation. Gardez cette page ouverte.
      </p>
    </div>
  );
}
