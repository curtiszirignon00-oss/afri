// Prix et devise des dépôts : tout est décidé par le serveur, rien n'est pris chez le client.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
  const model = () => ({
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  });
  return {
    prisma: {
      payment: model(), refund: model(), webinarRegistration: model(), userPromo: model(),
      packReferralCode: model(), packReferral: model(), user: model(), installmentPlan: model(),
      paymentLink: model(), subscription: model(), newsArticle: model(), $transaction: vi.fn().mockResolvedValue([]),
    },
    initiateDeposit: vi.fn(),
    initiateRefund: vi.fn(),
    initiatePaymentPageSession: vi.fn(),
    getDeposit: vi.fn(),
    getRefund: vi.fn(),
  };
});

vi.mock('../../config/database', () => ({ prisma: h.prisma }));
vi.mock('../../config/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log, default: log };
});
vi.mock('../../services/pawapay.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/pawapay.service')>();
  return {
    ...actual, // resolveChargeCurrency : la vraie règle de devise
    initiateDeposit: h.initiateDeposit,
    initiateRefund: h.initiateRefund,
    initiatePaymentPageSession: h.initiatePaymentPageSession,
    getDeposit: h.getDeposit,
    getRefund: h.getRefund,
  };
});
vi.mock('../../services/email.service', () => ({
  sendWebinarPaymentConfirmEmail: vi.fn().mockResolvedValue(undefined),
  sendInstallmentProgressEmail: vi.fn().mockResolvedValue(undefined),
  sendWebinarConfirmationEmail: vi.fn().mockResolvedValue(undefined),
  sendAnalysisPackConfirmationEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../services/meta-capi.service', () => ({ buildUserData: vi.fn(() => ({})), sendMetaEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../webinar.controller', () => ({ CURRENT_COHORT: 'test-cohort', checkAnalysisSeat: vi.fn().mockResolvedValue(null) }));

import { createDeposit, handleRefundCallback, processVerifiedDeposit } from '../pawapay.controller';
import { payViaLink } from '../paymentLink.controller';
import { resolveChargeCurrency, toStatementText } from '../../services/pawapay.service';
import { ANALYSIS_PACK_ID, ANALYSIS_PACK_IDS, analysisPackPrice } from '../../config/analysisPacks';

const PACK = 'pack-parcours-investisseur';

function mockRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  return res;
}
const deposit = async (body: Record<string, unknown>, user?: { id: string }) => {
  const res = mockRes();
  await createDeposit({ body, user } as any, res);
  return res;
};
const base = { planName: 'Test', currency: 'XOF', correspondent: 'ORANGE_CIV', phone: '2250700000000' };
/** Montant et devise réellement envoyés à PawaPay et enregistrés en base. */
const charged = () => ({
  sent: h.initiateDeposit.mock.calls[0]?.[0],
  stored: h.prisma.payment.create.mock.calls[0]?.[0]?.data,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.initiateDeposit.mockResolvedValue({ depositId: 'x', status: 'ACCEPTED', created: '' });
  h.prisma.packReferralCode.findUnique.mockResolvedValue(null);
  h.prisma.webinarRegistration.findFirst.mockResolvedValue(null);
  h.prisma.webinarRegistration.count.mockResolvedValue(0);
  h.prisma.userPromo.findFirst.mockResolvedValue(null);
});

describe('devise de facturation', () => {
  it('déduit XOF / XAF du pays de l\'opérateur', () => {
    for (const c of ['ORANGE_CIV', 'WAVE_CIV', 'MTN_MOMO_CIV', 'ORANGE_SEN', 'AFITECH_FREE_SEN', 'ORANGE_BFA', 'MOOV_BFA', 'ORANGE_MLI', 'MTN_MOMO_BEN', 'MOOV_BEN', 'MOOV_TGO']) {
      expect(resolveChargeCurrency(c), c).toBe('XOF');
    }
    expect(resolveChargeCurrency('MTN_MOMO_CMR')).toBe('XAF');
    expect(resolveChargeCurrency('ORANGE_CMR')).toBe('XAF');
  });

  it('refuse les pays dont la devise n\'est pas prise en charge', () => {
    for (const c of ['MTN_MOMO_GHA', 'MTN_MOMO_UGA', 'MTN_MOMO_RWA', 'ORANGE_SLE', 'INCONNU', '', null, undefined, { a: 1 }, 42]) {
      expect(resolveChargeCurrency(c), String(c)).toBeNull();
    }
  });
});

describe('createDeposit — Pack Parcours', () => {
  it.each([['starter', 70000], ['parcours', 100000], ['investisseur', 150000]])('facture le plein tarif du pack %s', async (pack, price) => {
    const res = await deposit({ ...base, planId: PACK, pack, amount: '1' });
    expect(res.statusCode).toBe(201);
    expect(charged().sent).toMatchObject({ amount: String(price), currency: 'XOF' });
    expect(charged().stored).toMatchObject({ amount: String(price), currency: 'XOF', planId: PACK });
  });

  it('un code ambassadeur (faux ou valide) ne change pas le prix', async () => {
    let res = await deposit({ ...base, planId: PACK, pack: 'investisseur', referralCode: 'NIMPORTEQUOI' });
    expect(res.statusCode).toBe(201);
    expect(charged().sent.amount).toBe('150000');

    vi.clearAllMocks();
    h.initiateDeposit.mockResolvedValue({ depositId: 'x', status: 'ACCEPTED', created: '' });
    h.prisma.packReferralCode.findUnique.mockResolvedValue({ id: 'c', status: 'active', expiresAt: new Date(Date.now() + 1e9), referrerId: 'autre' });
    res = await deposit({ ...base, planId: PACK, pack: 'investisseur', referralCode: 'vrai-code' });
    expect(res.statusCode).toBe(201);
    expect(charged().sent.amount).toBe('150000');
    // Le code reste noté pour créditer le parrain après paiement
    expect(charged().stored.metadata).toMatchObject({ referralCode: 'VRAI-CODE', pack: 'investisseur' });
  });

  it('sans pack (ou pack invalide) : Starter, jamais moins', async () => {
    for (const pack of [undefined, 'gratuit', { $gt: '' }]) {
      vi.clearAllMocks();
      h.initiateDeposit.mockResolvedValue({ depositId: 'x', status: 'ACCEPTED', created: '' });
      const res = await deposit({ ...base, planId: PACK, pack, referralCode: 'X', amount: '100' });
      expect(res.statusCode).toBe(201);
      expect(charged().sent.amount).toBe('70000');
    }
  });

  it('enregistre l\'inscrit avec le pack facturé', async () => {
    await deposit({ ...base, planId: PACK, pack: 'parcours', registrationEmail: 'A@B.com', registrationName: ' Awa ' });
    expect(h.prisma.webinarRegistration.create.mock.calls[0][0].data).toMatchObject({ webinarId: PACK, email: 'a@b.com', pack: 'parcours', paymentStatus: 'pending' });
  });
});

describe('createDeposit — note de recherche à l\'unité', () => {
  const NOTE = `note-${'b'.repeat(24)}`;
  const article = { id: 'b'.repeat(24), title: 'Étude « SONATEL »', category: 'note-recherche', published_at: new Date(Date.now() - 1000) };
  afterEach(() => { delete process.env.SUBSCRIPTIONS_ON_SALE; });

  it('prix et titre du serveur, jamais ceux du client', async () => {
    process.env.SUBSCRIPTIONS_ON_SALE = 'true';
    h.prisma.newsArticle.findUnique.mockResolvedValueOnce(article);
    const res = await deposit({ ...base, planId: NOTE, planName: 'Pirate', amount: '1' }, { id: 'note-user' });
    expect(res.statusCode).toBe(201);
    expect(charged().stored).toMatchObject({ amount: '5000', planId: NOTE, planName: 'Note de recherche : Étude « SONATEL »', userId: 'note-user' });
  });

  it('refuse sans compte, vente suspendue, ou note absente', async () => {
    process.env.SUBSCRIPTIONS_ON_SALE = 'false';
    expect((await deposit({ ...base, planId: NOTE }, { id: 'note-user' })).statusCode).toBe(403);
    process.env.SUBSCRIPTIONS_ON_SALE = 'true';
    expect((await deposit({ ...base, planId: NOTE })).statusCode).toBe(401);
    expect((await deposit({ ...base, planId: NOTE }, { id: 'note-user' })).statusCode).toBe(404);
    expect(h.initiateDeposit).not.toHaveBeenCalled();
    expect(h.prisma.payment.create).not.toHaveBeenCalled();
  });
});

describe('createDeposit — catalogue et devise', () => {
  it('refuse une offre inconnue au lieu de croire le montant du client', async () => {
    for (const planId of ['w1-fondamentaux', 'cohorte-juillet-2026', 'premium-modules', 'nimporte']) {
      const res = await deposit({ ...base, planId, amount: '100' });
      expect(res.statusCode, planId).toBe(400);
    }
    expect(h.initiateDeposit).not.toHaveBeenCalled();
    expect(h.prisma.payment.create).not.toHaveBeenCalled();
  });

  it('ignore le montant et la devise envoyés par le client', async () => {
    const res = await deposit({ ...base, planId: 'webinaire-introduction-bourse', amount: '5', currency: 'UGX' }, { id: 'u1' });
    expect(res.statusCode).toBe(201);
    expect(charged().sent).toMatchObject({ amount: '5000', currency: 'XOF' });
  });

  it('Cameroun : même montant, en XAF', async () => {
    const res = await deposit({ ...base, planId: PACK, pack: 'starter', correspondent: 'MTN_MOMO_CMR', phone: '237670000000', currency: 'XOF' });
    expect(res.statusCode).toBe(201);
    expect(charged().sent).toMatchObject({ amount: '70000', currency: 'XAF' });
    expect(charged().stored.currency).toBe('XAF');
  });

  it.each(['MTN_MOMO_UGA', 'MTN_MOMO_RWA', 'MTN_MOMO_GHA', 'ORANGE_SLE'])('refuse %s (devise non prise en charge)', async (correspondent) => {
    const res = await deposit({ ...base, planId: PACK, pack: 'starter', correspondent, currency: 'UGX' });
    expect(res.statusCode).toBe(400);
    expect(h.initiateDeposit).not.toHaveBeenCalled();
    expect(h.prisma.payment.create).not.toHaveBeenCalled();
    expect(h.prisma.webinarRegistration.create).not.toHaveBeenCalled();
  });

  it('les autres offres du catalogue gardent leur prix', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ planId: 'webinaire-introduction-bourse' }, '5000'],
      [{ planId: 'presentiel-calavi-benin' }, '50000'],
      [{ planId: ANALYSIS_PACK_ID, pack: ANALYSIS_PACK_IDS[0] }, String(analysisPackPrice(ANALYSIS_PACK_IDS[0]))],
    ];
    for (const [extra, amount] of cases) {
      vi.clearAllMocks();
      h.initiateDeposit.mockResolvedValue({ depositId: 'x', status: 'ACCEPTED', created: '' });
      const res = await deposit({ ...base, ...extra, amount: '1' }, { id: 'u1' });
      expect(res.statusCode, String(extra.planId)).toBe(201);
      expect(charged().sent.amount, String(extra.planId)).toBe(amount);
    }
  });

  it('Wave passe toujours par la page hébergée, sans numéro', async () => {
    h.initiatePaymentPageSession.mockResolvedValue({ redirectUrl: 'https://pay.example/x' });
    const res = await deposit({ planId: PACK, planName: 'Pack', pack: 'starter', correspondent: 'WAVE_CIV', phone: '', currency: 'XOF' });
    expect(res.statusCode).toBe(201);
    expect(res.body).toMatchObject({ paymentPage: true, redirectUrl: 'https://pay.example/x' });
    expect(h.initiatePaymentPageSession.mock.calls[0][0]).toMatchObject({ amount: '70000', country: 'CIV' });
  });
});

