// Personnalisation du tableau de bord : style (classique / verre), couleur d'accent, image de fond.
// Préférence d'affichage propre à l'appareil : stockée dans le navigateur (localStorage).

import type { CSSProperties } from 'react';

export type DashboardStyle = 'classic' | 'glass';

export interface DashboardTheme {
  style: DashboardStyle;
  /** Couleur d'accent (hex) : bandeau « Vue d'ensemble », courbe, menu. */
  accent: string;
  /** Image de fond (data URL compressée ou URL https), ou null. */
  image: string | null;
}

export const DEFAULT_ACCENT = '#0B375C';
export const DEFAULT_THEME: DashboardTheme = { style: 'classic', accent: DEFAULT_ACCENT, image: null };

export const ACCENT_PRESETS: { name: string; value: string }[] = [
  { name: 'Bleu marine', value: '#0B375C' },
  { name: 'Orange AfriBourse', value: '#F48418' },
  { name: 'Nuit', value: '#111827' },
  { name: 'Forêt', value: '#14532D' },
  { name: 'Lagune', value: '#0F766E' },
  { name: 'Bordeaux', value: '#7F1D1D' },
  { name: 'Prune', value: '#4C1D95' },
  { name: 'Terre', value: '#7C2D12' },
];

const KEY = 'afb:dashboard:theme';
const HEX = /^#[0-9a-f]{6}$/i;

export function loadDashboardTheme(): DashboardTheme {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_THEME;
    const p = JSON.parse(raw) as Partial<DashboardTheme>;
    return {
      style: p.style === 'glass' ? 'glass' : 'classic',
      accent: typeof p.accent === 'string' && HEX.test(p.accent) ? p.accent : DEFAULT_ACCENT,
      image: typeof p.image === 'string' && (p.image.startsWith('data:image/') || p.image.startsWith('https://')) ? p.image : null,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

/** Renvoie false si le navigateur refuse (quota dépassé, stockage bloqué). */
export function saveDashboardTheme(theme: DashboardTheme): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(theme));
    return true;
  } catch {
    return false;
  }
}

// ── Couleurs ────────────────────────────────────────────────────────────────
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Luminance relative WCAG (0 = noir, 1 = blanc). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Vrai si un texte blanc est plus lisible qu'un texte sombre sur cette couleur. */
export const isDarkColor = (hex: string) => readableText(hex) === TEXT_LIGHT;

/** Mélange la couleur avec du noir (amount < 0) ou du blanc (amount > 0), amount ∈ [-1, 1]. */
export function shade(hex: string, amount: number): string {
  const target = amount < 0 ? 0 : 255;
  const t = Math.abs(amount);
  const [r, g, b] = rgb(hex).map(v => Math.round(v + (target - v) * t));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export const withAlpha = (hex: string, alpha: number) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

// ── Lisibilité garantie ─────────────────────────────────────────────────────
// Quelle que soit la couleur choisie, le texte posé dessus doit rester lisible :
// on choisit le texte (blanc ou bleu nuit) qui contraste le plus, puis on fonce
// ou éclaircit le fond jusqu'au seuil voulu. La teinte choisie est conservée.

export const TEXT_LIGHT = '#FFFFFF';
export const TEXT_DARK = '#061F36'; // navy-900

/** Rapport de contraste WCAG entre deux couleurs (1 à 21). */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Couleur de texte (blanc ou bleu nuit) la plus lisible sur ce fond. */
export const readableText = (bg: string) => (contrast(bg, TEXT_LIGHT) >= contrast(bg, TEXT_DARK) ? TEXT_LIGHT : TEXT_DARK);

/** Ajuste `color` (foncé ou éclairci) jusqu'à atteindre `min` de contraste avec `against`. */
export function ensureContrast(color: string, against: string, min: number): string {
  const towardDark = luminance(against) > 0.18; // s'éloigner de la couleur de référence
  let c = color;
  for (let i = 0; i < 24 && contrast(c, against) < min; i++) c = shade(c, towardDark ? -0.08 : 0.08);
  return c;
}

export interface Surface {
  /** Fond ajusté (même teinte que l'accent, contraste garanti). */
  bg: string;
  /** Second arrêt du dégradé, toujours plus éloigné du texte que `bg`. */
  end: string;
  /** Couleur du texte principal. */
  fg: string;
  /** Vrai si le texte est clair (fond sombre). */
  dark: boolean;
  /** Vrai si la couleur a dû être ajustée pour rester lisible. */
  adjusted: boolean;
}

/**
 * Surface lisible tirée de l'accent : contraste ≥ 7:1 avec le texte principal,
 * ce qui laisse les libellés secondaires (opacité 80 %) au-dessus de 4,5:1.
 */
export function accentSurface(accent: string): Surface {
  const fg = readableText(accent);
  const bg = ensureContrast(accent, fg, 7);
  const dark = fg === TEXT_LIGHT;
  return { bg, end: shade(bg, dark ? -0.3 : 0.15), fg, dark, adjusted: bg.toLowerCase() !== accent.toLowerCase() };
}

/** Couleur de trait (courbe, onglet actif) visible sur fond blanc : contraste ≥ 3:1. */
export const lineOnWhite = (color: string) => ensureContrast(color, '#FFFFFF', 3);

/**
 * Fond de page du mode verre : photo sous un voile sombre (≥ 65 %), sinon dégradés
 * tirés de l'accent mais toujours assombris. Le texte blanc posé directement sur la
 * page (titre, menu) garde ainsi au moins 5:1, même avec une photo très claire.
 */
export function glassBackground(theme: DashboardTheme): CSSProperties {
  if (theme.image) {
    return {
      backgroundImage: `linear-gradient(180deg, rgba(6,12,20,0.65), rgba(6,12,20,0.78)), url("${theme.image}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundAttachment: 'fixed',
    };
  }
  const a = theme.accent;
  return {
    background: [
      `radial-gradient(60rem 40rem at 10% -10%, ${withAlpha(shade(a, -0.2), 0.5)}, transparent 60%)`,
      `radial-gradient(50rem 35rem at 95% 15%, ${withAlpha('#F48418', 0.18)}, transparent 60%)`,
      `radial-gradient(55rem 40rem at 50% 110%, ${withAlpha(shade(a, -0.2), 0.4)}, transparent 60%)`,
      `linear-gradient(160deg, ${shade(a, -0.6)} 0%, ${shade(a, -0.8)} 45%, #0a0d14 100%)`,
    ].join(', '),
    backgroundAttachment: 'fixed',
  };
}

/** Réduit une image choisie par l'utilisateur (≤ 1920 px, JPEG) pour tenir dans le stockage du navigateur. */
export function compressImage(file: File, maxSide = 1920, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) { reject(new Error('Ce fichier n’est pas une image.')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      const ctx = canvas.getContext('2d');
      URL.revokeObjectURL(url);
      if (!ctx) { reject(new Error('Image illisible.')); return; }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
    img.src = url;
  });
}
