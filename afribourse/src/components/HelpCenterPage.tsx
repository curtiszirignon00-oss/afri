import React, { useMemo, useState } from 'react';
import {
  Search,
  ChevronDown,
  Rocket,
  TrendingUp,
  BookOpen,
  Building,
  Shield,
  Mail,
  BookMarked,
  Send,
  LifeBuoy,
  LayoutList,
  X,
  ArrowRight,
  type LucideIcon,
} from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { useNavigate } from 'react-router-dom';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/help';

interface FAQItem {
  question: string;
  answer: string;
}

interface FAQCategory {
  id: string;
  icon: LucideIcon;
  title: string;
  items: FAQItem[];
}

const FAQ_CATEGORIES: FAQCategory[] = [
  {
    id: 'premiers-pas',
    icon: Rocket,
    title: 'Premiers pas',
    items: [
      {
        question: 'Comment créer un compte sur AfriBourse ?',
        answer: "Cliquez sur le bouton \"S'inscrire\" en haut à droite. Remplissez votre nom, email et choisissez un mot de passe. Vous recevrez un lien de confirmation par email pour activer votre accès.",
      },
      {
        question: "Est-ce que l'inscription est vraiment gratuite ?",
        answer: "Oui, l'accès à nos modules d'apprentissage et à notre simulateur de portefeuille est 100% gratuit. Notre mission est de démocratiser l'éducation financière.",
      },
      {
        question: 'Par quoi dois-je commencer pour apprendre ?',
        answer: "Nous vous recommandons de débuter par le module \"Introduction à la BRVM\" dans l'onglet Apprendre. Cela vous donnera les bases nécessaires avant de passer votre premier ordre virtuel.",
      },
    ],
  },
  {
    id: 'simulateur',
    icon: TrendingUp,
    title: 'Le simulateur de portefeuille',
    items: [
      {
        question: "D'où viennent les 10 000 000 FCFA sur mon compte ?",
        answer: "Il s'agit d'un capital virtuel offert à chaque nouvel inscrit. Cet argent n'a pas de valeur réelle, il sert uniquement à vous entraîner dans des conditions de marché réelles sans aucun risque financier.",
      },
      {
        question: 'Pourquoi mon ordre est-il marqué "En attente" ?',
        answer: "Les ordres sur le simulateur suivent les horaires réels de la BRVM. Si vous passez un ordre le soir ou le week-end, il restera en attente jusqu'à l'ouverture du marché le jour ouvré suivant.",
      },
      {
        question: 'Les cours des actions sont-ils réels ?',
        answer: 'Oui. Nous utilisons les données officielles de la BRVM. Il peut y avoir un léger différé selon les flux, mais les prix reflètent la réalité du marché pour une immersion totale.',
      },
      {
        question: "Puis-je retirer l'argent gagné sur le simulateur ?",
        answer: "Non. Les gains (et les pertes) sont virtuels. Le but est de tester vos stratégies avant de faire le saut vers l'investissement réel avec une SGI.",
      },
    ],
  },
  {
    id: 'formations',
    icon: BookOpen,
    title: 'Cours et formations',
    items: [
      {
        question: "Comment accéder aux modules d'apprentissage ?",
        answer: 'Rendez-vous dans la section Apprendre. Les cours sont classés par niveau : Débutant, Intermédiaire et Avancé.',
      },
      {
        question: 'Puis-je suivre les cours à mon rythme ?',
        answer: "Absolument. Votre progression est enregistrée automatiquement. Vous pouvez reprendre une leçon là où vous l'avez arrêtée, sur mobile ou ordinateur.",
      },
    ],
  },
  {
    id: 'brvm',
    icon: Building,
    title: 'BRVM et marchés',
    items: [
      {
        question: 'Quels sont les horaires de cotation de la BRVM ?',
        answer: 'Le marché est ouvert du lundi au vendredi, de 9h00 à 15h00 (GMT).',
      },
      {
        question: "AfriBourse est-il une SGI (Société de Gestion et d'Intermédiation) ?",
        answer: "Non. AfriBourse est une plateforme purement éducative. Nous ne sommes pas des courtiers et nous ne manipulons pas d'argent réel. Pour investir réellement, vous devez ouvrir un compte titres auprès d'une SGI agréée.",
      },
    ],
  },
  {
    id: 'compte',
    icon: Shield,
    title: 'Mon compte et sécurité',
    items: [
      {
        question: 'Comment réinitialiser mon mot de passe ?',
        answer: 'Cliquez sur "Connexion" puis sur "Mot de passe oublié". Vous recevrez un lien de réinitialisation par email.',
      },
      {
        question: 'Mes données sont-elles protégées ?',
        answer: "Oui, nous respectons la confidentialité de vos informations. Aucune donnée n'est partagée avec des tiers sans votre consentement.",
      },
    ],
  },
];

