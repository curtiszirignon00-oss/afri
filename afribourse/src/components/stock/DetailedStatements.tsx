import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { yearOverYear } from '../../utils/yearOverYear';
import { downloadStatements, fetchDetailedStatements, type DetailedStatement, type DetailedStatementField } from '../../services/stockApi';
import toast from 'react-hot-toast';
import { usePlan } from '../../hooks/usePlan';
import { toUserMessage } from '../../lib/userFacingError';
import PlanLock, { LockedAction } from '../plan/PlanLock';

/**
 * États financiers détaillés d'un titre (bouton « Détail » de l'Historique Financier) :
 * compte de résultat, bilan, ratios et arrêtés intra-annuels avec leur saisonnalité.
 * Les banques ont leur propre présentation (plan comptable bancaire UMOA).
 */

type Tab = 'income' | 'balance' | 'ratios' | 'interim';
type Kind = 'line' | 'total' | 'sub' | 'header' | 'pct' | 'ratio';
type Row = { label: string; kind?: Kind; get?: (s: DetailedStatement) => number | null | undefined };

const v = (f: DetailedStatementField) => (s: DetailedStatement) => s[f];
const neg = (f: DetailedStatementField) => (s: DetailedStatement) => (s[f] != null ? -Math.abs(s[f]!) : null);
const div = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && b !== 0 ? a / b : null);

const CORPORATE_INCOME: Row[] = [
  { label: "Chiffre d'affaires", kind: 'total', get: v('revenue') },
  { label: 'Valeur ajoutée', get: v('value_added') },
  { label: "Excédent brut d'exploitation (EBE)", kind: 'sub', get: v('ebe') },
  { label: 'Dotations aux amortissements & provisions', get: neg('depreciation') },
  { label: "Résultat d'exploitation", kind: 'total', get: v('operating_income') },
  { label: 'Résultat financier', get: v('financial_income') },
  { label: 'Résultat des activités ordinaires', kind: 'sub', get: v('ordinary_income') },
  { label: 'Résultat hors activités ordinaires', get: v('hao_income') },
  { label: 'Impôt sur le résultat', get: (s) => (s.income_tax != null ? -s.income_tax : null) },
  { label: 'Résultat net', kind: 'total', get: v('net_income') }
];

const BANK_INCOME: Row[] = [
  { label: 'Intérêts et produits assimilés', get: v('interest_income') },
  { label: 'Intérêts et charges assimilées', get: v('interest_charges') },
  { label: 'Commissions (produits)', get: v('commission_income') },
  { label: 'Commissions (charges)', get: v('commission_charges') },
  { label: 'Produit net bancaire (PNB)', kind: 'total', get: v('revenue') },
  { label: "Charges générales d'exploitation", get: v('general_expenses') },
  { label: "Résultat brut d'exploitation", kind: 'sub', get: v('ebe') },
  { label: 'Coût du risque', get: v('cost_of_risk') },
  { label: "Résultat d'exploitation", kind: 'sub', get: v('operating_income') },
  { label: 'Résultat avant impôt', kind: 'sub', get: (s) => s.pretax_income ?? s.ordinary_income },
  { label: 'Impôt sur les bénéfices', get: (s) => (s.income_tax != null ? -s.income_tax : null) },
  { label: 'Résultat net', kind: 'total', get: v('net_income') }
];

const CORPORATE_BALANCE: Row[] = [
  { label: 'Actif', kind: 'header' },
  { label: 'Immobilisations incorporelles', get: v('intangible_assets') },
  { label: 'Immobilisations corporelles', get: v('tangible_assets') },
  { label: 'Immobilisations financières', get: v('financial_assets') },
  { label: 'Actif immobilisé', kind: 'sub', get: v('fixed_assets') },
  { label: 'Stocks', get: v('inventory') },
  { label: 'Créances', get: v('receivables') },
  { label: 'Actif circulant', kind: 'sub', get: v('current_assets') },
  { label: 'Trésorerie - actif', get: v('cash_assets') },
  { label: 'Total actif', kind: 'total', get: v('total_assets') },
  { label: 'Passif', kind: 'header' },
  { label: 'Capitaux propres', kind: 'sub', get: v('equity') },
  { label: 'dont part du groupe', get: v('equity_group_share') },
  { label: 'Intérêts minoritaires', get: v('minority_interests') },
  { label: 'Dettes financières & ressources assimilées', get: v('financial_debt_total') },
  { label: 'Fournisseurs', get: v('trade_payables') },
  { label: 'Clients, avances reçues', get: v('customer_advances') },
  { label: 'Dettes fiscales et sociales', get: v('tax_social_payables') },
  { label: 'Passif circulant', kind: 'sub', get: v('current_liabilities') },
  { label: 'Trésorerie - passif', get: v('cash_liabilities') }
];

