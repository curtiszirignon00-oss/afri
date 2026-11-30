import { useEffect, useState } from 'react';
import { Star, RefreshCw, Loader2, Check, X, Lock, Undo2 } from 'lucide-react';
import { apiClient } from '../../lib/api-client';

// Modération des avis utilisateurs (sollicitation in-app + bouton page d'accueil).
// Un avis « privé » (consentement refusé ou note ≤ 3) ne peut pas être publié.

interface ReviewItem {
  id: string;
  rating: number;
  text: string;
  status: 'pending' | 'published' | 'rejected';
  source: string | null;
  public_consent: boolean | null;
  created_at: string;
  user: { id: string; name: string; lastname: string; email: string } | null;
}

type Filter = 'pending' | 'published' | 'rejected' | 'all';

const SOURCE_LABELS: Record<string, string> = {
  home: "Page d'accueil",
  quiz_passed: 'Après un quiz',
  trade: 'Après un trade',
};

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'pending', label: 'À modérer' },
  { key: 'published', label: 'Publiés' },
  { key: 'rejected', label: 'Rejetés' },
  { key: 'all', label: 'Tous' },
];

function fmt(d: string) {
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function AdminReviews() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [filter, setFilter] = useState<Filter>('pending');
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchReviews = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/reviews', { params: { status: filter } });
      setItems(res.data.data ?? []);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchReviews(); }, [filter]);

  const setStatus = async (id: string, status: ReviewItem['status']) => {
    setUpdating(id);
    setError(null);
    try {
      await apiClient.patch(`/reviews/${id}/status`, { status });
      await fetchReviews();
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Mise à jour impossible');
    } finally {
      setUpdating(null);
    }
  };

  const avg = items.length ? items.reduce((s, r) => s + r.rating, 0) / items.length : 0;

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden mb-8">
      <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 flex items-center">
            <Star className="w-5 h-5 text-amber-500 mr-2" />
            Avis utilisateurs ({items.length}{items.length ? ` · moyenne ${avg.toFixed(1)}/5` : ''})
          </h3>
          <p className="text-xs text-gray-500 mt-1">
            Seuls les avis publiés apparaissent sur le site. Les avis marqués « Privé » (pas d'accord d'affichage ou note ≤ 3) sont des retours internes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-gray-100 p-1 text-sm">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`px-3 py-1 rounded-md transition-colors ${filter === f.key ? 'bg-white shadow text-gray-900 font-medium' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <button onClick={fetchReviews} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Rafraîchir">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && <p className="px-6 py-2 text-sm text-red-600 bg-red-50">{error}</p>}

      {loading ? (
        <div className="p-8 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
      ) : items.length === 0 ? (
        <p className="p-8 text-center text-sm text-gray-500">Aucun avis dans cette catégorie.</p>
      ) : (
        <ul className="divide-y divide-gray-100 max-h-[32rem] overflow-y-auto">
          {items.map((r) => {
            const isPrivate = r.public_consent === false;
            return (
              <li key={r.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="flex" aria-label={`${r.rating} sur 5`}>
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star key={s} className={`w-4 h-4 ${s <= r.rating ? 'text-amber-500 fill-current' : 'text-gray-200'}`} />
                      ))}
                    </span>
                    <span className="font-medium text-gray-900">
                      {r.user ? `${r.user.name} ${r.user.lastname}` : 'Utilisateur supprimé'}
                    </span>
                    {r.user && <span className="text-gray-400">{r.user.email}</span>}
                  </div>
                  <p className="mt-1.5 text-gray-800">« {r.text} »</p>
                  <div className="mt-2 flex items-center gap-2 flex-wrap text-xs">
                    <span className="text-gray-500">{fmt(r.created_at)}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {SOURCE_LABELS[r.source ?? ''] ?? 'Origine inconnue'}
                    </span>
                    {isPrivate ? (
                      <span className="px-2 py-0.5 rounded-full bg-gray-800 text-white inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Privé
                      </span>
                    ) : r.public_consent === true ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">Affichage autorisé</span>
                    ) : null}
                    {filter === 'all' && (
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">{r.status}</span>
                    )}
                  </div>
                </div>

                <div className="flex gap-2 shrink-0">
                  {updating === r.id ? (
                    <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                  ) : (
                    <>
                      {r.status !== 'published' && !isPrivate && (
                        <button
                          onClick={() => setStatus(r.id, 'published')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                        >
                          <Check className="w-4 h-4" /> Publier
                        </button>
                      )}
                      {r.status !== 'rejected' && (
                        <button
                          onClick={() => setStatus(r.id, 'rejected')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                        >
                          <X className="w-4 h-4" /> {isPrivate ? 'Traité' : 'Rejeter'}
                        </button>
                      )}
                      {r.status !== 'pending' && (
                        <button
                          onClick={() => setStatus(r.id, 'pending')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg text-gray-500 hover:bg-gray-100"
                          aria-label="Remettre à modérer"
                        >
                          <Undo2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
