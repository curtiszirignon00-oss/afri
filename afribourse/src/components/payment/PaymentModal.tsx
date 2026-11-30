import React, { useState, useEffect } from 'react';
import { X, Smartphone, CheckCircle, AlertCircle, Loader2, Lock } from 'lucide-react';
import { usePawaPayment, getCorrespondent, getAvailableCountries, getCurrency } from '../../hooks/usePawaPayment';

// ─── Indicatifs pays supportés par PawaPay ────────────────────────────────────

const ALL_DIAL_CODES = [
  { code: '+225', flag: '🇨🇮', name: "Côte d'Ivoire" },
  { code: '+221', flag: '🇸🇳', name: 'Sénégal' },
  { code: '+226', flag: '🇧🇫', name: 'Burkina Faso' },
  { code: '+223', flag: '🇲🇱', name: 'Mali' },
  { code: '+228', flag: '🇹🇬', name: 'Togo' },
  { code: '+229', flag: '🇧🇯', name: 'Bénin' },
  { code: '+237', flag: '🇨🇲', name: 'Cameroun' },
  { code: '+233', flag: '🇬🇭', name: 'Ghana' },
  { code: '+256', flag: '🇺🇬', name: 'Ouganda' },
  { code: '+250', flag: '🇷🇼', name: 'Rwanda' },
];

// ─── Props ────────────────────────────────────────────────────────────────────

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  planId: string;
  planName: string;
  amount: string;     // ex: "9900"
  currency?: string;  // défaut "XOF"
  paymentMethod: string; // "wave" | "orange-money" | "mtn-momo" | "moov-money"
  /** Suivi d'entonnoir : 'submitted' (numéro saisi), 'pending' (PIN demandé), 'completed', 'failed'. */
  onEvent?: (event: 'submitted' | 'pending' | 'completed' | 'failed', data?: Record<string, unknown>) => void;
}

// ─── Libellés opérateurs ──────────────────────────────────────────────────────

const OPERATOR_LABELS: Record<string, string> = {
  'wave': 'Wave',
  'orange-money': 'Orange Money',
  'mtn-momo': 'MTN Mobile Money',
  'moov-money': 'Moov Money',
  'free-money': 'Free Money',
};

// ─── Composant principal ──────────────────────────────────────────────────────

