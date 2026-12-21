// Rapport PDF d'un portefeuille (formule Pro) : valeur, courbe face au BRVM Composite, positions, dividendes.
// Constat chiffré uniquement : aucune recommandation, y compris sur un portefeuille réel.

import PDFDocument from 'pdfkit';
import type { PerformanceReport } from './performance.service';

const NAVY = '#14213d', BRAND = '#f28c28', SLATE = '#64748b', LINE = '#e2e8f0', SOFT = '#f4f6fa', GREEN = '#15803d', RED = '#b91c1c';
const M = 44; // marge
const W = 595.28 - 2 * M; // largeur utile A4

// Les polices intégrées au PDF ne connaissent ni les espaces fines ni le signe moins typographique
const clean = (s: string) => s.replace(/[\u202f\u00a0\u2009]/g, ' ').replace(/\u2212/g, '-');
const int = (n: number) => clean(Math.round(n).toLocaleString('fr-FR'));
const fcfa = (n: number) => `${int(n)} FCFA`;
const dec = (n: number, d = 2) => clean(n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n: number | null, d = 2) => (n === null ? '—' : `${n > 0 ? '+' : ''}${dec(n, d)} %`);
const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
const tone = (n: number | null) => (n === null || n === 0 ? NAVY : n > 0 ? GREEN : RED);

type Doc = InstanceType<typeof PDFDocument>;
interface Column { label: string; width: number; align?: 'left' | 'right' }
interface Cell { text: string; color?: string; bold?: boolean }

function room(doc: Doc, height: number) {
  if (doc.y + height > doc.page.height - 70) doc.addPage();
}

function heading(doc: Doc, text: string, note?: string) {
  room(doc, 90);
  doc.moveDown(0.9).font('Helvetica-Bold').fontSize(13).fillColor(NAVY).text(text, M);
  if (note) doc.moveDown(0.15).font('Helvetica').fontSize(8.5).fillColor(SLATE).text(note, M, doc.y, { width: W });
  doc.moveDown(0.5);
}

function table(doc: Doc, columns: Column[], rows: (string | Cell)[][]) {
  const ROW = 17;
  const header = () => {
    const y = doc.y;
    doc.rect(M, y, W, ROW).fill(SOFT);
    let x = M;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(SLATE);
    for (const c of columns) {
      doc.text(c.label, x + 5, y + 5, { width: c.width - 10, align: c.align ?? 'left', lineBreak: false });
      x += c.width;
    }
    doc.y = y + ROW;
  };
  room(doc, ROW * 3);
  header();
  for (const row of rows) {
    if (doc.y + ROW > doc.page.height - 70) { doc.addPage(); header(); }
    const y = doc.y;
    let x = M;
    row.forEach((value, i) => {
      const cell: Cell = typeof value === 'string' ? { text: value } : value;
      const c = columns[i];
      doc.font(cell.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(cell.color ?? NAVY);
      let text = clean(cell.text);
      while (doc.widthOfString(text) > c.width - 10 && text.length > 2) text = `${text.slice(0, -2).trimEnd()}…`;
      doc.text(text, x + 5, y + 5, { width: c.width - 10, align: c.align ?? 'left', lineBreak: false });
      x += c.width;
    });
    doc.moveTo(M, y + ROW).lineTo(M + W, y + ROW).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.y = y + ROW;
  }
  doc.x = M;
}

function chart(doc: Doc, r: PerformanceReport) {
  const H = 170, left = M + 34, width = W - 34, top = doc.y;
  const values = r.series.flatMap(p => (p.composite === null ? [p.portfolio] : [p.portfolio, p.composite]));
  const lo = Math.min(...values), hi = Math.max(...values), pad = Math.max((hi - lo) * 0.08, 1);
  const min = lo - pad, max = hi + pad;
  const x = (i: number) => left + (i / (r.series.length - 1)) * width;
  const y = (v: number) => top + H - ((v - min) / (max - min)) * H;

  doc.font('Helvetica').fontSize(7.5);
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4;
    doc.moveTo(left, y(v)).lineTo(left + width, y(v)).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.fillColor(SLATE).text(dec(v, 0), M, y(v) - 4, { width: 28, align: 'right', lineBreak: false });
  }
  const curve = (pick: (p: PerformanceReport['series'][number]) => number | null, color: string, lineWidth: number) => {
    let open = false;
    r.series.forEach((p, i) => {
      const v = pick(p);
      if (v === null) return;
      if (open) doc.lineTo(x(i), y(v)); else { doc.moveTo(x(i), y(v)); open = true; }
    });
    if (open) doc.lineWidth(lineWidth).lineJoin('round').strokeColor(color).stroke();
  };
  curve(p => p.composite, NAVY, 1.2);
  curve(p => p.portfolio, BRAND, 2);

  const under = top + H + 6;
  const first = r.series[0], last = r.series[r.series.length - 1];
  doc.fillColor(SLATE).text(day(first.date), left, under, { lineBreak: false });
  doc.text(day(last.date), left, under, { width, align: 'right', lineBreak: false });
  const legend = under + 14;
  doc.rect(left, legend + 2, 12, 3).fill(BRAND);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(NAVY).text(`Portefeuille ${dec(last.portfolio, 1)}`, left + 17, legend - 1, { lineBreak: false });
  if (last.composite !== null) {
    doc.rect(left + 130, legend + 2, 12, 3).fill(NAVY);
    doc.fillColor(NAVY).text(`BRVM Composite ${dec(last.composite, 1)}`, left + 147, legend - 1, { lineBreak: false });
  }
  doc.x = M;
  doc.y = legend + 14;
}

