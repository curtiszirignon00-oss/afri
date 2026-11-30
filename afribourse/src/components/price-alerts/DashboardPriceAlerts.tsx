import { useState, useRef, useEffect } from 'react';
import { toast } from 'react-hot-toast';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, BellOff, TrendingUp, TrendingDown, Trash2, ChevronDown, Plus, ArrowRight, Power } from 'lucide-react';
import { usePriceAlerts, useTogglePriceAlert, useDeletePriceAlert } from '../../hooks/usePriceAlerts';
import { describeAlert } from '../../utils/alertRules';

const OPEN_KEY = 'afb:dashboard:alerts:open';

/**
 * Alertes de prix en liste déroulante : l'en-tête résume (actives / déclenchées),
 * un clic déplie la liste complète. L'état ouvert/fermé est mémorisé.
 * Classes claires de la charte ; sur les pages « verre », le parent .glass-adapt les convertit.
 */
export default function DashboardPriceAlerts({ id }: { id?: string }) {
  const navigate = useNavigate();
  const { data: alerts, isLoading } = usePriceAlerts();
  const toggleMutation = useTogglePriceAlert();
  const deleteMutation = useDeletePriceAlert();
  const [open, setOpen] = useState<boolean>(() => {
    try { return localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
  });
  const toggleOpen = () => setOpen(v => {
    try { localStorage.setItem(OPEN_KEY, v ? '0' : '1'); } catch { /* stockage indisponible */ }
    return !v;
  });

  // Détecter les alertes nouvellement déclenchées et afficher un toast
  const prevNotifiedRef = useRef<Map<string, boolean>>(new Map());
  useEffect(() => {
    if (!alerts) return;
    const prevMap = prevNotifiedRef.current;
    if (prevMap.size === 0) {
      alerts.forEach(a => prevMap.set(a.id, a.is_notified));
      return;
    }
    alerts.forEach(alert => {
      const wasNotified = prevMap.get(alert.id);
      if (wasNotified === false && alert.is_notified) {
        toast.success(`Alerte ${alert.stock_ticker} déclenchée : ${describeAlert(alert)}`, { duration: 8000 });
      }
      prevMap.set(alert.id, alert.is_notified);
    });
  }, [alerts]);

  const handleDelete = (alertId: string) => {
    if (window.confirm('Supprimer cette alerte ?')) deleteMutation.mutate(alertId);
  };

  const list = alerts ?? [];
  const triggered = list.filter(a => a.is_notified);
  const active = list.filter(a => a.is_active && !a.is_notified);
  const inactive = list.filter(a => !a.is_active && !a.is_notified);
  const ordered = [...triggered, ...active, ...inactive];

  return (
    <section id={id} className="scroll-mt-28">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls="dash-alerts-list"
        className="w-full flex items-center gap-3 text-left group"
      >
        <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
          <Bell className="w-4 h-4 text-brand-400" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-extrabold text-navy-700 group-hover:text-brand-700 transition-colors">Alertes de prix</h2>
          <p className="text-xs text-slate-500">
            {isLoading ? 'Chargement…' : list.length === 0 ? 'Aucune alerte configurée' : `${list.length} alerte${list.length > 1 ? 's' : ''}`}
          </p>
        </div>
        {active.length > 0 && (
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <span className="w-2 h-2 rounded-full bg-green-500" aria-hidden="true" /> {active.length} active{active.length > 1 ? 's' : ''}
          </span>
        )}
        {triggered.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700">
            <span className="w-2 h-2 rounded-full bg-brand-500" aria-hidden="true" /> {triggered.length} déclenchée{triggered.length > 1 ? 's' : ''}
          </span>
        )}
        <ChevronDown className={`w-5 h-5 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180 text-brand-500' : 'text-slate-400'}`} aria-hidden="true" />
      </button>

      {open && (
        <div id="dash-alerts-list" className="mt-4">
          {list.length === 0 ? (
            <div className="py-6 text-center border-t border-navy-700/10">
              <BellOff className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-500 max-w-sm mx-auto">
                Soyez prévenu quand le cours d'une action atteint le niveau que vous visez.
              </p>
              <button
                type="button"
                onClick={() => navigate('/markets')}
                className="mt-4 inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" /> Créer une alerte
              </button>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                {ordered.map(alert => {
                  const up = alert.alert_type === 'ABOVE';
                  const status = alert.is_notified ? 'triggered' : alert.is_active ? 'active' : 'off';
                  return (
                    <li key={alert.id} className={`flex items-center gap-3 py-3 ${status === 'off' ? 'opacity-60' : ''}`}>
                      <span className={`w-1 self-stretch rounded-full ${status === 'triggered' ? 'bg-brand-500' : status === 'active' ? 'bg-green-500' : 'bg-slate-300'}`} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Link to={`/stock/${alert.stock_ticker}`} className="font-bold text-navy-700 hover:text-brand-700">{alert.stock_ticker}</Link>
                          {alert.alert_type === 'MULTI' ? (
                            <>
                              <Bell className="w-4 h-4 text-brand-600" aria-label="Alerte multicritère" />
                              <span className="text-sm text-slate-600 truncate" title={describeAlert(alert)}>{alert.label ? <strong className="text-navy-900">{alert.label} · </strong> : null}{describeAlert(alert)}</span>
                            </>
                          ) : (
                            <>
                              {up
                                ? <TrendingUp className="w-4 h-4 text-green-600" aria-label="Au-dessus" />
                                : <TrendingDown className="w-4 h-4 text-red-600" aria-label="En dessous" />}
                              <span className="text-sm text-slate-600 truncate">
                                {up ? 'au-dessus de' : 'en dessous de'} <span className="font-semibold text-navy-900 tabular-nums">{alert.target_price.toLocaleString('fr-FR')} F</span>
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {status === 'triggered'
                            ? <>Déclenchée{alert.triggered_at ? ` le ${new Date(alert.triggered_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}{alert.triggered_price ? ` · ${alert.triggered_price.toLocaleString('fr-FR')} F` : ''}</>
                            : status === 'active' ? 'Active' : 'Désactivée'}
                        </p>
                      </div>
                      {!alert.is_notified && (
                        <button
                          type="button"
                          onClick={() => toggleMutation.mutate({ alertId: alert.id, isActive: !alert.is_active })}
                          className="p-2 rounded-lg text-slate-500 hover:text-navy-700 hover:bg-navy-700/[0.06]"
                          title={alert.is_active ? 'Désactiver' : 'Activer'}
                          aria-label={`${alert.is_active ? 'Désactiver' : 'Activer'} l'alerte ${alert.stock_ticker}`}
                        >
                          <Power className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(alert.id)}
                        className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50"
                        title="Supprimer"
                        aria-label={`Supprimer l'alerte ${alert.stock_ticker}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                type="button"
                onClick={() => navigate('/markets')}
                className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-navy-700 hover:text-brand-700"
              >
                Créer une autre alerte <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
