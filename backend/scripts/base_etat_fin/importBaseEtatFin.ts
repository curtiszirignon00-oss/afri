/**
 * Import des classeurs « BRVM_base_titres_*.xlsx » (format analyste, nov. 2026) dans
 * FinancialStatement (exercices + arrêtés T1/S1/9M, entreprises ET banques) et AnnualFinancials.
 *
 *   python scripts/base_etat_fin/extract_facts.py <faits.json> "<dossier>" [<classeur> ...]
 *   npx tsx scripts/base_etat_fin/importBaseEtatFin.ts <faits.json>            → simulation (aucune écriture)
 *   npx tsx scripts/base_etat_fin/importBaseEtatFin.ts <faits.json> --apply    → écrit, après sauvegarde
 *   npx tsx scripts/base_etat_fin/importBaseEtatFin.ts --restore=<sauvegarde.json>
 *
 * Règles (validées le 24/11/2026) :
 *  - Valeur d'un poste dans le classeur : compte de résultat > bilan > flux > affectation > KPI > intra ;
 *    ligne « total » d'abord ; « chiffre d'affaires & autres produits » après le chiffre d'affaires net.
 *  - Ligne ou champ absent en base → ajouté.
 *  - Valeur égale (≤ 0,5 % ou 1 M) ou arrondie (≤ 2 %) → base gardée. Impôt : la base le stocke en
 *    charge positive, le classeur en négatif — c'est une convention, pas un écart.
 *  - Tout autre écart → la valeur du classeur remplace la base (classeurs contrôlés : CTRL ≈ 0).
 *  - Exceptions décidées : dividende = NET en base, jamais remplacé, seulement complété (brut du
 *    classeur × (1 − IRVM observé sur le titre)) ; TRACTAFRIC (PRSC) garde le dividende de la base ;
 *    ORAGROUP (ORGT) garde son résultat net annuel (part du groupe). ETI (USD) n'est pas importé.
 *  - AnnualFinancials : croissance, ROE, ROA, marge nette et BPA recalculés sur les lignes touchées.
 *  - Rien n'est supprimé. Chaque document modifié est sauvegardé avant écriture (--restore le rétablit
 *    et supprime les lignes créées).
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/config/prisma';

type Fact = { file: string; sheet: string; row: number; label: string; metric: string; year: number; period: string; value: number; currency: string };

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ONLY = args.find((a) => a.startsWith('--ticker='))?.split('=')[1]?.toUpperCase();
const RESTORE = args.find((a) => a.startsWith('--restore='))?.split('=')[1];
const FACTS = args.find((a) => !a.startsWith('--'));
const SOURCE = 'base etat fin (classeur analyste, nov. 2026)';
const TODAY = new Date().toISOString().slice(0, 10);

/** Tickers des classeurs corrigés d'après nos noms de société (vérifié sur les chiffres d'affaires). */
const TICKER_FIX: Record<string, string> = {
  'BRVM_base_titres_CFAO.xlsx': 'CFAC', 'BRVM_base_titres_SERVAIR.xlsx': 'ABJC', 'BRVM_base_titres_BIIC.xlsx': 'BICB',
  'BRVM_base_titres_BOA_MALI.xlsx': 'BOAM', 'BRVM_base_titres_TRACTAFRIC.xlsx': 'PRSC'
};
const SKIP_TICKERS = new Set(['ETIT']); // classeur en millions USD
const KEEP_ANNUAL: Record<string, string[]> = { ORGT: ['net_income'] };
const KEEP_DIVIDEND = new Set(['PRSC']);

const PERIOD_DB: Record<string, 'FY' | 'T1' | 'S1' | 'M9'> = { FY: 'FY', T1: 'T1', S1: 'S1', '9M': 'M9' };
const close = (a: number, b: number, tol = 0.005) => Math.abs(a - b) <= Math.max(1, tol * Math.max(Math.abs(a), Math.abs(b)));

function priority(f: Fact) {
  const t = f.sheet.toLowerCase();
  const order: [string, number][] = [['compte', 0], ['bilan', 1], ['flux', 2], ['affectation', 3]];
  const sheet = order.find(([k]) => t.startsWith(k))?.[1] ?? (t.includes('kpi') ? 4 : 5);
  const lab = f.label.toLowerCase();
  const other = lab.includes('autres produits') ? 1 : 0;
  const total = lab.startsWith('total') || lab.includes('ressources assimilees') ? 0 : 1;
  return [other, sheet, total, f.row];
}
const cmp = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

