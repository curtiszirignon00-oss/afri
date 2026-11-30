import { Lock, Zap, Star } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface Props {
  requiredTier: 'PLUS' | 'MAX';
  scenarioTitle?: string;
}

const TIER_CONFIG = {
  PLUS: {
    label: 'Investisseur+',
    color: 'text-navy-700',
    bg: 'bg-navy-700',
    light: 'bg-navy-50 border-navy-700/15',
    Icon: Zap,
    perks: [
      'Accès aux scénarios Investisseur+ dès leur sortie',
      'Analyse Simba avancée',
      'Accès au simulateur portefeuille',
    ],
  },
  MAX: {
    label: 'Max',
    color: 'text-navy-700',
    bg: 'bg-navy-700',
    light: 'bg-navy-50 border-navy-700/15',
    Icon: Star,
    perks: [
      'Tous les scénarios en avant-première',
      'Toutes les fonctionnalités Investisseur+',
    ],
  },
};

export default function PaywallGate({ requiredTier, scenarioTitle }: Props) {
  const navigate = useNavigate();
  const cfg = TIER_CONFIG[requiredTier] ?? TIER_CONFIG.PLUS;
  const Icon = cfg.Icon;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className={`bg-white rounded-2xl shadow-2xl max-w-sm w-full border ${cfg.light} p-6 space-y-5`}>
        {/* Icon */}
        <div className="flex items-center justify-center">
          <div className={`w-14 h-14 ${cfg.light} border ${cfg.light.split(' ')[1]} rounded-full flex items-center justify-center`}>
            <Lock className={`w-7 h-7 ${cfg.color}`} />
          </div>
        </div>

        {/* Text */}
        <div className="text-center space-y-2">
          <h3 className="text-xl font-extrabold text-navy-900">Scénario réservé</h3>
          {scenarioTitle && (
            <p className="text-sm text-slate-500">"{scenarioTitle}"</p>
          )}
          <p className="text-sm text-slate-600">
            Ce scénario est disponible avec le plan{' '}
            <span className={`font-bold ${cfg.color}`}>{cfg.label}</span>.
          </p>
        </div>

        {/* Perks */}
        <ul className="space-y-2">
          {cfg.perks.map((perk, i) => (
            <li key={i} className="flex items-center gap-2 text-sm text-slate-700">
              <Icon className={`w-4 h-4 ${cfg.color} shrink-0`} />
              {perk}
            </li>
          ))}
        </ul>

        {/* CTA */}
        <div className="space-y-2">
          <button
            onClick={() => navigate('/time-machine')}
            className={`w-full py-3 ${cfg.bg} text-white font-bold rounded-xl hover:opacity-90 transition-opacity`}
          >
            Retour aux scénarios
          </button>
          <button
            onClick={() => navigate('/time-machine')}
            className="w-full py-2 text-sm text-slate-500 hover:text-slate-700 transition-colors"
          >
            Retour aux scénarios gratuits
          </button>
        </div>
      </div>
    </div>
  );
}
