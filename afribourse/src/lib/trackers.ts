// src/lib/trackers.ts — Chargement des outils de mesure, uniquement après accord du visiteur.
// Auparavant, Google Analytics, Google Tag Manager et le Pixel Meta étaient inscrits en dur
// dans index.html et tournaient pour tout le monde.
import { CONSENT_EVENT, clearTrackingStorage, getConsent, type ConsentValue } from './consent';
import { scheduleAmplitude } from './amplitudeClient';
import { getPixelUserData, PIXEL_ID } from '../utils/metaPixel';

const GA_ID = 'G-3CH8QXGT0P';
const GTM_ID = 'GTM-T8WJDNRB';

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; push: unknown; loaded: boolean; version: string };

let loaded = false;

function addScript(src: string) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

function loadGoogle() {
  const w = window as unknown as { dataLayer: unknown[]; gtag: (...a: unknown[]) => void };
  w.dataLayer = w.dataLayer || [];
  // gtag doit pousser l'objet `arguments` lui-même (comportement attendu par gtag.js)
  // eslint-disable-next-line prefer-rest-params
  w.gtag = function gtag() { w.dataLayer.push(arguments); };
  w.gtag('js', new Date());
  w.gtag('config', GA_ID);
  addScript(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`);
  w.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  addScript(`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`);
}

function loadMetaPixel() {
  const w = window as unknown as { fbq?: Fbq; _fbq?: Fbq };
  if (!w.fbq) {
    const n = function (...args: unknown[]) {
      if (n.callMethod) n.callMethod(...args); else n.queue.push(args);
    } as Fbq;
    n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
    w.fbq = n;
    if (!w._fbq) w._fbq = n;
    addScript('https://connect.facebook.net/en_US/fbevents.js');
  }
  const user = getPixelUserData();
  if (user) w.fbq!('init', PIXEL_ID, user); else w.fbq!('init', PIXEL_ID);
  w.fbq!('track', 'PageView');
}

/** Charge Google, Meta et Amplitude (une seule fois par visite). */
export function loadTrackers(): void {
  if (loaded || getConsent() !== 'granted') return;
  loaded = true;
  try { loadGoogle(); } catch { /* le suivi ne doit jamais casser l'application */ }
  try { loadMetaPixel(); } catch { /* idem */ }
  scheduleAmplitude();
}

/** À appeler au démarrage : applique le choix enregistré et suit ses changements. */
export function initTrackers(): void {
  loadTrackers();
  window.addEventListener(CONSENT_EVENT, (e) => {
    const { value, previous } = (e as CustomEvent<{ value: ConsentValue; previous: ConsentValue | null }>).detail;
    if (value === 'granted') { loadTrackers(); return; }
    clearTrackingStorage();
    // Retrait d'un accord donné plus tôt : les scripts déjà chargés ne se déchargent pas,
    // on recharge la page pour repartir sans eux.
    if (previous === 'granted' || loaded) window.location.reload();
  });
}
