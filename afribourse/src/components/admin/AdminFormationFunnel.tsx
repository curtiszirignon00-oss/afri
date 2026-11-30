// Admin — entonnoir de la page /formation et prospects à relancer.
// Données : GET /api/admin/formation-funnel?days=N (visites, étapes, paiements recoupés).
// Un e-mail récapitulatif des prospects chauds part aussi chaque heure (backend).
import { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, MessageCircle, RefreshCw, Target } from 'lucide-react';
import { apiClient } from '../../lib/api-client';

type Stage = 'visited' | 'engaged' | 'checkout_started' | 'payment_started' | 'payment_failed' | 'paid';

interface Lead {
  userId: string;
  name: string;
  email: string | null;
  phone: string | null;
  stage: Stage;
  visits: number;
  firstSeen: string;
  lastSeen: string;
  lastPaymentStatus: string | null;
  failureReason: string | null;
  operator: string | null;
  source: string | null;
  alreadyOwner: boolean;
}

interface Funnel {
  days: number;
  totals: { anonymousVisits: number; loggedVisitors: number; engaged: number; checkoutStarted: number; paymentStarted: number; paid: number };
  conversionRate: number;
  leads: Lead[];
}

const STAGE_LABEL: Record<Stage, string> = {
  visited: 'A visité',
  engaged: "A lu l'offre",
  checkout_started: 'A cliqué « Débloquer »',
  payment_started: 'Paiement en cours',
  payment_failed: 'Paiement échoué / abandonné',
  paid: 'A payé',
};
const STAGE_TONE: Record<Stage, string> = {
  visited: 'bg-slate-100 text-slate-600',
  engaged: 'bg-navy-50 text-navy-700',
  checkout_started: 'bg-brand-50 text-brand-800',
  payment_started: 'bg-brand-100 text-brand-800',
  payment_failed: 'bg-red-50 text-red-700',
  paid: 'bg-emerald-50 text-emerald-700',
};

