import zod from 'zod';
import { validate } from '../utils/validate.util';

export const addWatchlistItemSchema = zod.object({
    stockTicker: zod.string()
        .min(2, 'Ticker trop court')
        .max(6, 'Ticker trop long')
        .regex(/^[A-Za-z0-9]+$/, 'Le ticker ne doit contenir que des lettres et chiffres'),
});

export const updateWatchlistItemSchema = zod.object({
    // null = effacer la valeur
    entry_price: zod.number().positive('Le prix d\'entrée doit être positif').nullable().optional(),
    note: zod.string().max(1000, 'La note ne peut pas dépasser 1000 caractères').nullable().optional(),
    tags: zod.array(zod.string().max(50)).max(20).optional(),
    flag: zod.enum(['red', 'orange', 'green', 'blue', 'purple']).nullable().optional(),
}).refine(
    data => Object.keys(data).length > 0,
    { message: 'Au moins un champ est requis pour la mise à jour' }
);

export const validateAddWatchlistItem = validate(addWatchlistItemSchema);
export const validateUpdateWatchlistItem = validate(updateWatchlistItemSchema);


// ── Listes (onglets) ─────────────────────────────────────────────────────────
const entrySchema = zod.discriminatedUnion('type', [
    zod.object({ type: zod.literal('stock'), ticker: zod.string().min(2).max(12).regex(/^[A-Za-z0-9]+$/) }),
    zod.object({ type: zod.literal('section'), id: zod.string().min(1).max(40), title: zod.string().max(40) }),
]);

export const createListSchema = zod.object({
    name: zod.string().trim().min(1, 'Donnez un nom à la liste').max(40, '40 caractères au maximum'),
});

export const updateListSchema = zod.object({
    name: zod.string().trim().min(1).max(40).optional(),
    position: zod.number().int().min(0).max(1000).optional(),
    entries: zod.array(entrySchema).max(300).optional(),
}).refine(d => Object.keys(d).length > 0, { message: 'Rien à modifier' });

export const listStockSchema = zod.object({
    stockTicker: zod.string().min(2).max(12).regex(/^[A-Za-z0-9]+$/),
});

export const validateCreateList = validate(createListSchema);
export const validateUpdateList = validate(updateListSchema);
export const validateListStock = validate(listStockSchema);
