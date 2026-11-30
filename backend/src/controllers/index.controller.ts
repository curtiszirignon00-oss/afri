// backend/src/controllers/index.controller.ts

import * as indexService from '../services/index.service.prisma';
import { Request, Response, NextFunction } from 'express';
import { parsePagination } from '../utils/pagination.util';

export async function createOrUpdateIndices(req: Request, res: Response, next: NextFunction) {
    const indicesData = req.body;

    try {
        await indexService.saveIndices(indicesData);
        // CORRECTION: Added 'return'
        return res.status(200).json({ message: 'Indices saved successfully' });
    } catch (error) {
        // CORRECTION: Added 'return'
        return next(error);
    }
}

export async function getIndices(req: Request, res: Response, next: NextFunction) {
    try {
        const indices = await indexService.getAllIndices();
        // CORRECTION: Added 'return'
        return res.status(200).json(indices);
    } catch (error) {
        // CORRECTION: Added 'return'
        return next(error);
    }
}
// Controller for GET /api/indices/latest
export async function getLatestIndices(req: Request, res: Response, next: NextFunction) {
    try {
        const limit = parsePagination(req.query.limit, undefined, 2).limit;
        const indices = await indexService.getLatestIndices(limit);
        return res.status(200).json(indices);
    } catch (error) {
        return next(error);
    }
}

// POST /api/indices/save-history — déclenche manuellement la sauvegarde de l'historique du jour
export async function triggerSaveIndexHistory(req: Request, res: Response, next: NextFunction) {
    try {
        const result = await indexService.saveCurrentDayIndexHistory();
        return res.status(200).json(result);
    } catch (error) {
        return next(error);
    }
}

// Controller for GET /api/indices/history/:indexName
export async function getIndicesScreener(_req: Request, res: Response, next: NextFunction) {
    try {
        const data = await indexService.getIndicesScreener();
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.status(200).json(data);
    } catch (error) {
        return next(error);
    }
}

export async function getIndexHistory(req: Request, res: Response, next: NextFunction) {
    try {
        const { indexName } = req.params;
        const period = req.query.period as string | undefined;
        const history = await indexService.getIndexHistory(indexName, period);
        return res.status(200).json({ data: history });
    } catch (error) {
        return next(error);
    }
}