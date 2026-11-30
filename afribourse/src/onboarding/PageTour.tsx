// src/onboarding/PageTour.tsx
// Guide de page « doux » : met en évidence un élément à la fois avec une bulle d'explication.
// Rien n'est bloqué — la page reste cliquable sous le voile —, chaque étape se passe,
// et le guide entier se ferme d'un clic (« Passer »). Vu une fois = plus réaffiché.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X, ArrowRight, ArrowLeft } from 'lucide-react';
import { useQuietScreen } from '../hooks/useQuietScreen';
import { analytics } from '../services/analytics';
import { useGuides } from './useGuides';

export interface TourStep {
  /** Sélecteur CSS de l'élément à mettre en évidence. Absent = bulle centrée (introduction). */
  target?: string;
  title: string;
  body: ReactNode;
}

interface Props {
  /** Identifiant stable : sert à ne montrer le guide qu'une fois. */
  id: string;
  steps: TourStep[];
  /** Conditions propres à la page (données chargées, etc.). */
  enabled?: boolean;
  /** Montré même si le guide a déjà été vu (ex. étape du parcours de démarrage). */
  ignoreSeen?: boolean;
  onFinish?: (completed: boolean) => void;
}

const GUIDE_ROOT = 'data-guide-root';
const PAD = 6;            // marge autour de l'élément mis en évidence
const GUTTER = 16;        // marge minimale avec les bords de l'écran
const CARD_W = 360;
const TARGET_WAIT_MS = 2500; // temps laissé à un élément pour apparaître (chargement) avant de sauter l'étape

type Rect = { top: number; left: number; width: number; height: number };

/** Hauteur de l'en-tête fixe du site (mesurée par Header.tsx), 0 sur les pages sans en-tête. */
function headerHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-top-h')) || 0;
}

