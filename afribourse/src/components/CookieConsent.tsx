// Bandeau cookies discret (bas de l'écran). Tant que le visiteur n'a pas répondu, aucun outil
// de mesure n'est chargé (cf. lib/trackers.ts). Refuser est aussi simple qu'accepter.
// Rouvrable à tout moment via « Gérer les cookies » (pied de page, page Confidentialité).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie } from 'lucide-react';
import { getConsent, setConsent, OPEN_CONSENT_EVENT, type ConsentValue } from '../lib/consent';

export default function CookieConsent({ aboveMobileNav = false }: { aboveMobileNav?: boolean }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<ConsentValue | null>(null);

  useEffect(() => {
    // Léger délai : le bandeau n'apparaît pas avant le contenu de la page
    const t = getConsent() === null ? window.setTimeout(() => setOpen(true), 900) : undefined;
    const reopen = () => { setCurrent(getConsent()); setOpen(true); };
    window.addEventListener(OPEN_CONSENT_EVENT, reopen);
    return () => { if (t) window.clearTimeout(t); window.removeEventListener(OPEN_CONSENT_EVENT, reopen); };
  }, []);

  if (!open) return null;

  const choose = (value: ConsentValue) => {
    setOpen(false);
    setConsent(value);
  };

  const bottom = aboveMobileNav
    ? 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))] lg:bottom-4'
    : 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))] lg:bottom-4';

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="cookie-consent-title"
      aria-describedby="cookie-consent-text"
      className={`fixed ${bottom} inset-x-3 sm:inset-x-auto sm:left-4 sm:w-[22rem] z-[60] rounded-xl bg-white text-slate-700 shadow-xl shadow-navy-900/15 ring-1 ring-navy-700/10 p-4 animate-slide-up`}
    >
      <div className="flex items-start gap-3">
        <Cookie className="w-5 h-5 text-navy-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="cookie-consent-title" className="text-sm font-semibold text-navy-900">
            Cookies de mesure d'audience
          </h2>
          <p id="cookie-consent-text" className="mt-1 text-xs leading-relaxed text-slate-600">
            Avec votre accord, nous utilisons Google Analytics, Meta et Amplitude pour comprendre
            l'usage du site et mesurer nos publicités. Refuser ne change rien à votre accès.{' '}
            <Link to="/privacy#cookies" onClick={() => setOpen(false)} className="font-medium text-navy-700 underline underline-offset-2 hover:text-brand-600">
              En savoir plus
            </Link>
          </p>
          {current && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Choix actuel : {current === 'granted' ? 'accepté' : 'refusé'}.
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => choose('denied')}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-700/40"
        >
          Refuser
        </button>
        <button
          type="button"
          onClick={() => choose('granted')}
          className="rounded-lg bg-navy-700 px-3 py-2 text-sm font-semibold text-white hover:bg-navy-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-700/40 focus-visible:ring-offset-1"
        >
          Accepter
        </button>
      </div>
    </section>
  );
}
