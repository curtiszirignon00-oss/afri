import { legacyTierOf, plansEnforced } from '../config/plans';
import { getCurrentPlan } from '../services/subscription.service';
import { Response, NextFunction, CookieOptions } from "express";
import { log } from "../config/logger";
import type { AuthenticatedRequest as Request } from "../middlewares/auth.middleware";
import bcrypt from "bcrypt";
import { signJWT, getUserFromToken } from "../utils";
import { createError } from "../middlewares/errorHandlers";
import config from "../config/environnement";
import {
    generateConfirmationToken, getTokenExpirationDate, isTokenExpired, hashToken,
    generateRefreshToken, hashRefreshToken, isHashedRefreshToken, isRefreshTokenFormat,
    deriveNextRefreshToken, REFRESH_TOKEN_MAX_IDLE_MS, EMAIL_CONFIRMATION_TTL_MINUTES,
} from "../utils/token.utils";
import { consumeOAuthLoginCode } from "../utils/oauthLoginCodes";
import { sendConfirmationEmail, sendPasswordResetEmail, sendReengagementEmail1 } from "../services/email.service";

// --- CONSOLIDATION : N'IMPORTER QUE LE SERVICE PRISMA ---
import * as usersServicePrisma from "../services/users.service.prisma";
import * as portfolioService from "../services/portfolio.service.prisma";
// Import gamification services
import * as streakService from "../services/streak.service";
import * as achievementService from "../services/achievement.service";
import { prisma } from "../config/database";
// Audit logging
import { writeAuditLog, getClientIp, getUserAgent } from "../services/audit.service";

/**
 * Ouvre une session : génère un refresh token, n'en stocke que l'empreinte, et renvoie le
 * token brut (à remettre au client — il n'existe nulle part ailleurs).
 * `last_login_at` sert aussi de point de départ au délai d'inactivité de la session.
 */
async function startSession(userId: string): Promise<string> {
    const refreshToken = generateRefreshToken();
    await prisma.user.update({
        where: { id: userId },
        data: {
            remember_token: hashRefreshToken(refreshToken),
            previous_remember_token: null,
            previous_token_rotated_at: null,
            last_login_at: new Date(),
        } as any,
    });
    return refreshToken;
}

