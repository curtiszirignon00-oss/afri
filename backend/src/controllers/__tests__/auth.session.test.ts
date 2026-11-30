// Sessions : refresh tokens stockés en empreinte, rotation, période de grâce, expiration,
// déconnexion qui révoque, échange du code OAuth.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.API_KEY = 'test-api-key';
  process.env.SESSION_SECRET = 'test-session-secret';

  // Mini base utilisateurs en mémoire, avec les seuls filtres utilisés par le contrôleur
  const users: any[] = [];
  const matches = (u: any, where: any): boolean => {
    if (where.OR) return where.OR.some((w: any) => matches(u, w));
    return Object.entries(where).every(([k, v]) => {
      if (v !== null && typeof v === 'object') throw new Error(`filtre objet inattendu sur ${k}`);
      return u[k] === v;
    });
  };
  const user = {
    findFirst: vi.fn(async ({ where }: any) => users.find((u) => matches(u, where)) ?? null),
    findUnique: vi.fn(async ({ where }: any) => users.find((u) => matches(u, where)) ?? null),
    update: vi.fn(async ({ where, data }: any) => {
      const u = users.find((x) => x.id === where.id);
      if (!u) throw new Error('user introuvable');
      Object.assign(u, data);
      return u;
    }),
  };
  return { users, prisma: { user, userProfile: { findUnique: vi.fn().mockResolvedValue(null) }, freeTrial: { findFirst: vi.fn().mockResolvedValue(null) } } };
});

vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/prisma', () => ({ default: h.prisma }));
vi.mock('../../config/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log, default: log };
});
vi.mock('../../services/email.service', () => ({
  sendConfirmationEmail: vi.fn(), sendPasswordResetEmail: vi.fn(), sendReengagementEmail1: vi.fn(),
}));
vi.mock('../../services/users.service.prisma', () => ({}));
vi.mock('../../services/portfolio.service.prisma', () => ({}));
vi.mock('../../services/streak.service', () => ({}));
vi.mock('../../services/achievement.service', () => ({}));
vi.mock('../../services/audit.service', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined), getClientIp: () => '127.0.0.1', getUserAgent: () => 'test',
}));

import { refreshToken, logout, exchangeOAuthCode } from '../auth.controller';
import { hashRefreshToken, deriveNextRefreshToken, generateRefreshToken, isHashedRefreshToken } from '../../utils/token.utils';
import { createOAuthLoginCode, consumeOAuthLoginCode } from '../../utils/oauthLoginCodes';
import { signJWT } from '../../utils';

function mockRes() {
  const res: any = { statusCode: 200, body: undefined, cookies: {} as Record<string, string>, cleared: [] as string[] };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  res.cookie = (n: string, v: string) => { res.cookies[n] = v; return res; };
  res.clearCookie = (n: string) => { res.cleared.push(n); return res; };
  res.setHeader = () => res;
  return res;
}
async function call(handler: any, req: Record<string, unknown>) {
  const res = mockRes();
  let error: any = null;
  await handler({ cookies: {}, body: {}, headers: {}, ...req }, res, (e: any) => { error = e; });
  return { res, error, status: error ? error.statusCode : res.statusCode };
}
const refresh = (req: Record<string, unknown>) => call(refreshToken, req);

function addUser(overrides: Record<string, unknown> = {}) {
  const u = {
    id: `u${h.users.length + 1}`, email: `u${h.users.length + 1}@test.com`, role: 'user',
    remember_token: null, previous_remember_token: null, previous_token_rotated_at: null,
    last_login_at: new Date(), ...overrides,
  };
  h.users.push(u);
  return u;
}

beforeEach(() => {
  h.users.length = 0;
  vi.clearAllMocks();
});

