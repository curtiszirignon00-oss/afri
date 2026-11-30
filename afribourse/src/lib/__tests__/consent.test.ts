import { describe, it, expect, vi, beforeEach } from 'vitest';

// Environnement « node » : on fournit le strict nécessaire (stockage, événements, cookies).
const store = new Map<string, string>();
const target = new EventTarget();
let cookieJar: string[] = [];
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
  window: { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target) },
  location: { hostname: 'www.africbourse.com' },
  document: {
    get cookie() { return cookieJar.join('; '); },
    set cookie(v: string) {
      const name = v.split('=')[0];
      if (/expires=Thu, 01 Jan 1970/.test(v)) cookieJar = cookieJar.filter(c => !c.startsWith(name + '='));
      else cookieJar.push(v.split(';')[0]);
    },
  },
});

const tracked: string[] = [];
vi.mock('@amplitude/unified', () => ({
  initAll: () => {},
  track: (name: string) => { tracked.push(name); },
  setUserId: () => {},
  reset: () => {},
  Identify: class {},
  identify: () => {},
}));

beforeEach(() => { store.clear(); vi.resetModules(); tracked.length = 0; });

describe('consentement cookies', () => {
  it('sans choix ou après un choix trop ancien, rien n’est autorisé', async () => {
    const c = await import('../consent');
    expect(c.getConsent()).toBeNull();
    expect(c.trackingAllowed()).toBe(false);
    store.set('afb_consent_v1', JSON.stringify({ value: 'granted', at: Date.now() - 200 * 24 * 3600 * 1000 }));
    expect(c.getConsent()).toBeNull();
  });

  it('enregistre le choix et prévient l’application', async () => {
    const c = await import('../consent');
    const seen: unknown[] = [];
    window.addEventListener(c.CONSENT_EVENT, (e) => seen.push((e as CustomEvent).detail));
    c.setConsent('granted');
    c.setConsent('denied');
    expect(c.trackingRefused()).toBe(true);
    expect(seen).toEqual([{ value: 'granted', previous: null }, { value: 'denied', previous: 'granted' }]);
  });

  it('efface les cookies des outils de mesure, pas les autres', async () => {
    const c = await import('../consent');
    cookieJar = ['_ga=1', '_ga_ABC=2', '_fbp=3', 'AMP_x=4', 'session=ok'];
    c.clearTrackingStorage();
    expect(cookieJar).toEqual(['session=ok']);
  });
});

describe('Amplitude suit le choix du visiteur', () => {
  it('ne charge rien sans accord ; rejoue la file quand le visiteur accepte', async () => {
    const amp = await import('../amplitudeClient');
    const c = await import('../consent');
    amp.track('Avant choix');
    amp.loadAmplitude();
    await new Promise(r => setTimeout(r, 0));
    expect(tracked).toEqual([]);
    c.setConsent('granted');
    amp.loadAmplitude();
    await vi.waitFor(() => expect(tracked).toEqual(['Avant choix']));
    amp.track('Après accord');
    expect(tracked).toEqual(['Avant choix', 'Après accord']);
  });

  it('après un refus, les événements sont jetés et le SDK jamais chargé', async () => {
    const amp = await import('../amplitudeClient');
    const c = await import('../consent');
    amp.track('Avant choix');
    c.setConsent('denied');
    amp.track('Après refus');
    amp.loadAmplitude();
    await new Promise(r => setTimeout(r, 10));
    expect(tracked).toEqual([]);
  });
});
