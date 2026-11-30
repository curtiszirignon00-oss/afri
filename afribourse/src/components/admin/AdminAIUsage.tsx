import { useEffect, useState } from 'react';
import { Cpu, RefreshCw, Loader2 } from 'lucide-react';
import { apiClient } from '../../lib/api-client';

// Consommation IA de SIMBA : journal écrit par la couche de routage du backend
// (ai/providers.ts → ai/usageLog.ts). Une ligne = un appel à un modèle.

interface ModelRow { route: string; answers: number; relayed: number; rateLimited: number; failed: number; tokens: number; avgMs: number }
interface SourceRow { source: string; answers: number; tokens: number; avgTokens: number; avgMs: number; relayed: number }
interface DayRow { date: string; answers: number; tokens: number; relayed: number; rateLimited: number; failed: number }
interface LiveRoute {
  route: string;
  ok: number;
  rateLimited: number;
  failed: number;
  lastError?: string;
  restingSeconds: number;
  restingReason: string | null;
  quota: { requestsLimit: number | null; requestsRemaining: number | null; tokensPerMinuteLimit: number | null; tokensPerMinuteRemaining: number | null; quotaAgeSeconds: number } | null;
}
interface AIUsage {
  days: number;
  totals: { answers: number; tokens: number; relayed: number; rateLimited: number; failed: number };
  byModel: ModelRow[];
  bySource: SourceRow[];
  byDay: DayRow[];
  grounding?: { checked: number; flagged: number; recent: { at: string; endpoint: string; model?: string; question?: string; numbers?: string }[] };
  live: { providers: { groq: boolean; gemini: boolean }; routes: LiveRoute[] };
  health: { calls: number; failures: number; consecutiveFailures: number; lastErrors: { at: string; source: string; error?: string }[]; lastAlertAt: string | null };
}

const SOURCE_LABELS: Record<string, string> = {
  analyst: 'Chat Analyste',
  portfolio: 'Conseiller portefeuille',
  'real-portfolio': 'Reporting portefeuille réel',
  'real-portfolio-extract': 'Lecture de relevé SGI',
  tutor: 'Tuteur',
  'market-analysis': 'Analyse rapide (fiche titre)',
  'stock-analysis': 'Analyse action (ancienne route)',
  coach: 'Coach (ancienne route)',
  'time-machine': 'Time Machine — guide',
  'time-machine-recap': 'Time Machine — récap',
  allocation: 'Allocation (onboarding)',
  'pulse-question': 'Question Pulse',
  'watchlist-summary': 'Résumé watchlist',
};

