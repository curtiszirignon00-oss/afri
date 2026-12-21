// Admin : abonnés en cours, ventes, échéances, limites rencontrées et accès ouverts à la main.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { PLAN_LABELS } from '../../hooks/usePlan';
import { fcfa } from '../../lib/planComparison';
import { endGrant, fetchObservations, fetchSubscribers, grantSubscription } from '../../services/plansApi';

const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const STATUS: Record<string, string> = { active: 'Actif', converted: 'Converti en Pro', refunded: 'Remboursé ou retiré' };
const FEATURES: Record<string, string> = {
  'watchlist.stocks': 'Titres en watchlist', 'watchlist.lists': 'Listes', 'alerts.active': 'Alertes actives', 'alerts.score': 'Alertes sur le score', 'alerts.results': 'Alertes de résultats',
  'simba.questions': 'Questions SIMBA', 'simba.portfolios': 'SIMBA sur les portefeuilles', 'timemachine.scenarios': 'Time Machine', 'portfolios.simulated': 'Portefeuilles simulés',
  'portfolios.real': 'Portefeuilles réels', 'portfolios.performance': 'Performance', 'portfolios.pdf': 'Rapport PDF', 'valuation.scenarios': 'Scénarios de valorisation', 'valuation.edit': 'Hypothèses modifiables',
  'fundamentals.export': 'Export Excel', 'score.filters': 'Filtres par score', 'compare.scores': 'Comparer les scores', 'watchlist.valuation': 'Colonne Valorisation',
};

