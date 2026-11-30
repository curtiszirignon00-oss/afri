// src/routes/upload.routes.ts
import { Router, Request, Response, NextFunction } from 'express';
import { auth } from '../middlewares/auth.middleware';
import { prisma } from '../config/database';
import {
    handleAvatarUpload,
    handleBannerUpload,
    handlePostImagesUpload,
    handlePdfUpload,
    handleHtmlUpload,
    handleDeleteImage
} from '../controllers/upload.controller';

const router = Router();

/**
 * Import de fichiers HTML : réservé à ceux qui peuvent réellement en publier —
 * admin plateforme, ou propriétaire/admin d'au moins une communauté.
 * (Le droit de publier dans une communauté précise est revérifié à la création du post.)
 */
async function requireHtmlPublisher(req: Request, res: Response, next: NextFunction) {
    try {
        const user = req.user;
        if (!user?.id) return res.status(401).json({ success: false, message: 'Non autorisé' });
        if (user.role === 'admin') return next();
        const manages = await prisma.communityMember.findFirst({
            where: { user_id: user.id, role: { in: ['OWNER', 'ADMIN'] } },
            select: { id: true },
        });
        if (manages) return next();
        return res.status(403).json({ success: false, message: 'Import de fichier HTML réservé aux administrateurs de communauté.' });
    } catch (err) {
        return next(err);
    }
}

// ========================================
// ROUTES D'UPLOAD (Toutes protégées)
// ========================================

/**
 * POST /api/upload/avatar
 * Upload d'une image de profil (avatar)
 * Body: multipart/form-data avec champ "avatar"
 */
router.post('/avatar', auth, handleAvatarUpload);

/**
 * POST /api/upload/banner
 * Upload d'une bannière de profil
 * Body: multipart/form-data avec champ "banner"
 */
router.post('/banner', auth, handleBannerUpload);

/**
 * POST /api/upload/post-images
 * Upload d'images pour un post (max 5)
 * Body: multipart/form-data avec champ "images"
 */
router.post('/post-images', auth, handlePostImagesUpload);

/**
 * POST /api/upload/post-pdf
 * Upload d'un document PDF (Annonces, Récaps)
 * Body: multipart/form-data avec champ "file"
 */
router.post('/post-pdf', auth, handlePdfUpload);

/**
 * POST /api/upload/post-html
 * Upload d'un fichier HTML (Deal Flow, Analyses…)
 * Body: multipart/form-data avec champ "file"
 */
router.post('/post-html', auth, requireHtmlPublisher, handleHtmlUpload);

/**
 * DELETE /api/upload/:type/:filename
 * Suppression d'une image
 * Params: type (avatars, banners, posts), filename
 */
router.delete('/:type/:filename', auth, handleDeleteImage);

export default router;