const BANK_BALANCE: Row[] = [
  { label: 'Actif', kind: 'header' },
  { label: 'Caisse, banque centrale, CCP', get: v('central_bank_cash') },
  { label: 'Effets publics & valeurs assimilées', get: v('government_securities') },
  { label: 'Créances interbancaires', get: v('interbank_assets') },
  { label: 'Crédits à la clientèle', kind: 'sub', get: v('customer_loans') },
  { label: 'Immobilisations incorporelles', get: v('intangible_assets') },
  { label: 'Immobilisations corporelles', get: v('tangible_assets') },
  { label: 'Total actif', kind: 'total', get: v('total_assets') },
  { label: 'Passif', kind: 'header' },
  { label: 'Dettes interbancaires', get: v('interbank_liabilities') },
  { label: 'Dépôts de la clientèle', kind: 'sub', get: v('customer_deposits') },
  { label: 'Emprunts & titres subordonnés', get: v('subordinated_debt') },
  { label: 'Capitaux propres', kind: 'total', get: v('equity') }
];

const CORPORATE_RATIOS: Row[] = [
  { label: 'Croissance du chiffre d\'affaires', kind: 'pct' },
  { label: "Marge d'EBE (EBE / CA)", kind: 'pct', get: (s) => div(s.ebe, s.revenue) },
  { label: "Marge d'exploitation (RE / CA)", kind: 'pct', get: (s) => div(s.operating_income, s.revenue) },
  { label: 'Marge nette (RN / CA)', kind: 'pct', get: (s) => div(s.net_income, s.revenue) },
  { label: 'Rentabilité des capitaux propres (ROE)', kind: 'pct', get: (s) => div(s.net_income, s.equity) },
  { label: "Rentabilité de l'actif (ROA)", kind: 'pct', get: (s) => div(s.net_income, s.total_assets) },
  {
    label: 'Dette nette / capitaux propres', kind: 'ratio',
    get: (s) => (s.financial_debt_total != null ? div(s.financial_debt_total + (s.cash_liabilities ?? 0) - (s.cash_assets ?? 0), s.equity) : null)
  }
];

const BANK_RATIOS: Row[] = [
  { label: 'Croissance du PNB', kind: 'pct' },
  { label: "Coefficient d'exploitation (charges générales / PNB)", kind: 'pct', get: (s) => div(s.general_expenses != null ? -s.general_expenses : null, s.revenue) },
  { label: 'Coût du risque / PNB', kind: 'pct', get: (s) => div(s.cost_of_risk != null ? -s.cost_of_risk : null, s.revenue) },
  { label: 'Marge nette (RN / PNB)', kind: 'pct', get: (s) => div(s.net_income, s.revenue) },
  { label: 'Rentabilité des capitaux propres (ROE)', kind: 'pct', get: (s) => div(s.net_income, s.equity) },
  { label: "Rentabilité de l'actif (ROA)", kind: 'pct', get: (s) => div(s.net_income, s.total_assets) },
  { label: 'Crédits / dépôts', kind: 'pct', get: (s) => div(s.customer_loans, s.customer_deposits) },
  { label: 'Capitaux propres / total actif', kind: 'pct', get: (s) => div(s.equity, s.total_assets) }
];

const PERIODS: { key: DetailedStatement['period']; label: string }[] = [
  { key: 'T1', label: 'T1 (31 mars)' },
  { key: 'S1', label: 'S1 (30 juin)' },
  { key: 'M9', label: '9 mois (30 sept.)' },
  { key: 'FY', label: 'Exercice (31 déc.)' }
];

