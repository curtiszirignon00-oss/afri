// src/components/profile/InvestorDNA.tsx
import { Shield, Target, TrendingUp, Zap, PieChart, Sparkles, ArrowRight, Coins, Search, Compass, Hammer, Crosshair, Share2, Users, Gauge } from 'lucide-react';
import { Link } from 'react-router-dom';
import { trackInvestorDnaStarted } from '../../lib/amplitude';

interface DnaMetrics {
    horizon: string;
    tolerance: string;
    style: string;
    biais: string;
    module: string;
}

interface DnaConfig {
    label: string;
    identity: string;       // phrase d'identité
    description: string;
    goal: string;
    gradient: string;
    headerGradient: string;
    icon: React.ElementType;
    metrics: DnaMetrics;
}

// 6 archétypes brandés (chantier 2.1) + 4 legacy KYC pour rétro-compat.
const PROFILE_CONFIG: Record<string, DnaConfig> = {
    // ===== 6 archétypes brandés =====
    chasseur_dividendes: {
        label: 'Chasseur de Dividendes',
        identity: 'Tu privilégies les entreprises solides, rentables, avec une politique de distribution régulière.',
        description: 'Recherche revenus réguliers, entreprises solides, rendement',
        goal: 'Générer des revenus réguliers via les dividendes BRVM',
        gradient: 'from-green-500 to-green-600',
        headerGradient: 'from-green-600 to-green-700',
        icon: Coins,
        metrics: { horizon: 'Long terme', tolerance: 'Modérée', style: 'Rendement', biais: 'Surpondération défensive', module: 'Analyse des dividendes & payout ratio' },
    },
    analyste_valeur: {
        label: 'Analyste Valeur',
        identity: 'Tu cherches les actions sous-évaluées avec une marge de sécurité.',
        description: 'Cherche les actions sous-évaluées avec marge de sécurité',
        goal: 'Acheter sous la valeur intrinsèque sur la BRVM',
        gradient: 'from-navy-500 to-navy-600',
        headerGradient: 'from-navy-600 to-navy-700',
        icon: Search,
        metrics: { horizon: 'Long terme', tolerance: 'Modérée', style: 'Valeur', biais: 'Value trap', module: 'Valorisation & ratios fondamentaux' },
    },
    explorateur_croissance: {
        label: 'Explorateur Croissance',
        identity: 'Tu privilégies les entreprises en expansion et le potentiel long terme.',
        description: 'Privilégie les entreprises en expansion et le potentiel long terme',
        goal: 'Capter la croissance des entreprises BRVM',
        gradient: 'from-amber-500 to-brand-600',
        headerGradient: 'from-amber-600 to-brand-700',
        icon: Compass,
        metrics: { horizon: 'Long terme', tolerance: 'Élevée', style: 'Croissance', biais: 'Surpayer la croissance', module: 'Analyse de la croissance' },
    },
    stratege_defensif: {
        label: 'Stratège Défensif',
        identity: 'Tu protèges ton capital et limites la volatilité.',
        description: 'Protège son capital, limite la volatilité',
        goal: 'Préserver le capital avec une faible volatilité',
        gradient: 'from-slate-500 to-slate-600',
        headerGradient: 'from-slate-600 to-slate-700',
        icon: Shield,
        metrics: { horizon: 'Moyen terme', tolerance: 'Faible', style: 'Défensif', biais: 'Excès de prudence', module: 'Gestion du risque' },
    },
    batisseur_long_terme: {
        label: 'Bâtisseur Long Terme',
        identity: 'Tu investis progressivement, réinvestis, et évites les décisions émotionnelles.',
        description: 'Investit progressivement, réinvestit, évite les décisions émotionnelles',
        goal: 'Construire un patrimoine sur le long terme',
        gradient: 'from-green-500 to-green-600',
        headerGradient: 'from-green-600 to-green-700',
        icon: Hammer,
        metrics: { horizon: 'Très long terme', tolerance: 'Modérée', style: 'Régularité', biais: 'Inertie', module: 'Investissement programmé (DCA)' },
    },
    opportuniste_controle: {
        label: 'Opportuniste Contrôlé',
        identity: 'Tu sais saisir les occasions, mais avec une gestion du risque.',
        description: 'Sait saisir les occasions, mais avec une gestion du risque',
        goal: 'Saisir les opportunités tout en maîtrisant le risque',
        gradient: 'from-navy-500 to-navy-600',
        headerGradient: 'from-navy-600 to-navy-700',
        icon: Crosshair,
        metrics: { horizon: 'Moyen terme', tolerance: 'Élevée', style: 'Opportuniste', biais: 'Surtrading', module: 'Timing & gestion de position' },
    },

    // ===== Legacy KYC (rétro-compatibilité) =====
    prudent: {
        label: "L'Investisseur Prudent",
        identity: 'Tu privilégies la stabilité et la sécurité de ton capital.',
        description: 'Préserver et faire croître son capital en sécurité',
        goal: 'Privilégier la stabilité et les placements sûrs sur la BRVM',
        gradient: 'from-navy-500 to-navy-600',
        headerGradient: 'from-navy-600 to-navy-700',
        icon: Shield,
        metrics: { horizon: 'Moyen terme', tolerance: 'Faible', style: 'Défensif', biais: 'Excès de prudence', module: 'Gestion du risque' },
    },
    equilibre: {
        label: "L'Investisseur Équilibré",
        identity: 'Tu allies performance et maîtrise du risque.',
        description: 'Allier performance et maîtrise du risque',
        goal: 'Construire un portefeuille diversifié avec un risque modéré',
        gradient: 'from-green-500 to-green-600',
        headerGradient: 'from-green-600 to-green-700',
        icon: Target,
        metrics: { horizon: 'Long terme', tolerance: 'Modérée', style: 'Équilibré', biais: 'Indécision', module: 'Diversification du portefeuille' },
    },
    dynamique: {
        label: "L'Investisseur Dynamique",
        identity: 'Tu vises une croissance forte avec une prise de risque maîtrisée.',
        description: 'Viser une croissance forte avec une prise de risque maîtrisée',
        goal: 'Saisir les opportunités de croissance sur les marchés africains',
        gradient: 'from-amber-500 to-brand-600',
        headerGradient: 'from-amber-600 to-brand-700',
        icon: TrendingUp,
        metrics: { horizon: 'Long terme', tolerance: 'Élevée', style: 'Croissance', biais: 'Surexposition', module: 'Analyse de la croissance' },
    },
    offensif: {
        label: "L'Investisseur Offensif",
        identity: 'Tu maximises les gains avec une forte tolérance au risque.',
        description: 'Maximiser les gains avec une forte tolérance au risque',
        goal: 'Capitaliser sur la volatilité pour des rendements élevés',
        gradient: 'from-navy-500 to-navy-600',
        headerGradient: 'from-navy-600 to-navy-700',
        icon: Zap,
        metrics: { horizon: 'Long terme', tolerance: 'Très élevée', style: 'Agressif', biais: 'Surtrading', module: 'Timing & gestion de position' },
    },
};

