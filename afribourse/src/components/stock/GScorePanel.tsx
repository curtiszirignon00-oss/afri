import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronRight, ChevronUp, Info, Lock } from 'lucide-react';
import PlanLock from '../plan/PlanLock';
import { fmtNum, fmtPct, LEVELS, LEVEL_STYLE, positionColor, type GScoreOne, type GScoreRow } from '../../services/gscoreApi';

/** Anneau de note, même dessin que l'ancien score de confiance. */
function ScoreRing({ score, color }: { score: number; color: string }) {
  const R = 38, SW = 7, circ = 2 * Math.PI * R;
  return (
    <svg width="104" height="104" viewBox="0 0 100 100" role="img" aria-label={`Score SIMBA ${score} sur 100`}>
      <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(11,55,92,0.08)" strokeWidth={SW} />
      <circle cx="50" cy="50" r={R} fill="none" stroke={color} strokeWidth={SW} strokeLinecap="round"
        strokeDasharray={`${circ * (score / 100)} ${circ}`} transform="rotate(-90 50 50)" style={{ transition: 'stroke-dasharray 0.6s ease' }} />
      <text x="50" y="47" textAnchor="middle" fontSize="24" fontWeight="700" fill={color}>{score}</text>
      <text x="50" y="61" textAnchor="middle" fontSize="10" fill="#94A3B8">/100</text>
    </svg>
  );
}

type Comp = { key: string; name: string; hint: string; position: number | null; detail: React.ReactNode };

