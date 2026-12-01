import crypto from 'crypto';

/**
 * Génère un token de confirmation unique et sécurisé
 * @returns Token aléatoire de 64 caractères hexadécimaux (32 bytes)
 */
export function generateConfirmationToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Hash un token pour stockage sécurisé en base de données.
 * Le token brut est envoyé à l'utilisateur, le hash est stocké en DB.
 * Même avec un accès direct à la DB, le hash seul est inutilisable.
 */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/** Validité d'un lien de confirmation d'e-mail : 72 heures (getTokenExpirationDate compte en minutes). */
export const EMAIL_CONFIRMATION_TTL_MINUTES = 72 * 60;

/**
 * Calcule la date d'expiration du token
 * @param minutes Nombre de minutes avant expiration (défaut: 15)
 * @returns Date d'expiration
 */
export function getTokenExpirationDate(minutes: number = 15): Date {
  return new Date(Date.now() + minutes * 60 * 1000);
}

/**
 * Vérifie si un token a expiré
 * @param expirationDate Date d'expiration du token
 * @returns true si le token a expiré, false sinon
 */
export function isTokenExpired(expirationDate: Date | null | undefined): boolean {
  if (!expirationDate) return true;
  return new Date() > new Date(expirationDate);
}

// ─── Refresh tokens ───────────────────────────────────────────────────────────
// Le token brut n'existe que chez le client (cookie httpOnly / stockage local). En base on ne
// garde que son empreinte : un accès en lecture à la base ne donne plus aucune session.

/** Préfixe des empreintes — distingue une empreinte d'un ancien token stocké en clair. */
const REFRESH_HASH_PREFIX = 'h1:';

/** Durée maximale d'inactivité : au-delà, il faut se reconnecter. */
export const REFRESH_TOKEN_MAX_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/** Un refresh token est toujours une simple chaîne hexadécimale (jamais un objet). */
export function isRefreshTokenFormat(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{16,128}$/i.test(value);
}

/** Empreinte stockée en base à la place du token. */
export function hashRefreshToken(rawToken: string): string {
  return REFRESH_HASH_PREFIX + crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function isHashedRefreshToken(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && stored.startsWith(REFRESH_HASH_PREFIX);
}

/**
 * Token suivant lors d'une rotation, dérivé du token présenté et d'un secret serveur.
 * Pourquoi dérivé plutôt qu'aléatoire : pendant la période de grâce (deux onglets qui
 * rafraîchissent en même temps), le serveur doit pouvoir REDONNER le token courant à celui
 * qui présente le précédent — sans l'avoir stocké en clair. Il le recalcule.
 * Sans le secret serveur, connaître un token ne permet pas de calculer le suivant.
 */
export function deriveNextRefreshToken(rawToken: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is required to rotate refresh tokens');
  return crypto.createHmac('sha256', secret).update(`refresh-rotation:${rawToken}`).digest('hex');
}
