import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle, ChevronDown, TrendingUp, BookOpen, Users, Award, Zap, MessageSquare, Calendar, Linkedin,
  GraduationCap, LineChart, ArrowRight, ShieldCheck, RefreshCw,
} from 'lucide-react';
import PricingPacks, { type PackId } from '../components/learning/PricingPacks';
import AnalysisPacks from '../components/learning/AnalysisPacks';
import type { AnalysisPackId } from '../config/analysisPacks';
import { trackWebinarProfile } from '../lib/amplitude';

// ─── Données ──────────────────────────────────────────────────────────────────

const OUTCOMES = [
  'Comprendre la BRVM et les marchés africains comme un initié',
  "Lire un bilan et des ratios financiers pour évaluer une action",
  "Appliquer l'analyse technique sur les graphiques BRVM",
  "Construire un portefeuille modèle avec une allocation réelle",
  "Accéder au Deal Flow hebdomadaire et à une communauté active",
  'Décrocher votre certificat "Investisseur BRVM Niveau 1"',
];

const PROGRAMME = [
  {
    phase: 'Avant le 12 décembre',
    label: 'Confirmation',
    items: ['Email de confirmation reçu', 'Lien Zoom envoyé par email et WhatsApp'],
    textColor: 'text-slate-600',
    dot: 'bg-slate-400',
    bg: 'bg-white border-slate-100',
  },
  {
    phase: 'Sam. 12 décembre — Session 1',
    label: 'Fondamentaux · 3h live',
    items: [
      'La BRVM — fonctionnement, acteurs, instruments',
      "Lire les cours, volumes et carnets d'ordres",
      "Ouvrir un compte et passer son premier ordre",
    ],
    textColor: 'text-navy-700',
    dot: 'bg-navy-700',
    bg: 'bg-navy-50 border-navy-700/15',
  },
  {
    phase: '13 décembre — J+1',
    label: "Plan d'action Fondamentaux",
    items: ["PDF livré par email avec les 5 décisions concrètes à prendre cette semaine"],
    textColor: 'text-slate-600',
    dot: 'bg-slate-400',
    bg: 'bg-white border-slate-100',
  },
  {
    phase: 'Sam. 19 décembre — Session 2',
    label: 'Analyse fondamentale Partie 1 · 3h live',
    items: [
      'Lire un bilan et un compte de résultat',
      'Comprendre les ratios financiers clés',
      'Identifier les entreprises BRVM sous-évaluées',
    ],
    textColor: 'text-green-700',
    dot: 'bg-green-600',
    bg: 'bg-green-50 border-green-100',
  },
  {
    phase: 'Dim. 20 décembre — Session 3',
    label: 'Analyse fondamentale Partie 2 · 3h live',
    items: [
      'Valoriser une action BRVM avec DCF, PER, VCB',
      'Cas pratiques sur des entreprises cotées réelles',
      'Construire sa thèse d\'investissement',
    ],
    textColor: 'text-green-700',
    dot: 'bg-green-600',
    bg: 'bg-green-50 border-green-100',
  },
  {
    phase: '21 décembre — J+1',
    label: "Plan d'action Analyse fondamentale",
    items: ["PDF avec 3 entreprises à analyser selon la méthode apprise"],
    textColor: 'text-slate-600',
    dot: 'bg-slate-400',
    bg: 'bg-white border-slate-100',
  },
  {
    phase: 'Sam. 26 décembre — Session 4',
    label: 'Analyse technique Partie 1 · 3h live',
    items: [
      'Lire les graphiques, repérer les patterns clés',
      'Supports, résistances et tendances sur la BRVM',
      'Timing d\'entrée et de sortie',
    ],
    textColor: 'text-brand-700',
    dot: 'bg-brand-500',
    bg: 'bg-brand-50 border-brand-200',
  },
  {
    phase: 'Dim. 27 décembre — Session 5',
    label: 'Analyse technique Partie 2 · 3h live',
    items: [
      'Indicateurs : RSI, MACD, moyennes mobiles',
      'Signaux d\'achat et de vente sur actions BRVM',
      'Cas pratiques sur graphiques réels',
    ],
    textColor: 'text-brand-700',
    dot: 'bg-brand-500',
    bg: 'bg-brand-50 border-brand-200',
  },
  {
    phase: '28 décembre — J+1',
    label: "Plan d'action Analyse technique",
    items: ["PDF avec 5 configurations graphiques à surveiller sur la BRVM"],
    textColor: 'text-slate-600',
    dot: 'bg-slate-400',
    bg: 'bg-white border-slate-100',
  },
  {
    phase: '29 décembre — Semaines suivantes',
    label: 'Communauté + Deal Flow',
    items: [
      'Accès à la communauté Afribourse activé (3 mois)',
      'Deal Flow hebdomadaire — 12 éditions exclusives',
      'Suivi de portefeuille en groupe',
    ],
    textColor: 'text-navy-700',
    dot: 'bg-navy-700',
    bg: 'bg-navy-50 border-navy-700/15',
  },
  {
    phase: 'Mi-janvier 2027*',
    label: 'Certificat',
    items: ['Certificat "Investisseur BRVM Niveau 1" — si quiz complété'],
    textColor: 'text-amber-700',
    dot: 'bg-amber-500',
    bg: 'bg-amber-50 border-amber-100',
  },
];

