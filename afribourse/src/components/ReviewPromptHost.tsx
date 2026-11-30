// src/components/ReviewPromptHost.tsx
// Carte de sollicitation d'avis, non bloquante, affichée après un moment de réussite
// (quiz réussi, trade). Le serveur décide de l'éligibilité (ancienneté, cadence, refus).
//
// Parcours :
//   1. Note en étoiles
//   2a. 4–5 ★ → « Qu'est-ce qui vous a le plus aidé ? » + accord explicite d'affichage public
//   2b. 1–3 ★ → « Qu'est-ce qu'on devrait améliorer ? » (retour privé, jamais publié)
//   3. Remerciement, fermeture automatique

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Star, X, Check } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../hooks/useApi';
import { hasBlockingOverlay } from '../hooks/useQuietScreen';
import { REVIEW_PROMPT_EVENT, type ReviewTrigger } from '../lib/reviewPrompt';

const SESSION_KEY = 'afb_review_prompt_asked';
const MAX_TEXT = 200;
const MIN_DELAY_MS = 2500;   // laisse passer toasts, confettis, célébrations
const QUIET_MS = 1500;       // aucune modale pendant ce laps
const GIVE_UP_MS = 60_000;   // écran jamais libre → on abandonne sans rien consommer

/** Parcours où l'on ne sollicite jamais (inscription, 1re session guidée, paiement). */
const EXCLUDED_PREFIXES = ['/signup', '/login', '/survey', '/bienvenue', '/premier-trade', '/paiement', '/checkout', '/echelonner'];

const INTRO: Record<ReviewTrigger, string> = {
  quiz_passed: 'Bravo pour ce module ! Que pensez-vous d’AfriBourse jusqu’ici ?',
  trade: 'Ordre exécuté. Comment trouvez-vous AfriBourse ?',
};

const RATING_LABELS = ['', 'Décevant', 'Peut mieux faire', 'Correct', 'Très bien', 'Excellent'];

type Step = 'rate' | 'write' | 'done';

function sessionGet(): boolean {
  try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch { return false; }
}
function sessionSet() {
  try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* ignore */ }
}

