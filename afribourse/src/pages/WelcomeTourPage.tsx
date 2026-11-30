// src/pages/WelcomeTourPage.tsx
// Présentation de la plateforme après le questionnaire d'inscription (/bienvenue).
// Douce : « Passer » à chaque écran mène directement au premier achat guidé sur /markets,
// et « Explorer sans guide » arrête le parcours de démarrage.

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BarChart3, BookOpen, Bot, LineChart, Star, Sparkles, ShoppingCart, GraduationCap, Briefcase, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import { analytics } from '../services/analytics';

interface Slide {
  icon: ComponentType<{ className?: string }>;
  kicker: string;
  title: string;
  body: string;
  points: string[];
}

const SLIDES: Slide[] = [
  {
    icon: BarChart3,
    kicker: 'Marchés',
    title: 'Suis toutes les actions de la BRVM',
    body: 'Cours de la dernière séance, variations, secteurs et carte du marché en un coup d’œil.',
    points: ['Recherche et filtres par secteur', 'Fiche détaillée de chaque entreprise', 'Comparateur entre plusieurs actions'],
  },
  {
    icon: LineChart,
    kicker: 'Simulateur',
    title: 'Investis 1 000 000 FCFA virtuels',
    body: 'Achète et vends de vraies actions BRVM avec de l’argent fictif : tu apprends sans aucun risque.',
    points: ['Ton portefeuille suit les vrais cours', 'Historique de tes performances', 'Challenge entre investisseurs'],
  },
  {
    icon: Briefcase,
    kicker: 'Portefeuille réel',
    title: 'Suis aussi ton vrai portefeuille BRVM',
    body: 'Tu investis déjà avec une SGI ? Ajoute tes vraies positions pour suivre leur valeur et ta performance au même endroit.',
    points: ['Import du relevé de ta SGI : PDF, photo, CSV ou Excel', 'Ou saisie directe de quelques lignes', 'Performance et répartition par secteur'],
  },
  {
    icon: BookOpen,
    kicker: 'Académie',
    title: 'Apprends la bourse pas à pas',
    body: 'Des modules courts, du tout premier pas jusqu’à l’analyse d’une entreprise.',
    points: ['Modules gratuits pour démarrer', 'Quiz pour valider tes acquis', 'XP, badges et progression'],
  },
  {
    icon: Bot,
    kicker: 'SIMBA',
    title: 'Un assistant IA qui répond à tes questions',
    body: 'Sur une fiche action ou pendant un module, demande à SIMBA d’expliquer un chiffre ou une notion.',
    points: ['Analyse d’une action en langage simple', 'Explications pendant l’apprentissage'],
  },
  {
    icon: Users,
    kicker: 'Communauté',
    title: 'Échange avec d’autres investisseurs',
    body: 'Partage tes analyses, pose tes questions et apprends de ceux qui investissent déjà sur la BRVM.',
    points: ['Publications et discussions sur la BRVM', 'Communautés à rejoindre selon tes centres d’intérêt', 'Suis les investisseurs qui t’inspirent'],
  },
  {
    icon: Star,
    kicker: 'Suivi',
    title: 'Garde un œil sur tes actions favorites',
    body: 'Ajoute des actions à ta watchlist et crée des alertes de prix pour ne rien rater.',
    points: ['Listes de suivi personnalisées', 'Alertes quand un cours atteint ton prix'],
  },
];

