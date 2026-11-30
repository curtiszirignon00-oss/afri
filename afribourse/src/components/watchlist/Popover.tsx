// Petit menu flottant rendu dans <body> (échappe au défilement horizontal du tableau).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  align?: 'left' | 'right';
  label: string;
}

export default function Popover({ anchor, onClose, children, width = 220, align = 'right', label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const h = ref.current?.offsetHeight ?? 200;
      const vw = window.innerWidth, vh = window.innerHeight;
      let left = align === 'right' ? r.right - width : r.left;
      left = Math.max(8, Math.min(left, vw - width - 8));
      let top = r.bottom + 6;
      if (top + h > vh - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor, width, align]);

  useEffect(() => {
    const down = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); anchor?.focus(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('touchstart', down); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);

  if (!anchor) return null;
  return createPortal(
    <div ref={ref} role="menu" aria-label={label} style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width }}
      className="z-[80] rounded-xl bg-white shadow-2xl ring-1 ring-navy-700/10 py-1.5 max-h-[70vh] overflow-y-auto">
      {children}
    </div>,
    document.body,
  );
}

export const menuItem = 'w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm text-navy-700 hover:bg-navy-700/[0.04] disabled:opacity-40';
