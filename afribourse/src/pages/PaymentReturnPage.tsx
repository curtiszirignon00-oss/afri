// Retour de la page de paiement externe (Wave via PawaPay).
// On ne remercie pas à l'aveugle : si l'adresse de retour porte l'identifiant du dépôt,
// on interroge son statut réel (confirmé / échoué / en attente). Sinon, message neutre.

import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, XCircle, Loader2, ArrowRight } from 'lucide-react';
import { API_BASE_URL, authFetch } from '../config/api';
import { readPaymentReturn } from '../lib/paymentReturn';

type ReturnState = 'checking' | 'completed' | 'failed' | 'pending' | 'unknown';

const POLL_MS = 4000;
const MAX_POLLS = 30; // ≈ 2 minutes

export default function PaymentReturnPage() {
  const [searchParams] = useSearchParams();
  const depositId = searchParams.get('depositId') || searchParams.get('deposit_id');
  const [state, setState] = useState<ReturnState>(depositId ? 'checking' : 'unknown');
  const polls = useRef(0);
  // Achat fait depuis une page précise (note de recherche) : on y ramène le client
  const [back] = useState(readPaymentReturn);

  useEffect(() => {
    if (!depositId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      if (stopped) return;
      polls.current += 1;
      try {
        const res = await authFetch(`${API_BASE_URL}/pawapay/deposit/${encodeURIComponent(depositId)}/status`);
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'COMPLETED') { setState('completed'); return; }
          if (data.status === 'FAILED') { setState('failed'); return; }
        } else if (res.status === 404 || res.status === 403) {
          setState('unknown');
          return;
        }
      } catch { /* réseau instable : on réessaie */ }
      if (polls.current >= MAX_POLLS) { setState('pending'); return; }
      timer = setTimeout(check, POLL_MS);
    };
    check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [depositId]);

  const VIEW: Record<ReturnState, { icon: JSX.Element; title: string; text: string }> = {
    checking: {
      icon: <Loader2 className="w-7 h-7 text-brand-400 animate-spin" aria-hidden="true" />,
      title: 'Vérification de votre paiement…',
      text: 'Cela prend en général moins d’une minute. Vous pouvez garder cette page ouverte.',
    },
    completed: {
      icon: <CheckCircle2 className="w-7 h-7 text-green-400" aria-hidden="true" />,
      title: 'Paiement confirmé',
      text: back ? 'Merci ! Votre achat est disponible tout de suite.' : 'Merci ! Vous recevez la confirmation et la suite par email et WhatsApp.',
    },
    failed: {
      icon: <XCircle className="w-7 h-7 text-red-400" aria-hidden="true" />,
      title: 'Paiement non abouti',
      text: 'Le paiement a été annulé ou refusé : rien n’a été débité. Vous pouvez réessayer quand vous voulez.',
    },
    pending: {
      icon: <Clock className="w-7 h-7 text-brand-400" aria-hidden="true" />,
      title: 'Paiement en cours de confirmation',
      text: back
        ? 'La confirmation tarde un peu. Dès que le paiement est validé, votre achat s’ouvre ; aucune autre action n’est requise.'
        : 'La confirmation tarde un peu. Dès qu’il est validé, vous êtes prévenu par email et WhatsApp ; aucune autre action n’est requise.',
    },
    unknown: {
      icon: <Clock className="w-7 h-7 text-brand-400" aria-hidden="true" />,
      title: 'Paiement en cours de vérification',
      text: back
        ? 'Si vous avez validé le paiement, votre achat s’ouvre dans la minute. Si vous l’avez annulé, rien n’a été débité.'
        : 'Si vous avez validé le paiement, la confirmation arrive par email et WhatsApp. Si vous l’avez annulé, rien n’a été débité.',
    },
  };
  const view = VIEW[state];

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12 bg-white">
      <div className="max-w-md w-full text-center" role="status" aria-live="polite">
        <div className="w-14 h-14 bg-navy-700 rounded-2xl flex items-center justify-center mx-auto mb-5">
          {view.icon}
        </div>
        <h1 className="text-2xl font-extrabold text-navy-700 mb-2">{view.title}</h1>
        <p className="text-slate-600 mb-8">{view.text}</p>

        <div className="flex flex-col gap-2">
          {state === 'failed' ? (
            <Link to={back?.to ?? '/webinaires-eco'} className="inline-flex items-center justify-center gap-2 h-11 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-600 hover:text-white transition-colors">
              Réessayer le paiement <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          ) : (
            <Link to={back?.to ?? '/webinaires-eco'} className="inline-flex items-center justify-center gap-2 h-11 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-600 hover:text-white transition-colors">
              {back?.label ?? 'Retour aux webinaires'}
            </Link>
          )}
          <Link to="/contact" className="inline-flex items-center justify-center h-11 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors">
            Un problème ? Contacter le support
          </Link>
        </div>
      </div>
    </div>
  );
}
