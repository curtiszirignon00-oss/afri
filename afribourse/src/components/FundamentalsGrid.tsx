import React, { useState, useMemo } from "react";
import {
  TrendingUp, TrendingDown, Minus, ChevronRight,
  BarChart2, Landmark, Leaf, Fuel, Radio, Search,
  ArrowUpRight, ArrowDownRight, X, MapPin,
} from "lucide-react";
import { NEWS_DATA, StockNews, Sector, SECTORS } from "../data/newsData";

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmtM(v: number): string {
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + " Bn";
  if (v >= 1_000) return (v / 1_000).toFixed(1) + " Md";
  return v.toLocaleString("fr-FR") + " M";
}

function fmtPct(v: number, withSign = true): string {
  const s = withSign && v > 0 ? "+" : "";
  return s + v.toFixed(1) + " %";
}

function relativeTime(iso: string): string {
  const d = new Date(iso);
  const diff = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  if (diff < 7) return `Il y a ${diff} jours`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

const SECTOR_ICONS: Record<Sector, React.ElementType> = {
  Banque: Landmark,
  "Agro-industrie": Leaf,
  "Distribution pétrolière": Fuel,
  Télécommunications: Radio,
};

const COUNTRY: Record<string, string> = { CI: "Côte d'Ivoire", BF: "Burkina Faso", SN: "Sénégal" };

type SortKey = "date" | "ticker" | "dy" | "income";

const UP = "#059669";
const DOWN = "#DC2626";
const BRAND = "#F48418";

// ── Petits éléments ──────────────────────────────────────────────────────────

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const W = 120; const H = 32; const pad = 2;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (W - pad * 2);
    const y = H - pad - ((v - min) / range) * (H - pad * 2);
    return `${x},${y}`;
  });
  const area = `${pts[0]} ${pts.join(" ")} ${W - pad},${H - pad} ${pad},${H - pad}`;
  const [lx, ly] = pts[pts.length - 1].split(",").map(Number);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="overflow-visible" aria-hidden="true">
      <polygon points={area} fill={color} fillOpacity={0.12} />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.5} fill={color} />
    </svg>
  );
}

function TrendBadge({ trend }: { trend: "hausse" | "baisse" | "stable" }) {
  if (trend === "hausse")
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700"><TrendingUp size={12} aria-hidden="true" /> Dividende en hausse</span>;
  if (trend === "baisse")
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600"><TrendingDown size={12} aria-hidden="true" /> Dividende en baisse</span>;
  return <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500"><Minus size={12} aria-hidden="true" /> Dividende stable</span>;
}

function DividendBar({ history }: { history: StockNews["history"] }) {
  const maxDiv = Math.max(...history.map(h => h.dividend)) || 1;
  return (
    <div className="flex items-end gap-1.5 h-10 w-28" aria-label="Dividende sur 5 ans">
      {history.map((h, i) => {
        const isLast = i === history.length - 1;
        const pct = Math.round((h.dividend / maxDiv) * 100);
        return (
          <div key={h.year} className="flex flex-col items-center gap-0.5 flex-1">
            <div className="w-full rounded-sm" style={{ height: `${Math.max(pct * 0.3, 3)}px`, background: isLast ? BRAND : "rgba(11,55,92,0.18)" }} />
            <span className="text-[9px] text-slate-400">{String(h.year).slice(2)}</span>
          </div>
        );
      })}
    </div>
  );
}

