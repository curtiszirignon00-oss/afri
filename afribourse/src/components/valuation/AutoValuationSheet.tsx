import { useMemo, type ComponentType, type ReactNode } from 'react';
import {
  CalendarClock, SlidersHorizontal, Percent, LineChart, Banknote, Coins, Scale, Target, Info, AlertTriangle,
} from 'lucide-react';
import { relativeScores, type AutoEstimate, type AutoValuation, type MarketMedians } from '../../lib/valuation';
import {
  formatMillions,
  formatNumber,
  formatPercent,
  formatPerShare,
  formatUpside,
} from './ValuationFormat';
import InfoTip from '../ui/InfoTip';
import { SECTION_HELP, explainTerm } from './valuationGlossary';

// Feuille de calcul d'une valorisation automatique : tout le chemin qui mène des
// comptes publiés à la valeur de synthèse. Partagée par l'administration (calcul en
// direct, avec la grille de saisie) et par les abonnés (dernier calcul publié).
// Mise en page de la charte : sections ouvertes séparées par des filets, titres bleu marine,
// explications au survol (ⓘ) sur chaque grand titre et sur les termes techniques.

type IconType = ComponentType<{ className?: string }>;

export function Section({
  title, hint, help, icon: Icon = Info, children,
}: { title: string; hint?: string; help?: string; icon?: IconType; children: ReactNode }) {
  return (
    <section className="border-t border-navy-700/10 pt-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-700" aria-hidden="true">
          <Icon className="h-[18px] w-[18px] text-brand-400" />
        </span>
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-lg font-extrabold text-navy-700">
            {title}
            {help && <InfoTip label={`Qu'est-ce que : ${title} ?`}>{help}</InfoTip>}
          </h2>
          {hint && <p className="mt-0.5 text-sm text-slate-500">{hint}</p>}
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">{children}</div>
    </section>
  );
}

/** Libellé de ligne avec son explication au survol quand le terme est connu */
function Term({ label }: { label: string }) {
  const help = explainTerm(label);
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      {help && <InfoTip label={`Qu'est-ce que : ${label} ?`}>{help}</InfoTip>}
    </span>
  );
}