function ComponentRow({ c }: { c: Comp }) {
  const color = c.position != null ? positionColor(c.position) : '#CBD5E1';
  return (
    <div className="border-b border-navy-700/[0.06] py-2.5 last:border-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-navy-900">{c.name}</p>
          <p className="text-[11px] text-slate-500">{c.hint}</p>
        </div>
        <div className="h-1.5 w-28 flex-shrink-0 overflow-hidden rounded-full bg-navy-700/10" role="meter" aria-label={c.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.position ?? undefined}>
          {c.position != null && <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(3, c.position)}%`, background: color }} />}
        </div>
        <span className="w-8 flex-shrink-0 text-right font-mono text-[12px] font-semibold" style={{ color }}>{c.position ?? '—'}</span>
      </div>
      <div className="mt-1 text-[12px] text-slate-600">{c.position == null ? 'Donnée absente : composante non utilisée, la note repose sur les autres et revient vers 50.' : c.detail}</div>
    </div>
  );
}

/**
 * Score SIMBA d'un titre : note absolue (position dans les situations observées sur tout le marché
 * depuis 3 ans), quatre composantes justifiées par leurs données, fiabilité, bilan du niveau.
 */
export function ScoreSimbaPanel({ data, valuationLink }: { data: GScoreOne; valuationLink?: { to: string; locked: boolean } }) {
  const [showLimits, setShowLimits] = useState(false);
  if (!data.available) {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        Ce titre n'est pas noté cette semaine : historique de cours trop court ou aucun échange depuis plus de 10 jours.
      </p>
    );
  }
  const r: GScoreRow = data.row;
  const st = LEVEL_STYLE[r.level];
  const c = r.components;
  const notes = c?.valorisation.notes;
  const comps: Comp[] = !c || !notes ? [] : [
    {
      key: 'f', name: 'Fondamentaux', hint: 'Rentabilité, prix des bénéfices et de l\'actif, dividende, dette',
      position: c.fondamentaux.percentile,
      detail: <>PER <b>{fmtNum(c.fondamentaux.ratios.pe)}</b> · PBR <b>{fmtNum(c.fondamentaux.ratios.pb, 2)}</b> · ROE <b>{fmtNum(c.fondamentaux.ratios.roe)} %</b> · rendement <b>{fmtNum(c.fondamentaux.ratios.dividendYield)} %</b>{c.fondamentaux.lastYear ? <span className="text-slate-400"> · exercice {c.fondamentaux.lastYear}</span> : null}</>
    },
    {
      key: 'v', name: 'Valorisation', hint: 'Valeur intrinsèque face au cours (DCF, DDM, multiples)',
      position: c.valorisation.percentile,
      detail: (
        <span className="flex flex-wrap items-center gap-x-2">
          {[notes.dcf != null && `DCF ${notes.dcf}/100`, notes.ddm != null && `DDM ${notes.ddm}/100`, notes.multiples != null && `multiples ${notes.multiples}/100`].filter(Boolean).join(' · ')}
          {valuationLink && (
            <Link to={valuationLink.to} className="inline-flex items-center gap-0.5 font-semibold text-navy-700 hover:underline">
              feuille de calcul {valuationLink.locked ? <Lock className="h-3 w-3" aria-label="réservé aux abonnés" /> : <ChevronRight className="h-3 w-3" />}
            </Link>
          )}
        </span>
      )
    },
    {
      key: 'r', name: 'Derniers résultats', hint: 'Dernier arrêté publié comparé à la même période de l\'an passé',
      position: c.resultats.percentile,
      detail: c.resultats.period ? <>{c.resultats.period} : CA <b>{fmtPct(c.resultats.revenueYoY)}</b>, résultat net <b>{fmtPct(c.resultats.netIncomeYoY)}</b> sur un an{c.resultats.impliedRevenueGrowth != null && <> · exercice implicite <b>{fmtPct(c.resultats.impliedRevenueGrowth)}</b></>}</> : null
    },
    {
      key: 't', name: 'Tendance', hint: 'Performance du cours sur 6 mois',
      position: c.tendance.percentile,
      detail: <>Cours <b>{fmtPct(c.tendance.return6m)}</b> sur 6 mois</>
    }
  ];
  const lvl = data.trackRecord.outOfSample.h13.levels.find((l) => l.level === r.level);

  return (
    <div className="space-y-5">
      {/* Note et composantes */}
      <div className="border-y border-navy-700/10 py-5">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-center text-center md:w-52">
            <ScoreRing score={r.note} color={st.hex} />
            <span className={`mt-2 rounded-full px-3 py-1 text-xs font-bold capitalize ${st.chip}`}>{r.level}</span>
            <p className="mt-2 text-[12px] leading-snug text-slate-600">
              Meilleure situation que <b>{r.note} %</b> de celles observées sur la BRVM depuis 3 ans
            </p>
            {r.rank != null && <p className="mt-1 text-[11px] text-slate-400">{r.rank}<sup>{r.rank === 1 ? 'er' : 'e'}</sup> sur {r.universe} titres cette semaine</p>}
          </div>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Quatre composantes, poids égaux · position sur 100</p>
            {comps.map((x) => <ComponentRow key={x.key} c={x} />)}
            {!comps.length && (
              <PlanLock feature="score.detail" requiredPlan="investisseur" title="Voyez ce qui tire la note vers le haut ou vers le bas" className="mt-2">
                Le détail des fondamentaux, de la valorisation, des derniers résultats et de la tendance, avec la fiabilité des données.
              </PlanLock>
            )}
          </div>
        </div>
        {lvl && (
          <p className="mt-4 rounded-lg border-l-2 border-brand-500 bg-brand-50/40 px-3 py-2 text-[13px] text-slate-700">
            <b className="capitalize">{r.level}</b> : sur 2024-2026, {Math.round(lvl.upShare * 100)} % des titres à ce niveau étaient en hausse trois mois plus tard
            (contre {Math.round(data.trackRecord.outOfSample.h13.allUpShare * 100)} % pour l'ensemble), et {Math.round(lvl.beatMedianShare * 100)} % ont fait mieux que le titre médian.
          </p>
        )}
      </div>

      {/* Zones */}
      <div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Niveaux</p>
        <div className="flex flex-wrap gap-1.5">
          {LEVELS.map((z) => {
            const active = z.level === r.level;
            const s = LEVEL_STYLE[z.level];
            return (
              <div key={z.level} className="min-w-[64px] flex-1 rounded-lg px-2 py-2 text-center" style={{ background: s.bg, color: s.fg, boxShadow: active ? `0 0 0 2px ${s.fg}` : undefined }}>
                <p className="text-[11px] font-semibold">{z.range}</p>
                <p className="mt-0.5 text-[10px] capitalize">{z.level}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Fiabilité */}
      {r.reliability && <div className="rounded-lg border border-navy-700/10 px-4 py-3">
        <p className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-navy-900"><Info className="h-4 w-4 text-navy-600" /> Fiabilité</p>
        <ul className="space-y-0.5 text-[12px] text-slate-600">
          <li>Dernière publication : {r.reliability.lastPublication ? <>{new Date(r.reliability.lastPublication).toLocaleDateString('fr-FR')} <span className="text-slate-400">— {r.reliability.lastPublicationTitle}</span></> : 'non référencée'}</li>
          {r.reliability.zeroVolumeShare3m != null && <li>Séances sans échange sur 3 mois : {Math.round(r.reliability.zeroVolumeShare3m * 100)} %</li>}
          {r.reliability.warnings.map((w) => <li key={w} className="flex gap-1.5 text-orange-800"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />{w}</li>)}
          <li className="text-slate-400">Note du {new Date(data.asOf).toLocaleDateString('fr-FR')} · horizon de lecture 3 à 6 mois</li>
        </ul>
      </div>}

      {/* Limites */}
      <div className="rounded-r-lg border-l-4 border-brand-500 bg-brand-50/50 px-4 py-3 text-[12px] text-brand-900">
        <button onClick={() => setShowLimits((x) => !x)} className="flex w-full items-center justify-between font-semibold" aria-expanded={showLimits}>
          Ce que le score ne dit pas {showLimits ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        {showLimits && (
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {data.trackRecord.limits.map((l) => <li key={l}>{l}</li>)}
            <li>{data.trackRecord.example2025.lesson}</li>
          </ul>
        )}
        <p className="mt-2">
          Aide à la décision pédagogique, pas un conseil d'investissement.{' '}
          <Link to="/score-simba" className="font-semibold text-navy-700 underline">Tous les titres, méthode et suivi en direct</Link>
        </p>
      </div>
    </div>
  );
}
