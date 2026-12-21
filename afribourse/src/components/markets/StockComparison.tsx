// src/components/markets/StockComparison.tsx
// Comparateur d'actions (charte du logo) :
// - vue d'ensemble : radar des piliers (valorisation, rentabilité, croissance, dividende, solidité) ;
// - indicateurs : tableau « indicateur × action » par section, meilleure valeur de chaque ligne en avant ;
// - évolution : cours en base 100.
// Les ratios et l'évolution fondamentale viennent des comptes publiés (5 derniers exercices).
import { Fragment, useState, useRef, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { X, Plus, Search, Trophy, Table2, LineChart as LineIcon, Radar as RadarIcon } from 'lucide-react';
import ComparisonOverview from './ComparisonOverview';
import { fetchAnnualFinancials } from '../../services/stockApi';
import { fetchGScoreBoard } from '../../services/gscoreApi';
import { fetchValuationBoard, VERDICT_LABEL } from '../../services/valuationApi';
import { usePlan } from '../../hooks/usePlan';
import { openComparisonUpgrade } from '../../hooks/useComparisonLimit';
import PlanLock from '../plan/PlanLock';
import { buildProfile, pillarScores, type FundamentalProfile } from '../../utils/comparisonFundamentals';
import ShareButton from './ShareButton';
import ComparisonChart, { COMPARISON_COLORS } from './ComparisonChart';
import type { Stock } from '../../hooks/useApi';
import type { ComparisonPeriod } from './PeriodSelector';
import { getStockLogo } from '../../utils/stockLogos';
import { capOf, fmt1, fmtCap, fmtInt, fmtPct, peOf, sectorLabel, toneText, type ScreenerSeries } from './screenerUtils';

interface StockComparisonProps {
    stocks: Stock[];
    allStocks: Stock[];
    onRemove: (stockId: string) => void;
    onAdd: (stock: Stock) => void;
    onClose: () => void;
    comparisonLimit: number;
    series?: Record<string, ScreenerSeries>;
}

type Metric = {
    label: string;
    hint?: string;
    value: (s: Stock, p: FundamentalProfile) => number | null;
    format: (v: number | null) => string;
    better?: 'high' | 'low';    // sens « meilleur » (absent = pas de classement)
    tone?: boolean;              // couleur hausse / baisse
    /** Affichage particulier (régularité « 5 / 5 », mini-courbe) */
    render?: (s: Stock, p: FundamentalProfile, color: string) => React.ReactNode;
};

type Section = { title: string; metrics: Metric[] };

/** Mini-courbe d'une série annuelle dans une cellule du tableau */
function CellTrend({ values, color }: { values: (number | null)[]; color: string }) {
    const pts = values.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    if (pts.length < 2) return <span className="text-slate-400">—</span>;
    const min = Math.min(...pts.map(x => x.v));
    const max = Math.max(...pts.map(x => x.v));
    const W = 72, H = 22;
    const xs = (i: number) => (i / Math.max(1, values.length - 1)) * (W - 4) + 2;
    const ys = (v: number) => H - 2 - ((v - min) / (max - min || 1)) * (H - 4);
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="ml-auto w-[72px] h-[22px]" aria-hidden="true">
            <polyline points={pts.map(x => `${xs(x.i)},${ys(x.v)}`).join(' ')} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
    );
}

const FIN_YEARS = 5;

/** Cellule « évolution sur 1 an » : la variation en %, et les deux montants en dessous */
function OneYear({ growth, prev, last }: { growth: number | null; prev: number | null; last: number | null }) {
    return (
        <span className="flex flex-col items-end leading-tight">
            <span className={`font-semibold ${toneText(growth)}`}>{fmtPct(growth)}</span>
            {prev !== null && last !== null && (
                <span className="text-[11px] font-normal text-slate-400">{fmtCap(prev * 1e6)} → {fmtCap(last * 1e6)}</span>
            )}
        </span>
    );
}