describe('refresh — stockage en empreinte', () => {
  it('fait tourner le token et ne garde que des empreintes en base', async () => {
    const t1 = generateRefreshToken();
    const u = addUser({ remember_token: hashRefreshToken(t1) });

    const r = await refresh({ body: { refreshToken: t1 } });
    expect(r.status).toBe(200);
    const t2 = r.res.body.refreshToken;
    expect(t2).toMatch(/^[a-f0-9]{64}$/);
    expect(t2).not.toBe(t1);
    expect(r.res.cookies.rtk).toBe(t2);
    expect(typeof r.res.body.token).toBe('string');

    expect(u.remember_token).toBe(hashRefreshToken(t2));
    expect(u.previous_remember_token).toBe(hashRefreshToken(t1));
    expect(isHashedRefreshToken(u.remember_token)).toBe(true);
    expect(JSON.stringify(u)).not.toContain(t2); // le token brut n'est nulle part en base
    expect(JSON.stringify(u)).not.toContain(t1);

    // La chaîne continue normalement
    const r2 = await refresh({ cookies: { rtk: t2 } });
    expect(r2.status).toBe(200);
    expect(u.remember_token).toBe(hashRefreshToken(r2.res.body.refreshToken));
  });

  it('période de grâce : l\'ancien token redonne le token courant, sans nouvelle rotation', async () => {
    const t1 = generateRefreshToken();
    const u = addUser({ remember_token: hashRefreshToken(t1) });
    const first = await refresh({ body: { refreshToken: t1 } });
    const current = first.res.body.refreshToken;
    const stored = u.remember_token;

    // Deuxième onglet, encore avec l'ancien token
    const second = await refresh({ body: { refreshToken: t1 } });
    expect(second.status).toBe(200);
    expect(second.res.body.refreshToken).toBe(current);
    expect(u.remember_token).toBe(stored);
  });

  it('hors période de grâce, l\'ancien token est refusé', async () => {
    const t1 = generateRefreshToken();
    const u = addUser({ remember_token: hashRefreshToken(t1) });
    await refresh({ body: { refreshToken: t1 } });
    u.previous_token_rotated_at = new Date(Date.now() - 11 * 60 * 1000);
    expect((await refresh({ body: { refreshToken: t1 } })).status).toBe(401);
  });

  it('refuse un token inconnu, et un token dérivé sans le secret serveur', async () => {
    const t1 = generateRefreshToken();
    addUser({ remember_token: hashRefreshToken(t1) });
    expect((await refresh({ body: { refreshToken: generateRefreshToken() } })).status).toBe(401);
    // Connaître l'empreinte stockée ne suffit pas à se connecter
    expect((await refresh({ body: { refreshToken: hashRefreshToken(t1).slice(3) } })).status).toBe(401);
  });

  it('refuse tout ce qui n\'est pas une chaîne hexadécimale (injection de filtre)', async () => {
    addUser({ remember_token: hashRefreshToken(generateRefreshToken()) });
    for (const bad of [{ startsWith: 'a' }, { not: null }, ['a'], 42, true, 'pas-hex', 'h1:abcdef0123456789']) {
      const r = await refresh({ body: { refreshToken: bad } });
      expect(r.status, JSON.stringify(bad)).toBe(401);
    }
    expect((await refresh({ cookies: { rtk: { startsWith: 'a' } } })).status).toBe(401);
    expect((await refresh({})).status).toBe(401);
  });

  it('cookie périmé + bon token dans le corps : la session continue', async () => {
    const t1 = generateRefreshToken();
    addUser({ remember_token: hashRefreshToken(t1) });
    const r = await refresh({ cookies: { rtk: generateRefreshToken() }, body: { refreshToken: t1 } });
    expect(r.status).toBe(200);
  });

  it('session inactive depuis plus de 30 jours : refusée et révoquée', async () => {
    const t1 = generateRefreshToken();
    const old = new Date(Date.now() - 31 * 24 * 3600 * 1000);
    const u = addUser({ remember_token: hashRefreshToken(t1), last_login_at: old });
    expect((await refresh({ body: { refreshToken: t1 } })).status).toBe(401);
    expect(u.remember_token).toBeNull();
  });

  it('session active régulièrement : pas d\'expiration même si la connexion est ancienne', async () => {
    const t1 = generateRefreshToken();
    addUser({
      remember_token: hashRefreshToken(t1),
      last_login_at: new Date(Date.now() - 90 * 24 * 3600 * 1000),
      previous_token_rotated_at: new Date(Date.now() - 2 * 24 * 3600 * 1000),
    });
    expect((await refresh({ body: { refreshToken: t1 } })).status).toBe(200);
  });
});

