// Petite icône ⓘ qui affiche une explication au survol (souris), au focus (clavier) ou au toucher (mobile).
// La bulle est rendue dans <body> en position fixe : elle n'est jamais coupée par un tableau qui défile.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

interface Props {
  /** Texte de l'explication */
  children: ReactNode;
  /** Intitulé lu par les lecteurs d'écran (« Qu'est-ce que le coût du capital ? ») */
  label?: string;
  className?: string;
}

const WIDTH = 288;

export default function InfoTip({ children, label = 'Explication', className = '' }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - WIDTH / 2), window.innerWidth - WIDTH - 8);
    // Au-dessus si la place manque en dessous
    const above = r.bottom + 160 > window.innerHeight && r.top > 160;
    setPos({ left, top: above ? r.top - 8 : r.bottom + 8, above });
  };

  useEffect(() => {
    if (!open) return;
    place();
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!btn.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full align-middle text-slate-400 hover:text-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${className}`}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div
          id={id}
          role="tooltip"
          className="pointer-events-none fixed z-[80] rounded-lg bg-navy-900 px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-white shadow-xl"
          style={{ left: pos.left, top: pos.top, width: WIDTH, transform: pos.above ? 'translateY(-100%)' : undefined }}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