// --- INSCRIPTION (REGISTER) ---
export async function register(req: Request, res: Response, next: NextFunction) {
    try {
        // Le frontend doit envoyer : name, lastname, email, password
        const { name, lastname, email, password, telephone } = req.body;

        // 1. Bloquer les domaines d'emails jetables connus
        const BLOCKED_DOMAINS = ['dollicons.com', 'virgilian.com', 'mailinator.com', 'guerrillamail.com', 'tempmail.com', 'throwam.com', 'yopmail.com', 'trashmail.com', 'sharklasers.com', 'guerrillamailblock.com', 'grr.la', 'guerrillamail.info', 'spam4.me', 'maildrop.cc'];
        const emailDomain = email.split('@')[1]?.toLowerCase();
        if (emailDomain && BLOCKED_DOMAINS.includes(emailDomain)) {
            return next(createError.badRequest("Ce fournisseur d'email n'est pas autorisé. Utilisez une adresse email permanente."));
        }

        // 2. Vérifier si l'utilisateur existe déjà
        const existingUser = await usersServicePrisma.getUserByEmail(email);

        if (existingUser) {
            return next(createError.conflict("Un utilisateur avec cet email existe déjà."));
        }

        // 2. Hachage CRITIQUE du mot de passe
        const hashedPassword = await bcrypt.hash(password, 10);

        // 3. Générer le token de confirmation et sa date d'expiration
        const confirmationToken = generateConfirmationToken();
        const tokenExpiration = getTokenExpirationDate(EMAIL_CONFIRMATION_TTL_MINUTES); // 72 heures

        // 4. Créer l'utilisateur (le service gère la création du UserProfile obligatoire)
        const newUser = await usersServicePrisma.createUser({
            name,
            lastname,
            email,
            password: hashedPassword, // ENVOI DU HASH
            role: 'user',
            telephone: telephone || null,
            email_confirmation_token: confirmationToken,
            email_confirmation_expires: tokenExpiration,
        });

        if (!newUser) {
            return next(createError.internal("Impossible de créer l'utilisateur."));
        }

        // 5. Envoyer l'email de confirmation
        let emailSent = false;
        log.info(`[AUTH] Tentative envoi email confirmation → ${email}`);
        try {
            await sendConfirmationEmail({ email, name: name || 'Investisseur', confirmationToken });
            emailSent = true;
            log.info(`[AUTH] ✅ Email confirmation envoyé → ${email}`);
        } catch (err: any) {
            emailSent = false;
            log.error(`[AUTH] ❌ Email de confirmation non envoyé pour ${email}: ${err?.message}`);
        }

        // 6. Créer automatiquement un portfolio pour le nouvel utilisateur
        try {
            await portfolioService.createPortfolio(newUser.id, {
                name: 'Mon Portefeuille',
                initial_balance: 1000000,
                is_virtual: true,
            });
        } catch (portfolioError) {
            // Ne pas bloquer l'inscription si la création du portfolio échoue
        }

        // 7. Répondre avec un message de succès (sans créer de session)
        const {
            email_confirmation_token: __,
            email_confirmation_expires: ___,
            remember_token: _rt2,
            password_reset_token: _prt2,
            password_reset_expires: _pre2,
            ...userWithoutSensitiveData
        } = newUser;

        // Audit log - Inscription réussie
        await writeAuditLog({
            userId: newUser.id,
            userEmail: newUser.email,
            userRole: 'user',
            action: 'REGISTER',
            details: `Nouvel utilisateur inscrit: ${newUser.email}`,
            ip: getClientIp(req),
            userAgent: getUserAgent(req),
        });

        const message = emailSent
            ? "Inscription réussie ! Un email de confirmation a été envoyé à votre adresse."
            : "Inscription réussie ! Vérifiez votre boîte mail — si vous ne recevez pas l'email, utilisez le lien 'Renvoyer l'email de confirmation'.";

        return res.status(201).json({
            message,
            user: userWithoutSensitiveData,
            emailSent,
        });

    } catch (error) {
        next(error);
        return;
    }
}

