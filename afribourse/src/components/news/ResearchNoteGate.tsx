// Note de recherche non lisible par ce lecteur : ce qu'elle coûte et comment l'ouvrir.
// Tout vient du serveur (`note` dans la réponse de /api/news/:slug), y compris les prix.
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Lock } from 'lucide-react';
import { MOBILE_OPERATORS } from '../../config/paymentOptions';
import { getAvailableCountries } from '../../hooks/usePawaPayment';
import { rememberPaymentReturn } from '../../lib/paymentReturn';
import PaymentModal from '../payment/PaymentModal';

export interface NoteAccess {
  locked: boolean;
  opensAt: string | null;
  offerId: string;
  unitPrice: number;
  canBuy: boolean;
  onSale: boolean;
  investorMonthlyPrice: number;
  proMonthlyPrice: number;
}

const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;
const longDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

const OPERATORS = MOBILE_OPERATORS.filter((o) => getAvailableCountries(o.id).length > 0);

const primaryBtn = 'inline-flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-5 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors';
const secondaryBtn = 'inline-flex items-center justify-center gap-2 rounded-lg border border-navy-700/20 px-5 py-3 text-sm font-bold text-navy-700 hover:border-navy-700/50 transition-colors';

export default function ResearchNoteGate({ note, title, isLoggedIn, onUnlocked }: {
  note: NoteAccess;
  title: string;
  isLoggedIn: boolean;
  onUnlocked: () => void;
}) {
  const { pathname } = useLocation();
  const [choosing, setChoosing] = useState(false);
  const [operator, setOperator] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const redirect = encodeURIComponent(pathname);

  const heading = note.opensAt ? 'Cette note est en avant-première pour les abonnés Pro' : 'Cette note est réservée aux abonnés';

  return (
    <section aria-labelledby="note-gate-title" className="border-y border-navy-700/10 py-10">
      <p className="mb-2 flex items-center gap-2 text-sm font-bold text-brand-700">
        <Lock className="h-4 w-4" aria-hidden="true" /> Note de recherche
      </p>
      <h2 id="note-gate-title" className="text-2xl font-extrabold leading-tight text-navy-700">{heading}</h2>

      {note.opensAt ? (
        <p className="mt-3 max-w-xl text-slate-600">
          Elle ouvre à tous les abonnés {longDate(note.opensAt)}. Avec Pro ({fcfa(note.proMonthlyPrice)} par mois), vous lisez chaque note 48 h avant sa publication.
        </p>
      ) : (
        <p className="mt-3 max-w-xl text-slate-600">
          Toutes les notes sont comprises dans la formule Investisseur ({fcfa(note.investorMonthlyPrice)} par mois).
          Vous pouvez aussi acheter celle-ci seule, {fcfa(note.unitPrice)}, et la relire quand vous voulez.
        </p>
      )}

      {!note.onSale ? (
        <p className="mt-5 max-w-xl font-semibold text-navy-700">Les paiements sont momentanément suspendus. Réessayez un peu plus tard.</p>
      ) : !isLoggedIn ? (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link to={`/login?redirect=${redirect}`} className={primaryBtn}>Se connecter pour continuer</Link>
          <Link to={`/signup?redirect=${redirect}`} className={secondaryBtn}>Créer un compte gratuit</Link>
        </div>
      ) : choosing ? (
        <div className="mt-6">
          <p className="mb-3 text-sm font-semibold text-navy-700">Avec quel moyen payez-vous ?</p>
          <div className="flex flex-wrap gap-2">
            {OPERATORS.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => { rememberPaymentReturn({ to: pathname, label: 'Lire ma note de recherche' }); setOperator(o.id); }}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-navy-700/15 px-4 text-sm font-semibold text-navy-700 hover:border-brand-500 transition-colors"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: o.dot }} aria-hidden="true" />
                {o.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setChoosing(false)} className="mt-4 text-sm font-semibold text-slate-500 hover:text-navy-700">Retour</button>
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link to="/subscriptions" className={primaryBtn}>
            Voir les formules <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          {note.canBuy && (
            <button type="button" onClick={() => setChoosing(true)} className={secondaryBtn}>
              Acheter cette note · {fcfa(note.unitPrice)}
            </button>
          )}
        </div>
      )}

      {operator && (
        <PaymentModal
          isOpen
          onClose={() => { setOperator(null); if (paid) onUnlocked(); }}
          onSuccess={() => setPaid(true)}
          planId={note.offerId}
          planName={`Note de recherche : ${title}`}
          amount={String(note.unitPrice)}
          paymentMethod={operator}
        />
      )}
    </section>
  );
}
