import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { Loader2, TrendingUp } from 'lucide-react';
import { fetchGLiveTrack, fetchGScoreBoard, fmtPct, LEVEL_STYLE } from '../services/gscoreApi';
import PlanLock from '../components/plan/PlanLock';
import { EMPTY_SCORE_FILTERS, ScoreFilters, applyScoreFilters } from '../components/gscore/ScoreFilters';
import { GTrackRecord } from '../components/gscore/GTrackRecord';

/**
 * /score-simba — Score SIMBA de toutes les actions BRVM, méthode, bilan historique (hors
 * échantillon d'abord, mauvaises années comprises) et suivi en direct depuis le lancement.
 */
export default function GRankingPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['gscore-board'], queryFn: fetchGScoreBoard, staleTime: 15 * 60 * 1000 });
  const avg = data?.rows.length ? Math.round(data.rows.reduce((a, r) => a + r.note, 0) / data.rows.length) : null;
  const avgText = avg == null ? '' : avg < 40
    ? 'Les titres sont, dans l\'ensemble, moins bien placés qu\'en moyenne sur les 3 dernières années.'
    : avg > 60 ? 'Les titres sont, dans l\'ensemble, mieux placés qu\'en moyenne sur les 3 dernières années.'
    : 'Les titres sont, dans l\'ensemble, dans leur moyenne des 3 dernières années.';
  const { data: live } = useQuery({ queryKey: ['gscore-live'], queryFn: fetchGLiveTrack, staleTime: 60 * 60 * 1000 });
  const [sector, setSector] = useState('');
  const sectors = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.sector).filter(Boolean) as string[])].sort(), [data]);
  const [filters, setFilters] = useState(EMPTY_SCORE_FILTERS);
  const ranked = data?.access === 'ranking';
  const detailed = data?.access !== 'note';
  const rows = applyScoreFilters((data?.rows ?? []).filter((r) => !sector || r.sector === sector), data?.filters ? filters : EMPTY_SCORE_FILTERS);

  return (
    <div className="min-h-screen bg-slate-50">
      <Helmet>
        <title>Score SIMBA des actions BRVM | AfriBourse</title>
        <meta name="description" content="Le Score SIMBA note chaque action de la BRVM sur quatre critères : fondamentaux, valorisation, derniers résultats et tendance. Méthode et performances publiées." />
      </Helmet>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-6">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-navy-700"><TrendingUp className="h-6 w-6 text-brand-600" /> Score SIMBA des actions BRVM</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Chaque action est notée de 0 à 100 sur quatre critères à poids égaux. La note est absolue : 80 veut dire « meilleure situation que
            80 % de celles observées sur la BRVM depuis 3 ans », quel que soit le reste du marché. C'est une aide à la décision sur 3 à 6 mois,
            pas une recommandation d'achat.
          </p>
          {data && <p className="mt-1 text-xs text-slate-500">Notes du {new Date(data.asOf).toLocaleDateString('fr-FR')} · {data.universe} titres notés · référence : {new Date(data.referenceWindow.from).toLocaleDateString('fr-FR')} → {new Date(data.referenceWindow.to).toLocaleDateString('fr-FR')}</p>}
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-6">
        {avg != null && (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
            Note moyenne du marché cette semaine : <b>{avg}/100</b>. {avgText}{' '}
            <span className="text-slate-500">Repère de contexte : dans nos tests, cette moyenne n'a pas annoncé de façon fiable la direction du marché.</span>
          </p>
        )}

        {/* Classement */}
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-navy-900">Notes de la semaine</h2>
            <label className="text-sm text-slate-600">
              Secteur{' '}
              <select value={sector} onChange={(e) => setSector(e.target.value)} className="ml-1 rounded-md border border-slate-300 px-2 py-1 text-sm">
                <option value="">Tous</option>
                {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          {isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
          {error && <p className="py-6 text-sm text-slate-500">Le classement n'a pas pu être chargé.</p>}
          {data && (data.filters
            ? <ScoreFilters value={filters} onChange={setFilters} count={rows.length} total={data.rows.length} />
            : (
              <PlanLock feature="score.filters" requiredPlan="pro" title={ranked ? 'Filtrez les titres par note et par composante' : 'Classez et filtrez les titres par Score SIMBA'} className="mb-4">
                Gardez seulement les titres qui répondent à vos critères : note minimale, fondamentaux, valorisation, derniers résultats, tendance.
              </PlanLock>
            ))}
          {data && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-slate-500">
                    {ranked && <th className="py-2 pr-3 font-medium">Rang</th>}
                    <th className="py-2 pr-3 font-medium">Titre</th>
                    <th className="py-2 pr-3 text-right font-medium">Note</th>
                    <th className="py-2 pr-3 font-medium">Niveau</th>
                    {detailed && <>
                    <th className="py-2 pr-3 text-right font-medium">Fondamentaux</th>
                    <th className="py-2 pr-3 text-right font-medium">Valorisation</th>
                    <th className="py-2 pr-3 text-right font-medium">Derniers résultats</th>
                    <th className="py-2 pr-3 text-right font-medium">Tendance 6 mois</th>
                    <th className="py-2 font-medium">À vérifier</th>
                    </>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.symbol} className="hover:bg-slate-50">
                      {ranked && <td className="py-2 pr-3 tabular-nums text-slate-500">{r.rank}</td>}
                      <td className="py-2 pr-3"><Link to={`/stock/${r.symbol}`} className="font-semibold text-navy-700 hover:underline">{r.symbol}</Link> <span className="text-xs text-slate-500">{r.name}</span></td>
                      <td className="py-2 pr-3 text-right font-bold tabular-nums text-navy-900">{r.note}</td>
                      <td className="py-2 pr-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_STYLE[r.level].chip}`}>{r.level}</span></td>
                      {r.components && [r.components.fondamentaux.percentile, r.components.valorisation.percentile, r.components.resultats.percentile, r.components.tendance.percentile].map((p, i) => (
                        <td key={i} className="py-2 pr-3 text-right tabular-nums text-slate-700">{p ?? '—'}</td>
                      ))}
                      {r.reliability && <td className="py-2 text-xs text-orange-800">{r.reliability.warnings.map((w) => w.split(' :')[0]).join(' · ')}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <p className="py-6 text-sm text-slate-500">Aucun titre ne répond à ces critères. Baissez une note minimale ou effacez les filtres.</p>}
              {detailed && <p className="mt-2 text-[11px] text-slate-500">Composantes en position sur 100 par rapport aux 3 dernières années (100 = meilleur). « — » : donnée absente, composante non utilisée.</p>}
            </div>
          )}
        </section>

        {/* Méthode */}
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-2 text-lg font-bold text-navy-900">Méthode</h2>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
            <li><strong>Fondamentaux</strong> : PER, PBR, ROE, marge nette, rendement du dividende et dette, à partir des derniers comptes publiés.</li>
            <li><strong>Valorisation</strong> : notes DCF, DDM et multiples, chacune comparée au potentiel médian du marché.</li>
            <li><strong>Derniers résultats</strong> : croissance du chiffre d'affaires et du résultat net du dernier arrêté (trimestre, semestre, 9 mois) sur la même période de l'an passé, et croissance de l'exercice qu'implique la saisonnalité habituelle du titre.</li>
            <li><strong>Tendance</strong> : performance du cours sur 6 mois.</li>
          </ol>
          <p className="mt-2 text-sm text-slate-700">
            Chaque critère est placé dans la distribution de tous les titres de la BRVM sur les 3 dernières années (position de 0 à 100) ;
            dans une composante, seuls les critères disponibles comptent (une banque n'est pas pénalisée faute de DCF, une entreprise
            faute de multiples bancaires). Les composantes disponibles sont moyennées à poids égaux avec une composante neutre fictive :
            moins un titre est documenté, plus sa note revient vers 50. Aucun paramètre n'est ajusté sur les performances passées. Ce score
            est enfin placé dans sa propre distribution des 3 dernières années : c'est la note. Un DCF négatif (valeur d'entreprise
            inférieure à la dette nette) n'est pas utilisé, mais il est signalé.
            Une note ne dépend donc pas des autres titres de la semaine. Seules des données publiées avant la date de la note sont utilisées.
          </p>
          <p className="mt-2 text-sm text-slate-700">
            Comment ce score a été choisi : huit variantes ont été définies à l'avance et comparées sur 2019-2023 ; la meilleure a ensuite été
            confirmée sur 2024-2026, période qui n'avait pas servi au choix. Des modèles d'apprentissage (forêts aléatoires, LightGBM, régressions)
            ont aussi été testés : aucun ne fait mieux, ils ne sont donc pas utilisés.
          </p>
        </section>

        {/* Bilan historique */}
        {data && (
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-2 text-lg font-bold text-navy-900">Bilan historique</h2>
            <GTrackRecord track={data.trackRecord} />
            <h3 className="mb-1 mt-5 text-sm font-semibold text-navy-900">Année par année (3 mois)</h3>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="py-1.5 pr-3 font-medium">Année</th><th className="py-1.5 pr-3 text-right font-medium">Corrélation de rangs</th><th className="py-1.5 pr-3 text-right font-medium">« Très favorable » en hausse</th><th className="py-1.5 text-right font-medium">« Très défavorable » en hausse</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.trackRecord.byYear.map((y) => (
                    <tr key={y.year} className={y.rankCorrelation < 0 ? 'bg-red-50/50' : ''}>
                      <td className="py-1.5 pr-3">{y.year}{y.year >= 2024 ? ' (hors échantillon)' : ''}</td>
                      <td className={`py-1.5 pr-3 text-right tabular-nums ${y.rankCorrelation < 0 ? 'text-red-700' : ''}`}>{y.rankCorrelation.toFixed(2).replace('.', ',')}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{Number.isFinite(y.topUpShare) ? `${Math.round(y.topUpShare * 100)} %` : '—'}</td>
                      <td className="py-1.5 text-right tabular-nums">{Number.isFinite(y.bottomUpShare) ? `${Math.round(y.bottomUpShare * 100)} %` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-semibold text-navy-900">Exemple : si on avait suivi le score en 2025</p>
              <p className="mt-1">
                Le 3 janvier 2025, les dix premiers étaient {data.trackRecord.example2025.top10.join(', ')}. Sur les trois mois suivants, ils ont gagné
                {' '}{fmtPct(data.trackRecord.example2025.top10Return13w, false)} contre {fmtPct(data.trackRecord.example2025.allReturn13w, false)} pour l'ensemble des titres.
                Mais sur l'année, un portefeuille des dix premiers revu chaque trimestre a fait {fmtPct(data.trackRecord.example2025.quarterlyPortfolio2025, false)},
                moins bien que le marché ({fmtPct(data.trackRecord.example2025.market2025, false)}) : {data.trackRecord.example2025.lesson.split(' : ')[0].toLowerCase()}.
              </p>
            </div>
          </section>
        )}

        {/* Suivi en direct */}
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-2 text-lg font-bold text-navy-900">Suivi en direct</h2>
          <p className="text-sm text-slate-700">
            Chaque vendredi, les notes sont figées et enregistrées. On mesure ensuite ce qu'ont fait les dix premiers par rapport à l'ensemble :
            ce suivi ne peut pas être ajusté après coup.
          </p>
          {!live?.points.length ? (
            <p className="mt-2 text-sm text-slate-500">Premier instantané enregistré vendredi prochain après la clôture.</p>
          ) : (
            <table className="mt-3 min-w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="py-1.5 pr-3 font-medium">Notes du</th><th className="py-1.5 pr-3 font-medium">Dix premiers</th><th className="py-1.5 pr-3 text-right font-medium">Depuis : dix premiers</th><th className="py-1.5 text-right font-medium">Ensemble</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {live.points.slice().reverse().map((p) => (
                  <tr key={p.date}><td className="py-1.5 pr-3">{new Date(p.date).toLocaleDateString('fr-FR')}</td><td className="py-1.5 pr-3 text-xs text-slate-600">{p.top10.length ? p.top10.join(', ') : 'Formule Pro'}</td><td className="py-1.5 pr-3 text-right tabular-nums">{fmtPct(p.top10Return)}</td><td className="py-1.5 text-right tabular-nums">{fmtPct(p.allReturn)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {/* Limites */}
        {data && (
          <section className="rounded-xl border-l-4 border-brand-500 bg-brand-50/50 p-4 text-sm text-brand-900">
            <h2 className="mb-1 font-bold">Ce que le score ne dit pas</h2>
            <ul className="list-disc space-y-1 pl-5">{data.trackRecord.limits.map((l) => <li key={l}>{l}</li>)}</ul>
            <p className="mt-2">Contenu pédagogique : il ne constitue ni un conseil en investissement ni une recommandation personnalisée.</p>
          </section>
        )}
      </main>
    </div>
  );
}