// --- CONNEXION (LOGIN) ---
export async function login(req: Request, res: Response, next: NextFunction) {
    try {
        const { email, password, rememberMe } = req.body;

        // Requête UNIQUEMENT au service Prisma
        const user = await usersServicePrisma.getUserByEmail(email);

        if (!user) {
            // Audit log - Tentative de connexion echouee (email inconnu)
            await writeAuditLog({
                userEmail: email,
                action: 'LOGIN_FAILED',
                details: 'Tentative de connexion avec email inconnu',
                ip: getClientIp(req),
                userAgent: getUserAgent(req),
                success: false,
                errorMsg: 'Email ou mot de passe invalide',
            });
            return next(createError.unauthorized("Email ou mot de passe invalide"));
        }

        // 2. Comparaison CRITIQUE du mot de passe — AVANT tout autre message : sinon la réponse
        // « confirmez votre e-mail » révélerait à n'importe qui qu'un compte existe pour cette adresse.
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            // Audit log - Tentative de connexion echouee (mauvais mot de passe)
            await writeAuditLog({
                userId: user.id,
                userEmail: email,
                action: 'LOGIN_FAILED',
                details: 'Tentative de connexion avec mauvais mot de passe',
                ip: getClientIp(req),
                userAgent: getUserAgent(req),
                success: false,
                errorMsg: 'Email ou mot de passe invalide',
            });
            return next(createError.unauthorized("Email ou mot de passe invalide"));
        }
        
        // 3. Confirmation email obligatoire avant toute connexion (mot de passe déjà vérifié)
        if (!user.email_verified_at) {
            return next(createError.forbidden("Veuillez confirmer votre adresse email avant de vous connecter. Vérifiez votre boîte mail ou demandez un nouveau lien de confirmation."));
        }

        // 4. Création des tokens

        // Refresh token : remember_token rotatif stocké en DB + cookie httpOnly
        const newRefreshToken = await startSession(user.id);

        // Access token court-vivant (15m par défaut)
        const accessToken = signJWT({ id: user.id, email: user.email, role: user.role });

        const {
            password: _,
            remember_token: _rt,
            previous_remember_token: _prevRt,
            password_reset_token: _prt,
            password_reset_expires: _pre,
            email_confirmation_token: _ect,
            email_confirmation_expires: _ece,
            ...userWithoutPassword
        } = user as typeof user & { previous_remember_token?: string | null };

        const isProduction = config.nodeEnv === 'production';
        const baseCookieOptions: CookieOptions = {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction ? 'none' : 'lax',
            path: '/',
        };

        // "Se souvenir de moi" : refresh token 30 jours, sinon 7 jours
        const refreshMaxAge = rememberMe === true
            ? 30 * 24 * 60 * 60 * 1000   // 30 jours
            : 7 * 24 * 60 * 60 * 1000;   // 7 jours

        // Cookie access token (15 min — renouvelé automatiquement par le refresh)
        res.cookie('token', accessToken, { ...baseCookieOptions, maxAge: 15 * 60 * 1000 });
        // Cookie refresh token
        res.cookie('rtk', newRefreshToken, { ...baseCookieOptions, maxAge: refreshMaxAge });

        // ========== GAMIFICATION TRIGGERS ==========
        let gamificationData: any = {};

        // survey_completed : query critique séparé — doit toujours s'exécuter
        try {
            const userProfile = await prisma.userProfile.findUnique({
                where: { userId: user.id },
                select: { survey_completed: true },
            });
            gamificationData.survey_completed = userProfile?.survey_completed ?? false;
        } catch {
            gamificationData.survey_completed = false;
        }

        // Gamification (streak, badges, stats) — non-bloquant
        try {
            await streakService.recordActivity(user.id, 'profile_visit');

            const achievementResults = await achievementService.checkAllAchievements(user.id);
            if (achievementResults.total > 0) {
                gamificationData.newAchievements = achievementResults;
            }

            const userGamificationStats = await prisma.userProfile.findUnique({
                where: { userId: user.id },
                select: { total_xp: true, level: true, current_streak: true, streak_freezes: true },
            });
            gamificationData.stats = userGamificationStats;

        } catch {
            // Non-blocking
        }
        // ========== FIN GAMIFICATION ==========

        // Audit log - Connexion reussie
        await writeAuditLog({
            userId: user.id,
            userEmail: user.email,
            userRole: user.role,
            action: 'LOGIN',
            details: 'Connexion reussie',
            ip: getClientIp(req),
            userAgent: getUserAgent(req),
        });

        // refreshToken retourné dans le body pour les clients mobiles qui ne lisent pas les cookies
        return res.status(200).json({
            user: userWithoutPassword,
            token: accessToken,
            refreshToken: newRefreshToken,
            gamification: gamificationData,
        });
    } catch (error) {
        next(error);
        return;
    }
}

