// Codes de connexion à usage unique pour le retour OAuth.
//
// Avant : la redirection finale portait le JWT et le refresh token dans l'URL
// (?t=…&rtk=…) — ils finissaient dans l'historique, les journaux d'accès et les outils de mesure.
// Maintenant : l'URL ne porte qu'un code opaque, valable 60 secondes et une seule fois,
// que le front échange par un POST contre les vrais jetons.
//
// Stockage en mémoire, comme les jetons CSRF (csrf.middleware) : le backend tourne sur une
// seule instance. Si l'échange échoue (redémarrage entre-temps), l'utilisateur relance
// simplement la connexion.
import { randomBytes, createHash } from 'crypto';

const CODE_TTL_MS = 60 * 1000;
const MAX_PENDING = 5000;

// empreinte du code → { userId, expiration }
const pending = new Map<string, { userId: string; expiresAt: number }>();

const fingerprint = (code: string) => createHash('sha256').update(code).digest('hex');

function purgeExpired(now: number) {
  for (const [key, entry] of pending) {
    if (now > entry.expiresAt) pending.delete(key);
  }
}

setInterval(() => purgeExpired(Date.now()), 60 * 1000).unref();

/** Crée un code à usage unique pour cet utilisateur. */
export function createOAuthLoginCode(userId: string): string {
  const now = Date.now();
  if (pending.size >= MAX_PENDING) purgeExpired(now);
  const code = randomBytes(32).toString('hex');
  pending.set(fingerprint(code), { userId, expiresAt: now + CODE_TTL_MS });
  return code;
}

/** Consomme un code : renvoie l'utilisateur une seule fois, null si inconnu, expiré ou déjà utilisé. */
export function consumeOAuthLoginCode(code: unknown): string | null {
  if (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code)) return null;
  const key = fingerprint(code);
  const entry = pending.get(key);
  if (!entry) return null;
  pending.delete(key); // usage unique, même si expiré
  return Date.now() <= entry.expiresAt ? entry.userId : null;
}
