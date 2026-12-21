// Export Excel des comptes d'un titre (formule Pro) : exercices complets, bilan, ratios en formules
// Excel vivantes et arrêtés intermédiaires. Mêmes postes et mêmes libellés que la fiche du titre
// (afribourse/src/components/stock/DetailedStatements.tsx).

import ExcelJS from 'exceljs';
import prisma from '../config/prisma';

type Field = string;
interface Line { label: string; field?: Field; sign?: 1 | -1; style?: 'total' | 'sub' | 'header' }

const L = (label: string, field: Field, style?: Line['style'], sign: 1 | -1 = 1): Line => ({ label, field, style, sign });
const H = (label: string): Line => ({ label, style: 'header' });

const CORPORATE_INCOME: Line[] = [
  L("Chiffre d'affaires", 'revenue', 'total'), L('Valeur ajoutée', 'value_added'), L("Excédent brut d'exploitation (EBE)", 'ebe', 'sub'),
  L('Dotations aux amortissements et provisions', 'depreciation', undefined, -1), L("Résultat d'exploitation", 'operating_income', 'total'),
  L('Résultat financier', 'financial_income'), L('Résultat des activités ordinaires', 'ordinary_income', 'sub'),
  L('Résultat hors activités ordinaires', 'hao_income'), L('Impôt sur le résultat', 'income_tax', undefined, -1), L('Résultat net', 'net_income', 'total'),
];
const BANK_INCOME: Line[] = [
  L('Intérêts et produits assimilés', 'interest_income'), L('Intérêts et charges assimilées', 'interest_charges'),
  L('Commissions (produits)', 'commission_income'), L('Commissions (charges)', 'commission_charges'), L('Produit net bancaire (PNB)', 'revenue', 'total'),
  L("Charges générales d'exploitation", 'general_expenses'), L("Résultat brut d'exploitation", 'ebe', 'sub'), L('Coût du risque', 'cost_of_risk'),
  L("Résultat d'exploitation", 'operating_income', 'sub'), L('Résultat avant impôt', 'pretax_income', 'sub'),
  L('Impôt sur les bénéfices', 'income_tax', undefined, -1), L('Résultat net', 'net_income', 'total'),
];
const CORPORATE_BALANCE: Line[] = [
  H('Actif'), L('Immobilisations incorporelles', 'intangible_assets'), L('Immobilisations corporelles', 'tangible_assets'),
  L('Immobilisations financières', 'financial_assets'), L('Actif immobilisé', 'fixed_assets', 'sub'), L('Stocks', 'inventory'),
  L('Créances', 'receivables'), L('Actif circulant', 'current_assets', 'sub'), L('Trésorerie - actif', 'cash_assets'), L('Total actif', 'total_assets', 'total'),
  H('Passif'), L('Capitaux propres', 'equity', 'sub'), L('dont part du groupe', 'equity_group_share'), L('Intérêts minoritaires', 'minority_interests'),
  L('Dettes financières et ressources assimilées', 'financial_debt_total'), L('Fournisseurs', 'trade_payables'), L('Clients, avances reçues', 'customer_advances'),
  L('Dettes fiscales et sociales', 'tax_social_payables'), L('Passif circulant', 'current_liabilities', 'sub'), L('Trésorerie - passif', 'cash_liabilities'),
];
const BANK_BALANCE: Line[] = [
  H('Actif'), L('Caisse, banque centrale, CCP', 'central_bank_cash'), L('Effets publics et valeurs assimilées', 'government_securities'),
  L('Créances interbancaires', 'interbank_assets'), L('Crédits à la clientèle', 'customer_loans', 'sub'),
  L('Immobilisations incorporelles', 'intangible_assets'), L('Immobilisations corporelles', 'tangible_assets'), L('Total actif', 'total_assets', 'total'),
  H('Passif'), L('Dettes interbancaires', 'interbank_liabilities'), L('Dépôts de la clientèle', 'customer_deposits', 'sub'),
  L('Emprunts et titres subordonnés', 'subordinated_debt'), L('Capitaux propres', 'equity', 'total'),
];

const NAVY = 'FF0B375C', ORANGE = 'FFF28A1F', PALE = 'FFEEF3F8';
const PERIOD_LABEL: Record<string, string> = { T1: 'T1 (31 mars)', S1: 'S1 (30 juin)', M9: '9 mois (30 sept.)' };
const PERIOD_RANK: Record<string, number> = { T1: 1, S1: 2, M9: 3 };
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

type Row = { year: number; period: string } & Record<string, unknown>;
const cellValue = (row: Row | undefined, l: Line): number | null => {
  const v = row && l.field ? num(row[l.field]) ?? (l.field === 'pretax_income' ? num(row.ordinary_income) : null) : null;
  if (v === null) return null;
  return l.sign === -1 ? (l.field === 'depreciation' ? -Math.abs(v) : -v) : v;
};

