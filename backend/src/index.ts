import './config/timezone'; // GMT pour tout le processus — doit rester le premier import
import path from 'path';
import Express, { Application, json, urlencoded, Request, Response, NextFunction } from 'express';
import { Server } from 'http';
import cookieParser from 'cookie-parser';
import session from 'express-session';
import MemoryStore from 'memorystore';
import cors from 'cors';
import helmet from 'helmet';
import config from './config/environnement';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { errorHandler, notFoundHandler } from './middlewares/errorHandlers';
import { doubleCsrfProtection, generateCsrfToken } from './middlewares/csrf.middleware';
// Seule l'importation de la connexion Prisma est conservée
import { connectPrismaDatabase, disconnectPrismaDatabase } from './config/database.prisma';
import { getRedisClient } from './config/redis';
import compression from 'compression';
import { requestLogger, attachRequestId } from './middlewares/request-logger.middleware';
import logger from './config/logger';

// Imports des routes
import userRoutes from './routes/user.routes';
import stockRoutes from './routes/stock.routes';
import valuationRoutes from './routes/valuation.routes';
import gscoreRoutes from './routes/gscore.routes';
import indexRoutes from './routes/index.routes';
import portfolioRoutes from './routes/portfolio.routes';
import homepageRoutes from './routes/homepage.routes';
import watchlistRoutes from './routes/watchlist.routes';
// FALLBACK: Jobs node-cron in-process (gardes pour fiabilite en complement de QStash)
import './jobs/scraping.job';
import './jobs/backup.job';
import './jobs/notify-users.job';
import './jobs/gamification.job';
import './jobs/reengagement.job';
import './jobs/payment-reconcile.job'; // Rattrapage des paiements PawaPay
import './jobs/research-notes.job'; // Annonce des notes de recherche programmées
import './jobs/pulse-marche.job';
import './jobs/weekly-report.job';
import './jobs/weekly-report-pro.job'; // Rapport hebdomadaire SIMBA (formule Pro)
import './jobs/subscription-reminders.job'; // Rappels d'échéance des abonnements
import './jobs/daily-ratios.job';
import './jobs/gscore.job'; // Classement G : instantané hebdomadaire (suivi en direct)
import './jobs/publications.job'; // Publications de résultats relevées sur brvm.org + alertes Pro
import './jobs/email-automation.job';
import learningRoutes from "./routes/learning.routes";
import newsRoutes from "./routes/news.routes";
import authRoutes from './routes/auth.routes';
import profileRoutes from './routes/profile.routes';
import achievementRoutes from './routes/achievement.routes';
import activityRoutes from './routes/activity.routes';
import leaderboardRoutes from './routes/leaderboard.routes';
import contactRoutes from './routes/contact.routes';
import reviewRoutes from './routes/reviews.routes';
import subscriptionRoutes from './routes/subscription.routes';
import adminRoutes from './routes/admin.routes';
import analyticsRoutes from './routes/analytics.routes';
import clientErrorRoutes from './routes/client-errors.routes'; // Erreurs front remontées automatiquement
import priceAlertRoutes from './routes/price-alert.routes';
import socialRoutes from './routes/social.routes';
import investorProfileRoutes from './routes/investor-profile.routes';
import uploadRoutes from './routes/upload.routes';
import { UPLOADS_ROOT } from './config/upload.config';
import notificationRoutes from './routes/notification.routes';
import communityRoutes from './routes/community.routes';
import moderationRoutes from './routes/moderation.routes';
import challengeRoutes from './routes/challenge.routes'; // Challenge AfriBourse 2026
import eventsRoutes from './routes/events.routes'; // Événements Challenge
import gamificationRoutes from './routes/gamification.routes'; // Système de gamification
import cronRoutes from './routes/cron.routes'; // Endpoints CRON securises (QStash/Bearer)
import healthRoutes from './routes/health.routes'; // Health check endpoints
import pushRoutes from './routes/push.routes'; // Push notifications (Web Push API)
import passportConfig from './config/passport'; // OAuth Passport
import oauthRoutes from './routes/oauth.routes'; // OAuth Social Login
import aiRoutes from './routes/ai.routes'; // IA Proxy (Gemini)
import trialRoutes from './routes/trial.routes'; // Essai gratuit 2 semaines
import webinarRoutes from './routes/webinar.routes'; // Préinscriptions webinaires
import referralRoutes from './routes/referral.routes'; // Programme ambassadeur Pack Parcours
import timeMachineRoutes from './routes/time-machine.routes'; // Time Machine — Apprentissage guidé
import ogRoutes from './routes/og.routes'; // Open Graph images pour le partage social
import pawaPayRoutes from './routes/pawapay.routes'; // PawaPay Mobile Money
import promoRoutes from './routes/promo.routes';       // Promos utilisateur (réductions ciblées)
import paymentLinkRoutes from './routes/paymentLink.routes'; // Liens de paiement uniques (admin)
import installmentRoutes from './routes/installment.routes'; // Paiement échelonné (Pack Parcours 3x)
import articleInteractionRoutes from './routes/article-interactions.routes'; // Likes & commentaires articles
import certificateRoutes from './routes/certificate.routes';                 // Certificats de participation webinaires
import metaRoutes from './routes/meta.routes';                               // Meta API Conversions (CAPI serveur)
import realPortfolioRoutes from './routes/real-portfolio.routes';               // Portefeuille réel importé (collections séparées du simulateur)
import { buildKnowledgeBase } from './ai/tutorRAG';