const nf = (n: number) => n.toLocaleString('fr-FR');
const shortRoute = (route: string) => route.replace(/^groq:/, '').replace(/^gemini:/, 'Gemini · ').replace(/^(openai|qwen|meta-llama)\//, '');
const REST_LABELS: Record<string, string> = { 'rate-limit': 'limite atteinte', 'model-gone': 'modèle retiré', auth: 'clé refusée', transient: 'panne passagère' };

export default function AdminAIUsage() {
  const [data, setData] = useState<AIUsage | null>(null);
  const [days, setDays] = useState(14);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await apiClient.get('/admin/ai-usage', { params: { days } });
      setData(res.data.data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [days]);

  const maxDayTokens = Math.max(1, ...(data?.byDay ?? []).map((d) => d.tokens));
  const relayRate = data && data.totals.answers > 0 ? Math.round((data.totals.relayed / data.totals.answers) * 100) : 0;

  return (
    <div className="mt-10">
      <div className="bg-gradient-to-r from-slate-800 to-indigo-800 rounded-xl shadow-lg p-6 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-white mb-1 flex items-center gap-2">
              <Cpu className="w-6 h-6" />
              Consommation IA — SIMBA
            </h2>
            <p className="text-indigo-200 text-sm">Tokens par modèle et par fonction, relais entre fournisseurs, quotas gratuits restants</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg bg-white/10 p-1 text-sm">
              {[7, 14, 30].map((d) => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={`px-3 py-1 rounded-md transition-colors ${days === d ? 'bg-white text-slate-900 font-semibold' : 'text-white/80 hover:text-white'}`}
                >
                  {d} j
                </button>
              ))}
            </div>
            <button onClick={load} title="Actualiser" className="p-2 rounded-lg bg-white/10 text-white hover:bg-white/20">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {error && <div className="bg-white rounded-xl p-6 text-center text-red-500 text-sm">Impossible de charger la consommation IA.</div>}
      {!error && !data && <div className="bg-white rounded-xl p-8 text-center text-gray-400">Chargement…</div>}

      {data && (
        <>
          {/* Chiffres clés */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            {[
              { label: 'Appels aux modèles', value: nf(data.totals.answers), sub: `${data.days} derniers jours` },
              { label: 'Tokens consommés', value: nf(data.totals.tokens), sub: data.totals.answers ? `${nf(Math.round(data.totals.tokens / data.totals.answers))} par appel` : '—' },
              { label: 'Réponses en relais', value: `${relayRate} %`, sub: `${nf(data.totals.relayed)} servies par un modèle de secours` },
              { label: 'Limites / pannes', value: `${nf(data.totals.rateLimited)} / ${nf(data.totals.failed)}`, sub: 'limites atteintes / échecs de modèle' },
            ].map((k) => (
              <div key={k.label} className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
                <p className="text-sm text-gray-500">{k.label}</p>
                <p className="text-2xl font-bold text-gray-900 mt-1">{k.value}</p>
                <p className="text-xs text-gray-400 mt-0.5">{k.sub}</p>
              </div>
            ))}
          </div>

          {data.totals.answers === 0 && data.totals.failed === 0 && data.totals.rateLimited === 0 && (
            <div className="bg-white rounded-xl border border-gray-100 p-6 mb-6 text-sm text-gray-500 text-center">
              Aucun appel enregistré sur la période. Le journal démarre au déploiement de cette version.
            </div>
          )}

          {/* État en direct */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 mb-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h3 className="font-semibold text-gray-900">État en direct des modèles</h3>
              <div className="flex gap-2 text-xs">
                <span className={`px-2 py-0.5 rounded-full ${data.live.providers.groq ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>Groq {data.live.providers.groq ? 'configuré' : 'sans clé'}</span>
                <span className={`px-2 py-0.5 rounded-full ${data.live.providers.gemini ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>Gemini {data.live.providers.gemini ? 'configuré' : 'sans clé (pas de relais)'}</span>
              </div>
            </div>
            {data.live.routes.length === 0 ? (
              <p className="text-sm text-gray-400">Aucun appel depuis le dernier démarrage du serveur.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                      <th className="py-2 pr-4 font-medium">Modèle</th>
                      <th className="py-2 pr-4 font-medium">État</th>
                      <th className="py-2 pr-4 font-medium">Requêtes restantes (jour)</th>
                      <th className="py-2 pr-4 font-medium">Tokens restants (minute)</th>
                      <th className="py-2 font-medium">Dernière erreur</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.live.routes.map((r) => (
                      <tr key={r.route} className="border-b border-gray-50">
                        <td className="py-2 pr-4 font-medium text-gray-800">{shortRoute(r.route)}</td>
                        <td className="py-2 pr-4">
                          {r.restingSeconds > 0 ? (
                            <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800">
                              au repos {r.restingSeconds >= 120 ? `${Math.round(r.restingSeconds / 60)} min` : `${r.restingSeconds} s`} · {REST_LABELS[r.restingReason ?? ''] ?? r.restingReason}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-xs bg-green-100 text-green-700">disponible</span>
                          )}
                        </td>
                        <td className="py-2 pr-4 text-gray-700">{r.quota?.requestsRemaining != null ? `${nf(r.quota.requestsRemaining)} / ${nf(r.quota.requestsLimit ?? 0)}` : '—'}</td>
                        <td className="py-2 pr-4 text-gray-700">{r.quota?.tokensPerMinuteRemaining != null ? `${nf(r.quota.tokensPerMinuteRemaining)} / ${nf(r.quota.tokensPerMinuteLimit ?? 0)}` : '—'}</td>
                        <td className="py-2 text-xs text-gray-400 max-w-xs truncate" title={r.lastError}>{r.lastError ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] text-gray-400 mt-3">
              État en mémoire du serveur, remis à zéro à chaque redémarrage. Les quotas sont ceux annoncés par Groq à son dernier appel ; Gemini n'en communique pas (voir Google AI Studio).
            </p>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
            {/* Par modèle */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Par modèle</h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                      <th className="py-2 pr-3 font-medium">Modèle</th>
                      <th className="py-2 pr-3 font-medium text-right">Appels</th>
                      <th className="py-2 pr-3 font-medium text-right">Tokens</th>
                      <th className="py-2 pr-3 font-medium text-right">En relais</th>
                      <th className="py-2 pr-3 font-medium text-right">Limites</th>
                      <th className="py-2 pr-3 font-medium text-right">Échecs</th>
                      <th className="py-2 font-medium text-right">Durée moy.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byModel.map((m) => (
                      <tr key={m.route} className="border-b border-gray-50">
                        <td className="py-2 pr-3 font-medium text-gray-800">{shortRoute(m.route)}</td>
                        <td className="py-2 pr-3 text-right">{nf(m.answers)}</td>
                        <td className="py-2 pr-3 text-right">{nf(m.tokens)}</td>
                        <td className="py-2 pr-3 text-right text-gray-500">{nf(m.relayed)}</td>
                        <td className={`py-2 pr-3 text-right ${m.rateLimited ? 'text-amber-600 font-semibold' : 'text-gray-400'}`}>{nf(m.rateLimited)}</td>
                        <td className={`py-2 pr-3 text-right ${m.failed ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>{nf(m.failed)}</td>
                        <td className="py-2 text-right text-gray-500">{m.avgMs ? `${(m.avgMs / 1000).toFixed(1)} s` : '—'}</td>
                      </tr>
                    ))}
                    {data.byModel.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-gray-400">Aucune donnée</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Par fonction */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
              <h3 className="font-semibold text-gray-900 mb-4">Par fonction</h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                      <th className="py-2 pr-3 font-medium">Fonction</th>
                      <th className="py-2 pr-3 font-medium text-right">Appels</th>
                      <th className="py-2 pr-3 font-medium text-right">Tokens</th>
                      <th className="py-2 pr-3 font-medium text-right">Tokens / appel</th>
                      <th className="py-2 font-medium text-right">Durée moy.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.bySource.map((s) => (
                      <tr key={s.source} className="border-b border-gray-50">
                        <td className="py-2 pr-3 font-medium text-gray-800">{SOURCE_LABELS[s.source] ?? s.source}</td>
                        <td className="py-2 pr-3 text-right">{nf(s.answers)}</td>
                        <td className="py-2 pr-3 text-right">{nf(s.tokens)}</td>
                        <td className="py-2 pr-3 text-right text-gray-500">{nf(s.avgTokens)}</td>
                        <td className="py-2 text-right text-gray-500">{s.avgMs ? `${(s.avgMs / 1000).toFixed(1)} s` : '—'}</td>
                      </tr>
                    ))}
                    {data.bySource.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-gray-400">Aucune donnée</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-gray-400 mt-3">Un appel = une requête à un modèle. Une question qui consulte un outil en compte deux.</p>
            </div>
          </div>

          {/* Par jour */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 mb-6">
            <h3 className="font-semibold text-gray-900 mb-4">Tokens par jour</h3>
            {data.byDay.length === 0 ? (
              <p className="text-sm text-gray-400">Aucune donnée</p>
            ) : (
              <div className="space-y-1.5">
                {data.byDay.map((d) => (
                  <div key={d.date} className="flex items-center gap-3 text-xs">
                    <span className="w-16 text-gray-500 shrink-0">{new Date(d.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span>
                    <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.max(1, (d.tokens / maxDayTokens) * 100)}%` }} />
                    </div>
                    <span className="w-24 text-right text-gray-700 shrink-0">{nf(d.tokens)} tokens</span>
                    <span className="w-20 text-right text-gray-400 shrink-0">{nf(d.answers)} appels</span>
                    <span className={`w-28 text-right shrink-0 ${d.rateLimited || d.failed ? 'text-amber-600' : 'text-gray-300'}`}>
                      {d.rateLimited} limites · {d.failed} échecs
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Contrôle des chiffres cités */}
          {data.grounding && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 mb-6">
              <h3 className="font-semibold text-gray-900 mb-1">Contrôle des chiffres cités</h3>
              <p className="text-sm text-gray-600">
                {data.grounding.checked === 0
                  ? 'Aucune réponse de chat contrôlée sur la période.'
                  : <>
                      <span className={`font-bold ${data.grounding.flagged ? 'text-amber-600' : 'text-green-600'}`}>
                        {data.grounding.flagged} réponse(s) sur {data.grounding.checked}
                      </span>{' '}
                      contiennent au moins un chiffre introuvable dans les données fournies au modèle.
                    </>}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Contrôle automatique après l'envoi de la réponse (rien n'est bloqué). Un signalement n'est pas toujours une erreur : il peut s'agir d'un calcul du modèle. À relire.
              </p>
              {data.grounding.recent.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-xs">
                  {data.grounding.recent.map((g, i) => (
                    <li key={i} className="text-gray-600">
                      <span className="text-gray-400">{new Date(g.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                      {' · '}<span className="font-medium">{SOURCE_LABELS[g.endpoint] ?? g.endpoint}</span>
                      {' · '}« {g.question} » → <span className="font-mono text-amber-700">{g.numbers}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Pannes récentes (surveillance, fenêtre d'une heure) */}
          {data.health.lastErrors.length > 0 && (
            <div className="bg-white rounded-xl shadow-sm border border-red-100 p-6">
              <h3 className="font-semibold text-gray-900 mb-1">Pannes sur la dernière heure</h3>
              <p className="text-xs text-gray-500 mb-3">
                {data.health.failures} échec(s) sur {data.health.calls} appel(s), {data.health.consecutiveFailures} d'affilée
                {data.health.lastAlertAt ? ` · dernière alerte email : ${new Date(data.health.lastAlertAt).toLocaleString('fr-FR')}` : ''}
              </p>
              <ul className="space-y-1 text-xs">
                {data.health.lastErrors.map((e, i) => (
                  <li key={i} className="text-gray-600">
                    <span className="text-gray-400">{new Date(e.at).toLocaleTimeString('fr-FR')}</span> · <span className="font-medium">{e.source}</span> · <span className="font-mono">{e.error}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