export function performancePdf(r: PerformanceReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margins: { top: 48, bottom: 40, left: M, right: M }, bufferPages: true,
      info: { Title: `Portefeuille ${r.name}`, Author: 'AfriBourse', Subject: 'Rapport de portefeuille' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // En-tête
    doc.rect(0, 0, doc.page.width, 84).fill(NAVY);
    doc.rect(0, 84, doc.page.width, 3).fill(BRAND);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(BRAND).text('AFRIBOURSE', M, 22, { lineBreak: false });
    doc.fontSize(18).fillColor('#ffffff').text(clean(r.name), M, 36, { width: W, height: 22, ellipsis: true, lineBreak: false });
    doc.font('Helvetica').fontSize(9).fillColor('#cbd5e1')
      .text(`${r.kind === 'real' ? 'Portefeuille réel, données déclarées par son titulaire' : 'Portefeuille simulé'} · cours du ${day(r.priceDate)}`, M, 62, { lineBreak: false });
    doc.x = M;
    doc.y = 104;

    // Chiffres clés
    const invested = r.positions.reduce((s, p) => s + p.marketValue, 0);
    const latent = invested - r.costBasis;
    const tiles: [string, string, string?][] = [
      ['Valeur totale', fcfa(r.totalValue)],
      ['Titres', fcfa(invested)],
      ['Espèces', fcfa(r.cash)],
      ['Plus ou moins-value latente', `${latent > 0 ? '+' : ''}${fcfa(latent)}`, tone(Math.round(latent))],
    ];
    const tw = W / tiles.length, ty = doc.y;
    tiles.forEach(([label, value, color], i) => {
      doc.font('Helvetica').fontSize(8).fillColor(SLATE).text(label, M + i * tw, ty, { width: tw - 8, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(11.5).fillColor(color ?? NAVY).text(value, M + i * tw, ty + 13, { width: tw - 8, lineBreak: false });
    });
    doc.x = M;
    doc.y = ty + 32;

    // Performance
    heading(doc, 'Performance face au BRVM Composite', r.basis === 'total'
      ? 'Valeur totale du portefeuille (espèces comprises) depuis le premier ordre, base 100. Dividendes non comptés, comme dans l’indice.'
      : 'Titres détenus, sans l’effet des apports et des retraits, base 100 au premier mouvement. Dividendes non comptés, comme dans l’indice.');
    if (r.series.length < 2) {
      doc.font('Helvetica').fontSize(9.5).fillColor(NAVY).text('Pas encore assez de séances pour tracer une courbe.', M);
    } else {
      room(doc, 230);
      chart(doc, r);
      doc.moveDown(0.4);
      table(doc, [
        { label: 'Période', width: W * 0.4 }, { label: 'Portefeuille', width: W * 0.2, align: 'right' },
        { label: 'BRVM Composite', width: W * 0.2, align: 'right' }, { label: 'Écart (points)', width: W * 0.2, align: 'right' },
      ], r.periods.filter(p => p.portfolio !== null).map(p => [
        p.label, { text: pct(p.portfolio), color: tone(p.portfolio), bold: true }, pct(p.composite),
        { text: p.gap === null ? '—' : `${p.gap > 0 ? '+' : ''}${dec(p.gap)}`, color: tone(p.gap) },
      ]));
    }

    // Positions
    if (r.positions.length) {
      heading(doc, `Positions (${r.positions.length})`);
      table(doc, [
        { label: 'Titre', width: W * 0.33 }, { label: 'Quantité', width: W * 0.1, align: 'right' }, { label: 'Prix de revient', width: W * 0.14, align: 'right' },
        { label: 'Cours', width: W * 0.11, align: 'right' }, { label: 'Valeur (FCFA)', width: W * 0.15, align: 'right' },
        { label: 'Écart', width: W * 0.1, align: 'right' }, { label: 'Poids', width: W * 0.07, align: 'right' },
      ], r.positions.map(p => [
        { text: `${p.ticker}  ${p.name}` }, dec(p.quantity, Number.isInteger(p.quantity) ? 0 : 2), int(p.averageCost), int(p.lastPrice), int(p.marketValue),
        { text: pct(p.gainPct, 1), color: tone(p.gainPct) }, `${dec(p.weight, 0)} %`,
      ]));
    }

    // Dividendes
    const d = r.dividends;
    room(doc, 160);
    heading(doc, 'Dividendes', `Montants nets d'IRVM, vérifiés sur les avis de la BRVM, à partir de ${d.since}.${r.kind === 'simulated' ? ' Dans un portefeuille simulé, ils ne sont pas ajoutés aux espèces.' : ''}`);
    table(doc, [{ label: '', width: W * 0.7 }, { label: 'FCFA', width: W * 0.3, align: 'right' }], [
      ['Perçus depuis le début', { text: int(d.receivedTotal), bold: true }],
      ['Dont détachés sur les 12 derniers mois', int(d.receivedLast12m)],
      ['Annoncés ou en attente de paiement', int(d.pending.reduce((s, x) => s + x.total, 0))],
      [`Estimation sur 12 mois, si chaque titre reverse le même montant${d.yieldOnCost !== null ? ` (${dec(d.yieldOnCost, 1)} % du prix de revient)` : ''}`, int(d.expectedTotal)],
    ]);
    const lines = [...d.pending, ...d.received].slice(0, 25);
    if (lines.length) {
      doc.moveDown(0.8);
      table(doc, [
        { label: 'Titre', width: W * 0.36 }, { label: 'Détachement', width: W * 0.15 }, { label: 'Paiement', width: W * 0.15 },
        { label: 'Quantité', width: W * 0.1, align: 'right' }, { label: 'Net/action', width: W * 0.12, align: 'right' }, { label: 'Total', width: W * 0.12, align: 'right' },
      ], lines.map(x => [`${x.ticker}  ${x.name}`, day(x.exDate), day(x.paymentDate), dec(x.quantity, Number.isInteger(x.quantity) ? 0 : 2), dec(x.amount), { text: int(x.total), bold: true }]));
    }

    // Pied de page sur toutes les pages
    const { start, count } = doc.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // sans quoi écrire dans la marge ouvre une page de plus
      const y = doc.page.height - 34;
      doc.font('Helvetica').fontSize(7.5).fillColor(SLATE)
        .text('Analyse informative, pas un conseil en investissement réglementé. Les performances passées ne préjugent pas de l’avenir.', M, y, { width: W - 60, lineBreak: false });
      doc.text(`${i - start + 1} / ${count}`, M, y, { width: W, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
