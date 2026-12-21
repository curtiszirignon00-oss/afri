// Performance face au BRVM Composite, dividendes et rapport PDF d'un portefeuille simulé ou réel.

import type { NextFunction, Request, Response } from 'express';
import { realPerformance, simulatedPerformance, type PerformanceReport } from '../services/performance/performance.service';
import { performancePdf } from '../services/performance/performancePdf';

const OBJECT_ID = /^[a-f0-9]{24}$/;
const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'portefeuille';

async function load(kind: PerformanceReport['kind'], req: Request): Promise<PerformanceReport | null> {
  const id = String((kind === 'simulated' ? req.params.id : req.query.portfolioId) ?? '');
  if (id && !OBJECT_ID.test(id)) return null;
  if (kind === 'real') return realPerformance(req.user!.id, id || null);
  return id ? simulatedPerformance(req.user!.id, id) : null;
}

export const getPerformance = (kind: PerformanceReport['kind']) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const report = await load(kind, req);
    return report ? res.json(report) : res.status(404).json({ message: 'Portefeuille introuvable.' });
  } catch (error) {
    return next(error);
  }
};

export const getPerformancePdf = (kind: PerformanceReport['kind']) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const report = await load(kind, req);
    if (!report) return res.status(404).json({ message: 'Portefeuille introuvable.' });
    const pdf = await performancePdf(report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="africbourse-${slug(report.name)}-${report.priceDate}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(pdf);
  } catch (error) {
    return next(error);
  }
};