// --- GET ME ---
export async function getMe(req: Request, res: Response, next: NextFunction) {
    try {
        const userId = req.user!.id;

        // Requête UNIQUEMENT au service Prisma
        const user = await usersServicePrisma.getUserById(userId);

        if (!user) {
            return next(createError.notFound("Utilisateur non trouvé"));
        }

        const userResponse: Record<string, unknown> = { ...user };

        // Onboarding guidé : basculer isNewUser à false exactement une fois
        // Les anciens utilisateurs n'ont pas ce champ → undefined traité comme false
        if (user.isNewUser === true) {
            await prisma.user.update({
                where: { id: userId },
                data: { isNewUser: false, onboardedAt: new Date() },
            });
            userResponse.isNewUser = true; // retourner true une seule fois
        } else {
            userResponse.isNewUser = false;
        }

        // Les admins ont accès max à toutes les fonctionnalités
        if (user.role === 'admin') {
            userResponse.subscriptionTier = 'max';
        }

        // Abonnement en cours : source de vérité des offres
        const current = await getCurrentPlan(user);
        userResponse.subscription = {
            plan: current.plan,
            endsAt: current.endsAt,
            inGrace: current.inGrace,
            enforced: plansEnforced(),
        };
        if (user.role !== 'admin' && (current.plan !== 'free' || plansEnforced())) {
            userResponse.subscriptionTier = legacyTierOf(current.plan);
        }

        // Ancien essai gratuit : sans effet une fois les offres appliquées
        if (user.subscriptionTier === 'free' && current.plan === 'free' && !plansEnforced()) {
            const trial = await prisma.freeTrial.findFirst({
                where: { userId: user.id, claimed: true },
                orderBy: { expiresAt: 'desc' },
            });
            if (trial?.expiresAt && new Date() < trial.expiresAt) {
                userResponse.subscriptionTier = 'premium';
                userResponse.hasTrial = true;
                userResponse.trialExpiresAt = trial.expiresAt;
            }
        }

        // Renvoyer le token dans le body pour les clients qui ne peuvent pas lire les cookies
        // (ex: Safari iOS avec ITP qui bloque les cookies cross-site)
        const rawToken = req.cookies?.token || req.headers['authorization']?.split(' ')[1];

        return res.status(200).json({ user: userResponse, token: rawToken ?? null });
    } catch (error) {
        next(error);
        return;
    }
}

// --- LOGOUT ---
export async function logout(req: Request, res: Response, next: NextFunction) {
    try {
        // La route n'a pas le middleware `auth` (elle doit répondre même si l'access token a
        // expiré) : on identifie donc l'utilisateur ici — par son access token s'il est encore
        // valide, sinon par le refresh token qu'il présente (cookie ou corps).
        let user: { id: string; email: string } | null = null;
        const fromJwt = await getUserFromToken(req);
        if (fromJwt.user) {
            user = fromJwt.user;
        } else {
            // Comme refreshToken() : on essaie le cookie PUIS le corps. Un cookie périmé (Safari,
            // ancienne session) ne doit pas masquer le token valide gardé par le client.
            const candidates = [...new Set([req.cookies?.rtk, req.body?.refreshToken].filter(isRefreshTokenFormat))];
            for (const candidate of candidates) {
                const hashed = hashRefreshToken(candidate);
                user = await prisma.user.findFirst({
                    where: {
                        OR: [
                            { remember_token: hashed },
                            { remember_token: candidate },
                            // token tout juste remplacé, encore accepté par refreshToken() pendant la période de grâce
                            { previous_remember_token: hashed },
                        ],
                    } as any,
                    select: { id: true, email: true },
                });
                if (user) break;
            }
        }
        req.user = user ?? undefined;

        // Audit log - Deconnexion
        if (user) {
            await writeAuditLog({
                userId: user.id,
                userEmail: user.email,
                action: 'LOGOUT',
                details: 'Deconnexion utilisateur',
                ip: getClientIp(req),
                userAgent: getUserAgent(req),
            });
        }

        // Invalider le refresh token en base
        const logoutUserId = req.user?.id;
        if (logoutUserId) {
            await prisma.user.update({
                where: { id: logoutUserId },
                data: {
                    remember_token: null,
                    previous_remember_token: null,
                    previous_token_rotated_at: null,
                } as any,
            });
        }

        const isProduction = config.nodeEnv === 'production';
        const clearOptions: CookieOptions = {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction ? 'none' : 'lax',
            path: '/',
        };
        res.clearCookie('token', clearOptions);
        res.clearCookie('rtk', clearOptions);
        return res.status(200).json({ message: "Déconnexion réussie" });
    } catch (error) {
        next(error);
        return;
    }
}

