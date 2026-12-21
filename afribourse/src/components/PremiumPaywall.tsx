// Invitation à s'abonner ouverte par un bouton (les refus du serveur passent par UpgradeDialogHost).
import { UpgradeDialog } from './plan/UpgradeDialog';

interface PremiumPaywallProps {
  isOpen: boolean;
  onClose: () => void;
  feature: string;
  plan?: 'investisseur-plus' | 'investisseur' | 'pro';
}

export default function PremiumPaywall({ isOpen, onClose, feature, plan = 'investisseur' }: PremiumPaywallProps) {
  if (!isOpen) return null;
  return <UpgradeDialog feature={feature} message={feature} requiredPlan={plan === 'pro' ? 'pro' : 'investisseur'} onClose={onClose} />;
}