class App {
  private app: Application | null = null;
  private server: Server | null = null;

  constructor() {
    this.app = Express();
    this.app.set('trust proxy', 1);
    this.server = new Server(this.app);
    this.initializeMiddlewares();
    this.initializeRoutes();
    this.initializeErrorsHandling();
  }

  private initializeMiddlewares() {
    // --- Security Headers (Helmet) ---
    this.app?.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],          // unsafe-inline supprimé
          imgSrc: ["'self'", "https:"],  // data: supprimé (risque XSS via URI)
          // connectSrc : autoriser les services tiers appelés côté backend (APIs externes)
          connectSrc: ["'self'", "https://api.x.com", "https://www.linkedin.com", "https://accounts.google.com"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameSrc: ["'none'"],
          // formAction: restreindre les cibles de soumission de formulaires
          formAction: ["'self'"],
          // baseUri: empêcher les injections de base URI
          baseUri: ["'self'"],
          upgradeInsecureRequests: [],
        },
      },
      crossOriginEmbedderPolicy: false, // Permettre les ressources cross-origin
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: {
        maxAge: 31536000, // 1 an
        includeSubDomains: true,
        preload: true,
      },
    }));

    // --- CORS Configuration ---
    // En production, filtrer les origines localhost pour réduire la surface d'attaque
    const isProduction = config.nodeEnv === 'production';
    const allowedOrigins = config.cors.origin
      .split(',')
      .map((o: string) => o.trim())
      .filter((o: string) => !isProduction || !o.startsWith('http://localhost'));

    this.app?.use(cors({
      origin: (origin, callback) => {
        // En production, bloquer les requêtes sans origine (curl, scripts, iframes)
        // En développement, les autoriser pour faciliter les tests locaux
        if (!origin) {
          // Pas d'Origin = navigation browser directe (OAuth redirect, curl, etc.)
          // On laisse passer sans header CORS — pas de risque CSRF car CSRF est géré séparément
          return callback(null, false);
        }

        if (allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          logger.warn(`CORS blocked origin: ${origin}`);
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
      // X-CSRF-Token requis pour que le middleware CSRF accepte les requêtes cross-origin
      allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
      // Le navigateur garde la réponse à la requête OPTIONS au lieu de la refaire avant chaque
      // appel (Chrome plafonne à 2 h, Firefox à 24 h, Safari à 10 min).
      maxAge: 7200,
    }));
    // --- END CORS Configuration ---

    // Body Parsers
    // verify capture le body brut avant parsing JSON — nécessaire pour vérifier
    // les signatures HMAC des webhooks PawaPay (x-pawapay-signature)
    this.app?.use(json({
      limit: '10mb',
      verify: (req: any, _res, buf) => { req.rawBody = buf; },
    }));
    this.app?.use(urlencoded({ extended: true, limit: '10mb' }));

    // Other Middlewares
    this.app?.use(compression());
    this.app?.use(cookieParser());
    // Session pour OAuth state/PKCE (Twitter, LinkedIn). sameSite:'none' requis
    // pour que le cookie soit renvoyé lors de la redirection cross-site OAuth.
    const SessionStore = MemoryStore(session);
    this.app?.use(session({
      secret: (() => {
        const s = process.env.SESSION_SECRET;
        if (!s) throw new Error('SESSION_SECRET environment variable is required');
        return s;
      })(),
      resave: false,
      saveUninitialized: false,
      store: new SessionStore({ checkPeriod: 10 * 60 * 1000 }), // purge expirées toutes les 10 min
      cookie: {
        httpOnly: true,
        secure: config.nodeEnv === 'production',
        sameSite: config.nodeEnv === 'production' ? 'none' : 'lax',
        maxAge: 10 * 60 * 1000, // 10 min (OAuth flow)
      },
    }));
    this.app?.use(passportConfig.initialize());
    this.app?.use(passportConfig.session());


    // Middleware léger : décode le JWT sans base de données pour identifier l'utilisateur
    // avant que le rate limiter ne tourne. Cela évite que des utilisateurs derrière le
    // même NAT/proxy partagent le même compteur de rate limit.
    this.app?.use('/api/', (req: any, _res: Response, next: NextFunction) => {
      try {
        let token: string | undefined = req.headers['authorization']?.split(' ')[1];
        if (!token) token = req.cookies?.token;
        if (token) {
          const decoded = jwt.verify(token, config.jwt.secret) as any;
          if (decoded?.id) req._rateLimitUserId = decoded.id;
        }
      } catch {
        // Token invalide ou absent — le rate limiter utilisera l'IP comme fallback
      }
      next();
    });

    // Rate Limiting global — clé = user ID (JWT décodé sans DB) si authentifié, sinon IP.
    // Limite plus généreuse pour les utilisateurs authentifiés car une SPA fait
    // de nombreux appels simultanés au chargement de chaque page.
    this.app?.use(
      '/api/',
      rateLimit({
        windowMs: config.rateLimit.windowMs,       // 15 min par défaut
        max: (req: any) => req._rateLimitUserId
          ? config.rateLimit.maxRequests           // authentifié : limite configurée
          : Math.min(config.rateLimit.maxRequests, 300), // non-authentifié : 300 max
        standardHeaders: true,   // envoie RateLimit-* headers (RFC 6585)
        legacyHeaders: false,
        keyGenerator: (req: any) => req._rateLimitUserId ?? ipKeyGenerator(req),
        skip: (req: any) => req._rateLimitUserId && req.user?.role === 'ADMIN',
        handler: (req, res) => {
          const windowSec = Math.ceil(config.rateLimit.windowMs / 1000);
          res.setHeader('Retry-After', String(windowSec));
          res.status(429).json({
            error: 'Trop de requêtes.',
            message: `Vous avez effectué trop de requêtes. Veuillez patienter ${Math.ceil(windowSec / 60)} minute(s) avant de réessayer.`,
            retryAfter: windowSec,
          });
        },
      })
    );

    // --- CSRF Protection (HMAC stateless — sans cookie) ---
    // Routes publiques exemptées : pas d'état authentifié à protéger + CORS + Content-Type JSON
    // suffisent à bloquer les attaques cross-site sur ces endpoints.
    const CSRF_PUBLIC_PATHS = new Set([
      '/login', '/register', '/request-password-reset', '/reset-password',
      '/confirm-email', '/resend-confirmation', '/csrf-token',
      // Retour OAuth — échange du code à usage unique (équivalent d'un login : pas encore de session)
      '/oauth/exchange',
      // Analytics visiteurs non-authentifiés
      '/analytics/page-view', '/analytics/page-duration',
      // Préinscription webinaire — public, pas d'état auth
      '/webinars/preregister',
      // Relais Meta CAPI — appelé par le navigateur (visiteur potentiellement anonyme)
      '/meta/track',
      // Remontée des erreurs front — envoyée en keepalive, souvent pendant un crash (pas de token CSRF fiable)
      '/client-errors',
    ]);
    this.app?.use('/api/', (req, res, next) => {
      // req.path est relatif au préfixe /api/ (ex: /login pour /api/login)
      if (CSRF_PUBLIC_PATHS.has(req.path)) return next();
      // Routes OG publiques : crawlers sociaux n'ont pas de token CSRF
      if (req.path.startsWith('/og/')) return next();
      // Webhooks PawaPay : POST depuis les serveurs PawaPay, pas de CSRF token navigateur
      if (req.path.startsWith('/pawapay/webhook')) return next();
      if (req.path.match(/^\/payment-links\/[^/]+\/pay$/)) return next();
      // Paiement échelonné via lien tokenisé (email/WhatsApp) : pas de token CSRF navigateur
      if (req.path.match(/^\/installments\/by-token\/[^/]+\/pay$/)) return next();
      return doubleCsrfProtection(req, res, next);
    });

    // Request Logger (Pino with structured logging)
    this.app?.use(attachRequestId);
    this.app?.use(requestLogger);

    // Static Files
    this.app?.use('/', Express.static(path.join(__dirname, '../public/')));

    logger.info('Middlewares initialized');
  }

  private initializeRoutes() {
    // OAuth Social Login (HORS /api — redirections navigateur)
    this.app?.use('/auth', oauthRoutes); // /auth/google, /auth/facebook, /auth/linkedin

    // Health Check Routes (liveness, readiness, deep)
    this.app?.use('/health', healthRoutes);
    this.app?.use('/api/health', healthRoutes); // Also expose at /api/health for backwards compatibility

    // CSRF Token endpoint — appelé par le frontend au démarrage et après login
    // Retourne le token dans le body ET pose le cookie CSRF (httpOnly)
    this.app?.get('/api/csrf-token', (req, res) => {
      const token = generateCsrfToken(req, res);
      res.json({ csrfToken: token });
    });

    // API Routes
    this.app?.use('/api/users', userRoutes);
    this.app?.use('/api/stocks', stockRoutes);
    this.app?.use('/api/valuation', valuationRoutes);
    this.app?.use('/api/gscore', gscoreRoutes);
    this.app?.use('/api/indices', indexRoutes);
    this.app?.use('/api/portfolios', portfolioRoutes);
    this.app?.use('/api/homepage', homepageRoutes);
    this.app?.use('/api/watchlist', watchlistRoutes);
    this.app?.use("/api/learning-modules", learningRoutes);
    this.app?.use("/api/news", newsRoutes);
    this.app?.use('/api/', authRoutes);
    this.app?.use('/api/profile', profileRoutes);         // Profil social + follow
    this.app?.use('/api/achievements', achievementRoutes); // Achievements/badges
    this.app?.use('/api/activities', activityRoutes);      // Activités utilisateur
    this.app?.use('/api/leaderboard', leaderboardRoutes);  // Classements
    this.app?.use('/api/contact', contactRoutes);          // Formulaire de contact
    this.app?.use('/api/reviews', reviewRoutes);           // Avis utilisateurs
    this.app?.use('/api/subscriptions', subscriptionRoutes); // Tracking abonnements
    this.app?.use('/api/admin', adminRoutes);              // Admin dashboard
    this.app?.use('/api/analytics', analyticsRoutes);       // Analytics tracking
    this.app?.use('/api/client-errors', clientErrorRoutes); // Erreurs front remontées (dashboard admin)
    this.app?.use('/api/price-alerts', priceAlertRoutes);   // Price alerts
    this.app?.use('/api/social', socialRoutes);              // Social features (posts, likes, comments)
    this.app?.use('/api/investor-profile', investorProfileRoutes); // Investor DNA & onboarding
    this.app?.use('/api/upload', uploadRoutes);                    // File uploads (avatar, banner, posts)
    this.app?.use('/api/notifications', notificationRoutes);        // Notifications
    this.app?.use('/api/communities', communityRoutes);              // Communities (groupes)
    this.app?.use('/api/moderation', moderationRoutes);              // Moderation (reports, bans, keywords)
    this.app?.use('/api/challenge', challengeRoutes);                // Challenge AfriBourse 2026
    this.app?.use('/api/events', eventsRoutes);                      // Événements Challenge
    this.app?.use('/api/gamification', gamificationRoutes);          // Système de gamification (XP, niveaux, streaks, badges)
    this.app?.use('/api/cron', cronRoutes);                            // Endpoints CRON securises (QStash/Bearer)
    this.app?.use('/api/push', pushRoutes);                              // Push notifications (Web Push API)
    this.app?.use('/api/ai', aiRoutes);                                   // IA Proxy — Gemini (clé côté serveur uniquement)
    this.app?.use('/api/trial', trialRoutes);                              // Essai gratuit 2 semaines features IA
    this.app?.use('/api/webinars', webinarRoutes);                         // Préinscriptions webinaires
    this.app?.use('/api/pack-referral', referralRoutes);                   // Programme ambassadeur Pack Parcours
    this.app?.use('/api/time-machine', timeMachineRoutes);                 // Time Machine — Apprentissage guidé historique
    this.app?.use('/api/og', ogRoutes);                                    // Open Graph images (PNG, public, crawlers sociaux)
    this.app?.use('/api/pawapay', pawaPayRoutes);                          // PawaPay Mobile Money (dépôts, remboursements, webhooks)
    this.app?.use('/api/promo', promoRoutes);                              // Promos utilisateur ciblées (réductions automatiques)
    this.app?.use('/api/payment-links', paymentLinkRoutes);               // Liens de paiement uniques (admin → client)
    this.app?.use('/api/installments', installmentRoutes);                 // Paiement échelonné Pack Parcours (3 mensualités)
    this.app?.use('/api/articles', articleInteractionRoutes);              // Likes & commentaires articles
    this.app?.use('/api/certificates', certificateRoutes);                 // Certificats de participation webinaires
    this.app?.use('/api/meta', metaRoutes);                                 // Meta API Conversions (relais navigateur → CAPI serveur)
    this.app?.use('/api/real-portfolio', realPortfolioRoutes);             // Portefeuille réel importé (import, cohérence, reporting factuel)

    // Static Uploads Route — même racine absolue que l'écriture des fichiers (upload.config)
    this.app?.use('/uploads', Express.static(UPLOADS_ROOT));

    logger.info('Routes initialized');
  }

  private initializeErrorsHandling() {
    this.app?.use(notFoundHandler);
    this.app?.use(errorHandler);
    logger.info('Error handlers initialized');
  }

  public async start() {
    try {
      // CONSOLIDATION : Appel unique à la connexion Prisma
      await connectPrismaDatabase();

      // Tutor RAG — chargement de la base de modules en mémoire
      buildKnowledgeBase().catch((err) =>
        logger.warn({ err }, '[TUTOR RAG] Échec du chargement initial (non bloquant)'),
      );

      // Redis Cache
      const redis = getRedisClient();
      if (redis) {
        logger.info('Redis cache: active (Upstash REST)');
      } else {
        logger.info('Redis cache: disabled');
      }

      // Start Server
      this.server?.listen(config.port, config.host as string, () => {
        logger.info({ port: config.port, host: config.host }, `Server started on http://${config.host}:${config.port}`);
        logger.info({ env: config.nodeEnv }, `Environment: ${config.nodeEnv}`);
        logger.info(`CORS origins: ${config.cors.origin}`);
        logger.info(`Database: ${config.database.uri.replace(/\/\/.*@/, '//***:***@')}`);
      });

      // Graceful Shutdown Listeners
      process.on('SIGINT', this.shutdown.bind(this));
      process.on('SIGTERM', this.shutdown.bind(this));
    } catch (error) {
      // Disconnect DB on startup error
      await disconnectPrismaDatabase();
      logger.error({ error }, 'Failed to start server');
      process.exit(1);
    }
  }

  public async shutdown() {
    logger.info('Server shutting down...');
    await disconnectPrismaDatabase();
    this.server?.close(() => {
      logger.info('Server stopped');
      process.exit(0);
    });

    // Force shutdown after timeout
    setTimeout(() => {
      logger.error('Server did not shut down gracefully. Forcing exit.');
      process.exit(1);
    }, 10000);
  }
}

// Instantiate and start the App
const app = new App();
app.start().catch((error) => {
  logger.error({ error }, 'Failed to start application');
  process.exit(1);
});



