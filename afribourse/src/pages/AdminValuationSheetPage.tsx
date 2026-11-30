import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Save, UploadCloud } from 'lucide-react';
import { buildAutoValuation, AUTO_PROFILE_LABELS, type AutoValuation } from '../lib/valuation';
import AutoValuationSheet, { Section, th, thLeft, tdLabel } from '../components/valuation/AutoValuationSheet';
import {
  fetchAutoSheet,
  publishAutoValuation,
  saveInterimStatement,
  type AutoSheet,
  type InterimRow
} from '../services/valuationApi';

// Administration — feuille de calcul d'un titre : tout le chemin qui mène des
// comptes publiés à la note affichée dans le score. Le calcul est refait ici, en
// direct, à partir des données en base ; « Publier » l'archive et met la note à jour.

type Period = 'T1' | 'S1' | 'M9';
const PERIODS: Period[] = ['T1', 'S1', 'M9'];
const PERIOD_LABEL: Record<Period, string> = { T1: '1er trimestre', S1: '1er semestre', M9: '9 mois' };


/** Grille de saisie des publications intermédiaires — montants cumulés, en millions de FCFA. */
function InterimGrid({ sheet, valuation, onSaved }: { sheet: AutoSheet; valuation: AutoValuation; onSaved: () => void }) {
  const years = [valuation.currentYear - 2, valuation.currentYear - 1, valuation.currentYear];
  const isFinancial = valuation.profile === 'FINANCIAL';
  const fields: { key: 'revenue' | 'operating_income' | 'net_income'; label: string }[] = [
    { key: 'revenue', label: isFinancial ? 'Produit net bancaire' : "Chiffre d'affaires" },
    ...(isFinancial ? [] : [{ key: 'operating_income' as const, label: "Résultat d'exploitation" }]),
    { key: 'net_income', label: 'Résultat net' }
  ];
  const existing = useMemo(() => {
    const m = new Map<string, InterimRow>();
    for (const r of sheet.interimRows) m.set(`${r.year}-${r.period}`, r);
    return m;
  }, [sheet.interimRows]);

  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const cellKey = (year: number, period: Period, field: string) => `${year}-${period}-${field}`;
  const shown = (year: number, period: Period, field: 'revenue' | 'operating_income' | 'net_income') => {
    const k = cellKey(year, period, field);
    if (k in draft) return draft[k];
    const v = existing.get(`${year}-${period}`)?.[field];
    return v == null ? '' : String(v);
  };

  async function saveLine(year: number, period: Period) {
    const line: Parameters<typeof saveInterimStatement>[1] = { year, period };
    let touched = false;
    for (const f of fields) {
      const k = cellKey(year, period, f.key);
      if (!(k in draft)) continue;
      touched = true;
      const raw = draft[k].trim().replace(/\s/g, '').replace(',', '.');
      if (raw === '') line[f.key] = null;
      else {
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) {
          setMessage(`${f.label} ${PERIOD_LABEL[period]} ${year} : « ${draft[k]} » n'est pas un nombre.`);
          return;
        }
        line[f.key] = parsed;
      }
    }
    if (!touched) return;
    setSaving(`${year}-${period}`);
    setMessage(null);
    try {
      await saveInterimStatement(sheet.stock.symbol, { ...line, source: `Saisie admin — ${PERIOD_LABEL[period]} ${year}` });
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith(`${year}-${period}-`))));
      onSaved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "L'enregistrement a échoué.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <>
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th className={thLeft}>Exercice</th>
            <th className={thLeft}>Période (cumul)</th>
            {fields.map((f) => (
              <th key={f.key} className={th}>{f.label}</th>
            ))}
            <th className={th} />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {years.flatMap((year) =>
            PERIODS.map((period) => {
              const dirty = fields.some((f) => cellKey(year, period, f.key) in draft);
              return (
                <tr key={`${year}-${period}`} className={year === valuation.currentYear ? 'bg-brand-50/40' : undefined}>
                  <td className={tdLabel}>{year}</td>
                  <td className={tdLabel}>{PERIOD_LABEL[period]}</td>
                  {fields.map((f) => (
                    <td key={f.key} className="px-2 py-1 text-right">
                      <input
                        inputMode="decimal"
                        aria-label={`${f.label} ${PERIOD_LABEL[period]} ${year}`}
                        value={shown(year, period, f.key)}
                        onChange={(e) => setDraft((d) => ({ ...d, [cellKey(year, period, f.key)]: e.target.value }))}
                        className="w-32 rounded border border-slate-200 px-2 py-1 text-right font-mono text-sm focus:border-navy-500 focus:outline-none"
                        placeholder="—"
                      />
                    </td>
                  ))}
                  <td className="px-2 py-1 text-right">
                    <button
                      type="button"
                      disabled={!dirty || saving !== null}
                      onClick={() => saveLine(year, period)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs font-medium text-navy-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      {saving === `${year}-${period}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                      Enregistrer
                    </button>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {message && <p className="mt-2 text-sm text-red-600">{message}</p>}
    </>
  );
}


export default function AdminValuationSheetPage() {
  const { symbol = '' } = useParams<{ symbol: string }>();
  const ticker = symbol.toUpperCase();
  const queryClient = useQueryClient();
  const { data: sheet, isLoading, error } = useQuery({
    queryKey: ['auto-valuation-sheet', ticker],
    queryFn: () => fetchAutoSheet(ticker),
    enabled: Boolean(ticker)
  });
  const [publishing, setPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState<string | null>(null);

  const computed = useMemo(() => {
    if (!sheet) return null;
    try {
      return { valuation: buildAutoValuation(sheet.input), error: null };
    } catch (e) {
      return { valuation: null, error: e instanceof Error ? e.message : 'Calcul impossible.' };
    }
  }, [sheet]);

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Chargement">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }
  if (error || !sheet || !computed) {
    return <div className="mx-auto max-w-3xl px-4 py-16 text-center text-red-600">Feuille de calcul introuvable pour {ticker}.</div>;
  }

  const back = (
    <Link to="/admin/valorisations" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-navy-700">
      <ArrowLeft className="h-4 w-4" /> Toutes les valorisations
    </Link>
  );

  if (!computed.valuation) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        {back}
        <h1 className="mt-3 text-2xl font-bold text-navy-700">{ticker} — {sheet.stock.companyName}</h1>
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          Valorisation impossible : {computed.error}
        </p>
      </div>
    );
  }

  const v = computed.valuation;
  const stored = sheet.run?.valuation ?? null;
  const storedValue = stored?.values.weighted ?? null;
  const changed =
    !stored || (v.values.weighted === null) !== (storedValue === null) ||
    (v.values.weighted !== null && storedValue !== null && Math.abs(v.values.weighted - storedValue) > 0.5);

  async function publish() {
    setPublishing(true);
    setPublishMessage(null);
    try {
      const saved = await publishAutoValuation(ticker, v, sheet!.context);
      setPublishMessage(`Version ${saved.version} publiée : la note du score est à jour.`);
      queryClient.invalidateQueries({ queryKey: ['auto-valuation-sheet', ticker] });
      queryClient.invalidateQueries({ queryKey: ['auto-valuation-overview'] });
      queryClient.invalidateQueries({ queryKey: ['valuation-score', ticker] });
    } catch (e) {
      setPublishMessage(e instanceof Error ? e.message : 'La publication a échoué.');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-5">
          {back}
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-navy-700">{ticker} — {sheet.stock.companyName}</h1>
              <p className="mt-1 text-sm text-slate-500">
                {AUTO_PROFILE_LABELS[v.profile]} · dernier exercice {v.lastFiscalYear} · exercice {v.currentYear} estimé sur : {v.basisLabel}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                onClick={publish}
                disabled={publishing}
                className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
              >
                {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                Publier ce calcul
              </button>
              <p className="text-xs text-slate-500">
                {sheet.run
                  ? `Version ${sheet.run.version} publiée le ${new Date(sheet.run.computedAt).toLocaleDateString('fr-FR')}${changed ? ' — le calcul ci-dessous diffère, à republier' : ' — identique au calcul ci-dessous'}`
                  : 'Aucun calcul publié : le score n’affiche pas encore de note de valorisation'}
              </p>
              {publishMessage && <p className="text-xs font-medium text-navy-700">{publishMessage}</p>}
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6">
        <AutoValuationSheet
          valuation={v}
          price={sheet.stock.currentPrice}
          context={sheet.context}
          marketMedians={sheet.marketMedians}
          interimSection={
            <Section
              title="Publications intermédiaires"
              hint="Montants cumulés depuis le début de l'exercice, en millions de FCFA. Une ligne enregistrée est prise en compte aussitôt dans le calcul ci-dessous ; sans publication de l'exercice en cours, la projection suit la tendance."
            >
              <InterimGrid
                sheet={sheet}
                valuation={v}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ['auto-valuation-sheet', ticker] })}
              />
            </Section>
          }
        />
      </div>
    </div>
  );
}