const waNumber = (phone: string | null) => {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d : null;
};
const fmtDate = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function AdminFormationFunnel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Funnel | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyToFollow, setOnlyToFollow] = useState(true);

  const load = async (d = days) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get(`/admin/formation-funnel?days=${d}`);
      setData(res.data?.data ?? null);
    } catch {
      setError("Impossible de charger l'entonnoir.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(days); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const leads = useMemo(() => {
    const all = data?.leads ?? [];
    return onlyToFollow ? all.filter(l => l.stage !== 'paid' && !l.alreadyOwner) : all;
  }, [data, onlyToFollow]);

  const exportCsv = () => {
    const head = ['Nom', 'Email', 'Téléphone', 'Étape', 'Visites', 'Première visite', 'Dernière activité', 'Dernier paiement', 'Motif échec', 'Opérateur', 'Source'];
    const rows = leads.map(l => [l.name, l.email ?? '', l.phone ?? '', STAGE_LABEL[l.stage], l.visits, l.firstSeen, l.lastSeen, l.lastPaymentStatus ?? '', l.failureReason ?? '', l.operator ?? '', l.source ?? '']);
    const csv = [head, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `prospects-formation-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const t = data?.totals;
  const steps = t ? [
    { label: 'Visiteurs connectés', value: t.loggedVisitors, hint: `+ ${t.anonymousVisits} visites anonymes` },
    { label: "Ont lu l'offre", value: t.engaged },
    { label: 'Ont cliqué « Débloquer »', value: t.checkoutStarted },
    { label: 'Ont lancé un paiement', value: t.paymentStarted },
    { label: 'Ont payé', value: t.paid, hint: `${data!.conversionRate} % des visiteurs connectés` },
  ] : [];

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden mb-8">
      <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Target className="w-5 h-5 text-brand-600" /> Formation — entonnoir & relances
          </h3>
          <p className="text-xs text-gray-500 mt-1">
            Visiteurs de /formation, étape atteinte et paiements. Un e-mail récapitulatif des prospects chauds part chaque heure.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select value={days} onChange={e => setDays(Number(e.target.value))} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
            {[7, 30, 90].map(d => <option key={d} value={d}>{d} jours</option>)}
          </select>
          <button onClick={() => load()} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Rafraîchir">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </button>
          <button onClick={exportCsv} disabled={!leads.length} className="inline-flex items-center gap-1.5 rounded-lg bg-navy-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
            <Download className="w-4 h-4" /> CSV
          </button>
        </div>
      </div>

      {error && <p className="px-6 py-4 text-sm text-red-600">{error}</p>}

      {t && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-px bg-gray-100 border-b border-gray-200">
          {steps.map((s, i) => (
            <div key={s.label} className="bg-white px-5 py-4">
              <p className="text-2xl font-extrabold text-navy-700 tabular-nums">{s.value}</p>
              <p className="text-xs text-gray-500">{s.label}</p>
              {i > 0 && steps[i - 1].value > 0 && (
                <p className="text-[11px] text-brand-700 mt-0.5">{Math.round((s.value / steps[i - 1].value) * 100)} % de l'étape précédente</p>
              )}
              {s.hint && <p className="text-[11px] text-gray-400 mt-0.5">{s.hint}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="px-6 py-3 flex items-center gap-2 text-sm">
        <label className="inline-flex items-center gap-2 text-gray-600">
          <input type="checkbox" checked={onlyToFollow} onChange={e => setOnlyToFollow(e.target.checked)} />
          Seulement les prospects à relancer (sans les acheteurs)
        </label>
        <span className="ml-auto text-gray-400">{leads.length} ligne(s)</span>
      </div>

      <div className="overflow-x-auto max-h-[520px]">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 sticky top-0">
            <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="px-4 py-2">Prospect</th>
              <th className="px-4 py-2">Étape</th>
              <th className="px-4 py-2">Visites</th>
              <th className="px-4 py-2">Dernière activité</th>
              <th className="px-4 py-2">Source</th>
              <th className="px-4 py-2">Relancer</th>
            </tr>
          </thead>
          <tbody>
            {leads.map(l => {
              const wa = waNumber(l.phone);
              const first = l.name.split(' ')[0] || '';
              const msg = encodeURIComponent(
                l.stage === 'payment_failed'
                  ? `Bonjour ${first}, c'est l'équipe AfriBourse. Votre paiement pour la Formation Complète n'a pas abouti — voulez-vous qu'on vous aide à le finaliser ?`
                  : `Bonjour ${first}, c'est l'équipe AfriBourse. Vous vous intéressiez à la Formation Complète : avez-vous une question avant de vous lancer ?`,
              );
              return (
                <tr key={l.userId} className="border-t border-gray-100 align-top">
                  <td className="px-4 py-2.5">
                    <p className="font-semibold text-gray-900">{l.name}</p>
                    <p className="text-xs text-gray-500">{l.email ?? '—'}{l.phone ? ` · ${l.phone}` : ''}</p>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_TONE[l.stage]}`}>{STAGE_LABEL[l.stage]}</span>
                    {l.failureReason && <p className="text-[11px] text-red-600 mt-0.5">{l.failureReason}</p>}
                    {l.alreadyOwner && <p className="text-[11px] text-gray-400 mt-0.5">Accès déjà actif</p>}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{l.visits}</td>
                  <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{fmtDate(l.lastSeen)}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-500 max-w-[160px] truncate" title={l.source ?? ''}>{l.source ?? '—'}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {wa ? (
                      <a href={`https://wa.me/${wa}?text=${msg}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline">
                        <MessageCircle className="w-4 h-4" /> WhatsApp
                      </a>
                    ) : l.email ? (
                      <a href={`mailto:${l.email}?subject=${encodeURIComponent('Votre Formation Complète AfriBourse')}`} className="text-navy-700 font-semibold hover:underline">E-mail</a>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
            {!loading && !leads.length && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Aucun prospect sur la période.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
