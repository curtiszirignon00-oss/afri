// Verdict de valorisation d'un titre (toutes formules) : sous-évaluée, proche, surévaluée.
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { fetchValuationSummary, VERDICT_LABEL, VERDICT_STYLE } from '../../services/valuationApi';
import { useAuth } from '../../contexts/AuthContext';
import { LockedAction } from '../plan/PlanLock';
import { formatPerShare, formatUpside } from './ValuationFormat';

const RELIABILITY = { HAUTE: 'haute', MOYENNE: 'moyenne', FAIBLE: 'faible' } as const;

export function useValuationSummary(symbol: string) {
  const { userProfile } = useAuth();
  return useQuery({
    queryKey: ['valuation-summary', symbol, userProfile?.id],
    queryFn: () => fetchValuationSummary(symbol),
    enabled: Boolean(symbol), staleTime: 10 * 60_000, retry: false
  });
}

export default function ValuationVerdict({ symbol }: { symbol: string }) {
  const { data } = useValuationSummary(symbol);
  if (!data) return null;
  if (!data.available || !data.verdict) {
    return <p className="rounded-xl border border-navy-700/10 px-4 py-3 text-sm text-slate-600">Valorisation : les comptes publiés ne suffisent pas pour estimer la valeur de ce titre.</p>;
  }
  const open = data.access !== 'verdict';
  const up = formatUpside(data.upside);
  const action = 'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-navy-700/15 bg-white px-3.5 py-2 text-sm font-semibold text-navy-700 transition-colors hover:border-brand-500';
  return (
    <section aria-label="Valorisation" className="flex flex-col gap-3 rounded-xl border border-navy-700/10 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-sm font-bold text-navy-900">Valorisation</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${VERDICT_STYLE[data.verdict]}`}>{VERDICT_LABEL[data.verdict]}</span>
          {open && (
            <span className="tabular-nums text-slate-600">
              valeur estimée <b className="text-navy-700">{formatPerShare(data.value)}</b>, soit <b className={up.className}>{up.text}</b> face au cours
            </span>
          )}
        </p>
        <p className="mt-1.5 text-xs text-slate-500">
          Résultat mécanique d’un modèle{data.reliability ? `, fiabilité ${RELIABILITY[data.reliability]}` : ''}. Ni cours cible, ni conseil d’achat ou de vente.
        </p>
      </div>
      {open ? (
        <Link to={`/stock/${symbol}/valorisation`} className={action}>Voir les 3 scénarios <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      ) : (
        <LockedAction feature="valuation.scenarios" requiredPlan="investisseur" className={action}
          message="Voyez la valeur estimée du titre dans trois scénarios (pessimiste, de base, optimiste) et les hypothèses derrière chaque chiffre.">
          Voir les 3 scénarios
        </LockedAction>
      )}
    </section>
  );
}