function Variation({ v }: { v: number }) {
  const up = v >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${up ? "text-green-700" : "text-red-600"}`}>
      {up ? <ArrowUpRight size={11} aria-hidden="true" /> : <ArrowDownRight size={11} aria-hidden="true" />}
      {fmtPct(v)}
    </span>
  );
}

// ── Publication (sans carte) ─────────────────────────────────────────────────

function PublicationRow({ news, onOpen }: { news: StockNews; onOpen: (n: StockNews) => void }) {
  const last = news.history[news.history.length - 1];
  const prev = news.history[news.history.length - 2];
  const revVar = ((last.revenue - prev.revenue) / Math.abs(prev.revenue)) * 100;
  const incomeVar = ((last.netIncome - prev.netIncome) / Math.abs(prev.netIncome)) * 100;
  const divVar = ((last.dividend - prev.dividend) / Math.abs(prev.dividend)) * 100;
  const SectorIcon = SECTOR_ICONS[news.sector];

  return (
    <article
      className="group cursor-pointer py-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg"
      onClick={() => onOpen(news)}
      role="link"
      tabIndex={0}
      aria-label={`${news.ticker} — ${news.headline}`}
      onKeyDown={e => { if (e.key === "Enter") onOpen(news); }}
    >
      {/* En-tête */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-xs text-slate-500">
        <span className="rounded bg-navy-700/[0.06] px-1.5 py-0.5 font-mono text-[13px] font-bold text-navy-700">{news.ticker}</span>
        <span className="inline-flex items-center gap-1">{SectorIcon && <SectorIcon size={12} className="text-brand-600" aria-hidden="true" />}{news.sector}</span>
        <span className="inline-flex items-center gap-1"><MapPin size={11} aria-hidden="true" />{COUNTRY[news.country] ?? news.country}</span>
        <span className="ml-auto">{relativeTime(news.publishedAt)}</span>
      </div>

      <h3 className="text-lg font-bold leading-snug text-navy-700 transition-colors group-hover:text-brand-700">{news.headline}</h3>
      <p className="mt-1 text-sm text-slate-500 leading-relaxed line-clamp-2">{news.summary}</p>

      {/* Chiffres 2025 */}
      <dl className="mt-4 grid grid-cols-3 gap-4">
        {[
          { label: `${news.revenueLabel} 2025`, value: `${fmtM(last.revenue)}`, v: revVar },
          { label: "Résultat net", value: `${fmtM(last.netIncome)}`, v: incomeVar },
          { label: "Dividende", value: `${last.dividend.toLocaleString("fr-FR")} F`, v: divVar, accent: true },
        ].map(m => (
          <div key={m.label} className="border-l-2 border-navy-700/10 pl-3">
            <dt className="text-[11px] text-slate-500 truncate">{m.label}</dt>
            <dd className={`text-[15px] font-bold tabular-nums ${m.accent ? "text-brand-700" : "text-navy-700"}`}>{m.value}</dd>
            <dd><Variation v={m.v} /></dd>
          </div>
        ))}
      </dl>

      {/* Dividende 5 ans + ratios */}
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-2">
        <DividendBar history={news.history} />
        <div className="flex items-center gap-4 text-xs">
          <span className="text-slate-500">Rendement <span className="font-bold text-brand-700">{fmtPct(news.dyAnnual, false)}</span></span>
          <span className="text-slate-500">PER <span className="font-bold text-navy-700">{news.per.toFixed(1)}x</span></span>
        </div>
        <TrendBadge trend={news.dividendTrend} />
        <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-navy-700 group-hover:text-brand-700">
          Lire l'analyse <ChevronRight size={13} aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}

// ── Panneau de détail ────────────────────────────────────────────────────────

function DetailPanel({ news, onClose }: { news: StockNews; onClose: () => void }) {
  const divValues = news.history.map(h => h.dividend);
  const rnValues = news.history.map(h => h.netIncome);
  const last = news.history[news.history.length - 1];
  const prev = news.history[news.history.length - 2];
  const incomeVar = ((last.netIncome - prev.netIncome) / Math.abs(prev.netIncome)) * 100;
  const SectorIcon = SECTOR_ICONS[news.sector];
  const lastYear = last.year;

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" aria-label={`Résultats 2025 — ${news.name}`}>
      <div className="absolute inset-0 bg-navy-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col" style={{ animation: "slideIn 0.25s cubic-bezier(0.16,1,0.3,1)" }}>
        <div className="h-1 bg-brand-500 shrink-0" aria-hidden="true" />
        <div className="sticky top-0 bg-white border-b border-navy-700/10 px-6 py-5 z-10">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1 text-xs text-slate-500">
                <span className="font-mono text-lg font-extrabold text-navy-700">{news.ticker}</span>
                <span className="inline-flex items-center gap-1">{SectorIcon && <SectorIcon size={12} className="text-brand-600" aria-hidden="true" />}{news.sector}</span>
                <span className="inline-flex items-center gap-1"><MapPin size={11} aria-hidden="true" />{COUNTRY[news.country] ?? news.country}</span>
              </div>
              <p className="text-sm font-semibold text-slate-700">{news.name}</p>
              <p className="text-xs text-slate-400 mt-0.5">{relativeTime(news.publishedAt)}</p>
            </div>
            <button onClick={onClose} aria-label="Fermer" className="w-10 h-10 -mr-2 flex items-center justify-center rounded-full text-slate-400 hover:text-navy-700 hover:bg-navy-700/5">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 px-6 py-6 space-y-7">
          <div>
            <h2 className="text-xl font-extrabold text-navy-700 leading-snug mb-2">{news.headline}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{news.summary}</p>
          </div>

          {/* Indicateurs */}
          <dl className="grid grid-cols-3 gap-x-4 gap-y-5">
            {[
              { label: "Rendement", value: fmtPct(news.dyAnnual, false), accent: true },
              { label: "PER", value: `${news.per.toFixed(1)}x` },
              { label: "P/B", value: `${news.pb.toFixed(2)}x` },
              { label: "BNPA", value: `${news.bnpa.toLocaleString("fr-FR")} F` },
              { label: "Var. BNPA", value: fmtPct(news.bnpaVar), tone: news.bnpaVar >= 0 ? "text-green-700" : "text-red-600" },
              { label: "Taux de distribution", value: fmtPct(news.payout, false) },
            ].map(k => (
              <div key={k.label} className="border-l-2 border-navy-700/10 pl-3">
                <dt className="text-[11px] text-slate-500">{k.label}</dt>
                <dd className={`text-base font-bold tabular-nums ${k.accent ? "text-brand-700" : k.tone ?? "text-navy-700"}`}>{k.value}</dd>
              </div>
            ))}
          </dl>

          {/* Tableau 5 ans */}
          <div>
            <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Évolution sur 5 ans (millions de FCFA)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b-2 border-navy-700/15">
                    <th className="text-left py-2 pr-3 font-semibold text-slate-500">Indicateur</th>
                    {news.history.map(h => (
                      <th key={h.year} className={`px-2 py-2 font-semibold text-right ${h.year === lastYear ? "text-brand-700" : "text-slate-500"}`}>{h.year}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-700/[0.07]">
                  {[
                    { label: news.revenueLabel, key: "revenue" as const },
                    { label: "Résultat net", key: "netIncome" as const },
                    { label: "Dividende (F)", key: "dividend" as const },
                    { label: "Rendement (%)", key: "dy" as const },
                  ].map(row => (
                    <tr key={row.label}>
                      <td className="py-2 pr-3 font-medium text-slate-700">{row.label}</td>
                      {news.history.map((h, hi) => {
                        const val = h[row.key] as number;
                        const prevVal = hi > 0 ? (news.history[hi - 1][row.key] as number) : null;
                        const isLast = h.year === lastYear;
                        return (
                          <td key={h.year} className={`px-2 py-2 text-right tabular-nums ${isLast ? "font-bold text-navy-700" : "text-slate-600"}`}>
                            <span className="inline-flex items-center justify-end gap-0.5">
                              {isLast && prevVal != null && val > prevVal && <ArrowUpRight size={10} className="text-green-600" aria-hidden="true" />}
                              {isLast && prevVal != null && val < prevVal && <ArrowDownRight size={10} className="text-red-500" aria-hidden="true" />}
                              {row.key === "dy" ? `${val.toFixed(1)}` : row.key === "dividend" ? val.toLocaleString("fr-FR") : fmtM(val)}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tendances */}
          <div className="grid grid-cols-2 gap-6">
            <div className="border-l-2 border-navy-700/10 pl-3">
              <p className="text-[11px] text-slate-500 mb-2">Résultat net — tendance</p>
              <Sparkline values={rnValues} color={incomeVar >= 0 ? UP : DOWN} />
            </div>
            <div className="border-l-2 border-navy-700/10 pl-3">
              <p className="text-[11px] text-slate-500 mb-2">Dividende — tendance</p>
              <Sparkline values={divValues} color={BRAND} />
            </div>
          </div>

          {/* Points clés */}
          <div>
            <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Points clés</h3>
            <ul className="space-y-2">
              {news.keyFacts.map((fact, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-slate-700">
                  <span className="mt-2 w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0" aria-hidden="true" />
                  {fact}
                </li>
              ))}
            </ul>
          </div>

          <div className="border-l-4 border-brand-500 bg-brand-50/50 rounded-r-lg px-4 py-3">
            <p className="text-[11px] font-bold text-brand-800 uppercase tracking-wider mb-1">Note analytique</p>
            <p className="text-sm text-slate-700 leading-relaxed">{news.analyst_note}</p>
          </div>

          <p className="text-[11px] text-slate-400 text-center border-t border-navy-700/10 pt-4">
            Informations fournies à titre éducatif, sans valeur de conseil en investissement. Données issues des publications officielles de la BRVM.
          </p>
        </div>
      </div>
      <style>{`@keyframes slideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
    </div>
  );
}

