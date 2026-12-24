#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PROOF that every must-fail fixture fails for ITS OWN reason.
 *
 * The board's loops require each negative folder to exit 1, and a folder
 * broken for any other reason (an old group name, a missing permission) also
 * exits 1: the rule it was written for could be gone and the board stay green.
 * So this runs the gate on each folder and requires exit 1 AND that folder's
 * own reason, in the gate's own words. Every folder under each fixture parent
 * must be listed here, and every listed folder must exist. The violation lines
 * are printed, so the reasons can be read as well as checked.
 *
 * Exit 0 when every folder fails for its reason, 1 otherwise, 2 when a
 * fixture parent cannot be read.
 */
const GROUPS = [
  {
    gate: ['scripts/gates/deploy-chain-locked.mjs'],
    dir: 'gates/fixtures/negative/release-chain',
    reasons: {
      'checkout-env-before-guard': 'the checkout before the guard carries env: (only uses, name and with:)',
      'checkout-ref-before-guard': 'the checkout before the guard carries with: ref',
      'ci-once-a-day': 'does not run the board at 05:00, 11:00 and 17:00 UTC',
      'ci-without-schedule': 'runs the board only when someone pushes',
      'container-on-guarded-job': 'job restaurer deploys but runs in a container:',
      'defaults-job': 'job deploy deploys but sets defaults:',
      'defaults-workflow': 'offer-deploy.yml sets defaults: for the whole workflow',
      'deploy-second-job-unguarded': 'job deploy-again deploys but its first run: step is not `bash scripts/deploy-only-main.sh`',
      'guard-run-continued': "job restaurer deploys but the guard step's run: goes on past its line",
      'guard-step-continue-on-error': 'job deploy deploys but the guard step carries continue-on-error:',
      'guard-step-env-unlisted': "job deploy deploys but the guard step's env: sets BASH_ENV",
      'guard-step-if': 'job deploy deploys but the guard step carries if:',
      'guard-step-shell': 'job deploy deploys but the guard step carries shell:',
      'job-env-expression': 'job deploy deploys but its env: is written on one line (« ${{ fromJSON(vars.RELEASE_ENV) }} »)',
      'job-env-unlisted': 'job deploy deploys but its env: sets DEPLOY_REMOTE (only GH_TOKEN and EXPO_PUBLIC_… may be set above the guard)',
      'job-env-unreadable-line': 'job deploy deploys but its env: holds a line this gate cannot read (« { BASH_ENV: scripts/anything.sh } »)',
      'npx-in-publish':'npx in a run: script',
      'past-refusal-not-success': 'job restaurer deploys but step « Deploy anyway » runs past a refusal (if: !success(), not success() alone) and runs wrangler deploy',
      'past-refusal-other-program': 'job deploy deploys but step « Say the release failed » runs past a refusal (failure()) and runs node',
      'past-refusal-pages-by-path': 'job deploy deploys but step « Deploy to Cloudflare Pages » runs past a refusal (always()) and runs wrangler pages deploy',
      'past-refusal-quoted-if': 'job deploy deploys but step « Tell someone the release failed » runs past a refusal (failure()) and runs curl',
      'past-refusal-success-or-true': 'job restaurer deploys but step « Deploy anyway » runs past a refusal (if: success() || true, not success() alone) and runs wrangler deploy',
      'public-build-reads-unlisted-key': 'is a public build and reads FULFILLMENT_OPS_SECRET',
      'public-build-step-reads-deploy-key': 'builds the public bundle and reads CLOUDFLARE_API_TOKEN',
      'public-build-unlisted-public-name': 'is a public build and reads EXPO_PUBLIC_EXTRA_BASE',
      'publish-cancels': 'may cancel a release or publish in flight',
      'publish-main-outside-job-if': 'does not hold a dispatch to main',
      'publish-on-push': 'is an app publish started by a push',
      'publish-push-outside-job-if': "does not require main's own push run",
      'publish-step-not-behind-decision': 'step « Publish » runs without the decision',
      'publish-success-outside-job-if': 'does not require the ci run to have succeeded',
      'publish-token-not-behind-decision': 'step « Check the token » runs without the decision',
      'publish-without-decision': 'first run: step is not `bash scripts/publish-decision.sh`',
      'publish-without-push-run': "does not require main's own push run",
      'publish-without-success': 'does not require the ci run to have succeeded',
      'publish-workflow-concurrency': 'with a workflow-level concurrency: group',
      'rewind-action-before-guard': 'restauration.yml job restaurer deploys but a step comes before the guard other than the pinned checkout (« cloudflare/wrangler-action@',
      'rewind-cancels': 'restauration.yml may cancel a release or publish in flight',
      'rewind-job-env-unlisted': 'restauration.yml job restaurer deploys but its env: sets PATH (only GH_TOKEN and EXPO_PUBLIC_… may be set above the guard)',
      'rewind-own-group': 'restauration.yml queues in « restauration », not « offer-service »',
      'rewind-plain-guard': 'its first run: step is not `bash scripts/deploy-only-main.sh --rewind`',
      'rollback-cf-delete': 'is the rollback and calls Cloudflare with DELETE',
      'rollback-choice-without-queue': 'is the rollback and offers « boutik-plus-console », which no release queues in',
      'rollback-curl-glued-option': 'is the rollback and sends with curl outside cf (-XDELETE)',
      'rollback-curl-sends': 'is the rollback and sends with curl outside cf',
      'rollback-deploy-through-action': 'is the rollback and uses an action this gate does not list (cloudflare/wrangler-action)',
      'rollback-fixed-group': 'rollback.yml queues in « rollback », not « ${{ inputs.service }} »',
      'rollback-from-any-branch': 'can roll back from a branch',
      'rollback-gh-api-write': 'is the rollback and writes through gh api (-X DELETE)',
      'rollback-pnpm-unlisted': 'is the rollback and runs pnpm add left-pad',
      'rollback-rebuilds': 'is the rollback but builds or uploads code',
      'rollback-secret-put': 'is the rollback and runs wrangler secret put',
      'rollback-unlisted-action': 'is the rollback and uses an action this gate does not list (actions/upload-artifact)',
      'rollback-without-environment': 'rolls back without `environment: production`',
      'service-action-before-guard': 'offer-deploy.yml job deploy deploys but a step comes before the guard other than the pinned checkout (« cloudflare/wrangler-action@',
      'service-guard-not-first': 'a step comes before the guard other than the pinned checkout (« pnpm install --frozen-lockfile »)',
      'service-own-group': 'offer-deploy.yml queues in « offer-deploy », not « offer-service »',
      'service-second-job-unguarded': 'job deploy-again deploys but its first run: step is not `bash scripts/deploy-only-main.sh`',
      'service-uses-rewind-guard': 'runs the guard with --rewind, which only the rewinds',
      'service-without-ci-read': 'is a service release without `actions: read`',
      'service-without-environment': 'releases a service without `environment: production`',
      'unlisted-public-name-outside-environment': 'reads EXPO_PUBLIC_EXTRA_BASE with no environment',
      'unnamed-action-before-guard': 'other-deploy.yml job deploy deploys but a step comes before the guard other than the pinned checkout (« cloudflare/wrangler-action@',
      'unnamed-publish': 'publishes an app but is not one of the app publishes',
      'watch-once-a-day': 'does not watch half an hour after each board run',
      'watch-without-age': 'never prints how long ago the board and this watch last passed',
      'workflow-env-flow-map': "offer-deploy.yml deploys but the workflow's env: is written on one line (« { BASH_ENV: scripts/anything.sh } »)",
      'workflow-env-unlisted': "offer-deploy.yml deploys but the workflow's env: sets BASH_ENV (only GH_TOKEN and EXPO_PUBLIC_… may be set above the guard)",
      'write-after-guard-always': 'job deploy deploys but step « Deploy » runs past a refusal (always()) and runs wrangler deploy',
    },
  },
  {
    gate: ['scripts/gates/imaging-architecture.mjs'],
    dir: 'gates/fixtures/negative/imaging-server',
    reasons: {
      'cf-image-option': '[server:cf-image-option]',
      'images-binding-call': '[server:images-binding]',
      'manifest-image-dependency': 'server image dependency "wasm-vips"',
      'photon-import': '[import:photon]',
      'settings-ai': '[settings:toml-table] [ai]',
      'settings-array-table-ai': '[settings:toml-table] [[ai]]',
      'settings-dotted-ai': '[settings:toml-key] ai.binding = "MODEL"',
      'settings-dotted-images': '[settings:toml-key] images.binding = "IMAGES"',
      'settings-env-dotted-ai': '[settings:toml-key] ai.binding = "MODEL"',
      'settings-env-dotted-images': '[settings:toml-key] images.binding = "IMAGES"',
      'settings-env-path-ai': '[settings:toml-key] env.production.ai.binding = "MODEL"',
      'settings-escaped-ai': '[settings:toml-key] "\\u0061i" = { binding = "MODEL" }',
      'settings-images': '[settings:toml-table] [images]',
      'settings-inline-images': '[settings:toml-key] images =',
      'settings-jsonc-ai': '[settings:json-key] "ai"',
      'settings-literal-quoted-ai': `[settings:toml-key] 'ai'.binding = "MODEL"`,
      'settings-literal-quoted-images': `[settings:toml-key] 'images'.binding = "IMAGES"`,
      'settings-nested-inline-ai': '[settings:toml-key] production = { ai = { binding = "MODEL" } }',
      'settings-quoted-ai': '[settings:toml-key] "ai" = { binding = "MODEL" }',
      'settings-quoted-images': '[settings:toml-key] "images" = { binding = "IMAGES" }',
      'settings-quoted-table-ai': '[settings:toml-table] ["ai"]',
      'sharp-import': '[import:sharp]',
      'workers-ai-call': '[server:workers-ai-run]',
    },
  },
  {
    gate: ['scripts/gates/founder-keys-absent.mjs', '--sources'],
    dir: 'gates/fixtures/negative/founder-keys',
    reasons: {
      'retired-upload-key': 'EXPO_PUBLIC_MEDIA_WRITE_KEY named in gates/fixtures/negative/founder-keys/retired-upload-key/reader.ts — the app must never read a bundled founder key',
      'unlisted-public-name': 'EXPO_PUBLIC_OPS_KEY named in',
    },
  },
  {
    gate: ['scripts/gates/guides.mjs'],
    dir: 'gates/fixtures/negative/guides',
    reasons: {
      'bouton-inconnu': 'no screen says « Annuler la vente »',
      'cas-oublie': 'README.md does not list the case « payout failed »',
      'citation-imbriquee': 'guide.md:4 a « » inside another, or left open',
      'debut-inconnu': 'no screen says « La vente est annulée et… »',
      'debut-trop-court': 'no screen says « Le… »',
      'mot-invente': 'no screen says « Commande … · chez le fournisseur »',
      'mot-trop-long': 'no screen says « Commande annulée par 2 coursiers en retard »',
    },
  },
];

