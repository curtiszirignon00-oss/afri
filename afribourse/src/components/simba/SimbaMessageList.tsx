import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Lock, ThumbsDown, ThumbsUp, Zap } from 'lucide-react';
import type { SimbaUIMessage } from '../../hooks/useSimbaChat';
import SilentErrorBoundary from '../SilentErrorBoundary';

// Classes Tailwind écrites en entier (pas de concaténation) pour être conservées au build
const ACCENTS = {
  emerald: {
    user: 'bg-green-600 text-white',
    dot: 'bg-green-400',
    up: 'text-green-600 bg-green-50',
    upHover: 'hover:text-green-500 hover:bg-green-50',
    paywall: 'from-green-950 to-green-900 border-green-800/50',
    paywallText: 'text-green-200',
    paywallFoot: 'text-green-400',
  },
  blue: {
    user: 'bg-navy-700 text-white',
    dot: 'bg-navy-400',
    up: 'text-navy-700 bg-navy-50',
    upHover: 'hover:text-brand-700 hover:bg-navy-700/[0.06]',
    paywall: 'from-navy-900 to-navy-900 border-navy-700/50',
    paywallText: 'text-white/75',
    paywallFoot: 'text-brand-500',
  },
  // Charte du logo (tuteur de l'Académie) : élève en bleu marine, SIMBA « à plat » sans bulle
  brand: {
    user: 'bg-navy-700 text-white',
    dot: 'bg-brand-500',
    up: 'text-navy-700 bg-navy-50',
    upHover: 'hover:text-navy-700 hover:bg-navy-50',
    paywall: 'from-navy-800 to-navy-900 border-navy-700',
    paywallText: 'text-navy-100',
    paywallFoot: 'text-navy-300',
  },
  indigo: {
    user: 'bg-navy-700 text-white',
    dot: 'bg-navy-400',
    up: 'text-navy-700 bg-navy-50',
    upHover: 'hover:text-brand-700 hover:bg-navy-700/[0.06]',
    paywall: 'from-navy-900 to-navy-900 border-navy-700/50',
    paywallText: 'text-white/75',
    paywallFoot: 'text-brand-500',
  },
} as const;

export type SimbaAccent = keyof typeof ACCENTS;

// Markdown complet (GFM : tableaux, listes, gras…) adapté à une bulle de chat étroite
const MARKDOWN_COMPONENTS = {
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="overflow-x-auto my-2 -mx-1">
      <table className="min-w-full text-xs border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }: { children?: React.ReactNode }) => (
    <th className="border-b border-slate-200 bg-slate-50 px-2 py-1 text-left font-semibold whitespace-nowrap">{children}</th>
  ),
  td: ({ children }: { children?: React.ReactNode }) => (
    <td className="border-b border-slate-100 px-2 py-1 align-top">{children}</td>
  ),
  a: ({ children, href }: { children?: React.ReactNode; href?: string }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{children}</a>
  ),
};

// remark-gfm (autolien des emails) construit une regex avec lookbehind à chaque parse :
// Safari < 16.4 (iPhone bloqués en iOS 15) jette une SyntaxError en plein rendu.
// Sans GFM, on perd seulement tableaux/barré/autoliens — le reste du markdown s'affiche.
const SUPPORTS_LOOKBEHIND = (() => {
  try { new RegExp('(?<=a)b'); return true; } catch { return false; }
})();
const REMARK_PLUGINS = SUPPORTS_LOOKBEHIND ? [remarkGfm] : [];

/**
 * Le modèle glisse parfois « <br> » dans une cellule de tableau ; le markdown n'interprète pas le
 * HTML (sécurité), la balise s'afficherait donc en clair. Remplacée par un séparateur lisible.
 */
const tidyModelHtml = (text: string) => text.replace(/<br\s*\/?>/gi, ' · ');

export function SimbaMarkdown({ text: rawText, brand = false }: { text: string; brand?: boolean }) {
  const text = tidyModelHtml(rawText);
  const tone = brand
    ? 'text-[15px] leading-relaxed text-slate-700 prose-strong:text-navy-700 prose-headings:text-navy-700 prose-a:text-brand-700 prose-li:marker:text-brand-500'
    : 'text-slate-700';
  return (
    <div className={`prose prose-sm max-w-none prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-headings:mt-3 prose-headings:mb-1.5 prose-headings:text-sm ${tone}`}>
      {/* key={text} : la boundary retente le markdown à chaque nouveau morceau du flux */}
      <SilentErrorBoundary key={text} name="SimbaMarkdown" fallback={<p className="whitespace-pre-wrap">{text}</p>}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS as any}>
          {text}
        </ReactMarkdown>
      </SilentErrorBoundary>
    </div>
  );
}

interface SimbaMessageListProps {
  messages: SimbaUIMessage[];
  accent: SimbaAccent;
  status: string | null;
  onRate: (id: string, rating: 'up' | 'down') => void;
  /** « analyser », « apprendre »… pour la carte de quota */
  paywallVerb: string;
  thinkingLabel?: string;
}