describe('lien de paiement', () => {
  const link = { token: 't', planName: 'Sur mesure', amount: 12345, currency: 'XOF', used: false, expiresAt: new Date(Date.now() + 1e9) };
  const pay = async (body: Record<string, unknown>) => {
    const res = mockRes();
    await payViaLink({ params: { token: 't' }, body } as any, res);
    return res;
  };

  it('facture le montant du lien, devise selon le pays', async () => {
    h.prisma.paymentLink.findUnique.mockResolvedValue(link);
    let res = await pay({ correspondent: 'ORANGE_CIV', phone: '2250700000000', currency: 'UGX' });
    expect(res.body).toMatchObject({ status: 'ACCEPTED' });
    expect(h.initiateDeposit.mock.calls[0][0]).toMatchObject({ amount: '12345', currency: 'XOF' });

    res = await pay({ correspondent: 'MTN_MOMO_CMR', phone: '237670000000' });
    expect(h.initiateDeposit.mock.calls[1][0]).toMatchObject({ amount: '12345', currency: 'XAF' });
  });

  it('refuse un pays non pris en charge', async () => {
    h.prisma.paymentLink.findUnique.mockResolvedValue(link);
    const res = await pay({ correspondent: 'MTN_MOMO_UGA', phone: '256700000000', currency: 'UGX' });
    expect(res.statusCode).toBe(400);
    expect(h.initiateDeposit).not.toHaveBeenCalled();
  });
});

