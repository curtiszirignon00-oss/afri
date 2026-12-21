// src/config/paymentOptions.ts
// Source unique des pays, opérateurs et petits utilitaires partagés par les écrans de paiement
// (cohorte, packs d'analyses, paiement en 3 fois, échéance par lien, lien de paiement).
// Avant, chaque écran recopiait ces listes : un pays ou un opérateur ajouté à un endroit
// manquait ailleurs.

export interface DialCode { code: string; flag: string; name: string }
export interface MobileOperator { id: string; label: string; dot: string }

/** Indicatifs pour le numéro WhatsApp (liste large : on prend l'inscription même si le paiement en ligne n'est pas disponible dans le pays). */
export const WHATSAPP_DIAL_CODES: DialCode[] = [
  { code: '+225', flag: '🇨🇮', name: "Côte d'Ivoire" },
  { code: '+221', flag: '🇸🇳', name: 'Sénégal' },
  { code: '+226', flag: '🇧🇫', name: 'Burkina Faso' },
  { code: '+223', flag: '🇲🇱', name: 'Mali' },
  { code: '+228', flag: '🇹🇬', name: 'Togo' },
  { code: '+229', flag: '🇧🇯', name: 'Bénin' },
  { code: '+227', flag: '🇳🇪', name: 'Niger' },
  { code: '+224', flag: '🇬🇳', name: 'Guinée' },
  { code: '+237', flag: '🇨🇲', name: 'Cameroun' },
  { code: '+233', flag: '🇬🇭', name: 'Ghana' },
  { code: '+234', flag: '🇳🇬', name: 'Nigéria' },
  { code: '+241', flag: '🇬🇦', name: 'Gabon' },
  { code: '+33',  flag: '🇫🇷', name: 'France' },
];

/** Pays proposés pour le numéro de paiement (Togo inclus : il bascule sur le contact manuel). */
export const PAYMENT_DIAL_CODES: DialCode[] = [
  { code: '+225', flag: '🇨🇮', name: "Côte d'Ivoire" },
  { code: '+221', flag: '🇸🇳', name: 'Sénégal' },
  { code: '+226', flag: '🇧🇫', name: 'Burkina Faso' },
  { code: '+223', flag: '🇲🇱', name: 'Mali' },
  { code: '+229', flag: '🇧🇯', name: 'Bénin' },
  { code: '+228', flag: '🇹🇬', name: 'Togo' },
  { code: '+237', flag: '🇨🇲', name: 'Cameroun' },
  { code: '+233', flag: '🇬🇭', name: 'Ghana' },
  { code: '+256', flag: '🇺🇬', name: 'Ouganda' },
  { code: '+250', flag: '🇷🇼', name: 'Rwanda' },
];

/**
 * Pays sans paiement en ligne → contact manuel.
 * Togo, Burkina Faso, Mali : aucun opérateur activé sur le compte PawaPay. Ghana, Ouganda, Rwanda : devise locale pas encore prise en charge
 * (le serveur n'encaisse qu'en francs CFA, XOF/XAF, et refuse les autres pays).
 */
export const OFFLINE_PAYMENT_CODES = ['+228', '+226', '+223', '+233', '+256', '+250'];

/** Titre de l'encart « contact manuel » pour le pays choisi. */
export function offlinePaymentTitle(dialCode: string): string {
  const c = PAYMENT_DIAL_CODES.find((d) => d.code === dialCode);
  return c ? `${c.flag} Paiement en ligne pas encore disponible — ${c.name}` : 'Paiement en ligne pas encore disponible dans ce pays';
}

/** Pays où le paiement en ligne fonctionne réellement (écrans sans parcours « contact manuel »). */
export const DIRECT_PAYMENT_DIAL_CODES: DialCode[] = PAYMENT_DIAL_CODES.filter(c => !OFFLINE_PAYMENT_CODES.includes(c.code));

/** Packs d'analyses : mêmes pays, sans l'Ouganda ni le Rwanda. */
export const ANALYSIS_PAYMENT_DIAL_CODES: DialCode[] = PAYMENT_DIAL_CODES.filter(c => c.code !== '+256' && c.code !== '+250');

export const MOBILE_OPERATORS: MobileOperator[] = [
  { id: 'wave',         label: 'Wave',         dot: '#1DC8FF' },
  { id: 'orange-money', label: 'Orange Money', dot: '#FF7900' },
  { id: 'mtn-momo',     label: 'MTN MoMo',     dot: '#FFCC00' },
  { id: 'moov-money',   label: 'Moov Money',   dot: '#0066B3' },
  { id: 'free-money',   label: 'Free Money',   dot: '#E4002B' },
];

/** Liens de paiement : le serveur ne gère pas Wave sur ce parcours. */
export const MOBILE_OPERATORS_WITHOUT_WAVE: MobileOperator[] = MOBILE_OPERATORS.filter(o => o.id !== 'wave');

export function formatXOF(n: number) {
  return n.toLocaleString('fr-FR') + ' XOF';
}

/** Coordonnées saisies sur une page d'offre, réutilisées au paiement pour éviter la ressaisie. */
export function readCohortLead(): { name?: string; email?: string; dialCode?: string; phone?: string } | null {
  try { return JSON.parse(localStorage.getItem('afb_cohort_lead') || 'null'); } catch { return null; }
}
