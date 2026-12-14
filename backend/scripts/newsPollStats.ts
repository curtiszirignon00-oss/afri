/**
 * Entonnoir du sondage « Quelle action vous intéresse le plus en ce moment ? » (/news).
 * Lecture seule. Usage : npx tsx scripts/newsPollStats.ts [--days=30]
 *
 * Événements (user_action_tracking, userId null = visiteur non connecté) :
 *   news_poll_viewed → news_poll_option_toggled / news_poll_other_* → news_poll_submit_clicked
 *   (outcome save | login_redirect) → news_poll_vote_saved (tracé par le serveur) / news_poll_vote_failed
 * Les votes en cours sont dans news_interests.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const days = Number(process.argv.find(a => a.startsWith('--days='))?.split('=')[1] ?? 30);

async function main() {
  const since = new Date(Date.now() - days * 86400_000);
  const events = await prisma.userActionTracking.findMany({
    where: { action_type: { startsWith: 'news_poll_' }, created_at: { gte: since } },
    select: { action_type: true, userId: true, sessionId: true, metadata: true },
  });

  const by = (type: string, pred: (e: (typeof events)[number]) => boolean = () => true) =>
    events.filter(e => e.action_type === type && pred(e));
  const sessions = (list: typeof events) => new Set(list.map(e => e.sessionId)).size;
  const anon = (e: (typeof events)[number]) => !e.userId;
  const meta = (e: (typeof events)[number]) => (e.metadata ?? {}) as Record<string, any>;

  const views = by('news_poll_viewed');
  const toggles = by('news_poll_option_toggled');
  const submits = by('news_poll_submit_clicked');
  const redirects = submits.filter(e => meta(e).outcome === 'login_redirect');
  const saved = by('news_poll_vote_saved');
  const failed = by('news_poll_vote_failed');

  console.log(`Sondage /news — ${days} derniers jours (sessions distinctes)\n`);
  const row = (label: string, list: typeof events) =>
    console.log(`${label.padEnd(40)} ${String(sessions(list)).padStart(6)}   (anonymes ${sessions(list.filter(anon))})`);
  row('Sondage affiché', views);
  row('Au moins une action cochée', toggles);
  row('« Autre action » ouvert', by('news_poll_other_opened'));
  row('Validation cliquée', submits);
  row('  → renvoyé vers la connexion', redirects);
  row('Vote enregistré', saved);
  row('Échec du vote', failed);
  row('« Modifier mon choix »', by('news_poll_edit_clicked'));

  const tally = new Map<string, { anon: number; saved: number }>();
  for (const e of redirects) for (const t of meta(e).tickers ?? []) {
    const x = tally.get(t) ?? { anon: 0, saved: 0 }; x.anon++; tally.set(t, x);
  }
  for (const e of saved) for (const t of meta(e).added ?? []) {
    const x = tally.get(t) ?? { anon: 0, saved: 0 }; x.saved++; tally.set(t, x);
  }
  console.log('\nActions demandées (votes enregistrés + choix de visiteurs renvoyés vers la connexion)');
  for (const [t, x] of [...tally].sort((a, b) => b[1].saved + b[1].anon - (a[1].saved + a[1].anon))) {
    console.log(`  ${t.padEnd(8)} enregistrés ${x.saved}   visiteurs non connectés ${x.anon}`);
  }

  const current = await prisma.newsInterest.groupBy({ by: ['ticker'], _count: { ticker: true } });
  console.log(`\nVotes en cours (news_interests) : ${current.reduce((s, g) => s + g._count.ticker, 0)}`);
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