function findTarget(selector?: string): HTMLElement | null {
  if (!selector) return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

export default function PageTour({ id, steps, enabled = true, ignoreSeen = false, onFinish }: Props) {
  const { eligible, isSeen, markSeen, disableAll } = useGuides();
  const wanted = enabled && eligible && steps.length > 0 && (ignoreSeen || !isSeen(id));
  const ready = useQuietScreen(wanted, { minDelayMs: 1200, quietMs: 800, ignoreSelector: `[${GUIDE_ROOT}]` });

  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardSize, setCardSize] = useState({ w: CARD_W, h: 200 });
  const [vw, setVw] = useState(() => window.innerWidth);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const finishedRef = useRef(false);

  useEffect(() => {
    if (wanted && ready && !finishedRef.current) {
      setOpen(true);
      analytics.trackAction('page_tour_viewed', 'Guide de page affiché', { tour: id });
    }
  }, [wanted, ready, id]);

  // Refs : `finish` reste stable même si la page repasse un nouveau tableau d'étapes ou un nouveau callback.
  const indexRef = useRef(0);
  indexRef.current = index;
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const finish = useCallback((completed: boolean) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setOpen(false);
    markSeen(id);
    analytics.trackAction(completed ? 'page_tour_done' : 'page_tour_skipped', completed ? 'Guide de page terminé' : 'Guide de page passé', { tour: id, step: indexRef.current + 1 });
    onFinishRef.current?.(completed);
  }, [id, markSeen]);

  // ── Étape courante : attendre l'élément, le faire défiler à l'écran, puis le suivre ──
  const step = steps[index];
  const stepTarget = step?.target;
  const [direction, setDirection] = useState<1 | -1>(1);
  // Bulle masquée tant que l'élément de l'étape n'est pas trouvé (sinon elle pointerait l'élément précédent).
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!open || !step) return;
    setRect(null);
    setFound(!stepTarget);
    if (!stepTarget) return;
    let cancelled = false;
    const started = Date.now();
    let raf = 0;
    let scrolled = false;
    let last = '';

    const tick = () => {
      if (cancelled) return;
      const el = findTarget(stepTarget);
      if (!el) {
        if (Date.now() - started > TARGET_WAIT_MS) {
          // Élément absent (section masquée, liste vide…) : on passe à l'étape suivante.
          setRect(null);
          const next = index + direction;
          if (next < 0 || next >= steps.length) finish(true);
          else setIndex(next);
          return;
        }
        raf = requestAnimationFrame(tick);
        return;
      }
      if (!scrolled) {
        scrolled = true;
        setFound(true);
        const r0 = el.getBoundingClientRect();
        // Élément plus haut que l'écran (liste) : on aligne son début sous l'en-tête plutôt qu'au centre.
        if (r0.height > window.innerHeight * 0.6) window.scrollTo({ top: window.scrollY + r0.top - headerHeight() - 16, behavior: 'smooth' });
        else el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // Découpe limitée à la partie visible de l'élément (sous l'en-tête fixe du site).
      const top = Math.max(r.top - PAD, headerHeight() + 4);
      const bottom = Math.min(r.bottom + PAD, vh - 8);
      const key = `${Math.round(top)}|${Math.round(r.left)}|${Math.round(r.width)}|${Math.round(bottom)}`;
      if (key !== last) {
        last = key;
        setRect(bottom > top ? { top, left: r.left - PAD, width: r.width + PAD * 2, height: bottom - top } : null);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelled = true; cancelAnimationFrame(raf); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- suivi par index/cible : un nouveau tableau d'étapes identique ne relance pas le défilement
  }, [open, index, stepTarget, steps.length, direction, finish]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => setVw(window.innerWidth);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(false); };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey); };
  }, [open, finish]);

  useLayoutEffect(() => {
    if (!cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    if (Math.abs(r.width - cardSize.w) > 1 || Math.abs(r.height - cardSize.h) > 1) setCardSize({ w: r.width, h: r.height });
  });

  // Le guide a déjà été vu ailleurs (autre onglet) : on le referme.
  useEffect(() => { if (open && !ignoreSeen && isSeen(id) && !finishedRef.current) { finishedRef.current = true; setOpen(false); } }, [open, ignoreSeen, isSeen, id]);

  if (!open || !step || !found) return null;

  const isLast = index === steps.length - 1;
  const go = (delta: 1 | -1) => {
    if (delta === 1 && isLast) { finish(true); return; }
    setDirection(delta);
    setIndex((i) => Math.max(0, Math.min(steps.length - 1, i + delta)));
  };

  // ── Position de la bulle ──
  const mobile = vw < 640;
  const w = Math.min(CARD_W, vw - GUTTER * 2);
  let cardStyle: CSSProperties;
  if (mobile || !rect) {
    // Téléphone : bulle en bas, sauf si l'élément est lui-même dans la moitié basse (bouton d'achat…).
    const targetLow = !!rect && rect.top + rect.height / 2 > window.innerHeight / 2;
    cardStyle = mobile
      ? targetLow
        ? { left: GUTTER, right: GUTTER, top: headerHeight() + 12 }
        : { left: GUTTER, right: GUTTER, bottom: 'calc(env(safe-area-inset-bottom) + 80px)' }
      : { left: '50%', top: '50%', width: w, transform: 'translate(-50%, -50%)' };
  } else {
    const vh = window.innerHeight;
    const below = rect.top + rect.height + 12;
    const above = rect.top - 12 - cardSize.h;
    const fitsBelow = below + cardSize.h <= vh - GUTTER;
    const fitsAbove = above >= GUTTER;
    if (fitsBelow || fitsAbove) {
      const left = Math.max(GUTTER, Math.min(rect.left, vw - w - GUTTER));
      cardStyle = { top: fitsBelow ? below : above, left, width: w };
    } else {
      // Élément qui occupe tout l'écran : bulle dans le coin inférieur droit.
      cardStyle = { top: Math.max(GUTTER, vh - cardSize.h - GUTTER), left: vw - w - GUTTER, width: w };
    }
  }

  return createPortal(
    <div {...{ [GUIDE_ROOT]: '' }}>
      {/* Voile + découpe autour de l'élément : n'intercepte aucun clic (guidage doux). */}
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[70] rounded-xl ring-2 ring-brand-500 transition-all duration-300 ease-out"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height, boxShadow: '0 0 0 9999px rgba(10, 22, 40, 0.55)' }}
        />
      ) : (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[70] bg-navy-900/55" />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        className="fixed z-[71] rounded-2xl bg-white p-5 shadow-2xl shadow-navy-900/30 ring-1 ring-navy-700/10"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-700">
            Guide · {index + 1}/{steps.length}
          </p>
          <button type="button" onClick={() => finish(false)} aria-label="Fermer le guide"
            className="-mr-2 -mt-2 flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-navy-700/5 hover:text-navy-700 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <h2 id={titleId} className="mt-1 text-base font-extrabold leading-snug text-navy-700">{step.title}</h2>
        <div className="mt-1.5 text-sm leading-relaxed text-slate-600">{step.body}</div>

        <div className="mt-4 flex items-center gap-2">
          <button type="button" onClick={() => finish(false)}
            className="h-10 px-2 text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">
            Passer
          </button>
          <div className="ml-auto flex items-center gap-2">
            {index > 0 && (
              <button type="button" onClick={() => go(-1)} aria-label="Étape précédente"
                className="flex h-10 w-10 items-center justify-center rounded-lg ring-1 ring-navy-700/15 text-navy-700 hover:ring-navy-700/40 cursor-pointer">
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <button type="button" onClick={() => go(1)} autoFocus
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-navy-700 px-4 text-sm font-bold text-white hover:bg-navy-800 cursor-pointer">
              {isLast ? "C'est compris" : 'Suivant'} {!isLast && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <button type="button" onClick={() => { disableAll(); finish(false); }}
          className="mt-3 block text-[12px] text-slate-400 underline-offset-2 hover:text-navy-700 hover:underline cursor-pointer">
          Ne plus afficher les guides
        </button>
      </div>
    </div>,
    document.body,
  );
}
