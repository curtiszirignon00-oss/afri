import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Newspaper, BarChart2, ChevronRight, X, TrendingUp, TrendingDown, Minus, Clock, ArrowUpRight, ArrowDownRight, Landmark, Leaf, Fuel, Radio, Star } from 'lucide-react';
import { findNewsByTicker, StockNews as FundamentalsNews, Sector } from '../../data/newsData';
import { BRVM_NEWS, BRVMArticle, ContentBlock } from '../../data/brvm2026News';
import { BRVMDetailPanel, BRVMArticleCard } from '../BRVMNewsGrid';
import { BlockRenderer } from '../BlockRenderer';
import ArticleInteractions from '../ArticleInteractions';
import HtmlArticleRenderer from '../HtmlArticleRenderer';
import StockNewsFallback from './StockNewsFallback';
import { RESEARCH_CATEGORY } from '../news/newsHelpers';

type NewsItem = {
  id: string;
  stock_ticker: string;
  title: string;
  summary?: string | null;
  source: string;
  url?: string | null;
  published_at: Date | string;
};

type StockNewsProps = {
  news: NewsItem[];
  isLoading?: boolean;
  ticker?: string;
  /** Secteur du titre et symboles des autres valeurs du secteur (pour « À lire aussi ») */
  sector?: string | null;
  sectorPeers?: string[];
};

// ── Helpers fondamentaux ──────────────────────────────────────────────────────

function fmtM(v: number): string {
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(2) + " Bn";
  if (v >= 1_000) return (v / 1_000).toFixed(1) + " Md";
  return v.toLocaleString("fr-FR") + " M";
}

function fmtPct(v: number, withSign = true): string {
  const s = withSign && v > 0 ? "+" : "";
  return s + v.toFixed(1) + "%";
}