export default function WelcomeTourPage() {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const guide = useOnboardingGuideContext();
  const [index, setIndex] = useState(0);
  const total = SLIDES.length + 1; // + écran final « ton parcours de démarrage »
  const isFinal = index === SLIDES.length;
  const touchX = useRef<number | null>(null);

  const { dismissWelcome } = guide;
  useEffect(() => {
    // La présentation remplace la fenêtre de bienvenue du tableau de bord.
    dismissWelcome();
    analytics.trackAction('welcome_tour_viewed', 'Présentation AfriBourse affichée');
  }, [dismissWelcome]);

  const firstName = userProfile?.name?.split(' ')[0] ?? null;

  const goMarkets = (how: 'skip' | 'done') => {
    analytics.trackAction(how === 'skip' ? 'welcome_tour_skipped' : 'welcome_tour_done', how === 'skip' ? 'Présentation passée' : 'Présentation terminée', { slide: index + 1 });
    navigate('/markets');
  };

  const exploreAlone = () => {
    analytics.trackAction('journey_skipped', 'Parcours de démarrage arrêté', { from: 'welcome_tour' });
    guide.skipJourney();
    navigate('/dashboard');
  };

  const next = () => (isFinal ? goMarkets('done') : setIndex((i) => i + 1));
  const prev = () => setIndex((i) => Math.max(0, i - 1));

  const slide = SLIDES[index];

  return (
    <div
      className="fixed inset-0 z-[55] overflow-y-auto bg-slate-50 flex flex-col"
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchX.current == null) return;
        const d = touchX.current - e.changedTouches[0].clientX;
        if (d > 50 && !isFinal) next();
        if (d < -50) prev();
        touchX.current = null;
      }}
    >
      {/* Barre du haut : progression + Passer */}
      <div className="max-w-2xl w-full mx-auto px-4 pt-[max(1rem,env(safe-area-inset-top))] flex items-center gap-4">
        <div className="flex-1 flex gap-1.5" aria-hidden="true">
          {Array.from({ length: total }).map((_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= index ? 'bg-brand-500' : 'bg-navy-700/10'}`} />
          ))}
        </div>
        {!isFinal && (
          <button type="button" onClick={() => goMarkets('skip')}
            className="h-11 px-3 text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">
            Passer
          </button>
        )}
      </div>

      <main className="flex-1 flex items-center">
        <div className="max-w-2xl w-full mx-auto px-4 py-8">
          {index === 0 && (
            <p className="mb-6 text-sm font-semibold text-navy-700">
              {firstName ? `Bienvenue ${firstName} !` : 'Bienvenue !'} Voici en une minute ce que tu peux faire sur AfriBourse.
            </p>
          )}

          {!isFinal ? (
            <section key={index} aria-live="polite" className="motion-safe:animate-fade-in-up">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-navy-700 text-brand-400">
                <slide.icon className="h-7 w-7" />
              </div>
              <p className="mt-5 text-xs font-bold uppercase tracking-[0.16em] text-brand-700">{slide.kicker}</p>
              <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight text-navy-700">{slide.title}</h1>
              <p className="mt-3 text-base leading-relaxed text-slate-600">{slide.body}</p>
              <ul className="mt-5 space-y-2.5">
                {slide.points.map((p) => (
                  <li key={p} className="flex items-start gap-2.5 text-[15px] text-navy-700">
                    <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" /> {p}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section aria-live="polite">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-700">Ton parcours de démarrage</p>
              <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight text-navy-700">Deux étapes pour bien commencer</h1>
              <p className="mt-3 text-base leading-relaxed text-slate-600">On t’accompagne sur chaque page. Tu peux passer le guide à tout moment.</p>
              <ol className="mt-6 space-y-3">
                <li className="flex items-center gap-4 rounded-xl bg-white p-4 ring-1 ring-navy-700/10">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500 font-extrabold text-navy-900">1</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-navy-700">Choisis et achète ta première action</span>
                    <span className="block text-sm text-slate-500">Sur la page Marché, l’action de ton choix · argent virtuel</span>
                  </span>
                  <ShoppingCart className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                </li>
                <li className="flex items-center gap-4 rounded-xl bg-white p-4 ring-1 ring-navy-700/10">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-700 font-extrabold text-white">2</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-navy-700">Termine le module 0</span>
                    <span className="block text-sm text-slate-500">« Prêt pour le décollage ? » · 5 min · marque-le comme terminé</span>
                  </span>
                  <GraduationCap className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                </li>
              </ol>
            </section>
          )}
        </div>
      </main>

      {/* Navigation */}
      <div className="max-w-2xl w-full mx-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3">
          {index > 0 && (
            <button type="button" onClick={prev} aria-label="Écran précédent"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ring-1 ring-navy-700/15 text-navy-700 hover:ring-navy-700/40 cursor-pointer">
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <button type="button" onClick={next}
            className="flex-1 inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-navy-700 px-5 font-bold text-white hover:bg-navy-800 cursor-pointer">
            {isFinal ? 'Choisir ma première action' : 'Suivant'} <ArrowRight className="h-5 w-5" />
          </button>
        </div>
        {isFinal && (
          <button type="button" onClick={exploreAlone}
            className="mt-3 w-full h-11 text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">
            Explorer sans guide
          </button>
        )}
      </div>
    </div>
  );
}
