import React, { useState, useRef, useEffect } from 'react';
import { Send, X, Zap, RotateCcw, PieChart, Wallet } from 'lucide-react';
import SimbaFreeBadge from './SimbaFreeBadge';
import SimbaMessageList from './simba/SimbaMessageList';
import { useSimbaChat } from '../hooks/useSimbaChat';

interface SimbaPortfolioAdvisorProps {
  walletType: 'SANDBOX' | 'CONCOURS';
  /** Portefeuille simulé supplémentaire ; absent = celui du tableau de bord */
  portfolioId?: string;
  portfolioName?: string;
  isOpen: boolean;
  onClose: () => void;
}

const QUICK_SUGGESTIONS = [
  'Fais le diagnostic complet de mon portefeuille',
  'Mon portefeuille correspond-il à mon profil ?',
  'Suis-je trop concentré sur un titre ou un secteur ?',
  'Analyse les fondamentaux de ma plus grosse position',
  'Que faire avec mes liquidités ?',
];

/** Bouton flottant SIMBA (même forme que sur la page d'une action). */
export function SimbaFab({ onClick, label = 'Une question sur votre portefeuille ?' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Demander à SIMBA, le conseiller IA, à propos de votre portefeuille"
      className="group fixed right-4 z-40 flex items-center bottom-[calc(env(safe-area-inset-bottom)+5rem)] lg:right-8 lg:bottom-8"
    >
      <span className="mr-3 hidden lg:block rounded-lg bg-navy-700 px-3 py-1.5 text-xs font-semibold text-white opacity-0 translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition pointer-events-none">
        {label}
      </span>
      <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-navy-700 text-white text-lg font-black shadow-xl shadow-navy-900/30 ring-4 ring-white group-hover:bg-navy-800 group-active:scale-95 transition">
        S
        <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-brand-500 ring-2 ring-white" aria-hidden="true" />
      </span>
    </button>
  );
}

const SimbaPortfolioAdvisor: React.FC<SimbaPortfolioAdvisorProps> = ({ walletType, portfolioId, portfolioName, isOpen, onClose }) => {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Une conversation mémorisée par type de portefeuille (apprentissage / Challenge)
  const { messages, isStreaming, status, paywallHit, hasConversation, send, resetConversation, rate } = useSimbaChat({
    kind: 'portfolio',
    contextKey: portfolioId ?? walletType,
    welcome: 'Bonjour ! Je suis SIMBA, ton conseiller portefeuille. Je vois tes positions, ta répartition par secteur, tes dernières transactions et ton profil investisseur, et je peux consulter les données BRVM de chaque titre. Pose-moi ta question !',
    enabled: isOpen,
    extraBody: { walletType, portfolioId },
    feedbackEndpoint: 'portfolio',
  });

  useEffect(() => {
    if (isOpen) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  // Échap ferme ; sur mobile la page ne défile pas derrière le tiroir
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    if (window.innerWidth < 640) document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [isOpen, onClose]);

  const handleSend = (text?: string) => {
    const messageText = (text ?? input).trim();
    if (!messageText || isStreaming) return;
    setInput('');
    send(messageText);
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="sm:hidden fixed inset-0 z-[60] bg-navy-900/50" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="SIMBA, conseiller portefeuille"
        className="fixed z-[61] inset-x-0 bottom-0 h-[88vh] rounded-t-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[420px] sm:h-[620px] sm:max-h-[calc(100vh-3rem)] sm:rounded-2xl flex flex-col overflow-hidden bg-white text-navy-900 shadow-2xl shadow-navy-900/25 ring-1 ring-navy-700/10 animate-fade-in-up"
      >
        <div className="h-1 bg-brand-500 shrink-0" aria-hidden="true" />

        <header className="flex items-center gap-3 px-4 py-3 border-b border-navy-700/10 shrink-0">
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-700 text-sm font-black text-white" aria-hidden="true">
            S
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-brand-500 ring-2 ring-white" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-extrabold text-navy-700 leading-none">
                SIMBA <span className="font-semibold text-slate-500">· Conseiller</span>
              </h3>
              <SimbaFreeBadge />
            </div>
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-500 truncate">
              <Wallet className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" />
              <span className="truncate">{portfolioId && portfolioName ? portfolioName : `Portefeuille ${walletType === 'CONCOURS' ? 'Challenge' : 'd’apprentissage'}`}</span>
            </p>
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {hasConversation && (
              <button type="button" onClick={resetConversation} title="Nouvelle conversation" aria-label="Nouvelle conversation"
                className="rounded-full p-2 text-slate-400 hover:text-navy-700 hover:bg-navy-700/5 transition-colors">
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Fermer SIMBA"
              className="w-10 h-10 flex items-center justify-center rounded-full text-slate-500 hover:text-navy-700 hover:bg-navy-700/5 transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5 bg-white" aria-live="polite">
          <SimbaMessageList
            messages={messages}
            accent="brand"
            status={status}
            onRate={rate}
            paywallVerb="continuer"
            thinkingLabel="SIMBA analyse…"
          />

          {!hasConversation && (
            <div className="pl-9 space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400 mb-1">Pour commencer</p>
              {QUICK_SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => handleSend(s)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-navy-700 ring-1 ring-navy-700/10 hover:ring-brand-300 hover:bg-brand-50/60 transition">
                  <PieChart className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                  {s}
                </button>
              ))}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="px-3 pb-3 pt-2 border-t border-navy-700/10 shrink-0">
          {paywallHit ? (
            <a href="/subscriptions" className="flex items-center justify-center gap-2 w-full rounded-xl bg-brand-500 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors">
              <Zap className="w-4 h-4" aria-hidden="true" /> Voir les formules
            </a>
          ) : (
            <>
              <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-1.5 ring-1 ring-navy-700/10 focus-within:bg-white focus-within:ring-2 focus-within:ring-brand-400 transition">
                <label htmlFor="simba-portfolio-input" className="sr-only">Votre question</label>
                <input
                  id="simba-portfolio-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                  placeholder="Ex : Comment gérer ma perte sur ETIT ?"
                  maxLength={1000}
                  className="flex-1 bg-transparent py-2 text-[15px] text-navy-700 placeholder:text-slate-400 outline-none"
                />
                <button type="button" onClick={() => handleSend()} disabled={!input.trim() || isStreaming} aria-label="Envoyer"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-navy-900 hover:bg-brand-400 disabled:bg-slate-200 disabled:text-slate-400 transition-colors">
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
};

export default SimbaPortfolioAdvisor;
