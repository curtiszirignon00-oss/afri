// Où ramener le client après une page de paiement externe (Wave) : la page quittée, pas les webinaires.
const KEY = 'afb_payment_return';
const MAX_AGE = 2 * 3_600_000;

export interface PaymentReturn { to: string; label: string }

export function rememberPaymentReturn(target: PaymentReturn): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...target, at: Date.now() })); } catch { /* stockage indisponible */ }
}

export function readPaymentReturn(): PaymentReturn | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    // Chemin interne uniquement (« /… », jamais « //autre-site »)
    if (!v || typeof v.to !== 'string' || !/^\/(?!\/)/.test(v.to) || typeof v.label !== 'string') return null;
    return Date.now() - Number(v.at) < MAX_AGE ? { to: v.to, label: v.label } : null;
  } catch { return null; }
}
