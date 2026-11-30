import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { trackMetaEvent } from '../controllers/meta.controller';

const router = Router();

// Route publique (visiteurs anonymes) : débit borné par adresse IP pour qu'elle ne serve pas
// à inonder le compte publicitaire de faux évènements. Large : une navigation normale en
// envoie quelques dizaines.
const metaRelayLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  message: { received: false },
});

// POST /api/meta/track — relais navigateur → API Conversions Meta
router.post('/track', metaRelayLimiter, trackMetaEvent);

export default router;