// --- CONFIRMATION D'EMAIL ---
export async function confirmEmail(req: Request, res: Response, next: NextFunction) {
    try {
        const { token } = req.query;

        if (!token || typeof token !== 'string') {
            return next(createError.badRequest("Token de confirmation manquant ou invalide"));
        }

        // 1. Trouver l'utilisateur avec ce token
        const user = await usersServicePrisma.getUserByConfirmationToken(token);

        if (!user) {
            return next(createError.notFound("Token de confirmation invalide ou expiré"));
        }

        // 2. Vérifier que le token n'a pas expiré
        if (isTokenExpired(user.email_confirmation_expires)) {
            return next(createError.badRequest("Le token de confirmation a expiré. Veuillez demander un nouveau lien."));
        }

        // 3. Confirmer l'email si pas déjà fait
        const alreadyVerified = !!user.email_verified_at;
        if (!alreadyVerified) {
            await usersServicePrisma.confirmUserEmail(user.id);

            // Envoyer l'email d'accueil immédiatement après confirmation (non-bloquant)
            try {
                await sendReengagementEmail1({ email: user.email, name: user.name });
                await prisma.user.update({
                    where: { id: user.id },
                    data: { reengagement_email1_sent: true } as any,
                });
                log.info(`[AUTH] Email d'accueil envoyé → ${user.email}`);
            } catch (err: any) {
                log.warn(`[AUTH] Email d'accueil non envoyé pour ${user.email}: ${err?.message}`);
            }
        }

        // 4. Créer une session (magic link — connexion automatique)
        const newRefreshToken = await startSession(user.id);

        const accessToken = signJWT({ id: user.id, email: user.email, role: user.role });

        const {
            password: _,
            remember_token: _rt,
            previous_remember_token: _prevRt,
            password_reset_token: _prt,
            password_reset_expires: _pre,
            email_confirmation_token: _ect,
            email_confirmation_expires: _ece,
            ...userWithoutSensitive
        } = user as typeof user & { previous_remember_token?: string | null };

        const isProduction = config.nodeEnv === 'production';
        const baseCookieOptions: CookieOptions = {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction ? 'none' : 'lax',
            path: '/',
        };

        res.cookie('token', accessToken, { ...baseCookieOptions, maxAge: 15 * 60 * 1000 });
        res.cookie('rtk', newRefreshToken, { ...baseCookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });

        // Vérifier si le survey d'onboarding a été complété
        let surveyCompleted = false;
        try {
            const profile = await prisma.userProfile.findUnique({
                where: { userId: user.id },
                select: { survey_completed: true },
            });
            surveyCompleted = profile?.survey_completed ?? false;
        } catch {
            surveyCompleted = false;
        }

        return res.status(200).json({
            message: alreadyVerified
                ? "Votre email a déjà été confirmé. Vous êtes connecté."
                : "Votre email a été confirmé avec succès ! Bienvenue sur AfriBourse.",
            verified: true,
            alreadyVerified,
            surveyCompleted,
            user: userWithoutSensitive,
            token: accessToken,
            refreshToken: newRefreshToken,
        });
    } catch (error) {
        next(error);
        return;
    }
}

// --- RENVOYER L'EMAIL DE CONFIRMATION ---
export async function resendConfirmationEmail(req: Request, res: Response, next: NextFunction) {
    try {
        const { email } = req.body;

        if (!email) {
            return next(createError.badRequest("L'adresse email est requise"));
        }

        // 1. Trouver l'utilisateur
        const user = await usersServicePrisma.getUserByEmail(email);

        if (!user) {
            // Pour des raisons de sécurité, on ne révèle pas si l'email existe ou non
            return res.status(200).json({
                message: "Si cette adresse email existe dans notre système, un email de confirmation a été envoyé.",
            });
        }

        // 2. Vérifier que l'email n'est pas déjà confirmé
        if (user.email_verified_at) {
            return next(createError.badRequest("Votre email a déjà été confirmé. Vous pouvez vous connecter."));
        }

        // 3. Générer un nouveau token
        const confirmationToken = generateConfirmationToken();
        const tokenExpiration = getTokenExpirationDate(EMAIL_CONFIRMATION_TTL_MINUTES);

        // 4. Mettre à jour le token dans la base de données
        await usersServicePrisma.updateConfirmationToken(user.id, confirmationToken, tokenExpiration);

        // 5. Envoyer l'email de confirmation
        try {
            await sendConfirmationEmail({
                email: user.email,
                name: user.name,
                confirmationToken,
            });
        } catch (emailError) {
            return next(createError.internal("Échec de l'envoi de l'email de confirmation"));
        }

        return res.status(200).json({
            message: "Un nouvel email de confirmation a été envoyé à votre adresse.",
            emailSent: true,
        });
    } catch (error) {
        next(error);
        return;
    }
}

