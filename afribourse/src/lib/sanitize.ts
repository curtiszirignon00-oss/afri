// src/lib/sanitize.ts
import DOMPurify from 'dompurify';

/**
 * Sanitize user-generated content to prevent XSS attacks
 * @param content - Raw content from user
 * @returns Sanitized safe content
 */
export function sanitizeContent(content: string): string {
    if (!content) return '';

    // Configure DOMPurify
    const config = {
        ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'a', 'p', 'br'],
        ALLOWED_ATTR: ['href', 'target', 'rel'],
        ALLOW_DATA_ATTR: false,
        SAFE_FOR_TEMPLATES: true,
    };

    return DOMPurify.sanitize(content, config);
}

/**
 * Sanitize content for plain text display (strips all HTML)
 * @param content - Raw content from user
 * @returns Plain text without HTML
 */
export function sanitizePlainText(content: string): string {
    if (!content) return '';

    return DOMPurify.sanitize(content, { ALLOWED_TAGS: [] });
}

/**
 * Lien externe saisi par un utilisateur (site web, réseaux sociaux) → valeur sûre pour un href.
 * Seuls http(s) sont acceptés : un lien « javascript:… » exécuterait du code au clic.
 * Un lien sans schéma (« monsite.com ») est complété en https://. Renvoie undefined sinon.
 */
export function safeExternalUrl(url: unknown): string | undefined {
    if (typeof url !== 'string') return undefined;
    const trimmed = url.trim();
    if (!trimmed) return undefined;
    // Les navigateurs ignorent espaces et caractères de contrôle dans le schéma
    const compact = trimmed.replace(/[\u0000-\u0020\u007f]/g, '');
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
    if (!scheme) return `https://${trimmed.replace(/^\/+/, '')}`;
    const name = scheme[1].toLowerCase();
    return name === 'http' || name === 'https' ? trimmed : undefined;
}

/**
 * Échappe le HTML d'un texte avant de l'insérer comme balisage.
 */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Check if content contains potentially dangerous elements
 * @param content - Content to check
 * @returns true if content seems unsafe
 */
export function isContentSuspicious(content: string): boolean {
    if (!content) return false;

    const suspiciousPatterns = [
        /<script/i,
        /javascript:/i,
        /on\w+\s*=/i, // Event handlers
        /<iframe/i,
        /<object/i,
        /<embed/i,
    ];

    return suspiciousPatterns.some(pattern => pattern.test(content));
}