const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen, onClose, onSuccess,
  planId, planName, amount, currency = 'XOF', paymentMethod, onEvent,
}) => {
  const availableDialCodes = getAvailableCountries(paymentMethod);
  const filteredCodes = ALL_DIAL_CODES.filter(c => availableDialCodes.includes(c.code));
  const defaultDial = filteredCodes[0]?.code ?? '+225';

  const [dialCode, setDialCode] = useState(defaultDial);
  const [phoneNumber, setPhoneNumber] = useState('');

  const { status, errorMessage, initiate, reset } = usePawaPayment(() => {
    onSuccess();
  });

  // Suivi des changements d'état (une fois par transition)
  useEffect(() => {
    if (status === 'pending' || status === 'completed') onEvent?.(status, { operator: paymentMethod, dialCode });
    if (status === 'failed') onEvent?.('failed', { operator: paymentMethod, dialCode, reason: errorMessage });
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Réinitialiser quand la modale s'ouvre
  useEffect(() => {
    if (isOpen) {
      reset();
      setPhoneNumber('');
      setDialCode(defaultDial);
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const correspondent = getCorrespondent(paymentMethod, dialCode);
  const isSubmitting = status === 'initiating' || status === 'pending';

  const handleSubmit = () => {
    if (!phoneNumber.trim() || !correspondent) return;
    // Construire le MSISDN : indicatif sans "+" + numéro sans espaces
    const msisdn = dialCode.replace('+', '') + phoneNumber.replace(/\D/g, '');
    onEvent?.('submitted', { operator: paymentMethod, dialCode, correspondent });
    initiate({ planId, planName, amount, currency: getCurrency(dialCode), correspondent, phone: msisdn });
  };

  const formatAmount = () =>
    `${parseInt(amount).toLocaleString('fr-FR')} ${currency}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-navy-900/60 backdrop-blur-[2px]" onClick={isSubmitting ? undefined : onClose} />

      <div className="relative bg-white rounded-2xl shadow-2xl shadow-navy-900/30 max-w-md w-full overflow-hidden" role="dialog" aria-modal="true" aria-label={`Paiement ${planName}`}>
        {/* Header */}
        <div className="bg-navy-700 px-6 py-5 border-t-4 border-brand-500">
          {!isSubmitting && (
            <button onClick={onClose} aria-label="Fermer" className="absolute top-5 right-4 text-white/70 hover:text-white transition-colors">
              <X className="w-5 h-5" />
            </button>
          )}
          <div className="flex items-center gap-2 mb-1">
            <Smartphone className="w-5 h-5 text-white/80" />
            <p className="text-white/80 text-xs font-semibold uppercase tracking-wider">
              Paiement {OPERATOR_LABELS[paymentMethod]}
            </p>
          </div>
          <h3 className="text-white font-bold text-lg">{planName}</h3>
          <p className="text-brand-300 text-sm font-semibold mt-0.5">{formatAmount()}</p>
        </div>

        <div className="p-6">
          {/* ── Étape 1 : saisie du numéro ── */}
          {(status === 'idle' || status === 'initiating') && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Entrez le numéro associé à votre compte <strong>{OPERATOR_LABELS[paymentMethod]}</strong>.
              </p>

              {/* Sélecteur pays */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Pays</label>
                <select
                  value={dialCode}
                  onChange={e => setDialCode(e.target.value)}
                  disabled={isSubmitting}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white"
                >
                  {filteredCodes.map(c => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              {/* Numéro de téléphone */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Numéro de téléphone</label>
                <div className="flex items-stretch border border-slate-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-brand-400">
                  <span className="bg-slate-50 border-r border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-600 flex items-center">
                    {dialCode}
                  </span>
                  <input
                    type="tel"
                    value={phoneNumber}
                    onChange={e => setPhoneNumber(e.target.value.replace(/[^\d\s]/g, ''))}
                    placeholder="07 00 00 00 00"
                    disabled={isSubmitting}
                    className="flex-1 px-3 py-2.5 text-sm focus:outline-none bg-white placeholder:text-slate-400"
                  />
                </div>
              </div>

              {!correspondent && (
                <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {OPERATOR_LABELS[paymentMethod]} n'est pas disponible dans ce pays.
                </p>
              )}

              <button
                onClick={handleSubmit}
                disabled={!phoneNumber.trim() || !correspondent || isSubmitting}
                className="w-full py-3 px-4 rounded-xl font-bold text-navy-900 bg-brand-500 hover:bg-brand-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                {status === 'initiating' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Envoi en cours...
                  </>
                ) : (
                  `Payer ${formatAmount()}`
                )}
              </button>
            </div>
          )}

          {/* ── Étape 2 : en attente du PIN ── */}
          {status === 'pending' && (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 bg-navy-50 rounded-full flex items-center justify-center mx-auto">
                <Loader2 className="w-8 h-8 text-brand-500 animate-spin" />
              </div>
              <div>
                <h4 className="font-bold text-navy-900 text-lg">Vérifiez votre téléphone</h4>
                <p className="text-slate-600 text-sm mt-1">
                  Une demande de paiement a été envoyée sur votre téléphone.
                  <br />
                  <strong>Entrez votre PIN {OPERATOR_LABELS[paymentMethod]}</strong> pour confirmer.
                </p>
              </div>
              <div className="bg-navy-50 rounded-xl p-3 text-xs text-navy-700">
                Vous avez environ 1 à 2 minutes pour confirmer le paiement. Gardez cette fenêtre ouverte.
              </div>
            </div>
          )}

          {/* ── Succès ── */}
          {status === 'completed' && (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle className="w-8 h-8 text-green-600" />
              </div>
              <div>
                <h4 className="font-bold text-navy-900 text-lg">Paiement confirmé !</h4>
                <p className="text-slate-600 text-sm mt-1">
                  Votre accès <strong>{planName}</strong> est maintenant actif.
                </p>
              </div>
              <button
                onClick={onClose}
                className="w-full py-3 px-4 rounded-xl font-bold text-white bg-navy-700 hover:bg-navy-800 transition-colors"
              >
                Continuer
              </button>
            </div>
          )}

          {/* ── Échec ── */}
          {status === 'failed' && (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto">
                <AlertCircle className="w-8 h-8 text-red-600" />
              </div>
              <div>
                <h4 className="font-bold text-navy-900 text-lg">Paiement échoué</h4>
                <p className="text-slate-600 text-sm mt-1">{errorMessage}</p>
              </div>
              <button
                onClick={reset}
                className="w-full py-3 px-4 rounded-xl font-bold text-white bg-navy-700 hover:bg-navy-800 transition-colors"
              >
                Réessayer
              </button>
            </div>
          )}
        </div>

        {/* Footer sécurité */}
        {(status === 'idle' || status === 'initiating') && (
          <div className="px-6 pb-5 text-center">
            <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400"><Lock className="w-3 h-3" aria-hidden="true" /> Paiement sécurisé via PawaPay · Vos données sont chiffrées</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default PaymentModal;
