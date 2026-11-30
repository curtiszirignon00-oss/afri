import { useState } from 'react';
import { fmtPct, LEVEL_STYLE, type GLevel, type TrackRecord } from '../../services/gscoreApi';

/**
 * Bilan historique du Score SIMBA par niveau, hors échantillon (2024-2026) par défaut.
 * `highlight` met en évidence le niveau du titre consulté.
 */
export function GTrackRecord({ track, highlight, compact = false }: { track: TrackRecord; highlight?: GLevel; compact?: boolean }) {
  const [h, setH] = useState<'h13' | 'h26'>('h13');
  const [scope, setScope] = useState<'oos' | 'full'>('oos');
  const data = scope === 'oos' ? track.outOfSample[h] : track.fullPeriod[h];
  const btn = (active: boolean) => `px-2.5 py-1 text-[11px] font-semibold transition-colors ${active ? 'bg-navy-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-md border border-slate-200" role="group" aria-label="Horizon">
          <button className={btn(h === 'h13')} onClick={() => setH('h13')} aria-pressed={h === 'h13'}>à 3 mois</button>
          <button className={`${btn(h === 'h26')} border-l border-slate-200`} onClick={() => setH('h26')} aria-pressed={h === 'h26'}>à 6 mois</button>
        </div>
        {!compact && (
          <div className="inline-flex overflow-hidden rounded-md border border-slate-200" role="group" aria-label="Période">
            <button className={btn(scope === 'oos')} onClick={() => setScope('oos')} aria-pressed={scope === 'oos'}>2024-2026 (hors échantillon)</button>
            <button className={`${btn(scope === 'full')} border-l border-slate-200`} onClick={() => setScope('full')} aria-pressed={scope === 'full'}>2019-2026</button>
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-[13px]">
          <thead>
            <tr className="border-b border-navy-700/10 text-left text-[10px] uppercase tracking-wider text-slate-400">
              <th className="py-1.5 pr-3 font-semibold">Niveau</th>
              <th className="py-1.5 pr-3 text-right font-semibold">En hausse</th>
              <th className="py-1.5 pr-3 text-right font-semibold">Mieux que la médiane</th>
              <th className="py-1.5 pr-3 text-right font-semibold">Écart médian</th>
              {!compact && <th className="py-1.5 text-right font-semibold">Cas observés</th>}
            </tr>
          </thead>
          <tbody>
            {data.levels.map((l) => (
              <tr key={l.level} className={`border-b border-navy-700/[0.06] last:border-0 ${highlight === l.level ? 'bg-navy-50/70' : ''}`}>
                <td className="py-1.5 pr-3">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_STYLE[l.level].chip}`}>{l.level}</span>
                  {highlight === l.level && <span className="ml-1.5 text-[11px] font-semibold text-navy-700">← ce titre</span>}
                </td>
                <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{Math.round(l.upShare * 100)} %</td>
                <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{Math.round(l.beatMedianShare * 100)} %</td>
                <td className={`py-1.5 pr-3 text-right font-mono tabular-nums ${l.medianExcess < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{fmtPct(l.medianExcess)}</td>
                {!compact && <td className="py-1.5 text-right font-mono tabular-nums text-slate-500">{l.observations.toLocaleString('fr-FR')}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Sur la même période, {Math.round(data.allUpShare * 100)} % de l'ensemble des titres étaient en hausse {h === 'h13' ? 'à 3 mois' : 'à 6 mois'}.{' '}
        {scope === 'oos' ? track.outOfSample.note : track.fullPeriod.note}
      </p>
    </div>
  );
}
