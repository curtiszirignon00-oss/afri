import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { CheckCircle, Loader2, AlertCircle, Lock, ShieldCheck, CalendarClock, ArrowLeft } from 'lucide-react';
import { API_BASE_URL, authFetch } from '../config/api';
import { trackingAllowed } from '../lib/consent';
import { useAuth } from '../contexts/AuthContext';
import { usePawaPayment, getCorrespondent, getAvailableCountries, getCurrency } from '../hooks/usePawaPayment';
import { analytics } from '../services/analytics';
import { metaPixel } from '../utils/metaPixel';
import { installmentSchedule, INSTALLMENT_SURCHARGE } from '../config/packInstallments';
import {
  WHATSAPP_DIAL_CODES, PAYMENT_DIAL_CODES, OFFLINE_PAYMENT_CODES, offlinePaymentTitle, MOBILE_OPERATORS,
  formatXOF as formatPrice, readCohortLead as readLead,
} from '../config/paymentOptions';

const PACK_ID = 'pack-parcours-investisseur';


// Échéancier 3× par pack — plein tarif + 5 000 de frais d'échelonnement (cf. config/packInstallments).
const PACK_TIERS: Record<string, { name: string; single: number; installments: number[] }> = {
  starter:      { name: 'Pack Starter',      single: 70000,  installments: installmentSchedule('starter') },
  parcours:     { name: 'Pack Parcours',     single: 100000, installments: installmentSchedule('parcours') },
  investisseur: { name: 'Pack Investisseur', single: 150000, installments: installmentSchedule('investisseur') },
};
function resolveTier(p: string | null): string {
  return p && PACK_TIERS[p] ? p : 'starter';
}