const INCLUSIONS = [
  { icon: <Users className="w-5 h-5" />, title: '5 sessions live · 15h', desc: 'S1 Fondamentaux (3h) · S2+S3 Fondamentale (2×3h) · S4+S5 Technique (2×3h)' },
  { icon: <MessageSquare className="w-5 h-5" />, title: 'Communauté 3 mois', desc: "Groupe d'investisseurs BRVM actifs avec suivi hebdomadaire" },
  { icon: <BookOpen className="w-5 h-5" />, title: "5 plans d'action", desc: 'Un plan personnalisé après chaque session, avec des exercices concrets' },
  { icon: <TrendingUp className="w-5 h-5" />, title: 'Deal Flow — 12 éditions', desc: 'Chaque semaine : les opportunités repérées par nos analystes' },
  { icon: <Award className="w-5 h-5" />, title: 'Certificat officiel', desc: '"Investisseur BRVM Niveau 1" — partageable LinkedIn/WhatsApp' },
  { icon: <Zap className="w-5 h-5" />, title: 'Replays à vie', desc: 'Accès illimité aux enregistrements des 5 sessions' },
];

const SPEAKERS = [
  {
    initials: 'CZ',
    name: 'Curtis Zirignon',
    title: 'Fondateur · Afribourse',
    desc: 'Entrepreneur tech et finance, spécialiste des marchés UEMOA. Accompagne les investisseurs africains depuis 2022.',
    color: '#1D4ED8',
    linkedin: 'https://www.linkedin.com/in/curtis-zirignon-097424202/',
  },
  {
    initials: 'IB',
    name: 'Ibrahima Bayo',
    title: 'Analyste Financier · Fondateur IB Formation',
    desc: 'Analyste financier certifié, investisseur BRVM, comptable expérimenté. Forme des investisseurs particuliers depuis plusieurs années.',
    color: '#059669',
    linkedin: 'https://www.linkedin.com/in/ibrahima-bayo-0b8628161/',
  },
  {
    initials: 'EC',
    name: 'Emmanuel Coulibaly',
    title: 'Expert Consultant · Banque & Microfinance',
    desc: 'Consultant international en management bancaire et institutions de microfinance. Expertise pointue sur les marchés financiers africains.',
    color: '#EA580C',
    linkedin: 'https://www.linkedin.com/in/emmanuel-coulibaly-49554a20a/',
  },
];

