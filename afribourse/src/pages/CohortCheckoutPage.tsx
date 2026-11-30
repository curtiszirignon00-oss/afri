import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { CheckCircle, Loader2, AlertCircle, ArrowLeft, CalendarClock } from 'lucide-react';
import { installmentSchedule, installmentTotal } from '../config/packInstallments';
import { API_BASE_URL, authFetch } from '../config/api';
import { useAuth } from '../contexts/AuthContext';
import { usePawaPayment, getCorrespondent, getAvailableCountries, getCurrency } from '../hooks/usePawaPayment';
import { analytics } from '../services/analytics';
import {
  WHATSAPP_DIAL_CODES, PAYMENT_DIAL_CODES, OFFLINE_PAYMENT_CODES, offlinePaymentTitle, MOBILE_OPERATORS,
  formatXOF as formatPrice, readCohortLead as readLead,
} from '../config/paymentOptions';

const PACK_ID = 'pack-parcours-investisseur';

// Packs (good-better-best) — comptant, plein tarif
// +2 sessions et +6h par palier (Starter 5/15h · Parcours 7/21h · Investisseur 9/27h)
const PACK_TIERS: Record<string, { name: string; full: number; sessions: number; hours: number; perks: string[] }> = {
  starter: {
    name: 'Pack Starter', full: 70000, sessions: 5, hours: 15,
    perks: [
      '5 webinaires live (W1 → W5)',
      "5 plans d'action personnalisés",
      'Deal Flow hebdo + Communauté (3 mois)',
      'Replays à vie + Certificat BRVM Niveau 1',
      'Ouverture compte SGI — guide écrit',
    ],
  },
  parcours: {
    name: 'Pack Parcours', full: 100000, sessions: 7, hours: 21,
    perks: [
      'Tout le Starter, plus :',
      'W6 — Constitution de portefeuille',
      'W7 — Gestion du risque',
      'Revue de portefeuille perso + Q&A live mensuelle',
      'Accès 3 mois à AfriBourse Pro',
      'Ouverture SGI — session collective live',
    ],
  },
  investisseur: {
    name: 'Pack Investisseur', full: 150000, sessions: 9, hours: 27,
    perks: [
      'Tout le Parcours, plus :',
      "W8 — Psychologie de l'investisseur",
      'W9 — IA et Finance',
      'Appel 1:1 de 30 min avec votre coach',
      'Investment Policy Statement + accès à vie',
      'Accès à vie à AfriBourse Pro',
      'Ouverture SGI — accompagnement main dans la main',
    ],
  },
};
function resolveTier(p: string | null): string {
  return p && PACK_TIERS[p] ? p : 'starter';
}

