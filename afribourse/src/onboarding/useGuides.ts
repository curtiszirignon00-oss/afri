// src/onboarding/useGuides.ts
// Guides de première visite (un par page) : ce qui a déjà été vu, par utilisateur.
// Simple confort d'affichage : stocké dans le navigateur (localStorage). Un autre appareil
// reverra les guides une fois, ce qui est acceptable.

import { useCallback, useSyncExternalStore } from 'react';
import { useAuth } from '../contexts/AuthContext';

/** Les guides ne s'adressent qu'aux comptes récents : les anciens membres connaissent déjà le site. */
const NEW_ACCOUNT_DAYS = 30;

interface GuideStore {
  seen: Record<string, number>;
  off?: boolean;
  /** Guides redemandés explicitement (« Revoir les guides ») : affichés même sur un ancien compte. */
  force?: boolean;
}

const keyFor = (userId: string) => `afribourse_guides:${userId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: GuideStore }>();

function read(userId: string): GuideStore {
  let raw: string | null = null;
  try { raw = localStorage.getItem(keyFor(userId)); } catch { /* navigation privée */ }
  const hit = cache.get(userId);
  if (hit && hit.raw === raw) return hit.value;
  let value: GuideStore = { seen: {} };
  try { if (raw) value = { seen: {}, ...JSON.parse(raw) }; } catch { /* valeur corrompue */ }
  cache.set(userId, { raw, value });
  return value;
}

function write(userId: string, next: GuideStore) {
  try { localStorage.setItem(keyFor(userId), JSON.stringify(next)); } catch { /* ignoré */ }
  cache.delete(userId);
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

const EMPTY: GuideStore = { seen: {} };

export function useGuides() {
  const { userProfile, isLoggedIn } = useAuth();
  const userId = isLoggedIn ? userProfile?.id ?? null : null;
  const store = useSyncExternalStore(subscribe, () => (userId ? read(userId) : EMPTY), () => EMPTY);

  const createdAt = userProfile?.created_at ? new Date(userProfile.created_at).getTime() : NaN;
  // Date inconnue : on considère le compte comme récent plutôt que de priver un nouvel inscrit du guide.
  const isRecent = Number.isNaN(createdAt) || Date.now() - createdAt < NEW_ACCOUNT_DAYS * 86_400_000;
  const eligible = !!userId && !store.off && (isRecent || !!store.force);

  const isSeen = useCallback((id: string) => !!store.seen[id], [store]);

  const markSeen = useCallback((id: string) => {
    if (!userId) return;
    const cur = read(userId);
    if (cur.seen[id]) return;
    write(userId, { ...cur, seen: { ...cur.seen, [id]: Date.now() } });
  }, [userId]);

  /** « Ne plus afficher les guides » : coupe tous les guides de page pour ce compte. */
  const disableAll = useCallback(() => {
    if (!userId) return;
    write(userId, { ...read(userId), off: true });
  }, [userId]);

  /** Revoir les guides : efface ce qui a été vu et les réactive. */
  const resetAll = useCallback(() => {
    if (!userId) return;
    write(userId, { seen: {}, force: true });
  }, [userId]);

  return { eligible, isSeen, markSeen, disableAll, resetAll };
}
