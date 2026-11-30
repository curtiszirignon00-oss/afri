import React, { useEffect, useState } from 'react';
import { CheckCircle, Landmark, Gift, Star, Trophy, Users, ShieldCheck, ArrowRight } from 'lucide-react';
import { BUDGET_SEAT_LIMIT } from '../../config/budgetPricing';
import { installmentFirst, installmentTotal } from '../../config/packInstallments';
import { API_BASE_URL } from '../../config/api';

type SeatInfo = { reserved: number; limit: number; soldOut: boolean };

export type PackId = 'starter' | 'parcours' | 'investisseur';

interface Pack {
  id: PackId;
  name: string;
  tagline: string;
  price: number;
  monthly: number;
  badge: string | null;
  highlight: boolean;
  includesTitle: string;
  features: string[];
  sgiTitle: string;
  sgiDesc: string;
  bonus: string;
  cta: string;
}

const PACKS: Pack[] = [
  {
    id: 'starter',
    name: 'Starter',
    tagline: 'Je comprends la BRVM et je pose mes bases',
    price: 70000,
    monthly: 25000,
    badge: null,
    highlight: false,
    includesTitle: 'Ce qui est inclus',
    features: [
      '5 webinaires live W1→W5 (fondamentaux + analyse + technique)',
      "5 plans d'action personnalisés",
      'Deal Flow hebdomadaire — 12 éditions (3 mois)',
      'Communauté Afribourse — 3 mois',
      'Replays à vie des 5 sessions',
      'Certificat Investisseur BRVM Niveau 1',
    ],
    sgiTitle: 'Ouverture de compte SGI',
    sgiDesc: 'Guide écrit complet + contact SGI partenaire + accès à la session W9 live (vous faites les démarches avec le guide).',
    bonus: '1 mois Investisseur+ offert + 10% de réduction sur la cohorte suivante',
    cta: 'Choisir Starter',
  },
  {
    id: 'parcours',
    name: 'Parcours',
    tagline: 'Je construis ma stratégie et je gère mon risque',
    price: 100000,
    monthly: 35000,
    badge: 'Le plus populaire',
    highlight: true,
    includesTitle: 'Tout le Starter, plus',
    features: [
      'Webinaire W6 — Constitution de portefeuille',
      'Webinaire W7 — Gestion du risque',
      'Revue de portefeuille simulé personnalisée (semaine 6)',
      'Session Q&A live mensuelle — 1h/mois × 3 mois',
      'Accès 3 mois à AfriBourse Pro',
    ],
    sgiTitle: 'Ouverture de compte SGI',
    sgiDesc: 'Tout le Starter + session collective live avec le représentant SGI — tu ouvres ton compte avec le groupe, guidé étape par étape.',
    bonus: "1 mois Investisseur+ · Invitation d'un proche à -20% · Template portefeuille BRVM Excel",
    cta: 'Je rejoins le Parcours',
  },
  {
    id: 'investisseur',
    name: 'Investisseur',
    tagline: "J'investis comme un pro — je maximise mes profits",
    price: 150000,
    monthly: 50000,
    badge: 'Expérience complète',
    highlight: false,
    includesTitle: 'Tout le Parcours, plus',
    features: [
      "Webinaire W8 — Psychologie de l'investisseur",
      'Webinaire W9 — IA et Finance',
      'Appel 1:1 de 30 min avec votre coach (revue personnelle)',
      'Investment Policy Statement personnalisé (tes règles)',
      'Accès à vie aux replays, y compris cohortes futures',
      'Accès à vie à AfriBourse Pro',
    ],
    sgiTitle: 'Ouverture de compte SGI — Main dans la main',
    sgiDesc: 'Curtis ou un analyste vérifie ton dossier avant soumission + mise en relation directe avec un interlocuteur SGI nommé + accompagnement pour ton premier ordre réel.',
    bonus: '2 mois Investisseur+ · Accès cohortes futures à -50% permanent · Badge Membre Fondateur · Invitation à co-animer une session',
    cta: 'Rejoindre en Investisseur',
  },
];

