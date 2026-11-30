/**
 * Préférences de l'utilisateur pour les indicateurs, gardées dans ce navigateur :
 * réglages par indicateur, favoris, indicateurs affichés, traitement des séances sans échange.
 */
import { INDICATOR_BY_ID, type IndicatorParams } from './indicatorRegistry';

const SETTINGS_KEY = 'afb_chart_indicator_settings';
const FAVORITES_KEY = 'afb_chart_indicator_favorites';
const ACTIVE_KEY = 'afb_chart_indicators_active';
const SKIP_IDLE_KEY = 'afb_chart_skip_idle_sessions';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* stockage indisponible */ }
}

/** Identifiants valides : registre + repères qui ne sont pas des indicateurs calculés */
const EXTRA_IDS = new Set(['volume', 'dividends', 'results']);
const isKnown = (id: unknown): id is string => typeof id === 'string' && (EXTRA_IDS.has(id) || id in INDICATOR_BY_ID);

export type IndicatorSettings = Record<string, IndicatorParams>;

export function loadIndicatorSettings(): IndicatorSettings {
  const raw = read<unknown>(SETTINGS_KEY, {});
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(Object.entries(raw as IndicatorSettings).filter(([id, v]) => isKnown(id) && v && typeof v === 'object'));
}
export const saveIndicatorSettings = (s: IndicatorSettings) => write(SETTINGS_KEY, s);

export function loadFavorites(): string[] {
  const raw = read<unknown>(FAVORITES_KEY, []);
  return Array.isArray(raw) ? raw.filter(isKnown) : [];
}
export const saveFavorites = (ids: string[]) => write(FAVORITES_KEY, ids);

export function loadActiveIndicators(): string[] {
  const raw = read<unknown>(ACTIVE_KEY, []);
  return Array.isArray(raw) ? Array.from(new Set(raw.filter(isKnown))) : [];
}
export const saveActiveIndicators = (ids: string[]) => write(ACTIVE_KEY, ids);

/** Par défaut, les séances sans échange sont ignorées (réalité d'un marché peu liquide) */
export const loadSkipIdle = (): boolean => read<boolean>(SKIP_IDLE_KEY, true) !== false;
export const saveSkipIdle = (v: boolean) => write(SKIP_IDLE_KEY, v);