function header(ws: ExcelJS.Worksheet, title: string, subtitle: string, heads: (string | number)[]) {
  ws.addRow([title]).font = { bold: true, size: 14, color: { argb: NAVY } };
  ws.addRow([subtitle]).font = { italic: true, size: 9, color: { argb: 'FF64748B' } };
  ws.addRow([]);
  const r = ws.addRow(heads);
  r.eachCell((c, i) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    c.alignment = { horizontal: i === 1 ? 'left' : 'right' };
  });
  ws.getColumn(1).width = 46;
  for (let i = 2; i <= heads.length; i++) ws.getColumn(i).width = 14;
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4 }];
}

/** Écrit les postes renseignés ; renvoie la ligne Excel de chaque poste, pour les formules des ratios. */
function statementSheet(wb: ExcelJS.Workbook, name: string, title: string, lines: Line[], fy: Row[]): Map<Field, number> {
  const ws = wb.addWorksheet(name);
  header(ws, title, 'Montants en millions de FCFA, comptes publiés', ['En millions de FCFA', ...fy.map((r) => r.year)]);
  const at = new Map<Field, number>();
  for (const l of lines) {
    if (l.style === 'header') { ws.addRow([l.label]).font = { bold: true, color: { argb: ORANGE } }; continue; }
    const values = fy.map((r) => cellValue(r, l));
    if (values.every((v) => v === null)) continue;
    const row = ws.addRow([l.label, ...values]);
    row.eachCell((c, i) => { if (i > 1) c.numFmt = '#,##0;[Red]-#,##0'; });
    if (l.style) row.font = { bold: true };
    if (l.style === 'total') row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALE } }; });
    at.set(l.field!, row.number);
  }
  return at;
}