// ── restauration ───────────────────────────────────────────────────────────────
async function restore(file: string) {
  const b = JSON.parse(fs.readFileSync(file, 'utf-8'));
  for (const doc of b.updatedStatements) { const { id, ...data } = doc; await prisma.financialStatement.update({ where: { id }, data: strip(data) }); }
  for (const doc of b.updatedAnnual) { const { id, ...data } = doc; await prisma.annualFinancials.update({ where: { id }, data: strip(data) }); }
  if (b.createdStatementIds.length) await prisma.financialStatement.deleteMany({ where: { id: { in: b.createdStatementIds } } });
  if (b.createdAnnualIds.length) await prisma.annualFinancials.deleteMany({ where: { id: { in: b.createdAnnualIds } } });
  console.log(`Restauré : ${b.updatedStatements.length} états + ${b.updatedAnnual.length} lignes annuelles ; supprimé : ${b.createdStatementIds.length} + ${b.createdAnnualIds.length} lignes créées.`);
}
function strip(d: Record<string, unknown>) {
  const { created_at, updated_at, stockId, stock_ticker, year, period, ...rest } = d as any;
  return rest;
}

(async () => {
  if (RESTORE) { await restore(RESTORE); await prisma.$disconnect(); return; }
  if (!FACTS) throw new Error('Chemin du fichier de faits manquant');
  const doc = JSON.parse(fs.readFileSync(FACTS, 'utf-8')) as { files: { file: string; ticker_in_file: string | null }[]; facts: Fact[] };
  const tickerOf = new Map(doc.files.map((f) => [f.file, TICKER_FIX[f.file] ?? f.ticker_in_file ?? '']));

  // Valeur retenue par (titre, année, période, poste)
  const chosen = new Map<string, Fact>();
  for (const f of doc.facts) {
    if (f.metric === 'ctrl' || f.metric == null) continue;
    const t = tickerOf.get(f.file)!;
    if (!t || SKIP_TICKERS.has(t) || (ONLY && t !== ONLY)) continue;
    const k = `${t}|${f.year}|${f.period}|${f.metric}`;
    const cur = chosen.get(k);
    if (!cur || cmp(priority(f), priority(cur)) < 0) chosen.set(k, f);
  }
  const get = (t: string, y: number, p: string, ...metrics: string[]) => {
    for (const m of metrics) { const f = chosen.get(`${t}|${y}|${p}|${m}`); if (f) return f; }
    return undefined;
  };
  const keys = [...chosen.keys()].map((k) => k.split('|'));
  const tickers = [...new Set(keys.map((k) => k[0]))].sort();

  const stocks = await prisma.stock.findMany({ select: { id: true, symbol: true, sector: true, shares_outstanding: true } });
  const stockBy = new Map(stocks.map((s) => [s.symbol, s]));
  const isBank = (t: string) => (stockBy.get(t)?.sector ?? '').includes('Financ');
  const statements = await prisma.financialStatement.findMany({ where: { stock_ticker: { in: tickers } } });
  const annual = await prisma.annualFinancials.findMany({ where: { stock_ticker: { in: tickers } } });
  const stBy = new Map(statements.map((s) => [`${s.stock_ticker}|${s.year}|${s.period}`, s]));
  const anBy = new Map(annual.map((a) => [`${a.stock_ticker}|${a.year}`, a]));

  type Change = { table: 'FS' | 'AN'; ticker: string; year: number; period: string; field: string; action: 'ajout' | 'complété' | 'corrigé'; old: number | null; value: number; src: string };
  const changes: Change[] = [];
  const fsCreate = new Map<string, Record<string, unknown>>(), fsUpdate = new Map<string, Record<string, unknown>>();
  const anCreate = new Map<string, Record<string, unknown>>(), anUpdate = new Map<string, Record<string, unknown>>();
  const srcOf = (f: Fact) => `${path.basename(f.file)} · ${f.sheet} l.${f.row} « ${f.label} »`;

  // ── 1. États détaillés (FinancialStatement) ───────────────────────────────────
  const FS_FIELDS: [string, string[]][] = [
    ['revenue', ['revenue', 'pnb']], ['value_added', ['value_added']], ['ebe', ['ebe', 'rbe']],
    ['operating_income', ['operating_income']], ['financial_income', ['financial_income']],
    ['ordinary_income', ['ordinary_income']], ['hao_income', ['hao_income']], ['income_tax', ['income_tax']],
    ['net_income', ['net_income']], ['total_assets', ['total_assets']], ['equity', ['equity']],
    ['equity_group_share', ['equity_group']], ['financial_debt_total', ['financial_debt']],
    ['cash_assets', ['cash_assets']], ['cash_liabilities', ['cash_liabilities']]
  ];
  // Postes de détail : leur périmètre varie d'une source à l'autre (créances totales ou clients seuls,
  // dotations avec ou sans provisions) → ils complètent la base, une différence est signalée sans corriger.
  const DETAIL_FIELDS: [string, string[]][] = [
    ['depreciation', ['depreciation']], ['fixed_assets', ['fixed_assets']], ['intangible_assets', ['intangible_assets']],
    ['tangible_assets', ['tangible_assets']], ['financial_assets', ['financial_assets']], ['inventory', ['inventory']],
    ['receivables', ['receivables']], ['current_assets', ['current_assets']], ['current_liabilities', ['current_liabilities']],
    ['trade_payables', ['trade_payables']], ['customer_advances', ['customer_advances']],
    ['tax_social_payables', ['tax_social_payables']], ['borrowings', ['borrowings']], ['minority_interests', ['minority_interests']],
    // Banques : colonnes ajoutées le 24/11/2026 (signe publié, charges négatives)
    ['interest_income', ['interest_income']], ['interest_charges', ['interest_charges']],
    ['commission_income', ['commission_income']], ['commission_charges', ['commission_charges']],
    ['general_expenses', ['general_expenses']], ['cost_of_risk', ['cost_of_risk']], ['pretax_income', ['pretax_income']],
    ['central_bank_cash', ['central_bank_cash']], ['government_securities', ['government_securities']],
    ['interbank_assets', ['interbank_assets']], ['customer_loans', ['loans']],
    ['interbank_liabilities', ['interbank_liabilities']], ['customer_deposits', ['deposits']],
    ['subordinated_debt', ['subordinated_debt']]
  ];
  const detailDiffs: string[] = [];
  const NEGATIVE_CHARGES = new Set(['interest_charges', 'commission_charges', 'general_expenses']);
  /**
   * Impôt en charge positive (convention de la base). Les classeurs le présentent tantôt en négatif,
   * tantôt en positif : le signe est déduit de RN = RAO (ou RAI pour une banque) + HAO − impôt ;
   * à défaut, la convention majoritaire des classeurs (négatif = charge).
   */
  const taxCharge = (t: string, y: number, p: string, f: Fact) => {
    const a = Math.abs(f.value);
    const rao = get(t, y, p, 'ordinary_income') ?? get(t, y, p, 'pretax_income');
    const rn = get(t, y, p, 'net_income');
    if (rao && rn) {
      const implied = rao.value + (get(t, y, p, 'hao_income')?.value ?? 0) - rn.value;
      if (close(implied, a, 0.05)) return a;
      if (close(implied, -a, 0.05)) return -a;
    }
    return -f.value;
  };
  const slots = new Set(keys.map(([t, y, p]) => `${t}|${y}|${p}`));
  for (const slot of [...slots].sort()) {
    const [t, ys, p] = slot.split('|');
    const y = Number(ys);
    const per = PERIOD_DB[p];
    if (!per) continue;
    const row = stBy.get(`${t}|${y}|${per}`);
    const data: Record<string, unknown> = {};
    for (const [field, metrics] of FS_FIELDS) {
      // Banque : le résultat avant impôt tient lieu de résultat des activités ordinaires
      let f = get(t, y, p, ...metrics);
      if (!f && field === 'ordinary_income' && isBank(t)) f = get(t, y, p, 'pretax_income');
      if (!f) continue;
      const v = field === 'income_tax' ? taxCharge(t, y, p, f) : f.value; // base : impôt en charge positive
      const old = row ? ((row as any)[field] as number | null) : null;
      if (old == null) {
        data[field] = v;
        changes.push({ table: 'FS', ticker: t, year: y, period: p, field, action: row ? 'complété' : 'ajout', old: null, value: v, src: srcOf(f) });
      } else if (!close(old, v, 0.02)) {
        data[field] = v;
        changes.push({ table: 'FS', ticker: t, year: y, period: p, field, action: 'corrigé', old, value: v, src: srcOf(f) });
      }
    }
    for (const [field, metrics] of DETAIL_FIELDS) {
      const f = get(t, y, p, ...metrics);
      let v: number | null = f ? (field === 'depreciation' ? Math.abs(f.value) : NEGATIVE_CHARGES.has(field) ? -Math.abs(f.value) : f.value) : null;
      // Coût du risque : signe déduit de RE = RBE + coût du risque quand les deux soldes sont connus
      if (f && field === 'cost_of_risk') {
        const re = get(t, y, p, 'operating_income'), rbe = get(t, y, p, 'rbe');
        if (re && rbe && close(re.value - rbe.value, -Math.abs(f.value), 0.05)) v = -Math.abs(f.value);
        else if (re && rbe && close(re.value - rbe.value, Math.abs(f.value), 0.05)) v = Math.abs(f.value);
      }
      let src = f ? srcOf(f) : '';
      // Actif immobilisé absent : somme des immobilisations incorporelles, corporelles, avances et financières
      if (v === null && field === 'fixed_assets') {
        const parts = ['intangible_assets', 'tangible_assets', 'fixed_advances', 'financial_assets'].map((m) => get(t, y, p, m));
        if (parts[1]) { v = parts.reduce((s, x) => s + (x?.value ?? 0), 0); src = 'somme des immobilisations du classeur'; }
      }
      if (v === null) continue;
      const old = row ? ((row as any)[field] as number | null) : null;
      if (old == null) {
        data[field] = v;
        changes.push({ table: 'FS', ticker: t, year: y, period: p, field, action: row ? 'complété' : 'ajout', old: null, value: v, src });
      } else if (!close(old, v, 0.02)) {
        detailDiffs.push(`${t} ${y} ${p} ${field} : base ${Math.round(old)} / classeur ${Math.round(v)}`);
      }
    }
    // Capitaux propres absents du classeur (seules les composantes sont données) : table annuelle de la base
    if (p === 'FY' && (row?.equity ?? data.equity) == null && !isBank(t)) {
      const a = anBy.get(`${t}|${y}`);
      if (a?.total_capitaux_propres != null) {
        data.equity = a.total_capitaux_propres;
        data.note = [row?.note, `capitaux propres repris de AnnualFinancials (absents du classeur)`].filter(Boolean).join(' | ');
        changes.push({ table: 'FS', ticker: t, year: y, period: p, field: 'equity', action: row ? 'complété' : 'ajout', old: null, value: a.total_capitaux_propres, src: 'AnnualFinancials (base)' });
      }
    }
    if (!Object.keys(data).length) continue;
    if (row) {
      const corr = changes.filter((c) => c.table === 'FS' && c.ticker === t && c.year === y && c.period === p && c.action === 'corrigé').map((c) => c.field);
      if (corr.length) data.note = [(data.note as string | undefined) ?? row.note, `${TODAY} corrigé d'après ${SOURCE} : ${corr.join(', ')}`].filter(Boolean).join(' | ');
      fsUpdate.set(row.id, data);
    } else {
      fsCreate.set(slot, { stock_ticker: t, year: y, period: per, source: SOURCE, ...data });
    }
  }

  // ── 2. Table annuelle (AnnualFinancials) ─────────────────────────────────────
  const AN_FIELDS: [string, string[]][] = [
    ['revenue', ['revenue', 'pnb']], ['net_income', ['net_income_group', 'net_income']],
    ['total_capitaux_propres', ['equity_group', 'equity']], ['total_dettes_financieres', ['financial_debt']],
    ['total_actif', ['total_assets']]
  ];
  // IRVM observé par titre : rapport dividende net en base / brut du classeur
  const grossDps = (t: string, y: number) => {
    const d = get(t, y, 'FY', 'dps_gross');
    if (d) return { v: d.value, f: d };
    const tot = get(t, y, 'FY', 'dividend_total');
    const sh = stockBy.get(t)?.shares_outstanding;
    return tot && sh ? { v: (tot.value * 1e6) / sh, f: tot } : null;
  };
  const netRatio = new Map<string, number>();
  for (const t of tickers) {
    const rs: number[] = [];
    for (const a of annual.filter((x) => x.stock_ticker === t && x.dividend)) {
      const g = grossDps(t, a.year);
      if (g && g.v > 0) { const r = a.dividend! / g.v; if (r >= 0.8 && r <= 0.95) rs.push(r); }
    }
    if (rs.length) netRatio.set(t, rs.sort((a, b) => a - b)[Math.floor(rs.length / 2)]);
  }
  const dividendSkipped: string[] = [];
  /**
   * La table annuelle tient le résultat et les capitaux propres PART DU GROUPE. Quand le classeur ne
   * donne que le consolidé, une base inférieure de même signe (entre 50 % et 98 % du consolidé) est
   * probablement la part du groupe : on la garde (Orange CI, Oragroup…).
   */
  const keptGroupShare: string[] = [];
  const maybeGroupShare = (field: string, f: Fact, old: number) => {
    if (!['net_income', 'total_capitaux_propres'].includes(field)) return false;
    if (f.metric === 'net_income_group' || f.metric === 'equity_group') return false;
    const r = old / f.value;
    const keep = r >= 0.5 && r <= 0.98;
    if (keep) keptGroupShare.push(`${f.file.replace('BRVM_base_titres_', '').replace('.xlsx', '')} ${f.year} ${field} : base ${Math.round(old)} gardée (consolidé ${Math.round(f.value)})`);
    return keep;
  };

  for (const t of tickers) {
    const years = [...new Set(keys.filter((k) => k[0] === t && k[2] === 'FY').map((k) => Number(k[1])))].sort();
    for (const y of years) {
      const row = anBy.get(`${t}|${y}`);
      const data: Record<string, unknown> = {};
      for (const [field, metrics] of AN_FIELDS) {
        const f = get(t, y, 'FY', ...metrics);
        if (!f) continue;
        const old = row ? ((row as any)[field] as number | null) : null;
        if (old == null) {
          data[field] = f.value;
          changes.push({ table: 'AN', ticker: t, year: y, period: 'FY', field, action: row ? 'complété' : 'ajout', old: null, value: f.value, src: srcOf(f) });
        } else if (!close(old, f.value, 0.02) && !(KEEP_ANNUAL[t] ?? []).includes(field) && !maybeGroupShare(field, f, old)) {
          data[field] = f.value;
          changes.push({ table: 'AN', ticker: t, year: y, period: 'FY', field, action: 'corrigé', old, value: f.value, src: srcOf(f) });
        }
      }
      // Dividende : NET en base, seulement complété
      const g = grossDps(t, y);
      if (g && g.v >= 0 && (row?.dividend == null) && !KEEP_DIVIDEND.has(t)) {
        const r = netRatio.get(t);
        if (g.v === 0) {
          data.dividend = 0;
          changes.push({ table: 'AN', ticker: t, year: y, period: 'FY', field: 'dividend', action: row ? 'complété' : 'ajout', old: null, value: 0, src: srcOf(g.f) });
        } else if (r) {
          const net = Math.round(g.v * r * 100) / 100;
          data.dividend = net;
          changes.push({ table: 'AN', ticker: t, year: y, period: 'FY', field: 'dividend', action: row ? 'complété' : 'ajout', old: null, value: net, src: `${srcOf(g.f)} × ${r.toFixed(3)} (net)` });
        } else dividendSkipped.push(`${t} ${y} (brut ${g.v.toFixed(1)} F, taux d'IRVM du titre inconnu)`);
      }
      if (!Object.keys(data).length) continue;
      if (row) anUpdate.set(row.id, data);
      else {
        const s = stockBy.get(t);
        if (!s) continue;
        anCreate.set(`${t}|${y}`, { stock_ticker: t, year: y, stockId: s.id, ...data });
      }
    }
  }

  // Ratios dérivés recalculés sur les lignes annuelles touchées (et la croissance de l'année suivante)
  const merged = new Map<string, Record<string, any>>();
  for (const a of annual) merged.set(`${a.stock_ticker}|${a.year}`, { ...a });
  for (const [id, d] of anUpdate) { const a = annual.find((x) => x.id === id)!; Object.assign(merged.get(`${a.stock_ticker}|${a.year}`)!, d); }
  for (const [k, d] of anCreate) merged.set(k, { ...d });
  const touched = new Set([...[...anUpdate.keys()].map((id) => { const a = annual.find((x) => x.id === id)!; return `${a.stock_ticker}|${a.year}`; }), ...anCreate.keys()]);
  const derivedTargets = new Set<string>();
  for (const k of touched) { derivedTargets.add(k); const [t, y] = k.split('|'); if (merged.has(`${t}|${Number(y) + 1}`)) derivedTargets.add(`${t}|${Number(y) + 1}`); }
  let derivedCount = 0;
  for (const k of derivedTargets) {
    const [t, ys] = k.split('|'); const y = Number(ys);
    const r = merged.get(k)!, prev = merged.get(`${t}|${y - 1}`);
    const orig = annual.find((a) => a.stock_ticker === t && a.year === y);
    const d: Record<string, number | null> = {};
    const g = (cur: number | null | undefined, old: number | null | undefined) => (cur != null && old != null && old > 0 ? Math.round((cur / old - 1) * 10000) / 100 : null);
    d.revenue_growth = g(r.revenue, prev?.revenue);
    d.net_income_growth = g(r.net_income, prev?.net_income);
    if (touched.has(k)) {
      const ni = r.net_income, cp = r.total_capitaux_propres, ta = r.total_actif, rev = r.revenue;
      d.roe = ni != null && cp > 0 ? Math.round((ni / cp) * 10000) / 100 : null;
      d.roa = ni != null && ta > 0 ? Math.round((ni / ta) * 10000) / 100 : null;
      d.net_margin = ni != null && rev > 0 ? Math.round((ni / rev) * 10000) / 100 : null;
      // BPA : nombre de titres implicite de l'ancienne ligne si cohérent, sinon nombre actuel
      const impliedShares = orig?.eps && orig?.net_income && Math.sign(orig.eps) === Math.sign(orig.net_income) && Math.abs(orig.net_income) > 1 ? (orig.net_income * 1e6) / orig.eps : null;
      const sh = impliedShares && impliedShares > 0 ? impliedShares : stockBy.get(t)?.shares_outstanding;
      d.eps = ni != null && sh ? Math.round(((ni * 1e6) / sh) * 100) / 100 : null;
    }
    const target = orig ? anUpdate.get(orig.id) ?? {} : anCreate.get(k)!;
    let changed = false;
    for (const [f, v] of Object.entries(d)) {
      if (v == null) continue;
      const cur = orig ? (orig as any)[f] : undefined;
      if (cur == null || !close(cur, v, 0.005)) { target[f] = v; changed = true; }
    }
    if (changed) { derivedCount += 1; if (orig && !anUpdate.has(orig.id)) anUpdate.set(orig.id, target); }
  }

  // ── Rapport ───────────────────────────────────────────────────────────────────
  const by = (pred: (c: Change) => boolean) => changes.filter(pred).length;
  console.log(`\nIMPORT « base etat fin » — ${APPLY ? 'ÉCRITURE' : 'SIMULATION (aucune écriture)'}${ONLY ? ` — ${ONLY}` : ''}`);
  console.log(`Titres : ${tickers.length} (ETI exclu : classeur en USD)`);
  console.log(`\nFinancialStatement : ${fsCreate.size} lignes créées, ${fsUpdate.size} lignes modifiées`);
  const per = (p: string) => [...fsCreate.values()].filter((d) => d.period === p).length;
  console.log(`  lignes créées par période : exercice ${per('FY')} · T1 ${per('T1')} · S1 ${per('S1')} · 9M ${per('M9')}`);
  console.log(`  valeurs : ${by((c) => c.table === 'FS' && c.action === 'ajout')} ajoutées (lignes neuves), ${by((c) => c.table === 'FS' && c.action === 'complété')} complétées, ${by((c) => c.table === 'FS' && c.action === 'corrigé')} corrigées`);
  console.log(`AnnualFinancials : ${anCreate.size} lignes créées, ${anUpdate.size} lignes modifiées (dont ratios dérivés recalculés sur ${derivedCount})`);
  console.log(`  valeurs : ${by((c) => c.table === 'AN' && c.action === 'ajout')} ajoutées, ${by((c) => c.table === 'AN' && c.action === 'complété')} complétées, ${by((c) => c.table === 'AN' && c.action === 'corrigé')} corrigées`);
  const banks = tickers.filter(isBank);
  console.log(`Banques : ${banks.length} titres, ${[...fsCreate.values()].filter((d) => isBank(d.stock_ticker as string)).length} lignes d'états détaillés créées (PNB, RBE, RE, RAI, RN, bilan)`);

  console.log('\nCORRECTIONS (base → classeur) :');
  for (const c of changes.filter((x) => x.action === 'corrigé').sort((a, b) => (a.ticker + a.table + a.year).localeCompare(b.ticker + b.table + b.year))) {
    console.log(`  ${c.ticker.padEnd(6)} ${c.table} ${c.year} ${c.period.padEnd(2)} ${c.field.padEnd(24)} ${String(Math.round((c.old ?? 0) * 10) / 10).padStart(12)} → ${String(Math.round(c.value * 10) / 10).padStart(12)}   ${c.src}`);
  }
  console.log('\nDIVIDENDES complétés (net) :');
  for (const c of changes.filter((x) => x.field === 'dividend')) console.log(`  ${c.ticker} ${c.year} : ${c.value} F  (${c.src})`);
  if (dividendSkipped.length) console.log('  non complétés : ' + dividendSkipped.join(' ; '));
  console.log(`\nPART DU GROUPE probable gardée en base (${keptGroupShare.length}) :`);
  for (const k of keptGroupShare) console.log('  ' + k);
  console.log(`\nPOSTES DE DÉTAIL différents de la base, NON corrigés (${detailDiffs.length}) :`);
  for (const k of detailDiffs.slice(0, 60)) console.log('  ' + k);
  if (detailDiffs.length > 60) console.log(`  … ${detailDiffs.length - 60} autres dans le rapport`);

  console.log('\nPar titre (FS créées / FS modifiées / AN créées / AN modifiées) :');
  const line = tickers.map((t) => {
    const a = [...fsCreate.values()].filter((d) => d.stock_ticker === t).length;
    const b = [...fsUpdate.keys()].filter((id) => statements.find((s) => s.id === id)?.stock_ticker === t).length;
    const c = [...anCreate.values()].filter((d) => d.stock_ticker === t).length;
    const d = [...anUpdate.keys()].filter((id) => annual.find((s) => s.id === id)?.stock_ticker === t).length;
    return `${t} ${a}/${b}/${c}/${d}`;
  });
  for (let i = 0; i < line.length; i += 6) console.log('  ' + line.slice(i, i + 6).map((x) => x.padEnd(19)).join(''));

  const reportPath = path.join(__dirname, `rapport-${APPLY ? 'import' : 'simulation'}-${TODAY}.json`);
  fs.writeFileSync(reportPath, JSON.stringify({ changes, dividendSkipped, keptGroupShare, detailDiffs }, null, 1));
  console.log(`\nDétail : ${reportPath}`);

  if (!APPLY) { await prisma.$disconnect(); return; }

  // ── Écriture, après sauvegarde ──────────────────────────────────────────────
  const backupDir = path.join(__dirname, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = {
    at: new Date().toISOString(),
    updatedStatements: statements.filter((s) => fsUpdate.has(s.id)),
    updatedAnnual: annual.filter((a) => anUpdate.has(a.id)),
    createdStatementIds: [] as string[],
    createdAnnualIds: [] as string[]
  };
  const backupPath = path.join(backupDir, `sauvegarde-${backup.at.replace(/[:.]/g, '-')}.json`);
  const save = () => fs.writeFileSync(backupPath, JSON.stringify(backup));
  save();
  for (const [id, data] of fsUpdate) await prisma.financialStatement.update({ where: { id }, data });
  for (const [id, data] of anUpdate) await prisma.annualFinancials.update({ where: { id }, data });
  for (const data of fsCreate.values()) { const r = await prisma.financialStatement.create({ data: data as any }); backup.createdStatementIds.push(r.id); }
  save();
  for (const data of anCreate.values()) { const r = await prisma.annualFinancials.create({ data: data as any }); backup.createdAnnualIds.push(r.id); }
  save();
  console.log(`\nÉcrit. Sauvegarde : ${backupPath}`);
  await prisma.$disconnect();
})();
