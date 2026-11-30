// src/components/markets/MarketHours.tsx
import { useEffect, useState } from 'react';
import { getBRVMMarketState, type BRVMTone } from '../../utils/brvmSession';

/**
 * Bande d'état du marché BRVM : phase en cours + décompte jusqu'à la suivante.
 * Les horaires et phases viennent de `utils/brvmSession` (partagé avec la
 * construction de la bougie du jour).
 */

type Tone = BRVMTone;

/**
 * Décompte : MM:SS sous l'heure, H:MM:SS sur la journée, « 2j 17:00:00 » au-delà
 * (fermeture de week-end : lire « 65:00:00 » n'aide personne).
 */
function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}j ${h}:${pad(m)}:${pad(s)}`;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const TONE_STYLES: Record<Tone, { dot: string; text: string; pulse: boolean }> = {
  live:    { dot: 'bg-green-400', text: 'text-green-300', pulse: true },
  auction: { dot: 'bg-amber-400',   text: 'text-amber-300',   pulse: true },
  closed:  { dot: 'bg-slate-500',   text: 'text-slate-400',   pulse: false },
};

export default function MarketHours() {
  const [now, setNow] = useState(() => new Date());

  // Décompte à la seconde
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const state = getBRVMMarketState(now);
  const tone = TONE_STYLES[state.tone];
  const remaining = state.target.getTime() - now.getTime();

  return (
    <div className="bg-navy-900 text-white border-b-2 border-brand-500">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex items-center justify-between gap-3 text-xs sm:text-sm">
        {/* État actuel */}
        <span className="flex items-center gap-2 min-w-0">
          <span className="relative flex items-center justify-center w-2 h-2 flex-shrink-0">
            {tone.pulse && (
              <span className={`absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping ${tone.dot}`} />
            )}
            <span className={`relative inline-flex w-2 h-2 rounded-full ${tone.dot}`} />
          </span>
          <span className="font-semibold truncate">{state.label}</span>
          <span className="hidden sm:inline text-slate-500">· BRVM</span>
        </span>

        {/* Décompte jusqu'à la phase suivante */}
        <span className="flex items-center gap-1.5 flex-shrink-0 text-slate-400">
          <span className="hidden sm:inline">{state.next} dans</span>
          <span className="sm:hidden">{state.next}</span>
          <span className={`font-semibold tabular-nums ${tone.text}`}>
            {formatCountdown(remaining)}
          </span>
        </span>
      </div>
    </div>
  );
}
