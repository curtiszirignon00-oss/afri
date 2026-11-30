// Page de vente « Formation Complète » (14 700 FCFA, paiement unique PawaPay).
//
// Principes : l'offre et le paiement sont visibles dès l'arrivée (colonne de droite,
// barre fixe sur mobile) ; une seule action principale ; uniquement des informations
// vérifiables (pas de faux compte à rebours ni de faux achats « il y a 4 min »).
//
// Suivi : chaque étape est envoyée à Amplitude (tous les visiteurs) et, pour les
// visiteurs connectés, en base (UserActionTracking `formation_*`) afin que l'équipe
// puisse relancer (dashboard admin « Formation — entonnoir & relances » + e-mail horaire).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  ArrowLeft, ArrowRight, Check, CheckCircle, Clock, Lock, MessageCircle, RefreshCw, ShieldCheck, Smartphone, Star,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import PaymentModal from '../components/payment/PaymentModal';
import { analytics } from '../services/analytics';
import { trackFormationStep } from '../lib/amplitude';
import { metaPixel } from '../utils/metaPixel';
import {
  FORMATION_PRICE, FORMATION_PRICE_LABEL, FORMATION_FREE_COUNT, FORMATION_PREMIUM_COUNT,
  FORMATION_FREE_RANGE, FORMATION_PREMIUM_RANGE, FORMATION_UNLOCK_TIERS,
} from '../config/formation';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/formation';
const PLAN_ID = 'premium-modules';
const PLAN_NAME = 'Formation Complète';
const SUPPORT_MAILTO = `mailto:support@africbourse.com?subject=${encodeURIComponent('Question sur la Formation Complète')}`;

// Opérateurs réellement branchés (voir PAWAPAY_CORRESPONDENTS dans usePawaPayment.ts)
const OPERATORS = [
  { id: 'orange-money', label: 'Orange Money', dot: '#FF7900', where: "Côte d'Ivoire, Sénégal, Burkina, Mali" },
  { id: 'wave', label: 'Wave', dot: '#1DC8F2', where: "Côte d'Ivoire" },
  { id: 'mtn-momo', label: 'MTN MoMo', dot: '#FFCC00', where: "Côte d'Ivoire, Bénin" },
  { id: 'moov-money', label: 'Moov Money', dot: '#0066B3', where: 'Burkina, Bénin' },
  { id: 'free-money', label: 'Free Money', dot: '#CD1E25', where: 'Sénégal' },
];

// Modules débloqués (order_index 9 → 19). Garder aligné avec config/formation.ts.
const PREMIUM_MODULES = [
  { n: 9, title: 'Analyse fondamentale', sub: 'Lire un bilan et un compte de résultat' },
  { n: 10, title: "L'évaluation d'entreprise", sub: 'Estimer la valeur d’une action' },
  { n: 11, title: "L'analyse extra-financière", sub: 'Secteur, gouvernance, contexte' },
  { n: 12, title: "L'art du timing", sub: 'Analyse technique et lecture du marché' },
  { n: 13, title: 'Maîtrise du risque', sub: 'Protéger son capital' },
  { n: 14, title: "L'art de l'architecte", sub: 'Construire un portefeuille solide' },
  { n: 15, title: 'Outils, actualités & fiscalité', sub: 'Ce que l’investisseur doit suivre' },
  { n: 16, title: 'Contexte économique', sub: 'Le pouls du marché UEMOA' },
  { n: 17, title: "La stratégie d'investissement", sub: 'Votre méthode personnelle' },
  { n: 18, title: 'Préparation & infrastructure', sub: 'Compte titres, SGI, capital de départ' },
  { n: 19, title: 'Sélection & déploiement', sub: 'Choisir ses titres et passer à l’action' },
];

const OUTCOMES = [
  'Lire les comptes d’une société cotée et juger si elle est chère',
  'Construire un portefeuille diversifié adapté à votre budget',
  'Savoir quand acheter, quand attendre et comment limiter les pertes',
];

const TESTIMONIALS = [
  { text: "Je sais maintenant lire un bilan, analyser un secteur et surtout — ne pas paniquer quand le marché baisse.", name: 'Kofi D.', title: 'Investisseur particulier' },
  { text: "Le module sur les biais m'a évité plusieurs mauvaises décisions. Des explications claires et propres à la BRVM.", name: 'Aminata F.', title: 'Étudiante en finance' },
];