function relTime(iso: string): string {
  const d = new Date(iso);
  const diff = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  if (diff < 7) return `Il y a ${diff} jours`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

const SECTOR_ICONS: Record<Sector, () => React.ReactNode> = {
  Banque: () => <Landmark size={12} />,
  "Agro-industrie": () => <Leaf size={12} />,
  "Distribution pétrolière": () => <Fuel size={12} />,
  Télécommunications: () => <Radio size={12} />,
};

const COUNTRY_FLAG: Record<string, string> = { CI: "🇨🇮", BF: "🇧🇫", SN: "🇸🇳" };

function FundTrendBadge({ trend }: { trend: "hausse" | "baisse" | "stable" }) {
  if (trend === "hausse") return (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-green-700 bg-green-50 border border-green-200 rounded-full px-2 py-0.5">
      <TrendingUp size={9} /> Hausse
    </span>
  );
  if (trend === "baisse") return (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-full px-2 py-0.5">
      <TrendingDown size={9} /> Baisse
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 border border-slate-200 rounded-full px-2 py-0.5">
      <Minus size={9} /> Stable
    </span>
  );
}

function DivBar({ history }: { history: FundamentalsNews["history"] }) {
  const maxDiv = Math.max(...history.map(h => h.dividend));
  return (
    <div className="flex items-end gap-1 h-8">
      {history.map((h, i) => {
        const isLast = i === history.length - 1;
        const pct = Math.round((h.dividend / maxDiv) * 100);
        return (
          <div key={h.year} className="flex flex-col items-center gap-0.5 flex-1">
            <div className="w-full rounded-sm" style={{ height: `${Math.max(pct * 0.28, 3)}px`, background: isLast ? "#F48418" : "#CBD5E1" }} />
            <span className="text-[8px] text-slate-400">{String(h.year).slice(2)}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── Panneau détail fondamentaux ───────────────────────────────────────────────

function FundDetailPanel({ news, onClose }: { news: FundamentalsNews; onClose: () => void }) {
  const last = news.history[news.history.length - 1];
  const prev = news.history[news.history.length - 2];
  const incomeVar = ((last.netIncome - prev.netIncome) / Math.abs(prev.netIncome)) * 100;
  const divValues = news.history.map(h => h.dividend);
  const rnValues  = news.history.map(h => h.netIncome);
  const min = (arr: number[]) => Math.min(...arr);
  const max = (arr: number[]) => Math.max(...arr);

  function Sparkline({ values, color }: { values: number[]; color: string }) {
    const mn = min(values); const mx = max(values); const range = mx - mn || 1;
    const W = 80; const H = 28; const pad = 2;
    const pts = values.map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (W - pad * 2);
      const y = H - pad - ((v - mn) / range) * (H - pad * 2);
      return `${x},${y}`;
    });
    const area = `${pts[0]} ${pts.join(" ")} ${W - pad},${H - pad} ${pad},${H - pad}`;
    return (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="overflow-visible">
        <polygon points={area} fill={color} fillOpacity={0.12} />
        <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p, i) => i === pts.length - 1 ? <circle key={i} cx={+p.split(",")[0]} cy={+p.split(",")[1]} r={2.5} fill={color} /> : null)}
      </svg>
    );
  }

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col" style={{ animation: "slideIn 0.25s cubic-bezier(0.16,1,0.3,1)" }}>
        <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-5 z-10">
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-lg font-bold text-slate-900">{news.ticker}</span>
                <span className="text-xl">{COUNTRY_FLAG[news.country]}</span>
              </div>
              <p className="text-sm text-slate-600">{news.name}</p>
              <p className="text-xs text-slate-400 mt-0.5">{relTime(news.publishedAt)}</p>
            </div>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100 transition-colors">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 px-6 py-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900 leading-snug mb-2">{news.headline}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{news.summary}</p>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {[
              { label: "DY annuel",  value: fmtPct(news.dyAnnual, false), accent: true },
              { label: "PER",        value: `${news.per.toFixed(1)}x`,    accent: false },
              { label: "P/B",        value: `${news.pb.toFixed(2)}x`,     accent: false },
              { label: "BNPA",       value: `${news.bnpa.toLocaleString("fr-FR")} XOF`, accent: false },
              { label: "Var. BNPA",  value: fmtPct(news.bnpaVar),          accent: news.bnpaVar > 0 },
              { label: "Payout",     value: fmtPct(news.payout, false),    accent: false },
            ].map(k => (
              <div key={k.label} className="py-2 text-center">
                <p className="text-[10px] text-slate-400 mb-1 uppercase tracking-wide">{k.label}</p>
                <p className={`text-sm font-bold ${k.accent ? "text-brand-700" : "text-slate-900"}`}>{k.value}</p>
              </div>
            ))}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Évolution sur 5 ans (M XOF)</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-800 text-white">
                    <th className="text-left px-3 py-2 font-medium">Indicateur</th>
                    {news.history.map(h => (
                      <th key={h.year} className={`px-3 py-2 font-medium text-right ${h.year === 2025 ? "text-brand-700" : ""}`}>{h.year}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: news.revenueLabel, key: "revenue" as const },
                    { label: "Résultat net",    key: "netIncome" as const },
                    { label: "Dividende (XOF)", key: "dividend" as const },
                    { label: "DY (%)",          key: "dy" as const },
                  ].map((row, ri) => (
                    <tr key={row.label} className={ri % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                      <td className="px-3 py-2 font-medium text-slate-600">{row.label}</td>
                      {news.history.map((h, hi) => {
                        const val = h[row.key];
                        const prevVal = hi > 0 ? news.history[hi - 1][row.key] : null;
                        const isLast = h.year === 2025;
                        const isUp   = prevVal !== null && (val as number) > (prevVal as number);
                        const isDown = prevVal !== null && (val as number) < (prevVal as number);
                        return (
                          <td key={h.year} className={`px-3 py-2 text-right font-mono ${isLast ? "font-bold text-brand-700" : "text-slate-700"}`}>
                            <span className="flex items-center justify-end gap-1">
                              {isLast && isUp   && <ArrowUpRight   size={9} className="text-green-500" />}
                              {isLast && isDown && <ArrowDownRight size={9} className="text-red-400" />}
                              {row.key === "dy" ? `${(val as number).toFixed(1)}%`
                                : row.key === "dividend" ? (val as number).toLocaleString("fr-FR")
                                : fmtM(val as number)}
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

          <div className="grid grid-cols-2 gap-3">
            <div className="border-l-2 border-navy-700/15 pl-3 py-1">
              <p className="text-[10px] text-slate-400 uppercase tracking-wide mb-2">Résultat net — tendance</p>
              <Sparkline values={rnValues} color={incomeVar >= 0 ? "#10b981" : "#ef4444"} />
            </div>
            <div className="border-l-2 border-navy-700/15 pl-3 py-1">
              <p className="text-[10px] text-slate-400 uppercase tracking-wide mb-2">Dividende — tendance</p>
              <Sparkline values={divValues} color="#F48418" />
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Points clés</h3>
            <ul className="space-y-2">
              {news.keyFacts.map((fact, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-slate-700">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0" />
                  {fact}
                </li>
              ))}
            </ul>
          </div>

          <div className="border-l-2 border-brand-500 pl-4 py-1">
            <p className="text-[10px] font-semibold text-brand-700 uppercase tracking-wide mb-1">Note analytique</p>
            <p className="text-sm text-slate-600 leading-relaxed italic">{news.analyst_note}</p>
          </div>

          <p className="text-[10px] text-slate-400 italic text-center border-t border-slate-100 pt-4">
            Informations fournies à titre éducatif. Données officielles BRVM.
          </p>
        </div>
      </div>
      <style>{`@keyframes slideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
    </div>
  );
}

// ── Card fondamentale compacte ────────────────────────────────────────────────

function FundCard({ news, onOpen }: { news: FundamentalsNews; onOpen: () => void }) {
  const last = news.history[news.history.length - 1];
  const prev = news.history[news.history.length - 2];
  const divVar = ((last.dividend - prev.dividend) / Math.abs(prev.dividend)) * 100;

  return (
    <article
      className="group border-b border-navy-700/10 hover:bg-white transition-colors duration-200 cursor-pointer overflow-hidden mb-6"
      onClick={onOpen}
    >
      <div className="h-0.5 bg-brand-500" />
      <div className="p-4">
        <div className="flex items-start justify-between gap-3 mb-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-brand-700 bg-brand-50 border border-brand-200 rounded-full px-2 py-0.5">
              <BarChart2 size={10} /> Résultats 2025
            </span>
            <span className="font-mono text-sm font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">{news.ticker}</span>
            <span>{COUNTRY_FLAG[news.country]}</span>
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 border border-slate-200 rounded-full px-2 py-0.5">
              {SECTOR_ICONS[news.sector]?.()}{news.sector}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
            <Clock size={10} />{relTime(news.publishedAt)}
          </div>
        </div>

        <h3 className="text-sm font-semibold text-slate-900 leading-snug mb-2 group-hover:text-brand-700 transition-colors">
          {news.headline}
        </h3>
        <p className="text-xs text-slate-500 leading-relaxed line-clamp-2 mb-3">{news.summary}</p>

        <div className="flex items-center justify-between">
          <div className="flex items-end gap-4">
            <div>
              <p className="text-[9px] text-slate-400 uppercase tracking-wide mb-1">Dividende 5 ans</p>
              <DivBar history={news.history} />
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-400">DY</span>
                <span className="text-xs font-bold text-brand-700">{fmtPct(news.dyAnnual, false)}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-400">DIV</span>
                <span className="text-xs font-semibold text-slate-700">{last.dividend.toLocaleString("fr-FR")} XOF</span>
                <span className={`text-[10px] font-medium ${divVar >= 0 ? "text-green-600" : "text-red-500"}`}>
                  {divVar >= 0 ? "+" : ""}{divVar.toFixed(1)}%
                </span>
              </div>
              <FundTrendBadge trend={news.dividendTrend} />
            </div>
          </div>
          <span className="text-[11px] text-brand-700 font-medium flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            Détails <ChevronRight size={12} />
          </span>
        </div>
      </div>
    </article>
  );
}

// DB article type (from API)
type DBArticle = {
  id: string;
  slug?: string | null;
  title: string;
  summary?: string | null;
  content?: string | null;
  category?: string | null;
  author?: string | null;
  tickers: string[];
  is_featured: boolean;
  published_at?: string | null;
  rich_content?: string | null;
  image_url?: string | null;
};

function DBArticleCard({ article, onOpen }: { article: DBArticle; onOpen: () => void }) {
  return (
    <article
      onClick={onOpen}
      className="group border-b border-navy-700/10 hover:bg-white transition-colors duration-200 cursor-pointer overflow-hidden"
    >
      <div className="h-0.5 bg-brand-500" />
      <div className="p-4 flex gap-4">
        {article.image_url && (
          <img
            src={article.image_url}
            alt=""
            loading="lazy"
            className="w-28 h-20 sm:w-36 sm:h-24 rounded-lg object-cover shrink-0 bg-slate-100"
            onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        )}
        <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-2">
          {article.category && (
            <span className="inline-flex items-center text-[10px] font-medium text-brand-700 bg-brand-50 border border-brand-200 rounded-full px-2 py-0.5">
              {article.category}
            </span>
          )}
          {article.is_featured && (
            <Star size={11} className="text-amber-400 fill-amber-400" />
          )}
          {article.tickers.map(t => (
            <span key={t} className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">{t}</span>
          ))}
        </div>
        <h3 className="text-sm font-semibold text-slate-900 leading-snug mb-1 group-hover:text-brand-700 transition-colors">
          {article.title}
        </h3>
        {article.summary && (
          <p className="text-xs text-slate-500 line-clamp-2">{article.summary}</p>
        )}
        <div className="flex items-center justify-between mt-3">
          {article.published_at && (
            <span className="text-[10px] text-slate-400">
              {new Date(article.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          )}
          <span className="text-[11px] text-brand-700 font-medium flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity ml-auto">
            Lire <ChevronRight size={12} />
          </span>
        </div>
        </div>
      </div>
    </article>
  );
}

function DBArticlePanel({ article, onClose }: { article: DBArticle; onClose: () => void }) {
  const blocks: ContentBlock[] | null = (() => {
    if (!article.rich_content) return null;
    try { return JSON.parse(article.rich_content); } catch { return null; }
  })();

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-white shadow-2xl overflow-y-auto flex flex-col" style={{ animation: 'slideIn 0.25s cubic-bezier(0.16,1,0.3,1)' }}>
        <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-5 z-10">
          <div className="flex items-start justify-between">
            <div className="flex-1 pr-4">
              <span className="text-xs font-semibold text-brand-700 uppercase tracking-wide">{article.category}</span>
              <h2 className="font-bold text-slate-900 text-base leading-snug mt-0.5">{article.title}</h2>
              {article.published_at && (
                <p className="text-xs text-slate-400 mt-0.5">
                  {new Date(article.published_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
              )}
            </div>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="flex-1 px-6 py-6">
          {article.image_url && (
            <img src={article.image_url} alt="" className="w-full max-h-64 object-cover rounded-lg mb-5 bg-slate-100"
              onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
          )}
          {article.summary && (
            <p className="text-sm text-slate-600 leading-relaxed mb-5 pb-5 border-b border-slate-100">{article.summary}</p>
          )}
          {blocks ? (
            <BlockRenderer blocks={blocks} variant="news" />
          ) : article.content ? (
            <HtmlArticleRenderer html={article.content} brandTheme />
          ) : (
            <p className="text-sm text-slate-500 italic">Aucun contenu disponible.</p>
          )}
          <ArticleInteractions articleId={article.id} />
          <p className="text-[10px] text-slate-400 italic text-center border-t border-slate-100 pt-4 mt-6">
            {article.author ?? 'AfriBourse Research'} — Informations éducatives uniquement.
          </p>
        </div>
      </div>
      <style>{`@keyframes slideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }`}</style>
    </div>
  );
}

export default function StockNews({ news, isLoading = false, ticker, sector, sectorPeers = [] }: StockNewsProps) {
  const navigate = useNavigate();
  const [fundDetail, setFundDetail] = useState<FundamentalsNews | null>(null);
  const [selectedBRVM, setSelectedBRVM] = useState<BRVMArticle | null>(null);
  const [selectedDB, setSelectedDB] = useState<DBArticle | null>(null);
  const [dbArticles, setDbArticles] = useState<DBArticle[]>([]);
  const fundamentalsNews = ticker ? findNewsByTicker(ticker) : undefined;
  const brvmArticles = ticker
    ? BRVM_NEWS.filter(a => a.tickers.some(t => t.ticker === ticker || t.ticker === ticker.split(' ')[0]))
    : [];

  useEffect(() => {
    if (!ticker) return;
    const base = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';
    const t = ticker.split(' ')[0];
    fetch(`${base}/news?ticker=${encodeURIComponent(t)}&limit=10`)
      .then(r => r.ok ? r.json() : [])
      .then((data: DBArticle[]) => setDbArticles(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [ticker]);
  // Une note de recherche se lit sur sa page, où l'accès est vérifié
  const openDb = (a: DBArticle) =>
    (a.category === RESEARCH_CATEGORY && a.slug ? navigate(`/news/${a.slug}`) : setSelectedDB(a));

  const formatDate = (date: Date | string) => {
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getTimeAgo = (date: Date | string) => {
    const d = typeof date === 'string' ? new Date(date) : date;
    const now = new Date();
    const diffInMs = now.getTime() - d.getTime();
    const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
    const diffInDays = Math.floor(diffInHours / 24);

    if (diffInHours < 1) return 'Il y a moins d\'une heure';
    if (diffInHours < 24) return `Il y a ${diffInHours} heure${diffInHours > 1 ? 's' : ''}`;
    if (diffInDays < 7) return `Il y a ${diffInDays} jour${diffInDays > 1 ? 's' : ''}`;
    if (diffInDays < 30) return `Il y a ${Math.floor(diffInDays / 7)} semaine${Math.floor(diffInDays / 7) > 1 ? 's' : ''}`;
    return formatDate(d);
  };

  if (isLoading) {
    return (
      <div className="space-y-4 py-8">
        {[1, 2, 3].map((i) => (
          <div key={i} className="py-6 border-b border-navy-700/10 animate-pulse">
            <div className="h-6 bg-slate-200 rounded w-3/4 mb-3"></div>
            <div className="h-4 bg-slate-200 rounded w-1/4 mb-4"></div>
            <div className="h-4 bg-slate-200 rounded w-full mb-2"></div>
            <div className="h-4 bg-slate-200 rounded w-5/6"></div>
          </div>
        ))}
      </div>
    );
  }

  if (!news || news.length === 0) {
    return (
      <div className="py-8">
        {fundamentalsNews && (
          <>
            <FundCard news={fundamentalsNews} onOpen={() => setFundDetail(fundamentalsNews)} />
            {fundDetail && <FundDetailPanel news={fundDetail} onClose={() => setFundDetail(null)} />}
          </>
        )}
        {brvmArticles.length > 0 && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 mb-3">
              <Star size={13} className="text-navy-600 fill-navy-600" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Analyses AfriBourse</span>
            </div>
            <div className="grid grid-cols-1 gap-3">
              {brvmArticles.map(a => (
                <BRVMArticleCard key={a.id} article={a} onOpen={() => setSelectedBRVM(a)} />
              ))}
            </div>
          </div>
        )}
        {selectedBRVM && <BRVMDetailPanel article={selectedBRVM} onClose={() => setSelectedBRVM(null)} />}
        {selectedDB && <DBArticlePanel article={selectedDB} onClose={() => setSelectedDB(null)} />}
        {dbArticles.length > 0 && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 mb-3">
              <Star size={13} className="text-navy-600 fill-navy-600" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Analyses publiées</span>
            </div>
            <div className="grid grid-cols-1 gap-3">
              {dbArticles.map(a => (
                <DBArticleCard key={a.id} article={a} onOpen={() => openDb(a)} />
              ))}
            </div>
          </div>
        )}
        {!fundamentalsNews && brvmArticles.length === 0 && dbArticles.length === 0 && (
          <StockNewsFallback symbol={(ticker ?? '').split(' ')[0]} sector={sector} sectorPeers={sectorPeers} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 py-8">
      {/* Card fondamentale si disponible pour ce ticker */}
      {fundamentalsNews && (
        <FundCard news={fundamentalsNews} onOpen={() => setFundDetail(fundamentalsNews)} />
      )}
      {fundDetail && <FundDetailPanel news={fundDetail} onClose={() => setFundDetail(null)} />}

      {/* Analyses BRVM pour ce ticker */}
      {brvmArticles.length > 0 && (
        <div className="mb-2">
          <div className="flex items-center gap-1.5 mb-3">
            <Star size={13} className="text-navy-600 fill-navy-600" />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Analyses AfriBourse</span>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {brvmArticles.map(a => (
              <BRVMArticleCard key={a.id} article={a} onOpen={() => setSelectedBRVM(a)} />
            ))}
          </div>
        </div>
      )}
      {selectedBRVM && <BRVMDetailPanel article={selectedBRVM} onClose={() => setSelectedBRVM(null)} />}
      {selectedDB && <DBArticlePanel article={selectedDB} onClose={() => setSelectedDB(null)} />}

      {/* Articles DB pour ce ticker */}
      {dbArticles.length > 0 && (
        <div className="mb-2">
          <div className="flex items-center gap-1.5 mb-3">
            <Star size={13} className="text-navy-600 fill-navy-600" />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Analyses publiées</span>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {dbArticles.map(a => (
              <DBArticleCard key={a.id} article={a} onOpen={() => openDb(a)} />
            ))}
          </div>
        </div>
      )}

      <h3 className="text-xl font-bold text-navy-900 mb-6">
        Dernières Actualités ({news.length})
      </h3>

      {news.map((item) => (
        <article
          key={item.id}
          className="py-5 border-b border-navy-700/10"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <h4 className="text-lg font-semibold text-navy-900 mb-2 hover:text-navy-700 transition-colors">
                {item.title}
              </h4>

              <div className="flex items-center space-x-3 text-sm text-slate-600 mb-3">
                <span className="font-medium text-navy-700">{item.source}</span>
                <span>•</span>
                <time dateTime={item.published_at.toString()}>
                  {getTimeAgo(item.published_at)}
                </time>
              </div>

              {item.summary && (
                <p className="text-slate-700 leading-relaxed mb-4">{item.summary}</p>
              )}

              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-2 text-navy-700 hover:text-navy-700 font-medium text-sm"
                >
                  <span>Lire l'article complet</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>

            <div className="flex-shrink-0">
              <div className="w-12 h-12 bg-navy-50 rounded-lg flex items-center justify-center">
                <Newspaper className="w-6 h-6 text-navy-700" />
              </div>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
