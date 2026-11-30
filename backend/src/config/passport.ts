import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { Strategy as OAuth2Strategy } from 'passport-oauth2';
import crypto from 'crypto';
import prisma from './prisma';

// ═══════════════════════════════════════════════════════
// STATE STORE OAUTH — MongoDB (collection oauth_states)
// Utilise la connexion MongoDB existante via Prisma.
// TTL géré par un index MongoDB expireAfterSeconds.
// Multi-instance, survit aux redémarrages.
// ═══════════════════════════════════════════════════════

// Crée l'index TTL sur la collection oauth_states au démarrage (idempotent)
async function ensureOAuthStatesTTLIndex() {
  try {
    await prisma.$runCommandRaw({
      createIndexes: 'oauth_states',
      indexes: [{ key: { expireAt: 1 }, name: 'ttl_expireAt', expireAfterSeconds: 0 }],
    });
  } catch {
    // Index déjà existant ou erreur non-bloquante
  }
}
ensureOAuthStatesTTLIndex();

class MongoStateStore {
  // arity=5 : passport-oauth2 passe (req, verifier, state, meta, callback) quand PKCE est actif
  async store(_req: any, verifier: string, _state: any, _meta: any, callback: (err: any, state?: string) => void) {
    try {
      const handle = crypto.randomBytes(16).toString('hex');
      const expireAt = new Date(Date.now() + 10 * 60 * 1000); // TTL 10 min

      await prisma.$runCommandRaw({
        insert: 'oauth_states',
        documents: [{ _id: handle, codeVerifier: verifier, expireAt }],
      });

      callback(null, handle);
    } catch (err) {
      callback(err);
    }
  }

  // arity=3 : passport-oauth2 passe (req, providedState, callback)
  async verify(_req: any, providedState: string, callback: (err: any, codeVerifier: any, state?: any) => void) {
    try {
      // Trouver ET supprimer en une seule opération (findAndModify atomique)
      const result: any = await prisma.$runCommandRaw({
        findAndModify: 'oauth_states',
        query: { _id: providedState, expireAt: { $gt: new Date() } },
        remove: true,
      });

      const doc = result?.value;
      if (!doc) return callback(null, false);

      callback(null, doc.codeVerifier ?? true);
    } catch (err) {
      callback(err, false);
    }
  }
}

console.info('[OAuth] State store: MongoDB (multi-instance, TTL index)');

const twitterStateStore = new MongoStateStore();
const linkedinStateStore = new MongoStateStore();

// ═══════════════════════════════════════════════════════
// HELPER : Trouver ou créer un user OAuth
// ═══════════════════════════════════════════════════════
export async function findOrCreateOAuthUser(profile: any, provider: string) {
  const providerUserId = profile.id;
  const email = profile.emails?.[0]?.value;
  const avatar = profile.photos?.[0]?.value;
  const displayName = profile.displayName || profile.username || '';
  const firstName =
    profile.name?.givenName || displayName.split(' ')[0] || 'Utilisateur';
  const lastName =
    profile.name?.familyName ||
    displayName.split(' ').slice(1).join(' ') ||
    '';

  // 1. Compte OAuth déjà lié ?
  const existingOAuth = await prisma.oAuthAccount.findUnique({
    where: {
      provider_provider_user_id: { provider, provider_user_id: providerUserId },
    },
    include: { user: true },
  });
  if (existingOAuth) {
    // S'assurer que les utilisateurs OAuth sans email sont bien confirmés
    if (!existingOAuth.user.email_verified_at) {
      await prisma.user.update({
        where: { id: existingOAuth.user.id },
        data: { email_verified_at: new Date() },
      });
    }
    return existingOAuth.user;
  }

  // 2. Email déjà utilisé → fusionner les comptes
  let user = email
    ? await prisma.user.findUnique({ where: { email } })
    : null;

  // Compte local jamais confirmé : rien ne prouve que celui qui l'a créé possède cette adresse.
  // Sans précaution, quelqu'un pourrait s'inscrire avec l'e-mail d'un autre, puis garder son mot
  // de passe une fois que le vrai propriétaire s'est connecté via Google/LinkedIn.
  // Le fournisseur, lui, atteste l'adresse : on confirme le compte et on neutralise tout ce que
  // l'inscription d'origine avait posé (mot de passe, lien de confirmation, sessions).
  if (user && !user.email_verified_at) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        password: '', // plus de connexion par mot de passe tant qu'il n'est pas redéfini (« mot de passe oublié »)
        email_verified_at: new Date(),
        email_confirmation_token: null,
        email_confirmation_expires: null,
        password_reset_token: null,
        password_reset_expires: null,
        remember_token: null,
        previous_remember_token: null,
        previous_token_rotated_at: null,
      } as any,
    });
    console.info(`[OAuth] Compte local non confirmé repris via ${provider} — mot de passe d'origine neutralisé (user ${user.id})`);
  }

  // 3. Créer l'utilisateur si nouveau
  if (!user) {
    // X/Twitter OAuth 2.0 ne retourne pas l'email → email de substitution
    const fallbackEmail = email || `${provider}_${providerUserId}@oauth.afribourse.com`;
    user = await prisma.user.create({
      data: {
        email: fallbackEmail,
        name: firstName,
        lastname: lastName,
        password: '',
        role: 'user',
        email_verified_at: new Date(), // OAuth = identité vérifiée par le provider
      },
    });

    await prisma.portfolio.create({
      data: {
        userId: user.id,
        name: 'Mon Portefeuille',
        cash_balance: 1000000,
        initial_balance: 1000000,
      },
    });
  }

  // 4. Lier le compte OAuth
  await prisma.oAuthAccount.create({
    data: {
      user_id: user.id,
      provider,
      provider_user_id: providerUserId,
      provider_email: email,
      avatar_url: avatar,
    },
  });

  return user;
}

