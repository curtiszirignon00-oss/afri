// Page Indices BRVM (charte du logo).
// Indices en Tableau ou en Cartes, groupés : principaux · sectoriels · anciens indices non actualisés.
// Un clic sur un indice ouvre son graphique juste en dessous (sans remonter la page).
import { Fragment, useMemo, useState, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, LayoutGrid, LineChart, Loader2, Table2 } from 'lucide-react';
import { apiFetch } from '../hooks/useApi';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import MarketHours from './markets/MarketHours';
import { fmt2, fmtPct, sparkPath, toneChip, toneFill, toneStroke, toneText } from './markets/screenerUtils';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/indices';

// lightweight-charts (~150 Ko) n'est chargé que pour afficher le graphique
const IndexChart = lazyWithRetry(() => import('./IndexChart'));

interface IndexItem {
  index_name: string;
  value: number;
  daily_change_percent: number;
  date: string;
  history_since: string | null;
  perf: { '1W': number | null; '1M': number | null; '3M': number | null; YTD: number | null; '1Y': number | null };
  low52: number | null;
  high52: number | null;
  spark: { '1M': number[]; '1Y': number[] };
}

// ── Libellés & groupes ──────────────────────────────────────────────────────
const LABELS: Record<string, string> = {
  'BRVM COMPOSITE': 'BRVM Composite',
  'BRVM 30': 'BRVM 30',
  'BRVM - PRESTIGE': 'BRVM Prestige',
  'BRVM - PRINCIPAL': 'BRVM Principal',
  'BRVM - CONSOMMATION DE BASE': 'Consommation de base',
  'BRVM - CONSOMMATION DISCRETIONNAIRE': 'Consommation discrétionnaire',
  'BRVM - ENERGIE': 'Énergie',
  'BRVM - INDUSTRIELS': 'Industriels',
  'BRVM - SERVICES FINANCIERS': 'Services financiers',
  'BRVM - SERVICES PUBLICS': 'Services publics',
  'BRVM - TELECOMMUNICATIONS': 'Télécommunications',
  'BRVM - AGRICULTURE': 'Agriculture',
  'BRVM - AUTRES SECTEURS': 'Autres secteurs',
  'BRVM - DISTRIBUTION': 'Distribution',
  'BRVM - FINANCE': 'Finance',
  'BRVM - INDUSTRIE': 'Industrie',
  'BRVM - TRANSPORT': 'Transport',
};
const label = (n: string) => LABELS[n] ?? n.replace(/^BRVM - /, '');

const MAIN = ['BRVM COMPOSITE', 'BRVM 30', 'BRVM - PRESTIGE', 'BRVM - PRINCIPAL'];
const SECTORS = ['BRVM - SERVICES FINANCIERS', 'BRVM - TELECOMMUNICATIONS', 'BRVM - CONSOMMATION DE BASE', 'BRVM - CONSOMMATION DISCRETIONNAIRE', 'BRVM - INDUSTRIELS', 'BRVM - ENERGIE', 'BRVM - SERVICES PUBLICS'];

const ABOUT: Record<string, string> = {
  'BRVM COMPOSITE': 'Toutes les actions cotées à la BRVM : le baromètre général du marché.',
  'BRVM 30': 'Les 30 actions les plus liquides du marché — l’indice de référence des investisseurs.',
  'BRVM - PRESTIGE': 'Les sociétés du compartiment Prestige, le segment aux exigences les plus élevées (taille, rentabilité, transparence).',
  'BRVM - PRINCIPAL': 'Les sociétés du compartiment Principal de la cote.',
};

/** Indice figé : aucune variation sur 1 semaine, 1 mois et 3 mois (plus publié par la BRVM). */
const isFrozen = (i: IndexItem) => i.daily_change_percent === 0 && i.perf['1W'] === 0 && i.perf['1M'] === 0 && (i.perf['3M'] === 0 || i.perf['3M'] == null);

const fmtValue = (i: IndexItem) => fmt2(i.value);

type Display = 'table' | 'cards';