// --- DEMANDER LA RÉINITIALISATION DU MOT DE PASSE ---
export async function requestPasswordReset(req: Request, res: Response, next: NextFunction) {
    try {
        const { email } = req.body;

        if (!email) {
            return next(createError.badRequest("L'adresse email est requise"));
        }

        // 1. Trouver l'utilisateur
        const user = await usersServicePrisma.getUserByEmail(email);

        if (!user) {
            // Pour des raisons de sécurité, on ne révèle pas si l'email existe ou non
            return res.status(200).json({
                message: "Si cette adresse email existe dans notre système, un email de réinitialisation a été envoyé.",
            });
        }

        // 2. Générer un token de réinitialisation (expire dans 15 minutes)
        const resetToken = generateConfirmationToken();
        const hashedToken = hashToken(resetToken); // On stocke le hash, pas le token brut
        const tokenExpiration = getTokenExpirationDate(15); // 15 minutes

        // 3. Mettre à jour le token (hashé) dans la base de données
        await usersServicePrisma.updatePasswordResetToken(user.id, hashedToken, tokenExpiration);

        // 4. Audit log de la demande de reset
        await writeAuditLog({
            userId: user.id,
            userEmail: user.email,
            action: 'PASSWORD_RESET',
            details: `Demande de réinitialisation de mot de passe depuis IP: ${getClientIp(req)}`,
            ip: getClientIp(req),
            userAgent: getUserAgent(req),
        });

        // 5. Envoyer l'email — erreur silencieuse pour ne pas révéler si l'email existe
        try {
            await sendPasswordResetEmail({
                email: user.email,
                name: user.name,
                resetToken,
            });
        } catch (emailError) {
            // On continue — même réponse que si l'email n'existait pas
        }

        // Réponse identique que l'email existe ou non (anti-énumération)
        return res.status(200).json({
            message: "Si cette adresse email existe dans notre système, un email de réinitialisation a été envoyé.",
        });
    } catch (error) {
        next(error);
        return;
    }
}

// --- RÉINITIALISER LE MOT DE PASSE ---
export async function resetPassword(req: Request, res: Response, next: NextFunction) {
    try {
        const { token, newPassword } = req.body;

        if (!token || !newPassword) {
            return next(createError.badRequest("Le token et le nouveau mot de passe sont requis"));
        }

        // 1. Validation du mot de passe
        if (newPassword.length < 8) {
            return next(createError.badRequest("Le mot de passe doit contenir au moins 8 caractères"));
        }

        // 2. Trouver l'utilisateur par token (on compare le hash du token reçu)
        const user = await usersServicePrisma.getUserByResetToken(hashToken(token));

        if (!user) {
            return next(createError.badRequest("Token de réinitialisation invalide ou expiré"));
        }

        // 3. Vérifier que le token n'a pas expiré
        if (!user.password_reset_expires || isTokenExpired(user.password_reset_expires)) {
            return next(createError.badRequest("Le token de réinitialisation a expiré. Veuillez demander un nouveau lien."));
        }

        // 4. Hasher le nouveau mot de passe
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        // 5. Mettre à jour le mot de passe, supprimer le token et invalider tous les refresh tokens
        await usersServicePrisma.resetUserPassword(user.id, hashedPassword);
        await prisma.user.update({
            where: { id: user.id },
            data: {
                remember_token: null,
                previous_remember_token: null,
                previous_token_rotated_at: null,
            } as any,
        });


        // Audit log - Reinitialisation du mot de passe
        await writeAuditLog({
            userId: user.id,
            userEmail: user.email,
            action: 'PASSWORD_RESET',
            details: 'Mot de passe reinitialise avec succes',
            ip: getClientIp(req),
            userAgent: getUserAgent(req),
        });

        return res.status(200).json({
            message: "Votre mot de passe a été réinitialisé avec succès ! Vous pouvez maintenant vous connecter.",
            success: true,
        });
    } catch (error) {
        next(error);
        return;
    }
}