export default function StockComparison({ stocks, allStocks, onRemove, onAdd, onClose, comparisonLimit, series }: StockComparisonProps) {
    const [tab, setTab] = useState<'overview' | 'table' | 'chart'>('overview');
    const [period, setPeriod] = useState<ComparisonPeriod>(365);
    const [showAdd, setShowAdd] = useState(false);
    const [addSearch, setAddSearch] = useState('');
    const dropdownRef = useRef<HTMLDivElement>(null);

    const canAddMore = stocks.length < comparisonLimit;
    const q = addSearch.toLowerCase();
    const available = allStocks
        .filter(s => !stocks.some(cs => cs.id === s.id))
        .filter(s => !q || s.symbol.toLowerCase().includes(q) || s.company_name.toLowerCase().includes(q));

    useEffect(() => {
        const outside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) { setShowAdd(false); setAddSearch(''); }
        };
        document.addEventListener('mousedown', outside);
        return () => document.removeEventListener('mousedown', outside);
    }, []);

    // Scores et valorisations côte à côte : formule Pro (le serveur n'envoie rien sinon)
    const { limits } = usePlan();
    const proRows = Boolean(limits?.compareScoreAndValuation);
    const { data: board } = useQuery({ queryKey: ['gscore-board'], queryFn: fetchGScoreBoard, staleTime: 15 * 60 * 1000, enabled: proRows });
    const { data: valuations } = useQuery({ queryKey: ['valuation-board'], queryFn: fetchValuationBoard, staleTime: 10 * 60 * 1000, enabled: proRows });
    const scoreOf = (s: Stock) => board?.rows.find(r => r.symbol === s.symbol);
    const valuationOf = (s: Stock) => valuations?.rows.find(r => r.symbol === s.symbol);
    const fmt0 = (v: number | null) => (v === null ? '—' : String(Math.round(v)));

    const f0 = (s: Stock) => s.fundamentals?.[0];
    const sr = (s: Stock) => series?.[s.symbol];

    // Comptes publiés des 5 derniers exercices (même cache que la fiche de l'action)
    const finQueries = useQueries({
        queries: stocks.map(s => ({
            queryKey: ['annual-financials', s.symbol, FIN_YEARS],
            queryFn: () => fetchAnnualFinancials(s.symbol, FIN_YEARS),
            staleTime: 24 * 60 * 60 * 1000,
            gcTime: 7 * 24 * 60 * 60 * 1000,
        })),
    });
    const finLoading = finQueries.some(q => q.isLoading);
    const finKey = finQueries.map(q => q.dataUpdatedAt).join(',');
    const profiles = useMemo(
        () => stocks.map((s, i) => buildProfile(finQueries[i]?.data?.data, {
            price: s.current_price, per: peOf(s), pb: f0(s)?.pb_ratio ?? null,
            dividendYield: (s as Stock & { dividend_yield?: number | null }).dividend_yield ?? f0(s)?.dividend_yield ?? null, roe: f0(s)?.roe ?? null,
        })),
        [stocks, finKey], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const scores = useMemo(() => pillarScores(profiles), [profiles]);
    const profileOf = (s: Stock) => profiles[stocks.findIndex(x => x.id === s.id)];

    const fmtMillions = (v: number | null) => fmtCap(v === null ? null : v * 1e6);
    const pctAbs = (v: number | null) => fmtPct(v, false);
    const ratioOf = (ups: number, steps: number) => (steps > 0 ? (ups / steps) * 100 : null);

    // Période réellement couverte par les comptes comparés (ex. « 2021–2025 »)
    const allYears = profiles.flatMap(p => p.years);
    const growthSpan = allYears.length ? ` (${Math.min(...allYears)}–${Math.max(...allYears)})` : '';
    // Exercices comparés sur 1 an (ex. « 2024 → 2025 ») ; si les titres diffèrent, chaque cellule l'indique
    const lastYears = Array.from(new Set(profiles.map(p => p.lastYear).filter((y): y is number => y !== null)));
    const lastSpan = lastYears.length === 1 ? ` (${lastYears[0] - 1} → ${lastYears[0]})` : '';

    const MARKET_SECTIONS = new Set(['Marché', 'Ratios de valorisation', 'Score SIMBA', 'Valeur estimée, scénario de base']);
    const SECTIONS: Section[] = [
        ...(proRows ? [{
            title: 'Score SIMBA',
            metrics: [
                { label: 'Note globale', hint: 'Sur 100, face à 3 ans de marché', value: (s: Stock) => scoreOf(s)?.note ?? null, format: fmt0, better: 'high' as const },
                { label: 'Fondamentaux', value: (s: Stock) => scoreOf(s)?.components?.fondamentaux.percentile ?? null, format: fmt0, better: 'high' as const },
                { label: 'Valorisation', value: (s: Stock) => scoreOf(s)?.components?.valorisation.percentile ?? null, format: fmt0, better: 'high' as const },
                { label: 'Derniers résultats', value: (s: Stock) => scoreOf(s)?.components?.resultats.percentile ?? null, format: fmt0, better: 'high' as const },
                { label: 'Tendance 6 mois', value: (s: Stock) => scoreOf(s)?.components?.tendance.percentile ?? null, format: fmt0, better: 'high' as const },
            ],
        }, {
            title: 'Valeur estimée, scénario de base',
            metrics: [
                { label: 'Valeur par action', hint: 'Résultat d’un modèle, pas un cours cible', value: (s: Stock) => valuationOf(s)?.value ?? null, format: fmtInt },
                { label: 'Écart au cours', value: (s: Stock) => { const u = valuationOf(s)?.upside; return u == null ? null : u * 100; }, format: (v: number | null) => fmtPct(v), tone: true },
                {
                    label: 'Lecture', value: () => null, format: () => '',
                    render: (s: Stock) => { const v = valuationOf(s)?.verdict; return <span className="text-xs text-slate-600">{v ? VERDICT_LABEL[v] : '—'}</span>; },
                },
            ],
        }] : []),
        {
            title: 'Marché',
            metrics: [
                { label: 'Cours (FCFA)', value: s => s.current_price, format: fmtInt },
                { label: 'Variation du jour', value: s => s.daily_change_percent, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Performance 1 mois', value: s => sr(s)?.perf['1M'] ?? null, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Performance 1 an', hint: '12 mois glissants', value: s => sr(s)?.perf['1Y'] ?? null, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Capitalisation', value: s => capOf(s), format: fmtCap },
                { label: 'Volume moyen (3m)', hint: 'Titres échangés par séance', value: s => sr(s)?.avgVolume3M ?? null, format: fmtInt, better: 'high' },
            ],
        },
        {
            title: 'Ratios de valorisation',
            metrics: [
                { label: 'PER', hint: 'Cours / bénéfice par action — plus bas = moins cher', value: (_s, p) => p.per, format: fmt1, better: 'low' },
                { label: 'P/B', hint: 'Cours / valeur comptable', value: (_s, p) => p.pb, format: fmt1, better: 'low' },
                { label: 'Rendement du dividende', value: (_s, p) => p.dividendYield, format: pctAbs, better: 'high' },
            ],
        },
        {
            title: 'Ratios de rentabilité (dernier exercice)',
            metrics: [
                { label: 'ROE', hint: 'Résultat / fonds propres', value: (_s, p) => p.roe, format: pctAbs, better: 'high' },
                { label: 'ROA', hint: 'Résultat / total du bilan', value: (_s, p) => p.roa, format: pctAbs, better: 'high' },
                { label: 'Marge nette', hint: 'Résultat net / chiffre d\'affaires', value: (_s, p) => p.netMargin, format: pctAbs, better: 'high' },
                { label: 'Marge opérationnelle', value: (_s, p) => p.operatingMargin, format: pctAbs, better: 'high' },
            ],
        },
        {
            title: `Évolution sur 1 an${lastSpan}`,
            metrics: [
                {
                    label: "Chiffre d'affaires", hint: 'PNB pour les banques', value: (_s, p) => p.revenueGrowthLast, format: v => fmtPct(v), better: 'high', tone: true,
                    render: (_s, p) => <OneYear growth={p.revenueGrowthLast} prev={p.revenuePrev} last={p.revenue} />,
                },
                {
                    label: 'Résultat net', value: (_s, p) => p.netIncomeGrowthLast, format: v => fmtPct(v), better: 'high', tone: true,
                    render: (_s, p) => <OneYear growth={p.netIncomeGrowthLast} prev={p.netIncomePrev} last={p.netIncome} />,
                },
                { label: 'Bénéfice par action', value: (_s, p) => p.epsGrowthLast, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Dividende par action', value: (_s, p) => p.dividendGrowthLast, format: v => fmtPct(v), better: 'high', tone: true },
            ],
        },
        {
            title: 'Activité et résultats',
            metrics: [
                { label: "Chiffre d'affaires", hint: 'PNB pour les banques', value: (_s, p) => p.revenue, format: fmtMillions, better: 'high' },
                { label: 'Résultat net', value: (_s, p) => p.netIncome, format: fmtMillions, better: 'high' },
                {
                    label: 'Résultat net sur 5 ans', hint: 'Évolution par exercice', value: () => null, format: () => '',
                    render: (_s, p, color) => <CellTrend values={p.series.netIncome} color={color} />,
                },
            ],
        },
        {
            title: `Croissance sur plusieurs années${growthSpan}`,
            metrics: [
                { label: "Chiffre d'affaires", hint: 'Croissance annuelle moyenne', value: (_s, p) => p.revenueCagr, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Résultat net', hint: 'Croissance annuelle moyenne', value: (_s, p) => p.netIncomeCagr, format: v => fmtPct(v), better: 'high', tone: true },
                { label: 'Bénéfice par action', hint: 'Croissance annuelle moyenne', value: (_s, p) => p.epsCagr, format: v => fmtPct(v), better: 'high', tone: true },
                {
                    label: 'Régularité', hint: 'Années de hausse du résultat net', value: (_s, p) => ratioOf(p.netIncomeUps, p.netIncomeSteps), format: v => fmtPct(v, false), better: 'high',
                    render: (_s, p) => (p.netIncomeSteps > 0 ? <span className="text-navy-700">{p.netIncomeUps} / {p.netIncomeSteps}</span> : <span className="text-slate-400">—</span>),
                },
            ],
        },
        {
            title: 'Dividende',
            metrics: [
                { label: 'Dividende par action', hint: 'Dernier exercice, FCFA', value: (_s, p) => p.dividend, format: fmtInt, better: 'high' },
                { label: 'Taux de distribution', hint: 'Part du bénéfice versée', value: (_s, p) => p.payout, format: pctAbs },
                { label: 'Croissance du dividende', hint: 'Annuelle moyenne', value: (_s, p) => p.dividendCagr, format: v => fmtPct(v), better: 'high', tone: true },
            ],
        },
        {
            title: 'Solidité financière',
            metrics: [
                { label: 'Endettement', hint: 'Dettes financières / fonds propres', value: (_s, p) => p.gearing, format: pctAbs, better: 'low' },
                { label: 'Fonds propres / bilan', value: (_s, p) => p.equityRatio, format: pctAbs, better: 'high' },
                {
                    label: 'Exercices bénéficiaires', hint: 'Sur les exercices publiés', value: (_s, p) => ratioOf(p.profitableYears, p.series.netIncome.filter(v => v !== null).length), format: v => fmtPct(v, false), better: 'high',
                    render: (_s, p) => {
                        const n = p.series.netIncome.filter(v => v !== null).length;
                        return n > 0 ? <span className="text-navy-700">{p.profitableYears} / {n}</span> : <span className="text-slate-400">—</span>;
                    },
                },
            ],
        },
    ];

    /** Meilleure valeur d'une ligne (au moins 2 valeurs comparables, P/E et P/B négatifs exclus). */
    const bestOf = (m: Metric): number | null => {
        if (!m.better) return null;
        const vals = stocks.map(st => m.value(st, profileOf(st))).filter((v): v is number => v != null && isFinite(v) && !(m.better === 'low' && v <= 0));
        if (vals.length < 2) return null;
        return m.better === 'high' ? Math.max(...vals) : Math.min(...vals);
    };

    const addControl = (
        <div ref={dropdownRef} className="relative">
            <button
                type="button"
                onClick={() => (canAddMore ? setShowAdd(v => !v) : openComparisonUpgrade(comparisonLimit))}
                aria-expanded={showAdd}
                title={!canAddMore ? `Limite de ${comparisonLimit} actions atteinte` : 'Ajouter une action'}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-navy-700 ring-1 ring-navy-700/15 hover:ring-navy-700/40 disabled:text-slate-400 disabled:ring-slate-200 disabled:cursor-not-allowed transition cursor-pointer"
            >
                <Plus className="w-4 h-4" aria-hidden="true" /> Ajouter une action
            </button>
            {showAdd && (
                <div className="absolute right-0 top-full mt-1.5 w-72 rounded-xl bg-white ring-1 ring-navy-700/10 shadow-xl shadow-navy-900/15 z-50 overflow-hidden">
                    <div className="p-2 border-b border-navy-700/10">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                            <input autoFocus type="search" value={addSearch} onChange={e => setAddSearch(e.target.value)} placeholder="Rechercher une action…" aria-label="Rechercher une action à comparer"
                                className="w-full rounded-lg bg-slate-50 pl-8 pr-3 py-2 text-sm text-navy-700 outline-none ring-1 ring-navy-700/10 focus:ring-2 focus:ring-brand-400" />
                        </div>
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                        {available.length === 0 ? (
                            <p className="p-4 text-sm text-slate-500 text-center">{addSearch ? 'Aucun résultat' : 'Toutes les actions sont déjà ajoutées'}</p>
                        ) : available.slice(0, 60).map(s => (
                            <button key={s.id} type="button" onClick={() => { onAdd(s); setShowAdd(false); setAddSearch(''); }}
                                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 transition-colors cursor-pointer">
                                <span className="w-7 h-7 rounded-md bg-navy-50 text-navy-700 text-[10px] font-extrabold flex items-center justify-center shrink-0">{s.symbol.slice(0, 2)}</span>
                                <span className="min-w-0">
                                    <span className="block text-sm font-bold text-navy-700">{s.symbol}</span>
                                    <span className="block text-xs text-slate-500 truncate">{s.company_name}</span>
                                </span>
                                <span className={`ml-auto text-xs font-semibold tabular-nums ${toneText(s.daily_change_percent)}`}>{fmtPct(s.daily_change_percent)}</span>
                            </button>
                        ))}
                    </div>
                    <p className="px-3 py-2 border-t border-navy-700/10 text-xs text-slate-500 text-center">
                        {stocks.length}/{comparisonLimit === Infinity ? '∞' : comparisonLimit} actions sélectionnées
                    </p>
                </div>
            )}
        </div>
    );

    return (
        <div className="flex flex-col flex-1 min-h-0">
            {/* En-tête */}
            <header className="flex flex-wrap items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 border-b border-navy-700/10">
                <div>
                    <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-1.5">
                        <span className="h-0.5 w-6 bg-brand-500" aria-hidden="true" /> Comparateur
                    </p>
                    <h2 id="comparison-title" className="text-xl sm:text-2xl font-extrabold text-navy-700">
                        {stocks.length ? `Comparer ${stocks.length} action${stocks.length > 1 ? 's' : ''}` : 'Comparer des actions'}
                    </h2>
                </div>
                <div className="flex items-center gap-2">
                    {addControl}
                    {stocks.length > 1 && <ShareButton stockIds={stocks.map(s => s.id)} />}
                    <button type="button" onClick={onClose} aria-label="Fermer le comparateur" className="p-2 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-slate-100 transition-colors cursor-pointer">
                        <X className="w-5 h-5" />
                    </button>
                </div>
            </header>

            {stocks.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-14">
                    <Table2 className="w-10 h-10 text-navy-700/20 mb-3" aria-hidden="true" />
                    <p className="font-bold text-navy-700">Aucune action sélectionnée</p>
                    <p className="mt-1 text-sm text-slate-500 max-w-sm">Ajoutez des actions avec le bouton ci-dessus, ou cliquez sur <strong>+</strong> dans le tableau des marchés.</p>
                </div>
            ) : (
                <>
                    {/* Onglets */}
                    <div className="flex gap-6 px-5 sm:px-6 border-b border-navy-700/10" role="tablist">
                        {([['overview', "Vue d'ensemble", RadarIcon], ['table', 'Indicateurs', Table2], ['chart', 'Évolution', LineIcon]] as const).map(([k, l, Icon]) => (
                            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                                className={`relative flex items-center gap-1.5 py-3 text-sm font-semibold transition-colors cursor-pointer ${tab === k ? 'text-navy-700' : 'text-slate-500 hover:text-navy-700'}`}>
                                <Icon className="w-4 h-4" aria-hidden="true" /> {l}
                                <span className={`absolute inset-x-0 -bottom-px h-0.5 rounded-full ${tab === k ? 'bg-brand-500' : 'bg-transparent'}`} aria-hidden="true" />
                            </button>
                        ))}
                    </div>

                    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                        {tab === 'overview' ? (
                            <ComparisonOverview stocks={stocks} profiles={profiles} scores={scores} loading={finLoading} />
                        ) : tab === 'table' ? (
                            <div className="px-5 sm:px-6 py-5">
                                <div className="overflow-x-auto">
                                    <table className="w-full min-w-[480px] border-collapse">
                                        <thead>
                                            <tr className="border-b-2 border-navy-700">
                                                <th scope="col" className="sticky left-0 z-[1] bg-white w-44 py-3 pr-3 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 align-bottom">Indicateur</th>
                                                {stocks.map((s, i) => {
                                                    const logo = getStockLogo(s.symbol, s.logo_url);
                                                    return (
                                                        <th key={s.id} scope="col" className="py-3 px-3 text-right align-bottom">
                                                            <div className="flex items-center justify-end gap-2">
                                                                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: COMPARISON_COLORS[i % COMPARISON_COLORS.length] }} aria-hidden="true" />
                                                                {logo && <img src={logo} alt="" loading="lazy" decoding="async" className="w-6 h-6 rounded object-contain ring-1 ring-navy-700/10 bg-white" />}
                                                                <Link to={`/stock/${s.symbol}`} state={s} className="text-sm font-extrabold text-navy-700 hover:text-brand-700">{s.symbol}</Link>
                                                                <button type="button" onClick={() => onRemove(s.id)} aria-label={`Retirer ${s.symbol}`} className="p-0.5 rounded text-slate-300 hover:text-red-600 transition-colors cursor-pointer">
                                                                    <X className="w-3.5 h-3.5" />
                                                                </button>
                                                            </div>
                                                            <p className="mt-0.5 text-[11px] font-normal text-slate-500 truncate max-w-[180px] ml-auto">{s.company_name}</p>
                                                            <p className="text-[11px] font-normal text-slate-400">{sectorLabel(s.sector)}</p>
                                                        </th>
                                                    );
                                                })}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {SECTIONS.map(section => (
                                                <Fragment key={section.title}>
                                                    <tr>
                                                        <th colSpan={stocks.length + 1} scope="colgroup" className="sticky left-0 bg-white pt-5 pb-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-brand-700">
                                                            {section.title}
                                                        </th>
                                                    </tr>
                                                    {section.metrics.map(m => {
                                                        const best = bestOf(m);
                                                        return (
                                                            <tr key={`${section.title}-${m.label}`} className="border-b border-navy-700/[0.08]">
                                                                <th scope="row" className="sticky left-0 z-[1] bg-white py-2.5 pr-3 text-left align-top">
                                                                    <span className="block text-sm font-semibold text-navy-700">{m.label}</span>
                                                                    {m.hint && <span className="block text-[11px] font-normal text-slate-400">{m.hint}</span>}
                                                                </th>
                                                                {stocks.map((st, i) => {
                                                                    const p = profileOf(st);
                                                                    const color = COMPARISON_COLORS[i % COMPARISON_COLORS.length];
                                                                    const v = m.value(st, p);
                                                                    const isBest = best != null && v === best;
                                                                    // Seules les lignes issues des comptes publiés attendent leur chargement ; les ratios de marché
                                                                    // (PER, P/B, rendement) viennent de la liste des actions et s'affichent tout de suite
                                                                    const pending = finLoading && v === null && !MARKET_SECTIONS.has(section.title);
                                                                    return (
                                                                        <td key={st.id} className="py-2.5 px-3 text-right text-sm tabular-nums align-top">
                                                                            {pending ? (
                                                                                <span className="inline-block h-4 w-12 rounded bg-slate-100 animate-pulse" aria-label="Chargement" />
                                                                            ) : (
                                                                                <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${isBest ? 'bg-brand-50 ring-1 ring-brand-300 font-bold' : ''} ${m.tone ? toneText(v) : 'text-navy-700'}`}>
                                                                                    {isBest && <Trophy className="w-3 h-3 text-brand-600" aria-label="Meilleure valeur" />}
                                                                                    {m.render ? m.render(st, p, color) : m.format(v)}
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                    );
                                                                })}
                                                            </tr>
                                                        );
                                                    })}
                                                </Fragment>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                {limits && !proRows && (
                                    <PlanLock feature="compare.scores" requiredPlan="pro" title="Comparez aussi les scores et les valorisations" className="mt-5">
                                        Le Score SIMBA, ses quatre composantes et la valeur estimée de chaque titre, côte à côte.
                                    </PlanLock>
                                )}
                                <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
                                    <Trophy className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                                    Meilleure valeur de la ligne (PER, P/B et endettement : la plus basse). Données des comptes publiés, montants en milliards de FCFA. Un indicateur seul ne suffit pas à décider : regardez l'ensemble.
                                </p>
                            </div>
                        ) : (
                            <ComparisonChart stocks={stocks} period={period} onPeriodChange={setPeriod} />
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
