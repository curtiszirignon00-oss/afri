// backend/src/controllers/real-portfolio.controller.ts
// Portefeuille réel importé — surface distincte du portefeuille de simulation.

import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { log } from '../config/logger';
import * as service from '../services/real-portfolio/real-portfolio.service';
import { RealPortfolioError } from '../services/real-portfolio/real-portfolio.service';
import { getDiscoveryState, recordDiscoveryEvent } from '../services/real-portfolio/discovery.service';
import { parseStatementFile, toDraftRows } from '../services/real-portfolio/parsers';
import { toIso } from '../services/real-portfolio/dates';
import { DOCUMENT_MIME, DocumentExtractionError, extractFromDocument } from '../services/real-portfolio/document-extractor';
import type { DraftRow } from '../services/real-portfolio/types';
import { limitsFor } from '../services/entitlements.service';
import { portfolioIncluded } from '../services/planAllowance.service';
import { trackAIFeature } from '../ai/aiAnalytics.service';

const uid = (req: Request) => (req as any).user?.id as string;
const OBJECT_ID = /^[a-f0-9]{24}$/;
/** Portefeuille visé (?portfolioId=). Absent : le plus ancien de l'utilisateur. */
const pid = (req: Request): string | null => {
  const v = req.query.portfolioId;
  if (v === undefined || v === '') return null;
  if (typeof v !== 'string' || !OBJECT_ID.test(v)) throw new RealPortfolioError(400, 'Identifiant de portefeuille invalide.');
  return v;
};

// ─── Schémas ───────────────────────────────────────────────────────────────

const num = z.number().finite().nullable();
const rowSchema = z.object({
  rowId: z.string().min(1).max(40),
  ticker: z.string().max(120),
  side: z.enum(['OPENING', 'BUY', 'SELL']),
  date: z.string().max(20),
  quantity: num,
  price: num,
  fees: num.optional(),
  existingId: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  splitAdjusted: z.boolean().optional(),
  originalQuantity: num.optional(),
  originalPrice: num.optional(),
  note: z.string().max(500).nullable().optional(),
});

const draftSchema = z.object({
  rows: z.array(rowSchema).max(1000),
  mode: z.enum(['SNAPSHOT', 'TRANSACTIONS']).optional(),
  declaredCapital: z.number().finite().positive().nullable().optional(),
  cash: z.number().finite().min(0).nullable().optional(),
  replaceOpenings: z.boolean().optional(),
  newPortfolio: z.boolean().optional(),
  deletedIds: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(1000).optional(),
});

const commitSchema = draftSchema.extend({
  source: z.enum(['MANUAL', 'CSV', 'XLSX', 'DOCUMENT']).optional(),
  fileName: z.string().max(200).nullable().optional(),
  name: z.string().max(80).optional(),
  broker: z.string().max(80).nullable().optional(),
});

const mapSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).max(1000),
  mapping: z.record(z.string(), z.string()),
  mode: z.enum(['SNAPSHOT', 'TRANSACTIONS']),
  snapshotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  newPortfolio: z.boolean().optional(),
});

const settingsSchema = z.object({
  name: z.string().max(80).optional(),
  broker: z.string().max(80).nullable().optional(),
  declaredCapital: z.number().finite().positive().nullable().optional(),
  mode: z.enum(['SNAPSHOT', 'TRANSACTIONS']).optional(),
});

function handle(fn: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: 'Données invalides.', errors: err.issues });
      }
      if (err instanceof RealPortfolioError) {
        return res.status(err.status).json({ message: err.message, report: err.report });
      }
      log.error('[real-portfolio]', err);
      next(err);
    }
  };
}

// ─── Upload ────────────────────────────────────────────────────────────────

export const uploadStatement = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /\.(csv|txt|xlsx|xls|ods)$/i.test(file.originalname)),
}).single('file');

/** POST /parse — lit le fichier et propose un mapping de colonnes. Rien n'est enregistré. */
export const parseFile = handle(async (req, res) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  if (!file) return res.status(400).json({ message: 'Fichier CSV ou Excel attendu (2 Mo max).' });
  try {
    const table = parseStatementFile(file.originalname, file.buffer);
    return res.json({ ...table, fileName: file.originalname });
  } catch (e: any) {
    return res.status(400).json({ message: e?.message || 'Fichier illisible.' });
  }
});

export const uploadDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, DOCUMENT_MIME.test(file.mimetype)),
}).single('file');

