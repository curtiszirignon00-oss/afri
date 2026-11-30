import React, { useState, useRef, useEffect } from 'react';
import { ArrowUp, BookOpen, Lightbulb, ListChecks, PartyPopper, RotateCcw, Sparkles, X, Zap } from 'lucide-react';
import { TutorUserContext } from '../services/geminiService';
import SimbaFreeBadge from './SimbaFreeBadge';
import SimbaMessageList from './simba/SimbaMessageList';
import { useSimbaChat } from '../hooks/useSimbaChat';

interface AITutorProps {
  userContext: TutorUserContext;
  isOpen: boolean;
  onClose: () => void;
  motivationMode?: boolean;
  /** Contexte hors Académie (ex. page Actualités) : remplace l'accueil, les suggestions et les libellés */
  custom?: {
    contextKey: string;
    role: string;
    subtitle: string;
    welcome: string;
    placeholder: string;
    suggestions: { label: string; prompt: string }[];
  };
}

// Suggestions liées au module en cours (plutôt que des questions génériques)
const QUICK_SUGGESTIONS: { icon: React.ElementType; label: string; prompt: (m: string) => string }[] = [
  { icon: ListChecks, label: 'Résume ce module', prompt: (m) => `Résume-moi l'essentiel du module « ${m} » en 5 points.` },
  { icon: Lightbulb, label: 'Un exemple concret à la BRVM', prompt: (m) => `Donne-moi un exemple concret sur la BRVM pour comprendre « ${m} ».` },
  { icon: BookOpen, label: 'Teste-moi avec une question', prompt: (m) => `Pose-moi une question pour vérifier que j'ai compris « ${m} ». Ne donne pas la réponse tout de suite.` },
];

const MOTIVATION_WELCOME = `Félicitations pour ton premier module !

Dis-moi — qu'est-ce qui t'a motivé à apprendre sur la BRVM et les marchés financiers africains ?`;

export const AITutor: React.FC<AITutorProps> = ({ userContext, isOpen, onClose, motivationMode = false, custom }) => {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const moduleLabel = userContext.currentModule ?? 'ce module';

  // Une conversation mémorisée par module (et une dédiée au mode motivation)
  const { messages, isStreaming, status, paywallHit, hasConversation, send, resetConversation, rate } = useSimbaChat({
    kind: 'tutor',
    contextKey: custom ? custom.contextKey : motivationMode ? 'motivation' : (userContext.currentModule ?? 'general'),
    welcome: custom
      ? custom.welcome
      : motivationMode
      ? MOTIVATION_WELCOME
      : `Bonjour, je suis **SIMBA**, ton tuteur AfriBourse. Tu étudies **${moduleLabel}** : pose-moi n'importe quelle question, je t'explique avec des exemples de la BRVM.`,
    enabled: isOpen,
    extraBody: { userContext: { ...userContext, motivationMode: motivationMode || undefined } },
    feedbackEndpoint: 'tutor',
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Ouverture : focus sur la saisie ; Échap ferme le panneau
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => inputRef.current?.focus(), 150);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [isOpen, onClose]);

  // Zone de saisie qui grandit avec le texte (jusqu'à ~5 lignes)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input]);

  const handleSend = (text?: string) => {
    const messageText = (text ?? input).trim();
    if (!messageText || isStreaming) return;
    setInput('');
    send(messageText);
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-label="SIMBA, tuteur AfriBourse"
      className="fixed z-[61] inset-x-3 bottom-3 h-[78vh] max-h-[640px] sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[400px] sm:h-[600px] flex flex-col overflow-hidden rounded-2xl bg-white shadow-2xl shadow-navy-900/25 ring-1 ring-navy-700/10 animate-fade-in-up"
    >
      {/* Filet orange, comme les modules */}
      <div className="h-1 bg-brand-500 shrink-0" aria-hidden="true" />

      {/* En-tête */}
      <header className="flex items-center gap-3 px-4 py-3 border-b border-navy-700/10 shrink-0">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-700 text-sm font-black text-white" aria-hidden="true">
          S
          <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-brand-500 ring-2 ring-white" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-extrabold text-navy-700 leading-none">
              SIMBA <span className="font-semibold text-slate-500">· {custom ? custom.role : motivationMode ? 'Coach' : 'Tuteur'}</span>
            </h3>
            <SimbaFreeBadge />
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-slate-500 truncate">
            {custom
              ? <><Sparkles className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" /> <span className="truncate">{custom.subtitle}</span></>
              : motivationMode
              ? <><PartyPopper className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" /> Premier module terminé</>
              : <><Sparkles className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" /> <span className="truncate">{userContext.currentModule ?? 'Académie AfriBourse'}</span></>}
          </p>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {hasConversation && (
            <button
              type="button"
              onClick={resetConversation}
              title="Nouvelle conversation"
              aria-label="Nouvelle conversation"
              className="rounded-full p-2 text-slate-400 hover:text-navy-700 hover:bg-navy-700/5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le tuteur"
            className="rounded-full p-2 text-slate-400 hover:text-navy-700 hover:bg-navy-700/5 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5 bg-white" aria-live="polite">
        <SimbaMessageList
          messages={messages}
          accent="brand"
          status={status}
          onRate={rate}
          paywallVerb="apprendre"
        />

        {/* Suggestions — masquées en mode motivation (SIMBA pose la question) */}
        {!hasConversation && !motivationMode && (
          <div className="pl-9 space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400 mb-1">Pour commencer</p>
            {(custom
              ? custom.suggestions.map(sg => ({ icon: Lightbulb, label: sg.label, prompt: () => sg.prompt }))
              : QUICK_SUGGESTIONS
            ).map(({ icon: Icon, label, prompt }) => (
              <button
                key={label}
                type="button"
                onClick={() => handleSend(prompt(moduleLabel))}
                className="group flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-navy-700 ring-1 ring-navy-700/10 hover:ring-brand-300 hover:bg-brand-50/60 transition cursor-pointer"
              >
                <Icon className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Saisie / limite atteinte */}
      <div className="px-3 pb-3 pt-2 border-t border-navy-700/10 shrink-0">
        {paywallHit ? (
          <a
            href="/subscriptions"
            className="flex items-center justify-center gap-2 w-full rounded-xl bg-brand-500 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors"
          >
            <Zap className="w-4 h-4" aria-hidden="true" />
            Passer à Premium pour continuer
          </a>
        ) : (
          <>
            <div className="flex items-end gap-2 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-navy-700/10 focus-within:bg-white focus-within:ring-2 focus-within:ring-brand-400 transition">
              <label htmlFor="simba-tutor-input" className="sr-only">Votre question</label>
              <textarea
                id="simba-tutor-input"
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
                }}
                placeholder={custom ? custom.placeholder : 'Pose ta question sur ce module…'}
                maxLength={1000}
                className="flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-snug text-navy-700 placeholder:text-slate-400 outline-none"
              />
              <button
                type="button"
                onClick={() => handleSend()}
                disabled={!input.trim() || isStreaming}
                aria-label="Envoyer"
                className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-navy-900 hover:bg-brand-400 disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
              >
                <ArrowUp className="w-4 h-4" strokeWidth={2.5} />
              </button>
            </div>
            <p className="mt-1.5 text-center text-[10px] text-slate-400">
              Entrée pour envoyer · Maj + Entrée pour aller à la ligne · SIMBA peut se tromper
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default AITutor;
