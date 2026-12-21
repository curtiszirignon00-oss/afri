// backend/src/services/og-image.service.ts
// Génère des images PNG Open Graph (1200×630) via SVG → sharp.
// Charte AfriBourse : bleu marine #0B375C, orange #F48418 ; vert/rouge réservés à la hausse/baisse.
// Aucune émoji (mal rendues par librsvg) : icônes vectorielles lucide via ogIcon().

import sharp from 'sharp';
import { ogIcon } from './og-icons';

const W = 1200;
const H = 630;

const NAVY = '#0B375C';
const NAVY_DEEP = '#061F36';
const NAVY_CARD = '#082B49';
const NAVY_LINE = '#184A75';
const ORANGE = '#F48418';
const ORANGE_LIGHT = '#F8AA56';
const MUTED = '#ADC4DC';
const MUTED_2 = '#7FA1C4';
const UP = '#22C55E';
const DOWN = '#EF4444';
const FONT = 'Arial, Helvetica, sans-serif';

function formatPrice(price: number): string {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(price);
}

/** Rareté rendue par l'intensité de l'orange (plus d'arc-en-ciel). */
function rarityColor(rarity: string): string {
  switch (rarity) {
    case 'legendary': return ORANGE;
    case 'epic':      return ORANGE_LIGHT;
    case 'rare':      return '#FBC98E';
    default:          return MUTED;
  }
}