export default function SimbaMessageList({ messages, accent, status, onRate, paywallVerb, thinkingLabel = 'SIMBA réfléchit...' }: SimbaMessageListProps) {
  const a = ACCENTS[accent];

  return (
    <>
      {messages.map((msg) => (
        <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
          {msg.paywallHit ? (
            <div className={`w-full max-w-[92%] bg-gradient-to-br rounded-2xl p-4 shadow-lg border ${a.paywall}`}>
              <div className="flex items-center gap-2 mb-3">
                <div className="bg-yellow-400/20 p-1.5 rounded-lg">
                  <Lock className="w-4 h-4 text-yellow-400" />
                </div>
                <span className="text-white font-semibold text-sm">Quota journalier atteint</span>
              </div>
              <p className={`${a.paywallText} text-xs leading-relaxed mb-3`}>
                Tu as utilisé tes <strong className="text-white">4 questions gratuites</strong> aujourd'hui.<br />
                Pour continuer à {paywallVerb} avec SIMBA sans limite, passe à la formule <strong className="text-yellow-400">Premium</strong>.
              </p>
              <a
                href="/subscriptions"
                className="flex items-center justify-center gap-2 w-full bg-slate-50 text-slate-900 font-bold text-xs py-2.5 rounded-xl transition-all shadow-sm"
              >
                <Zap className="w-3.5 h-3.5" />
                Passer à Premium
              </a>
              <p className={`${a.paywallFoot} text-[10px] text-center mt-2`}>↻ Tes questions gratuites se réinitialisent demain</p>
            </div>
          ) : msg.role === 'user' ? (
            <div className={`max-w-[88%] p-3 rounded-2xl rounded-br-sm text-sm leading-relaxed shadow-sm whitespace-pre-wrap ${a.user}`}>
              {msg.text}
            </div>
          ) : accent === 'brand' && msg.role === 'assistant' ? (
            // SIMBA (Académie) : avatar + texte posé, sans bulle
            <div className="flex items-start gap-2.5 max-w-full">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-700 text-[11px] font-black tracking-tight text-white" aria-hidden="true">S</span>
              <div className="min-w-0 flex-1 pt-0.5">
                {msg.streaming && !msg.text ? (
                  <div className="flex gap-1 items-center h-6">
                    <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${a.dot}`} />
                    <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${a.dot}`} style={{ animationDelay: '0.1s' }} />
                    <span className={`w-1.5 h-1.5 rounded-full animate-bounce ${a.dot}`} style={{ animationDelay: '0.2s' }} />
                    <span className="ml-1.5 text-xs text-slate-500">{status ?? thinkingLabel}</span>
                  </div>
                ) : (
                  <>
                    <SimbaMarkdown text={msg.text} brand />
                    {msg.streaming && <span className={`inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse ${a.dot}`} />}
                  </>
                )}
              </div>
            </div>
          ) : msg.streaming && !msg.text ? (
            // En attente du premier mot : statut de l'outil en cours ou indicateur de réflexion
            <div className="bg-white border border-slate-100 p-3 rounded-2xl rounded-bl-sm shadow-sm">
              <div className="flex gap-1 items-center">
                <span className={`w-2 h-2 rounded-full animate-bounce ${a.dot}`} />
                <span className={`w-2 h-2 rounded-full animate-bounce ${a.dot}`} style={{ animationDelay: '0.1s' }} />
                <span className={`w-2 h-2 rounded-full animate-bounce ${a.dot}`} style={{ animationDelay: '0.2s' }} />
                <span className="ml-1 text-xs text-slate-400">{status ?? thinkingLabel}</span>
              </div>
            </div>
          ) : (
            <div className="max-w-[92%] p-3 rounded-2xl rounded-bl-sm text-sm leading-relaxed shadow-sm bg-white border border-slate-100">
              <SimbaMarkdown text={msg.text} />
              {msg.streaming && <span className={`inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse ${a.dot}`} />}
            </div>
          )}

          {msg.role === 'assistant' && msg.id !== 'welcome' && !msg.paywallHit && !msg.streaming && msg.messageId && (
            <div className={`flex gap-1 mt-1 ${accent === 'brand' ? 'ml-9' : 'ml-1'}`}>
              <button
                onClick={() => onRate(msg.id, 'up')}
                title="Réponse utile"
                aria-label="Réponse utile"
                aria-pressed={msg.rating === 'up'}
                className={`p-1 rounded-full transition-colors ${msg.rating === 'up' ? a.up : `text-slate-300 ${a.upHover}`}`}
              >
                <ThumbsUp className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onRate(msg.id, 'down')}
                title="Réponse insuffisante"
                aria-label="Réponse insuffisante"
                aria-pressed={msg.rating === 'down'}
                className={`p-1 rounded-full transition-colors ${msg.rating === 'down' ? 'text-red-500 bg-red-50' : 'text-slate-300 hover:text-red-400 hover:bg-red-50'}`}
              >
                <ThumbsDown className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}
