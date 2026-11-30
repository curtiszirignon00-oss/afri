// Qui peut ouvrir les pages de valorisation : les abonnés et les administrateurs.
// Le serveur refait le même contrôle avant de servir une feuille de calcul.

/** Les paliers qui ouvrent la valorisation fondamentale. */
export const PREMIUM_TIERS = ['investisseur-plus', 'premium', 'pro', 'max'];

export function hasValuationAccess(
  profile: { subscriptionTier?: string | null; role?: string | null } | null | undefined
): boolean {
  if (!profile) return false;
  return profile.role === 'admin' || PREMIUM_TIERS.includes(profile.subscriptionTier ?? 'free');
}
