// src/lib/amplitudeClient.ts — Façade légère d'Amplitude.
// Le SDK (analytics + session replay, ~plusieurs centaines de ko) n'est plus dans le
// fichier de démarrage : il est chargé juste après le premier affichage. Les appels faits
// entre-temps sont mis en file et rejoués, avec leur heure réelle.

import { trackingAllowed, trackingRefused } from './consent';

type Sdk = typeof import('@amplitude/unified');

const API_KEY = '445eb89bf34759faaed0372e035fdbff';
const MAX_QUEUE = 200;

let sdk: Sdk | null = null;
let started = false;
let failed = false;
let retriesLeft = 2;
const queue: Array<(s: Sdk) => void> = [];

function run(fn: (s: Sdk) => void) {
  // Refus du visiteur : rien n'est envoyé ni gardé. Sans choix encore : mis en file, jamais envoyé
  // tant qu'il n'a pas accepté (le SDK n'est chargé qu'après accord, cf. lib/trackers.ts).
  if (trackingRefused()) { queue.length = 0; return; }
  if (sdk) {
    try { fn(sdk); } catch { /* le suivi ne doit jamais casser l'application */ }
  } else if (queue.length < MAX_QUEUE) {
    queue.push(fn);
    if (failed && retriesLeft > 0 && trackingAllowed()) { failed = false; retriesLeft -= 1; loadAmplitude(); }
  }
}

/** Charge et initialise le SDK (une seule fois). */
export function loadAmplitude() {
  if (started || !trackingAllowed()) return;
  started = true;
  import('@amplitude/unified')
    .then((m) => {
      m.initAll(API_KEY, {
        serverZone: 'EU',
        analytics: { autocapture: true },
        sessionReplay: { sampleRate: 1 },
      });
      sdk = m;
      queue.splice(0).forEach((fn) => { try { fn(m); } catch { /* idem */ } });
    })
    .catch(() => { started = false; failed = true; }); // bloqueur de pub / réseau : 2 nouvelles tentatives au fil des appels
}

/** Programme le chargement dès que le navigateur est disponible (au plus tard après 2 s). */
export function scheduleAmplitude() {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(loadAmplitude, { timeout: 2000 });
  else setTimeout(loadAmplitude, 1200);
}

export function track(eventName: string, props?: Record<string, unknown>) {
  const time = Date.now();
  run((s) => { s.track(eventName, props, { time }); });
}

export function setUserId(id: string | undefined) {
  run((s) => { s.setUserId(id); });
}

export function identifyUser(props: Record<string, string>) {
  run((s) => {
    const identify = new s.Identify();
    Object.keys(props).forEach((k) => identify.set(k, props[k]));
    s.identify(identify);
  });
}

export function reset() {
  run((s) => { s.reset(); });
}