// Témoignages — remplir avec de vrais verbatims clients (prénom, ville, phrase courte).
// La section ne s'affiche que si ce tableau contient au moins une entrée.
const TESTIMONIALS: { name: string; location: string; quote: string; initials: string; color: string }[] = [
  // Exemple de format (à remplacer par de vrais avis) :
  // { name: 'Awa K.', location: 'Abidjan', quote: "J'ai enfin compris comment lire un bilan BRVM.", initials: 'AK', color: '#1D4ED8' },
];

const FAQ = [
  {
    q: 'Comment ça marche après ma pré-inscription ?',
    a: "La pré-inscription est gratuite et sans engagement. Vous laissez votre nom, email et numéro WhatsApp — notre équipe vous recontacte sur WhatsApp pour finaliser votre place, et vous recevez un lien de paiement sécurisé (Mobile Money ou Wave).",
    highlight: true,
  },
  {
    q: 'Puis-je rattraper si je manque une session ?',
    a: "Oui. Chaque session live est enregistrée et le replay vous est partagé. Vous pouvez donc rattraper à votre rythme si vous manquez une date, et garder accès aux rediffusions.",
  },
  {
    q: "C'est quoi la facilité de paiement en 3 fois ?",
    a: "Au moment de payer, vous choisissez : en 1 fois, ou en 3 versements mensuels. En 3 fois, le pack est au plein tarif plus 5 000 XOF de frais d'échelonnement — Starter 25 000 × 3, Parcours 35 000 × 3, Investisseur 55 000 puis 50 000 et 50 000. Vous accédez au parcours dès le 1er versement, et nous vous relançons pour les échéances suivantes (par email et WhatsApp).",
  },
  {
    q: 'Le pack est-il remboursable ?',
    a: 'Oui — satisfait ou remboursé. Si la formation ne correspond pas à vos attentes, envoyez-nous un email dans les 7 jours suivant votre paiement pour un remboursement complet, sans condition.',
  },
  {
    q: "Dois-je avoir un compte Afribourse pour me pré-inscrire ?",
    a: "Non. La pré-inscription se fait avec juste votre nom, email et numéro WhatsApp. Un compte n'est nécessaire que pour le paiement en 3 fois.",
  },
  {
    q: 'Comment reçois-je le lien de connexion Zoom ?',
    a: 'Le lien Zoom est envoyé par email ET par WhatsApp avant chaque session. Vous recevrez également un rappel 24h avant.',
  },
  {
    q: "Comment fonctionne le parcours ?",
    a: "Le parcours se suit en cohorte complète : 5 sessions live (Fondamentaux, Analyse fondamentale, Analyse technique) sur 3 semaines. Le Pack Parcours inclut aussi la communauté, les plans d'action et le Deal Flow.",
  },
  {
    q: 'Quel niveau est requis ?',
    a: "La session 1 (Fondamentaux) est conçue pour les débutants complets. Les sessions 2 et 3 demandent des bases — idéalement suivies dans l'ordre. Le pack est prévu pour être suivi en séquence.",
  },
  {
    q: 'Le contenu est-il spécifique à la BRVM ?',
    a: "Oui. Tous les exemples, cas pratiques et données utilisés lors des sessions sont tirés d'entreprises cotées sur la BRVM. Pas de contenu générique.",
  },
];

// ─── Composant principal ───────────────────────────────────────────────────────

/** Profil choisi à l'entrée : chacun voit l'étagère qui lui correspond. */
type Profile = 'apprendre' | 'investir';
const PROFILE_KEY = 'afb:webinaires:profil';

const PROFILES: { id: Profile; title: string; desc: string; shelf: string; icon: typeof GraduationCap }[] = [
  {
    id: 'apprendre',
    title: 'Je veux apprendre à investir',
    desc: 'Je débute ou je veux une méthode solide : comprendre la BRVM, analyser une action, construire mon portefeuille.',
    shelf: 'Étagère 1 · Parcours en cohorte',
    icon: GraduationCap,
  },
  {
    id: 'investir',
    title: "J'investis déjà",
    desc: "J'ai un compte et je passe des ordres : je veux des analyses prêtes à l'emploi pour décider plus vite et mieux.",
    shelf: 'Étagère 2 · Analyses BRVM',
    icon: LineChart,
  },
];

