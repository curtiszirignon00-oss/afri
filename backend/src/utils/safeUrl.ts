// Liens fournis par les utilisateurs (profil, réseaux sociaux…) : ils finissent dans un
// attribut href. Un lien « javascript:… » ou « data:… » exécuterait du code chez le visiteur
// qui clique. On n'accepte donc que http(s) ; tout autre schéma est retiré.

/** true si la valeur commence par un schéma (« xxx: ») autre que http/https. */
function hasUnsafeScheme(value: string): boolean {
  // Les navigateurs ignorent espaces et caractères de contrôle en tête et au milieu du schéma
  const compact = value.replace(/[\u0000- \u007f]/g, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (!scheme) return false; // pas de schéma (ex. « monsite.com/moi ») : inoffensif
  const name = scheme[1].toLowerCase();
  return name !== 'http' && name !== 'https';
}

/** Renvoie le lien s'il est sûr, sinon une chaîne vide. */
export function safeLink(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return '';
  return hasUnsafeScheme(trimmed) ? '' : trimmed;
}

/**
 * Nettoie l'objet (ou le tableau) de liens sociaux d'un profil : chaque valeur texte passe
 * par safeLink. La forme d'origine est conservée ; undefined/null sont rendus tels quels.
 */
export function sanitizeSocialLinks<T>(links: T): T {
  if (links === undefined || links === null) return links;
  if (typeof links === 'string') return safeLink(links) as unknown as T;
  if (Array.isArray(links)) return links.map((item) => sanitizeSocialLinks(item)) as unknown as T;
  if (typeof links === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(links as Record<string, unknown>)) {
      out[key] = typeof value === 'string' || (value !== null && typeof value === 'object') ? sanitizeSocialLinks(value) : value;
    }
    return out as T;
  }
  return links;
}
