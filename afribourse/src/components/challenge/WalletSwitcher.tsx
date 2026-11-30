// src/components/challenge/WalletSwitcher.tsx
import { GraduationCap, Trophy } from 'lucide-react';
import { useChallengeStatus } from '../../hooks/useChallenge';

export type WalletMode = 'SANDBOX' | 'CONCOURS';

interface WalletSwitcherProps {
    currentMode: WalletMode;
    onModeChange: (mode: WalletMode) => void;
    className?: string;
}

/** Bascule entre le portefeuille d'apprentissage (Sandbox) et celui du Challenge. */
export function WalletSwitcher({ currentMode, onModeChange, className = '' }: WalletSwitcherProps) {
    const { data: challengeStatus } = useChallengeStatus();
    const enrolled = !!challengeStatus?.enrolled;

    const handleSwitch = (mode: WalletMode) => {
        if (mode === 'CONCOURS' && !enrolled) {
            alert('Vous devez d\'abord vous inscrire au Challenge AfriBourse 2026');
            return;
        }
        onModeChange(mode);
    };

    const btn = (on: boolean) =>
        `inline-flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold transition-colors ${
            on ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'
        }`;

    return (
        <div role="group" aria-label="Portefeuille affiché" className={`inline-flex p-1 rounded-lg bg-navy-700/[0.06] ${className}`}>
            <button
                type="button"
                className={btn(currentMode === 'SANDBOX')}
                onClick={() => handleSwitch('SANDBOX')}
                aria-pressed={currentMode === 'SANDBOX'}
                title="Portefeuille d'apprentissage"
            >
                <GraduationCap className="w-4 h-4" aria-hidden="true" /> Sandbox
            </button>
            <button
                type="button"
                className={`${btn(currentMode === 'CONCOURS')} disabled:opacity-50 disabled:cursor-not-allowed`}
                onClick={() => handleSwitch('CONCOURS')}
                disabled={!enrolled}
                aria-pressed={currentMode === 'CONCOURS'}
                title={!enrolled ? 'Inscrivez-vous au Challenge pour activer' : 'Portefeuille du Challenge 2026'}
            >
                <Trophy className="w-4 h-4" aria-hidden="true" /> Concours
            </button>
        </div>
    );
}
