import { useState, useRef, useCallback, useEffect } from 'react';
import { authFetch, API_BASE_URL } from '../config/api';
import { trackingAllowed } from '../lib/consent';
import { paymentErrorMessage, PAYMENT_TIMEOUT_MESSAGE } from '../lib/paymentErrors';

export type PaymentStatus = 'idle' | 'initiating' | 'pending' | 'completed' | 'failed';

/** Comment le client valide sur son téléphone (fourni par le serveur, d'après PawaPay). */
export interface PaymentApproval {
  mode: 'manual' | 'prompt' | 'redirect';
  steps: string[];
}

export interface PaymentParams {
  planId: string;
  planName: string;
  amount: string;       // ex: "9900"
  currency: string;     // "XOF"
  correspondent: string; // "WAVE_CIV", "ORANGE_CIV", etc.
  phone: string;        // MSISDN sans "+" ex: "2250700000000"
  registrationEmail?: string; // email pour lier paiement ↔ inscription webinaire
  registrationName?: string;  // nom complet de l'acheteur (pour enregistrer l'inscrit, même sans compte)
  referralCode?: string;      // code ambassadeur Pack Parcours (parrainage)
  cohortDiscount?: boolean;   // -10% préinscrits cohorte juillet (validé côté serveur)
  pack?: string;              // tier choisi : "starter" | "parcours" | "investisseur"
  variant?: string;           // 'budget' → prix -50% (validé côté serveur)
}

interface UsePawaPaymentReturn {
  status: PaymentStatus;
  depositId: string | null;
  errorMessage: string | null;
  approval: PaymentApproval | null;
  initiate: (params: PaymentParams) => Promise<void>;
  /** Attache le hook à un dépôt déjà initié ailleurs (ex: paiement échelonné) et démarre le polling. */
  track: (depositId: string, approval?: PaymentApproval | null) => void;
  reset: () => void;
}