const TOTAL_QUESTIONS = FAQ_CATEGORIES.reduce((n, c) => n + c.items.length, 0);

// Recherche insensible à la casse et aux accents
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const navBtn = (active: boolean) =>
  `shrink-0 lg:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg lg:rounded-none lg:rounded-r-lg text-sm transition-colors lg:border-l-2 ${
    active
      ? 'bg-navy-700/[0.06] text-navy-700 font-bold lg:border-brand-500'
      : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04] font-medium lg:border-transparent'
  }`;

const HelpCenterPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [openAccordion, setOpenAccordion] = useState<string | null>(null);
  const [userQuestion, setUserQuestion] = useState('');

  const query = normalize(searchQuery.trim());
  const searching = query.length > 0;

  // La recherche porte sur toutes les rubriques ; le filtre latéral ne s'applique qu'hors recherche.
  const visibleCategories = useMemo(() => {
    if (searching) {
      return FAQ_CATEGORIES.map(c => ({
        ...c,
        items: c.items.filter(i => normalize(i.question).includes(query) || normalize(i.answer).includes(query)),
      })).filter(c => c.items.length > 0);
    }
    return activeCategory === 'all' ? FAQ_CATEGORIES : FAQ_CATEGORIES.filter(c => c.id === activeCategory);
  }, [searching, query, activeCategory]);

  const resultCount = visibleCategories.reduce((n, c) => n + c.items.length, 0);

  const handleSubmitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (userQuestion.trim()) {
      // Rediriger vers la page de contact avec la question pré-remplie
      navigate('/contact', { state: { prefilledMessage: userQuestion } });
    }
  };

  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ_CATEGORIES.flatMap(c =>
      c.items.map(i => ({
        '@type': 'Question',
        name: i.question,
        acceptedAnswer: { '@type': 'Answer', text: i.answer },
      })),
    ),
  };

  return (
    <div className="min-h-screen bg-white pb-24">
      <Helmet>
        <title>Centre d'Aide AfriBourse — FAQ Simulateur et Investissement BRVM | AfriBourse</title>
        <meta name="description" content="Trouvez des réponses à vos questions sur AfriBourse : simulateur de portefeuille BRVM, cours en temps réel, formations, compte et sécurité. FAQ complète et support." />
        <meta name="keywords" content="aide AfriBourse, FAQ BRVM, simulateur portefeuille aide, question investissement bourse Afrique, centre aide bourse UEMOA" />
        <link rel="canonical" href={`${SITE_URL}/help`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="Centre d'Aide — FAQ AfriBourse et BRVM" />
        <meta property="og:description" content="Réponses à vos questions sur le simulateur, les cours BRVM et les formations AfriBourse." />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={`${SITE_URL}/help`} />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:site" content="@AfriBourse" />
        <meta name="twitter:title" content="FAQ AfriBourse — Centre d'Aide" />
        <meta name="twitter:description" content="Simulateur, cours BRVM, formations : toutes vos questions répondues." />
        <meta name="twitter:image" content={OG_IMAGE} />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Accueil', item: 'https://www.africbourse.com/' },
            { '@type': 'ListItem', position: 2, name: "Centre d'Aide", item: 'https://www.africbourse.com/help' },
          ],
        })}</script>
        <script type="application/ld+json">{JSON.stringify(faqJsonLd)}</script>
      </Helmet>

      {/* En-tête */}
      <header className="bg-navy-700 text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
          <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-brand-400">
            <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
            Centre d'aide
          </p>
          <h1 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Comment pouvons-nous vous aider ?</h1>
          <p className="mt-2 text-white/70 max-w-2xl">
            Tout ce qu'il faut savoir pour maîtriser la bourse et notre simulateur.
          </p>

          <div className="mt-6 max-w-2xl relative">
            <label htmlFor="help-search" className="sr-only">Rechercher dans l'aide</label>
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" aria-hidden="true" />
            <input
              id="help-search"
              type="search"
              placeholder="Rechercher une question : ordre, mot de passe, horaires…"
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setOpenAccordion(null); }}
              className="w-full h-12 pl-12 pr-11 rounded-lg bg-white text-navy-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {searching && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-navy-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-x-12 gap-y-6">
          {/* Navigation latérale */}
          <nav aria-label="Thèmes de l'aide" className="lg:sticky lg:top-24 lg:self-start">
            <p className="hidden lg:block px-3 mb-2 text-[11px] font-bold uppercase tracking-wider text-brand-700">Thèmes</p>
            <div className="flex lg:flex-col gap-1 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0 pb-1 lg:pb-0">
              <button
                type="button"
                onClick={() => { setActiveCategory('all'); setSearchQuery(''); }}
                className={navBtn(!searching && activeCategory === 'all')}
                aria-pressed={!searching && activeCategory === 'all'}
              >
                <LayoutList className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Toutes les questions</span>
                <span className="ml-auto pl-2 text-xs text-slate-400 tabular-nums">{TOTAL_QUESTIONS}</span>
              </button>
              {FAQ_CATEGORIES.map(c => {
                const Icon = c.icon;
                const active = !searching && activeCategory === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { setActiveCategory(c.id); setSearchQuery(''); setOpenAccordion(null); }}
                    className={navBtn(active)}
                    aria-pressed={active}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand-500' : ''}`} aria-hidden="true" />
                    <span className="whitespace-nowrap">{c.title}</span>
                    <span className="ml-auto pl-2 text-xs text-slate-400 tabular-nums">{c.items.length}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Questions */}
          <main className="min-w-0">
            {searching && (
              <p className="mb-4 text-sm text-slate-500" aria-live="polite">
                {resultCount === 0
                  ? <>Aucune réponse pour « <span className="font-semibold text-navy-700">{searchQuery.trim()}</span> ».</>
                  : <>{resultCount} réponse{resultCount > 1 ? 's' : ''} pour « <span className="font-semibold text-navy-700">{searchQuery.trim()}</span> »</>}
              </p>
            )}

            {resultCount === 0 ? (
              <div className="py-12 text-center border-y border-navy-700/10">
                <Search className="w-8 h-8 mx-auto text-navy-700/30" aria-hidden="true" />
                <p className="mt-3 font-bold text-navy-700">Rien trouvé dans la FAQ</p>
                <p className="mt-1 text-sm text-slate-500">Essayez un autre mot, ou posez directement votre question ci-dessous.</p>
              </div>
            ) : (
              <div className="space-y-10">
                {visibleCategories.map(category => {
                  const Icon = category.icon;
                  return (
                    <section key={category.id} aria-labelledby={`help-${category.id}`}>
                      <div className="flex items-center gap-3 pb-3 border-b-2 border-navy-700">
                        <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4 text-brand-400" aria-hidden="true" />
                        </div>
                        <h2 id={`help-${category.id}`} className="text-lg font-extrabold text-navy-700">{category.title}</h2>
                      </div>

                      <ul className="divide-y divide-navy-700/10 border-b border-navy-700/10">
                        {category.items.map((item, itemIndex) => {
                          const accordionId = `${category.id}-${itemIndex}`;
                          const isOpen = openAccordion === accordionId || (searching && resultCount <= 3);
                          return (
                            <li key={accordionId}>
                              <h3>
                                <button
                                  type="button"
                                  onClick={() => setOpenAccordion(openAccordion === accordionId ? null : accordionId)}
                                  aria-expanded={isOpen}
                                  aria-controls={`answer-${accordionId}`}
                                  className="w-full py-4 text-left flex items-start justify-between gap-4 group"
                                >
                                  <span className={`font-semibold transition-colors ${isOpen ? 'text-navy-700' : 'text-navy-900 group-hover:text-brand-700'}`}>
                                    {item.question}
                                  </span>
                                  <ChevronDown
                                    className={`w-5 h-5 mt-0.5 shrink-0 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180 text-brand-500' : 'text-slate-400 group-hover:text-brand-500'}`}
                                    aria-hidden="true"
                                  />
                                </button>
                              </h3>
                              {isOpen && (
                                <div id={`answer-${accordionId}`} className="pb-5 pl-4 border-l-2 border-brand-500 text-slate-600 leading-relaxed">
                                  {item.answer}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}

            {/* Question spécifique */}
            <section aria-labelledby="help-ask" className="mt-12 rounded-2xl bg-navy-700 text-white p-6 sm:p-8">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-400">Pas trouvé ?</p>
              <h2 id="help-ask" className="mt-2 text-xl sm:text-2xl font-extrabold">Posez votre question à l'équipe</h2>
              <p className="mt-1 text-sm text-white/70">Votre question sera pré-remplie dans le formulaire de contact.</p>
              <form onSubmit={handleSubmitQuestion} className="mt-5 space-y-3">
                <label htmlFor="help-question" className="sr-only">Votre question</label>
                <textarea
                  id="help-question"
                  value={userQuestion}
                  onChange={e => setUserQuestion(e.target.value)}
                  placeholder="Tapez votre question ici…"
                  rows={4}
                  className="w-full px-4 py-3 rounded-lg bg-white text-navy-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
                <button
                  type="submit"
                  disabled={!userQuestion.trim()}
                  className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-lg bg-brand-500 text-navy-900 font-bold hover:bg-brand-600 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-brand-500 disabled:hover:text-navy-900 w-full sm:w-auto"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  Envoyer ma question
                </button>
              </form>
            </section>

            {/* Glossaire et contact */}
            <div className="mt-10 grid sm:grid-cols-2 border-y border-navy-700/10 divide-y sm:divide-y-0 sm:divide-x divide-navy-700/10">
              <button
                type="button"
                onClick={() => navigate('/glossary')}
                className="group text-left py-6 sm:pr-6 flex items-start gap-3"
              >
                <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
                  <BookMarked className="w-4 h-4 text-brand-400" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-navy-700 group-hover:text-brand-700 transition-colors">Glossaire boursier</p>
                  <p className="mt-1 text-sm text-slate-500">Dividende, capitalisation, volatilité… tous les termes expliqués simplement.</p>
                  <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 group-hover:text-brand-700">
                    Consulter le glossaire <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => navigate('/contact')}
                className="group text-left py-6 sm:pl-6 flex items-start gap-3"
              >
                <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4 text-brand-400" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-navy-700 group-hover:text-brand-700 transition-colors">Contacter le support</p>
                  <p className="mt-1 text-sm text-slate-500">Notre équipe vous accompagne dans votre parcours.</p>
                  <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 group-hover:text-brand-700">
                    Écrire au support <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </span>
                </div>
              </button>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default HelpCenterPage;