/** POST /extract — capture, photo ou PDF de relevé lu par l'IA → même tableau que /parse. Rien n'est enregistré. */
export const extractDocument = handle(async (req, res) => {
  const file = (req as any).file as Express.Multer.File | undefined;
  if (!file) return res.status(400).json({ message: 'Image (JPG, PNG, WebP) ou PDF attendu (10 Mo max).' });
  const t0 = Date.now();
  const userId = (req as any).user?.id as string | undefined;
  try {
    const table = await extractFromDocument(file.mimetype, file.buffer);
    trackAIFeature(userId, 'real-portfolio-extract', t0, true);
    return res.json({ ...table, fileName: file.originalname });
  } catch (e: any) {
    trackAIFeature(userId, 'real-portfolio-extract', t0, false, e?.message);
    if (e instanceof DocumentExtractionError) return res.status(422).json({ message: e.message });
    log.error('[real-portfolio] extraction document', e);
    return res.status(502).json({ message: 'La lecture du document a échoué. Réessayez, ou utilisez un fichier CSV/Excel ou la saisie manuelle.' });
  }
});

/** POST /map — applique le mapping choisi → lignes brouillon + rapport de validation. */
export const mapAndValidate = handle(async (req, res) => {
  const body = mapSchema.parse(req.body);
  const rows = toDraftRows(body.rows, body.mapping as any, body.mode, body.snapshotDate ?? toIso(new Date()));
  const report = await service.validateDraft(uid(req), rows, { mode: body.mode, newPortfolio: body.newPortfolio, portfolioId: pid(req) });
  return res.json({ rows, report });
});

// ─── Validation / écriture ─────────────────────────────────────────────────

export const validate = handle(async (req, res) => {
  const body = draftSchema.parse(req.body);
  return res.json(await service.validateDraft(uid(req), body.rows as DraftRow[], { ...body, portfolioId: pid(req) }));
});

export const commit = handle(async (req, res) => {
  const body = commitSchema.parse(req.body);
  const result = await service.commitRows(uid(req), { ...body, portfolioId: pid(req), rows: body.rows as DraftRow[] });
  return res.status(201).json(result);
});

export const removeTransaction = handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^[a-f0-9]{24}$/.test(id)) return res.status(400).json({ message: 'Identifiant invalide.' });
  return res.json(await service.deleteTransaction(uid(req), id, pid(req)));
});

export const updateCash = handle(async (req, res) => {
  const { amount } = z.object({ amount: z.number().finite().min(0) }).parse(req.body);
  return res.json(await service.updateCash(uid(req), amount, pid(req)));
});

export const updateSettings = handle(async (req, res) => {
  return res.json(await service.updateSettings(uid(req), settingsSchema.parse(req.body), pid(req)));
});

export const removePortfolio = handle(async (req, res) => {
  await service.deletePortfolio(uid(req), pid(req));
  return res.status(204).end();
});

/** GET /list — portefeuilles réels et nombre permis par la formule. */
export const listPortfolios = handle(async (req, res) => {
  const [portfolios, limits] = await Promise.all([service.listPortfolios(uid(req)), limitsFor((req as any).user)]);
  // Du plus ancien au plus récent : au-delà de la formule, consultable mais plus modifiable
  return res.json({ portfolios: portfolios.map((p, i) => ({ ...p, locked: !portfolioIncluded(i, limits.realPortfolios) })), max: limits.realPortfolios });
});

// ─── Lecture ───────────────────────────────────────────────────────────────

export const getDashboard = handle(async (req, res) => {
  const data = await service.getDashboard(uid(req), pid(req));
  if (!data) return res.status(404).json({ message: 'Aucun portefeuille réel.' });
  return res.json(data);
});

export const getTransactions = handle(async (req, res) => res.json(await service.getTransactions(uid(req), pid(req))));

export const getHistory = handle(async (req, res) => res.json(await service.getHistory(uid(req), pid(req))));

// ─── Découverte (guide + encart « Nouveau ») ───────────────────────────────

export const getDiscovery = handle(async (req, res) => res.json(await getDiscoveryState(uid(req))));

export const postDiscovery = handle(async (req, res) => {
  const { event } = z.object({ event: z.enum(['guide_seen', 'guide_completed', 'banner_dismissed']) }).parse(req.body);
  return res.json(await recordDiscoveryEvent(uid(req), event));
});