describe('lien de paiement — suivi jusqu\'à l\'encaissement', () => {
  const link = { token: 't', planId: 'sur-mesure', planName: 'Sur mesure', amount: 12345, currency: 'XOF', email: 'A@b.com', used: false, expiresAt: new Date(Date.now() + 1e9) };
  const pay = async () => {
    const res = mockRes();
    await payViaLink({ params: { token: 't' }, body: { correspondent: 'ORANGE_CIV', phone: '2250700000000' } } as any, res);
    return res;
  };

  it('enregistre le paiement et ne brûle pas le lien avant l\'encaissement', async () => {
    h.prisma.paymentLink.findUnique.mockResolvedValue(link);
    const res = await pay();
    expect(res.body).toMatchObject({ status: 'ACCEPTED', approval: { mode: 'manual', steps: ['Composez #120#', 'Entrez le code PIN'] } });
    expect(charged().stored).toMatchObject({ amount: '12345', planId: 'sur-mesure', metadata: { paymentLinkToken: 't', registrationEmail: 'a@b.com' } });
    expect(h.prisma.paymentLink.update.mock.calls.every(([a]: any) => a.data.used === undefined)).toBe(true);
  });

  it('refuse une seconde demande tant que la première attend, l\'accepte si elle a échoué', async () => {
    h.prisma.paymentLink.findUnique.mockResolvedValue({ ...link, depositId: 'd1' });
    h.prisma.payment.findUnique.mockResolvedValueOnce({ status: 'PENDING', created_at: new Date() });
    expect((await pay()).statusCode).toBe(409);
    expect(h.initiateDeposit).not.toHaveBeenCalled();
    h.prisma.payment.findUnique.mockResolvedValueOnce({ status: 'FAILED', created_at: new Date() });
    expect((await pay()).body).toMatchObject({ status: 'ACCEPTED' });
  });

  it('marque le lien utilisé à l\'encaissement, et garde nos métadonnées', async () => {
    h.prisma.payment.findUnique.mockResolvedValueOnce({
      depositId: 'd1', status: 'PENDING', planId: 'sur-mesure', amount: '12345', currency: 'XOF', userId: null, metadata: { paymentLinkToken: 't', trackingConsent: false },
    });
    expect(await processVerifiedDeposit('d1', { depositId: 'd1', status: 'COMPLETED', requestedAmount: '12345', depositedAmount: '12345', currency: 'XOF' } as any)).toBe('processed');
    expect(h.prisma.paymentLink.updateMany.mock.calls[0][0]).toMatchObject({ where: { token: 't' }, data: { used: true, depositId: 'd1' } });
    expect(h.prisma.payment.updateMany.mock.calls[0][0].data.metadata).toMatchObject({ paymentLinkToken: 't', depositedAmount: '12345' });
  });
});