// ═══════════════════════════════════════════════════════
// CALLBACK URLs — dérivées de BACKEND_URL (pas de var séparée à maintenir)
// ═══════════════════════════════════════════════════════
const rawBackendUrl = process.env.BACKEND_URL || 'http://localhost:3001';
const BACKEND_URL = (rawBackendUrl.startsWith('http') ? rawBackendUrl : `https://${rawBackendUrl}`).replace(/\/$/, '');

// ═══════════════════════════════════════════════════════
// STRATÉGIE GOOGLE
// ═══════════════════════════════════════════════════════
passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      callbackURL: `${BACKEND_URL}/auth/google/callback`,
      scope: ['email', 'profile'],
    },
    async (_accessToken, _refreshToken, profile, done) => {
      try {
        const user = await findOrCreateOAuthUser(profile, 'google');
        done(null, user as any);
      } catch (err) {
        console.error('[OAuth] Google error:', err);
        done(null, false as any);
      }
    }
  )
);

// ═══════════════════════════════════════════════════════
// STRATÉGIE X / TWITTER (OAuth 2.0)
// Stratégie custom : OAuth2Strategy + appel X API v2
// ═══════════════════════════════════════════════════════
class XStrategy extends OAuth2Strategy {
  constructor(options: any, verify: any) {
    super(
      {
        authorizationURL: 'https://twitter.com/i/oauth2/authorize',
        tokenURL: 'https://api.x.com/2/oauth2/token',
        ...options,
      },
      verify
    );
    (this as any).name = 'twitter';

    // X API v2 user profile endpoint requires Authorization: Bearer header (not query param)
    ((this as any)._oauth2 as any).useAuthorizationHeaderforGET(true);

    // Twitter token endpoint requires Authorization: Basic (not credentials in POST body)
    const tokenURL = 'https://api.x.com/2/oauth2/token';
    const basicAuth = Buffer.from(`${options.clientID}:${options.clientSecret}`).toString('base64');
    const qs = require('querystring');
    const origRequest = ((this as any)._oauth2 as any)._request.bind((this as any)._oauth2);
    ((this as any)._oauth2 as any)._request = function(
      method: string, url: string, headers: any, postBody: string, accessToken: any, callback: Function
    ) {
      if (method === 'POST' && url === tokenURL) {
        const params = qs.parse(postBody);
        delete params.client_id;
        delete params.client_secret;
        headers = { ...headers, Authorization: `Basic ${basicAuth}` };
        postBody = qs.stringify(params);
      }
      return origRequest(method, url, headers, postBody, accessToken, callback);
    };
  }

