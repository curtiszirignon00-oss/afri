import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2, MessageCircle, Sparkles, TrendingUp } from 'lucide-react';
import ValuationVerdict, { useValuationSummary } from '../valuation/ValuationVerdict';
import { StockAnalystChat } from './StockAnalystChat';
import { ScoreSimbaPanel } from './GScorePanel';
import { fetchGScore } from '../../services/gscoreApi';
import type { Stock } from '../../types';
import type { OHLCVData } from '../../types/chart.types';
import type { StockFundamental, AnnualFinancial } from '../../services/stockApi';

/**
 * Score de confiance de la fiche titre : le Score SIMBA (validé hors échantillon, nov. 2026),
 * puis l'analyste SIMBA pour le commenter. L'ancien score hybride (technique / fondamental /
 * croissance) a été retiré : son pilier technique n'avait pas de pouvoir prédictif.
 */
interface StockAnalysisProps {
  data?: OHLCVData[];
  fundamentals?: StockFundamental | null;
  annualFinancials?: AnnualFinancial[];
  stock?: Stock | null;
}

const StockAnalysis: React.FC<StockAnalysisProps> = ({ stock }) => {
  const [showChat, setShowChat] = useState(false);
  const [initialQuestion, setInitialQuestion] = useState<string | undefined>();
  const symbol = stock?.symbol ?? '';
  const { data: valuation } = useValuationSummary(symbol);
  const canOpenSheet = Boolean(valuation && valuation.access !== 'verdict');

  const { data, isLoading, error } = useQuery({
    queryKey: ['gscore', symbol],
    queryFn: () => fetchGScore(symbol),
    enabled: Boolean(symbol),
    staleTime: 15 * 60 * 1000,
    retry: false
  });
  const row = data?.available ? data.row : null;
  const valuationLink = symbol ? { to: canOpenSheet ? `/stock/${symbol}/valorisation/feuille` : '/subscriptions', locked: !canOpenSheet } : undefined;

  return (
    <div className="space-y-4">
      {/* En-tête */}
      <div>
        <h3 className="flex items-center gap-2 text-xl font-extrabold text-navy-700">
          <TrendingUp size={20} className="text-brand-600" />
          Score SIMBA
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">Fondamentaux · Valorisation · Derniers résultats · Tendance — validé sur 2019-2026</p>
      </div>

      {isLoading && <div className="flex justify-center py-10" role="status" aria-label="Chargement du Score SIMBA"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
      {error && <p className="py-6 text-sm text-slate-500">Le Score SIMBA n'a pas pu être chargé.</p>}
      {data && <ScoreSimbaPanel data={data} valuationLink={valuationLink} />}
      {symbol && <ValuationVerdict symbol={symbol} />}

      {/* SIMBA — poser une question */}
      {stock && (
        <div className="rounded-xl border border-navy-700/10 bg-gradient-to-br from-navy-50/60 to-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-700"><Sparkles className="h-4 w-4 text-brand-400" /></div>
            <div>
              <p className="text-sm font-semibold text-navy-900">Poser une question à SIMBA</p>
              <p className="text-[11px] text-slate-500">Notre analyste IA connaît ce score et les données de {stock.company_name}</p>
            </div>
          </div>
          {!showChat && (
            <div>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {[
                  row ? `Pourquoi ${stock.symbol} a ${row.note}/100 au Score SIMBA ?` : 'Comment fonctionne le Score SIMBA ?',
                  'Quelle composante tire la note vers le bas ?',
                  'Ce titre est-il bien valorisé en ce moment ?',
                  'Quels risques surveiller sur cette action ?'
                ].map((q) => (
                  <button key={q} onClick={() => { setInitialQuestion(q); setShowChat(true); }}
                    className="rounded-full border border-navy-100 bg-white px-2.5 py-1 text-[11px] text-navy-700 transition-colors hover:border-navy-200 hover:bg-navy-50">
                    {q}
                  </button>
                ))}
              </div>
              <button onClick={() => { setInitialQuestion(undefined); setShowChat(true); }}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-navy-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-navy-800">
                <MessageCircle size={15} /> Discuter avec SIMBA
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2 rounded-r-lg border-l-4 border-brand-500 bg-brand-50/50 p-3 text-xs text-brand-800">
        <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
        <p>Le Score SIMBA aide à trier et à comparer les titres ; il ne remplace ni votre analyse ni un conseil personnalisé.</p>
      </div>

      {stock && (
        <StockAnalystChat
          stock={stock}
          isOpen={showChat}
          onClose={() => { setShowChat(false); setInitialQuestion(undefined); }}
          initialQuestion={initialQuestion}
        />
      )}
    </div>
  );
};

export default StockAnalysis;