describe('abonnements', () => {
  const buy = (planId: string, user?: { id: string }) => deposit({ ...base, planId, amount: '1' }, user);
  afterEach(() => { delete process.env.SUBSCRIPTIONS_ON_SALE; });

  it('en vente par défaut, suspendue seulement par SUBSCRIPTIONS_ON_SALE=false', async () => {
    expect((await buy('investisseur-mensuel', { id: 'u1' })).statusCode).toBe(201);
    h.prisma.payment.create.mockClear();
    process.env.SUBSCRIPTIONS_ON_SALE = 'false';
    expect((await buy('investisseur-mensuel', { id: 'u1' })).statusCode).toBe(403);
    expect(h.prisma.payment.create).not.toHaveBeenCalled();
  });

  it('exige un compte, puis facture le prix de la grille', async () => {
    process.env.SUBSCRIPTIONS_ON_SALE = 'true';
    expect((await buy('pro-mensuel')).statusCode).toBe(401);
    for (const [id, price] of [['investisseur-mensuel', '5800'], ['investisseur-annuel', '58000'], ['pro-mensuel', '12900'], ['pro-annuel', '129000']]) {
      h.initiateDeposit.mockClear();
      expect((await buy(id, { id: 'u1' })).statusCode, id).toBe(201);
      expect(h.initiateDeposit.mock.calls[0][0].amount, id).toBe(price);
    }
  });

  it('les anciennes offres à accès définitif ne se vendent plus', async () => {
    process.env.SUBSCRIPTIONS_ON_SALE = 'true';
    for (const id of ['investisseur-plus', 'pro']) expect((await buy(id, { id: 'u1' })).statusCode, id).toBe(400);
  });

  it('un paiement confirmé ouvre une période datée, sans toucher au palier définitif', async () => {
    h.prisma.payment.findUnique.mockResolvedValueOnce({ depositId: 'd2', status: 'PENDING', planId: 'investisseur-mensuel', amount: '5800', currency: 'XOF', userId: 'u1', metadata: { trackingConsent: false } });
    expect(await processVerifiedDeposit('d2', { depositId: 'd2', status: 'COMPLETED', requestedAmount: '5800', depositedAmount: '5800', currency: 'XOF' } as any)).toBe('processed');
    const { data } = h.prisma.subscription.create.mock.calls[0][0];
    expect(data).toMatchObject({ userId: 'u1', plan: 'investisseur', period: 'mensuel', paidAmount: 5800, depositId: 'd2' });
    expect(Math.round((data.endsAt - data.startsAt) / 86_400_000)).toBe(30);
    expect(h.prisma.user.update).not.toHaveBeenCalled();
  });

  it('remboursement total : accès fermé ; partiel : accès conservé', async () => {
    const run = async (refunded: string) => {
      vi.clearAllMocks();
      h.getRefund.mockResolvedValue({ refundId: 'r', status: 'COMPLETED' });
      h.prisma.refund.findUnique.mockResolvedValue({ refundId: 'r', status: 'PENDING', paymentId: 'p' });
      h.prisma.payment.findUnique.mockResolvedValue({ depositId: 'd2', planId: 'investisseur-mensuel', amount: '5800' });
      h.prisma.refund.findMany.mockResolvedValue([{ amount: refunded }]);
      h.prisma.subscription.findUnique.mockResolvedValue({ id: 's', userId: 'u1', status: 'active', plan: 'investisseur', bonusDays: 0, startsAt: new Date(), endsAt: new Date(Date.now() + 1e9) });
      const res = mockRes();
      await handleRefundCallback({ body: { refundId: 'r' } } as any, res);
      return h.prisma.subscription.update.mock.calls;
    };
    expect((await run('5800'))[0][0]).toMatchObject({ where: { id: 's' }, data: { status: 'refunded' } });
    expect(await run('1000')).toHaveLength(0);
  });
});