export default function IndicesPage() {
  const [display, setDisplay] = useState<Display>('table');
  const [selected, setSelected] = useState<string | null>(null);
  const [showFrozen, setShowFrozen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['indices-screener'],
    queryFn: () => apiFetch<{ as_of: string; items: IndexItem[] }>('/indices/screener'),
    staleTime: 5 * 60_000,
  });
  const items = data?.items ?? [];

  const groups = useMemo(() => {
    const by = new Map(items.map(i => [i.index_name, i]));
    const pick = (names: string[]) => names.map(n => by.get(n)).filter((i): i is IndexItem => !!i && !isFrozen(i));
    // Seulement les indices BRVM (ni Sikafinance, ni capitalisation)
    const frozen = items.filter(i => i.index_name.startsWith('BRVM') && isFrozen(i));
    return [
      { key: 'main', title: 'Indices principaux', list: pick(MAIN) },
      { key: 'sectors', title: 'Indices sectoriels', list: pick(SECTORS) },
      { key: 'frozen', title: 'Anciens indices (non actualisés)', list: frozen },
    ].filter(g => g.list.length > 0);
  }, [items]);

  const latest = items[0];
  const lastDate = latest ? new Date(latest.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const since = items.find(i => i.history_since)?.history_since;
  const sinceLabel = since ? new Date(since).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  // Colonnes YTD / 1 an affichées seulement quand l'historique le permet
  const hasYTD = items.some(i => i.perf.YTD != null);
  const has1Y = items.some(i => i.perf['1Y'] != null);

  const choose = (name: string) => setSelected(cur => (cur === name ? null : name));

  /** Graphique d'un indice, ouvert sous sa ligne ou sa carte. */
  const chartPanel = (i: IndexItem) => (
    <div className="rounded-xl bg-white ring-1 ring-navy-700/10 overflow-hidden">
      <div className="h-1 bg-brand-500" aria-hidden="true" />
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <p className="text-lg font-extrabold text-navy-700">{label(i.index_name)}</p>
            {ABOUT[i.index_name] && <p className="text-sm text-slate-500 max-w-xl">{ABOUT[i.index_name]}</p>}
          </div>
          <button type="button" onClick={() => setSelected(null)} className="text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">Fermer</button>
        </div>
        <Suspense fallback={<div className="flex items-center justify-center h-[350px]"><Loader2 className="w-8 h-8 text-brand-500 animate-spin" /></div>}>
          <IndexChart key={i.index_name} indexName={i.index_name} />
        </Suspense>
      </div>
    </div>
  );

  const perfCols: { key: keyof IndexItem['perf'] | 'd'; label: string }[] = [
    { key: 'd', label: '1 jour' },
    { key: '1W', label: '1 sem.' },
    { key: '1M', label: '1 mois' },
    { key: '3M', label: '3 mois' },
    ...(hasYTD ? [{ key: 'YTD' as const, label: 'Depuis janv.' }] : []),
    ...(has1Y ? [{ key: '1Y' as const, label: '1 an' }] : []),
  ];
  const perfOf = (i: IndexItem, k: typeof perfCols[number]['key']) => (k === 'd' ? i.daily_change_percent : i.perf[k]);

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <Helmet>
        <title>Indices BRVM — Composite, BRVM 30, Prestige et indices sectoriels | AfriBourse</title>
        <meta name="description" content="Tous les indices de la BRVM : BRVM Composite, BRVM 30, BRVM Prestige, BRVM Principal et indices sectoriels, avec leurs performances et graphiques historiques." />
        <meta name="keywords" content="indice brvm, brvm composite, brvm 30, brvm prestige, brvm principal, indices sectoriels brvm, brvm aujourd'hui, performance brvm, bourse afrique ouest, UEMOA" />
        <link rel="canonical" href={`${SITE_URL}/indices`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="Indices BRVM — Composite, BRVM 30, Prestige | AfriBourse" />
        <meta property="og:description" content="Tous les indices de la BRVM avec performances et graphiques." />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content={`${SITE_URL}/indices`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:image" content={OG_IMAGE} />
        <script type="application/ld+json">{JSON.stringify({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          "itemListElement": [
            { "@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.africbourse.com/" },
            { "@type": "ListItem", "position": 2, "name": "Marchés", "item": "https://www.africbourse.com/markets" },
            { "@type": "ListItem", "position": 3, "name": "Indices BRVM", "item": "https://www.africbourse.com/indices" }
          ]
        })}</script>
      </Helmet>

      <MarketHours />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 space-y-6">
        <Link to="/markets" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-700 transition-colors">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Marchés
        </Link>

        {/* En-tête */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-2">
              <span className="h-0.5 w-7 bg-brand-500" aria-hidden="true" /> Bourse Régionale des Valeurs Mobilières
            </p>
            <h1 className="text-3xl md:text-[40px] font-extrabold text-navy-700 tracking-tight leading-tight">Indices BRVM</h1>
            <p className="mt-1 text-[15px] text-slate-500">
              {groups.length ? `${groups.filter(g => g.key !== 'frozen').reduce((t, g) => t + g.list.length, 0)} indices suivis` : 'Indices'}{lastDate ? ` · séance du ${lastDate}` : ''}
            </p>
          </div>
          <div className="flex gap-1 rounded-lg bg-navy-700/[0.06] p-1" role="group" aria-label="Affichage">
            {([['table', 'Tableau', Table2], ['cards', 'Cartes', LayoutGrid]] as const).map(([k, l, Icon]) => (
              <button key={k} type="button" aria-pressed={display === k} onClick={() => setDisplay(k)}
                className={`flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold transition cursor-pointer ${display === k ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-white'}`}>
                <Icon className="w-4 h-4" aria-hidden="true" /> {l}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-24" role="status"><Loader2 className="w-8 h-8 text-brand-500 animate-spin" /></div>
        ) : !items.length ? (
          <p className="py-16 text-center text-slate-500 border-y border-navy-700/10">Aucune donnée d'indice disponible pour le moment.</p>
        ) : (
          <>
            {/* Groupes d'indices */}
            {groups.map(g => {
              const frozen = g.key === 'frozen';
              if (frozen && !showFrozen) {
                return (
                  <button key={g.key} type="button" onClick={() => setShowFrozen(true)}
                    className="flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-navy-700 cursor-pointer">
                    <ChevronDown className="w-4 h-4" aria-hidden="true" /> Voir les {g.list.length} anciens indices sectoriels (plus publiés par la BRVM)
                  </button>
                );
              }
              return (
                <section key={g.key} aria-label={g.title} className="space-y-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className={`text-xl font-extrabold ${frozen ? 'text-slate-500' : 'text-navy-700'}`}>{g.title}</h2>
                    <span className="text-[13px] text-slate-500">{g.list.length} indice{g.list.length > 1 ? 's' : ''}</span>
                  </div>

                  {display === 'table' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] border-collapse">
                        <thead>
                          <tr className="border-b-2 border-navy-700">
                            <th scope="col" className="py-3 pr-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">Indice</th>
                            <th scope="col" className="py-3 px-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">1 mois</th>
                            <th scope="col" className="py-3 px-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500">Valeur</th>
                            {perfCols.map(c => <th key={c.key} scope="col" className="py-3 px-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap">{c.label}</th>)}
                            <th scope="col" className="py-3 pl-3"><span className="sr-only">Graphique</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {g.list.map(i => {
                            const isSel = i.index_name === selected;
                            const pts = i.spark['1M'];
                            return (
                              <Fragment key={i.index_name}>
                              <tr onClick={() => choose(i.index_name)} aria-expanded={isSel} className={`border-b border-navy-700/10 cursor-pointer transition-colors ${isSel ? 'bg-white' : 'hover:bg-white'}`}>
                                <th scope="row" className="py-3 pr-3 text-left">
                                  <span className={`relative block pl-3 text-sm font-bold ${isSel ? 'text-brand-700' : 'text-navy-700'}`}>
                                    {isSel && <span className="absolute left-0 top-0.5 bottom-0.5 w-0.5 rounded-full bg-brand-500" aria-hidden="true" />}
                                    {label(i.index_name)}
                                  </span>
                                </th>
                                <td className="py-3 px-3">
                                  {pts.length > 1 && (
                                    <svg width="96" height="28" viewBox="0 0 96 28" role="img" aria-label={`Tendance sur un mois : ${fmtPct(i.perf['1M'])}`}>
                                      <path d={sparkPath(pts, 96, 28)} fill="none" stroke={toneStroke(i.perf['1M'])} strokeWidth="1.6" strokeLinejoin="round" />
                                    </svg>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right text-sm font-bold text-navy-700 tabular-nums whitespace-nowrap">{fmtValue(i)}</td>
                                {perfCols.map(c => {
                                  const v = perfOf(i, c.key);
                                  return <td key={c.key} className={`py-3 px-3 text-right text-sm font-semibold tabular-nums ${toneText(v)}`}>{fmtPct(v)}</td>;
                                })}
                                <td className="py-3 pl-3 text-right">
                                  <button type="button" onClick={e => { e.stopPropagation(); choose(i.index_name); }} aria-label={`${isSel ? 'Fermer' : 'Afficher'} le graphique de ${label(i.index_name)}`}
                                    className={`inline-flex w-8 h-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${isSel ? 'bg-navy-700 text-white' : 'ring-1 ring-navy-700/15 text-slate-500 hover:text-navy-700'}`}>
                                    <LineChart className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                              {isSel && (
                                <tr className="border-b border-navy-700/10">
                                  <td colSpan={perfCols.length + 4} className="py-4">{chartPanel(i)}</td>
                                </tr>
                              )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3.5">
                      {g.list.map(i => {
                        const isSel = i.index_name === selected;
                        const pts = i.spark['1M'];
                        const line = sparkPath(pts, 260, 56);
                        return (
                          <Fragment key={i.index_name}>
                          <button type="button" onClick={() => choose(i.index_name)} aria-expanded={isSel}
                            className={`text-left flex flex-col gap-3 rounded-xl bg-white p-4 transition cursor-pointer ${isSel ? 'ring-2 ring-brand-400' : 'ring-1 ring-navy-700/10 hover:ring-navy-700/25 hover:shadow-lg hover:shadow-navy-900/5'}`}>
                            <div className="flex justify-between gap-2">
                              <span className="text-[15px] font-extrabold text-navy-700 leading-snug">{label(i.index_name)}</span>
                              <span className={`self-start rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums ${toneChip(i.daily_change_percent)}`}>{fmtPct(i.daily_change_percent)}</span>
                            </div>
                            <span className="text-2xl font-extrabold text-navy-700 tabular-nums">{fmtValue(i)}</span>
                            {pts.length > 1 && (
                              <svg width="100%" height="56" viewBox="0 0 260 56" preserveAspectRatio="none" role="img" aria-label={`Tendance sur un mois : ${fmtPct(i.perf['1M'])}`}>
                                <path d={`${line}L260 56L0 56Z`} fill={toneFill(i.perf['1M'])} />
                                <path d={line} fill="none" stroke={toneStroke(i.perf['1M'])} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                              </svg>
                            )}
                            <span className="flex justify-between border-t border-navy-700/[0.07] pt-2.5 text-xs text-slate-500">
                              <span>1 sem. <strong className={toneText(i.perf['1W'])}>{fmtPct(i.perf['1W'])}</strong></span>
                              <span>1 mois <strong className={toneText(i.perf['1M'])}>{fmtPct(i.perf['1M'])}</strong></span>
                              <span>3 mois <strong className={toneText(i.perf['3M'])}>{fmtPct(i.perf['3M'])}</strong></span>
                            </span>
                          </button>
                          {isSel && <div className="col-span-full">{chartPanel(i)}</div>}
                          </Fragment>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            {/* Repères */}
            <section className="pt-6 border-t border-navy-700/10 grid md:grid-cols-2 gap-x-10 gap-y-4" aria-label="À propos des indices">
              <div>
                <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-3">
                  <span className="h-0.5 w-7 bg-brand-500" aria-hidden="true" /> À propos des indices
                </p>
                <dl className="space-y-3">
                  {MAIN.map(n => (
                    <div key={n}>
                      <dt className="font-bold text-navy-700">{label(n)}</dt>
                      <dd className="text-sm text-slate-600">{ABOUT[n]}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="text-sm text-slate-500 space-y-2 md:pt-8">
                <p>Les indices sectoriels suivent la classification actuelle de la BRVM. Les anciens indices sectoriels (Agriculture, Distribution, Finance, Industrie, Transport…) ne sont plus publiés : leurs valeurs sont figées.</p>
                <p>Performances calculées sur les séances de cotation{sinceLabel ? `, à partir de notre historique disponible depuis le ${sinceLabel}` : ''}. Les performances sur 1 an s'afficheront dès que l'historique couvrira la période.</p>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
