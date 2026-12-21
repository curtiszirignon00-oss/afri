import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Loader2, Lock, Calculator, Info } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { AUTO_PROFILE_LABELS } from '../lib/valuation';
import { fetchPublishedSheet } from '../services/valuationApi';
import AutoValuationSheet from '../components/valuation/AutoValuationSheet';
import { useValuationSummary } from '../components/valuation/ValuationVerdict';
import InfoTip from '../components/ui/InfoTip';

/**
 * Feuille de valorisation d'un titre, pour les abonnés : /stock/:symbol/valorisation/feuille.
 * On y arrive en cliquant une ligne de valorisation du score de confiance. Elle
 * montre le dernier calcul publié — celui dont le score tire ses notes.
 */
export default function ValuationSheetPage() {
  const { symbol = '' } = useParams<{ symbol: string }>();
  const ticker = symbol.toUpperCase();
  const { userProfile } = useAuth();
  const { data: summary, isLoading: checking } = useValuationSummary(ticker);
  const allowed = Boolean(summary && summary.access !== 'verdict');

  const { data: sheet, isLoading, error } = useQuery({
    queryKey: ['valuation-sheet', ticker],
    queryFn: () => fetchPublishedSheet(ticker),
    enabled: allowed && Boolean(ticker),
    retry: false
  });

  const back = (
    <Link to={`/stock/${ticker}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-navy-700">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Retour à {ticker}
    </Link>
  );

  if (checking) {
    return <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Chargement"><Loader2 className="h-6 w-6 animate-spin text-brand-500" /></div>;
  }

  if (!allowed) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-navy-700">
          <Lock className="h-6 w-6 text-brand-400" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-navy-700">Feuille de valorisation {ticker}</h1>
        <p className="mt-2 text-slate-600">
          Le détail du calcul — estimation de l'exercice, hypothèses, DCF, DDM et synthèse — est réservé aux abonnés.
          La note de valorisation reste visible dans le score de confiance.
        </p>
        <Link
          to={userProfile ? '/subscriptions' : '/login'}
          className="mt-6 inline-flex h-11 items-center rounded-lg bg-brand-500 px-5 font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white"
        >
          {userProfile ? 'Voir les abonnements' : 'Se connecter'}
        </Link>
        <div className="mt-6">{back}</div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Chargement">
        <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
      </div>
    );
  }

  if (error || !sheet) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-slate-600">La feuille de valorisation de {ticker} n'a pas pu être chargée.</p>
        <div className="mt-6">{back}</div>
      </div>
    );
  }

  const v = sheet.run?.valuation ?? null;

  return (
    <div className="min-h-screen bg-white">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        {back}

        <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700">
              <span className="h-0.5 w-6 bg-brand-500" aria-hidden="true" />
              Feuille de valorisation · scénario de base
              <InfoTip label="Qu'est-ce qu'une feuille de valorisation ?">
                Le détail du calcul qui estime ce que vaut une action : on part des comptes publiés, on projette les
                prochaines années, puis on applique plusieurs méthodes (DCF, DDM, multiples) dont la moyenne donne la valeur de synthèse.
              </InfoTip>
            </p>
            <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight text-navy-700 sm:text-3xl">
              {ticker} — {sheet.stock.companyName}
            </h1>
            {v && sheet.run && (
              <p className="mt-1 text-sm text-slate-500">
                {AUTO_PROFILE_LABELS[v.profile]} · dernier exercice {v.lastFiscalYear} · exercice {v.currentYear} estimé
                sur : {v.basisLabel} · calcul du {new Date(sheet.run.computedAt).toLocaleDateString('fr-FR')}
              </p>
            )}
          </div>
          <Link
            to={`/stock/${ticker}/valorisation`}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-navy-700/15 px-4 text-sm font-semibold text-navy-700 transition-colors hover:border-brand-500"
          >
            <Calculator className="h-4 w-4 text-brand-600" aria-hidden="true" /> Tester mes hypothèses
          </Link>
        </header>

        <p className="mt-5 flex items-start gap-2 text-xs text-slate-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
          Analyse pédagogique et méthodologique. Les valeurs sont le résultat mécanique d'hypothèses déduites des comptes
          publiés, toutes détaillées ci-dessous ; elles ne constituent ni un cours cible ni une recommandation d'investissement.
          Survolez les <Info className="inline h-3 w-3" aria-label="icônes d'information" /> pour comprendre chaque notion.
        </p>

        <div className="mt-6">
          {v ? (
            <AutoValuationSheet valuation={v} price={sheet.stock.currentPrice} context={sheet.context} marketMedians={sheet.marketMedians} />
          ) : (
            <p className="border-y border-navy-700/10 py-10 text-center text-slate-600">
              Ce titre n'a pas encore de valorisation publiée.
            </p>
          )}
        </div>

        <div className="mt-10 border-t border-navy-700/10 pt-6 text-center">
          <p className="text-sm text-slate-600">Envie de tester vos propres hypothèses et les scénarios pessimiste et optimiste ?</p>
          <Link
            to={`/stock/${ticker}/valorisation`}
            className="mt-3 inline-flex h-11 items-center gap-2 rounded-lg bg-brand-500 px-5 font-bold text-navy-900 transition-colors hover:bg-brand-600 hover:text-white"
          >
            Ouvrir la valorisation interactive <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  );
}