describe('refresh — sessions ouvertes avant le changement (token en clair)', () => {
  it('reste connecté et bascule en empreinte à la première rotation', async () => {
    const legacy = generateRefreshToken();
    const u = addUser({ remember_token: legacy });
    const r = await refresh({ body: { refreshToken: legacy } });
    expect(r.status).toBe(200);
    expect(isHashedRefreshToken(u.remember_token)).toBe(true);
    expect(u.remember_token).toBe(hashRefreshToken(r.res.body.refreshToken));
    // période de grâce sur l'ancien token en clair
    const again = await refresh({ body: { refreshToken: legacy } });
    expect(again.res.body.refreshToken).toBe(r.res.body.refreshToken);
  });

  it('période de grâce entre deux tokens encore en clair', async () => {
    const prev = generateRefreshToken();
    const cur = generateRefreshToken();
    addUser({ remember_token: cur, previous_remember_token: prev, previous_token_rotated_at: new Date() });
    const r = await refresh({ body: { refreshToken: prev } });
    expect(r.status).toBe(200);
    expect(r.res.body.refreshToken).toBe(cur);
  });
});

describe('logout', () => {
  it('révoque la session à partir du refresh token (access token expiré, pas de cookie)', async () => {
    const t1 = generateRefreshToken();
    const u = addUser({ remember_token: hashRefreshToken(t1) });
    const r = await call(logout, { body: { refreshToken: t1 } });
    expect(r.status).toBe(200);
    expect(u.remember_token).toBeNull();
    expect(r.res.cleared).toEqual(['token', 'rtk']);
    expect((await refresh({ body: { refreshToken: t1 } })).status).toBe(401);
  });

  it('révoque la session à partir d\'un access token valide', async () => {
    const u = addUser({ remember_token: hashRefreshToken(generateRefreshToken()) });
    const jwt = signJWT({ id: u.id, email: u.email, role: 'user' });
    const r = await call(logout, { headers: { authorization: `Bearer ${jwt}` } });
    expect(r.status).toBe(200);
    expect(u.remember_token).toBeNull();
  });

  it('sans identification : répond 200 sans toucher à personne', async () => {
    const u = addUser({ remember_token: hashRefreshToken(generateRefreshToken()) });
    const before = u.remember_token;
    for (const body of [{}, { refreshToken: generateRefreshToken() }, { refreshToken: { not: null } }]) {
      const r = await call(logout, { body });
      expect(r.status).toBe(200);
    }
    expect(u.remember_token).toBe(before);
  });
});

describe('échange du code OAuth', () => {
  it('donne les jetons une seule fois', async () => {
    const u = addUser();
    const code = createOAuthLoginCode(u.id);
    const r = await call(exchangeOAuthCode, { body: { code } });
    expect(r.status).toBe(200);
    expect(r.res.body.token).toEqual(expect.any(String));
    expect(u.remember_token).toBe(hashRefreshToken(r.res.body.refreshToken));
    expect(r.res.cookies.rtk).toBe(r.res.body.refreshToken);
    // le refresh token obtenu fonctionne
    expect((await refresh({ body: { refreshToken: r.res.body.refreshToken } })).status).toBe(200);
    // rejoué : refusé
    expect((await call(exchangeOAuthCode, { body: { code } })).status).toBe(401);
  });

  it('refuse un code inconnu, mal formé ou expiré', async () => {
    const u = addUser();
    for (const code of [undefined, '', 'abc', 'f'.repeat(64), { $ne: null }, 12]) {
      expect((await call(exchangeOAuthCode, { body: { code } })).status, String(code)).toBe(401);
    }
    vi.useFakeTimers();
    try {
      const code = createOAuthLoginCode(u.id);
      vi.advanceTimersByTime(61_000);
      expect(consumeOAuthLoginCode(code)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('dérivation du token suivant', () => {
  it('est stable pour un même token et dépend du secret serveur', () => {
    const t = generateRefreshToken();
    const a = deriveNextRefreshToken(t);
    expect(deriveNextRefreshToken(t)).toBe(a);
    process.env.JWT_SECRET = 'autre-secret';
    try {
      expect(deriveNextRefreshToken(t)).not.toBe(a);
    } finally {
      process.env.JWT_SECRET = 'test-jwt-secret';
    }
  });
});