const FAQ = [
  { q: 'Est-ce vraiment un paiement unique ?', a: `Oui. Vous payez ${FORMATION_PRICE_LABEL} une seule fois et gardez l'accès aux modules ${FORMATION_PREMIUM_RANGE} à vie. Aucun abonnement, aucun prélèvement automatique.` },
  { q: 'Quand mon accès est-il activé ?', a: "Dès que vous validez le paiement avec votre code Mobile Money, en général en moins de 2 minutes. Les modules s'ouvrent aussitôt dans l'Académie." },
  { q: 'Quels moyens de paiement ?', a: `Orange Money (Côte d'Ivoire, Sénégal, Burkina Faso, Mali), Wave (Côte d'Ivoire), MTN MoMo (Côte d'Ivoire, Bénin), Moov Money (Burkina Faso, Bénin) et Free Money (Sénégal). Paiement sécurisé par PawaPay.` },
  { q: 'Et si mon paiement échoue ?', a: "Rien n'est prélevé en cas d'échec. Vérifiez votre solde et réessayez ; si le problème persiste, écrivez-nous à support@africbourse.com ou sur WhatsApp." },
  { q: 'Le certificat est-il inclus ?', a: 'Non. Le certificat AfriBourse est une option séparée, disponible après avoir terminé tous les modules et réussi les quiz.' },
];

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-4">
      <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
      {children}
    </p>
  );
}