export default function ReviewPromptHost() {
  const { isLoggedIn } = useAuth();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  const [trigger, setTrigger] = useState<ReviewTrigger | null>(null);
  const [step, setStep] = useState<Step>('rate');
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // ── Écoute des déclencheurs ───────────────────────────────────────────────
  useEffect(() => {
    if (!isLoggedIn) return;

    const onRequest = (e: Event) => {
      const t = (e as CustomEvent<ReviewTrigger>).detail;
      if (!t || pendingRef.current || sessionGet()) return;
      pendingRef.current = true;

      // Attendre un écran calme AVANT d'interroger le serveur : ainsi, si l'on
      // abandonne, aucune sollicitation n'est consommée côté backend.
      const start = Date.now();
      let lastBusy = start;
      const id = window.setInterval(async () => {
        const now = Date.now();
        if (now - start > GIVE_UP_MS) { window.clearInterval(id); pendingRef.current = false; return; }
        const excluded = EXCLUDED_PREFIXES.some((p) => pathRef.current.startsWith(p));
        if (document.hidden || excluded || hasBlockingOverlay()) { lastBusy = now; return; }
        if (now - start < MIN_DELAY_MS || now - lastBusy < QUIET_MS) return;

        window.clearInterval(id);
        sessionSet(); // une seule interrogation par session, quelle que soit la réponse
        try {
          const res = await apiFetch<{ data?: { show?: boolean } }>('/reviews/prompt', {
            method: 'POST',
            body: JSON.stringify({ trigger: t }),
          });
          if (res?.data?.show) setTrigger(t);
        } catch { /* silencieux */ }
        pendingRef.current = false;
      }, 400);
    };

    window.addEventListener(REVIEW_PROMPT_EVENT, onRequest);
    return () => window.removeEventListener(REVIEW_PROMPT_EVENT, onRequest);
  }, [isLoggedIn]);

  const reset = useCallback(() => {
    setTrigger(null);
    setStep('rate');
    setRating(0);
    setHovered(0);
    setText('');
    setConsent(false);
    setError(null);
  }, []);

  const dismiss = useCallback(() => {
    if (step !== 'done') {
      apiFetch('/reviews/prompt/dismiss', { method: 'POST' }).catch(() => {});
    }
    reset();
  }, [step, reset]);

  // Échap pour fermer
  useEffect(() => {
    if (!trigger) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trigger, dismiss]);

  // Fermeture automatique après le remerciement
  useEffect(() => {
    if (step !== 'done') return;
    const id = window.setTimeout(reset, 4000);
    return () => window.clearTimeout(id);
  }, [step, reset]);

  useEffect(() => {
    if (step === 'write') textareaRef.current?.focus();
  }, [step]);

  if (!trigger) return null;

  const positive = rating >= 4;

  const pickRating = (r: number) => {
    setRating(r);
    setError(null);
    setStep('write');
  };

  const submit = async () => {
    if (text.trim().length === 0) { setError('Quelques mots suffisent.'); return; }
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch('/reviews', {
        method: 'POST',
        body: JSON.stringify({
          rating,
          text: text.trim(),
          source: trigger,
          // Avis négatif = retour privé, jamais publiable
          publicConsent: positive ? consent : false,
        }),
      });
      setStep('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible d'envoyer votre avis.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      aria-label="Votre avis sur AfriBourse"
      className="fixed z-40 left-4 right-4 bottom-20 lg:bottom-6 lg:left-auto lg:right-6 lg:w-[380px] bg-white rounded-2xl shadow-2xl border border-navy-100 p-5"
      style={{ animation: 'afbReviewIn 0.3s ease-out both' }}
    >
      <style>{`@keyframes afbReviewIn { from { opacity:0; transform:translateY(16px); } to { opacity:1; transform:none; } }
        @media (prefers-reduced-motion: reduce) { aside[aria-label="Votre avis sur AfriBourse"] { animation: none !important; } }`}</style>

      {step !== 'done' && (
        <button
          type="button"
          onClick={dismiss}
          className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          aria-label="Fermer"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      {step === 'done' ? (
        <div className="flex items-start gap-3" role="status">
          <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center shrink-0">
            <Check className="w-5 h-5 text-green-600" />
          </div>
          <div>
            <p className="font-semibold text-navy-700">Merci, c’est précieux !</p>
            <p className="text-sm text-slate-600 mt-0.5">
              {positive
                ? consent
                  ? 'Votre avis sera relu avant d’être affiché sur le site.'
                  : 'Votre avis reste privé et nous aide à progresser.'
                : 'Votre retour est transmis à l’équipe. On s’y met.'}
            </p>
          </div>
        </div>
      ) : (
        <>
          <p className="font-semibold text-navy-700 pr-8 leading-snug">{INTRO[trigger]}</p>

          <div className="flex items-center gap-1 mt-3" role="radiogroup" aria-label="Votre note sur 5">
            {[1, 2, 3, 4, 5].map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={rating === s}
                aria-label={`${s} étoile${s > 1 ? 's' : ''} — ${RATING_LABELS[s]}`}
                onClick={() => pickRating(s)}
                onMouseEnter={() => setHovered(s)}
                onMouseLeave={() => setHovered(0)}
                className="p-1 rounded-md transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <Star
                  className={`w-8 h-8 transition-colors ${s <= (hovered || rating) ? 'text-brand-500 fill-current' : 'text-slate-300'}`}
                />
              </button>
            ))}
            {(hovered || rating) > 0 && (
              <span className="ml-2 text-sm text-slate-500">{RATING_LABELS[hovered || rating]}</span>
            )}
          </div>

          {step === 'write' && (
            <div className="mt-4">
              <label htmlFor="afb-review-text" className="block text-sm font-medium text-slate-700 mb-1.5">
                {positive ? 'Qu’est-ce qui vous a le plus aidé ?' : 'Qu’est-ce qu’on devrait améliorer ?'}
              </label>
              <textarea
                id="afb-review-text"
                ref={textareaRef}
                value={text}
                maxLength={MAX_TEXT}
                onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT))}
                rows={3}
                placeholder={positive ? 'Ex. : les quiz m’ont fait comprendre la BRVM…' : 'Dites-nous ce qui vous a gêné…'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:border-brand-500 focus:ring-2 focus:ring-brand-200 outline-none resize-none"
              />
              <p className="text-xs text-slate-400 text-right mt-0.5">{text.length}/{MAX_TEXT}</p>

              {positive && (
                <label className="flex items-start gap-2 mt-1 text-sm text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>J’accepte que mon avis soit affiché sur le site (prénom et initiale du nom).</span>
                </label>
              )}

              {error && <p className="text-sm text-red-600 mt-2">{error}</p>}

              <div className="flex items-center justify-end gap-2 mt-4">
                <button
                  type="button"
                  onClick={dismiss}
                  className="px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-800 rounded-lg"
                  disabled={submitting}
                >
                  Plus tard
                </button>
                <button
                  type="button"
                  onClick={submit}
                  disabled={submitting || text.trim().length === 0}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-brand-500 text-navy-900 hover:bg-brand-400 disabled:bg-brand-200 disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                >
                  {submitting ? 'Envoi…' : 'Envoyer'}
                </button>
              </div>
            </div>
          )}

          {step === 'rate' && (
            <button type="button" onClick={dismiss} className="mt-2 text-xs text-slate-400 hover:text-slate-600">
              Plus tard
            </button>
          )}
        </>
      )}
    </aside>
  );
}
