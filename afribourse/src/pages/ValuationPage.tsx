import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowLeft, FileText, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import ValuationPanel from '../components/valuation/ValuationPanel';
import AutoScenariosPanel from '../components/valuation/AutoScenariosPanel';
import { useValuationSummary } from '../components/valuation/ValuationVerdict';
import PlanLock from '../components/plan/PlanLock';
import { VERDICT_LABEL, VERDICT_STYLE } from '../services/valuationApi';

/**
 * Valorisation d'un titre : /stock/:symbol/valorisation. Verdict pour tous, trois scénarios à
 * partir d'Investisseur, hypothèses modifiables en Pro. L'ancien atelier (moteur détaillé) reste
 * ouvert à l'administration avec ?atelier=1.
 */
export default function ValuationPage() {
  const { symbol = '' } = useParams<{ symbol: string }>();
  const [params] = useSearchParams();
  const { userProfile, loading } = useAuth();
  const ticker = symbol.toUpperCase();
  const { data: summary, isLoading } = useValuationSummary(ticker);
  const admin = userProfile?.role === 'admin';
  const workshop = admin && Boolean(params.get('atelier'));

  return (
    <div className="min-h-screen bg-white">
      <Helmet><title>{`Valorisation ${ticker} | AfriBourse`}</title></Helmet>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <Link to={`/stock/${ticker}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-navy-700">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Retour à {ticker}
        </Link>
        <header className="mb-8 mt-4 flex flex-wrap items-end justify-between gap-4 border-b border-navy-700/10 pb-6">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-navy-700 sm:text-3xl">Valorisation de {ticker}</h1>
            {summary?.verdict && (
              <span className={`mt-3 inline-block rounded-full px-3 py-1 text-sm font-bold ${VERDICT_STYLE[summary.verdict]}`}>{VERDICT_LABEL[summary.verdict]}</span>
            )}
          </div>
          {summary && summary.access !== 'verdict' && (
            <div className="flex flex-wrap gap-2">
              <Link to={`/stock/${ticker}/valorisation/feuille`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-navy-700/15 px-4 text-sm font-semibold text-navy-700 hover:border-brand-500">
                <FileText className="h-4 w-4" aria-hidden="true" /> Feuille de calcul
              </Link>
              {admin && (
                <Link to={workshop ? '?' : '?atelier=1'} className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-semibold text-slate-500 hover:text-navy-700">
                  {workshop ? 'Trois scénarios' : 'Atelier détaillé (admin)'}
                </Link>
              )}
            </div>
          )}
        </header>

        {loading || isLoading ? (
          <div className="flex justify-center py-20" role="status" aria-label="Chargement"><Loader2 className="h-6 w-6 animate-spin text-brand-500" /></div>
        ) : !summary ? (
          <p className="py-16 text-center text-slate-600">La valorisation de {ticker} n’a pas pu être chargée. Réessayez dans un instant.</p>
        ) : summary.access === 'verdict' ? (
          <PlanLock feature="valuation.scenarios" requiredPlan="investisseur" title="Voyez la valeur estimée dans trois scénarios">
            Valeur par action pessimiste, de base et optimiste, écart au cours, détail par méthode et hypothèses utilisées.
          </PlanLock>
        ) : workshop ? (
          <ValuationPanel symbol={ticker} />
        ) : (
          <AutoScenariosPanel symbol={ticker} />
        )}
      </div>
    </div>
  );
}
