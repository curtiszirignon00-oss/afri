import { useState, useEffect, useRef } from 'react';
import { Building2, Globe, MapPin, User, Users, Calendar, Sparkles, Loader2, MessageCircle, ThumbsUp, ThumbsDown, TrendingUp } from 'lucide-react';
import { SimbaMarkdown } from '../simba/SimbaMessageList';
import { Stock } from '../../types';
import { StockAnalystChat } from './StockAnalystChat';
import { getSIMBAStockAnalysis, sendAnalystFeedback } from '../../services/geminiService';
import { useStock52Week, useShareholders, useStockFundamentals, useStockHistory } from '../../hooks/useStockDetails';
import { ShareholdersPieChart } from './ShareholdersPieChart';

type CompanyInfo = {
  stock_ticker: string;
  description?: string | null;
  website?: string | null;
  employees?: number | null;
  founded_year?: number | null;
  headquarters?: string | null;
  ceo?: string | null;
  industry?: string | null;
  indices?: string[];
};

type StockOverviewProps = {
  stock: Stock;
  companyInfo?: CompanyInfo | null;
};

export default function StockOverview({ stock, companyInfo }: StockOverviewProps) {
  const { data: weekData } = useStock52Week(stock.symbol);
  const { data: shareholders } = useShareholders(stock.symbol);
  const hasShareholders = !!shareholders && shareholders.length > 0;

  // Capitalisation en FCFA = cours × nombre de titres. `stock.market_cap` n'est pas
  // fiable (anciens capitaux échangés) : à défaut de nombre de titres, on se replie
  // sur la capitalisation des fondamentaux (FCFA, recalculée chaque soir).
  const { data: fundamentals } = useStockFundamentals(stock.symbol);
  const shares = fundamentals?.shares_outstanding ?? stock.shares_outstanding;
  const marketCap: number | null =
    stock.current_price > 0 && shares && shares > 0
      ? stock.current_price * shares
      : fundamentals?.market_cap && fundamentals.market_cap > 0
        ? (fundamentals.market_cap < 1e9 ? fundamentals.market_cap * 1e6 : fundamentals.market_cap)
        : null;

  // Cours d'ouverture = ouverture de la dernière séance cotée (fixing de 09h45 GMT).
  // La bougie du jour porte l'ouverture officielle dès que la source publie la séance
  // (vers 10h15) ; avant, c'est encore la séance précédente, d'où la date affichée.
  const { data: recentHistory } = useStockHistory(stock.symbol, '1D');
  const lastSession = (() => {
    const bars = (recentHistory?.data ?? []).filter(b => {
      const dow = new Date(b.date.slice(0, 10) + 'T12:00:00Z').getUTCDay();
      return dow !== 0 && dow !== 6 && b.open > 0;
    });
    const bar = bars[bars.length - 1];
    if (!bar) return null;
    const day = bar.date.slice(0, 10);
    const isToday = day === new Date().toISOString().slice(0, 10);
    const label = isToday
      ? "aujourd'hui"
      : new Date(day + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return { open: bar.open, label };
  })();

  const [aiAnalysis, setAiAnalysis] = useState<string>('');
  const [aiGeneratedAt, setAiGeneratedAt] = useState<string | undefined>();
  const [isLoadingAI, setIsLoadingAI] = useState(false);
  const analysisRequestId = useRef(0);
  const [showChat, setShowChat] = useState(false);
  const [analysisRating, setAnalysisRating] = useState<'up' | 'down' | null>(null);
  const analysisMessageId = useRef<string>(`analysis-${stock.symbol}-${Date.now()}`);

  const fetchSIMBAAnalysis = async () => {
    // Chaque requête a un id : la réponse d'un titre précédent est ignorée
    const requestId = ++analysisRequestId.current;
    setAiAnalysis('');
    setAiGeneratedAt(undefined);
    setIsLoadingAI(true);
    const { text, generatedAt } = await getSIMBAStockAnalysis(stock);
    if (requestId !== analysisRequestId.current) return;
    setAiAnalysis(text);
    setAiGeneratedAt(generatedAt);
    setIsLoadingAI(false);
  };

  useEffect(() => {
    fetchSIMBAAnalysis();
    setAnalysisRating(null);
    analysisMessageId.current = `analysis-${stock.symbol}-${Date.now()}`;
  }, [stock.symbol]);

  const rateAnalysis = (rating: 'up' | 'down') => {
    const newRating = analysisRating === rating ? null : rating;
    setAnalysisRating(newRating);
    if (newRating) {
      sendAnalystFeedback(
        analysisMessageId.current,
        newRating === 'up' ? 'positive' : 'negative',
        'market-analysis',
      );
    }
  };
  const formatNumber = (num: number) => new Intl.NumberFormat('fr-FR').format(num);

  const formatCurrency = (num: number | null) => {
    if (!num) return 'N/A';
    const nf = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: v >= 100 ? 0 : 1 }).format(v);
    if (num >= 1_000_000_000) return `${nf(num / 1_000_000_000)} Mds FCFA`;
    if (num >= 1_000_000) return `${nf(num / 1_000_000)} M FCFA`;
    return `${formatNumber(num)} FCFA`;
  };

  return (
    <div className="space-y-8 py-8">
      {/* AI Analysis Card — SIMBA */}
      <section>
        <div className="border-l-4 border-brand-500 pl-5 py-1 relative">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles className="text-navy-700" size={20} />
            <h3 className="text-lg font-bold text-navy-900">Analyse par SIMBA</h3>
            <SimbaFreeBadge />
            {aiGeneratedAt && !isLoadingAI && (
              <span className="ml-auto text-xs text-slate-400">
                Mise à jour le {new Date(aiGeneratedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>

          {/* Chargement */}
          {isLoadingAI && (
            <div className="flex flex-col items-center justify-center py-10 gap-3 text-slate-500">
              <Loader2 className="w-8 h-8 animate-spin text-navy-600" />
              <p className="text-sm">SIMBA analyse l'action...</p>
            </div>
          )}

          {/* Analyse disponible */}
          {!isLoadingAI && aiAnalysis && (
            <div className="prose prose-sm max-w-none text-slate-700">
              <SimbaMarkdown text={aiAnalysis} />

              {/* Actions : feedback + chat */}
              <div className="flex items-center gap-3 mt-4 pt-3 border-t border-slate-100 not-prose">
                <span className="text-xs text-slate-400">Cette analyse vous a aidé ?</span>
                <button
                  onClick={() => rateAnalysis('up')}
                  title="Analyse utile"
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-sm transition-colors ${
                    analysisRating === 'up'
                      ? 'bg-navy-50 text-navy-700 font-medium'
                      : 'text-slate-400 hover:text-navy-600 hover:bg-navy-50'
                  }`}
                >
                  <ThumbsUp className="w-4 h-4" />
                  {analysisRating === 'up' && <span>Utile</span>}
                </button>
                <button
                  onClick={() => rateAnalysis('down')}
                  title="Analyse insuffisante"
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-sm transition-colors ${
                    analysisRating === 'down'
                      ? 'bg-red-100 text-red-500 font-medium'
                      : 'text-slate-400 hover:text-red-400 hover:bg-red-50'
                  }`}
                >
                  <ThumbsDown className="w-4 h-4" />
                  {analysisRating === 'down' && <span>À améliorer</span>}
                </button>
                <button
                  onClick={() => setShowChat(true)}
                  className="ml-auto inline-flex items-center gap-2 px-4 py-2 bg-navy-50 text-navy-700 text-sm font-medium rounded-lg hover:bg-navy-50 transition-colors border border-navy-100"
                >
                  <MessageCircle className="w-4 h-4" />
                  Poser une question à SIMBA
                </button>
              </div>
            </div>
          )}

          {/* Bouton d'analyse — visible si pas encore chargé */}
          {!isLoadingAI && !aiAnalysis && (
            <div className="text-center py-6 space-y-3">
              <button
                onClick={fetchSIMBAAnalysis}
                className="inline-flex items-center gap-2 px-6 py-3 bg-navy-700 text-white font-semibold rounded-lg hover:bg-navy-800 transition-colors"
              >
                <Sparkles className="w-5 h-5" />
                Demander à l'Analyste IA
              </button>
              <div className="pt-1">
                <button
                  onClick={() => setShowChat(true)}
                  className="inline-flex items-center gap-2 text-sm text-navy-700 hover:text-navy-700 underline underline-offset-2"
                >
                  <MessageCircle className="w-4 h-4" />
                  Ou poser une question directement à SIMBA
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Chat Analyste SIMBA — accessible à tous */}
        <StockAnalystChat
          stock={stock}
          isOpen={showChat}
          onClose={() => setShowChat(false)}
        />
      </section>

      {/* Informations Clés + Actionnaires côte à côte */}
      <div className={`grid gap-8 ${hasShareholders ? 'lg:grid-cols-2' : ''}`}>
      <section>
        <h3 className="text-xl font-bold text-navy-900 mb-4">Informations Clés</h3>
        <div className={`grid grid-cols-2 gap-4 ${hasShareholders ? '' : 'md:grid-cols-4'}`}>
          <div className="border-l-2 border-navy-700/15 pl-4 py-1">
            <p className="text-sm text-slate-600 mb-1">Prix d'ouverture</p>
            <p className="text-lg font-bold text-navy-900">
              {lastSession ? `${formatNumber(lastSession.open)} FCFA` : 'N/A'}
            </p>
            {lastSession && (
              <p className="text-xs text-slate-500 mt-0.5">Fixing de 09h45 · {lastSession.label}</p>
            )}
          </div>

          <div className="border-l-2 border-navy-700/15 pl-4 py-1">
            <p className="text-sm text-slate-600 mb-1">Prix actuel</p>
            <p className="text-lg font-bold text-navy-900">
              {formatNumber(stock.current_price)} FCFA
            </p>
          </div>

          <div className="border-l-2 border-navy-700/15 pl-4 py-1">
            <p className="text-sm text-slate-600 mb-1">Volume</p>
            <p className="text-lg font-bold text-navy-900">{formatNumber(stock.volume)}</p>
          </div>

          <div className="border-l-2 border-navy-700/15 pl-4 py-1">
            <p className="text-sm text-slate-600 mb-1">Cap. Boursière</p>
            <p className="text-lg font-bold text-navy-900">
              {formatCurrency(marketCap)}
            </p>
          </div>
        </div>
      </section>

      {/* Actionnaires (déplacé depuis Fondamentaux) */}
      {hasShareholders && (
        <section aria-labelledby="shareholders-title">
          <h3 id="shareholders-title" className="text-xl font-bold text-navy-900 mb-4 flex items-center gap-2">
            <Users className="w-5 h-5 text-brand-600" aria-hidden="true" /> Actionnaires
          </h3>
          <ShareholdersPieChart shareholders={shareholders!} />
        </section>
      )}
      </div>

      {/* À propos de l'entreprise */}
      {companyInfo && (
        <section>
          <h3 className="text-xl font-bold text-navy-900 mb-4">À propos de l'entreprise</h3>
          <div className="py-6 border-t border-navy-700/10 space-y-6">
            {/* Description */}
            {(companyInfo.description || stock.description) && (
              <div>
                <p className="text-slate-700 leading-relaxed">
                  {companyInfo.description || stock.description}
                </p>
              </div>
            )}

            {/* Détails de l'entreprise */}
            <div className="grid md:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
              {companyInfo.industry && (
                <div className="flex items-center space-x-3">
                  <Building2 className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Industrie</p>
                    <p className="font-semibold text-navy-900">{companyInfo.industry}</p>
                  </div>
                </div>
              )}

              {stock.sector && (
                <div className="flex items-center space-x-3">
                  <BarChart className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Secteur</p>
                    <p className="font-semibold text-navy-900">{stock.sector}</p>
                  </div>
                </div>
              )}

              {companyInfo.headquarters && (
                <div className="flex items-center space-x-3">
                  <MapPin className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Siège Social</p>
                    <p className="font-semibold text-navy-900">{companyInfo.headquarters}</p>
                  </div>
                </div>
              )}

              {companyInfo.founded_year && (
                <div className="flex items-center space-x-3">
                  <Calendar className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Année de création</p>
                    <p className="font-semibold text-navy-900">{companyInfo.founded_year}</p>
                  </div>
                </div>
              )}

              {companyInfo.ceo && (
                <div className="flex items-center space-x-3">
                  <User className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">PDG</p>
                    <p className="font-semibold text-navy-900">{companyInfo.ceo}</p>
                  </div>
                </div>
              )}

              {companyInfo.employees && (
                <div className="flex items-center space-x-3">
                  <Users className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Employés</p>
                    <p className="font-semibold text-navy-900">
                      {formatNumber(companyInfo.employees)}
                    </p>
                  </div>
                </div>
              )}

              {(companyInfo.website || stock.website_url) && (
                <div className="flex items-center space-x-3">
                  <Globe className="w-5 h-5 text-slate-400" />
                  <div>
                    <p className="text-sm text-slate-600">Site web</p>
                    <a
                      href={companyInfo.website || stock.website_url || '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-navy-700 hover:text-navy-700"
                    >
                      Visiter le site
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Indices de cotation */}
            {companyInfo.indices && companyInfo.indices.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <div className="flex items-center gap-2 mb-3">
                  <TrendingUp className="w-5 h-5 text-slate-400" />
                  <p className="text-sm text-slate-600 font-medium">Indices de cotation</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {companyInfo.indices.map((idx) => {
                    const isBRVM30 = idx === 'BRVM-30';
                    const isPrestige = idx === 'BRVM-Prestige';
                    const isSector = idx.startsWith('BRVM-') && !['BRVM-30', 'BRVM-C', 'BRVM-Prestige', 'BRVM-Principal'].includes(idx);
                    return (
                      <span
                        key={idx}
                        className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${
                          isBRVM30
                            ? 'bg-navy-50 text-navy-800 border border-navy-100'
                            : isPrestige
                            ? 'bg-yellow-100 text-yellow-800 border border-yellow-200'
                            : isSector
                            ? 'bg-green-50 text-green-700 border border-green-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {idx}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Performance */}
      <section>
        <h3 className="text-xl font-bold text-navy-900 mb-4">Performance</h3>
        <div className="py-6 border-t border-navy-700/10">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="text-center">
              <p className="text-sm text-slate-600 mb-1">Variation du jour</p>
              <p className={`text-lg font-bold ${stock.daily_change_percent >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                {stock.daily_change_percent >= 0 ? '+' : ''}
                {stock.daily_change_percent.toFixed(2)}%
              </p>
            </div>

            <div className="text-center">
              <p className="text-sm text-slate-600 mb-1">Volume</p>
              <p className="text-lg font-bold text-navy-900">{formatNumber(stock.volume)}</p>
            </div>

            <div className="text-center">
              <p className="text-sm text-slate-600 mb-1">Plus Haut 52s</p>
              <p className="text-lg font-bold text-navy-900">
                {weekData?.high52w != null ? `${formatNumber(weekData.high52w)} FCFA` : 'N/A'}
              </p>
            </div>

            <div className="text-center">
              <p className="text-sm text-slate-600 mb-1">Plus Bas 52s</p>
              <p className="text-lg font-bold text-navy-900">
                {weekData?.low52w != null ? `${formatNumber(weekData.low52w)} FCFA` : 'N/A'}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

// Import manquant pour le composant BarChart
import { BarChart } from 'lucide-react';
import SimbaFreeBadge from '../SimbaFreeBadge';
