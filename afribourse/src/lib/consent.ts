// src/lib/consent.ts — Choix du visiteur sur les cookies de mesure d'audience et de publicité
// (Google Analytics, Google Tag Manager, Pixel Meta + API Conversions, Amplitude).
//
// Règle : tant que le visiteur n'a pas accepté, aucun de ces outils n'est chargé et rien
// ne leur est envoyé. Les événements Amplitude émis avant le choix sont gardés en mémoire
// (jamais envoyés) : ils partent si le visiteur accepte pendant la visite, sont jetés s'il refuse.
// Les cookies indispensables (connexion, sécurité, préférences d'affichage) ne sont pas concernés.

export type ConsentValue = 'granted' | 'denied';

const KEY = 'afb_consent_v1';
/** Au-delà, on redemande (recommandation usuelle : 6 à 13 mois). */
const MAX_AGE_MS = 180 * 24 * 3600 * 1000;
export const CONSENT_EVENT = 'afb:consent';

let memory: ConsentValue | null = null; // si le stockage est bloqué (navigation privée, vieux mobiles)

export function getConsent(): ConsentValue | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const { value, at } = JSON.parse(raw) as { value?: string; at?: number };
      if ((value === 'granted' || value === 'denied') && typeof at === 'number' && Date.now() - at < MAX_AGE_MS) return value;
    }
  } catch { /* stockage indisponible ou valeur illisible */ }
  return memory;
}

/** Le visiteur a accepté : les outils de mesure peuvent tourner. */
export function trackingAllowed(): boolean {
  return getConsent() === 'granted';
}

/** Le visiteur a refusé : rien ne doit partir, même plus tard dans la visite. */
export function trackingRefused(): boolean {
  return getConsent() === 'denied';
}

export function setConsent(value: ConsentValue): void {
  const previous = getConsent();
  memory = value;
  try { localStorage.setItem(KEY, JSON.stringify({ value, at: Date.now() })); } catch { /* idem */ }
  window.dispatchEvent(new CustomEvent<{ value: ConsentValue; previous: ConsentValue | null }>(CONSENT_EVENT, { detail: { value, previous } }));
}

/** Rouvre le bandeau (lien « Gérer les cookies »). */
export const OPEN_CONSENT_EVENT = 'afb:consent:open';
export function openConsentSettings(): void {
  window.dispatchEvent(new Event(OPEN_CONSENT_EVENT));
}

/** Supprime les cookies et clés déposés par les outils de mesure (après un refus). */
export function clearTrackingStorage(): void {
  const names = document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(Boolean);
  const isTracker = (n: string) => /^(_ga|_gid|_gat|_gcl_|_fbp|_fbc|AMP_|amp_)/.test(n);
  const host = location.hostname;
  const parts = host.split('.');
  // Le cookie peut avoir été posé sur l'hôte ou sur un domaine parent (.africbourse.com)
  const domains = ['', ...parts.map((_, i) => '.' + parts.slice(i).join('.')).filter(d => d.split('.').length > 2)];
  for (const name of names.filter(isTracker)) {
    for (const d of domains) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? '; domain=' + d : ''}`;
    }
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && /^(AMP_|amp_|_fbp|_ga)/.test(k)) localStorage.removeItem(k);
    }
  } catch { /* idem */ }
}
