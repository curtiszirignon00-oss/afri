// Codes d'échec PawaPay → explication utile au client (quoi faire ensuite).

const MESSAGES: Record<string, string> = {
  PAYMENT_NOT_APPROVED: 'Le paiement n’a pas été validé à temps sur votre téléphone : rien n’a été débité. Réessayez et suivez les étapes affichées.',
  INSUFFICIENT_BALANCE: 'Le solde de votre compte Mobile Money est insuffisant. Rechargez-le, puis réessayez.',
  PAYER_NOT_FOUND: 'Ce numéro n’a pas de compte chez cet opérateur. Vérifiez le numéro et l’opérateur choisi.',
  PAYER_LIMIT_REACHED: 'Vous avez atteint le plafond de votre compte Mobile Money. Essayez un autre compte ou réessayez plus tard.',
  PAYMENT_IN_PROGRESS: 'Un paiement est déjà en cours sur ce compte. Attendez une minute avant de réessayer.',
  TRANSACTION_ALREADY_IN_PROCESS: 'Un paiement est déjà en cours sur ce compte. Attendez une minute avant de réessayer.',
  INVALID_PHONE_NUMBER: 'Ce numéro n’est pas valide pour cet opérateur. Vérifiez-le et réessayez.',
  INVALID_PAYER_FORMAT: 'Ce numéro n’est pas valide pour cet opérateur. Vérifiez-le et réessayez.',
  DEPOSITS_NOT_ALLOWED: 'Cet opérateur est indisponible pour le moment. Choisissez un autre moyen de paiement.',
  CORRESPONDENT_TEMPORARILY_UNAVAILABLE: 'L’opérateur est momentanément indisponible. Réessayez dans quelques minutes.',
  PROVIDER_TEMPORARILY_UNAVAILABLE: 'L’opérateur est momentanément indisponible. Réessayez dans quelques minutes.',
};

const DEFAULT_MESSAGE = 'Le paiement n’a pas abouti. Réessayez ou choisissez un autre moyen de paiement.';

export function paymentErrorMessage(code: string | null | undefined, fallback = DEFAULT_MESSAGE): string {
  return (code && MESSAGES[code]) || fallback;
}

/** Aucune réponse après 4 minutes : le paiement peut encore aboutir, il ne faut pas payer deux fois. */
export const PAYMENT_TIMEOUT_MESSAGE =
  'Nous n’avons pas encore reçu la confirmation. Si vous avez validé sur votre téléphone, ne payez pas une seconde fois : votre accès s’ouvrira automatiquement. Sinon, vous pouvez réessayer.';