it('libellé PawaPay : 22 caractères, sans accent ni symbole', () => {
  expect(toStatementText('AfriBourse Investisseur+')).toBe('AfriBourse Investisseu');
  expect(toStatementText('AfriBourse Évènement — été')).toMatch(/^[A-Za-z0-9 ]{4,22}$/);
  expect(toStatementText('+')).toBe('AfriBourse');
});

describe('webhook remboursement', () => {
  const call = async (body: unknown) => {
    const res = mockRes();
    await handleRefundCallback({ body } as any, res);
    return res;
  };

  it('ne croit pas le statut du corps : il est relu chez PawaPay', async () => {
    h.getRefund.mockResolvedValue({ refundId: 'r1', depositId: 'd', status: 'FAILED', amount: '1', currency: 'XOF', created: '' });
    h.prisma.refund.findUnique.mockResolvedValue({ refundId: 'r1', status: 'PENDING' });
    const res = await call({ refundId: 'r1', status: 'COMPLETED' });
    expect(res.statusCode).toBe(200);
    expect(h.prisma.refund.update.mock.calls[0][0].data.status).toBe('FAILED');
  });

  it('ignore un remboursement inconnu de PawaPay', async () => {
    h.getRefund.mockResolvedValue(null);
    const res = await call({ refundId: 'faux', status: 'COMPLETED' });
    expect(res.statusCode).toBe(200);
    expect(h.prisma.refund.update).not.toHaveBeenCalled();
  });

  it('répond 500 si PawaPay est injoignable (nouvel essai)', async () => {
    h.getRefund.mockRejectedValue(new Error('timeout'));
    const res = await call({ refundId: 'r1', status: 'COMPLETED' });
    expect(res.statusCode).toBe(500);
    expect(h.prisma.refund.update).not.toHaveBeenCalled();
  });

  it('rejette un corps sans refundId exploitable', async () => {
    expect((await call({ refundId: { $ne: null }, status: 'COMPLETED' })).statusCode).toBe(400);
    expect(h.getRefund).not.toHaveBeenCalled();
  });
});
