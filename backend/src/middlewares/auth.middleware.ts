import { Request, Response, NextFunction } from "express";
import { getUserFromToken } from "../utils";
import { legacyTierOf, plansEnforced } from "../config/plans";
import { getCurrentPlan } from "../services/subscription.service";

export interface AuthenticatedRequest extends Request {
    user?: any;
}

// Export alias for backwards compatibility
export type AuthRequest = AuthenticatedRequest;

/**
 * Palier transmis aux contrôleurs. Tant que les offres ne sont pas appliquées (PLANS_ENFORCED),
 * tout compte connecté garde l'accès complet ; ensuite, c'est l'abonnement réel qui compte.
 */
async function effectiveTier(user: { id: string; role?: string | null }): Promise<string> {
    if (user.role === 'admin') return 'max';
    if (!plansEnforced()) return 'premium';
    try {
        return legacyTierOf((await getCurrentPlan(user)).plan);
    } catch {
        return 'premium'; // base indisponible : ne pas fermer l'accès d'un abonné
    }
}

export async function auth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
        const {user, error} = await getUserFromToken(req);

        if (!user && error) {
            return res.status(401).json({ message: "Unauthorized" });
        }

        req.user = user;
        if (req.user) req.user.subscriptionTier = await effectiveTier(req.user);

        next();
        return;
    } catch (error) {
        return res.status(401).json({ message: "Unauthorized" });
    }
}

export async function admin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
        const {user} = await getUserFromToken(req);
        if (!user) {
            return res.status(401).json({ message: "Unauthorized" });
        }
        if (user.role !== "admin") {
            return res.status(403).json({ message: "Forbidden" });
        }
        req.user = user;
        next();
        return;
    } catch (error) {
        return res.status(401).json({ message: "Unauthorized" });
    }
}

/**
 * Optional auth middleware - extracts user if authenticated but doesn't block unauthenticated requests
 */
export async function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
        const {user} = await getUserFromToken(req);
        if (user) {
            req.user = user;
            req.user.subscriptionTier = await effectiveTier(user);
        }
        next();
        return;
    } catch (error) {
        // Continue without authentication
        next();
        return;
    }
}