// ── Vue « Résultats 2025 » ───────────────────────────────────────────────────

export default function FundamentalsGrid() {
  const [search, setSearch] = useState("");
  const [sectorFilter, setSectorFilter] = useState<Sector | "Tous">("Tous");
  const [trendFilter, setTrendFilter] = useState<"Tous" | "hausse" | "baisse">("Tous");
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [selected, setSelected] = useState<StockNews | null>(null);

  const filtered = useMemo(() => {
    let data = [...NEWS_DATA];
    if (search.trim()) {
      const q = search.toLowerCase();
      data = data.filter(n =>
        n.ticker.toLowerCase().includes(q) ||
        n.name.toLowerCase().includes(q) ||
        n.headline.toLowerCase().includes(q) ||
        n.tags.some(t => t.includes(q)),
      );
    }
    if (sectorFilter !== "Tous") data = data.filter(n => n.sector === sectorFilter);
    if (trendFilter !== "Tous") data = data.filter(n => n.dividendTrend === trendFilter || n.incomeTrend === trendFilter);
    data.sort((a, b) => {
      if (sortKey === "date") return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      if (sortKey === "ticker") return a.ticker.localeCompare(b.ticker);
      if (sortKey === "dy") return b.dyAnnual - a.dyAnnual;
      if (sortKey === "income") return b.history[b.history.length - 1].netIncome - a.history[a.history.length - 1].netIncome;
      return 0;
    });
    return data;
  }, [search, sectorFilter, trendFilter, sortKey]);

  const stats = useMemo(() => ({
    total: NEWS_DATA.length,
    hausses: NEWS_DATA.filter(n => n.dividendTrend === "hausse").length,
    avgDY: NEWS_DATA.reduce((s, n) => s + n.dyAnnual, 0) / Math.max(1, NEWS_DATA.length),
  }), []);

  const chip = (active: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active ? "bg-navy-700/[0.07] text-navy-700 ring-1 ring-navy-700/25" : "text-slate-600 ring-1 ring-navy-700/10 hover:text-navy-700 hover:ring-navy-700/25"
    }`;

  return (
    <div>
      {/* Chiffres clés */}
      <dl className="flex flex-wrap items-end gap-x-10 gap-y-3 py-4 border-y border-navy-700/10 mb-5">
        <div>
          <dt className="text-[11px] text-slate-500">Publications</dt>
          <dd className="text-2xl font-extrabold text-navy-700 tabular-nums">{stats.total}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Dividende en hausse</dt>
          <dd className="text-2xl font-extrabold text-green-700 tabular-nums">{stats.hausses}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Rendement moyen</dt>
          <dd className="text-2xl font-extrabold text-brand-700 tabular-nums">{stats.avgDY.toFixed(1)} %</dd>
        </div>
        <p className="ml-auto text-xs text-slate-500">Exercice 2025 · publications officielles BRVM</p>
      </dl>

      {/* Filtres */}
      <div className="flex flex-col gap-3 mb-2">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              placeholder="Rechercher une action, une société…"
              aria-label="Rechercher une publication"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm border border-navy-700/15 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            />
          </div>
          <select
            value={sortKey}
            onChange={e => setSortKey(e.target.value as SortKey)}
            aria-label="Trier les publications"
            className="text-sm border border-navy-700/15 rounded-lg px-3 py-2 bg-white text-navy-700 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          >
            <option value="date">Plus récentes</option>
            <option value="dy">Meilleur rendement</option>
            <option value="income">Plus gros résultat net</option>
            <option value="ticker">Symbole A → Z</option>
          </select>
        </div>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1" role="group" aria-label="Secteur">
          {(["Tous", ...SECTORS] as const).map(s => {
            const Icon = s === "Tous" ? null : SECTOR_ICONS[s as Sector];
            return (
              <button key={s} type="button" aria-pressed={sectorFilter === s} onClick={() => setSectorFilter(s as typeof sectorFilter)} className={chip(sectorFilter === s)}>
                {Icon && <Icon size={13} className="text-brand-600" aria-hidden="true" />}
                {s === "Tous" ? "Tous secteurs" : s}
              </button>
            );
          })}
          <span className="mx-1 w-px self-stretch bg-navy-700/10 shrink-0" aria-hidden="true" />
          {(["Tous", "hausse", "baisse"] as const).map(t => (
            <button key={t} type="button" aria-pressed={trendFilter === t} onClick={() => setTrendFilter(t)} className={chip(trendFilter === t)}>
              {t === "hausse" && <TrendingUp size={13} className="text-green-600" aria-hidden="true" />}
              {t === "baisse" && <TrendingDown size={13} className="text-red-600" aria-hidden="true" />}
              {t === "Tous" ? "Toutes tendances" : t === "hausse" ? "En hausse" : "En baisse"}
            </button>
          ))}
        </div>
      </div>

      <p className="text-xs text-slate-500 mt-3">
        <span className="font-semibold text-navy-700">{filtered.length}</span> publication{filtered.length > 1 ? "s" : ""}
      </p>

      {filtered.length === 0 ? (
        <div className="text-center py-16">
          <BarChart2 size={32} className="mx-auto text-slate-300 mb-3" aria-hidden="true" />
          <p className="text-slate-500 text-sm">Aucune publication ne correspond.</p>
        </div>
      ) : (
        <div className="divide-y divide-navy-700/10">
          {filtered.map(news => <PublicationRow key={news.id} news={news} onOpen={setSelected} />)}
        </div>
      )}

      <p className="text-xs text-slate-400 text-center mt-8 pt-4 border-t border-navy-700/10">
        Informations fournies à titre éducatif, sans valeur de conseil en investissement. Données issues des publications officielles de la BRVM.
      </p>

      {selected && <DetailPanel news={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
