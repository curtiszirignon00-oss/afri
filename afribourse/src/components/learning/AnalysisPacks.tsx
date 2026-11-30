import React, { useEffect, useState } from 'react';
import { CheckCircle, Flame, FileSearch, LineChart, Scale, Gavel, Star, ArrowRight, Info } from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { formatCountdown } from '../../utils/promo';
import {
  ANALYSIS_PACKS, ANALYSIS_DELIVERABLES, ANALYSIS_DEADLINE_LABEL,
  analysisOfferOpen, analysisRemainingMs, analysisDisplayPrice, type AnalysisPackId,
} from '../../config/analysisPacks';
import { SeatGauge } from './PricingPacks';

type SeatInfo = { reserved: number; limit: number; soldOut: boolean };

const DELIVERABLE_ICONS = [FileSearch, LineChart, Scale, Gavel];

function fmt(n: number) { return n.toLocaleString('fr-FR'); }

/** ÉTAGÈRE 2 · « J'accède aux analyses » — 3 packs, places limitées + tarif de lancement daté. */
const AnalysisPacks: React.FC<{ onChoose: (id: AnalysisPackId) => void }> = ({ onChoose }) => {
  const [seats, setSeats] = useState<Record<string, SeatInfo> | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    fetch(`${API_BASE_URL}/webinars/cohort-seats`)
      .then((r) => r.json())
      .then((d) => setSeats(d.data ?? null))
      .catch(() => { /* silencieux */ });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const open = analysisOfferOpen(now);

  return (
    <section id="analyses" className="scroll-mt-24">
      <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">Étagère 2 · J'accède aux analyses</p>
      <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-700 mb-2">Les analyses BRVM, prêtes à l'emploi</h2>
      <p className="text-slate-500 text-[15px] max-w-2xl mb-6">
        Les analyses livrées, décortiquées avec toi en session live, plus les templates de valorisation que tu apprends à mettre à jour toi-même.
      </p>

      {/* Tarif de lancement */}
      {open ? (
        <div className="mb-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-l-4 border-brand-500 pl-4 py-1">
          <p className="flex items-center gap-1.5 text-sm font-extrabold text-navy-700">
            <Flame className="w-4 h-4 text-brand-600" aria-hidden="true" />
            Tarif lancement −50 % jusqu'au {ANALYSIS_DEADLINE_LABEL}
          </p>
          <p className="text-sm text-slate-500">
            Se termine dans <span className="font-mono font-extrabold text-brand-700">{formatCountdown(analysisRemainingMs(now))}</span>
          </p>
        </div>
      ) : (
        <p className="mb-10 border-l-4 border-navy-700/20 pl-4 py-1 text-sm text-slate-500">
          <strong className="text-navy-700">Le tarif de lancement est terminé.</strong> Les packs restent disponibles au plein tarif, dans la limite des places.
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {ANALYSIS_PACKS.map((p) => {
          const dark = p.highlight;
          const s = seats?.[`analyses-${p.id}`];
          const soldOut = !!s?.soldOut;
          const price = analysisDisplayPrice(p, now);
          const badge = p.badge?.replace(/^[★☆⭐]\s*/u, '');
          return (
            <div
              key={p.id}
              className={`relative rounded-2xl flex flex-col ${dark ? 'order-first md:order-none bg-navy-700 text-white md:-mt-3 md:mb-3 shadow-xl' : 'bg-white border border-navy-700/15'}`}
            >
              {badge && (
                <div className={`absolute -top-3 left-6 z-10 inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wide whitespace-nowrap ${dark ? 'bg-brand-500 text-navy-900' : 'bg-navy-700 text-white'}`}>
                  <Star className="w-3 h-3" aria-hidden="true" />
                  {badge}
                </div>
              )}

              <div className="p-6 flex flex-col h-full">
                <p className={`text-[11px] font-bold uppercase tracking-widest mb-1 ${dark ? 'text-brand-300' : 'text-brand-700'}`}>{p.scope}</p>
                <p className={`text-lg font-extrabold mb-1 ${dark ? 'text-white' : 'text-navy-700'}`}>{p.name}</p>
                <p className={`text-sm mb-5 leading-snug ${dark ? 'text-white/70' : 'text-slate-500'}`}>{p.tagline}</p>

                <div className="mb-1 flex items-baseline gap-2 flex-wrap">
                  <span className={`text-4xl font-extrabold tabular-nums ${dark ? 'text-white' : 'text-navy-700'}`}>{fmt(price)}</span>
                  <span className={`text-sm font-semibold ${dark ? 'text-white/60' : 'text-slate-500'}`}>XOF</span>
                  {open && (
                    <>
                      <span className={`text-base line-through font-semibold ${dark ? 'text-white/40' : 'text-slate-400'}`}>{fmt(p.full)}</span>
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-brand-500 text-navy-900">−50 %</span>
                    </>
                  )}
                </div>
                <p className={`text-xs font-semibold mb-4 ${dark ? 'text-brand-300' : 'text-brand-700'}`}>
                  {open ? `${p.perShare} · tarif lancement` : 'Plein tarif'}
                </p>

                {s && <SeatGauge s={s} dark={dark} />}

                <button
                  onClick={() => onChoose(p.id)}
                  disabled={soldOut}
                  className={`w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-extrabold text-sm transition-colors mb-6 disabled:opacity-50 disabled:cursor-not-allowed ${dark
                    ? 'bg-brand-500 text-navy-900 hover:bg-brand-400'
                    : 'border-2 border-navy-700 text-navy-700 hover:bg-navy-700 hover:text-white'}`}
                >
                  {soldOut ? 'Pack complet' : <>{p.cta}<ArrowRight className="w-4 h-4" aria-hidden="true" /></>}
                </button>

                <ul className="space-y-2 mt-auto">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <CheckCircle className={`w-4 h-4 flex-shrink-0 mt-0.5 ${dark ? 'text-brand-400' : 'text-brand-600'}`} aria-hidden="true" />
                      <span className={`text-[13px] leading-snug ${dark ? 'text-white/90' : 'text-slate-700'}`}>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>

      {/* Ce que contient chaque action analysée */}
      <div className="mt-14 pt-10 border-t border-navy-700/10">
        <h3 className="text-xl font-extrabold text-navy-700 mb-1">Ce que contient chaque action analysée</h3>
        <p className="text-slate-500 text-sm mb-6">Le même standard de livraison sur chaque valeur, quel que soit le pack.</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6">
          {ANALYSIS_DELIVERABLES.map((d, i) => {
            const Icon = DELIVERABLE_ICONS[i];
            return (
              <div key={d.title}>
                <span className="w-10 h-10 rounded-xl bg-navy-700 flex items-center justify-center mb-3">
                  <Icon className="w-5 h-5 text-brand-400" aria-hidden="true" />
                </span>
                <p className="font-bold text-navy-700 text-sm mb-1">{d.title}</p>
                <p className="text-[13px] text-slate-500 leading-relaxed">{d.desc}</p>
              </div>
            );
          })}
        </div>
      </div>

      <p className="flex items-center justify-center flex-wrap gap-x-2 gap-y-1 text-center text-xs text-slate-500 mt-10">
        <Info className="w-4 h-4 text-slate-400" aria-hidden="true" />
        Réservation gratuite ou paiement immédiat · Paiement Mobile Money sécurisé · Analyses fournies à titre informatif, pas un conseil en investissement
      </p>
    </section>
  );
};

export default AnalysisPacks;
