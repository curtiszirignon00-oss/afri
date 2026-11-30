// afribourse/src/components/pwa/OfflineBanner.tsx
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

/** Bandeau « hors ligne », affiché juste sous le header du site (et non derrière lui). */
export function OfflineBanner() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed left-0 right-0 z-40 bg-amber-400 text-navy-900 px-4 py-2 flex items-center justify-center gap-2"
      style={{ top: 'var(--app-top-h, 4rem)' }}
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="text-sm font-semibold">Hors ligne : certaines fonctionnalités sont limitées</span>
    </div>
  );
}
