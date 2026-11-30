import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, ChevronRight } from 'lucide-react';
import { buildAutoValuation, AUTO_PROFILE_LABELS } from '../lib/valuation';
import { fetchAutoOverview, fetchAutoSheet, publishAutoValuation, type AutoOverviewRow } from '../services/valuationApi';
import { formatPerShare, formatUpside } from '../components/valuation/ValuationFormat';

// Administration — valorisations automatiques (scénario de base) des titres cotés.
// Ce tableau montre ce qui alimente la note du pilier fondamental ; les valeurs et
// les potentiels ne sortent pas de l'administration.

const PERIOD_LABEL: Record<string, string> = { T1: 'T1', S1: 'S1', M9: '9M' };

const RELIABILITY_STYLE: Record<string, string> = {
  HAUTE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  MOYENNE: 'bg-amber-50 text-amber-700 border-amber-200',
  FAIBLE: 'bg-red-50 text-red-700 border-red-200'
};

function Note({ value }: { value: number | null }) {
  if (value === null) return <span className="text-slate-300">—</span>;
  const color = value >= 60 ? 'text-emerald-600' : value >= 40 ? 'text-amber-600' : 'text-red-600';
  return <span className={`font-mono font-semibold ${color}`}>{value}</span>;
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export default function AdminValuationsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['auto-valuation-overview'], queryFn: fetchAutoOverview });
  const [progress, setProgress] = useState<{ done: number; total: number; current: string } | null>(null);
  const [report, setReport] = useState<{ ok: number; failures: string[] } | null>(null);

  // Le calcul tourne ici, dans le navigateur, avec le même moteur que la feuille de
  // chaque titre ; le serveur ne fait qu'archiver le résultat.
  async function recomputeAll(rows: AutoOverviewRow[]) {
    if (!window.confirm(`Recalculer et publier la valorisation des ${rows.length} titres ? Les notes du score seront mises à jour.`)) return;
    setReport(null);
    const failures: string[] = [];
    let ok = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const symbol = rows[i].symbol;
      setProgress({ done: i, total: rows.length, current: symbol });
      try {
        const sheet = await fetchAutoSheet(symbol);
        await publishAutoValuation(symbol, buildAutoValuation(sheet.input), sheet.context);
        ok += 1;
      } catch (e) {
        failures.push(`${symbol} : ${e instanceof Error ? e.message : 'erreur'}`);
      }
    }
    setProgress(null);
    setReport({ ok, failures });
    queryClient.invalidateQueries({ queryKey: ['auto-valuation-overview'] });
  }

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Chargement">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }
  if (error || !data) {
    return <div className="mx-auto max-w-3xl px-4 py-16 text-center text-red-600">Impossible de charger les valorisations.</div>;
  }

  const valued = data.filter((r) => r.run).length;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-4 px-4 py-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Administration</p>
            <h1 className="text-2xl font-bold text-navy-700">Valorisations — scénario de base</h1>
            <p className="mt-1 text-sm text-slate-500">
              {valued} titre{valued > 1 ? 's' : ''} valorisé{valued > 1 ? 's' : ''} sur {data.length}. Le public ne voit que la note sur 100 de chaque méthode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => recomputeAll(data)}
            disabled={progress !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
          >
            {progress ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {progress ? `${progress.current} (${progress.done + 1}/${progress.total})` : 'Tout recalculer et publier'}
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6">
        {report && (
          <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${report.failures.length ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            {report.ok} valorisation{report.ok > 1 ? 's' : ''} publiée{report.ok > 1 ? 's' : ''}.
            {report.failures.length > 0 && <> Non calculés : {report.failures.join(' · ')}</>}
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Titre</th>
                <th className="px-3 py-2.5">Méthode</th>
                <th className="px-3 py-2.5">Dernière publication</th>
                <th className="px-3 py-2.5 text-right">DCF</th>
                <th className="px-3 py-2.5 text-right">DDM</th>
                <th className="px-3 py-2.5 text-right">Multiples</th>
                <th className="px-3 py-2.5 text-right">Synthèse</th>
                <th className="px-3 py-2.5 text-right">Cours</th>
                <th className="px-3 py-2.5 text-right">Potentiel</th>
                <th className="px-3 py-2.5 text-center">Notes DCF · DDM · Mult.</th>
                <th className="px-3 py-2.5">Fiabilité</th>
                <th className="px-3 py-2.5">Calculé le</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((row) => {
                const run = row.run;
                const upside = formatUpside(run?.upside);
                return (
                  <tr key={row.symbol} className="hover:bg-slate-50">
                    <td className="px-3 py-2">
                      <Link to={`/admin/valorisations/${row.symbol}`} className="font-semibold text-navy-700 hover:underline">
                        {row.symbol}
                      </Link>
                      <div className="max-w-[180px] truncate text-xs text-slate-500">{row.companyName}</div>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600">
                      {run ? AUTO_PROFILE_LABELS[run.profile] : <span className="text-slate-400">non valorisé</span>}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600">
                      {row.lastInterim ? `${PERIOD_LABEL[row.lastInterim.period]} ${row.lastInterim.year}` : <span className="text-slate-400">aucune</span>}
                      {run && <div className="text-slate-400">base : {run.basis}</div>}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{formatPerShare(run?.values.dcf)}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatPerShare(run?.values.ddm)}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatPerShare(run?.values.multiples)}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{formatPerShare(run?.values.weighted)}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatPerShare(row.price)}</td>
                    <td className={`px-3 py-2 text-right font-mono ${upside.className}`}>{upside.text}</td>
                    <td className="px-3 py-2 text-center">
                      {run ? (
                        <span className="inline-flex gap-2">
                          <Note value={run.scores.dcf} /> · <Note value={run.scores.ddm} /> · <Note value={run.scores.multiples} />
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {run && (
                        <span
                          title={run.reliability.reasons.join(' ; ')}
                          className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${RELIABILITY_STYLE[run.reliability.level]}`}
                        >
                          {run.reliability.level.charAt(0) + run.reliability.level.slice(1).toLowerCase()}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">{run ? fmtDate(run.computedAt) : '—'}</td>
                    <td className="px-3 py-2">
                      <Link to={`/admin/valorisations/${row.symbol}`} aria-label={`Feuille de calcul ${row.symbol}`} className="text-slate-400 hover:text-navy-700">
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