export default function AdminSubscribers() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-subscribers'], queryFn: fetchSubscribers });
  const observations = useQuery({ queryKey: ['admin-plan-observations'], queryFn: fetchObservations });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin-subscribers'] });
  const [form, setForm] = useState({ email: '', plan: 'investisseur', days: '30', note: '' });
  const grant = useMutation({
    mutationFn: () => grantSubscription({ ...form, days: Number(form.days) }),
    onSuccess: (r) => { toast.success(`Accès ouvert jusqu’au ${date(r.endsAt)}`); setForm((f) => ({ ...f, email: '', note: '' })); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const revoke = useMutation({ mutationFn: endGrant, onSuccess: () => { toast.success('Accès retiré'); refresh(); }, onError: (e: Error) => toast.error(e.message) });

  if (isLoading) return <p className="py-10 text-slate-500">Chargement des abonnés…</p>;
  if (isError || !data) return <p className="py-10 text-slate-600">Les abonnés n’ont pas pu être chargés.</p>;

  const count = (plan: string) => data.subscribers.filter((s) => s.plan === plan).length;
  const soon = data.subscribers.filter((s) => s.endsAt && Date.parse(s.endsAt) - Date.now() < 7 * 86_400_000);
  const figures: [string, string][] = [
    ['Investisseur', String(count('investisseur'))], ['Pro', String(count('pro'))],
    ['Ventes du mois', `${fcfa(data.sales.month)} (${data.sales.monthCount})`], ['Ventes au total', `${fcfa(data.sales.total)} (${data.sales.totalCount})`],
    ['Échéance sous 7 jours', String(soon.length)], ['Non renouvelés', String(data.lapsed)],
  ];
  const input = 'min-h-10 rounded-lg border border-slate-300 px-3 text-sm';
  const th = 'py-2 pr-4 font-semibold';
  const submit = (e: FormEvent) => { e.preventDefault(); grant.mutate(); };

  return (
    <div className="space-y-10">
      <p className="text-sm text-slate-600">
        Vente : <strong className="text-navy-700">{data.onSale ? 'ouverte' : 'fermée'}</strong>. Limites : <strong className="text-navy-700">{data.enforced ? 'appliquées' : 'observées, sans blocage des fonctions déjà ouvertes'}</strong>.
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-navy-700/10 py-5 lg:grid-cols-3">
        {figures.map(([k, v]) => <div key={k}><dt className="text-sm text-slate-600">{k}</dt><dd className="mt-0.5 text-xl font-extrabold tabular-nums text-navy-700">{v}</dd></div>)}
      </dl>

      <section>
        <h2 className="text-lg font-bold text-navy-700">Ouvrir un accès à la main</h2>
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={submit}>
          <label className="text-sm text-slate-600">E-mail du compte<br /><input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={`${input} w-64`} /></label>
          <label className="text-sm text-slate-600">Formule<br /><select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })} className={input}><option value="investisseur">Investisseur</option><option value="pro">Pro</option></select></label>
          <label className="text-sm text-slate-600">Jours<br /><input type="number" required min={1} max={365} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} className={`${input} w-24`} /></label>
          <label className="text-sm text-slate-600">Motif<br /><input type="text" maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${input} w-56`} /></label>
          <button type="submit" disabled={grant.isPending} className="min-h-10 rounded-lg bg-navy-700 px-4 text-sm font-bold text-white hover:bg-navy-800 disabled:opacity-60">Ouvrir l’accès</button>
        </form>
      </section>

      <section>
        <h2 className="text-lg font-bold text-navy-700">Abonnés en cours</h2>
        {!data.subscribers.length ? <p className="mt-2 text-sm text-slate-600">Aucun abonné pour le moment.</p> : (
          <div className="mt-2 max-h-96 overflow-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead><tr className="border-b border-slate-300 text-slate-600"><th className={th}>Abonné</th><th className={th}>Formule</th><th className={th}>Fin</th><th className={th}>Origine</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.subscribers.map((s) => (
                  <tr key={s.userId}>
                    <td className="py-2 pr-4"><span className="font-semibold text-navy-700">{s.name}</span> <span className="text-slate-500">{s.email}</span></td>
                    <td className="py-2 pr-4">{PLAN_LABELS[s.plan]}</td>
                    <td className="py-2 pr-4">{s.endsAt ? date(s.endsAt) : '—'}{s.inGrace && ' (échu)'}</td>
                    <td className="py-2">{s.paid ? 'Payé' : 'Offert'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-bold text-navy-700">Derniers mouvements</h2>
        {!data.recent.length ? <p className="mt-2 text-sm text-slate-600">Aucun mouvement.</p> : (
          <div className="relative mt-2 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead><tr className="border-b border-slate-300 text-slate-600"><th className={th}>Date</th><th className={th}>Compte</th><th className={th}>Formule</th><th className={th}>Montant</th><th className={th}>Accès</th><th className={th}>État</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.recent.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-4">{date(r.created_at)}</td><td className="py-2 pr-4">{r.email}</td><td className="py-2 pr-4">{PLAN_LABELS[r.plan]}</td>
                    <td className="py-2 pr-4">{r.source === 'admin' ? `Offert${r.note ? ` : ${r.note}` : ''}` : fcfa(r.paidAmount)}</td>
                    <td className="py-2 pr-4">{date(r.startsAt)} → {date(r.endsAt)}</td><td className="py-2 pr-4">{STATUS[r.status] ?? r.status}</td>
                    <td className="py-2 text-right">
                      {r.source === 'admin' && r.status === 'active' && Date.parse(r.endsAt) > Date.now() && (
                        <button type="button" disabled={revoke.isPending} onClick={() => { if (window.confirm(`Retirer l’accès offert à ${r.email} ?`)) revoke.mutate(r.id); }} className="font-semibold text-red-700 hover:underline">Retirer</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-bold text-navy-700">Limites rencontrées sur 14 jours</h2>
        {!observations.data?.features.length ? <p className="mt-2 text-sm text-slate-600">Aucune limite rencontrée.</p> : (
          <ul className="mt-2 max-w-xl divide-y divide-slate-100 text-sm">
            {observations.data.features.map((f) => (
              <li key={f.feature} className="flex justify-between gap-4 py-2"><span>{FEATURES[f.feature] ?? f.feature}</span><span className="tabular-nums text-slate-600">{f.users} membre{f.users > 1 ? 's' : ''}, {f.hits} fois</span></li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
