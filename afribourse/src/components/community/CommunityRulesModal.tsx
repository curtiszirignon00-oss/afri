// src/components/community/CommunityRulesModal.tsx
import { useState } from 'react';
import { Shield, CheckCircle, AlertCircle, Users, TrendingUp, Heart, MessageCircle } from 'lucide-react';

interface Props {
    onAccept: () => void;
}

const COMMUNITY_RULES = [
    {
        icon: Users,
        title: 'Respectez les autres membres',
        description: 'Traitez tous les investisseurs avec courtoisie et professionnalisme. Aucune attaque personnelle ou insulte ne sera tolérée.'
    },
    {
        icon: AlertCircle,
        title: 'Pas de spam ou promotion excessive',
        description: 'Évitez les publications répétitives et le contenu purement promotionnel. Partagez des analyses de qualité.'
    },
    {
        icon: Shield,
        title: 'Aucun harcèlement ou discours haineux',
        description: 'Le harcèlement, les menaces, et tout discours haineux entraîneront un bannissement immédiat.'
    },
    {
        icon: TrendingUp,
        title: 'Informations financières vérifiées',
        description: 'Assurez-vous que vos analyses sont basées sur des données réelles. Citez vos sources pour les affirmations importantes.'
    },
    {
        icon: MessageCircle,
        title: 'Pas de manipulation de marché',
        description: 'Les tentatives de manipulation de cours, pump & dump, ou diffusion d\'informations trompeuses sont strictement interdites.'
    },
    {
        icon: Heart,
        title: 'Contenu approprié uniquement',
        description: 'Gardez vos publications professionnelles. Pas de contenu offensant, vulgaire ou non pertinent.'
    }
];

export default function CommunityRulesModal({ onAccept }: Props) {
    const [hasRead, setHasRead] = useState(false);

    const handleAccept = () => {
        if (!hasRead) return;
        try { localStorage.setItem('hasSeenCommunityRules', 'true'); } catch { /* navigation privée */ }
        onAccept();
    };

    return (
        <div className="fixed inset-0 bg-navy-900/60 flex items-center justify-center z-[60] p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="rules-title">
            <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
                {/* En-tête */}
                <div className="bg-navy-700 text-white px-6 sm:px-8 py-7 rounded-t-2xl">
                    <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-brand-500 rounded-xl flex items-center justify-center flex-shrink-0">
                            <Shield className="w-6 h-6 text-navy-900" aria-hidden="true" />
                        </div>
                        <div>
                            <h2 id="rules-title" className="text-2xl font-extrabold">Bienvenue dans la communauté</h2>
                            <p className="text-white/70 text-sm mt-0.5">Ensemble, construisons une communauté d'investisseurs responsables.</p>
                        </div>
                    </div>
                </div>

                <div className="px-6 sm:px-8 py-6">
                    <p className="text-slate-600 leading-relaxed border-l-4 border-brand-500 pl-4 mb-6">
                        Pour garantir des échanges utiles et professionnels, prenez connaissance de nos règles. Les respecter est essentiel.
                    </p>

                    {/* Règles */}
                    <ol className="divide-y divide-navy-700/10 mb-6">
                        {COMMUNITY_RULES.map((rule, index) => {
                            const Icon = rule.icon;
                            return (
                                <li key={index} className="flex gap-4 py-4">
                                    <span className="w-7 h-7 rounded-md bg-navy-700/[0.06] text-navy-700 flex items-center justify-center text-sm font-extrabold tabular-nums flex-shrink-0">
                                        {index + 1}
                                    </span>
                                    <div className="flex-1">
                                        <h3 className="flex items-center gap-2 font-bold text-navy-700 mb-0.5">
                                            <Icon className="w-4 h-4 text-brand-600" aria-hidden="true" />
                                            {rule.title}
                                        </h3>
                                        <p className="text-slate-600 text-sm leading-relaxed">{rule.description}</p>
                                    </div>
                                </li>
                            );
                        })}
                    </ol>

                    {/* Sanctions */}
                    <div className="mb-6 py-4 border-y border-navy-700/10">
                        <p className="flex items-center gap-2 font-bold text-navy-700 mb-2">
                            <AlertCircle className="w-4 h-4 text-brand-600" aria-hidden="true" />
                            En cas de non-respect
                        </p>
                        <ul className="text-sm text-slate-600 space-y-1 list-disc pl-6 marker:text-brand-500">
                            <li>Avertissement pour une première infraction mineure</li>
                            <li>Suspension temporaire pour des infractions répétées</li>
                            <li>Bannissement définitif pour une infraction grave</li>
                        </ul>
                    </div>

                    <label className="flex items-start gap-3 cursor-pointer mb-6">
                        <input
                            type="checkbox"
                            checked={hasRead}
                            onChange={(e) => setHasRead(e.target.checked)}
                            className="w-5 h-5 mt-0.5 accent-brand-500 rounded"
                        />
                        <span className="text-sm text-slate-700 leading-relaxed">
                            J'ai lu et je comprends les règles de la communauté. Je m'engage à les respecter et je sais que leur non-respect peut entraîner des sanctions.
                        </span>
                    </label>

                    <button
                        onClick={handleAccept}
                        disabled={!hasRead}
                        className={`w-full flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl font-bold transition-colors ${hasRead
                            ? 'bg-brand-500 text-navy-900 hover:bg-brand-600 hover:text-white'
                            : 'bg-navy-700/[0.06] text-slate-400 cursor-not-allowed'
                            }`}
                    >
                        <CheckCircle className="w-5 h-5" aria-hidden="true" />
                        Commencer à explorer la communauté
                    </button>
                </div>
            </div>
        </div>
    );
}
