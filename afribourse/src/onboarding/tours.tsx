// src/onboarding/tours.tsx
// Contenu des guides de première visite, page par page.
// `journey` = l'utilisateur est à l'étape « choisir et acheter sa première action ».

import type { TourStep } from './PageTour';

export function marketsTour(journey: boolean): TourStep[] {
  return [
    {
      target: '[data-tour="markets-search"]',
      title: 'Trouve une action',
      body: 'Tape le nom d’une entreprise (Sonatel, Orange…) ou son code (SNTS) pour la retrouver tout de suite.',
    },
    {
      target: '[data-tour="markets-display"]',
      title: 'Choisis ton affichage',
      body: 'Tableau détaillé, cartes ou carte du marché : prends la vue qui te parle le plus.',
    },
    {
      target: '[data-tour="markets-filters"]',
      title: 'Filtre et compare',
      body: 'Hausses et baisses du jour, secteurs, filtres avancés (dividende, P/E…) et comparateur entre plusieurs actions.',
    },
    journey
      ? {
          target: '[data-tour="markets-list"]',
          title: 'À toi de choisir ta première action',
          body: 'Parcours la liste et clique sur l’entreprise qui t’intéresse : sa fiche s’ouvre, et c’est là que tu pourras l’acheter avec ton argent virtuel.',
        }
      : {
          target: '[data-tour="markets-list"]',
          title: 'Ouvre une fiche',
          body: 'Clique sur une action pour voir son graphique, ses chiffres clés et l’acheter en simulation.',
        },
  ];
}

export function stockTour(journey: boolean): TourStep[] {
  const chart: TourStep = {
    target: '[data-tour="stock-chart"]',
    title: 'Le graphique du cours',
    body: 'Change la période, ajoute des indicateurs ou trace tes propres repères.',
  };
  const sections: TourStep = {
    target: '[data-tour="stock-sections"]',
    title: 'Tout sur l’entreprise',
    body: 'Vue d’ensemble, analyse, fondamentaux (chiffre d’affaires, dividendes…) et actualités.',
  };
  if (journey) {
    return [
      chart,
      sections,
      {
        target: '[data-tour="stock-order"]',
        title: 'Achète-la !',
        body: 'Clique sur « Acheter / vendre », choisis une quantité puis valide. C’est de l’argent virtuel : aucun risque.',
      },
    ];
  }
  return [
    chart,
    sections,
    {
      target: '#nudge-watchlist-btn',
      title: 'Suis-la ou crée une alerte',
      body: 'Ajoute l’action à ta watchlist, ou sois prévenu quand le cours atteint le prix que tu vises.',
    },
    {
      target: '[data-tour="stock-simba"]',
      title: 'Pose tes questions à SIMBA',
      body: 'Un chiffre ou une notion pas clair ? L’analyste IA t’explique simplement.',
    },
    {
      target: '[data-tour="stock-order"]',
      title: 'Passe un ordre',
      body: 'Achète ou vends cette action en simulation, avec ton argent virtuel.',
    },
  ];
}

export const DASHBOARD_TOUR: TourStep[] = [
  {
    target: '#dash-overview',
    title: 'Ton portefeuille en un coup d’œil',
    body: 'Valeur totale, liquidités, valeur de tes actions et performance du jour comme depuis le début.',
  },
  {
    target: '#dash-positions',
    title: 'Tes positions',
    body: 'Les actions que tu détiens. Clique sur l’une d’elles pour voir sa fiche ou la vendre.',
  },
  {
    target: '#dash-evolution',
    title: 'L’évolution de ta valeur',
    body: 'Suis la courbe de ton portefeuille jour après jour.',
  },
  {
    target: '#dash-progress',
    title: 'Ta progression',
    body: 'XP, niveau, série de jours et badges : chaque module et chaque ordre te font avancer.',
  },
  {
    target: '[data-tour="dash-customize"]',
    title: 'Fais-le à ton goût',
    body: 'Choisis le style, la couleur et le fond de ton tableau de bord.',
  },
];

export const LEARN_TOUR: TourStep[] = [
  {
    target: '[data-tour="learn-resume"]',
    title: 'Reprends là où tu t’es arrêté',
    body: 'Ta progression dans le parcours et le prochain module à suivre.',
  },
  {
    target: '[data-tour="learn-modules"]',
    title: 'Les modules, du plus simple au plus avancé',
    body: 'Les premiers modules sont gratuits. Chacun se termine par un quiz ou par « Marquer comme terminé », et te rapporte de l’XP.',
  },
];

export const WATCHLIST_TOUR: TourStep[] = [
  {
    target: '[aria-label="Mes listes"]',
    title: 'Tes listes de suivi',
    body: 'Crée plusieurs listes (banques, dividendes, coups de cœur…) pour ranger les actions que tu surveilles.',
  },
  {
    target: '[aria-controls="wl-add-results"]',
    title: 'Ajoute une action',
    body: 'Tape un nom ou un code pour l’ajouter à la liste ouverte.',
  },
  {
    target: '[data-tour="wl-table"]',
    title: 'Tes actions et leurs alertes',
    body: 'Le menu de chaque ligne permet de créer une alerte de prix et d’ajouter une note ou ton prix d’entrée.',
  },
];