const failures = [];
let checked = 0;
for (const { gate, dir, reasons } of GROUPS) {
  let folders;
  try {
    folders = readdirSync(dir).filter((f) => statSync(join(dir, f)).isDirectory());
  } catch (err) {
    console.error(`fixture-reasons-proof ERROR — cannot read ${dir}: ${String(err)}`);
    process.exit(2);
  }
  for (const f of folders) if (!Object.hasOwn(reasons, f)) failures.push(`${dir}/${f} has no reason listed here — name the one rule it breaks`);
  for (const f of Object.keys(reasons)) if (!existsSync(join(dir, f))) failures.push(`${dir}/${f} is listed but gone`);
  for (const f of folders.filter((x) => Object.hasOwn(reasons, x))) {
    const r = spawnSync(process.execPath, [...gate, `${join(dir, f)}/`], { encoding: 'utf8' });
    const out = `${r.stdout}${r.stderr}`;
    checked += 1;
    console.log(`== ${dir}/${f} (exit ${r.status})`);
    for (const l of out.split('\n').filter((x) => /^\s+(-|✘)|\[[\w:-]+\]|banned/.test(x))) console.log(`   ${l.trim()}`);
    if (r.status !== 1) failures.push(`${dir}/${f}: wanted exit 1, got ${r.status}`);
    else if (!out.includes(reasons[f])) failures.push(`${dir}/${f}: exit 1, but not for its reason « ${reasons[f]} »`);
  }
}

if (failures.length > 0) {
  console.error(`fixture-reasons-proof FAILED — ${failures.length} case(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`fixture-reasons-proof OK — ${checked} must-fail fixture(s), each refused for its own reason`);