export function usePawaPayment(onSuccess?: () => void): UsePawaPaymentReturn {
  const [status, setStatus] = useState<PaymentStatus>('idle');
  const [depositId, setDepositId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [approval, setApproval] = useState<PaymentApproval | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  // Quitter la page arrête l'interrogation du serveur
  useEffect(() => stopPolling, [stopPolling]);

  const pollStatus = useCallback((id: string) => {
    stopPolling();
    let attempts = 0;
    const MAX_ATTEMPTS = 48; // 4 minutes max (48 × 5s)

    pollRef.current = setInterval(async () => {
      attempts++;
      try {
        const res = await authFetch(`${API_BASE_URL}/pawapay/deposit/${id}/status`);
        const data = res.ok ? await res.json() : null;

        if (data?.status === 'COMPLETED') {
          stopPolling();
          setStatus('completed');
          onSuccess?.();
        } else if (data?.status === 'FAILED') {
          stopPolling();
          setStatus('failed');
          setErrorMessage(paymentErrorMessage(data.failureReason));
        } else if (attempts >= MAX_ATTEMPTS) {
          stopPolling();
          setStatus('failed');
          setErrorMessage(PAYMENT_TIMEOUT_MESSAGE);
        }
      } catch {
        // Erreur réseau : on continue, mais pas au-delà du délai prévu
        if (attempts >= MAX_ATTEMPTS) {
          stopPolling();
          setStatus('failed');
          setErrorMessage(PAYMENT_TIMEOUT_MESSAGE);
        }
      }
    }, 5000);
  }, [stopPolling, onSuccess]);

  const initiate = useCallback(async (params: PaymentParams) => {
    setStatus('initiating');
    setErrorMessage(null);

    try {
      const res = await authFetch(`${API_BASE_URL}/pawapay/deposit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: params.planId,
          planName: params.planName,
          amount: params.amount,
          currency: params.currency,
          correspondent: params.correspondent,
          phone: params.phone,
          ...(params.registrationEmail ? { registrationEmail: params.registrationEmail } : {}),
          ...(params.registrationName ? { registrationName: params.registrationName } : {}),
          ...(params.referralCode ? { referralCode: params.referralCode } : {}),
          ...(params.cohortDiscount ? { cohortDiscount: true } : {}),
          ...(params.pack ? { pack: params.pack } : {}),
          ...(params.variant ? { variant: params.variant } : {}),
          returnUrl: `${window.location.origin}/paiement/retour`,
          // Sans accord du visiteur, l'achat n'est pas déclaré à Meta par le serveur
          trackingConsent: trackingAllowed(),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setStatus('failed');
        const rejCode = data.reason?.rejectionCode ?? data.reason?.failureCode ?? '';
        setErrorMessage(rejCode ? paymentErrorMessage(rejCode) : data.error ?? 'Erreur lors de l\'initiation du paiement.');
        return;
      }

      // Wave (Payment Page) → redirection vers la page de paiement hébergée
      if (data.redirectUrl) {
        window.location.assign(data.redirectUrl);
        return;
      }

      if (data.status === 'REJECTED') {
        setStatus('failed');
        setErrorMessage('Paiement refusé par l\'opérateur. Vérifiez votre numéro et votre solde.');
        return;
      }

      setDepositId(data.depositId);
      setApproval(data.approval ?? null);
      setStatus('pending');
      pollStatus(data.depositId);
    } catch {
      setStatus('failed');
      setErrorMessage('Impossible de contacter le serveur. Vérifiez votre connexion.');
    }
  }, [pollStatus]);

  const track = useCallback((id: string, nextApproval: PaymentApproval | null = null) => {
    setApproval(nextApproval);
    setErrorMessage(null);
    setDepositId(id);
    setStatus('pending');
    pollStatus(id);
  }, [pollStatus]);

  const reset = useCallback(() => {
    stopPolling();
    setStatus('idle');
    setDepositId(null);
    setErrorMessage(null);
    setApproval(null);
  }, [stopPolling]);

  return { status, depositId, errorMessage, approval, initiate, track, reset };
}

// ─── Mapping opérateur + indicatif pays → correspondent PawaPay ───────────────

// Uniquement les opérateurs ACTIFS sur le compte PawaPay (relevé du 20/12/2026 : GET /v2/active-conf).
// Le serveur refait le contrôle à chaque paiement.
export const PAWAPAY_CORRESPONDENTS: Record<string, Record<string, string>> = {
  'orange-money': {
    '+225': 'ORANGE_CIV',
    '+221': 'ORANGE_SEN',
    // Burkina Faso et Mali : Orange n'est pas activé sur le compte PawaPay
  },
  'mtn-momo': {
    '+225': 'MTN_MOMO_CIV',
    '+229': 'MTN_MOMO_BEN',
    '+237': 'MTN_MOMO_CMR',
    // Ghana, Ouganda, Rwanda : retirés tant que leur devise n'est pas prise en charge
    // (le serveur n'encaisse qu'en XOF/XAF et refuse les autres pays).
  },
  'moov-money': {
    // Moov Côte d'Ivoire et Burkina Faso : non activés sur le compte PawaPay
    '+229': 'MOOV_BEN',
  },
  'free-money': {
    '+221': 'FREE_SEN',
  },
  'wave': {
    '+225': 'WAVE_CIV',
  },
};

export const COUNTRY_CURRENCY: Record<string, string> = {
  '+225': 'XOF', // Côte d'Ivoire
  '+221': 'XOF', // Sénégal
  '+226': 'XOF', // Burkina Faso
  '+223': 'XOF', // Mali
  '+228': 'XOF', // Togo
  '+229': 'XOF', // Bénin
  '+237': 'XAF', // Cameroun
  '+233': 'GHS', // Ghana
  '+256': 'UGX', // Ouganda
  '+250': 'RWF', // Rwanda
};

export function getCurrency(dialCode: string): string {
  return COUNTRY_CURRENCY[dialCode] ?? 'XOF';
}

export function getCorrespondent(operator: string, dialCode: string): string | null {
  return PAWAPAY_CORRESPONDENTS[operator]?.[dialCode] ?? null;
}

/** Retourne les pays disponibles pour un opérateur donné */
export function getAvailableCountries(operator: string): string[] {
  return Object.keys(PAWAPAY_CORRESPONDENTS[operator] ?? {});
}