  // Récupérer le profil depuis l'API X v2
  userProfile(accessToken: string, done: (err: any, profile?: any) => void) {
    this._oauth2.get(
      'https://api.x.com/2/users/me?user.fields=id,name,username,profile_image_url',
      accessToken,
      (err: any, body: any) => {
        if (err) return done(new Error('Échec de récupération du profil X'));
        try {
          const json = JSON.parse(body);
          const data = json.data;
          const profile = {
            provider: 'twitter',
            id: data.id,
            username: data.username,
            displayName: data.name,
            photos: data.profile_image_url
              ? [{ value: data.profile_image_url }]
              : [],
            emails: [], // X OAuth 2.0 : email nécessite scope 'email' + approbation X
          };
          done(null, profile);
        } catch (e) {
          done(e);
        }
      }
    );
  }
}

passport.use(
  new XStrategy(
    {
      clientID: process.env.TWITTER_CLIENT_ID!,
      clientSecret: process.env.TWITTER_CLIENT_SECRET!,
      callbackURL: `${BACKEND_URL}/auth/twitter/callback`,
      scope: ['tweet.read', 'users.read'],
      pkce: true,    // X/Twitter exige PKCE (code_challenge S256)
      store: twitterStateStore, // State store en mémoire (pas de sessions)
    },
    async (_accessToken: string, _refreshToken: string, profile: any, done: any) => {
      try {
        const user = await findOrCreateOAuthUser(profile, 'twitter');
        done(null, user as any);
      } catch (err) {
        console.error('[OAuth] Twitter error:', err);
        done(null, false);
      }
    }
  )
);

// ═══════════════════════════════════════════════════════
// STRATÉGIE LINKEDIN (OpenID Connect 2023+ — /v2/userinfo)
// passport-linkedin-oauth2 utilise l'ancienne API /v2/me (dépréciée).
// Strategy custom sur OAuth2Strategy + endpoint OIDC /v2/userinfo.
// ═══════════════════════════════════════════════════════
class LinkedInOIDCStrategy extends OAuth2Strategy {
  constructor(options: any, verify: any) {
    super(
      {
        authorizationURL: 'https://www.linkedin.com/oauth/v2/authorization',
        tokenURL: 'https://www.linkedin.com/oauth/v2/accessToken',
        ...options,
      },
      verify
    );
    this.name = 'linkedin';
    // LinkedIn /v2/userinfo (OIDC) requires Authorization: Bearer header, not query param
    (this._oauth2 as any).useAuthorizationHeaderforGET(true);
  }

  userProfile(accessToken: string, done: (err: any, profile?: any) => void) {
    this._oauth2.get(
      'https://api.linkedin.com/v2/userinfo',
      accessToken,
      (err: any, body: any) => {
        if (err) return done(new Error('Failed to fetch LinkedIn profile: ' + JSON.stringify(err)));
        try {
          const json = JSON.parse(body);
          const profile = {
            provider: 'linkedin',
            id: json.sub,
            displayName: json.name || `${json.given_name || ''} ${json.family_name || ''}`.trim(),
            name: { givenName: json.given_name || '', familyName: json.family_name || '' },
            // Une adresse que LinkedIn déclare non vérifiée ne sert pas à retrouver un compte existant
            emails: json.email && json.email_verified !== false ? [{ value: json.email }] : [],
            photos: json.picture ? [{ value: json.picture }] : [],
          };
          done(null, profile);
        } catch (e) {
          done(e);
        }
      }
    );
  }
}

passport.use(
  new LinkedInOIDCStrategy(
    {
      clientID: process.env.LINKEDIN_CLIENT_ID!,
      clientSecret: process.env.LINKEDIN_CLIENT_SECRET!,
      callbackURL: `${BACKEND_URL}/auth/linkedin/callback`,
      scope: ['openid', 'profile', 'email'],
      store: linkedinStateStore, // State store en mémoire (pas de sessions)
    },
    async (_accessToken: string, _refreshToken: string, profile: any, done: any) => {
      try {
        const user = await findOrCreateOAuthUser(profile, 'linkedin');
        done(null, user as any);
      } catch (err) {
        console.error('[OAuth] LinkedIn error:', err);
        done(null, false);
      }
    }
  )
);

// Serialize/Deserialize pour la session temporaire X OAuth 2.0
passport.serializeUser((user: any, done) => done(null, user.id));
passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user);
  } catch (err) {
    done(err);
  }
});

export default passport;
