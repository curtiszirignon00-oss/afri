/**
 * Évaluation de SIMBA — `npm run eval:simba`
 *
 * Rejoue les questions de référence (src/ai/eval/cases.ts) dans le vrai pipeline et vérifie
 * chaque réponse : chiffres exacts et fondés, longueur, règles (pas de recommandation),
 * usage des outils. À lancer avant tout changement de prompt ou de modèle, et après.
 *
 * Options :
 *   --only analyst,tutor        groupes : analyst, portfolio, real-portfolio, tutor, guardrail
 *   --id A09,P0                 cas dont l'identifiant commence par…
 *   --pace 15                   secondes entre deux questions (défaut 15)
 *   --with-relays               rejoue les chaînes complètes (défaut : premier modèle seul)
 *   --route groq:qwen/qwen3.8-27b   force un modèle, pour le comparer
 *   --threshold 85              taux de réussite minimal en % (défaut 85) → code de sortie 1 en dessous
 *   --show                      affiche chaque réponse
 *
 * Lecture seule : aucune conversation, statistique ni ligne de journal n'est écrite.
 *
 * ATTENTION AU QUOTA : l'évaluation utilise la même clé que la production. Une série complète
 * consomme environ 75 000 tokens, soit plus d'un tiers du quota gratuit journalier du modèle
 * Analyste (200 000 tokens/jour sur Groq). Quota épuisé = SIMBA répond en production avec ses
 * modèles de secours jusqu'au lendemain. Limitez-vous à une série complète par jour ; pour
 * itérer, ciblez les cas avec --id ou --only.
 */

process.env.AI_USAGE_LOG_DISABLED = 'true';   // pas de ligne dans le journal d'usage
process.env.AI_ALERTS_DISABLED = 'true';      // pas d'email d'alerte pendant l'évaluation

import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { prisma } from '../config/database';
import { EVAL_CASES } from '../ai/eval/cases';
import { CaseResult, runEvaluation } from '../ai/eval/runner';
import type { EvalGroup } from '../ai/eval/checks';
import type { Route } from '../ai/providers';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function parseRoute(value: string | undefined): Route | undefined {
  if (!value) return undefined;
  const [provider, ...rest] = value.split(':');
  if ((provider !== 'groq' && provider !== 'gemini') || !rest.length) {
    throw new Error(`--route attend « groq:<modèle> » ou « gemini:<modèle> », reçu « ${value} »`);
  }
  return { provider, model: rest.join(':') };
}

const ICON: Record<CaseResult['status'], string> = { passed: '✅', failed: '❌', skipped: '⏭️ ', error: '💥' };

async function main() {
  const only = arg('only')?.split(',').map((s) => s.trim()) as EvalGroup[] | undefined;
  const ids = arg('id')?.split(',').map((s) => s.trim());
  const threshold = Number(arg('threshold') ?? 85);
  const show = flag('show');
  const route = parseRoute(arg('route'));

  console.log(`Évaluation SIMBA — ${route ? `modèle forcé ${route.provider}:${route.model}` : flag('with-relays') ? 'chaînes complètes (avec relais)' : 'premier modèle de chaque chaîne'}\n`);

  const { env, results, stoppedBy } = await runEvaluation(EVAL_CASES, {
    only, ids, route,
    paceMs: Number(arg('pace') ?? 15) * 1000,
    withRelays: flag('with-relays'),
    onResult: (r) => {
      const meta = r.tokens != null ? ` · ${r.route?.split('/').pop()} · ${r.tokens} tokens · ${((r.ms ?? 0) / 1000).toFixed(1)} s` : '';
      console.log(`${ICON[r.status]} ${r.id.padEnd(22)} ${r.question.slice(0, 58)}${meta}${r.note ? ` · ${r.note}` : ''}`);
      for (const f of r.failures) console.log(`      ↳ ${f.check} : ${f.reason}`);
      if (show && r.plan) console.log(`      plan : ${r.plan}`);
      if (show && r.answer) console.log(`      « ${r.answer.replace(/\s+/g, ' ').slice(0, 600)} »`);
    },
  });

  const ran = results.filter((r) => r.status === 'passed' || r.status === 'failed');
  const passed = results.filter((r) => r.status === 'passed').length;
  const errors = results.filter((r) => r.status === 'error').length;
  const scored = ran.length + errors;
  const rate = scored ? Math.round((passed / scored) * 100) : 0;
  const withModel = ran.filter((r) => r.tokens);
  const checksTotal = ran.reduce((a, r) => a + r.checks, 0);
  const checksFailed = ran.reduce((a, r) => a + r.failures.length, 0);

  const byGroup = new Map<string, { passed: number; total: number }>();
  for (const r of results.filter((x) => x.status !== 'skipped')) {
    const g = byGroup.get(r.group) ?? { passed: 0, total: 0 };
    g.total++; if (r.status === 'passed') g.passed++;
    byGroup.set(r.group, g);
  }
  const failedChecks = new Map<string, number>();
  for (const r of ran) for (const f of r.failures) failedChecks.set(f.check, (failedChecks.get(f.check) ?? 0) + 1);

  console.log('\n──────── Bilan ────────');
  if (stoppedBy) {
    console.log('⛔ ÉVALUATION INTERROMPUE : quota journalier du modèle épuisé. Les questions restantes ne sont pas jouées.');
    console.log(`   ${stoppedBy.replace(/\s+/g, ' ').slice(0, 220)}`);
  }
  console.log(`Questions réussies : ${passed}/${scored} (${rate} %)${errors ? ` — ${errors} en erreur` : ''} · ${results.filter((r) => r.status === 'skipped').length} ignorée(s)`);
  console.log(`Vérifications réussies : ${checksTotal - checksFailed}/${checksTotal}`);
  console.log(`Par groupe : ${[...byGroup.entries()].map(([g, v]) => `${g} ${v.passed}/${v.total}`).join(' · ')}`);
  if (withModel.length) {
    console.log(`Moyennes : ${Math.round(withModel.reduce((a, r) => a + (r.tokens ?? 0), 0) / withModel.length)} tokens · ${(withModel.reduce((a, r) => a + (r.ms ?? 0), 0) / withModel.length / 1000).toFixed(1)} s par question`);
  }
  console.log(`Tokens consommés par cette série : ${results.reduce((a, r) => a + (r.tokens ?? 0), 0).toLocaleString('fr-FR')}`);
  if (failedChecks.size) {
    console.log(`Vérifications en échec : ${[...failedChecks.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ×${n}`).join(' · ')}`);
  }

  const dir = path.resolve(process.cwd(), 'eval-reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `simba-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    date: new Date().toISOString(),
    mode: route ? `route ${route.provider}:${route.model}` : flag('with-relays') ? 'with-relays' : 'primary',
    summary: { passed, scored, rate, checksTotal, checksFailed, errors },
    testData: { userFound: !!env.userId, positions: env.advisor?.positions.length ?? 0, heldTicker: env.heldTicker, notHeldTicker: env.notHeldTicker, noDividendTicker: env.noDividendTicker, hasRealPortfolio: env.hasRealPortfolio },
    results,
  }, null, 2));
  console.log(`Rapport détaillé : ${path.relative(process.cwd(), file)}`);

  await prisma.$disconnect();
  process.exit(stoppedBy ? 3 : rate >= threshold ? 0 : 1);
}

main().catch(async (err) => {
  console.error('Évaluation interrompue :', err?.message ?? err);
  await prisma.$disconnect().catch(() => {});
  process.exit(2);
});
