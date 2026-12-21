// /conditions-de-vente : règles des abonnements et des achats à l'unité, alignées sur le fonctionnement du site.
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { usePlans } from '../hooks/usePlan';
import { fcfa } from '../lib/planComparison';

export default function TermsOfSalePage() {
  const { data } = usePlans();
  const grace = data?.graceDays ?? 3;
  const prices = [
    ...(data?.plans ?? []).flatMap((p) => (p.prices ? [`Formule ${p.name} : ${fcfa(p.prices.mensuel)} pour 30 jours ou ${fcfa(p.prices.annuel)} pour 12 mois.`] : [])),
    ...(data ? [`Note de recherche à l’unité : ${fcfa(data.researchNotePrice)}.`] : []),
  ].join(' ');
  const sections: [string, string[]][] = [
    ['Ce que vous achetez', [
      'Un abonnement donne accès, pour une durée fixe de 30 jours ou de 12 mois (365 jours), aux fonctions de la formule choisie. Le contenu de chaque formule est décrit sur la page des formules.',
      'Une note de recherche achetée à l’unité reste lisible sur votre compte sans limite de durée.',
    ]],
    ['Prix et paiement', [
      prices,
      'Le paiement se fait en une fois, par Mobile Money, avec notre prestataire PawaPay. Nous n’avons jamais accès à votre code secret. Un reçu vous est envoyé par e-mail pour chaque abonnement.',
    ].filter(Boolean)],
    ['Durée et renouvellement', [
      'L’accès s’ouvre dès la confirmation du paiement. Il n’y a ni prélèvement automatique, ni reconduction : à la fin de la période, vous choisissez de renouveler ou non.',
      `Nous vous prévenons par e-mail avant l’échéance. Vos accès restent ouverts ${grace} jours après celle-ci, puis votre compte repasse en formule Gratuite. Vos données sont conservées.`,
      'Un renouvellement payé en avance s’ajoute à la suite de la période en cours. Si vous passez d’Investisseur à Pro, la valeur des jours payés et non utilisés est convertie en jours Pro.',
    ]],
    ['Remboursement', [
      'Un paiement débité deux fois, ou débité sans que l’accès ait été ouvert, est remboursé en totalité sur le numéro qui a payé.',
      'Pour toute autre demande, écrivez-nous avec la référence indiquée sur votre reçu : nous étudions chaque situation. Un remboursement total met fin à l’accès correspondant.',
    ]],
    ['SIMBA et quotas', [
      'Chaque formule comprend une réserve d’utilisation de SIMBA, remise à zéro à chaque tranche de 30 jours (chaque semaine en formule Gratuite). La part non utilisée n’est pas reportée.',
      'Un compte est personnel. Il ne peut être ni partagé ni revendu, et les contenus réservés ne peuvent pas être rediffusés.',
    ]],
    ['Information, pas conseil', [
      'AfriBourse est une plateforme d’éducation et d’information financière. Elle n’est pas une société de gestion et d’intermédiation et ne fournit pas de conseil en investissement réglementé. Les scores, valorisations, analyses et notes sont des aides à la réflexion.',
      'Investir en bourse comporte un risque de perte. Les performances passées ne préjugent pas des performances futures. Vos décisions vous appartiennent.',
    ]],
  ];
  const link = 'font-semibold text-navy-700 underline underline-offset-2';
  return (
    <div className="bg-white">
      <Helmet>
        <title>Conditions de vente | AfriBourse</title>
        <link rel="canonical" href="https://www.africbourse.com/conditions-de-vente" />
      </Helmet>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <h1 className="text-3xl font-extrabold tracking-tight text-navy-700">Conditions de vente</h1>
        <p className="mt-3 text-slate-600">Elles s’appliquent aux <Link to="/subscriptions" className={link}>abonnements</Link> et aux notes de recherche vendues sur AfriBourse. Version du 20 décembre 2026.</p>
        {sections.map(([title, paragraphs]) => (
          <section key={title} className="mt-9">
            <h2 className="text-xl font-extrabold text-navy-700">{title}</h2>
            {paragraphs.map((p) => <p key={p} className="mt-3 leading-relaxed text-slate-700">{p}</p>)}
          </section>
        ))}
        <section className="mt-9">
          <h2 className="text-xl font-extrabold text-navy-700">Nous écrire</h2>
          <p className="mt-3 text-slate-700">contact@africbourse.com ou <Link to="/contact" className={link}>le formulaire de contact</Link>. Pour vos données personnelles, voir la <Link to="/privacy" className={link}>politique de confidentialité</Link>.</p>
        </section>
      </div>
    </div>
  );
}