function fmt(n: number) { return n.toLocaleString('fr-FR'); }

/** Jauge de places restantes, partagée par les deux étagères. */
export function SeatGauge({ s, dark }: { s: SeatInfo; dark: boolean }) {
  const remaining = Math.max(0, s.limit - s.reserved);
  const ratio = Math.min(100, Math.round((s.reserved / s.limit) * 100));
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between text-[11px] font-semibold mb-1">
        <span className={`flex items-center gap-1 ${dark ? 'text-white/70' : 'text-slate-500'}`}>
          <Users className="w-3 h-3" aria-hidden="true" /> {s.reserved}/{s.limit} places réservées
        </span>
        <span className={s.soldOut ? 'text-red-500' : (dark ? 'text-brand-300' : 'text-brand-700')}>
          {s.soldOut ? 'Complet' : `${remaining} restante${remaining > 1 ? 's' : ''}`}
        </span>
      </div>
      <div className={`h-1.5 rounded-full overflow-hidden ${dark ? 'bg-white/15' : 'bg-navy-700/10'}`}>
        <div className={`h-full rounded-full ${s.soldOut ? 'bg-red-500' : 'bg-brand-500'}`} style={{ width: `${ratio}%` }} />
      </div>
    </div>
  );
}

/** ÉTAGÈRE 1 · « J'apprends la méthode » — 3 packs cohorte (charte bleu marine / orange). */
const PricingPacks: React.FC<{ onChoose: (id: PackId) => void; variant?: 'budget' }> = ({ onChoose, variant }) => {
  const isBudget = variant === 'budget';
  const [seats, setSeats] = useState<Record<string, SeatInfo> | null>(null);

  useEffect(() => {
    if (!isBudget) return;
    fetch(`${API_BASE_URL}/webinars/cohort-seats`)
      .then((r) => r.json())
      .then((d) => setSeats(d.data ?? null))
      .catch(() => { /* silencieux */ });
  }, [isBudget]);

  return (
    <section id="packs" className="scroll-mt-24">
      <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">Étagère 1 · J'apprends la méthode</p>
      <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-700 mb-2">3 niveaux d'accompagnement</h2>
      <p className="text-slate-500 text-[15px] max-w-2xl mb-1">
        Tous les packs incluent les <strong className="text-navy-700">5 webinaires fondamentaux (W1→W5)</strong>. Ce qui change : le niveau d'accompagnement et la profondeur du programme.
      </p>
      <p className="flex items-center gap-1.5 text-slate-500 text-sm mb-10">
        <Landmark className="w-4 h-4 text-brand-600" aria-hidden="true" />
        Ouverture de compte SGI incluse dans chaque pack — guide écrit, session collective ou main dans la main.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {PACKS.map((p) => {
          const dark = p.highlight;
          const soldOut = !!(isBudget && seats?.[p.id]?.soldOut);
          const BadgeIcon = p.id === 'investisseur' ? Trophy : Star;
          return (
            <div
              key={p.id}
              className={`relative rounded-2xl flex flex-col ${p.id === 'parcours' ? 'order-first md:order-none' : ''} ${
                dark ? 'bg-navy-700 text-white md:-mt-3 md:mb-3 shadow-xl' : 'bg-white border border-navy-700/15'
              }`}
            >
              {p.badge && (
                <div className={`absolute -top-3 left-6 z-10 inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wide whitespace-nowrap ${
                  dark ? 'bg-brand-500 text-navy-900' : 'bg-navy-700 text-white'
                }`}>
                  <BadgeIcon className="w-3 h-3" aria-hidden="true" />
                  {p.badge}
                </div>
              )}

              <div className="p-6 flex flex-col h-full">
                <p className={`text-xs font-extrabold uppercase tracking-widest mb-1 ${dark ? 'text-brand-300' : 'text-brand-700'}`}>{p.name}</p>
                <p className={`text-sm mb-5 leading-snug ${dark ? 'text-white/70' : 'text-slate-500'}`}>« {p.tagline} »</p>

                <div className="mb-1 flex items-baseline gap-2 flex-wrap">
                  <span className={`text-4xl font-extrabold tabular-nums ${dark ? 'text-white' : 'text-navy-700'}`}>{fmt(p.price)}</span>
                  <span className={`text-sm font-semibold ${dark ? 'text-white/60' : 'text-slate-500'}`}>XOF</span>
                </div>
                <p className={`text-xs font-semibold mb-1 ${dark ? 'text-brand-300' : 'text-brand-700'}`}>
                  ou en 3 fois dès {fmt(installmentFirst(p.id))} XOF — total {fmt(installmentTotal(p.id))} XOF
                </p>
                <p className={`text-[11px] mb-4 ${dark ? 'text-white/50' : 'text-slate-400'}`}>
                  Réservation gratuite · vous choisissez 1 fois ou 3 fois au paiement
                </p>

                {isBudget && seats?.[p.id] && <SeatGauge s={seats[p.id]} dark={dark} />}

                <button
                  onClick={() => onChoose(p.id)}
                  disabled={soldOut}
                  className={`w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-extrabold text-sm transition-colors mb-6 disabled:opacity-50 disabled:cursor-not-allowed ${
                    dark
                      ? 'bg-brand-500 text-navy-900 hover:bg-brand-400'
                      : 'border-2 border-navy-700 text-navy-700 hover:bg-navy-700 hover:text-white'
                  }`}
                >
                  {soldOut ? 'Cohorte complète' : <>{isBudget ? 'Réserver ma place' : p.cta}<ArrowRight className="w-4 h-4" aria-hidden="true" /></>}
                </button>

                <p className={`text-[10px] font-bold uppercase tracking-wider mb-3 ${dark ? 'text-white/50' : 'text-slate-400'}`}>{p.includesTitle}</p>
                <ul className="space-y-2 mb-5">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <CheckCircle className={`w-4 h-4 flex-shrink-0 mt-0.5 ${dark ? 'text-brand-400' : 'text-brand-600'}`} aria-hidden="true" />
                      <span className={`text-[13px] leading-snug ${dark ? 'text-white/90' : 'text-slate-700'}`}>{f}</span>
                    </li>
                  ))}
                </ul>

                <div className={`pt-4 border-t ${dark ? 'border-white/15' : 'border-navy-700/10'}`}>
                  <p className={`text-xs font-bold flex items-center gap-1.5 mb-1 ${dark ? 'text-white' : 'text-navy-700'}`}>
                    <Landmark className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" /> {p.sgiTitle}
                  </p>
                  <p className={`text-[12px] leading-snug ${dark ? 'text-white/70' : 'text-slate-500'}`}>{p.sgiDesc}</p>
                </div>

                <div className={`mt-auto pt-4 border-t ${dark ? 'border-white/15' : 'border-navy-700/10'}`}>
                  <p className={`text-xs font-semibold flex items-start gap-1.5 ${dark ? 'text-brand-300' : 'text-brand-800'}`}>
                    <Gift className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" aria-hidden="true" /> <span className="leading-snug">Bonus : {p.bonus}</span>
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="flex items-center justify-center flex-wrap gap-x-2 gap-y-1 text-center text-xs text-slate-500 mt-8">
        <ShieldCheck className="w-4 h-4 text-brand-600" aria-hidden="true" />
        Satisfait ou remboursé 7 jours · Paiement Mobile Money sécurisé — en 1 fois ou en 3 fois · Places limitées à {BUDGET_SEAT_LIMIT} par pack
      </p>
    </section>
  );
};

export default PricingPacks;