// ─── REFRESH TOKEN ────────────────────────────────────────────────────────────
// POST /api/auth/refresh
// Échange un refresh token valide contre un nouveau access token + nouveau refresh token (rotation).
//
// Période de grâce de 10 minutes : si une requête arrive avec le RTK qui vient d'être roté
// (deux onglets qui refreshent simultanément, retry réseau, race entre timer proactif et
// intercepteur axios, onglet en background throttlé, téléphone en veille, réseau lent…),
// on retourne le token courant sans roter à nouveau.
//
// 10 minutes couvre tous les scénarios réels : c'est plus long que la durée de vie de
// l'access token (15 min) - 5 min de marge - et bien au-delà du timing de toute race
// condition plausible. Au-delà, l'ancien RTK est invalide (sécurité — reuse detection
// reste fonctionnelle pour détecter un vol de token réutilisé tardivement).
const RTK_GRACE_PERIOD_MS = 10 * 60 * 1000;

function sessionCookieOptions(): CookieOptions {
    const isProduction = config.nodeEnv === 'production';
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? 'none' : 'lax',
        path: '/',
    };
}

type RefreshOutcome =
    | { ok: true; user: { id: string; email: string; role: string }; refreshToken: string }
    | { ok: false };

/**
 * Valide un refresh token présenté et renvoie le token à utiliser ensuite.
 * En base on ne trouve que des empreintes (`h1:…`) ; les sessions ouvertes avant ce
 * changement (token en clair) restent acceptées et basculent en empreinte à la première rotation.
 */
async function redeemRefreshToken(rtkValue: string): Promise<RefreshOutcome> {
    const hashed = hashRefreshToken(rtkValue);

    // 1. Token courant (empreinte, ou ancien stockage en clair)
    const user = await prisma.user.findFirst({
        where: { OR: [{ remember_token: hashed }, { remember_token: rtkValue }] },
    }) as any;

    if (user) {
        // Session inactive depuis trop longtemps → reconnexion demandée
        const lastIssued = Math.max(
            user.previous_token_rotated_at ? new Date(user.previous_token_rotated_at).getTime() : 0,
            user.last_login_at ? new Date(user.last_login_at).getTime() : 0,
        );
        if (lastIssued > 0 && Date.now() - lastIssued > REFRESH_TOKEN_MAX_IDLE_MS) {
            await prisma.user.update({
                where: { id: user.id },
                data: { remember_token: null, previous_remember_token: null, previous_token_rotated_at: null } as any,
            });
            return { ok: false };
        }

        // Rotation : le token présenté devient « précédent », le suivant est dérivé (voir token.utils)
        const nextToken = deriveNextRefreshToken(rtkValue);
        await prisma.user.update({
            where: { id: user.id },
            data: {
                remember_token: hashRefreshToken(nextToken),
                previous_remember_token: hashed,
                previous_token_rotated_at: new Date(),
            } as any,
        });
        return { ok: true, user, refreshToken: nextToken };
    }

    // 2. Token précédent, pendant la période de grâce : on redonne le token courant sans nouvelle rotation
    const userByPrevious = await prisma.user.findFirst({
        where: { OR: [{ previous_remember_token: hashed }, { previous_remember_token: rtkValue }] } as any,
    }) as any;

    if (userByPrevious?.previous_token_rotated_at && userByPrevious.remember_token) {
        const elapsed = Date.now() - new Date(userByPrevious.previous_token_rotated_at).getTime();
        if (elapsed < RTK_GRACE_PERIOD_MS) {
            if (isHashedRefreshToken(userByPrevious.remember_token)) {
                // Le token courant n'est pas stocké en clair : on le recalcule à partir du précédent
                const currentToken = deriveNextRefreshToken(rtkValue);
                if (hashRefreshToken(currentToken) === userByPrevious.remember_token) {
                    return { ok: true, user: userByPrevious, refreshToken: currentToken };
                }
            } else {
                // Session d'avant le passage aux empreintes : token courant encore en clair
                return { ok: true, user: userByPrevious, refreshToken: userByPrevious.remember_token };
            }
        }
    }

    // Token totalement invalide (révoqué, expiré, ou hors période de grâce)
    return { ok: false };
}

