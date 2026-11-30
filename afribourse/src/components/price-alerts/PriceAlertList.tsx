import { useState } from 'react';
import {
  Bell,
  BellOff,
  TrendingUp,
  TrendingDown,
  Edit2,
  Trash2,
  CheckCircle,
  Clock,
  Mail,
  Smartphone,
  AlertCircle,
} from 'lucide-react';
import { useStockAlerts, useTogglePriceAlert, useDeletePriceAlert } from '../../hooks/usePriceAlerts';
import { PriceAlert } from '../../types';
import PriceAlertModal from './PriceAlertModal';
import { describeAlert } from '../../utils/alertRules';

interface PriceAlertListProps {
  stockTicker: string;
  currentPrice: number;
  companyName: string;
}

export default function PriceAlertList({ stockTicker, currentPrice, companyName }: PriceAlertListProps) {
  const { data: alerts, isLoading } = useStockAlerts(stockTicker);
  const toggleMutation = useTogglePriceAlert();
  const deleteMutation = useDeletePriceAlert();

  const [editingAlert, setEditingAlert] = useState<PriceAlert | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleToggle = (alertId: string, isActive: boolean) => {
    toggleMutation.mutate({ alertId, isActive });
  };

  const handleDelete = (alertId: string) => {
    if (window.confirm('Êtes-vous sûr de vouloir supprimer cette alerte ?')) {
      deleteMutation.mutate(alertId);
    }
  };

  const handleEdit = (alert: PriceAlert) => {
    setEditingAlert(alert);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingAlert(null);
  };

  if (isLoading) {
    return (
      <div className="py-6 border-t border-navy-700/10">
        <div className="animate-pulse space-y-4">
          <div className="h-4 bg-slate-200 rounded w-1/3"></div>
          <div className="h-20 bg-slate-200 rounded"></div>
        </div>
      </div>
    );
  }

  if (!alerts || alerts.length === 0) {
    return (
      <>
        <div className="py-6 border-t border-navy-700/10">
          <div className="text-center py-6">
            <BellOff className="w-10 h-10 text-slate-300 mx-auto mb-3" aria-hidden="true" />
            <p className="text-navy-700 font-semibold mb-1">Aucune alerte configurée</p>
            <p className="text-sm text-slate-500 mb-4">
              Créez une alerte pour être notifié quand le prix atteint un certain niveau
            </p>
            <button
              type="button"
              onClick={() => { setEditingAlert(null); setIsModalOpen(true); }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500 hover:bg-brand-400 text-navy-900 text-sm font-semibold transition-colors"
            >
              <Bell className="w-4 h-4" aria-hidden="true" /> Créer une alerte
            </button>
          </div>
        </div>
        <PriceAlertModal
          isOpen={isModalOpen}
          onClose={handleCloseModal}
          stockTicker={stockTicker}
          currentPrice={currentPrice}
          companyName={companyName}
          existingAlert={null}
        />
      </>
    );
  }

  return (
    <>
      <div className="border-t border-navy-700/10">
        <div className="p-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-brand-700" />
            <h3 className="font-semibold text-navy-900">
              Mes alertes ({alerts.length})
            </h3>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {alerts.map((alert) => {
            const isPriceAboveTarget = currentPrice >= alert.target_price;
            const isPriceBelowTarget = currentPrice <= alert.target_price;
            const isMulti = alert.alert_type === 'MULTI';
            const shouldTrigger =
              (alert.alert_type === 'ABOVE' && isPriceAboveTarget) ||
              (alert.alert_type === 'BELOW' && isPriceBelowTarget);

            return (
              <div
                key={alert.id}
                className={`p-4 transition-colors ${
                  alert.is_notified ? 'bg-slate-50' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  {/* Info alerte */}
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-2">
                      {isMulti ? (
                        <Bell className="w-5 h-5 text-brand-600" />
                      ) : alert.alert_type === 'ABOVE' ? (
                        <TrendingUp className="w-5 h-5 text-green-600" />
                      ) : (
                        <TrendingDown className="w-5 h-5 text-red-600" />
                      )}
                      <span className="font-medium text-navy-900">
                        {isMulti ? (alert.label || 'Alerte multicritère') : `${alert.target_price.toLocaleString('fr-FR')} FCFA`}
                      </span>

                      {/* Badges */}
                      {alert.is_notified && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                          <CheckCircle className="w-3 h-3" />
                          Déclenchée
                        </span>
                      )}
                      {!alert.is_active && !alert.is_notified && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-navy-900">
                          <Clock className="w-3 h-3" />
                          Désactivée
                        </span>
                      )}
                      {alert.is_active && !alert.is_notified && shouldTrigger && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-brand-100 text-brand-700 animate-pulse">
                          <AlertCircle className="w-3 h-3" />
                          Prête
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-slate-600 mb-2">
                      {isMulti
                        ? `Alerter quand : ${describeAlert(alert)}${alert.repeat === 'session' ? ' (à chaque séance)' : ''}`
                        : alert.alert_type === 'ABOVE'
                        ? `Alerter quand le prix dépasse ${alert.target_price.toLocaleString('fr-FR')} FCFA`
                        : `Alerter quand le prix descend sous ${alert.target_price.toLocaleString('fr-FR')} FCFA`}
                    </p>

                    {/* Notifications */}
                    <div className="flex items-center gap-3 text-xs text-slate-500">
                      {alert.notify_email && (
                        <span className="flex items-center gap-1">
                          <Mail className="w-3 h-3" />
                          Email
                        </span>
                      )}
                      {alert.notify_in_app && (
                        <span className="flex items-center gap-1">
                          <Smartphone className="w-3 h-3" />
                          In-app
                        </span>
                      )}
                    </div>

                    {/* Date de déclenchement */}
                    {alert.triggered_at && (
                      <p className="text-xs text-slate-500 mt-2">
                        Déclenchée le{' '}
                        {new Date(alert.triggered_at).toLocaleDateString('fr-FR', {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        à {alert.triggered_price?.toLocaleString('fr-FR')} FCFA
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2">
                    {!alert.is_notified && (
                      <>
                        {/* Les alertes multicritères se modifient depuis la watchlist */}
                        {!isMulti && <button
                          onClick={() => handleEdit(alert)}
                          className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                          title="Modifier"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>}

                        <button
                          onClick={() => handleToggle(alert.id, !alert.is_active)}
                          className={`p-2 rounded-lg transition-colors ${
                            alert.is_active
                              ? 'text-brand-700 hover:bg-brand-50'
                              : 'text-slate-400 hover:bg-slate-100'
                          }`}
                          title={alert.is_active ? 'Désactiver' : 'Activer'}
                        >
                          {alert.is_active ? (
                            <Bell className="w-4 h-4" />
                          ) : (
                            <BellOff className="w-4 h-4" />
                          )}
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => handleDelete(alert.id)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal d'édition */}
      <PriceAlertModal
        isOpen={isModalOpen}
        onClose={handleCloseModal}
        stockTicker={stockTicker}
        currentPrice={currentPrice}
        companyName={companyName}
        existingAlert={editingAlert}
      />
    </>
  );
}