export async function buildStatementsWorkbook(symbol: string): Promise<Buffer | null> {
  const [stock, statements, annual] = await Promise.all([
    prisma.stock.findUnique({ where: { symbol }, select: { company_name: true, sector: true, shares_outstanding: true } }),
    prisma.financialStatement.findMany({ where: { stock_ticker: symbol }, orderBy: [{ year: 'asc' }] }),
    prisma.annualFinancials.findMany({ where: { stock_ticker: symbol }, orderBy: { year: 'asc' } }),
  ]);
  if (!stock || (!statements.length && !annual.length)) return null;
  const isBank = (stock.sector ?? '').includes('Financ');
  const rows = statements as unknown as Row[];
  const fy = rows.filter((r) => r.period === 'FY');
  const interim = rows.filter((r) => r.period !== 'FY').sort((a, b) => a.year - b.year || PERIOD_RANK[a.period] - PERIOD_RANK[b.period]);
  const name = `${symbol} — ${stock.company_name}`;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'AfriBourse';
  wb.created = new Date();

  // 1. Indicateurs par exercice (la série la plus longue)
  if (annual.length) {
    const ws = wb.addWorksheet('Indicateurs');
    header(ws, name, 'Montants en millions de FCFA ; bénéfice et dividende par action en FCFA', [
      'Exercice', isBank ? 'PNB' : "Chiffre d'affaires", 'Croissance', 'Résultat net', 'Croissance', 'Marge nette', 'BNPA', 'Dividende net', 'PER', 'Capitaux propres', 'Total actif', 'Dettes financières', 'ROE', 'ROA',
    ]);
    ws.getColumn(1).width = 12;
    annual.forEach((a, i) => {
      const n = ws.rowCount + 1;
      const growth = (col: string, cur: number | null, prev: number | null) =>
        i > 0 && cur !== null && prev !== null && prev > 0 && annual[i - 1].year === a.year - 1 ? { formula: `${col}${n}/${col}${n - 1}-1` } : null;
      const ratio = (a1: string, b1: string, x: number | null, y: number | null) => (x !== null && y !== null && y > 0 ? { formula: `${a1}${n}/${b1}${n}` } : null);
      const prev = annual[i - 1];
      const row = ws.addRow([
        a.year, num(a.revenue), growth('B', num(a.revenue), num(prev?.revenue)), num(a.net_income), growth('D', num(a.net_income), num(prev?.net_income)),
        ratio('D', 'B', num(a.net_income), num(a.revenue)), num(a.eps), num(a.dividend), num(a.pe_ratio),
        num(a.total_capitaux_propres), num(a.total_actif), num(a.total_dettes_financieres),
        ratio('D', 'J', num(a.net_income), num(a.total_capitaux_propres)), ratio('D', 'K', num(a.net_income), num(a.total_actif)),
      ]);
      const fmt: Record<number, string> = { 3: '0.0%', 5: '0.0%', 6: '0.0%', 13: '0.0%', 14: '0.0%', 7: '#,##0.00', 8: '#,##0.00', 9: '0.0' };
      row.eachCell((c, k) => { if (k > 1) c.numFmt = fmt[k] ?? '#,##0;[Red]-#,##0'; });
    });
  }

  // 2. États détaillés et ratios calculés dessus
  if (fy.length) {
    const IS = 'Compte de résultat', BS = 'Bilan';
    const is = statementSheet(wb, IS, name, isBank ? BANK_INCOME : CORPORATE_INCOME, fy);
    const bs = statementSheet(wb, BS, name, isBank ? BANK_BALANCE : CORPORATE_BALANCE, fy);
    const ws = wb.addWorksheet('Ratios');
    header(ws, name, 'Ratios calculés par formule à partir des onglets « Compte de résultat » et « Bilan »', ['Ratio', ...fy.map((r) => r.year)]);
    const col = (i: number) => ws.getColumn(i + 2).letter;
    const ref = (f: Field, i: number): string | null => {
      const sheet = is.has(f) ? IS : bs.has(f) ? BS : null;
      return sheet && num(fy[i][f]) !== null ? `'${sheet}'!${col(i)}${(is.get(f) ?? bs.get(f))!}` : null;
    };
    const add = (label: string, make: (i: number) => string | null, fmt = '0.0%') => {
      const values = fy.map((_, i) => { const f = make(i); return f ? { formula: f } : null; });
      if (values.every((x) => x === null)) return;
      ws.addRow([label, ...values]).eachCell((c, k) => { if (k > 1) c.numFmt = fmt; });
    };
    const div = (a: Field, b: Field, s = '') => (i: number) => { const x = ref(a, i), y = ref(b, i); return x && y && num(fy[i][b])! > 0 ? `${s}${x}/${y}` : null; };
    add(isBank ? 'Croissance du PNB' : "Croissance du chiffre d'affaires", (i) =>
      i > 0 && fy[i - 1].year === fy[i].year - 1 && ref('revenue', i) && ref('revenue', i - 1) && num(fy[i - 1].revenue)! > 0 ? `${ref('revenue', i)}/${ref('revenue', i - 1)}-1` : null);
    if (isBank) {
      add("Coefficient d'exploitation (charges générales / PNB)", div('general_expenses', 'revenue', '-'));
      add('Coût du risque / PNB', div('cost_of_risk', 'revenue', '-'));
    } else {
      add("Marge d'EBE", div('ebe', 'revenue'));
      add("Marge d'exploitation", div('operating_income', 'revenue'));
    }
    add('Marge nette', div('net_income', 'revenue'));
    add('Rentabilité des capitaux propres (ROE)', div('net_income', 'equity'));
    add("Rentabilité de l'actif (ROA)", div('net_income', 'total_assets'));
    if (isBank) {
      add('Crédits / dépôts', div('customer_loans', 'customer_deposits'));
      add('Capitaux propres / total actif', div('equity', 'total_assets'));
    } else {
      add('Dette nette / capitaux propres', (i) => {
        const d = ref('financial_debt_total', i), e = ref('equity', i);
        if (!d || !e || num(fy[i].equity)! <= 0) return null;
        return `(${d}${ref('cash_liabilities', i) ? `+${ref('cash_liabilities', i)}` : ''}${ref('cash_assets', i) ? `-${ref('cash_assets', i)}` : ''})/${e}`;
      }, '0.00');
    }
  }

  // 3. Arrêtés intermédiaires (cumul depuis le 1er janvier)
  if (interim.length) {
    const ws = wb.addWorksheet('Arrêtés intermédiaires');
    header(ws, name, 'Cumul depuis le 1er janvier, en millions de FCFA', ['Arrêté', 'Exercice', isBank ? 'PNB' : "Chiffre d'affaires", "Résultat d'exploitation", 'Résultat net']);
    ws.getColumn(1).width = 22;
    for (const r of interim) {
      ws.addRow([PERIOD_LABEL[r.period] ?? r.period, r.year, num(r.revenue), num(r.operating_income), num(r.net_income)])
        .eachCell((c, k) => { if (k > 2) c.numFmt = '#,##0;[Red]-#,##0'; });
    }
  }

  const about = wb.addWorksheet('À propos');
  about.getColumn(1).width = 110;
  for (const t of [
    `${name} — export AfriBourse du ${new Date().toLocaleDateString('fr-FR', { timeZone: 'UTC' })}`,
    'Source : comptes publiés par la société sur brvm.org, saisis par AfriBourse.',
    'Une case vide signifie que la donnée n’a pas été publiée ou n’est pas encore saisie ; ce n’est jamais un zéro.',
    'Le dividende est net d’impôt (IRVM). Le PER est calculé sur le cours de clôture de l’exercice.',
    'Document d’information : il ne constitue pas un conseil en investissement.',
  ]) about.addRow([t]).alignment = { wrapText: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