export async function refreshToken(req: Request, res: Response, next: NextFunction) {
    try {
        // Cookie web et/ou body (clients sans cookies cross-site). Chaque valeur doit être une
        // simple chaîne hexadécimale : un objet (corps JSON, ou cookie « j:{…} » décodé par
        // cookie-parser) serait interprété par Prisma comme un filtre ({ startsWith: … }) et
        // permettrait de deviner le token d'un autre utilisateur.
        const presented: unknown[] = [req.cookies?.rtk, req.body?.refreshToken].filter((v) => v !== undefined && v !== null && v !== '');
        if (presented.length === 0) {
            return next(createError.unauthorized('Refresh token manquant'));
        }
        const candidates = [...new Set(presented.filter(isRefreshTokenFormat))];

        // Cookie d'abord, puis body : si le cookie est périmé (bloqué ou resté d'une ancienne
        // session), le token gardé par le client fait foi.
        for (const candidate of candidates) {
            const outcome = await redeemRefreshToken(candidate);
            if (!outcome.ok) continue;

            const accessToken = signJWT({ id: outcome.user.id, email: outcome.user.email, role: outcome.user.role });
            const cookieOptions = sessionCookieOptions();
            res.cookie('token', accessToken, { ...cookieOptions, maxAge: 15 * 60 * 1000 });
            res.cookie('rtk', outcome.refreshToken, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
            return res.json({ success: true, token: accessToken, refreshToken: outcome.refreshToken });
        }

        return next(createError.unauthorized('Refresh token invalide ou expiré. Veuillez vous reconnecter.'));
    } catch (error) {
        next(error);
        return;
    }
}

// ─── ÉCHANGE DU CODE OAUTH ────────────────────────────────────────────────────
// POST /api/oauth/exchange  { code }
// Le retour OAuth ne porte plus les jetons dans l'URL mais un code à usage unique (60 s).
// Le front l'échange ici contre l'access token et le refresh token.
export async function exchangeOAuthCode(req: Request, res: Response, next: NextFunction) {
    try {
        const userId = consumeOAuthLoginCode(req.body?.code);
        if (!userId) {
            return next(createError.unauthorized('Code de connexion invalide ou expiré. Veuillez vous reconnecter.'));
        }
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true, role: true },
        });
        if (!user) {
            return next(createError.unauthorized('Code de connexion invalide ou expiré. Veuillez vous reconnecter.'));
        }

        const refreshTokenValue = await startSession(user.id);
        const accessToken = signJWT({ id: user.id, email: user.email, role: user.role });

        const cookieOptions = sessionCookieOptions();
        res.cookie('token', accessToken, { ...cookieOptions, maxAge: 15 * 60 * 1000 });
        res.cookie('rtk', refreshTokenValue, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
        res.setHeader('Cache-Control', 'no-store');

        return res.status(200).json({ success: true, token: accessToken, refreshToken: refreshTokenValue });
    } catch (error) {
        next(error);
        return;
    }
}