const fmt = (x: number | null | undefined) => (x == null ? '—' : new Intl.NumberFormat('fr-FR').format(Math.round(x)));
const fmtPct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(1).replace('.', ',')} %`);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const thCls = 'px-3 py-2 text-xs font-medium text-slate-500 uppercase tracking-wider whitespace-nowrap text-right';
const tdCls = 'px-3 py-2 whitespace-nowrap text-sm text-right tabular-nums';

function rowClass(kind?: Kind) {
  if (kind === 'total') return 'bg-navy-50 font-semibold text-navy-900';
  if (kind === 'sub') return 'font-medium text-navy-900';
  return 'text-slate-700';
}

function YearTable({ rows, byYear, years, growthOf }: {
  rows: Row[];
  byYear: Map<number, DetailedStatement>;
  years: number[];
  growthOf?: (y: number) => number | null;
}) {
  const visible = rows.filter((r) => r.kind === 'header' || (r.label.startsWith('Croissance') ? !!growthOf : years.some((y) => {
    const s = byYear.get(y);
    return s && r.get && r.get(s) != null;
  })));
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            <th className={`${thCls} text-left`}>En millions FCFA</th>
            {years.map((y) => <th key={y} className={thCls}>{y}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {visible.map((r) =>
            r.kind === 'header' ? (
              <tr key={r.label}><td colSpan={years.length + 1} className="px-3 pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">{r.label}</td></tr>
            ) : (
              <tr key={r.label} className={rowClass(r.kind)}>
                <td className="px-3 py-2 text-sm whitespace-nowrap">{r.label}</td>
                {years.map((y) => {
                  const s = byYear.get(y);
                  const x = r.label.startsWith('Croissance') ? growthOf?.(y) ?? null : s && r.get ? r.get(s) : null;
                  const txt = r.kind === 'pct' ? fmtPct(x) : r.kind === 'ratio' ? (x == null ? '—' : x.toFixed(2).replace('.', ',')) : fmt(x);
                  return <td key={y} className={`${tdCls} ${x != null && x < 0 ? 'text-red-600' : ''}`}>{txt}</td>;
                })}
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  );
}

function InterimTab({ statements, isBank }: { statements: DetailedStatement[]; isBank: boolean }) {
  const metrics: { label: string; get: (s: DetailedStatement) => number | null | undefined; cumulative: boolean }[] = [
    { label: isBank ? 'Produit net bancaire' : "Chiffre d'affaires", get: (s) => s.revenue, cumulative: true },
    ...(isBank ? [] : [{ label: "Résultat d'exploitation", get: (s: DetailedStatement) => s.operating_income, cumulative: true }]),
    ...(isBank ? [{ label: 'Résultat avant impôt', get: (s: DetailedStatement) => s.pretax_income ?? s.ordinary_income, cumulative: true }] : []),
    { label: 'Résultat net', get: (s) => s.net_income, cumulative: true },
    ...(isBank
      ? [
          { label: 'Dépôts de la clientèle (fin de période)', get: (s: DetailedStatement) => s.customer_deposits, cumulative: false },
          { label: 'Crédits à la clientèle (fin de période)', get: (s: DetailedStatement) => s.customer_loans, cumulative: false }
        ]
      : [])
  ];
  const at = new Map(statements.map((s) => [`${s.year}|${s.period}`, s]));
  const interimYears = [...new Set(statements.filter((s) => s.period !== 'FY').map((s) => s.year))].sort((a, b) => a - b);
  if (!interimYears.length) {
    return <p className="py-8 text-center text-sm text-slate-500">Aucun arrêté intra-annuel en base pour ce titre.</p>;
  }
  const years = interimYears.slice(-6);
  const currentYear = Math.max(...interimYears);

  return (
    <div className="space-y-8">
      {metrics.map((m) => {
        const has = years.some((y) => PERIODS.some((p) => p.key !== 'FY' && at.get(`${y}|${p.key}`) && m.get(at.get(`${y}|${p.key}`)!) != null));
        if (!has) return null;
        // Saisonnalité : cumul de l'arrêté / exercice de la même année, clé = médiane des années complètes
        const keys = PERIODS.filter((p) => p.key !== 'FY').map((p) => {
          const ratios = years
            .map((y) => {
              const a = at.get(`${y}|${p.key}`), fy = at.get(`${y}|FY`);
              const x = a ? m.get(a) : null, t = fy ? m.get(fy) : null;
              return x != null && t != null && t > 0 && x > 0 ? x / t : null;
            });
          return { p, ratios, key: median(ratios.filter((r): r is number => r != null)) };
        });
        // Exercice implicite de l'année en cours : dernier cumul ÷ clé médiane
        const last = [...keys].reverse().find((k) => {
          const a = at.get(`${currentYear}|${k.p.key}`);
          return a && m.get(a) != null && k.key;
        });
        const lastCum = last ? m.get(at.get(`${currentYear}|${last.p.key}`)!) : null;
        const implied = m.cumulative && last?.key && lastCum != null && !at.get(`${currentYear}|FY`) ? lastCum / last.key : null;

        return (
          <div key={m.label}>
            <h4 className="mb-2 text-sm font-semibold text-navy-900">{m.label}{m.cumulative ? ' — cumul depuis le 1er janvier' : ''}</h4>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className={`${thCls} text-left`}>En millions FCFA</th>
                    {years.map((y) => <th key={y} className={thCls}>{y}</th>)}
                    {m.cumulative && <th className={thCls}>Clé médiane</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PERIODS.map((p) => {
                    const k = keys.find((x) => x.p.key === p.key);
                    return (
                      <tr key={p.key} className={p.key === 'FY' ? rowClass('total') : 'text-slate-700'}>
                        <td className="px-3 py-2 text-sm whitespace-nowrap">{p.label}</td>
                        {years.map((y) => {
                          const s = at.get(`${y}|${p.key}`);
                          const x = s ? m.get(s) : null;
                          return <td key={y} className={`${tdCls} ${x != null && x < 0 ? 'text-red-600' : ''}`}>{fmt(x)}</td>;
                        })}
                        {m.cumulative && <td className={tdCls}>{p.key === 'FY' ? '' : fmtPct(k?.key)}</td>}
                      </tr>
                    );
                  })}
                  {(() => {
                    // Variation sur un an du même arrêté : l'année N-1 peut sortir de la fenêtre affichée
                    const rows = PERIODS.map((p) => ({
                      p,
                      cells: years.map((y) => {
                        const cur = at.get(`${y}|${p.key}`), prev = at.get(`${y - 1}|${p.key}`);
                        const a = cur ? m.get(cur) : null, b = prev ? m.get(prev) : null;
                        return { a, b, g: yearOverYear(a, b) };
                      }),
                    })).filter((r) => r.cells.some((c) => c.g != null));
                    if (!rows.length) return null;
                    return (
                      <>
                        <tr><td colSpan={years.length + (m.cumulative ? 2 : 1)} className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">Variation sur un an (même arrêté)</td></tr>
                        {rows.map(({ p, cells }) => (
                          <tr key={`g-${p.key}`} className={p.key === 'FY' ? 'font-semibold text-navy-900' : 'text-slate-600'}>
                            <td className="px-3 py-2 text-sm whitespace-nowrap">
                              {p.key === 'M9' ? '9 mois' : p.key === 'FY' ? 'Exercice' : p.key} / N-1
                            </td>
                            {cells.map((c, i) => (
                              <td
                                key={years[i]}
                                className={`${tdCls} ${typeof c.g === 'number' ? (c.g >= 0 ? 'text-emerald-700' : 'text-red-600') : 'text-slate-400'}`}
                                title={c.g === 'ns' ? `Non significatif : ${fmt(c.b)} → ${fmt(c.a)} M FCFA (perte ou zéro d'un côté)` : undefined}
                              >
                                {c.g === 'ns' ? 'n.s.' : typeof c.g === 'number' ? `${c.g >= 0 ? '+' : ''}${fmtPct(c.g)}` : '—'}
                              </td>
                            ))}
                            {m.cumulative && <td className={tdCls} />}
                          </tr>
                        ))}
                      </>
                    );
                  })()}
                  {m.cumulative && keys.some((k) => k.key != null) && (
                    <>
                      <tr><td colSpan={years.length + 2} className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">Saisonnalité : part de l'exercice réalisée à chaque arrêté</td></tr>
                      {keys.filter((k) => k.key != null).map((k) => (
                        <tr key={`r-${k.p.key}`} className="text-slate-600">
                          <td className="px-3 py-2 text-sm whitespace-nowrap">{k.p.key === 'M9' ? '9 mois' : k.p.key} / exercice</td>
                          {k.ratios.map((r, i) => <td key={years[i]} className={tdCls}>{fmtPct(r)}</td>)}
                          <td className={`${tdCls} font-semibold text-navy-900`}>{fmtPct(k.key)}</td>
                        </tr>
                      ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
            {implied != null && last && (
              <p className="mt-2 text-xs text-slate-600">
                Exercice {currentYear} implicite : {fmt(lastCum)} ({last.p.key === 'M9' ? '9 mois' : last.p.key}) ÷ clé médiane {fmtPct(last.key)} ≈{' '}
                <span className="font-semibold text-navy-900">{fmt(implied)} M FCFA</span>. Lecture mécanique de la saisonnalité passée, pas une prévision.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Export Excel : bouton en Pro, cadenas sinon. */
function ExportButton({ symbol }: { symbol: string }) {
  const { limits } = usePlan();
  const [busy, setBusy] = useState(false);
  const cls = 'inline-flex items-center gap-1.5 rounded-lg border border-navy-700/15 px-3 py-1.5 text-xs font-semibold text-navy-700 transition-colors hover:border-brand-500 disabled:opacity-60';
  if (!limits) return null;
  if (!limits.excelExport) {
    return (
      <LockedAction feature="fundamentals.export" requiredPlan="pro" className={cls}
        message="Téléchargez tous les comptes publiés du titre dans un classeur Excel : compte de résultat, bilan, ratios en formules et arrêtés intermédiaires.">
        Exporter en Excel
      </LockedAction>
    );
  }
  const run = async () => {
    setBusy(true);
    try { await downloadStatements(symbol); } catch (e) { toast.error(toUserMessage(e, 'Le fichier Excel n’a pas pu être préparé. Réessayez.')); } finally { setBusy(false); }
  };
  return <button type="button" onClick={run} disabled={busy} className={cls}><Download className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? 'Préparation…' : 'Exporter en Excel'}</button>;
}

export function DetailedStatements({ symbol }: { symbol: string }) {
  const [tab, setTab] = useState<Tab>('income');
  const [all, setAll] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['detailed-statements', symbol],
    queryFn: () => fetchDetailedStatements(symbol),
    enabled: Boolean(symbol),
    staleTime: 60 * 60 * 1000
  });

  const fy = useMemo(() => (data?.statements ?? []).filter((s) => s.period === 'FY').sort((a, b) => a.year - b.year), [data]);
  const byYear = useMemo(() => new Map(fy.map((s) => [s.year, s])), [fy]);
  const allYears = fy.map((s) => s.year);
  const years = all ? allYears : allYears.slice(-6);

  if (isLoading) {
    return (
      <div className="flex justify-center py-10" role="status" aria-label="Chargement des états détaillés">
        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      </div>
    );
  }
  if (error || !data) {
    return <p className="py-8 text-center text-sm text-slate-500">Les états détaillés n'ont pas pu être chargés.</p>;
  }
  if (!data.statements.length) {
    return <p className="py-8 text-center text-sm text-slate-500">Aucun état financier détaillé en base pour ce titre.</p>;
  }

  const isBank = data.isBank;
  const growthOf = (y: number) => {
    const a = byYear.get(y)?.revenue, b = byYear.get(y - 1)?.revenue;
    return a != null && b != null && b > 0 ? a / b - 1 : null;
  };
  const TABS: { key: Tab; label: string }[] = [
    { key: 'income', label: 'Compte de résultat' },
    { key: 'balance', label: 'Bilan' },
    { key: 'ratios', label: 'Ratios' },
    { key: 'interim', label: 'Arrêtés intra-annuels' }
  ];

  return (
    <div className="bg-white rounded-lg p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-lg border border-slate-200 overflow-hidden" role="tablist">
          {TABS.map((t, i) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${i > 0 ? 'border-l border-slate-200' : ''} ${
                tab === t.key ? 'bg-navy-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4">
        {tab !== 'interim' && allYears.length > 6 && (
          <button onClick={() => setAll((x) => !x)} className="text-xs font-medium text-navy-700 hover:underline">
            {all ? '6 derniers exercices' : `Tout l'historique (${allYears[0]}–${allYears[allYears.length - 1]})`}
          </button>
        )}
        <ExportButton symbol={symbol} />
        </div>
      </div>

      {tab === 'income' && <YearTable rows={isBank ? BANK_INCOME : CORPORATE_INCOME} byYear={byYear} years={years} />}
      {tab === 'balance' && <YearTable rows={isBank ? BANK_BALANCE : CORPORATE_BALANCE} byYear={byYear} years={years} />}
      {tab === 'ratios' && <YearTable rows={isBank ? BANK_RATIOS : CORPORATE_RATIOS} byYear={byYear} years={years} growthOf={growthOf} />}
      {tab === 'interim' && <InterimTab statements={data.statements} isBank={isBank} />}

      {Boolean(data.hiddenYears) && tab !== 'interim' && (
        <PlanLock feature="fundamentals.history" requiredPlan="investisseur" className="mt-5"
          title={`${data.hiddenYears} exercice${data.hiddenYears! > 1 ? 's' : ''} plus ancien${data.hiddenYears! > 1 ? 's' : ''} disponible${data.hiddenYears! > 1 ? 's' : ''}`}>
          La formule Gratuite montre les 5 derniers exercices. Tout l’historique est inclus à partir d’Investisseur.
        </PlanLock>
      )}

      <p className="mt-4 text-xs text-slate-500">
        Comptes publiés {isBank ? '(plan comptable bancaire UMOA)' : '(SYSCOHADA révisé)'}, en millions de FCFA. Charges en négatif.
        {tab === 'interim' && ' Arrêtés non audités, cumulés depuis le 1er janvier. Variation sur un an : même arrêté de l\'année précédente ; « n.s. » quand l\'un des deux montants est une perte ou nul.'}
      </p>
    </div>
  );
}