/** Label court de l'ADN (sans l'article), ex. "Chasseur de Dividendes" pour le titre auto du hero. */
export function getDnaShortLabel(profileType: string | null | undefined): string | null {
    if (!profileType) return null;
    const config = PROFILE_CONFIG[profileType];
    if (!config) return null;
    return config.label.replace(/^L['']/, '');
}

interface InvestorDNAProps {
    profileType: string | null;
    isOwnProfile?: boolean;
    /** Progression vers le déblocage de l'ADN (0-100). Affichée dans le teaser. */
    completionPercentage?: number | null;
    /** Ouvre la génération de la carte ADN partageable (chantier 2). */
    onShareCard?: () => void;
}

export default function InvestorDNA({ profileType, isOwnProfile = false, completionPercentage = null, onShareCard }: InvestorDNAProps) {
    const config = profileType ? PROFILE_CONFIG[profileType] ?? null : null;

    if (!config) {
        if (!isOwnProfile) return null;

        // Teaser ADN chaud : ne jamais afficher « Profil non encore déterminé ».
        const pct = Math.max(0, Math.min(100, Math.round(completionPercentage ?? 0)));
        return (
            <section className="py-6">
                <div className="flex items-center gap-3 mb-4">
                        <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center">
                            <Sparkles className="w-4 h-4 text-brand-400" aria-hidden="true" />
                        </div>
                        <div>
                            <h3 className="font-extrabold text-navy-700">ADN Investisseur</h3>
                            <p className="text-slate-500 text-xs">Encore incomplet</p>
                        </div>
                </div>

                <div>
                    <p className="text-sm text-slate-700 leading-relaxed">
                        Ton <span className="font-semibold">ADN Investisseur</span> est encore incomplet.
                        Es-tu plutôt <span className="font-semibold text-brand-700">Chasseur de Dividendes</span>,{' '}
                        <span className="font-semibold text-brand-700">Investisseur Valeur</span> ou{' '}
                        <span className="font-semibold text-brand-700">Explorateur Croissance</span> ?
                    </p>
                    <p className="text-sm text-slate-500 mt-2">
                        Termine le test de profil en 10 minutes pour découvrir ton ADN.
                    </p>

                    {/* Barre de progression vers le déblocage */}
                    {pct > 0 && (
                        <div className="mt-4">
                            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                                <span>Progression</span>
                                <span className="font-medium text-slate-700">{pct}% complété</span>
                            </div>
                            <div className="h-2 w-full bg-navy-700/[0.06] rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-brand-500 rounded-full transition-all"
                                    style={{ width: `${pct}%` }}
                                />
                            </div>
                        </div>
                    )}

                    <Link
                        to="/onboarding/kyc"
                        onClick={() => trackInvestorDnaStarted('profile_teaser')}
                        className="mt-5 w-full flex items-center justify-center gap-2 px-4 py-3 bg-brand-500 text-navy-900 rounded-xl hover:bg-brand-600 hover:text-white transition-colors font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                    >
                        Découvrir mon ADN Investisseur
                        <ArrowRight className="w-4 h-4" />
                    </Link>
                </div>
            </section>
        );
    }

    const Icon = config.icon;

    return (
        <section className="py-6">
            <div className="flex items-center gap-3 mb-4">
                <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center">
                    <PieChart className="w-4 h-4 text-brand-400" aria-hidden="true" />
                </div>
                <div>
                    <h3 className="font-extrabold text-navy-700">ADN Investisseur</h3>
                    <p className="text-slate-500 text-xs">Profil déterminé par le Module 3</p>
                </div>
            </div>

            <div>
                {/* Profile type card */}
                <div className="relative overflow-hidden bg-navy-700 rounded-2xl p-5 text-white">
                    <div className="absolute -right-10 -top-10 w-32 h-32 rounded-full border-[14px] border-brand-500/15" aria-hidden="true" />
                    <div className="flex items-center gap-4 mb-3">
                        <div className="relative w-14 h-14 bg-brand-500 rounded-2xl flex items-center justify-center flex-shrink-0">
                            <Icon className="w-7 h-7 text-navy-900" aria-hidden="true" />
                        </div>
                        <div>
                            <p className="text-brand-300 text-[11px] uppercase tracking-wider font-bold">Profil investisseur</p>
                            <p className="text-xl font-extrabold text-white">{config.label}</p>
                        </div>
                    </div>
                    <p className="relative text-white/80 text-sm leading-relaxed">{config.goal}</p>
                </div>

                {/* Phrase d'identité */}
                <p className="mt-4 text-sm text-slate-700 leading-relaxed">{config.identity}</p>

                {/* Sous-métriques */}
                <div className="mt-4 grid grid-cols-2 gap-2">
                    {[
                        { label: 'Horizon', value: config.metrics.horizon },
                        { label: 'Tolérance au risque', value: config.metrics.tolerance },
                        { label: 'Style dominant', value: config.metrics.style },
                        { label: 'Biais à surveiller', value: config.metrics.biais },
                    ].map((m) => (
                        <div key={m.label} className="p-3 bg-navy-700/[0.03] rounded-xl">
                            <p className="text-[11px] text-slate-500 uppercase tracking-wide font-medium">{m.label}</p>
                            <p className="text-sm font-semibold text-navy-700 mt-0.5">{m.value}</p>
                        </div>
                    ))}
                </div>
                <div className="mt-2 p-3 bg-brand-50 rounded-xl">
                    <p className="text-[11px] text-brand-700 uppercase tracking-wide font-bold">Module recommandé</p>
                    <p className="text-sm font-semibold text-navy-700 mt-0.5">{config.metrics.module}</p>
                </div>

                {/* Actions */}
                {isOwnProfile && (
                    <div className="mt-4 space-y-2">
                        <button
                            onClick={() => onShareCard?.()}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-500 text-navy-900 rounded-xl font-bold hover:bg-brand-600 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                        >
                            <Share2 className="w-4 h-4" />
                            Partager mon ADN
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                            <a
                                href="#profils-similaires"
                                className="flex items-center justify-center gap-1.5 px-3 py-2 border border-navy-700/15 text-navy-700 rounded-xl text-sm font-semibold hover:border-brand-500 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                            >
                                <Users className="w-4 h-4" />
                                Profils similaires
                            </a>
                            <a
                                href="#score-investisseur"
                                className="flex items-center justify-center gap-1.5 px-3 py-2 border border-navy-700/15 text-navy-700 rounded-xl text-sm font-semibold hover:border-brand-500 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                            >
                                <Gauge className="w-4 h-4" />
                                Améliorer mon score
                            </a>
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
}
