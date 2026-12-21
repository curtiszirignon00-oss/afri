import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle, Loader2, AlertCircle } from 'lucide-react';
import { API_BASE_URL } from '../config/api';
import { trackingAllowed } from '../lib/consent';
import { PAWAPAY_CORRESPONDENTS, getCurrency, usePawaPayment } from '../hooks/usePawaPayment';
import PaymentApprovalSteps from '../components/payment/PaymentApprovalSteps';
import {
  DIRECT_PAYMENT_DIAL_CODES as DIAL_CODES, MOBILE_OPERATORS as OPERATORS, formatXOF as formatPrice,
} from '../config/paymentOptions';

interface InstallmentLine { index: number; amount: number; status: string; dueAt: string }
interface PlanData {
  planName: string;
  currency: string;
  totalAmount: number;
  installmentsTotal: number;
  installmentsPaid: number;
  amountPaid: number;
  status: string;
  nextInstallment: { index: number; amount: number; dueAt: string } | null;
  schedule: InstallmentLine[];
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}
function getCorrespondent(operator: string, dialCode: string) {
  return PAWAPAY_CORRESPONDENTS[operator]?.[dialCode] ?? null;
}

export default function InstallmentPayPage() {
  const { token } = useParams<{ token: string }>();
  const [plan, setPlan] = useState<PlanData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);

  const [dialCode, setDialCode] = useState('+225');
  const [operator, setOperator] = useState<string | null>(null);
  const [phone, setPhone] = useState('');

  const [step, setStep] = useState<'form' | 'paying' | 'success' | 'error'>('form');
  const [errorMsg, setErrorMsg] = useState('');

  // Suivi réel du paiement : on n'annonce un succès qu'une fois l'argent reçu
  const { status: payStatus, errorMessage: payError, approval, track } = usePawaPayment(() => setStep('success'));
  useEffect(() => {
    if (payStatus === 'failed') { setErrorMsg(payError ?? 'Paiement non abouti. Réessayez.'); setStep('error'); }
  }, [payStatus, payError]);

  useEffect(() => {
    fetch(`${API_BASE_URL}/installments/by-token/${token}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) setLoadError(data.error);
        else setPlan(data.plan);
      })
      .catch(() => setLoadError('Impossible de charger ce plan de paiement.'))
      .finally(() => setLoading(false));
  }, [token]);

  const next = plan?.nextInstallment ?? null;

  const handlePay = async () => {
    const needsPhone = operator !== 'wave';
    if (!operator || (needsPhone && !phone.trim()) || !next) return;
    const correspondent = getCorrespondent(operator, dialCode);
    if (!correspondent) { setErrorMsg('Opérateur non disponible dans ce pays.'); return; }

    const msisdn = dialCode.replace('+', '') + phone.replace(/\D/g, '');
    setStep('paying');
    setErrorMsg('');

    try {
      const res = await fetch(`${API_BASE_URL}/installments/by-token/${token}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correspondent, phone: msisdn, currency: getCurrency(dialCode), returnUrl: `${window.location.origin}/paiement/retour`, trackingConsent: trackingAllowed() }),
      });
      const data = await res.json();
      if (res.ok && data.redirectUrl) {
        window.location.assign(data.redirectUrl); // Wave → Payment Page
        return;
      }
      if (res.ok && data.depositId) {
        track(data.depositId, data.approval); // l'écran d'attente s'affiche, puis succès ou échec
      } else {
        setErrorMsg(data.error ?? 'Paiement refusé. Réessayez.');
        setStep('error');
      }
    } catch {
      setErrorMsg('Erreur réseau. Réessayez.');
      setStep('error');
    }
  };

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center">
      <Loader2 className="w-8 h-8 animate-spin text-navy-700" />
    </div>
  );

  if (loadError) return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="text-center max-w-sm">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-navy-900 mb-2">Lien invalide</h2>
        <p className="text-slate-600">{loadError}</p>
      </div>
    </div>
  );

  if (plan && (plan.status === 'completed' || !next)) return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
      <div className="text-center max-w-sm bg-white rounded-2xl shadow-xl p-8">
        <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-navy-900 mb-2">Parcours déjà réglé</h2>
        <p className="text-slate-600">Toutes vos mensualités ont été payées. Merci !</p>
      </div>
    </div>
  );

  if (step === 'success') return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
      <div className="text-center max-w-sm bg-white rounded-2xl shadow-xl p-8">
        <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-navy-900 mb-2">Paiement confirmé !</h2>
        <p className="text-slate-600 mb-1">Votre mensualité est réglée. Merci !</p>
        <p className="text-slate-500 text-sm">Vous recevez la confirmation par e-mail.</p>
        <div className="mt-6 bg-green-50 rounded-xl p-4">
          <p className="text-sm font-semibold text-green-800">{plan?.planName}</p>
          <p className="text-2xl font-extrabold text-green-700">{formatPrice(next?.amount ?? 0)}</p>
        </div>
      </div>
    </div>
  );

  if (payStatus === 'pending') return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-6">
        <PaymentApprovalSteps approval={approval} amount={formatPrice(next?.amount ?? 0)} operatorLabel={OPERATORS.find(o => o.id === operator)?.label} />
      </div>
    </div>
  );

  const availableOps = OPERATORS.filter(op => getCorrespondent(op.id, dialCode) !== null);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
        {/* Header */}
        <div className="bg-navy-700 px-6 py-6 text-white">
          <p className="text-white/75 text-xs font-bold uppercase tracking-widest mb-1">Paiement échelonné · Mensualité {(plan?.installmentsPaid ?? 0) + 1}/{plan?.installmentsTotal}</p>
          <h1 className="text-2xl font-extrabold leading-snug">{plan?.planName}</h1>
          <div className="mt-3 inline-block bg-white/15 rounded-xl px-4 py-2">
            <p className="text-3xl font-extrabold">{formatPrice(next?.amount ?? 0)}</p>
          </div>
          {next && <p className="text-white/75 text-xs mt-2">À régler avant le {formatDate(next.dueAt)}</p>}
          <p className="text-white/75 text-xs mt-1">Déjà payé : {formatPrice(plan?.amountPaid ?? 0)} / {formatPrice(plan?.totalAmount ?? 0)}</p>
        </div>

        <div className="p-6 space-y-5">
          {/* Pays */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">Pays</label>
            <select
              value={dialCode}
              onChange={e => { setDialCode(e.target.value); setOperator(null); }}
              className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
            >
              {DIAL_CODES.map(c => (
                <option key={c.code} value={c.code}>{c.flag} {c.name} ({c.code})</option>
              ))}
            </select>
          </div>

          {/* Opérateur */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">Opérateur Mobile Money</label>
            {availableOps.length === 0 ? (
              <p className="text-sm text-red-500 bg-red-50 rounded-lg px-3 py-2">Aucun opérateur disponible dans ce pays.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {availableOps.map(op => (
                  <button
                    key={op.id}
                    onClick={() => setOperator(op.id)}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border-2 text-sm font-semibold transition-all
                      ${operator === op.id ? 'border-brand-500 bg-brand-50 text-navy-700' : 'border-slate-200 hover:border-slate-300 text-slate-700'}`}
                  >
                    <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: op.dot }} aria-hidden="true" />{op.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Numéro */}
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">Numéro Mobile Money</label>
            <div className="flex gap-2">
              <span className="flex items-center px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-600">
                {dialCode}
              </span>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value.replace(/[^\d\s]/g, ''))}
                placeholder="07 00 00 00 00"
                className="flex-1 border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Erreur */}
          {step === 'error' && errorMsg && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
              <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0" />
              <p className="text-sm text-red-700">{errorMsg}</p>
            </div>
          )}

          {/* CTA */}
          <button
            onClick={handlePay}
            disabled={!operator || (operator !== 'wave' && !phone.trim()) || step === 'paying'}
            className={`w-full py-4 rounded-xl font-bold text-base transition-colors
              ${!operator || (operator !== 'wave' && !phone.trim()) || step === 'paying'
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : 'bg-brand-500 text-navy-900 hover:bg-brand-600 hover:text-white'}`}
          >
            {step === 'paying' ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin" /> Traitement en cours...
              </span>
            ) : (
              `Payer ${formatPrice(next?.amount ?? 0)}`
            )}
          </button>

          <p className="text-center text-xs text-slate-400">Paiement 100% sécurisé via PawaPay</p>
        </div>
      </div>
    </div>
  );
}
