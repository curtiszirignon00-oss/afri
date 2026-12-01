// E-mail de confirmation : envoyé à l'inscription et au renvoi, lien valable 72 heures
// (getTokenExpirationDate compte en minutes : un appel avec « 72 » donnait 72 minutes).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.API_KEY = 'test-api-key';
  process.env.SESSION_SECRET = 'test-session-secret';
  const users: any[] = [];
  return {
    users,
    usersService: {
      getUserByEmail: vi.fn(async (email: string) => users.find((u) => u.email === email) ?? null),
      getUserByConfirmationToken: vi.fn(async (token: string) => users.find((u) => u.email_confirmation_token === token) ?? null),
      createUser: vi.fn(async (data: any) => { const u = { id: `u${users.length + 1}`, email_verified_at: null, ...data }; users.push(u); return u; }),
      updateConfirmationToken: vi.fn(async (id: string, token: string, expires: Date) => {
        Object.assign(users.find((u) => u.id === id), { email_confirmation_token: token, email_confirmation_expires: expires });
      }),
      confirmUserEmail: vi.fn(async (id: string) => {
        const u = users.find((x) => x.id === id);
        Object.assign(u, { email_verified_at: new Date(), email_confirmation_token: null, email_confirmation_expires: null });
        return u;
      }),
    },
    sendConfirmationEmail: vi.fn(async () => {}),
    prisma: {
      user: { update: vi.fn(async () => ({})) },
      userProfile: { findUnique: vi.fn().mockResolvedValue({ survey_completed: false }) },
    },
  };
});

vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/prisma', () => ({ default: h.prisma }));
vi.mock('../../config/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log, default: log };
});
vi.mock('../../services/email.service', () => ({
  sendConfirmationEmail: h.sendConfirmationEmail, sendPasswordResetEmail: vi.fn(), sendReengagementEmail1: vi.fn(),
}));
vi.mock('../../services/users.service.prisma', () => h.usersService);
vi.mock('../../services/portfolio.service.prisma', () => ({ createPortfolio: vi.fn(async () => ({})) }));
vi.mock('../../services/streak.service', () => ({}));
vi.mock('../../services/achievement.service', () => ({}));
vi.mock('../../services/audit.service', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined), getClientIp: () => '127.0.0.1', getUserAgent: () => 'test',
}));

import { register, resendConfirmationEmail, confirmEmail, login } from '../auth.controller';

function mockRes() {
  const res: any = { statusCode: 200, body: undefined, cookies: {} as Record<string, string> };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  res.cookie = (n: string, v: string) => { res.cookies[n] = v; return res; };
  res.clearCookie = () => res;
  res.setHeader = () => res;
  return res;
}
async function call(handler: any, req: Record<string, unknown>) {
  const res = mockRes();
  let error: any = null;
  await handler({ cookies: {}, body: {}, query: {}, headers: {}, ...req }, res, (e: any) => { error = e; });
  return { res, error, status: error ? error.statusCode : res.statusCode };
}

const HOUR = 3600_000;
const signup = (email = 'awa@test.com') =>
  call(register, { body: { name: 'Awa', lastname: 'Test', email, password: 'Test1234!abc' } });

beforeEach(() => {
  h.users.length = 0;
  vi.clearAllMocks();
});

describe('e-mail de confirmation', () => {
  it("l'inscription envoie l'e-mail avec le jeton enregistré, valable 72 heures", async () => {
    const before = Date.now();
    const { status, res } = await signup();
    expect(status).toBe(201);
    expect(res.body.emailSent).toBe(true);
    expect(res.body).not.toHaveProperty('lazyRegistration');

    const u = h.users[0];
    expect(h.sendConfirmationEmail).toHaveBeenCalledWith({ email: 'awa@test.com', name: 'Awa', confirmationToken: u.email_confirmation_token });
    const ttl = new Date(u.email_confirmation_expires).getTime() - before;
    expect(ttl).toBeGreaterThan(71.9 * HOUR);
    expect(ttl).toBeLessThan(72.1 * HOUR);
  });

  it("le lien marche encore 70 heures après l'inscription", async () => {
    await signup();
    const token = h.users[0].email_confirmation_token;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 70 * HOUR);
    try {
      const { status, res } = await call(confirmEmail, { query: { token } });
      expect(status).toBe(200);
      expect(res.body.verified).toBe(true);
      expect(res.body.token).toBeTruthy();
      expect(h.users[0].email_verified_at).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('le lien est refusé après 72 heures', async () => {
    await signup();
    const token = h.users[0].email_confirmation_token;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 73 * HOUR);
    try {
      const { status } = await call(confirmEmail, { query: { token } });
      expect(status).toBe(400);
      expect(h.users[0].email_verified_at).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('le renvoi crée un nouveau jeton valable 72 heures et renvoie l\'e-mail', async () => {
    await signup();
    const first = h.users[0].email_confirmation_token;
    const before = Date.now();
    const { status } = await call(resendConfirmationEmail, { body: { email: 'awa@test.com' } });
    expect(status).toBe(200);
    const u = h.users[0];
    expect(u.email_confirmation_token).not.toBe(first);
    expect(h.sendConfirmationEmail).toHaveBeenLastCalledWith({ email: 'awa@test.com', name: 'Awa', confirmationToken: u.email_confirmation_token });
    expect(new Date(u.email_confirmation_expires).getTime() - before).toBeGreaterThan(71.9 * HOUR);
  });

  it("si l'envoi échoue, l'inscription aboutit quand même et le signale", async () => {
    h.sendConfirmationEmail.mockRejectedValueOnce(new Error('SMTP down'));
    const { status, res } = await signup();
    expect(status).toBe(201);
    expect(res.body.emailSent).toBe(false);
  });

  it('un compte non confirmé ne peut pas se connecter', async () => {
    await signup();
    const { status } = await call(login, { body: { email: 'awa@test.com', password: 'Test1234!abc' } });
    expect(status).toBe(403);
  });
});