function readProfile(search: string, hash: string): Profile | null {
  const q = new URLSearchParams(search).get('profil');
  if (q === 'apprendre' || q === 'investir') return q;
  // Retour depuis un paiement : l'ancre indique l'étagère d'origine
  if (hash === '#analyses') return 'investir';
  if (hash === '#packs') return 'apprendre';
  try {
    const v = localStorage.getItem(PROFILE_KEY);
    if (v === 'apprendre' || v === 'investir') return v;
  } catch { /* stockage indisponible */ }
  return null;
}

export default function WebinarPage({ variant }: { variant?: 'budget' } = {}) {
  const navigate = useNavigate();
  const isBudget = variant === 'budget';
  const location = useLocation();
  const shelfRef = useRef<HTMLDivElement>(null);
  const [profile, setProfileState] = useState<Profile | null>(() => readProfile(location.search, location.hash));

  const scrollToShelf = () => {
    setTimeout(() => shelfRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const chooseProfile = (p: Profile) => {
    setProfileState(p);
    try { localStorage.setItem(PROFILE_KEY, p); } catch { /* stockage indisponible */ }
    trackWebinarProfile(p);
    scrollToShelf();
  };

  // Retour depuis le paiement (/webinaires-eco#analyses ou #packs) → défile jusqu'à l'étagère
  useEffect(() => {
    if (!location.hash) return;
    const fromHash = readProfile('', location.hash);
    if (fromHash) setProfileState(fromHash);
    const t = setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    return () => clearTimeout(t);
  }, [location.hash]);

  // Étagère 2 (analyses) → réservation puis paiement maintenant ou plus tard
  const handleChooseAnalysis = (id: AnalysisPackId) => navigate(`/analyses/paiement?pack=${id}`);

  // Choix d'un pack → page de paiement (le lead est capturé à l'étape contact du paiement)
  const handleChoosePack = (id: PackId) => {
    navigate(`/parcours/cohorte-juillet?pack=${id}${isBudget ? '&variant=budget' : ''}`);
  };

  const cohortDate = isBudget ? 'samedi 12 décembre' : '8 août';
  const current = PROFILES.find((p) => p.id === profile) ?? null;

  return (
    <div className="pb-24 sm:pb-0">

      {/* ── En-tête + question d'entrée ─────────────────────────────────── */}
      <section className="relative overflow-hidden bg-navy-700 text-white px-4 sm:px-6 pt-10 pb-12">
        <div className="absolute -right-24 -top-24 w-80 h-80 rounded-full border-[40px] border-brand-500/10" aria-hidden="true" />
        <div className="relative max-w-5xl mx-auto">
          <div className="flex flex-wrap items-center gap-2 mb-5">
            <span className="inline-flex items-center gap-1.5 bg-brand-500 text-navy-900 text-[11px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wider">
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              {isBudget ? 'Cohorte Décembre 2026' : 'Cohorte Août 2026'}
            </span>
            <span className="text-white/60 text-xs">Places limitées à 20 par pack</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight max-w-3xl">
            Investissez sur la BRVM <span className="text-brand-400">avec méthode et confiance.</span>
          </h1>
          <p className="mt-4 flex items-center gap-1.5 text-sm text-white/70">
            <ShieldCheck className="w-4 h-4 text-brand-400" aria-hidden="true" />
            Satisfait ou remboursé · 7 jours · Paiement Mobile Money sécurisé
          </p>

          {/* Question */}
          <div className="mt-10">
            <p className="text-[11px] font-bold uppercase tracking-wider text-brand-300 mb-1">Pour commencer</p>
            <h2 className="text-xl sm:text-2xl font-extrabold mb-5">Quel est votre profil ?</h2>
            <div className="grid sm:grid-cols-2 gap-4" role="radiogroup" aria-label="Votre profil d'investisseur">
              {PROFILES.map((p) => {
                const active = profile === p.id;
                const Icon = p.icon;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => chooseProfile(p.id)}
                    className={`group text-left rounded-2xl p-5 sm:p-6 border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                      active ? 'bg-white text-navy-700 border-brand-500' : 'bg-white/[0.06] border-white/15 hover:border-brand-400'
                    }`}
                  >
                    <span className="flex items-start gap-4">
                      <span className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${active ? 'bg-brand-500 text-navy-900' : 'bg-brand-500/15 text-brand-400'}`}>
                        <Icon className="w-6 h-6" aria-hidden="true" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className={`block text-lg font-extrabold leading-snug ${active ? 'text-navy-700' : 'text-white'}`}>{p.title}</span>
                        <span className={`mt-1 block text-sm leading-snug ${active ? 'text-slate-500' : 'text-white/65'}`}>{p.desc}</span>
                        <span className={`mt-3 inline-flex items-center gap-1 text-xs font-bold ${active ? 'text-brand-700' : 'text-brand-300'}`}>
                          {active ? <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> : <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />}
                          {p.shelf}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── Étagère correspondant au profil ─────────────────────────────── */}
      {current && (
        <div ref={shelfRef} className="scroll-mt-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-16">
            <p className="mb-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500">
              Profil : <strong className="text-navy-700">{current.title}</strong>
              <button
                type="button"
                onClick={() => chooseProfile(current.id === 'apprendre' ? 'investir' : 'apprendre')}
                className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:text-brand-800"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Voir plutôt « {PROFILES.find((p) => p.id !== current.id)!.title} »
              </button>
            </p>

            {profile === 'apprendre' ? (
              <PricingPacks onChoose={handleChoosePack} variant={variant} />
            ) : (
              <AnalysisPacks onChoose={handleChooseAnalysis} />
            )}
          </div>

          {/* Parcours : résultats, contenu et calendrier de la cohorte */}
          {profile === 'apprendre' && (
            <section className="border-t border-navy-700/10">
              <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 grid lg:grid-cols-2 gap-12">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">Ce que vous allez accomplir</p>
                  <h2 className="text-2xl font-extrabold text-navy-700 mb-6">À la fin du parcours, vous saurez…</h2>
                  <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                    {OUTCOMES.map((o) => (
                      <li key={o} className="flex items-start gap-3 py-3">
                        <CheckCircle className="w-5 h-5 text-brand-600 flex-shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="text-[15px] text-slate-700 leading-snug">{o}</span>
                      </li>
                    ))}
                  </ul>

                  <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mt-12 mb-4">Ce qui est inclus</p>
                  <div className="grid sm:grid-cols-2 gap-x-6 gap-y-5">
                    {INCLUSIONS.map((inc) => (
                      <div key={inc.title} className="flex items-start gap-3">
                        <span className="w-9 h-9 rounded-lg bg-navy-700 text-brand-400 flex items-center justify-center flex-shrink-0 [&>svg]:w-4 [&>svg]:h-4">{inc.icon}</span>
                        <span>
                          <span className="block text-sm font-bold text-navy-700">{inc.title}</span>
                          <span className="block text-xs text-slate-500 leading-snug">{inc.desc}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">Calendrier</p>
                  <h2 className="text-2xl font-extrabold text-navy-700 mb-6">La cohorte, semaine par semaine</h2>
                  <ol className="relative border-l-2 border-navy-700/10 ml-2 space-y-6">
                    {PROGRAMME.map((step) => {
                      const live = step.label.includes('live');
                      return (
                        <li key={step.phase} className="pl-6 relative">
                          <span className={`absolute -left-[9px] top-1 w-4 h-4 rounded-full border-2 border-white ${live ? 'bg-brand-500' : 'bg-navy-700/30'}`} aria-hidden="true" />
                          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{step.phase}</p>
                          <p className="font-bold text-navy-700">{step.label}</p>
                          <ul className="mt-1 space-y-0.5">
                            {step.items.map((it) => (
                              <li key={it} className="text-sm text-slate-500 leading-snug">{it}</li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            </section>
          )}

          {/* Témoignages (affichés uniquement si renseignés) */}
          {TESTIMONIALS.length > 0 && (
            <section className="border-t border-navy-700/10">
              <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
                <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-6">Ils ont suivi le parcours</p>
                <div className="grid sm:grid-cols-3 gap-8">
                  {TESTIMONIALS.map((t) => (
                    <figure key={t.name} className="border-l-4 border-brand-500 pl-4">
                      <blockquote className="text-[15px] text-slate-700 leading-relaxed">« {t.quote} »</blockquote>
                      <figcaption className="mt-3 text-sm font-bold text-navy-700">{t.name} <span className="font-normal text-slate-500">· {t.location}</span></figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* Formateurs */}
          <section className="border-t border-navy-700/10 bg-navy-700/[0.03]">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16">
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">{profile === 'apprendre' ? 'Vos formateurs' : 'Vos analystes'}</p>
              <h2 className="text-2xl font-extrabold text-navy-700 mb-8">{profile === 'apprendre' ? 'Qui anime le programme' : 'Qui prépare et présente les analyses'}</h2>
              <div className="grid sm:grid-cols-3 gap-8">
                {SPEAKERS.map((s) => (
                  <div key={s.name} className="flex items-start gap-4">
                    <span className="w-14 h-14 rounded-full bg-navy-700 text-white flex items-center justify-center text-lg font-extrabold flex-shrink-0 ring-2 ring-brand-500 ring-offset-2">
                      {s.initials}
                    </span>
                    <div>
                      <p className="font-bold text-navy-700">{s.name}</p>
                      <p className="text-xs font-semibold text-brand-700 mb-2">{s.title}</p>
                      <p className="text-[13px] text-slate-500 leading-relaxed mb-2">{s.desc}</p>
                      <a href={s.linkedin} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-700 hover:text-brand-700">
                        <Linkedin className="w-4 h-4" aria-hidden="true" /> Profil LinkedIn
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* FAQ du parcours */}
          {profile === 'apprendre' && (
            <section className="border-t border-navy-700/10">
              <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16">
                <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">FAQ</p>
                <h2 className="text-2xl font-extrabold text-navy-700 mb-6">Vos questions — nos réponses directes</h2>
                <div className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                  {FAQ.map((item, i) => (
                    <FaqItem key={i} item={item} />
                  ))}
                </div>
                <p className="mt-8 text-sm text-slate-500">
                  La prochaine cohorte démarre le <strong className="text-navy-700">{cohortDate}</strong>. Les places sont limitées à 20 par pack.
                </p>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ── Bouton fixe mobile (après le choix du profil) ───────────────── */}
      {current && (
        <div className="sm:hidden fixed bottom-16 inset-x-0 z-40 bg-white border-t border-navy-700/10 px-4 py-3">
          <button
            onClick={() => document.getElementById(profile === 'apprendre' ? 'packs' : 'analyses')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-extrabold text-sm bg-brand-500 text-navy-900 active:bg-brand-600"
          >
            {profile === 'apprendre' ? `Réserver ma place — cohorte du 12 déc.` : 'Choisir mon pack d\'analyses'}
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

// ─── FAQ accordion ────────────────────────────────────────────────────────────

function FaqItem({ item }: { item: { q: string; a: string; highlight?: boolean } }) {
  const [open, setOpen] = useState(!!item.highlight);
  return (
    <div>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 py-4 text-left"
      >
        <span className="font-bold text-navy-700 text-[15px]">{item.q}</span>
        <ChevronDown className={`w-4 h-4 text-slate-400 flex-shrink-0 transition-transform ${open ? 'rotate-180 text-brand-600' : ''}`} aria-hidden="true" />
      </button>
      {open && <p className="pb-4 text-sm text-slate-600 leading-relaxed">{item.a}</p>}
    </div>
  );
}
