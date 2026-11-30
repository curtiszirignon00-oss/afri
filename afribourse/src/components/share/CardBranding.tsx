// src/components/share/CardBranding.tsx
// Habillage commun des cartes partageables (exportées en PNG via html-to-image) :
// bandeau bleu marine avec icône orange, corps blanc, pied avec logo + QR code statique.
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export default function CardBranding() {
    return (
        <div className="flex items-center justify-between px-6 py-4 border-t border-navy-700/10">
            <div className="flex items-center gap-2">
                <img src="/images/logo_afribourse.png" alt="AfriBourse" className="w-8 h-8 object-contain" />
                <div>
                    <p className="text-sm font-extrabold text-navy-700 leading-tight">AfriBourse</p>
                    <p className="text-[10px] text-slate-500 leading-tight">africbourse.com</p>
                </div>
            </div>
            <div className="flex items-center gap-2">
                <p className="text-[10px] font-semibold text-brand-700 max-w-[80px] text-right leading-tight">
                    Scannez pour investir
                </p>
                <img src="/images/qr-africbourse.svg" alt="QR code africbourse.com" className="w-12 h-12" />
            </div>
        </div>
    );
}

interface CardShellProps {
    icon: LucideIcon;
    eyebrow: string;
    title: string;
    subtitle?: string;
    /** Élément affiché à droite du bandeau (ex. logo de la société) */
    aside?: ReactNode;
    children: ReactNode;
}

/** Carte partageable aux couleurs AfriBourse. */
export function CardShell({ icon, eyebrow, title, subtitle, aside, children }: CardShellProps) {
    const Icon = icon;
    return (
        <div className="bg-white rounded-2xl overflow-hidden border border-navy-700/10 font-sans">
            <div className="relative bg-navy-700 px-6 py-5 overflow-hidden">
                {/* filet orange décoratif */}
                <div className="absolute -right-10 -top-10 w-32 h-32 rounded-full border-[14px] border-brand-500/20" aria-hidden="true" />
                <div className="relative flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-brand-500 flex items-center justify-center flex-shrink-0 text-navy-900">
                        <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-300">{eyebrow}</p>
                        <h3 className="text-lg font-extrabold text-white leading-tight truncate">{title}</h3>
                        {subtitle && <p className="text-xs text-white/60 truncate">{subtitle}</p>}
                    </div>
                    {aside}
                </div>
            </div>
            <div className="px-6 py-5">{children}</div>
            <CardBranding />
        </div>
    );
}

/** Formatage FCFA commun aux cartes */
export function formatFcfa(amount: number): string {
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(amount) + ' FCFA';
}

/** Petite statistique : libellé gris + valeur bleu marine */
export function CardStat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'up' | 'down' }) {
    const color = tone === 'up' ? 'text-green-600' : tone === 'down' ? 'text-red-600' : 'text-navy-700';
    return (
        <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">{label}</p>
            <p className={`text-sm font-bold tabular-nums ${color}`}>{value}</p>
        </div>
    );
}