function Rows({ rows }: { rows: [string, ReactNode, ReactNode?][] }) {
  return (
    <table className="min-w-full text-sm">
      {/* Largeurs fixes : une longue justification ne doit pas écraser la colonne des libellés */}
      <colgroup>
        <col className="w-[15rem] sm:w-[18rem]" />
        <col className="w-[8rem]" />
        <col />
      </colgroup>
      <tbody className="divide-y divide-navy-700/[0.07]">
        {rows.map(([label, value, basis]) => (
          <tr key={label}>
            <td className="py-2.5 pr-4 text-slate-700"><Term label={label} /></td>
            <td className="whitespace-nowrap py-2.5 pr-4 text-right font-semibold tabular-nums text-navy-700">{value}</td>
            <td className="py-2.5 text-xs text-slate-500">{basis}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const th = 'whitespace-nowrap border-b border-navy-700/15 px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-slate-500';
/** En-tête aligné à gauche (ne pas combiner `th` et `text-left` : les deux classes se contrediraient) */
export const thLeft = th.replace('text-right', 'text-left');
export const td = 'whitespace-nowrap px-3 py-2 text-right tabular-nums text-navy-900';
export const tdLabel = 'whitespace-nowrap px-3 py-2 text-left text-slate-700';

function EstimateRow({ label, estimate }: { label: string; estimate: AutoEstimate }) {
  const period = estimate.lastPeriod ? { T1: 'T1', S1: 'S1', M9: '9M' }[estimate.lastPeriod] : null;
  return (
    <tr>
      <td className={tdLabel}><Term label={label} /></td>
      <td className={td}>{period ? `${period} : ${formatMillions(estimate.lastValue)}` : '—'}</td>
      <td className={td}>{estimate.coefficient !== null ? formatPercent(estimate.coefficient, 1) : '—'}</td>
      <td className={td}>{estimate.sampleYears.length ? estimate.sampleYears.join(', ') : '—'}</td>
      <td className={`${td} font-bold text-navy-700`}>{formatMillions(estimate.retained)}</td>
      <td className="px-3 py-2 text-left text-xs text-slate-500">
        {estimate.source === 'INTERIM' ? estimate.explanation : `${estimate.explanation} → ${estimate.fallbackBasis}`}
      </td>
    </tr>
  );
}

/** Message d'information ou d'alerte, dans les couleurs de la charte */
function Notice({ tone, children }: { tone: 'info' | 'warning' | 'error'; children: ReactNode }) {
  const styles = {
    info: 'border-navy-700/10 bg-navy-50/60 text-navy-700',
    warning: 'border-brand-200 bg-brand-50 text-brand-800',
    error: 'border-red-200 bg-red-50 text-red-800',
  }[tone];
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return (
    <p className={`flex items-start gap-2 rounded-lg border px-4 py-2.5 text-sm ${styles}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export type AutoSheetContext = { damodaranSector: string; premiumCountry: string | null; notes: string[] };

export default function AutoValuationSheet({
  valuation,
  price,
  context,
  marketMedians,
  interimSection
}: {
  valuation: AutoValuation;
  /** Potentiels médians du marché : les notes du score sont relatives à eux. */
  marketMedians: MarketMedians | null;
  /** Cours du jour : le potentiel et les notes sont recalculés dessus. */
  price: number | null;
  context: AutoSheetContext;
  /** Grille de saisie des publications intermédiaires (administration seulement). */
  interimSection?: ReactNode;
}) {
  const v = useMemo<AutoValuation>(() => {
    const p = price && price > 0 ? price : valuation.price;
    const weighted = valuation.values.weighted;
    return { ...valuation, price: p, upside: weighted !== null && p ? weighted / p - 1 : null };
  }, [valuation, price]);
  const upside = formatUpside(v.upside);
  const isCorporate = v.profile === 'CORPORATE';
  const rel = relativeScores(v.values, v.price, marketMedians);
  const notes: [string, number | null][] = [
    ['DCF', rel.dcf],
    ['DDM', rel.ddm],
    ['Multiples', rel.multiples]
  ];
  const methodNote = (method: string): number | null =>
    method === 'DCF' ? rel.dcf : method.startsWith('DDM') ? rel.ddm : method === 'PER' || method === 'PBR' ? rel.multiples : null;
  const reliability = v.reliability.level.charAt(0) + v.reliability.level.slice(1).toLowerCase();
  const upsideColor = v.upside === null ? 'text-slate-400' : v.upside >= 0 ? 'text-green-700' : 'text-red-600';

  return (
    <div className="space-y-8">
      {/* Résultat : chiffres clés, sans cadre, séparés par des filets */}
      <dl className="grid grid-cols-2 gap-y-4 border-y border-navy-700/10 py-4 md:grid-cols-5 md:divide-x md:divide-navy-700/10">
        {([
          ['Valeur de synthèse', formatPerShare(v.values.weighted), 'text-navy-700'],
          ['Cours', formatPerShare(v.price), 'text-navy-700'],
          ['Potentiel', upside.text, upsideColor],
          ['Notes du score', notes.map(([l, n]) => `${l} ${n ?? '—'}`).join(' · '), 'text-navy-700 text-base sm:text-lg'],
          ['Fiabilité', reliability, 'text-navy-700'],
        ] as const).map(([label, value, cls]) => (
          <div key={label} className="px-0 md:px-4 first:md:pl-0">
            <dt className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {label}
              {explainTerm(label) && <InfoTip label={`Qu'est-ce que : ${label} ?`}>{explainTerm(label)}</InfoTip>}
            </dt>
            <dd className={`mt-1 text-2xl font-extrabold tabular-nums ${cls}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {(v.reliability.reasons.length > 0 || context.notes.length > 0 || v.warnings.length > 0) && (
        <div className="space-y-2">
          {v.reliability.reasons.length > 0 && <Notice tone="info">Fiabilité : {v.reliability.reasons.join(' ; ')}.</Notice>}
          {context.notes.map((n) => <Notice key={n} tone="info">{n}</Notice>)}
          {v.warnings.map((w) => <Notice key={w.code + w.message} tone={w.severity}>{w.message}</Notice>)}
        </div>
      )}

      {interimSection}

      <Section
        icon={CalendarClock}
        title={`Estimation de l'exercice ${v.currentYear}`}
        help={SECTION_HELP.estimate}
        hint="Neuf mois connus : on ajoute le 4e trimestre médian. Semestre ou 1er trimestre : on divise par sa part médiane dans l'exercice. Sinon : tendance et marges médianes."
      >
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              <th className={thLeft}>Agrégat</th>
              <th className={th}>Dernière publication</th>
              <th className={th}>Coefficient médian</th>
              <th className={th}>Exercices utilisés</th>
              <th className={th}>{v.currentYear} retenu</th>
              <th className={thLeft}>Règle appliquée</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700/[0.07]">
            <EstimateRow label={v.profile === 'FINANCIAL' ? 'Produit net bancaire' : "Chiffre d'affaires"} estimate={v.estimates.revenue} />
            {v.estimates.operatingIncome && <EstimateRow label="Résultat d'exploitation" estimate={v.estimates.operatingIncome} />}
            <EstimateRow label="Résultat net" estimate={v.estimates.netIncome} />
          </tbody>
        </table>
      </Section>

      <Section icon={SlidersHorizontal} title="Hypothèses de projection" help={SECTION_HELP.assumptions} hint="Chaque hypothèse est déduite des comptes : la colonne de droite dit comment.">
        <Rows
          rows={v.trace.map((t) => [
            t.label,
            t.value === null ? '—' : t.unit === 'pct' ? formatPercent(t.value, 1) : formatMillions(t.value),
            t.basis
          ])}
        />
      </Section>

      <Section
        icon={Percent}
        title="Coût du capital"
        help={SECTION_HELP.capital}
        hint={`Fiche sectorielle : ${context.damodaranSector}${context.premiumCountry ? ` · prime pays : ${context.premiumCountry}` : ''}`}
      >
        <Rows
          rows={[
            ['Taux sans risque', formatPercent(v.capital.riskFreeRate)],
            ['Prime de risque du marché', formatPercent(v.capital.erp)],
            ['Prime de risque pays', formatPercent(v.capital.crp)],
            ...(v.capital.betaUnlevered !== null ? [['Bêta désendetté', formatNumber(v.capital.betaUnlevered, 3)] as [string, ReactNode]] : []),
            ['Bêta retenu', formatNumber(v.capital.betaLevered, 3), v.capital.betaBasis],
            ['Coût des fonds propres', formatPercent(v.capital.costOfEquity), 'taux sans risque + bêta × (prime de marché + prime pays)'],
            ...(isCorporate
              ? ([
                  ['Endettement retenu', formatPercent(v.capital.gearing, 1), v.capital.gearingBasis],
                  ['Coût de la dette avant impôt', formatPercent(v.capital.costOfDebtPreTax), v.capital.costOfDebtBasis],
                  ['Impôt sur les sociétés', formatPercent(v.capital.taxRate, 1)],
                  ['Coût moyen pondéré du capital', formatPercent(v.capital.wacc)]
                ] as [string, ReactNode, ReactNode?][])
              : []),
            ['Croissance à l\'infini', formatPercent(v.params.gTerminal, 1)]
          ]}
        />
      </Section>

      <Section icon={LineChart} title="Historique et projection" help={SECTION_HELP.projection} hint="Montants en millions de FCFA ; bénéfice et dividende par action en FCFA. Les colonnes teintées sont projetées.">
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              <th className={`${thLeft} sticky left-0 z-[1] bg-white`}>Poste</th>
              {v.history.filter((h) => !h.estimated).slice(-6).map((h) => (
                <th key={h.year} className={th}>{h.year}</th>
              ))}
              {v.projection.map((p) => (
                <th key={p.year} className={`${th} bg-brand-50 text-brand-800`}>{p.year} P</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700/[0.07]">
            {(() => {
              const hist = v.history.filter((h) => !h.estimated).slice(-6);
              const line = (
                label: string,
                past: (h: (typeof hist)[number]) => string,
                future: (p: (typeof v.projection)[number]) => string
              ) => (
                <tr key={label}>
                  <td className={`${tdLabel} sticky left-0 z-[1] bg-white`}><Term label={label} /></td>
                  {hist.map((h) => <td key={h.year} className={td}>{past(h)}</td>)}
                  {v.projection.map((p) => <td key={p.year} className={`${td} bg-brand-50/60`}>{future(p)}</td>)}
                </tr>
              );
              return [
                line(v.profile === 'FINANCIAL' ? 'Produit net bancaire' : "Chiffre d'affaires", (h) => formatMillions(h.revenue), (p) => formatMillions(p.revenue.value)),
                line('Croissance', (h) => formatPercent(h.revenueGrowth, 1), (p) => formatPercent(p.revenueGrowth, 1)),
                ...(isCorporate
                  ? [
                      line("Résultat d'exploitation", (h) => formatMillions(h.operatingIncome), (p) => formatMillions(p.operatingIncome.value)),
                      line("Marge d'exploitation", (h) => formatPercent(h.operatingMargin, 1), (p) => formatPercent(p.operatingMargin, 1)),
                      line('Amortissements', () => '', (p) => formatMillions(p.depreciation.value)),
                      line('Investissements', () => '', (p) => formatMillions(p.capex.value)),
                      line('Variation du BFR', () => '', (p) => formatMillions(p.deltaWorkingCapital)),
                      line('Flux de trésorerie disponible', () => '', (p) => formatMillions(p.fcff))
                    ]
                  : []),
                line('Résultat net (part du groupe en projection)', (h) => formatMillions(h.netIncome), (p) => formatMillions(p.netIncome.value)),
                line('Bénéfice par action', (h) => formatPerShare(h.eps), (p) => formatPerShare(p.earningsPerShare)),
                line('Dividende par action', (h) => formatPerShare(h.dividendPerShare), (p) => formatPerShare(p.dividendPerShare.value)),
                line('Taux de distribution', (h) => formatPercent(h.payoutRatio, 0), () => formatPercent(v.drivers.payoutRatio, 0))
              ];
            })()}
          </tbody>
        </table>
      </Section>

      {v.dcf && (
        <Section icon={Banknote} title="DCF — actualisation des flux de trésorerie" help={SECTION_HELP.dcf} hint={`Flux actualisés au coût du capital ; date de valorisation : fin ${v.currentYear} (le flux de cet exercice est acquis, non actualisé).`}>
          <table className="mb-4 min-w-full text-sm">
            <thead>
              <tr>
                <th className={thLeft}>Exercice</th>
                {v.dcf.schedule.map((s) => <th key={s.year} className={th}>{s.year}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/[0.07]">
              <tr>
                <td className={tdLabel}><Term label="Flux disponible" /></td>
                {v.dcf.schedule.map((s) => <td key={s.year} className={td}>{formatMillions(s.fcff)}</td>)}
              </tr>
              <tr>
                <td className={tdLabel}><Term label="Flux actualisé" /></td>
                {v.dcf.schedule.map((s) => <td key={s.year} className={td}>{formatMillions(s.discounted)}</td>)}
              </tr>
            </tbody>
          </table>
          <Rows
            rows={[
              ['Somme des flux actualisés', formatMillions(v.dcf.presentValueOfFlows)],
              ['Flux normatif', formatMillions(v.dcf.terminal.normativeFlow), 'dernier flux × (1 + croissance à l\'infini)'],
              ['Valeur terminale', formatMillions(v.dcf.terminal.terminalValue), 'flux normatif ÷ (coût du capital − croissance à l\'infini)'],
              ['Valeur terminale actualisée', formatMillions(v.dcf.terminal.presentValue)],
              ["Valeur de l'actif économique", formatMillions(v.dcf.enterpriseValue)],
              ['− Dette nette', formatMillions(v.dcf.netDebt), v.netDebt === null ? 'inconnue : supposée nulle' : `dettes financières + trésorerie passif − trésorerie actif, ${v.lastFiscalYear}`],
              ['− Intérêts minoritaires', formatMillions(v.dcf.minorityInterests), v.minorityBasis],
              ['= Valeur des fonds propres', formatMillions(v.dcf.equityValue)],
              ['Nombre de titres', v.sharesOutstanding.toLocaleString('fr-FR')],
              ['Valeur par action', formatPerShare(v.dcf.valuePerShare)]
            ]}
          />
        </Section>
      )}

      {v.ddm && (
        <Section icon={Coins} title="DDM — actualisation des dividendes" help={SECTION_HELP.ddm} hint="Dividendes actualisés au coût des fonds propres. Dividende = bénéfice par action projeté × taux de distribution.">
          <table className="mb-4 min-w-full text-sm">
            <thead>
              <tr>
                <th className={thLeft}>Exercice</th>
                {v.ddm.schedule.map((s) => <th key={s.year} className={th}>{s.year}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/[0.07]">
              <tr>
                <td className={tdLabel}><Term label="Dividende par action" /></td>
                {v.ddm.schedule.map((s) => <td key={s.year} className={td}>{formatPerShare(s.dividend)}</td>)}
              </tr>
              <tr>
                <td className={tdLabel}><Term label="Dividende actualisé" /></td>
                {v.ddm.schedule.map((s) => <td key={s.year} className={td}>{formatPerShare(s.discounted)}</td>)}
              </tr>
            </tbody>
          </table>
          <Rows
            rows={[
              ['Dividende anticipé', formatPerShare(v.ddm.expectedDividend), `exercice ${v.currentYear + 1}`],
              ['Gordon-Shapiro', formatPerShare(v.ddm.gordonValuePerShare), 'dividende anticipé ÷ (coût des fonds propres − croissance à l\'infini)'],
              ['Somme des dividendes actualisés', formatPerShare(v.ddm.presentValueOfDividends)],
              ['Valeur terminale actualisée', formatPerShare(v.ddm.terminal.presentValue)],
              ['Deux phases', formatPerShare(v.ddm.twoStageValuePerShare), 'dividendes actualisés + valeur terminale actualisée']
            ]}
          />
        </Section>
      )}

      {v.multiples && (
        <Section icon={Scale} title="Multiples PER et PBR" help={SECTION_HELP.multiples} hint="Les multiples des autres établissements financiers cotés, recalculés sur le cours du jour.">
          <Rows
            rows={[
              ['PER moyen des pairs', formatNumber(v.multiples.peerPeMean, 1), `${v.multiples.peersUsedForPe.length} établissements, PER entre ${v.params.peerPeMin} et ${v.params.peerPeMax} : ${v.multiples.peersUsedForPe.join(' ')}`],
              [`Bénéfice par action ${v.lastFiscalYear}`, formatPerShare(v.multiples.eps)],
              ['Valeur par le PER', formatPerShare(v.multiples.perValuePerShare), v.multiples.perReason ?? 'PER moyen × bénéfice par action'],
              [`ROE ${v.lastFiscalYear}`, v.multiples.roe !== null ? `${v.multiples.roe.toFixed(1).replace('.', ',')} %` : '—'],
              ['PBR justifié', formatNumber(v.multiples.justifiedPb, 2), v.multiples.pbBasis],
              ['Actif net par action', formatPerShare(v.multiples.bookValuePerShare)],
              ['Valeur par le PBR', formatPerShare(v.multiples.pbrValuePerShare), 'PBR justifié × actif net par action']
            ]}
          />
        </Section>
      )}

      <Section
        icon={Target}
        title="Synthèse"
        help={SECTION_HELP.synthesis}
        hint={
          "Une méthode inexploitable cède son poids aux autres. L'actif net comptable est donné pour repère, sans poids. " +
          'Note du score : potentiel de la méthode comparé au potentiel médian du marché pour la même méthode, au cours du jour ' +
          `(50 = dans la médiane ; médianes actuelles : DCF ${formatPercent(marketMedians?.dcf, 0)}, DDM ${formatPercent(marketMedians?.ddm, 0)}, ` +
          `multiples ${formatPercent(marketMedians?.multiples, 0)}).`
        }
      >
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              <th className={thLeft}>Méthode</th>
              <th className={th}>Valeur par action</th>
              <th className={th}><span className="inline-flex items-center gap-1">Poids prévu <InfoTip label="Qu'est-ce que le poids ?">{explainTerm('poids')}</InfoTip></span></th>
              <th className={th}>Poids appliqué</th>
              <th className={th}><span className="inline-flex items-center gap-1">Note <InfoTip label="Qu'est-ce que la note ?">{explainTerm('notes du score')}</InfoTip></span></th>
              <th className={thLeft}>Remarque</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700/[0.07]">
            {v.synthesis.map((c) => (
              <tr key={c.method} className={c.used ? undefined : 'opacity-50'}>
                <td className={tdLabel}>{c.label}</td>
                <td className={td}>{formatPerShare(c.valuePerShare)}</td>
                <td className={td}>{formatPercent(c.baseWeight, 0)}</td>
                <td className={td}>{formatPercent(c.weight, 0)}</td>
                <td className={td}>{c.used ? (methodNote(c.method) ?? '—') : '—'}</td>
                <td className="px-3 py-2 text-left text-xs text-slate-500">{c.reason ?? ''}</td>
              </tr>
            ))}
            <tr>
              <td className={tdLabel}><Term label="Actif net comptable (repère)" /></td>
              <td className={td}>{formatPerShare(v.values.anc)}</td>
              <td className={td}>—</td>
              <td className={td}>—</td>
              <td className={td}>—</td>
              <td />
            </tr>
            <tr className="bg-navy-50/70 font-bold">
              <td className={`${tdLabel} text-navy-700`}><Term label="Valeur de synthèse" /></td>
              <td className={`${td} text-navy-700`}>{formatPerShare(v.values.weighted)}</td>
              <td className={td} />
              <td className={td} />
              <td className={td} />
              <td className={`px-3 py-2 text-left text-xs ${upsideColor}`}>potentiel {upside.text} sur un cours de {formatPerShare(v.price)}</td>
            </tr>
          </tbody>
        </table>
      </Section>
    </div>
  );
}
