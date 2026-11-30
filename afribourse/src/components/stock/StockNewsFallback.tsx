// « À lire aussi » : affiché dans l'onglet Actualités quand le titre n'a aucun article.
// Priorité aux articles sur les actions du même secteur ; à défaut, les 2 derniers articles publiés.
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Newspaper } from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { BRVM_NEWS } from '../../data/brvm2026News';

type Item = { href: string; title: string; summary?: string | null; date: string | null; tickers: string[]; image?: string | null };

async function fetchRecent(): Promise<Item[]> {
  const res = await fetch(`${API_BASE_URL}/news?limit=50&light=1`);
  if (!res.ok) return [];
  const data = (await res.json()) as Array<{ slug: string | null; title: string; summary?: string | null; published_at: string | null; tickers?: string[]; image_url?: string | null }>;
  return (Array.isArray(data) ? data : [])
    .filter(a => a.slug)
    .map(a => ({ href: `/news/${a.slug}`, title: a.title, summary: a.summary, date: a.published_at, tickers: a.tickers ?? [], image: a.image_url }));
}

const STATIC: Item[] = BRVM_NEWS.map(a => ({
  href: `/news/${a.id}`,
  title: a.title,
  summary: a.summary,
  date: a.publishedAt,
  tickers: a.tickers.map(t => t.ticker),
  image: a.image_url ?? null,
}));

export default function StockNewsFallback({ symbol, sector, sectorPeers }: { symbol: string; sector?: string | null; sectorPeers: string[] }) {
  const { data: recent = [], isLoading } = useQuery({
    queryKey: ['news-recent-50'],
    queryFn: fetchRecent,
    staleTime: 10 * 60 * 1000,
  });

  const all = [...recent, ...STATIC]
    .filter((a, i, arr) => arr.findIndex(b => b.href === a.href || b.title === a.title) === i)
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));

  const peers = new Set(sectorPeers.filter(t => t !== symbol));
  const sameSector = all.filter(a => a.tickers.some(t => peers.has(t))).slice(0, 4);
  const items = sameSector.length > 0 ? sameSector : all.slice(0, 2);
  const isSector = sameSector.length > 0;

  return (
    <div className="py-6">
      <div className="flex items-start gap-3 pb-6 border-b border-navy-700/10">
        <Newspaper className="w-5 h-5 mt-0.5 text-slate-400 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold text-navy-700">Pas encore d'actualité sur {symbol}</p>
          <p className="text-sm text-slate-500">Les articles consacrés à cette action apparaîtront ici dès leur publication.</p>
        </div>
      </div>

      {isLoading && items.length === 0 ? (
        <div className="mt-6 space-y-4 animate-pulse">
          {[0, 1].map(i => <div key={i} className="h-14 rounded bg-slate-100" />)}
        </div>
      ) : items.length > 0 && (
        <section className="mt-6" aria-labelledby="read-also-title">
          <h3 id="read-also-title" className="text-lg font-extrabold text-navy-700">À lire aussi</h3>
          <p className="text-[13px] text-slate-500 mb-2">
            {isSector && sector ? `Actualités des autres valeurs du secteur ${sector}` : 'Dernières actualités du marché'}
          </p>
          <ul className="divide-y divide-navy-700/10">
            {items.map(a => (
              <li key={a.href}>
                <Link to={a.href} className="group flex items-start gap-4 py-4">
                  {a.image && (
                    <img
                      src={a.image}
                      alt=""
                      loading="lazy"
                      className="w-28 h-20 sm:w-36 sm:h-24 rounded-lg object-cover shrink-0 bg-slate-100"
                      onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      {a.tickers.slice(0, 3).map(t => (
                        <span key={t} className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${peers.has(t) ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-600'}`}>{t}</span>
                      ))}
                      {a.date && (
                        <time dateTime={a.date} className="text-[11px] text-slate-400">
                          {new Date(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </time>
                      )}
                    </div>
                    <p className="font-semibold text-slate-900 leading-snug group-hover:text-navy-700">{a.title}</p>
                    {a.summary && <p className="mt-1 text-sm text-slate-500 line-clamp-2">{a.summary}</p>}
                  </div>
                  <ChevronRight className="w-4 h-4 mt-1 shrink-0 text-slate-300 group-hover:text-brand-600" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