export default function FormationPremiumPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { userProfile, isLoggedIn } = useAuth();
  const [selectedOperator, setSelectedOperator] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [checkoutVisible, setCheckoutVisible] = useState(true);
  // Le bloc de paiement est rendu deux fois (milieu de page sur mobile, colonne sur ordinateur) :
  // une ref par copie, et on agit sur celle qui est réellement affichée.
  const mobileCheckoutRef = useRef<HTMLDivElement>(null);
  const desktopCheckoutRef = useRef<HTMLElement>(null);
  const shownCheckout = () =>
    [mobileCheckoutRef.current, desktopCheckoutRef.current].find(el => el && el.offsetParent !== null) ?? null;
  const pricingSeenRef = useRef(false);

  const isAlreadyUnlocked = FORMATION_UNLOCK_TIERS.includes(userProfile?.subscriptionTier ?? '');

  // D'où vient le visiteur (paywall d'un module, menu, pub…) — utile pour savoir quoi relancer
  const source = useMemo(() => {
    const src = searchParams.get('src') || searchParams.get('utm_source');
    if (src) return src;
    try {
      const ref = document.referrer ? new URL(document.referrer) : null;
      if (!ref) return 'direct';
      return ref.host.includes('africbourse') ? `interne:${ref.pathname}` : ref.host;
    } catch { return 'direct'; }
  }, [searchParams]);

  /** Une étape de l'entonnoir : Amplitude pour tous, base de données si connecté (relances). */
  const track = (step: string, props: Record<string, unknown> = {}) => {
    trackFormationStep(step, { source, logged_in: isLoggedIn, ...props });
    if (isLoggedIn) void analytics.trackAction(`formation_${step}`, PLAN_NAME, { planId: PLAN_ID, source, ...props });
  };

  // Arrivée sur la page
  useEffect(() => {
    track('page_viewed', { already_unlocked: isAlreadyUnlocked });
  }, [isLoggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bloc de paiement : « vu » (une fois) + barre fixe mobile quand il sort de l'écran
  useEffect(() => {
    const els = [mobileCheckoutRef.current, desktopCheckoutRef.current].filter((el): el is HTMLElement => !!el);
    if (els.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => seen.set(e.target, e.isIntersecting));
      const visible = [...seen.values()].some(Boolean); // la copie masquée n'est jamais visible
      setCheckoutVisible(visible);
      if (visible && !pricingSeenRef.current) {
        pricingSeenRef.current = true;
        track('pricing_viewed');
      }
    }, { threshold: 0.2 });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const goToCheckout = (where: string) => {
    track('cta_click', { location: where });
    shownCheckout()?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const chooseOperator = (opId: string) => {
    setSelectedOperator(opId);
    track('operator_selected', { operator: opId });
    metaPixel.initiateCheckout(PLAN_NAME, FORMATION_PRICE);
  };

  const handleSuccess = () => {
    analytics.trackAction('formation_payment_success', PLAN_NAME, { planId: PLAN_ID, amount: String(FORMATION_PRICE), source });
    trackFormationStep('payment_success', { source });
    setTimeout(() => navigate('/learn'), 2500);
  };

  // ── Bloc de paiement (colonne droite / milieu de page sur mobile) ──
  const checkout = (
    <div className="rounded-2xl bg-white ring-1 ring-navy-700/10 shadow-xl shadow-navy-900/10 overflow-hidden">
      <div className="h-1 bg-brand-500" aria-hidden="true" />
      <div className="p-6">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-700">Formation Complète</p>
        <p className="mt-2 flex items-baseline gap-2">
          <span className="text-4xl font-extrabold text-navy-700 tabular-nums tracking-tight">{FORMATION_PRICE.toLocaleString('fr-FR')}</span>
          <span className="text-base font-semibold text-slate-500">FCFA</span>
        </p>
        <p className="text-sm text-slate-500">Paiement unique · accès à vie · sans abonnement</p>

        <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
          {[
            `${FORMATION_PREMIUM_COUNT} modules avancés (${FORMATION_PREMIUM_RANGE})`,
            'Un quiz par module pour valider vos acquis',
            'Le tuteur SIMBA pour poser vos questions',
            'Les mises à jour du programme incluses',
          ].map(f => (
            <li key={f} className="flex items-start gap-2.5"><Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />{f}</li>
          ))}
        </ul>

        <div className="mt-6 pt-5 border-t border-navy-700/10">
          {isAlreadyUnlocked ? (
            <>
              <p className="flex items-center gap-2 text-sm font-semibold text-navy-700 mb-3">
                <CheckCircle className="w-4 h-4 text-brand-500" aria-hidden="true" /> Vous avez déjà accès à la formation
              </p>
              <Link to="/learn" className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                Continuer ma formation <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </>
          ) : !isLoggedIn ? (
            <>
              <p className="text-sm text-slate-600 mb-3">Créez votre compte (gratuit, 1 minute), puis payez par Mobile Money.</p>
              <Link
                to="/signup"
                onClick={() => track('signup_click')}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-6 py-3.5 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors"
              >
                Créer mon compte et débloquer <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to={`/login?redirect=${encodeURIComponent('/formation?src=login_return')}`}
                onClick={() => track('login_click')}
                className="mt-2 flex w-full items-center justify-center rounded-lg px-6 py-2.5 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors"
              >
                J'ai déjà un compte
              </Link>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-navy-700 mb-3">Payer avec</p>
              <div className="grid grid-cols-2 gap-2">
                {OPERATORS.map(op => (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => chooseOperator(op.id)}
                    title={op.where}
                    className="group flex items-center gap-2.5 rounded-lg px-3 py-3 text-left text-sm font-bold text-navy-700 ring-1 ring-navy-700/15 hover:ring-brand-400 hover:bg-brand-50/60 transition cursor-pointer"
                  >
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: op.dot }} aria-hidden="true" />
                    {op.label}
                  </button>
                ))}
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" /> Vous validez avec votre code Mobile Money, sur votre téléphone.
              </p>
            </>
          )}
        </div>

        <p className="mt-5 flex items-center gap-1.5 text-xs text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" /> Paiement sécurisé PawaPay · satisfait ou remboursé 7 jours
        </p>
      </div>
    </div>
  );

  return (
    <div className="bg-slate-50 min-h-screen pb-28 lg:pb-16">
      <Helmet>
        <title>{`Formation Complète BRVM — 11 modules avancés, ${FORMATION_PRICE_LABEL} | AfriBourse`}</title>
        <meta name="description" content={`Analyse fondamentale, valorisation, analyse technique, gestion du risque et stratégie : ${FORMATION_PREMIUM_COUNT} modules avancés pour investir sur la BRVM. Paiement unique de ${FORMATION_PRICE_LABEL} par Mobile Money, accès à vie.`} />
        <link rel="canonical" href={`${SITE_URL}/formation`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="AfriBourse" />
        <meta property="og:title" content="Formation Complète BRVM | AfriBourse" />
        <meta property="og:description" content={`${FORMATION_PREMIUM_COUNT} modules avancés pour investir sur la BRVM. ${FORMATION_PRICE_LABEL}, accès à vie.`} />
        <meta property="og:image" content={OG_IMAGE} />
        <meta property="og:url" content={`${SITE_URL}/formation`} />
        <meta name="twitter:card" content="summary_large_image" />
        <script type="application/ld+json">{JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'Course',
          name: 'Formation Complète — Investir sur la BRVM',
          description: `${FORMATION_PREMIUM_COUNT} modules avancés : analyse fondamentale, valorisation, analyse technique, risque et stratégie.`,
          provider: { '@type': 'EducationalOrganization', name: 'AfriBourse', url: SITE_URL },
          inLanguage: 'fr',
          offers: { '@type': 'Offer', price: FORMATION_PRICE, priceCurrency: 'XOF', availability: 'https://schema.org/InStock', url: `${SITE_URL}/formation` },
        })}</script>
      </Helmet>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
        <Link to="/learn" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-700 transition-colors mb-8">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Académie
        </Link>

        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14 items-start">
          {/* ── Colonne principale ── */}
          <div className="min-w-0">
            {/* Hero */}
            <Eyebrow>Formation Complète · {FORMATION_PREMIUM_RANGE}</Eyebrow>
            <h1 className="text-3xl md:text-5xl font-extrabold text-navy-700 leading-[1.1] tracking-tight">
              Passez de débutant à <span className="text-brand-600">investisseur autonome</span> sur la BRVM
            </h1>
            <p className="mt-5 text-lg text-slate-600 leading-relaxed max-w-2xl">
              Les {FORMATION_FREE_COUNT} modules gratuits vous ont appris les bases. Les {FORMATION_PREMIUM_COUNT} modules avancés vous apprennent à <strong className="text-navy-700">choisir vos actions, les valoriser et gérer votre risque</strong> — avec des exemples tirés de la BRVM.
            </p>

            <ul className="mt-6 space-y-3">
              {OUTCOMES.map(o => (
                <li key={o} className="flex items-start gap-3 text-[17px] text-slate-700">
                  <CheckCircle className="w-5 h-5 text-brand-500 shrink-0 mt-0.5" aria-hidden="true" />{o}
                </li>
              ))}
            </ul>

            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-500">
              <span className="inline-flex items-center gap-1.5"><Lock className="w-4 h-4 text-navy-700/40" aria-hidden="true" />Paiement unique</span>
              <span className="inline-flex items-center gap-1.5"><Clock className="w-4 h-4 text-navy-700/40" aria-hidden="true" />Accès à vie</span>
              <span className="inline-flex items-center gap-1.5"><RefreshCw className="w-4 h-4 text-navy-700/40" aria-hidden="true" />Remboursé sous 7 jours</span>
            </div>

            {/* Paiement — mobile / tablette : juste après la promesse */}
            <div ref={mobileCheckoutRef} id="paiement" className="lg:hidden mt-10 scroll-mt-24">{checkout}</div>

            {/* Programme */}
            <section className="mt-16 md:mt-20">
              <Eyebrow>Le programme</Eyebrow>
              <h2 className="text-2xl md:text-3xl font-extrabold text-navy-700 tracking-tight">Ce que vous débloquez</h2>
              <ol className="mt-6 grid sm:grid-cols-2 gap-x-10 border-t border-navy-700/10">
                {PREMIUM_MODULES.map(m => (
                  <li key={m.n} className="flex items-start gap-4 py-4 border-b border-navy-700/10">
                    <span className="font-mono text-sm font-bold text-brand-600 tabular-nums pt-0.5">{String(m.n).padStart(2, '0')}</span>
                    <span>
                      <span className="block font-bold text-navy-700 leading-snug">{m.title}</span>
                      <span className="block text-sm text-slate-500 mt-0.5">{m.sub}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-4 text-sm text-slate-600">
                + les {FORMATION_FREE_COUNT} modules gratuits ({FORMATION_FREE_RANGE}), toujours accessibles.{' '}
                <Link to="/learn" onClick={() => track('free_modules_click')} className="font-semibold text-navy-700 hover:text-brand-700 underline underline-offset-4 decoration-navy-700/20">Voir l'Académie</Link>
              </p>
            </section>

            {/* Témoignages */}
            <section className="mt-16">
              <Eyebrow>Ils ont suivi la formation</Eyebrow>
              <div className="grid sm:grid-cols-2 gap-8">
                {TESTIMONIALS.map(t => (
                  <figure key={t.name}>
                    <div className="flex gap-0.5 mb-3" aria-label="5 étoiles sur 5" role="img">
                      {[0, 1, 2, 3, 4].map(i => <Star key={i} className="w-4 h-4 text-brand-500 fill-current" aria-hidden="true" />)}
                    </div>
                    <blockquote className="text-[17px] leading-relaxed text-navy-700">« {t.text} »</blockquote>
                    <figcaption className="mt-3 text-sm text-slate-500"><strong className="text-navy-700">{t.name}</strong> · {t.title}</figcaption>
                  </figure>
                ))}
              </div>
            </section>

            {/* FAQ */}
            <section className="mt-16">
              <Eyebrow>Questions fréquentes</Eyebrow>
              <div className="border-t border-navy-700/10">
                {FAQ.map((item, i) => {
                  const open = openFaq === i;
                  return (
                    <div key={item.q} className="border-b border-navy-700/10">
                      <h3>
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={`faq-f-${i}`}
                          onClick={() => { setOpenFaq(open ? null : i); if (!open) track('faq_opened', { question: item.q }); }}
                          className="group flex w-full items-center justify-between gap-6 py-4 text-left cursor-pointer"
                        >
                          <span className={`font-semibold ${open ? 'text-brand-700' : 'text-navy-700 group-hover:text-brand-700'}`}>{item.q}</span>
                          <span className={`relative h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-45' : ''}`} aria-hidden="true">
                            <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-brand-500" />
                            <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-brand-500" />
                          </span>
                        </button>
                      </h3>
                      {open && <p id={`faq-f-${i}`} className="pb-4 pr-8 text-slate-600 leading-relaxed">{item.a}</p>}
                    </div>
                  );
                })}
              </div>
              <a
                href={SUPPORT_MAILTO}
                onClick={() => track('support_click')}
                className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors"
              >
                <MessageCircle className="w-4 h-4 text-brand-600" aria-hidden="true" /> Une question avant de payer ? Écrivez-nous à support@africbourse.com
              </a>
            </section>

            {/* Rappel final */}
            {!isAlreadyUnlocked && (
              <section className="mt-16 pt-10 border-t border-navy-700/10 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                <div>
                  <p className="text-2xl font-extrabold text-navy-700">{FORMATION_PRICE_LABEL}, une fois.</p>
                  <p className="text-slate-600">{FORMATION_PREMIUM_COUNT} modules avancés, accès à vie.</p>
                </div>
                <button
                  type="button"
                  onClick={() => goToCheckout('bottom')}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-500 px-7 py-3.5 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors cursor-pointer"
                >
                  Débloquer la formation <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </section>
            )}
          </div>

          {/* ── Paiement — bureau : colonne fixe ── */}
          <aside ref={desktopCheckoutRef} className="hidden lg:block sticky top-24">{checkout}</aside>
        </div>
      </div>

      {/* Barre fixe mobile : visible quand le bloc de paiement n'est pas à l'écran */}
      {!isAlreadyUnlocked && !checkoutVisible && !selectedOperator && (
        <div className="lg:hidden fixed inset-x-0 bottom-16 z-40 px-3 pb-2">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-navy-700 px-4 py-3 shadow-xl shadow-navy-900/30">
            <div className="text-white">
              <p className="text-sm font-bold leading-none">{FORMATION_PRICE_LABEL}</p>
              <p className="text-[11px] text-navy-200 mt-1">Paiement unique · accès à vie</p>
            </div>
            <button
              type="button"
              onClick={() => goToCheckout('sticky_mobile')}
              className="rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors cursor-pointer"
            >
              Débloquer
            </button>
          </div>
        </div>
      )}

      {/* Paiement Mobile Money */}
      {selectedOperator && (
        <PaymentModal
          isOpen={!!selectedOperator}
          onClose={() => { track('payment_modal_closed', { operator: selectedOperator }); setSelectedOperator(null); }}
          onSuccess={handleSuccess}
          planId={PLAN_ID}
          planName={PLAN_NAME}
          amount={String(FORMATION_PRICE)}
          currency="XOF"
          paymentMethod={selectedOperator}
          onEvent={(event, data) => track(`payment_${event}`, data ?? {})}
        />
      )}
    </div>
  );
}