export default function CohortCheckoutPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { userProfile } = useAuth();

  const [tier, setTier] = useState(resolveTier(searchParams.get('pack')));
  const tierCfg = PACK_TIERS[tier];
  const PACK_NAME = tierCfg.name;
  const isBudget = searchParams.get('variant') === 'budget';
  // Plein tarif sur les deux pages — le 3× est proposé au choix sur l'étape paiement.
  const price = tierCfg.full;
  const schedule3x = installmentSchedule(tier);
  const total3x = installmentTotal(tier);

  const lead = readLead();
  const initName = lead?.name || (userProfile as any)?.profile?.full_name || (userProfile as any)?.profile?.username || '';
  const initEmail = lead?.email || (userProfile as any)?.email || '';
  const initDial = lead?.dialCode || '+225';
  const initPhone = lead?.phone || '';
  // On a déjà toutes les infos → on saute l'étape 1 (contact) et on va direct au paiement
  const infoComplete = !!(initName.trim() && initEmail.trim() && initPhone.trim());

  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ name: initName, email: initEmail });
  const [waDialCode, setWaDialCode] = useState(initDial);
  const [waPhone, setWaPhone] = useState(initPhone);
  // Budget : on affiche TOUJOURS le formulaire de pré-inscription d'abord (pré-rempli si infos connues).
  const [step, setStep] = useState<'form' | 'reserved' | 'payment'>(isBudget ? 'form' : (infoComplete ? 'payment' : 'form'));
  // Choix du mode de paiement sur l'étape paiement : 1 fois ou 3 fois
  const [payMode, setPayMode] = useState<'single' | 'installment'>('single');
  const [payOperator, setPayOperator] = useState<string | null>(null);
  const [payDialCode, setPayDialCode] = useState(PAYMENT_DIAL_CODES.some((c) => c.code === initDial) ? initDial : '+225');
  const [payPhone, setPayPhone] = useState(PAYMENT_DIAL_CODES.some((c) => c.code === initDial) ? initPhone : '');

  const { status: payStatus, errorMessage: payError, initiate, reset } = usePawaPayment(() => {
    analytics.trackAction('cohort_payment_success', PACK_NAME, { amount: price });
  });

  // Enregistre le lead (pré-inscription pack). Lève une erreur si l'enregistrement échoue
  // (réseau, serveur, cohorte complète) pour NE PAS afficher un faux succès.
  const registerLead = async () => {
    const res = await authFetch(`${API_BASE_URL}/webinars/preregister`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webinarId: PACK_ID,
        name: form.name.trim(),
        email: form.email.trim(),
        phone: `${waDialCode} ${waPhone.trim()}`,
        type: 'pack',
        pack: tier,
        ...(isBudget ? { variant: 'budget' } : {}),
      }),
    });
    if (!res.ok) {
      let msg = 'Enregistrement impossible. Vérifiez votre connexion et réessayez.';
      try { const d = await res.json(); if (d?.message) msg = d.message; } catch { /* ignore */ }
      throw new Error(msg);
    }
    try { localStorage.setItem('afb_cohort_lead', JSON.stringify({ name: form.name.trim(), email: form.email.trim(), dialCode: waDialCode, phone: waPhone.trim() })); } catch { /* ignore */ }
  };

  // Si on a déjà les infos → on enregistre le lead une fois au montage (l'étape 1 est sautée)
  const autoRegistered = useRef(false);
  useEffect(() => {
    // Budget : pas d'auto-enregistrement — l'utilisateur valide le formulaire lui-même.
    if (!isBudget && infoComplete && !autoRegistered.current) {
      autoRegistered.current = true;
      registerLead().catch(() => { /* non bloquant pour le flux standard prépayé */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleContinue = async () => {
    if (!form.name.trim() || !form.email.trim()) { toast.error('Renseignez votre nom et votre email'); return; }
    if (!waPhone.trim()) { toast.error('Votre numéro WhatsApp est requis'); return; }
    setLoading(true);
    try {
      await registerLead();
      if (PAYMENT_DIAL_CODES.some((c) => c.code === waDialCode)) {
        setPayDialCode(waDialCode);
        setPayPhone(waPhone);
      }
      // Budget : après la pré-inscription → écran de choix (payer maintenant ou continuer)
      setStep(isBudget ? 'reserved' : 'payment');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur lors de l'enregistrement. Réessayez.");
    } finally {
      setLoading(false);
    }
  };

  const handlePay = () => {
    if (!payOperator) return;
    const correspondent = getCorrespondent(payOperator, payDialCode);
    if (!correspondent) { toast.error('Opérateur non disponible dans ce pays'); return; }
    // Wave : numéro saisi sur la page hébergée Wave → pas de msisdn requis ici
    const isWave = payOperator === 'wave';
    const msisdn = isWave ? '' : payDialCode.replace('+', '') + payPhone.replace(/\D/g, '');
    analytics.trackAction('cohort_payment_initiated', PACK_NAME, { amount: price, operator: payOperator });
    initiate({
      planId: PACK_ID,
      planName: PACK_NAME,
      amount: String(price),
      currency: getCurrency(payDialCode),
      correspondent,
      phone: msisdn,
      registrationEmail: form.email.trim(),
      registrationName: form.name.trim(),
      pack: tier,
      ...(isBudget ? { variant: 'budget' } : {}),
    });
  };

  // ── Succès ──
  if (payStatus === 'completed') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-9 h-9 text-green-500" />
          </div>
          <h1 className="text-2xl font-bold text-navy-900 mb-2">Paiement confirmé</h1>
          <p className="text-sm text-slate-600 mb-5">
            Votre place au Parcours Investisseur (cohorte de décembre) est confirmée. Vous recevrez tous les détails par email et WhatsApp.
          </p>
          <button onClick={() => navigate('/webinaires-eco')} className="w-full py-3 rounded-xl font-bold text-navy-900 bg-brand-500 hover:bg-brand-600 hover:text-white transition-colors">
            Retour aux webinaires
          </button>
        </div>
      </div>
    );
  }

  // Budget : écran de choix après la pré-inscription (payer maintenant ou continuer)
  if (step === 'reserved') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-9 h-9 text-green-500" />
          </div>
          <h1 className="text-2xl font-bold text-navy-900 mb-2">Pré-inscription enregistrée</h1>
          <p className="text-sm text-slate-600 mb-2">
            Votre place au <strong>{PACK_NAME}</strong> est réservée pour la prochaine cohorte.
          </p>
          <p className="text-sm text-slate-600 mb-6">
            Confirmez dès maintenant en réglant votre pack — <strong>en 1 fois</strong> ou <strong>en 3 fois</strong> — ou plus tard avec le lien de paiement reçu par email. Les places sont limitées.
          </p>
          <button onClick={() => setStep('payment')} className="w-full py-3 rounded-xl font-bold text-navy-900 bg-brand-500 hover:bg-brand-600 hover:text-white transition-opacity mb-2 flex items-center justify-center gap-2">
            Payer maintenant — {formatPrice(price)}
          </button>
          <button onClick={() => navigate('/webinaires-eco')} className="w-full py-2.5 rounded-xl font-semibold text-slate-500 hover:text-slate-700 text-sm">
            Continuer sur la page webinaire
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
            <p className="text-white/75 text-[10px] font-bold uppercase tracking-widest mb-1">Cohorte Décembre 2026</p>
            <h1 className="text-2xl font-extrabold leading-snug">{PACK_NAME}</h1>
            <div className="mt-2 flex items-baseline gap-2 flex-wrap">
              <span className="text-3xl font-extrabold">{formatPrice(price)}</span>
            </div>
            <p className="text-white/75 text-xs mt-1">{tierCfg.sessions} sessions live · {tierCfg.hours}h de formation</p>
            <p className="mt-2 text-xs font-bold text-brand-300 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" /> En 1 fois, ou en 3 fois dès {formatPrice(schedule3x[0])}
            </p>
          </div>

          {/* Pack + résumé — toujours visibles (changement de pack possible à tout moment) */}
          <div className="p-6 pb-0 space-y-4">
            {/* Sélecteur de pack */}
            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2">Votre pack</p>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(PACK_TIERS) as Array<keyof typeof PACK_TIERS>).map((k) => {
                  const c = PACK_TIERS[k];
                  const active = tier === k;
                  return (
                    <button key={k} onClick={() => setTier(k)} type="button"
                      className={`rounded-xl border-2 p-2 text-center transition-all ${active ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-brand-500'}`}>
                      <span className={`block text-xs font-extrabold ${active ? 'text-navy-700' : 'text-slate-700'}`}>{c.name.replace('Pack ', '')}</span>
                      <span className="block text-[11px] font-bold text-navy-900 mt-0.5">{c.full.toLocaleString('fr-FR')}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-brand-50 border border-navy-700/15 rounded-xl p-3 text-sm text-navy-700">
              <p className="font-semibold">{tierCfg.sessions} sessions live · {tierCfg.hours}h de formation · Communauté · Certificat</p>
              <p className="text-xs mt-0.5">1ère session le samedi 12 décembre.</p>
            </div>


            {/* Avantages clés du pack sélectionné */}
            <div className="border border-slate-100 rounded-xl p-3 bg-slate-50">
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-2">Inclus dans le {tierCfg.name}</p>
              <ul className="space-y-1.5">
                {tierCfg.perks.map((perk) => (
                  <li key={perk} className="flex items-start gap-2 text-xs text-slate-700">
                    <CheckCircle className="w-3.5 h-3.5 text-green-500 flex-shrink-0 mt-0.5" />
                    <span className={perk.endsWith('plus :') ? 'font-bold text-navy-900' : ''}>{perk}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Étape 1 — Contact (affichée seulement si on n'a pas déjà les infos) */}
          {step === 'form' && (
            <div className="p-6 space-y-4">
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Numéro WhatsApp *</label>
                  <div className="flex items-stretch border border-slate-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-brand-500">
                    <select value={waDialCode} onChange={e => setWaDialCode(e.target.value)}
                      className="bg-slate-50 border-r border-slate-200 text-sm font-medium text-slate-700 pl-2 pr-1 py-2.5 focus:outline-none cursor-pointer" style={{ minWidth: '85px' }}>
                      {WHATSAPP_DIAL_CODES.map(c => <option key={c.code} value={c.code}>{c.flag} {c.code}</option>)}
                    </select>
                    <input type="tel" value={waPhone} onChange={e => setWaPhone(e.target.value.replace(/[^\d\s-]/g, ''))}
                      placeholder="07 00 00 00 00" className="flex-1 px-3 py-2.5 text-sm focus:outline-none bg-white" />
                  </div>
                </div>
              </div>

              <button onClick={handleContinue} disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-navy-900 text-sm bg-brand-500 hover:bg-brand-600 hover:text-white active:scale-95 disabled:opacity-60 transition-all">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><CheckCircle className="w-4 h-4" /> {isBudget ? 'Réserver ma place' : 'Continuer vers le paiement'}</>}
              </button>

            </div>
          )}

          {/* Étape paiement */}
          {step === 'payment' && (
            <div className="p-6 space-y-4">
              <div className={`${isBudget ? 'bg-green-50 border-green-200 text-green-800' : 'bg-brand-50 border-navy-700/15 text-navy-700'} border rounded-xl p-3 text-sm`}>
                {isBudget ? 'Place réservée · Payez maintenant ou plus tard pour la confirmer' : 'Inscription enregistrée · Payez pour confirmer votre place'}
              </div>

              {/* Choix du mode de paiement */}
              {(payStatus === 'idle' || payStatus === 'initiating') && (
                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-2">Comment souhaitez-vous payer ?</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setPayMode('single')}
                      className={`rounded-xl border-2 p-3 text-left transition-all ${payMode === 'single' ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-brand-500'}`}>
                      <span className={`block text-xs font-extrabold ${payMode === 'single' ? 'text-navy-700' : 'text-slate-700'}`}>En 1 fois</span>
                      <span className="block text-sm font-extrabold text-navy-900 mt-0.5">{formatPrice(price)}</span>
                      <span className="block text-[10px] text-green-600 font-semibold mt-0.5">Le moins cher</span>
                    </button>
                    <button type="button" onClick={() => setPayMode('installment')}
                      className={`rounded-xl border-2 p-3 text-left transition-all ${payMode === 'installment' ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-brand-500'}`}>
                      <span className={`block text-xs font-extrabold ${payMode === 'installment' ? 'text-navy-700' : 'text-slate-700'}`}>En 3 fois</span>
                      <span className="block text-sm font-extrabold text-navy-900 mt-0.5">dès {formatPrice(schedule3x[0])}</span>
                      <span className="block text-[10px] text-slate-500 font-semibold mt-0.5">total {formatPrice(total3x)}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Échéancier 3× + redirection vers la page dédiée */}
              {payMode === 'installment' && (payStatus === 'idle' || payStatus === 'initiating') && (
                <div className="space-y-3">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-2">Votre échéancier</p>
                    <ul className="space-y-1.5">
                      {schedule3x.map((amount, i) => (
                        <li key={i} className="flex items-center justify-between text-xs text-slate-700">
                          <span>{i === 0 ? "Aujourd'hui" : `Dans ${i * 30} jours`}</span>
                          <span className="font-bold text-navy-900">{formatPrice(amount)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-slate-400 mt-2">
                      Total {formatPrice(total3x)} — plein tarif {formatPrice(price)} + 5 000 de frais d'échelonnement.
                    </p>
                  </div>
                  <button onClick={() => navigate(`/parcours/paiement-3-fois?pack=${tier}`)}
                    className="w-full py-3 rounded-xl font-bold text-navy-900 text-sm bg-brand-500 hover:bg-brand-600 hover:text-white flex items-center justify-center gap-2">
                    <CalendarClock className="w-4 h-4" /> Continuer en 3 fois — {formatPrice(schedule3x[0])} aujourd'hui
                  </button>
                  <p className="text-center text-[11px] text-slate-400">Un compte AfriBourse est requis pour le suivi des échéances.</p>
                </div>
              )}

              {payMode === 'single' && (payStatus === 'idle' || payStatus === 'initiating') && (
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

                  <button onClick={handlePay} disabled={!payOperator || (payOperator !== 'wave' && !payPhone.trim()) || payStatus === 'initiating'}
                    className="w-full py-3 rounded-xl font-bold text-navy-900 text-sm bg-brand-500 hover:bg-brand-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                    {payStatus === 'initiating' ? <><Loader2 className="w-4 h-4 animate-spin" /> Envoi...</> : payOperator === 'wave' ? `Payer avec Wave · ${formatPrice(price)}` : `Payer ${formatPrice(price)}`}
                  </button>
                  </>
                  )}
                </>
              )}

              {payStatus === 'idle' && (payMode === 'installment' || !OFFLINE_PAYMENT_CODES.includes(payDialCode)) && (
                <div className="text-center pt-1 space-y-2">
                  {isBudget && (
                    <button onClick={() => navigate('/webinaires-eco')} className="block w-full text-xs font-semibold text-slate-500 hover:text-slate-700 hover:underline">
                      Payer plus tard — continuer sur la page webinaire
                    </button>
                  )}
                  <button onClick={() => setStep(isBudget ? 'reserved' : 'form')} className="block w-full text-[11px] text-slate-400 hover:text-slate-600">
                    {isBudget ? 'Retour' : 'Modifier mes coordonnées'}
                  </button>
                </div>
              )}

              {payStatus === 'pending' && (
                <div className="text-center py-4 space-y-3">
                  <Loader2 className="w-10 h-10 text-navy-700 animate-spin mx-auto" />
                  <p className="font-bold text-navy-900">Vérifiez votre téléphone</p>
                  <p className="text-sm text-slate-600">Entrez votre PIN Mobile Money pour confirmer {formatPrice(price)}</p>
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
