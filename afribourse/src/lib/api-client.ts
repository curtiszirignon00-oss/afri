// src/lib/api-client.ts
import axios from 'axios';
import { fetchCsrfToken, getCsrfToken, invalidateCsrfToken, getAuthToken, setAuthToken, getRefreshToken, setRefreshToken } from '../config/api';
import { RateLimitError } from './errors';
import { asPlanRefusal, openUpgrade } from './planGate';

function get429RetryDelay(headers: Record<string, string> | undefined): number {
  const raw = headers?.['retry-after'];
  if (raw) {
    const parsed = parseInt(raw, 10);
    if (!isNaN(parsed)) return Math.min(parsed * 1000, 30_000);
  }
  return 2_000;
}

// ─────────────────────────────────────────────────────────────────────────────

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' },
});

const MUTATION_METHODS = ['post', 'put', 'patch', 'delete'];

// Intercepteur requête — CSRF + Authorization Bearer
apiClient.interceptors.request.use(async (config) => {
  if (config.method && MUTATION_METHODS.includes(config.method.toLowerCase())) {
    let token = getCsrfToken();
    if (!token) {
      await fetchCsrfToken();
      token = getCsrfToken();
    }
    if (token) config.headers['X-CSRF-Token'] = token;
  }

  const authToken = getAuthToken();
  if (authToken && !config.headers['Authorization']) {
    config.headers['Authorization'] = `Bearer ${authToken}`;
  }

  return config;
});

// Flag pour éviter les boucles infinies de refresh
let isRefreshing = false;
let refreshQueue: Array<{ resolve: (token: string) => void; reject: (err: any) => void }> = [];

// Exposé à AuthContext pour éviter la race condition entre refresh proactif et intercepteur
export const getIsAxiosRefreshing = () => isRefreshing;

function processRefreshQueue(newToken: string) {
  refreshQueue.forEach(({ resolve }) => resolve(newToken));
  refreshQueue = [];
}

function rejectRefreshQueue(err: any) {
  refreshQueue.forEach(({ reject }) => reject(err));
  refreshQueue = [];
}

// Intercepteur réponse — 401 (refresh token) + 403 (CSRF) + 429 (rate limit)
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const originalConfig = error.config;

    // ── Fonction réservée à une formule : fenêtre d'abonnement, inutile de réessayer ──
    const refusal = status === 403 ? asPlanRefusal(error.response?.data) : null;
    if (refusal) {
      if (MUTATION_METHODS.includes(originalConfig?.method?.toLowerCase() ?? '')) openUpgrade(refusal);
      return Promise.reject(error);
    }

    // ── CSRF expiré (403) — renouvelle et retente une fois ───────────────────
    if (status === 403 && !originalConfig?._csrfRetried) {
      const method = originalConfig?.method?.toLowerCase();
      if (method && MUTATION_METHODS.includes(method)) {
        originalConfig._csrfRetried = true;
        invalidateCsrfToken();
        await fetchCsrfToken();
        const newToken = getCsrfToken();
        if (newToken) originalConfig.headers['X-CSRF-Token'] = newToken;
        return apiClient.request(originalConfig);
      }
    }

    // ── Token expiré (401) — refresh automatique + file d'attente ────────────
    if (status === 401 && !originalConfig?._authRetried) {
      const isAuthRoute = originalConfig?.url?.includes('/login') ||
        originalConfig?.url?.includes('/refresh') ||
        originalConfig?.url?.includes('/logout');

      if (!isAuthRoute) {
        originalConfig._authRetried = true;

        if (isRefreshing) {
          return new Promise<string>((resolve, reject) => {
            refreshQueue.push({ resolve, reject });
          }).then((newToken) => {
            originalConfig.headers['Authorization'] = `Bearer ${newToken}`;
            return apiClient.request(originalConfig);
          });
        }

        isRefreshing = true;
        try {
          const storedRtk = getRefreshToken();
          const refreshResponse = await apiClient.post('/refresh', storedRtk ? { refreshToken: storedRtk } : {});
          const { token: newToken, refreshToken: newRtk } = refreshResponse.data;
          if (newToken) {
            setAuthToken(newToken);
            if (newRtk) setRefreshToken(newRtk);
            processRefreshQueue(newToken);
            originalConfig.headers['Authorization'] = `Bearer ${newToken}`;
          }
          return apiClient.request(originalConfig);
        } catch (refreshErr) {
          rejectRefreshQueue(refreshErr);
          setAuthToken(null);
          setRefreshToken(null);
          const PUBLIC_PATHS = ['/', '/markets', '/indices', '/stock', '/news', '/learn',
            '/glossary', '/about', '/contact', '/privacy', '/help', '/subscriptions', '/conditions-de-vente',
            '/community', '/communities', '/classement', '/login', '/signup',
            '/webinaires', '/webinaires-eco', '/webinaires-presentiel', '/pay',
            '/parcours', '/formation', '/echelonner', '/paiement', '/certificat',
            '/confirmer-inscription', '/renvoyer-confirmation', '/verifier-email',
            '/mot-de-passe-oublie', '/reinitialiser-mot-de-passe'];
          const currentPath = window.location.pathname;
          const isPublic = currentPath.startsWith('/webinaires') || currentPath.startsWith('/parcours')
            || PUBLIC_PATHS.some(p => currentPath === p || currentPath.startsWith(p + '/'));
          if (!isPublic) window.location.href = `/login?redirect=${encodeURIComponent(currentPath + window.location.search)}`;
        } finally {
          isRefreshing = false;
        }
      }
    }

    // ── Rate limit (429) ──────────────────────────────────────────────────────
    // GET : erreur silencieuse — React Query garde les données stale, l'user ne voit rien.
    // Mutations : 2 retries avec backoff plafonné à 30s.
    if (status === 429) {
      const isGet = !MUTATION_METHODS.includes(originalConfig?.method?.toLowerCase() ?? '');
      if (isGet) return Promise.reject(new RateLimitError(true));

      const retryCount: number = originalConfig?._rateLimitRetries ?? 0;
      if (retryCount < 2) {
        originalConfig._rateLimitRetries = retryCount + 1;
        const delay = get429RetryDelay(error.response?.headers);
        await new Promise(resolve => setTimeout(resolve, delay));
        return apiClient.request(originalConfig);
      }
      return Promise.reject(new RateLimitError(false));
    }

    return Promise.reject(error);
  }
);