function addDaysLabel(days: number) {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export default function InstallmentStartPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isLoggedIn, userProfile } = useAuth();

  const tier = resolveTier(searchParams.get('pack'));
  const tierCfg = PACK_TIERS[tier];
  const PLAN_NAME = tierCfg.name;
  // 3× : plein tarif + 5 000 de frais d'échelonnement
  const INSTALLMENTS = tierCfg.installments;
  const TOTAL = INSTALLMENTS.reduce((a, b) => a + b, 0);
  const SINGLE = tierCfg.single;

  const lead = readLead();
  const [step, setStep] = useState<'conditions' | 'contact' | 'payment' | 'success'>('conditions');
  const [loading, setLoading] = useState(false);

  const [form, setForm] = useState({
    name: lead?.name || (userProfile as any)?.profile?.full_name || (userProfile as any)?.profile?.username || '',
    email: lead?.email || (userProfile as any)?.email || '',
  });
  const [waDialCode, setWaDialCode] = useState(lead?.dialCode || '+225');
  const [waPhone, setWaPhone] = useState(lead?.phone || '');

  const [payOperator, setPayOperator] = useState<string | null>(null);
  const [payDialCode, setPayDialCode] = useState('+225');
  const [payPhone, setPayPhone] = useState('');

  const { status: payStatus, errorMessage: payError, track, reset } = usePawaPayment(() => {
    analytics.trackAction('installment_plan_started', PLAN_NAME, { amount: INSTALLMENTS[0] });
    setStep('success');
  });

  const schedule = [
    { amount: INSTALLMENTS[0], when: "Aujourd'hui" },
    { amount: INSTALLMENTS[1], when: addDaysLabel(30) },
    { amount: INSTALLMENTS[2], when: addDaysLabel(60) },
  ];

  // Étape 1 → 2 : enregistrer la pré-inscription (contact WhatsApp) AVANT le paiement
  const handleContinue = async () => {
    if (!form.name.trim() || !form.email.trim()) {
      toast.error('Veuillez renseigner votre nom et votre email');
      return;
    }
    if (!waPhone.trim()) {
      toast.error('Votre numéro WhatsApp est requis pour être recontacté');
      return;
    }
    setLoading(true);
    try {
      // Lead capturé même si le paiement n'aboutit pas → recontact WhatsApp possible
      const leadRes = await authFetch(`${API_BASE_URL}/webinars/preregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webinarId: PACK_ID,
          name: form.name.trim(),
          email: form.email.trim(),
          phone: `${waDialCode} ${waPhone.trim()}`,
          type: 'pack',
          pack: tier,
        }),
      });
      // Refus serveur (cohorte complète, données invalides…) : ne pas passer au paiement
      if (!leadRes.ok) throw new Error('preregister_failed');
      try { localStorage.setItem('afb_cohort_lead', JSON.stringify({ name: form.name.trim(), email: form.email.trim(), dialCode: waDialCode, phone: waPhone.trim() })); } catch { /* ignore */ }
      analytics.trackAction('installment_preregistered', PLAN_NAME, { packId: PACK_ID });
      metaPixel.initiateCheckout(PLAN_NAME, INSTALLMENTS[0]); // Meta : Paiement initié
      // Pré-remplir le numéro de paiement si le pays est éligible PawaPay
      if (PAYMENT_DIAL_CODES.some((c) => c.code === waDialCode)) {
        setPayDialCode(waDialCode);
        setPayPhone(waPhone);
      }
      setStep('payment');
    } catch {
      toast.error("Erreur lors de l'enregistrement. Réessayez dans un instant.");
    } finally {
      setLoading(false);
    }
  };

  const handleStart = async () => {
    if (!payOperator) return;
    const correspondent = getCorrespondent(payOperator, payDialCode);
    if (!correspondent) { toast.error('Opérateur non disponible dans ce pays'); return; }
    // Wave : numéro saisi sur la page hébergée Wave → pas de msisdn requis ici
    const isWave = payOperator === 'wave';
    const msisdn = isWave ? '' : payDialCode.replace('+', '') + payPhone.replace(/\D/g, '');
    metaPixel.addPaymentInfo(PLAN_NAME, INSTALLMENTS[0]); // Meta : Ajout d'infos de paiement
    setLoading(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/installments/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.trim(),
          phone: `${waDialCode} ${waPhone.trim()}`, // WhatsApp (contact)
          correspondent,
          payPhone: msisdn,                          // Mobile Money
          currency: getCurrency(payDialCode),
          pack: tier,
          returnUrl: `${window.location.origin}/paiement/retour`,
          trackingConsent: trackingAllowed(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.redirectUrl) {
        window.location.assign(data.redirectUrl); // Wave → Payment Page
        return;
      }
      if (res.ok && data.depositId) {
        track(data.depositId);
      } else {
        toast.error(data.error ?? "Erreur lors du démarrage du plan.");
      }
    } catch {
      toast.error('Erreur réseau. Réessayez.');
    } finally {
      setLoading(false);
    }
  };

  // ── Succès ──
  if (step === 'success' || payStatus === 'completed') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-9 h-9 text-green-500" />
          </div>
          <h1 className="text-2xl font-bold text-navy-900 mb-2">1ère mensualité payée</h1>
          <p className="text-sm text-slate-600 mb-5">
            Votre paiement de <strong>{formatPrice(INSTALLMENTS[0])}</strong> est confirmé.
            Votre place au parcours est réservée ; vous recevrez les détails par email et WhatsApp.
          </p>
          <div className="text-left bg-slate-50 border border-slate-100 rounded-xl p-4 mb-5">
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-3">Votre échéancier</p>
            <div className="space-y-2">
              {schedule.map((s, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span className="text-slate-600">{i === 0 ? '✓ ' : ''}Mensualité {i + 1} · {s.when}</span>
                  <span className="font-semibold text-navy-900">{formatPrice(s.amount)}</span>
                </div>
              ))}
            </div>
          </div>
          <p className="text-xs text-slate-500 mb-5">Des rappels vous seront envoyés par email et WhatsApp avant chaque échéance.</p>
          <button onClick={() => navigate('/webinaires-eco')} className="w-full py-3 rounded-xl font-bold text-navy-900 bg-brand-500 hover:bg-brand-600 hover:text-white transition-colors">
            Retour aux webinaires
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-lg mx-auto">
        <button onClick={() => navigate('/webinaires-eco')} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 mb-4">
          <ArrowLeft className="w-4 h-4" /> Retour
        </button>

        <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
          {/* Header */}
          <div className="bg-navy-700 px-6 py-6 text-white">
            <p className="text-white/75 text-xs font-bold uppercase tracking-widest mb-1">Payer en 3 fois</p>
            <h1 className="text-2xl font-extrabold leading-snug">{PLAN_NAME}</h1>
            <p className="text-white/75 text-sm mt-1">{formatPrice(TOTAL)} répartis en 3 mensualités</p>
            <p className="mt-2 text-xs font-semibold text-brand-300">
              Plein tarif ({formatPrice(SINGLE)}) + {formatPrice(INSTALLMENT_SURCHARGE)} de frais d'échelonnement. Le paiement en 1 fois revient moins cher.
            </p>
          </div>

          {/* ── Conditions ── */}
          {step === 'conditions' && (
            <div className="p-6 space-y-5">
              {/* Échéancier */}
              <div>
                <h2 className="text-sm font-bold text-navy-900 mb-3 flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-navy-700" /> Votre échéancier
                </h2>
                <div className="space-y-2">
                  {schedule.map((s, i) => (
                    <div key={i} className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-xl px-4 py-3">
                      <div>
                        <p className="text-sm font-semibold text-navy-900">Mensualité {i + 1}</p>
                        <p className="text-xs text-slate-500">{s.when}</p>
                      </div>
                      <span className="text-lg font-extrabold text-navy-900">{formatPrice(s.amount)}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-sm font-bold text-slate-700">Total</span>
                    <span className="text-sm font-bold text-navy-900">{formatPrice(TOTAL)}</span>
                  </div>
                </div>
              </div>

              {/* Conditions */}
              <div className="space-y-2.5">
                {[
                  { icon: ShieldCheck, text: `Accès complet au parcours activé dès le 1er paiement (${formatPrice(INSTALLMENTS[0])}).` },
                  { icon: CalendarClock, text: "Rappels par email et WhatsApp avant chaque échéance pour régler les mensualités suivantes." },
                  { icon: CheckCircle, text: `Engagement à régler les 3 mensualités (total ${formatPrice(TOTAL)}). Le paiement en 1 fois revient moins cher : ${formatPrice(SINGLE)}.` },
                  { icon: Lock, text: 'Paiement Mobile Money 100% sécurisé via PawaPay.' },
                ].map((c, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <c.icon className="w-4 h-4 text-navy-700 flex-shrink-0 mt-0.5" />
                    <p className="text-sm text-slate-600 leading-snug">{c.text}</p>
                  </div>
                ))}
              </div>

              {/* Garde compte obligatoire */}
              {!isLoggedIn ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">
                  <Lock className="w-6 h-6 text-amber-500 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-amber-800 mb-3">Connectez-vous pour payer en plusieurs fois</p>
                  <button
                    onClick={() => navigate(`/login?redirect=${encodeURIComponent(`/parcours/paiement-3-fois?pack=${tier}`)}`)}
                    className="w-full py-3 rounded-xl font-bold text-navy-900 bg-brand-500 hover:bg-brand-600 hover:text-white transition-colors"
                  >
                    Se connecter / Créer un compte
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setStep('contact')}
                  className="w-full py-3.5 rounded-xl font-extrabold text-navy-900 bg-brand-500 hover:bg-brand-600 hover:text-white active:scale-95 transition-all"
                >
                  Continuer →
                </button>
              )}
            </div>
          )}

          {/* ── Étape contact : pré-inscription (capture lead WhatsApp) ── */}
          {step === 'contact' && (
            <div className="p-6 space-y-4">
              <div className="bg-brand-50 border border-navy-700/15 rounded-xl p-3 text-sm text-navy-700">
                Renseignez vos coordonnées — nous gardons votre place et vous recontactons sur WhatsApp.
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nom complet *</label>
                  <input type="text" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    className="w-full px-4 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500" placeholder="Ex : Kofi Mensah" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Adresse email *</label>
                  <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    className="w-full px-4 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500" placeholder="votre@email.com" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Numéro WhatsApp <span className="text-red-500">*</span></label>
                  <div className="flex items-stretch border border-slate-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-brand-500">
                    <select value={waDialCode} onChange={e => setWaDialCode(e.target.value)}
                      className="bg-slate-50 border-r border-slate-200 text-sm font-medium text-slate-700 pl-2 pr-1 py-2.5 focus:outline-none cursor-pointer" style={{ minWidth: '90px' }}>
                      {WHATSAPP_DIAL_CODES.map(c => <option key={c.code} value={c.code}>{c.flag} {c.code}</option>)}
                    </select>
                    <input type="tel" value={waPhone} onChange={e => setWaPhone(e.target.value.replace(/[^\d\s-]/g, ''))}
                      placeholder="07 00 00 00 00" className="flex-1 px-3 py-2.5 text-sm focus:outline-none bg-white" />
                  </div>
                  <p className="text-xs text-slate-400 mt-1">Le lien de connexion et les rappels vous seront envoyés sur WhatsApp</p>
                </div>
              </div>

              <button onClick={handleContinue} disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-navy-900 text-sm bg-brand-500 hover:bg-brand-600 hover:text-white active:scale-95 disabled:opacity-60 transition-all">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><CheckCircle className="w-4 h-4" /> Continuer vers le paiement</>}
              </button>
            </div>
          )}

          {/* ── Étape paiement : 1ère mensualité ── */}
          {step === 'payment' && (
            <div className="p-6 space-y-4">
              <div className="bg-brand-50 border border-navy-700/15 rounded-xl p-3 text-sm text-navy-700">
                Inscription enregistrée · 1ère mensualité à régler maintenant
                <span className="block font-bold mt-0.5">{formatPrice(INSTALLMENTS[0])}</span>
              </div>

              {(payStatus === 'idle' || payStatus === 'initiating') && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Pays</label>
                    <select value={payDialCode} onChange={e => { setPayDialCode(e.target.value); setPayOperator(null); }}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white">
                      {PAYMENT_DIAL_CODES.map(c => <option key={c.code} value={c.code}>{c.flag} {c.name} ({c.code})</option>)}
                    </select>
                  </div>

                  {OFFLINE_PAYMENT_CODES.includes(payDialCode) ? (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
                      <p className="font-bold mb-1">{offlinePaymentTitle(payDialCode)}</p>
                      <p className="text-xs leading-relaxed">Pas d'inquiétude — vos coordonnées sont bien enregistrées. Notre équipe vous contacte très vite sur WhatsApp avec les informations pour régler votre place.</p>
                    </div>
                  ) : (
                  <>
                  <div>
                    <p className="text-xs font-semibold text-slate-700 mb-2">Opérateur Mobile Money</p>
                    {(() => {
                      const ops = MOBILE_OPERATORS.filter(op => getAvailableCountries(op.id).includes(payDialCode));
                      if (ops.length === 0) return <p className="text-xs text-red-500 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Aucun opérateur Mobile Money disponible pour ce pays.</p>;
                      return (
                        <div className="grid grid-cols-2 gap-2">
                          {ops.map(op => (
                            <button key={op.id} onClick={() => setPayOperator(op.id)}
                              className={`p-3 rounded-xl border-2 text-sm font-semibold transition-all text-left cursor-pointer
                                ${payOperator === op.id ? 'border-brand-500 bg-brand-50 text-navy-700' : 'border-slate-200 text-slate-700 hover:border-brand-500'}`}>
                              <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ background: op.dot }} aria-hidden="true" />{op.label}
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {payOperator === 'wave' ? (
                    <div className="bg-navy-50 border border-navy-700/15 rounded-xl p-3 text-xs text-navy-700 leading-relaxed">
                      Vous allez être redirigé vers <strong>Wave</strong> pour finaliser le paiement en toute sécurité. Aucun numéro à saisir ici.
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Numéro Mobile Money</label>
                      <div className="flex items-stretch border border-slate-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-brand-500">
                        <span className="bg-slate-50 border-r border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-600 flex items-center">{payDialCode}</span>
                        <input type="tel" value={payPhone} onChange={e => setPayPhone(e.target.value.replace(/[^\d\s]/g, ''))}
                          placeholder="07 00 00 00 00" className="flex-1 px-3 py-2.5 text-sm focus:outline-none bg-white" />
                      </div>
                    </div>
                  )}

                  {payError && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{payError}</p>}

                  <button onClick={handleStart}
                    disabled={!payOperator || (payOperator !== 'wave' && !payPhone.trim()) || loading || payStatus === 'initiating'}
                    className="w-full py-3 rounded-xl font-bold text-navy-900 text-sm bg-brand-500 hover:bg-brand-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                    {loading || payStatus === 'initiating' ? <><Loader2 className="w-4 h-4 animate-spin" /> Envoi...</> : payOperator === 'wave' ? `Payer avec Wave · ${formatPrice(INSTALLMENTS[0])}` : `Payer ${formatPrice(INSTALLMENTS[0])}`}
                  </button>
                  </>
                  )}
                </>
              )}

              {payStatus === 'pending' && (
                <div className="text-center py-4 space-y-3">
                  <Loader2 className="w-10 h-10 text-navy-700 animate-spin mx-auto" />
                  <p className="font-bold text-navy-900">Vérifiez votre téléphone</p>
                  <p className="text-sm text-slate-600">Entrez votre PIN Mobile Money pour confirmer {formatPrice(INSTALLMENTS[0])}</p>
                  <div className="bg-brand-50 border border-navy-700/15 rounded-xl p-3 text-xs text-navy-700">⏱ Vous avez environ 1 à 2 minutes</div>
                </div>
              )}

              {payStatus === 'failed' && (
                <div className="text-center py-2 space-y-3">
                  <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
                  <p className="text-red-600 font-semibold text-sm">{payError}</p>
                  <button onClick={reset} className="text-sm font-semibold text-navy-700 hover:underline">Réessayer</button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