function rarityLabel(rarity: string): string {
  switch (rarity) {
    case 'legendary': return 'Légendaire';
    case 'epic':      return 'Épique';
    case 'rare':      return 'Rare';
    default:          return 'Commun';
  }
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** Triangle hausse/baisse vectoriel (remplace ▲ ▼). */
function trendTriangle(x: number, y: number, size: number, up: boolean, color: string): string {
  const h = size * 0.86;
  return up
    ? `<path d="M${x} ${y + h} L${x + size / 2} ${y} L${x + size} ${y + h} Z" fill="${color}"/>`
    : `<path d="M${x} ${y} L${x + size} ${y} L${x + size / 2} ${y + h} Z" fill="${color}"/>`;
}

/** Fond commun : dégradé bleu marine + anneaux orange décoratifs + filet orange à gauche. */
function background(w = W, h = H): string {
  return `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%"   stop-color="${NAVY}"/>
      <stop offset="100%" stop-color="${NAVY_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <circle cx="${w - 60}" cy="-40" r="230" fill="none" stroke="${ORANGE}" stroke-width="34" opacity="0.10"/>
  <circle cx="${w - 60}" cy="-40" r="150" fill="none" stroke="${ORANGE}" stroke-width="2" opacity="0.25"/>
  <rect x="0" y="0" width="8" height="${h}" fill="${ORANGE}"/>`;
}

/** En-tête : logotype + étiquette de rubrique à droite (avec icône). */
function header(tag: string, iconKey: string): string {
  const t = xmlEscape(tag);
  const pillW = Math.max(150, t.length * 11 + 78);
  const px = W - 44 - pillW;
  return `
  <text x="52" y="66" font-family="${FONT}" font-size="34" font-weight="800" fill="${ORANGE}">Afri<tspan fill="#FFFFFF">Bourse</tspan></text>
  <rect x="${px}" y="34" width="${pillW}" height="44" rx="22" fill="${NAVY_CARD}" stroke="${NAVY_LINE}"/>
  ${ogIcon(iconKey, px + 28, 56, 22, ORANGE)}
  <text x="${px + 48}" y="63" font-family="${FONT}" font-size="19" font-weight="700" fill="#FFFFFF">${t}</text>`;
}

/** Pied : URL + accroche. */
function footer(left: string, right = 'Bourse Régionale des Valeurs Mobilières'): string {
  return `
  <rect x="0" y="${H - 64}" width="${W}" height="64" fill="${NAVY_DEEP}" opacity="0.75"/>
  <text x="52" y="${H - 24}" font-family="${FONT}" font-size="21" font-weight="700" fill="${ORANGE_LIGHT}">africbourse.com<tspan font-weight="400" fill="${MUTED_2}" dx="8">— ${xmlEscape(left)}</tspan></text>
  <text x="${W - 44}" y="${H - 24}" font-family="${FONT}" font-size="18" fill="${MUTED_2}" text-anchor="end">${xmlEscape(right)}</text>`;
}

/** Pastille de variation colorée (hausse verte, baisse rouge). */
function changePill(x: number, y: number, pct: number): string {
  const up = pct >= 0;
  const color = up ? UP : DOWN;
  const label = `${up ? '+' : ''}${pct.toFixed(2)} %`;
  const w = label.length * 19 + 74;
  return `
  <rect x="${x}" y="${y}" width="${w}" height="58" rx="12" fill="${color}" opacity="0.16"/>
  ${trendTriangle(x + 22, y + 20, 20, up, color)}
  <text x="${x + 56}" y="${y + 40}" font-family="${FONT}" font-size="32" font-weight="800" fill="${color}">${label}</text>`;
}

// ─── Stock card ──────────────────────────────────────────────────────────────

export interface StockOGData {
  symbol: string;
  companyName: string;
  currentPrice: number;
  dailyChangePercent: number;
  sector?: string | null;
}

export function buildStockSVG(data: StockOGData): string {
  const priceStr  = formatPrice(data.currentPrice);
  const sectorStr = xmlEscape((data.sector ?? 'BRVM').toUpperCase());
  const nameStr   = xmlEscape(truncate(data.companyName, 48));
  const symbolStr = xmlEscape(data.symbol);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  ${background()}
  ${header('Action BRVM', 'trending-up')}

  <text x="52" y="168" font-family="${FONT}" font-size="20" font-weight="700" fill="${ORANGE}" letter-spacing="3">${sectorStr}</text>
  <text x="48" y="262" font-family="${FONT}" font-size="104" font-weight="800" fill="#FFFFFF" letter-spacing="-2">${symbolStr}</text>
  <text x="52" y="316" font-family="${FONT}" font-size="30" fill="${MUTED}">${nameStr}</text>

  <rect x="52" y="352" width="${W - 104}" height="2" fill="${NAVY_LINE}"/>

  <text x="52" y="446" font-family="${FONT}" font-size="76" font-weight="800" fill="#FFFFFF">${priceStr}<tspan font-size="30" font-weight="400" fill="${MUTED_2}" dx="12">FCFA</tspan></text>
  ${changePill(52, 472, data.dailyChangePercent)}

  ${footer('Investissez sur la BRVM', 'Données BRVM en temps réel')}
</svg>`;
}

// ─── Badge / Achievement card ─────────────────────────────────────────────────

export interface BadgeOGData {
  name: string;
  description: string;
  icon: string;
  rarity: string;
  xpReward: number;
  category: string;
}

export function buildBadgeSVG(data: BadgeOGData): string {
  const color = rarityColor(data.rarity);
  const label = rarityLabel(data.rarity).toUpperCase();
  const name  = xmlEscape(truncate(data.name, 34));
  const desc  = xmlEscape(truncate(data.description, 72));
  const cx = W / 2;
  const xpLabel = `+${data.xpReward} XP`;
  const xpW = xpLabel.length * 17 + 76;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  ${background()}
  ${header('Badge débloqué', 'award')}

  <!-- Médaillon -->
  <circle cx="${cx}" cy="226" r="98" fill="${NAVY_CARD}" stroke="${color}" stroke-width="6"/>
  <circle cx="${cx}" cy="226" r="80" fill="${color}" opacity="0.14"/>
  ${ogIcon(data.icon, cx, 226, 96, color, 1.75)}

  <text x="${cx}" y="364" font-family="${FONT}" font-size="18" font-weight="700" fill="${color}" text-anchor="middle" letter-spacing="4">${label}</text>
  <text x="${cx}" y="420" font-family="${FONT}" font-size="50" font-weight="800" fill="#FFFFFF" text-anchor="middle">${name}</text>
  <text x="${cx}" y="464" font-family="${FONT}" font-size="25" fill="${MUTED}" text-anchor="middle">${desc}</text>

  ${data.xpReward > 0 ? `
  <rect x="${cx - xpW / 2}" y="488" width="${xpW}" height="50" rx="25" fill="${ORANGE}"/>
  ${ogIcon('zap', cx - xpW / 2 + 32, 513, 24, NAVY_DEEP, 2.25)}
  <text x="${cx - xpW / 2 + 54}" y="522" font-family="${FONT}" font-size="26" font-weight="800" fill="${NAVY_DEEP}">${xpLabel}</text>` : ''}

  ${footer('Académie AfriBourse', 'Rejoins-nous et débloque tes badges')}
</svg>`;
}

// ─── Portfolio card ───────────────────────────────────────────────────────────

export interface PortfolioOGData {
  displayName: string;
  totalValue: number;
  gainLossPercent: number;
  period?: string;
}

export function buildPortfolioSVG(data: PortfolioOGData): string {
  const valueStr = formatPrice(data.totalValue);
  const name     = xmlEscape(truncate(data.displayName, 40));
  const period   = xmlEscape(data.period ?? 'Portefeuille virtuel');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  ${background()}
  ${header('Portefeuille', 'wallet')}

  <text x="52" y="168" font-family="${FONT}" font-size="20" font-weight="700" fill="${ORANGE}" letter-spacing="3">${period.toUpperCase()}</text>
  <text x="52" y="222" font-family="${FONT}" font-size="40" font-weight="800" fill="#FFFFFF">${name}</text>

  <rect x="52" y="256" width="${W - 104}" height="2" fill="${NAVY_LINE}"/>

  <text x="52" y="314" font-family="${FONT}" font-size="22" fill="${MUTED_2}">Valeur du portefeuille</text>
  <text x="48" y="410" font-family="${FONT}" font-size="92" font-weight="800" fill="#FFFFFF">${valueStr}<tspan font-size="32" font-weight="400" fill="${MUTED_2}" dx="12">FCFA</tspan></text>
  ${changePill(52, 444, data.gainLossPercent)}

  ${footer("Simulateur d'investissement BRVM", 'Portefeuille virtuel — simulation pédagogique')}
</svg>`;
}

// ─── Page statique card ───────────────────────────────────────────────────────

export interface PageOGData {
  title:       string;
  subtitle:    string;
  category:    string;
  /** Clé d'icône OG_ICONS (lucide) — ou émoji historique, converti automatiquement */
  icon:        string;
  /** Conservé pour compatibilité ; la charte impose l'orange */
  accentColor: string;
  features:    string[];
}

export const PAGE_CONFIGS: Record<string, PageOGData> = {
  home: {
    title: 'AfriBourse',
    subtitle: "Investissez sur la BRVM, la Bourse d'Afrique de l'Ouest",
    category: 'Plateforme BRVM',
    icon: 'earth',
    accentColor: ORANGE,
    features: ['Simulateur de portefeuille 100 % gratuit', 'Cours BRVM en temps réel', 'Formations & certifications'],
  },
  markets: {
    title: 'Marchés BRVM',
    subtitle: 'Cours des actions en temps réel',
    category: 'Marchés',
    icon: 'trending-up',
    accentColor: ORANGE,
    features: ['Toutes les actions cotées sur la BRVM', 'Filtres sectoriels & carte de marché', 'Comparaison de valeurs côte à côte'],
  },
  indices: {
    title: 'Indices BRVM',
    subtitle: 'BRVM Composite & BRVM 10 en temps réel',
    category: 'Indices',
    icon: 'bar-chart-3',
    accentColor: ORANGE,
    features: ['BRVM Composite & BRVM 10', 'Graphiques historiques interactifs', 'Performance du marché UEMOA'],
  },
  news: {
    title: 'Actualités financières',
    subtitle: "L'essentiel de l'information boursière UEMOA",
    category: 'Actualités',
    icon: 'newspaper',
    accentColor: ORANGE,
    features: ['Analyses de marché BRVM', 'Résultats & dividendes des entreprises', "Macroéconomie Afrique de l'Ouest"],
  },
  learn: {
    title: 'Formation BRVM',
    subtitle: '9 modules gratuits · Quiz · Certificat',
    category: 'Formation',
    icon: 'graduation-cap',
    accentColor: ORANGE,
    features: ['9 modules gratuits, de la première action au premier ordre', 'Un quiz corrigé par module', 'Certificat à la clé'],
  },
  glossary: {
    title: "Glossaire de l'investisseur",
    subtitle: 'Termes financiers BRVM expliqués simplement',
    category: 'Glossaire',
    icon: 'book-open',
    accentColor: ORANGE,
    features: ['Les termes essentiels de la BRVM', 'Définitions claires avec exemples', 'Action, dividende, SGI et plus'],
  },
  about: {
    title: "À propos d'AfriBourse",
    subtitle: "Démocratiser l'investissement en Afrique",
    category: 'À propos',
    icon: 'handshake',
    accentColor: ORANGE,
    features: ['Plateforme éducative 100 % africaine', 'Mission : éducation financière UEMOA', 'Communauté de +2 000 investisseurs'],
  },
  contact: {
    title: 'Contactez-nous',
    subtitle: 'Notre équipe vous répond sous 24 h',
    category: 'Support',
    icon: 'message-circle',
    accentColor: ORANGE,
    features: ['Support par e-mail & formulaire', 'Questions sur la BRVM bienvenues', 'Partenariats & presse'],
  },
  help: {
    title: "Centre d'aide",
    subtitle: 'FAQ & support AfriBourse',
    category: 'Aide',
    icon: 'life-buoy',
    accentColor: ORANGE,
    features: ['FAQ simulateur de portefeuille', 'Guide débutant BRVM', 'Horaires de cotation & règles'],
  },
  formation: {
    title: 'Formation Premium',
    subtitle: 'Modules avancés · Analyse technique & fondamentale',
    category: 'Premium',
    icon: 'crown',
    accentColor: ORANGE,
    features: ['Analyse technique avancée BRVM', 'Stratégies de portefeuille', 'Accès illimité aux ressources'],
  },
  community: {
    title: 'Communauté AfriBourse',
    subtitle: 'Investisseurs BRVM passionnés',
    category: 'Communauté',
    icon: 'users',
    accentColor: ORANGE,
    features: ['Partagez vos analyses BRVM', 'Échangez avec des experts', 'Discussions en temps réel'],
  },
  communities: {
    title: 'Communautés',
    subtitle: 'Groupes thématiques par secteur BRVM',
    category: 'Groupes',
    icon: 'building-2',
    accentColor: ORANGE,
    features: ['Banques, télécoms, dividendes…', 'Rejoignez ou créez un groupe', 'Filtres par secteur BRVM'],
  },
  classement: {
    title: 'Classement',
    subtitle: 'Top investisseurs de la semaine',
    category: 'Classement',
    icon: 'trophy',
    accentColor: ORANGE,
    features: ['Performance hebdomadaire du portefeuille', 'Compétition entre investisseurs', 'Basé sur les cours réels de la BRVM'],
  },
  'essai-gratuit': {
    title: 'Essai gratuit Premium',
    subtitle: 'Accès à toutes les fonctionnalités',
    category: 'Offre',
    icon: 'gift',
    accentColor: ORANGE,
    features: ['Modules avancés débloqués', 'Données et analyses complètes', 'Sans carte bancaire'],
  },
};

export function buildPageSVG(data: PageOGData): string {
  const titleEsc    = xmlEscape(truncate(data.title, 30));
  const subtitleEsc = xmlEscape(truncate(data.subtitle, 58));

  const featuresXml = data.features.slice(0, 3).map((f, i) => {
    const y = 410 + i * 50;
    return `
  <rect x="52" y="${y - 17}" width="18" height="18" rx="5" fill="${ORANGE}"/>
  <text x="86" y="${y}" font-family="${FONT}" font-size="25" fill="${MUTED}">${xmlEscape(truncate(f, 44))}</text>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
  ${background()}
  ${header(data.category, data.icon)}

  <!-- Médaillon à droite -->
  <circle cx="960" cy="330" r="170" fill="${NAVY_CARD}" stroke="${NAVY_LINE}" stroke-width="2"/>
  <circle cx="960" cy="330" r="128" fill="${ORANGE}"/>
  ${ogIcon(data.icon, 960, 330, 132, NAVY_DEEP, 1.75)}

  <text x="52" y="236" font-family="${FONT}" font-size="64" font-weight="800" fill="#FFFFFF" letter-spacing="-1">${titleEsc}</text>
  <text x="52" y="290" font-family="${FONT}" font-size="27" fill="${MUTED}">${subtitleEsc}</text>
  <rect x="52" y="330" width="96" height="5" rx="2.5" fill="${ORANGE}"/>

  ${featuresXml}

  ${footer('Investissez sur la BRVM')}
</svg>`;
}

// ─── Carte Passeport Investisseur (ADN) — format carré social ─────────────────

/** Label court de l'ADN par clé de profil (6 archétypes brandés + 4 legacy). */
const DNA_LABELS: Record<string, string> = {
  chasseur_dividendes: 'Chasseur de Dividendes',
  analyste_valeur: 'Analyste Valeur',
  explorateur_croissance: 'Explorateur Croissance',
  stratege_defensif: 'Stratège Défensif',
  batisseur_long_terme: 'Bâtisseur Long Terme',
  opportuniste_controle: 'Opportuniste Contrôlé',
  // Legacy KYC
  prudent: 'Investisseur Prudent',
  equilibre: 'Investisseur Équilibré',
  dynamique: 'Investisseur Dynamique',
  offensif: 'Investisseur Offensif',
};

export function dnaLabelFromType(profileType?: string | null): string {
  if (!profileType) return 'Investisseur BRVM';
  return DNA_LABELS[profileType] ?? 'Investisseur BRVM';
}

export interface ProfileOGData {
  displayName: string;
  username: string;
  dnaType?: string | null;
  level: number;
  percentile?: number | null;   // "Top X%"
  badgesCount: number;
  coursePercent?: number | null; // % du parcours BRVM
  /** true si une métrique de performance est affichée → mention conformité */
  showsPerformance?: boolean;
  /** 1080×1080 (carré) ou 1080×1920 (story) */
  format?: 'square' | 'story';
}

export function buildProfileSVG(data: ProfileOGData): string {
  const PW = 1080;
  const PH = data.format === 'story' ? 1920 : 1080;
  const cx = PW / 2;

  const initials = (data.displayName || 'AB')
    .split(' ').map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  const dna = xmlEscape(dnaLabelFromType(data.dnaType));
  const name = xmlEscape(truncate(data.displayName || 'Investisseur', 26));
  const handle = xmlEscape('@' + (data.username || 'investisseur'));
  const topStr = data.percentile != null ? `Top ${Math.max(1, Math.round(data.percentile))} %` : '—';
  const courseStr = data.coursePercent != null ? `${Math.round(data.coursePercent)} %` : '—';

  // Bloc statistiques (4 colonnes, icône + valeur + libellé)
  const stats = [
    { label: 'Niveau', value: String(data.level), icon: 'star' },
    { label: 'Classement', value: topStr, icon: 'trophy' },
    { label: 'Badges', value: String(data.badgesCount), icon: 'award' },
    { label: 'Parcours', value: courseStr, icon: 'graduation-cap' },
  ];
  const statW = 220;
  const gap = 24;
  const totalW = stats.length * statW + (stats.length - 1) * gap;
  const startX = cx - totalW / 2;
  const statsY = data.format === 'story' ? 1180 : 720;

  const statsXml = stats.map((s, i) => {
    const x = startX + i * (statW + gap);
    return `
    <g>
      <rect x="${x}" y="${statsY}" width="${statW}" height="176" rx="22" fill="${NAVY_CARD}" stroke="${NAVY_LINE}" stroke-width="2"/>
      ${ogIcon(s.icon, x + statW / 2, statsY + 40, 30, ORANGE)}
      <text x="${x + statW / 2}" y="${statsY + 112}" font-family="${FONT}" font-size="${s.value.length > 6 ? 38 : 48}" font-weight="bold" fill="#FFFFFF" text-anchor="middle">${xmlEscape(s.value)}</text>
      <text x="${x + statW / 2}" y="${statsY + 150}" font-family="${FONT}" font-size="24" fill="${MUTED_2}" text-anchor="middle">${s.label}</text>
    </g>`;
  }).join('');

  const avatarY = data.format === 'story' ? 520 : 316;
  const nameY = avatarY + 190;
  const footerY = PH - 80;
  const complianceY = footerY - 56;
  const pillW = Math.max(520, dna.length * 22 + 160);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}" xmlns="http://www.w3.org/2000/svg">
  ${background(PW, PH)}

  <!-- Marque -->
  <text x="${cx}" y="124" font-family="${FONT}" font-size="44" font-weight="800" fill="${ORANGE}" text-anchor="middle">Afri<tspan fill="#FFFFFF">Bourse</tspan></text>
  <text x="${cx}" y="166" font-family="${FONT}" font-size="22" font-weight="700" fill="${MUTED}" text-anchor="middle" letter-spacing="6">PASSEPORT INVESTISSEUR</text>

  <!-- Avatar -->
  <circle cx="${cx}" cy="${avatarY}" r="112" fill="${NAVY_CARD}" stroke="${ORANGE}" stroke-width="8"/>
  <text x="${cx}" y="${avatarY + 34}" font-family="${FONT}" font-size="92" font-weight="bold" fill="#FFFFFF" text-anchor="middle">${xmlEscape(initials)}</text>

  <!-- Nom + identifiant -->
  <text x="${cx}" y="${nameY}" font-family="${FONT}" font-size="62" font-weight="bold" fill="#FFFFFF" text-anchor="middle">${name}</text>
  <text x="${cx}" y="${nameY + 50}" font-family="${FONT}" font-size="32" fill="${MUTED_2}" text-anchor="middle">${handle}</text>

  <!-- ADN -->
  <rect x="${cx - pillW / 2}" y="${nameY + 88}" width="${pillW}" height="84" rx="42" fill="${ORANGE}"/>
  ${ogIcon('fingerprint', cx - pillW / 2 + 52, nameY + 130, 36, NAVY_DEEP, 2.25)}
  <text x="${cx + 18}" y="${nameY + 143}" font-family="${FONT}" font-size="36" font-weight="bold" fill="${NAVY_DEEP}" text-anchor="middle">ADN : ${dna}</text>

  <!-- Statistiques -->
  ${statsXml}

  ${data.showsPerformance ? `<text x="${cx}" y="${complianceY}" font-family="${FONT}" font-size="22" fill="${MUTED_2}" text-anchor="middle">Portefeuille virtuel — simulation pédagogique</text>` : ''}

  <!-- URL -->
  <text x="${cx}" y="${footerY}" font-family="${FONT}" font-size="30" font-weight="bold" fill="${ORANGE_LIGHT}" text-anchor="middle">africbourse.com/u/${xmlEscape(data.username || '')}</text>
</svg>`;
}

// ─── SVG → PNG via sharp ──────────────────────────────────────────────────────

export async function svgToPng(svgString: string): Promise<Buffer> {
  const input = Buffer.from(svgString, 'utf-8');
  return sharp(input)
    .png({ compressionLevel: 6 })
    .toBuffer();
}
