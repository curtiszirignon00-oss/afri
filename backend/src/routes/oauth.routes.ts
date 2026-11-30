import { Router, Request, Response } from 'express';
import passport from '../config/passport';
import { generateRefreshToken, hashRefreshToken } from '../utils/token.utils';
import { createOAuthLoginCode } from '../utils/oauthLoginCodes';
import { signJWT } from '../utils';
import config from '../config/environnement';
import { prisma } from '../config/database';

const router = Router();

// ─── Helper : générer JWT et rediriger vers le frontend ──────────────────────
function handleOAuthCallback(provider: string) {
  return async (req: Request, res: Response) => {
    const user = req.user;
    console.log(`[OAuth] handleOAuthCallback ${provider}, req.user:`, user ? `id=${user.id}` : 'NULL');
    if (!user) {
      return res.redirect(
        `${config.app.frontendUrl}/login?error=oauth_failed`
      );
    }

    const isProduction = config.nodeEnv === 'production';
    const cookieOptions = {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' as const : 'lax' as const,
      path: '/',
    };

    // Access token court-vivant (15 min)
    const accessToken = signJWT({ id: user.id, email: user.email, role: user.role });

    // Refresh token rotatif — même mécanisme que le login classique
    const newRefreshToken = generateRefreshToken();
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          remember_token: hashRefreshToken(newRefreshToken), // empreinte seulement en base
          previous_remember_token: null,
          previous_token_rotated_at: null,
          last_login_at: new Date(),
        } as any,
      });
    } catch (e) {
      console.error(`[OAuth] Impossible de sauvegarder le refresh token pour ${user.id}:`, e);
    }

    // Cookies httpOnly (fonctionnent sur desktop / Android Chrome)
    res.cookie('token', accessToken, { ...cookieOptions, maxAge: 15 * 60 * 1000 });
    res.cookie('rtk', newRefreshToken, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });

    // Vérifier si le nouvel utilisateur a complété le sondage de découverte
    let surveyCompleted = false;
    try {
      const userProfile = await prisma.userProfile.findUnique({
        where: { userId: user.id },
        select: { survey_completed: true },
      });
      surveyCompleted = userProfile?.survey_completed ?? false;
    } catch {
      // Non-bloquant — on envoie au dashboard par défaut
      surveyCompleted = true;
    }

    // Nouveaux utilisateurs OAuth → sondage de 3 questions avant le dashboard
    const destination = surveyCompleted ? '/dashboard' : '/survey';

    // Les cookies cross-site sont souvent bloqués (Safari ITP…) : le front a besoin des jetons.
    // Ils ne voyagent plus dans l'URL : seul un code à usage unique (60 s) y figure, que le
    // front échange aussitôt par POST /api/oauth/exchange contre les jetons.
    const loginCode = createOAuthLoginCode(user.id);
    res.redirect(
      `${config.app.frontendUrl}${destination}?oauth=success&provider=${provider}&oauth_code=${loginCode}`
    );
  };
}

// ─── TEST (diagnostic) ────────────────────────────────────────────────────────
router.get('/test', (_req, res) => {
  res.json({ status: 'oauth router ok', ts: new Date().toISOString() });
});

// ─── GOOGLE ───────────────────────────────────────────────────────────────────
router.get(
  '/google',
  passport.authenticate('google', { session: false, scope: ['email', 'profile'] })
);
router.get(
  '/google/callback',
  (req, res, next) => {
    console.log('[OAuth] Google callback received. params:', Object.keys(req.query).join(','), req.query.error ? `error=${String(req.query.error)}` : '');
    passport.authenticate('google', { session: false }, (err: any, user: any, info: any) => {
      console.log('[OAuth] Google authenticate result:', {
        err: err ? String(err) : null,
        user: user ? `id=${user.id}` : null,
        info: info ? String(info) : null,
      });
      if (err || !user) {
        return res.redirect(`${config.app.frontendUrl}/login?error=google_failed&detail=${encodeURIComponent(err?.message || info?.message || 'unknown')}`);
      }
      req.user = user;
      return handleOAuthCallback('google')(req, res);
    })(req, res, next);
  }
);

// ─── X / TWITTER ──────────────────────────────────────────────────────────────
router.get(
  '/twitter',
  (req, res, next) => {
    console.log('[OAuth] Twitter init. sessionID:', req.sessionID, 'CLIENT_ID set:', !!process.env.TWITTER_CLIENT_ID);
    const originalRedirect = res.redirect.bind(res);
    (res as any).redirect = (url: string) => {
      console.log('[OAuth] Twitter redirect URL:', url);
      return originalRedirect(url);
    };
    passport.authenticate('twitter')(req, res, next);
  }
);
router.get(
  '/twitter/callback',
  (req, res, next) => {
    console.log('[OAuth] Twitter callback params:', Object.keys(req.query).join(','), req.query.error ? `error=${String(req.query.error)}` : '');
    console.log('[OAuth] Twitter callback sessionID:', req.sessionID, 'session keys:', req.session ? Object.keys(req.session) : 'NO SESSION');
    passport.authenticate('twitter', {}, (err: any, user: any, info: any) => {
      console.log('[OAuth] Twitter authenticate result:', {
        err: err ? String(err) : null,
        user: user ? `id=${user.id}` : null,
        info: info ? String(info) : null,
      });
      if (err || !user) {
        return res.redirect(`${config.app.frontendUrl}/login?error=twitter_failed&detail=${encodeURIComponent(err?.message || info?.message || req.query.error || 'unknown')}`);
      }
      req.user = user;
      return handleOAuthCallback('twitter')(req, res);
    })(req, res, next);
  }
);

// ─── LINKEDIN ─────────────────────────────────────────────────────────────────
router.get(
  '/linkedin',
  passport.authenticate('linkedin')
);
router.get(
  '/linkedin/callback',
  (req, res, next) => {
    console.log('[OAuth] LinkedIn callback params:', Object.keys(req.query).join(','), req.query.error ? `error=${String(req.query.error)}` : '');
    passport.authenticate('linkedin', {}, (err: any, user: any, info: any) => {
      console.log('[OAuth] LinkedIn authenticate result:', {
        err: err ? String(err) : null,
        user: user ? `id=${user.id}` : null,
        info: info ? String(info) : null,
      });
      if (err || !user) {
        return res.redirect(`${config.app.frontendUrl}/login?error=linkedin_failed&detail=${encodeURIComponent(err?.message || info?.message || req.query.error || 'unknown')}`);
      }
      req.user = user;
      return handleOAuthCallback('linkedin')(req, res);
    })(req, res, next);
  }
);

export default router;
