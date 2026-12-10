#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * CI gate: deploy-chain-locked — THE RELEASE CHAIN STAYS LOCKED.
 *
 * DEPLOI-VERROU-1 (AUDIT-B+2 F-17, F-84) first: the deploy token used to be
 * handed to a `npx --yes wrangler@4` fetched from the registry at deploy time,
 * next to actions pinned only by moving tags, in workflows with no permissions
 * block, and any branch could be deployed. Then the release rules: the phone
 * app published on every push before ci had finished, nothing could roll a
 * service back, and the board only ran when someone pushed. Each was fixed by
 * hand; this gate is what stops them coming back one edit at a time.
 *
 * Over every workflow file it refuses:
 *   1. a `uses:` that is not pinned to a full 40-hex commit SHA;
 *   2. any `npx` call — every tool the workflows run comes from the lockfile;
 *   3. a workflow with no top-level `permissions:` block;
 *   4. a `${{ secrets.… }}` written inside a `run:` script — a secret reaches
 *      a shell only through that step's `env:`, never pasted into its text;
 *   5. a service release, a rewind, or any workflow that holds
 *      CLOUDFLARE_API_TOKEN, with a job whose steps do not start with the
 *      checkout of this commit (actions/checkout, its `with:` holding only
 *      fetch-depth or persist-credentials) and then the guard — an action
 *      before it is refused as much as a run: step; the guard step itself
 *      carries no `if:` (which could skip it), no `continue-on-error:`
 *      (which could ignore its refusal), and nothing but its name, its run:
 *      and an env: holding GH_TOKEN only (a `shell:` could run something in
 *      its place, an env key like BASH_ENV runs a file before it); its run:
 *      is one inline line that nothing continues (a more-indented next line
 *      would make it « guard || true »); neither the workflow nor the job
 *      sets `defaults:`, and the job runs in no `container:` (a default
 *      shell or folder, or an image's own shell and env, would run the guard
 *      otherwise than as written); the workflow's env: and the job's own
 *      env: hold only GH_TOKEN and EXPO_PUBLIC_… names, one key per line,
 *      never a flow map or an expression (BASH_ENV or ENV would run a file
 *      before the guard, DEPLOY_REMOTE move where it reads main, PATH pick
 *      its programs); and a step after it that can run past a
 *      refusal (always(), failure(), cancelled() or success() anywhere in it,
 *      unless its own if: is success() alone, or success() && X where X
 *      names no status function and holds no ||) may only list the keys or
 *      take one off — no action,
 *      wrangler in any form only for secret list, versions secret list or
 *      secret delete, pnpm only as `exec wrangler`, no shell, interpreter,
 *      package runner or network tool, no ./… and no script file. All of it
 *      binds every such workflow except an app publish (rule 7, which starts
 *      with its own decision) and the one rollback workflow (rule 8), by
 *      name. Its limit: it reads the workflow file; the runner a job lands on
 *      (runs-on) and that runner's own environment are beyond it. The
 *      rewinds (CONFIG.rewinds) run the guard
 *      as `bash scripts/deploy-only-main.sh --rewind`, which skips the
 *      newest-run question, and no other workflow may run it that way.
 *      And an unnamed workflow that publishes an app (EXPO_TOKEN, a Pages
 *      upload): every publish is one of the files rule 7 names.
 * And the release rules on the files this repository names:
 *   6. SERVICE RELEASES (offer-deploy, media-deploy, web-deploy, fournisseur-web-deploy): the guard first in every job,
 *      `environment: production` on every job, `actions: read` in the
 *      permissions, never `cancel-in-progress: true` (nor on a rewind);
 *   7. APP PUBLISHES (expo-preview): started by a finished `ci` run on
 *      main (`workflow_run`, types completed, branches main) or a dispatch,
 *      never by a push; the job runs only when that run concluded success
 *      and was a push run, or when dispatched on main — all three read in
 *      that job's own `if:`; its first `run:` step `bash scripts/publish-decision.sh`;
 *      everything that publishes obeys it (Expo: the step holding EXPO_TOKEN
 *      and every later one run only on the decision's yes, directly or through
 *      a token check that requires it; a site: every job but `decide` needs it
 *      and runs only on its yes); concurrency only on the publishing jobs,
 *      one group each, never cancelling — never for the whole workflow;
 *   8. ROLLBACK (rollback.yml): dispatch only, on main only,
 *      `environment: production` on every job, and it never builds,
 *      bundles or uploads code — it only points the service back at a
 *      version Cloudflare already holds. What it may run is LISTED
 *      (CONFIG.rollbackAllows): those actions, those pnpm and wrangler
 *      commands, Cloudflare's API through `cf` with GET, or POST to a Worker's
 *      deployments or a page's rollback, curl outside `cf` only as a plain GET
 *      (its options read as curl reads them, glued or bundled), and gh only
 *      as a reading `gh api`. Its limit: it judges those actions and those
 *      five programs, as written; any other program that can reach the
 *      network (wget, node, python) is not read, and neither is a verb
 *      assembled at run time;
 *   9. ONE QUEUE PER SERVICE (CONFIG.queues): a service's release, its rewind
 *      and the rollback (grouped by the service it is asked for) share one
 *      concurrency group, so no two act on one service at once; the
 *      rollback's `service` choices are exactly the release queues;
 *  10. ci.yml re-runs the board on a `schedule:` three times a day (05:00,
 *      11:00 and 17:00 UTC), not only on a push; and the live watch
 *      (CONFIG.watch) runs half an hour after each of those runs, its first
 *      step printing how long ago the board and the watch last passed
 *      (scripts/watch-age.sh) — GitHub runs schedules late or not at all.
 * And over every workflow file again:
 *  11. KEYS STAY IN THEIR BOX: a job reads a secret only inside an
 *      environment that holds it. With no `environment:` (and anywhere outside
 *      a job) only the names in CONFIG.keyBoxes.none; in an environment, those
 *      plus that environment's own list (`*` holds any). Every `${{ }}` and
 *      every bare `if:` is read, in any letter case, over several lines, and
 *      inside a block's own comments. An environment this gate does not name
 *      is refused, and so are `toJSON(secrets)`, `secrets[…]` and
 *      `secrets: inherit`, which hand keys over unnamed, a YAML anchor or
 *      alias, and a jobs block in any form but each job id bare at two spaces.
 *      CONFIG.keyBoxes.none names each key exactly, never by a wildcard;
 *  12. `pages: write`, `id-token: write` and `write-all` never in the
 *      top-level `permissions:` — only in the one job that uploads;
 *  13. a dispatch input named in CONFIG.hiddenInputs is never written inside
 *      `${{ }}`, by name or by index, nor — where the file declares it —
 *      inside the whole `inputs`, `github.event` or `github`: the runner
 *      prints a step's env in its log, so the step reads it from the event
 *      file and masks it first;
 *  14. PUBLIC BUILDS (CONFIG.publicBuilds): a workflow that builds a page or
 *      an app anyone can open reads only the keys its list names, and its build
 *      step (expo export, eas update) only its public names and EXPO_TOKEN.
 * Scanning `.github/workflows` (the default), every file rules 6–10 name must
 * exist. A fixture folder or file is scanned for what it holds.
 *
 * Usage: deploy-chain-locked.mjs [workflowsDirOrFile]   (default .github/workflows)
 */
const CONFIG = {
  "guard": "bash scripts/deploy-only-main.sh",
  "rewindGuard": "bash scripts/deploy-only-main.sh --rewind",
  "rewinds": [
    "restauration.yml",
    "restauration-photo.yml"
  ],
  "checkoutWith": [
    "fetch-depth",
    "persist-credentials"
  ],
  "queues": {
    "offer-deploy.yml": "offer-service",
    "restauration.yml": "offer-service",
    "media-deploy.yml": "media-service",
    "restauration-photo.yml": "media-service",
    "web-deploy.yml": "boutik-plus-web",
    "fournisseur-web-deploy.yml": "boutik-plus-fournisseur",
    "rollback.yml": "${{ inputs.service }}"
  },
  "rollbackAllows": {
    "uses": [
      "actions/checkout",
      "pnpm/action-setup",
      "actions/setup-node"
    ],
    "pnpm": [
      "install --frozen-lockfile",
      "exec wrangler"
    ],
    "wrangler": [
      "versions list",
      "deployments list",
      "versions view",
      "versions secret list"
    ],
    "cfPost": [
      "^/accounts/\\$ACC/workers/scripts/\\$SERVICE/deployments(\\?force=true)?$",
      "^/accounts/\\$ACC/pages/projects/\\$SERVICE/deployments/\\$TARGET/rollback$"
    ]
  },
  "publicBuilds": {
    "web-deploy.yml": [
      "PLATFORM_CONTRACTS_READ_TOKEN",
      "EXPO_PUBLIC_OFFER_BASE",
      "EXPO_PUBLIC_MEDIA_BASE",
      "EXPO_PUBLIC_MEDIA_WRITE_KEY",
      "EXPO_PUBLIC_SHOP_CHECKOUT_BASE",
      "EXPO_PUBLIC_PROTECTION_BASE",
      "CLOUDFLARE_API_TOKEN"
    ],
    "fournisseur-web-deploy.yml": [
      "PLATFORM_CONTRACTS_READ_TOKEN",
      "EXPO_PUBLIC_OFFER_BASE",
      "EXPO_PUBLIC_MEDIA_BASE",
      "EXPO_PUBLIC_MEDIA_WRITE_KEY",
      "CLOUDFLARE_API_TOKEN"
    ],
    "expo-preview.yml": [
      "EXPO_TOKEN",
      "PLATFORM_CONTRACTS_READ_TOKEN",
      "EXPO_PUBLIC_OFFER_BASE",
      "EXPO_PUBLIC_MEDIA_BASE",
      "EXPO_PUBLIC_MEDIA_WRITE_KEY"
    ]
  },
  "services": [
    "offer-deploy.yml",
    "media-deploy.yml",
    "web-deploy.yml",
    "fournisseur-web-deploy.yml"
  ],
  "publishes": [
    "expo-preview.yml"
  ],
  "servicePermissions": [
    "contents",
    "actions"
  ],
  "requireEnvironment": true,
  "npxAllowed": {},
  "keyWrite": null,
  "ciSchedule": true,
  "watch": "live-watch.yml",
  "pins": [
    [
      "services/offer-service/package.json",
      "wrangler"
    ],
    [
      "services/media-service/package.json",
      "wrangler"
    ],
    [
      "apps/supplier-app/package.json",
      "eas-cli"
    ]
  ],
  "keyBoxes": {
    "none": [
      "PLATFORM_CONTRACTS_READ_TOKEN",
      "GITHUB_TOKEN",
      "EXPO_PUBLIC_OFFER_BASE",
      "EXPO_PUBLIC_MEDIA_BASE",
      "EXPO_PUBLIC_MEDIA_WRITE_KEY"
    ],
    "publication": [
      "EXPO_TOKEN"
    ],
    "production": [
      "*"
    ]
  },
  "hiddenInputs": []
};

const arg = process.argv[2];
const dir = arg ?? '.github/workflows';
const repoMode = arg === undefined;
let files;
try {
  files = statSync(dir).isDirectory()
    ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(dir, f))
    : [dir];
} catch (err) {
  console.error(`deploy-chain-locked ERROR — cannot read ${dir}: ${String(err)}`);
  process.exit(2);
}
if (files.length === 0) {
  console.error(`deploy-chain-locked ERROR — no workflow file under ${dir}; refusing to pass on silence`);
  process.exit(2);
}

const refused = [];
const strip = (line) => line.replace(/(^|\s)#.*$/, '');
const indentOf = (line) => line.search(/\S/);

/**
 * What GitHub reads on each line. A full-line comment outside a block is
 * nothing; a value loses its trailing comment only where the `#` stands
 * outside quotes; a block's lines (`run: |`, `script: |`) are kept whole,
 * because GitHub fills every `${{ }}` in them, shell comments included.
 */
function evaluated(raw) {
  const out = [];
  let block = -1;
  for (const line of raw) {
    const ind = indentOf(line);
    if (block >= 0 && (line.trim() === '' || ind > block)) { out.push({ text: line, inBlock: true }); continue; }
    block = -1;
    if (line.trim().startsWith('#')) { out.push({ text: '', inBlock: false }); continue; }
    let quote = null;
    let cut = line.length;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote === '"') { if (c === '\\') i++; else if (c === '"') quote = null; continue; }
      if (quote === "'") { if (c === "'") quote = null; continue; }
      if ((c === '"' || c === "'") && (i === 0 || /[\s:[{,-]/.test(line[i - 1]))) { quote = c; continue; }
      if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) { cut = i; break; }
    }
    const text = line.slice(0, cut);
    out.push({ text, inBlock: false });
    if (/^\s*(?:-\s+)?(?:[^\s#'"][^#]*?:\s+)?[|>][-+]?[1-9]?[-+]?\s*$/.test(text)) block = ind;
  }
  return out;
}

/** Every `${{ }}` in a span of evaluated lines, with the line it starts on;
 *  and every bare `if:`, which GitHub reads as an expression too. */
function expressionsOf(ev, from, to) {
  const out = [];
  const text = ev.slice(from, to).map((l) => l.text).join('\n');
  for (const m of text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    out.push({ body: m[1], line: from + text.slice(0, m.index).split('\n').length });
  }
  for (let i = from; i < to; i++) {
    const m = ev[i].text.match(/^\s*(?:-\s+)?if:\s*(.+)$/);
    if (m && !m[1].includes('${{')) out.push({ body: m[1], line: i + 1 });
  }
  return out;
}

/** The keys an expression names (names are not case-sensitive), and whether
 *  it reaches `secrets` any other way (`secrets.*`, `secrets[…]`, whole). */
function keysIn(body) {
  const names = [];
  let unnamed = false;
  for (const m of body.matchAll(/\bsecrets\b(\s*\.\s*([A-Za-z_][A-Za-z0-9_]*))?/gi)) {
    if (m[2] === undefined) unnamed = true;
    else names.push(m[2].toUpperCase());
  }
  return { names, unnamed };
}

/** Lines of a top-level key's block (e.g. `on:`), comments stripped. */
/** The `options:` of the `service` input under `on: workflow_dispatch: inputs:`. */
function serviceChoices(on) {
  const at = on.findIndex((l) => /^ {6}service:\s*$/.test(l));
  if (at < 0) return [];
  const out = [];
  let opts = -1;
  for (const l of on.slice(at + 1)) {
    if (l.trim() === '') continue;
    if (indentOf(l) <= 6) break;
    if (opts < 0) {
      const flow = l.match(/^\s+options:\s*\[(.*)\]\s*$/);
      if (flow) return flow[1].split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      if (/^\s+options:\s*$/.test(l)) opts = indentOf(l);
      continue;
    }
    const item = l.match(/^\s*-\s+["']?([^"'\s]+)["']?\s*$/);
    if (indentOf(l) < opts || (indentOf(l) === opts && !item)) break;
    if (item) out.push(item[1]);
  }
  return out;
}

function topBlock(lines, key) {
  const start = lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
  if (start < 0) return null;
  const out = [strip(lines[start])];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() !== '' && indentOf(l) === 0 && !l.startsWith('#')) break;
    out.push(strip(l));
  }
  return out;
}

/** The jobs: name and lines (comments stripped) of each. */
function jobsOf(lines) {
  const block = topBlock(lines, 'jobs') ?? [];
  const jobs = [];
  for (const l of block.slice(1)) {
    const m = l.match(/^ {2}([\w-]+):\s*$/);
    if (m) jobs.push({ name: m[1], lines: [] });
    else if (jobs.length > 0) jobs[jobs.length - 1].lines.push(l);
  }
  return jobs;
}

/** The steps of a job: each the lines of one `- ` item under `steps:`. */
function stepsOf(job) {
  const at = job.lines.findIndex((l) => /^\s+steps:\s*$/.test(l));
  if (at < 0) return [];
  const steps = [];
  let item = -1;
  for (const l of job.lines.slice(at + 1)) {
    if (l.trim() === '') { if (steps.length) steps[steps.length - 1].push(l); continue; }
    const ind = indentOf(l);
    if (item < 0 && /^\s*- /.test(l)) item = ind;
    if (ind < item) break;
    if (ind === item && /^\s*- /.test(l)) steps.push([l]);
    else if (steps.length) steps[steps.length - 1].push(l);
  }
  return steps;
}

/** The first `run:` command of a job (the first line of a block). */
function firstRunOf(job) {
  for (const [i, l] of job.lines.entries()) {
    const m = l.match(/^\s*(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const v = m[1].trim();
    if (/^[|>][-+]?$/.test(v)) return job.lines.slice(i + 1).find((x) => x.trim() !== '')?.trim() ?? '';
    return v;
  }
  return null;
}

/** A job's own key (`    if:`, `    needs:`), value and block. */
function jobBlock(job, key) {
  const at = job.lines.findIndex((l) => new RegExp(`^ {4}${key}:`).test(l));
  if (at < 0) return null;
  const out = [job.lines[at]];
  for (const l of job.lines.slice(at + 1)) {
    if (l.trim() !== '' && indentOf(l) <= 4) break;
    out.push(l);
  }
  return out;
}
const jobKey = (job, key) => jobBlock(job, key)?.[0].replace(new RegExp(`^ {4}${key}:`), '').trim() ?? null;
function needsOf(job) {
  const block = jobBlock(job, 'needs');
  if (block === null) return [];
  const v = block[0].replace(/^ {4}needs:/, '').trim();
  if (v !== '') return v.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  return block.slice(1).map((l) => l.match(/^\s+-\s+(\S+)/)?.[1]).filter(Boolean);
}

/** A step's own key (`if`, `id`, `name`), never one nested under env:/with:. */
function stepKey(step, key) {
  const item = indentOf(step[0]);
  const first = step[0].match(new RegExp(`^\\s*-\\s+${key}:\\s*(.*)$`));
  if (first) return first[1].trim();
  for (const l of step.slice(1)) {
    if (indentOf(l) !== item + 2) continue;
    const m = l.match(new RegExp(`^\\s*${key}:\\s*(.*)$`));
    if (m) return m[1].trim();
  }
  return null;
}
/** A step's keys at its own level (`uses`, `with`, `env`, …), never nested ones. */
function stepKeys(step) {
  const item = indentOf(step[0]);
  const keys = [];
  const first = step[0].match(/^\s*-\s+([\w-]+):/);
  if (first) keys.push(first[1]);
  for (const l of step.slice(1)) {
    if (indentOf(l) !== item + 2) continue;
    const m = l.match(/^\s*([\w-]+):/);
    if (m) keys.push(m[1]);
  }
  return keys;
}
/** The keys under a step's own `with:` or `env:` block. */
function keysUnder(step, key) {
  const item = indentOf(step[0]);
  const at = step.findIndex((l, i) => (i === 0 ? new RegExp(`^\\s*-\\s+${key}:\\s*$`) : new RegExp(`^\\s*${key}:\\s*$`)).test(l) && (i === 0 || indentOf(l) === item + 2));
  if (at < 0) return [];
  const keys = [];
  for (const l of step.slice(at + 1)) {
    if (l.trim() === '') continue;
    if (indentOf(l) <= item + 2) break;
    const m = l.match(/^\s*([\w-]+):/);
    if (m && indentOf(l) === item + 4) keys.push(m[1]);
  }
  return keys;
}
const withKeys = (step) => keysUnder(step, 'with');
/** A step's whole `run:` script, one entry per line (a one-line run is one entry). */
function runScriptOf(step) {
  for (const [i, l] of step.entries()) {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim();
    if (!/^[|>][-+]?$/.test(v)) return [v];
    const ind = indentOf(l);
    const out = [];
    for (const x of step.slice(i + 1)) {
      if (x.trim() !== '' && indentOf(x) <= ind) break;
      out.push(x);
    }
    return out;
  }
  return [];
}

/**
 * THE GUARD COMES FIRST, read step by step: before it only the step that
 * fetches this commit — the pinned actions/checkout, its `with:` holding
 * nothing but fetch-depth or persist-credentials — because the guard script
 * comes from that checkout. Any other step first (an action included, which
 * the first-`run:` reading never saw) is refused. Returns the reason, or null.
 */
function guardNotFirst(job, want) {
  const steps = stepsOf(job);
  const at = steps.findIndex((st) => runScriptOf(st).length === 1 && runScriptOf(st)[0] === want);
  if (at < 0) {
    const first = firstRunOf(job);
    if (want === CONFIG.guard && first === CONFIG.rewindGuard) return null; // said once, by the rewind-guard rule
    return `its first run: step is not \`${want}\` (found: ${first ?? 'none'})`;
  }
  // An `if:` could skip the guard and a `continue-on-error:` could ignore its refusal: either lets the deploy run unguarded.
  for (const key of ['if', 'continue-on-error']) {
    if (stepKeys(steps[at]).includes(key)) return `the guard step carries ${key}: (it must always run, and its refusal must stop the job)`;
  }
  // Nothing else on it: a `shell:` could run something in its place, and an
  // env key such as BASH_ENV runs a file before it. Its env holds GH_TOKEN only.
  for (const key of stepKeys(steps[at])) {
    if (!['name', 'env', 'run'].includes(key)) return `the guard step carries ${key}: (only name, run and an env: holding GH_TOKEN)`;
  }
  if ((stepKey(steps[at], 'env') ?? '') !== '') return `the guard step's env: is written on one line (one key per line, GH_TOKEN only)`;
  // Read whole: a more-indented line after its run: continues the value (« guard || true » is what the runner runs).
  const item = indentOf(steps[at][0]);
  const runAt = steps[at].findIndex((l, i) => (i === 0 ? /^\s*-\s+run:/ : /^\s*run:/).test(l) && (i === 0 || indentOf(l) === item + 2));
  const next = steps[at].slice(runAt + 1).find((l) => l.trim() !== '');
  if (next !== undefined && indentOf(next) > item + 2) return `the guard step's run: goes on past its line (« ${next.trim()} »): the guard is read whole, on one line`;
  for (const key of keysUnder(steps[at], 'env')) {
    if (key !== 'GH_TOKEN') return `the guard step's env: sets ${key} (GH_TOKEN only)`;
  }
  for (const [i, st] of steps.slice(0, at).entries()) {
    const uses = stepKey(st, 'uses') ?? '';
    const label = stepKey(st, 'name') ?? (uses || runScriptOf(st)[0] || st[0].trim());
    // Its pin is rule 1's to judge; here it must be the checkout.
    if (i > 0 || !/^actions\/checkout@\S+$/.test(uses.split(/\s/)[0])) {
      return `a step comes before the guard other than the pinned checkout (« ${label} »): only the checkout of this commit may`;
    }
    const extra = stepKeys(st).filter((k) => !['uses', 'name', 'with'].includes(k));
    if (extra.length > 0) return `the checkout before the guard carries ${extra.join(', ')}: (only uses, name and with:)`;
    const withExtra = withKeys(st).filter((k) => !CONFIG.checkoutWith.includes(k));
    if (withExtra.length > 0) return `the checkout before the guard carries with: ${withExtra.join(', ')} (only ${CONFIG.checkoutWith.join(', ')})`;
  }
  return null;
}

/**
 * A STEP THAT CAN RUN PAST A REFUSAL MAY ONLY LIST THE KEYS OR TAKE ONE OFF.
 * always(), failure(), cancelled() or success() anywhere in a step after the
 * guard — any letter case, a quoted 'if', a folded or block if:, a one-line
 * {…} step — can run it after a failed step, the guard's refusal included
 * (!success(), success() || true). The one exception is an own if: that is
 * success() alone or success() && X (onlyOnSuccess). Such a step is
 * held to a LIST, not read for what it must not do: no action; wrangler, in
 * any form (bare, through pnpm or npx, by path, quoted or not), only for
 * secret list, versions secret list or secret delete; pnpm only as `exec
 * wrangler`; none of the programs below; no ./… and no script file.
 * ITS LIMIT: it reads the step as written; a program not named here, or a
 * verb assembled at run time, is beyond it.
 */
const STATUS_FUNCTION = /\b(always|failure|cancelled|success)\s*\(/gi;
const PAST_REFUSAL_WRANGLER = ['secret list', 'versions secret list', 'secret delete'];

/** A step's own `if:` (its key at the step's level, with the lines that continue it), its `${{ }}` taken off. */
function ownIf(step) {
  const item = indentOf(step[0]);
  for (const [i, l] of step.entries()) {
    if (i > 0 && indentOf(l) !== item + 2) continue;
    const m = l.match(i === 0 ? /^\s*-\s+if:(.*)$/ : /^\s*if:(.*)$/);
    if (!m) continue;
    let end = i + 1;
    while (end < step.length && (step[end].trim() === '' || indentOf(step[end]) > item + 2)) end += 1;
    return { value: bare([m[1], ...step.slice(i + 1, end)].join(' ').replace(/\s+/g, ' ')), from: i, to: end };
  }
  return null;
}

/**
 * The one way a status function keeps a step behind the guard: its own if: is
 * exactly success(), or success() && X where X names no status function and
 * holds no ||, and nothing else in the step names one.
 */
function onlyOnSuccess(step) {
  const own = ownIf(step);
  if (own === null) return false;
  const m = own.value.match(/^success\(\s*\)(?:\s*&&\s*([\s\S]+))?$/i);
  if (m === null) return false;
  if (m[1] !== undefined && (new RegExp(STATUS_FUNCTION.source, 'i').test(m[1]) || m[1].includes('||'))) return false;
  return !new RegExp(STATUS_FUNCTION.source, 'i').test(step.filter((_, i) => i < own.from || i >= own.to).join('\n'));
}
const PAST_REFUSAL_BANNED = ['python3', 'python', 'bash', 'zsh', 'sh', 'node', 'npm', 'npx', 'yarn', 'cf', 'curl', 'wget', 'gh', 'source', 'eval'];
function pastARefusal(job, want) {
  const steps = stepsOf(job);
  const at = steps.findIndex((st) => runScriptOf(st).length === 1 && runScriptOf(st)[0] === want);
  if (at < 0) return [];
  const out = new Set();
  for (const st of steps.slice(at + 1)) {
    const text = st.join('\n');
    const named = [...text.matchAll(STATUS_FUNCTION)].map((m) => m[1].toLowerCase());
    if (named.length === 0 || onlyOnSuccess(st)) continue;
    const other = named.find((f) => f !== 'success');
    const own = ownIf(st);
    const why = other !== undefined ? `${other}()` : own !== null ? `if: ${own.value}, not success() alone` : 'success() outside its if:';
    const said = `step « ${stepKey(st, 'name') ?? runScriptOf(st)[0] ?? st[0].trim()} » runs past a refusal (${why})`;
    // The words that follow, up to where the shell ends the command (; | & ) < > `).
    const after = (i) => text.slice(i).split('\n')[0].split(/[;|&)<>`]/)[0].trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
    if (/\buses["']?\s*:/.test(text)) out.add(`${said} and uses an action (it may only list the keys or take one off)`);
    for (const m of text.matchAll(/\bwrangler\b["']?/g)) {
      const sub = [];
      for (const w of after(m.index + m[0].length)) { if (!/^[a-z][a-z-]*$/.test(w)) break; sub.push(w); }
      if (![3, 2].some((n) => PAST_REFUSAL_WRANGLER.includes(sub.slice(0, n).join(' ')))) out.add(`${said} and runs ${['wrangler', ...sub].join(' ')} (only ${PAST_REFUSAL_WRANGLER.join(', ')})`);
    }
    for (const m of text.matchAll(/(?<![\w-])pnpm(?![\w-])/g)) {
      const ws = after(m.index + m[0].length);
      if (ws[0] !== 'exec' || ws[1] !== 'wrangler') out.add(`${said} and runs pnpm ${ws.slice(0, 2).join(' ')} (only pnpm exec wrangler)`);
    }
    for (const m of text.matchAll(new RegExp(`(?<![\\w.-])(${PAST_REFUSAL_BANNED.join('|')})(?![\\w-])`, 'g'))) out.add(`${said} and runs ${m[1]}`);
    for (const m of text.matchAll(/(?<![\w.])\.\.?\/\S*/g)) out.add(`${said} and runs ${m[0]} (no ./… in it)`);
    for (const m of text.matchAll(/[\w./$-]*\.(?:sh|bash|zsh|js|mjs|cjs|ts|py|pl|rb)(?![\w-])/g)) out.add(`${said} and runs a script file (${m[0]})`);
  }
  return [...out];
}

/** A `defaults:` key: the workflow's (indent 0) or a job's (indent 4), quoted or not. */
const setsDefaults = (lines, indent) => lines.some((l) => new RegExp(`^ {${indent}}["']?defaults["']?\\s*:`).test(strip(l)));

/**
 * WHAT SITS ABOVE THE GUARD. The workflow's env: and a guarded job's own env:
 * reach the guard's shell before its first line runs: BASH_ENV or ENV runs a
 * file first, DEPLOY_REMOTE moves where it reads main, PATH picks its
 * programs. So only GH_TOKEN and public EXPO_PUBLIC_ names may sit there, one
 * key per line: a value on the env: line itself (a flow map, an expression)
 * and a line under it that is not a plain key are refused, because what they
 * set cannot be read here. `indent` is where that env: key sits. Returns the
 * reasons, each starting with `where`.
 */
const ENV_ABOVE_GUARD = /^(?:GH_TOKEN|EXPO_PUBLIC_[A-Z0-9_]+)$/;
function envAboveGuard(lines, indent, where) {
  const out = [];
  for (const [i, l] of lines.entries()) {
    const m = strip(l).match(new RegExp(`^ {${indent}}["']?env["']?\\s*:(.*)$`));
    if (m === null) continue;
    if (m[1].trim() !== '') { out.push(`${where} is written on one line (« ${m[1].trim()} »): one key per line, only GH_TOKEN and EXPO_PUBLIC_…`); continue; }
    let child = -1;
    for (const c of lines.slice(i + 1).map(strip)) {
      if (c.trim() === '') continue;
      if (indentOf(c) <= indent) break;
      if (child < 0) child = indentOf(c);
      if (indentOf(c) > child) continue; // the value of the key above it
      const k = c.match(/^\s*(?:"([^"]*)"|'([^']*)'|([A-Za-z_][A-Za-z0-9_]*))\s*:(?:\s|$)/);
      const key = k?.[1] ?? k?.[2] ?? k?.[3];
      if (key === undefined) out.push(`${where} holds a line this gate cannot read (« ${c.trim()} »): one key per line`);
      else if (!ENV_ABOVE_GUARD.test(key)) out.push(`${where} sets ${key} (only GH_TOKEN and EXPO_PUBLIC_… may be set above the guard)`);
    }
  }
  return out;
}

/** Each word of a command line, its quotes taken off. */
const words = (args) => (Array.isArray(args) ? args : args.trim().split(/\s+/)).map((w) => w.replace(/^["']|["']$/g, '')).filter(Boolean);

/**
 * The option by which a curl call sends — a verb, a body, a form, a file, or a
 * file of options — or null for a plain GET. Short options are read the way
 * curl reads them: glued to their value (-XDELETE) or bundled (-sSXDELETE),
 * a bundle ending at the first option that takes a value.
 */
const CURL_SENDS = 'XdFTK';
const CURL_TAKES_VALUE = 'AbcCDeEHmoPQrtuUwxyYz';
function curlSends(args) {
  for (const w of words(args)) {
    if (/^--(?:request|data[\w-]*|form[\w-]*|upload-file|json|config)(?:=|$)/.test(w)) return w;
    if (!/^-[^-]/.test(w)) continue;
    for (const c of w.slice(1)) {
      if (CURL_SENDS.includes(c)) return w;
      if (CURL_TAKES_VALUE.includes(c)) break;
    }
  }
  return null;
}

/**
 * The option by which `gh api` writes — a verb other than GET (-X, --method,
 * glued or not), or fields or a body (-f, -F, --field, --raw-field, --input),
 * which make it POST — or null when it only reads.
 */
function ghApiWrites(args) {
  const ws = words(args);
  for (const [i, w] of ws.entries()) {
    const long = w.match(/^--method(?:=(.*))?$/);
    if (long) {
      const verb = long[1] ?? ws[i + 1] ?? '';
      if (verb.toUpperCase() !== 'GET') return long[1] === undefined ? `${w} ${verb}` : w;
      continue;
    }
    if (/^--(?:field|raw-field|input)(?:=|$)/.test(w)) return w;
    if (!/^-[^-]/.test(w)) continue;
    for (const [j, c] of [...w.slice(1)].entries()) {
      if (c === 'X') {
        const glued = w.slice(j + 2);
        const verb = glued || (ws[i + 1] ?? '');
        if (verb.toUpperCase() !== 'GET') return glued ? w : `${w} ${verb}`;
        break;
      }
      if (c === 'f' || c === 'F') return w;
      if ('Hpqt'.includes(c)) break;
    }
  }
  return null;
}

/** An `if:` expression without its optional `${{ }}`. */
const bare = (expr) => (expr ?? '').trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1').trim();

const hasLine = (block, re) => (block ?? []).some((l) => re.test(l));
const has = (lines, re) => lines.some((l) => re.test(strip(l)));

for (const file of files) {
  const name = basename(file);
  const raw = readFileSync(file, 'utf8').split('\n');
  const allowedNpx = CONFIG.npxAllowed[name] ?? [];
  let hasPermissions = false;
  let runIndent = -1; // >= 0 while inside a `run: |` block
  let holdsDeployToken = false;
  const npxOk = (text) => {
    const calls = text.match(/(^|[\s;|&(])npx\s+\S+/g) ?? [];
    return calls.every((c) => allowedNpx.includes(c.trim().replace(/^[;|&(]/, '').trim()));
  };
  raw.forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    const code = strip(line);
    if (runIndent >= 0) {
      const indent = indentOf(line);
      if (line.trim() === '' || indent > runIndent) {
        if (/\$\{\{\s*secrets\s*[.[]/i.test(line)) refused.push(`${at} a secret is pasted into a run: script (pass it through env:)`);
        if (!npxOk(code)) refused.push(`${at} npx in a run: script (use the lockfile's tool)`);
        return;
      }
      runIndent = -1;
    }
    if (/^permissions:/.test(line)) hasPermissions = true;
    if (/CLOUDFLARE_API_TOKEN/.test(code)) holdsDeployToken = true;
    const uses = code.match(/^\s*(?:-\s+)?uses:\s*(\S+)/);
    if (uses && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(uses[1])) {
      refused.push(`${at} action not pinned to a commit SHA: ${uses[1]}`);
    }
    const run = code.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (run) {
      const value = run[2].trim();
      if (/^[|>][-+]?$/.test(value)) {
        runIndent = run[1].length;
      } else {
        if (/\$\{\{\s*secrets\s*[.[]/i.test(value)) refused.push(`${at} a secret is pasted into a run: script (pass it through env:)`);
        if (!npxOk(value)) refused.push(`${at} npx in a run: script (use the lockfile's tool)`);
      }
    }
  });
  if (!hasPermissions) refused.push(`${file} has no top-level permissions: block`);

  const isService = CONFIG.services.includes(name);
  const isRewind = (CONFIG.rewinds ?? []).includes(name);
  const isPublish = CONFIG.publishes.includes(name);
  const isRollback = name === 'rollback.yml';
  const publishesApp = has(raw, /EXPO_TOKEN|actions\/deploy-pages@|pages deploy/);
  const on = topBlock(raw, 'on');
  const perms = topBlock(raw, 'permissions');
  const conc = topBlock(raw, 'concurrency');
  const jobs = jobsOf(raw);

  if ((holdsDeployToken || isService) && !isPublish && !isRollback) {
    const want = isRewind ? CONFIG.rewindGuard : CONFIG.guard;
    for (const job of jobs) {
      const why = guardNotFirst(job, want);
      if (why !== null) refused.push(`${file} job ${job.name} deploys but ${why}`);
      for (const w of pastARefusal(job, want)) refused.push(`${file} job ${job.name} deploys but ${w}`);
      if (setsDefaults(job.lines, 4)) refused.push(`${file} job ${job.name} deploys but sets defaults: (a default shell or folder would run the guard otherwise than as written)`);
      if (job.lines.some((l) => /^ {4}["']?container["']?\s*:/.test(l))) refused.push(`${file} job ${job.name} deploys but runs in a container: (its image, shell and env would run the guard otherwise than as written)`);
      const keys = indentOf(job.lines.find((l) => l.trim() !== '') ?? '');
      for (const r of envAboveGuard(job.lines, keys, 'its env:')) refused.push(`${file} job ${job.name} deploys but ${r}`);
    }
    if (setsDefaults(raw, 0)) refused.push(`${file} sets defaults: for the whole workflow (a default shell or folder would run the guard otherwise than as written)`);
    for (const r of envAboveGuard(raw, 0, "the workflow's env:")) refused.push(`${file} deploys but ${r}`);
  }
  // The rewind's guard skips the newest-run question: only the rewinds may ask it that way.
  if (CONFIG.rewindGuard && !isRewind) {
    raw.forEach((line, i) => {
      if (strip(line).includes(CONFIG.rewindGuard.replace(/^bash /, ''))) refused.push(`${file}:${i + 1} runs the guard with --rewind, which only the rewinds (${CONFIG.rewinds.join(', ')}) may do`);
    });
  }
  // ONE QUEUE PER SERVICE: its release, its rewind and the rollback of it share
  // one group, so no two act on it at once. GitHub keeps one waiting run per
  // group: a waiting run replaced by a newer one shows « cancelled » and is
  // started again (the runbooks say so).
  const queue = CONFIG.queues?.[name];
  if (queue !== undefined) {
    const group = conc?.map((l) => l.match(/^\s+group:\s*(\S.*?)\s*$/)?.[1]).find(Boolean) ?? null;
    if (group !== queue) refused.push(`${file} queues in « ${group ?? 'no group'} », not « ${queue} » (one queue per service: its release, its rewind and its rollback share it)`);
  }
  if (publishesApp && !isPublish && !isRollback && !isService) {
    refused.push(`${file} publishes an app but is not one of the app publishes this gate knows (${CONFIG.publishes.join(', ') || 'none'})`);
  }
  if (has(raw, /cancel-in-progress:\s*true/) && (isService || isRewind || isPublish || isRollback)) {
    refused.push(`${file} may cancel a release or publish in flight (cancel-in-progress: true)`);
  }

  if (isService) {
    for (const need of CONFIG.servicePermissions) {
      if (!hasLine(perms, new RegExp(`^\\s+${need}:\\s*read\\s*$`))) refused.push(`${file} is a service release without \`${need}: read\` (its guard reads ci through the job's own token)`);
    }
    if (CONFIG.requireEnvironment) {
      for (const job of jobs) {
        if (!hasLine(job.lines, /^ {4}environment:\s*production\s*$/)) refused.push(`${file} job ${job.name} releases a service without \`environment: production\``);
      }
    }
  }

  if (isPublish) {
    if (!hasLine(on, /^ {2}workflow_run:\s*$/) || !hasLine(on, /^\s+workflows:\s*\[\s*ci\s*\]\s*$/) || !hasLine(on, /^\s+types:\s*\[\s*completed\s*\]\s*$/) || !hasLine(on, /^\s+branches:\s*\[\s*main\s*\]\s*$/)) {
      refused.push(`${file} is an app publish not started by a finished ci run on main (on: workflow_run: workflows: [ci], types: [completed], branches: [main])`);
    }
    if (hasLine(on, /^ {2}push:/)) refused.push(`${file} is an app publish started by a push, before ci has finished`);
    if (!hasLine(perms, /^\s+actions:\s*read\s*$/)) refused.push(`${file} is an app publish without \`actions: read\` (its decision reads ci through the job's own token)`);
    // A workflow-level group is joined when the run is created, before any
    // job's if: is read: a run whose jobs all skip would still take the one
    // waiting place and cancel the waiting good publish. Job-level groups are
    // joined only by a job that runs.
    if (conc !== null) refused.push(`${file} is an app publish with a workflow-level concurrency: group (a run that skips would still take the one waiting place); put it on the publishing jobs`);
    const decideJob = jobs.find((j) => j.name === 'decide');
    const entry = decideJob ?? jobs[0];
    if (entry === undefined) refused.push(`${file} is an app publish with no job`);
    else {
      const gate = bare(jobKey(entry, 'if'));
      if (!/github\.event\.workflow_run\.conclusion\s*==\s*'success'/.test(gate)) refused.push(`${file} is an app publish whose job ${entry.name} if: does not require the ci run to have succeeded (github.event.workflow_run.conclusion == 'success')`);
      if (!/github\.event\.workflow_run\.event\s*==\s*'push'/.test(gate)) refused.push(`${file} is an app publish whose job ${entry.name} if: does not require main's own push run (github.event.workflow_run.event == 'push')`);
      if (!/github\.ref\s*==\s*'refs\/heads\/main'/.test(gate)) refused.push(`${file} is an app publish whose job ${entry.name} if: does not hold a dispatch to main (github.ref == 'refs/heads/main')`);
      const first = firstRunOf(entry);
      if (first !== 'bash scripts/publish-decision.sh') refused.push(`${file} is an app publish whose job ${entry.name} first run: step is not \`bash scripts/publish-decision.sh\` (found: ${first ?? 'none'})`);
    }
    const publishing = decideJob ? jobs.filter((j) => j !== decideJob) : jobs;
    if (decideJob && jobBlock(decideJob, 'concurrency') !== null) refused.push(`${file} job decide sits in a concurrency group (only the publishing jobs queue)`);
    const groups = new Map();
    for (const job of publishing) {
      const c = jobBlock(job, 'concurrency');
      if (c === null || !hasLine(c, /^\s+cancel-in-progress:\s*false\s*$/)) refused.push(`${file} job ${job.name} publishes without its own concurrency group that never cancels (job-level concurrency:, cancel-in-progress: false)`);
      const g = c?.map((l) => l.match(/^\s+group:\s*(\S.*)$/)?.[1].trim()).find(Boolean);
      if (g !== undefined) {
        if (groups.has(g)) refused.push(`${file} jobs ${groups.get(g)} and ${job.name} share the concurrency group ${g} (a later run's waiting job would cancel this run's waiting one)`);
        else groups.set(g, job.name);
      }
    }
    if (decideJob) {
      // Every job but decide needs decide and runs only on its yes: directly,
      // or with no if: of its own behind jobs that do (a skipped need skips it).
      const D = "needs.decide.outputs.publish == 'true'";
      const obeys = (job, seen) => {
        if (seen.includes(job.name)) return false;
        const needs = needsOf(job);
        const own = jobKey(job, 'if');
        if (own !== null) return bare(own) === D && needs.includes('decide');
        return needs.length > 0 && needs.every((n) => {
          const dep = jobs.find((j) => j.name === n);
          return dep !== undefined && dep !== decideJob && obeys(dep, [...seen, job.name]);
        });
      };
      for (const job of publishing) {
        if (!obeys(job, [])) refused.push(`${file} job ${job.name} does not sit behind the decision (needs: decide and if: ${D}, directly or through the jobs it needs)`);
      }
    } else {
      // From the first step that holds EXPO_TOKEN on, every step runs only on
      // the decision's yes: directly, or through the token check that itself
      // requires it.
      const D = "steps.decide.outputs.publish == 'true'";
      const T = "steps.token.outputs.present == 'true'";
      for (const job of publishing) {
        const steps = stepsOf(job);
        const tokenStep = steps.find((s) => stepKey(s, 'id') === 'token');
        const tokenObeys = tokenStep !== undefined && bare(stepKey(tokenStep, 'if')) === D;
        const from = steps.findIndex((s) => has(s, /secrets\.EXPO_TOKEN\b/));
        if (from < 0) { refused.push(`${file} job ${job.name} is an app publish with no step holding secrets.EXPO_TOKEN`); continue; }
        for (const s of steps.slice(from)) {
          const c = bare(stepKey(s, 'if'));
          if (c !== D && !(c === T && tokenObeys)) {
            const label = stepKey(s, 'name') ?? stepKey(s, 'uses') ?? s[0].trim();
            refused.push(`${file} job ${job.name} step « ${label} » runs without the decision (if: ${D}, or ${T} on a token check that itself requires it)`);
          }
        }
      }
    }
  }

  if (isRollback) {
    if (!hasLine(on, /^ {2}workflow_dispatch:/) || hasLine(on, /^ {2}(push|pull_request|schedule|workflow_run):/)) refused.push(`${file} is the rollback and must start only by a dispatch`);
    for (const job of jobs) {
      if (!hasLine(job.lines, /^ {4}if:\s*github\.ref\s*==\s*'refs\/heads\/main'\s*$/)) refused.push(`${file} job ${job.name} can roll back from a branch (if: github.ref == 'refs/heads/main')`);
      if (CONFIG.requireEnvironment && !hasLine(job.lines, /^ {4}environment:\s*production\s*$/)) refused.push(`${file} job ${job.name} rolls back without \`environment: production\``);
    }
    if (has(raw, /pnpm build|bundle:worker|wrangler(\s+\S+)*\s+deploy\b|pages deploy|eas update|esbuild/)) refused.push(`${file} is the rollback but builds or uploads code (it may only point a service back at a version Cloudflare holds)`);
    // It queues on the service it is given: the services it offers are exactly
    // the release queues, so it always waits with the release of what it touches.
    if (CONFIG.queues) {
      const releases = [...new Set(Object.values(CONFIG.queues).filter((q) => !q.startsWith('${{')))];
      const choices = serviceChoices(on ?? []);
      for (const c of choices.filter((x) => !releases.includes(x))) refused.push(`${file} is the rollback and offers « ${c} », which no release queues in (the release queues: ${releases.join(', ')})`);
      for (const q of releases.filter((x) => !choices.includes(x))) refused.push(`${file} is the rollback and does not offer « ${q} », a release queue (its service choices are the release queues)`);
    }
    // WHAT IT MAY DO, listed for the actions, pnpm, wrangler, cf, curl and gh:
    // for those, anything not on the list is refused.
    // ITS LIMIT: it judges only those, as written. Another program that can
    // reach the network (wget, node, python), and a verb assembled at run time
    // (eval, a variable holding it), are beyond it.
    const allow = CONFIG.rollbackAllows;
    if (allow) {
      for (const job of jobs) {
        for (const st of stepsOf(job)) {
          const uses = stepKey(st, 'uses');
          if (uses !== null) {
            const action = uses.split('@')[0];
            if (!allow.uses.includes(action)) refused.push(`${file} is the rollback and uses an action this gate does not list (${action}); it may use only ${allow.uses.join(', ')}`);
          }
          const script = runScriptOf(st);
          const vars = new Map();
          for (const l of script) {
            const a = l.match(/^\s*([A-Za-z_]\w*)="?([^"\s]*)"?\s*$/);
            if (a) vars.set(a[1], a[2]);
          }
          let inCf = -1; // the indent of `cf() {` while inside its body
          for (const l of script) {
            if (inCf >= 0) {
              if (/^\s*\}\s*$/.test(l) && indentOf(l) === inCf) inCf = -1;
              continue; // cf's own curl is how cf calls; what cf may call is read at each call
            }
            if (/^\s*cf\(\)\s*\{\s*$/.test(l)) { inCf = indentOf(l); continue; }
            for (const m of l.matchAll(/(?:^|[\s;|&(])pnpm\s+([^\s;|&)]+)(?:\s+([^\s;|&)]+))?/g)) {
              const cmd = [m[1], m[2]].filter(Boolean).join(' ');
              if (!allow.pnpm.some((ok) => cmd === ok)) refused.push(`${file} is the rollback and runs pnpm ${cmd} (only ${allow.pnpm.join(', ')})`);
            }
            for (const m of l.matchAll(/(?:^|[\s;|&("'/])wrangler["']?((?:\s+[a-z][a-z-]*){1,3})/g)) {
              const words = m[1].trim().split(/\s+/);
              const sub = [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((w) => allow.wrangler.includes(w));
              if (sub === undefined) refused.push(`${file} is the rollback and runs wrangler ${words.join(' ')} (only ${allow.wrangler.join(', ')})`);
            }
            for (const m of l.matchAll(/(?:^|[\s;|&($])cf\s+(\S+)\s+("[^"]*"|'[^']*'|\S+)/g)) {
              const method = m[1];
              let path = m[2].replace(/^["']|["']$/g, '');
              const lead = path.match(/^\$\{?([A-Za-z_]\w*)\}?/);
              if (lead && vars.has(lead[1])) path = vars.get(lead[1]) + path.slice(lead[0].length);
              const ok = method === 'GET' || (method === 'POST' && allow.cfPost.some((re) => new RegExp(re).test(path)));
              if (!ok) refused.push(`${file} is the rollback and calls Cloudflare with ${method} ${path} (only GET, or POST to a Worker's deployments or a page's rollback)`);
            }
            for (const m of l.matchAll(/(?:^|[\s;|&($`])curl\s([^|;&)]*)/g)) {
              const opt = curlSends(m[1]);
              if (opt !== null) refused.push(`${file} is the rollback and sends with curl outside cf (${opt}): only a plain GET`);
            }
            for (const m of l.matchAll(/(?:^|[\s;|&($`])gh\s+([^|;&)]*)/g)) {
              const [sub, ...rest] = m[1].trim().split(/\s+/);
              if (sub !== 'api') refused.push(`${file} is the rollback and runs gh ${sub} (only gh api, reading)`);
              else {
                const opt = ghApiWrites(rest);
                if (opt !== null) refused.push(`${file} is the rollback and writes through gh api (${opt}): it may only read`);
              }
            }
          }
        }
      }
    }
  }

  if (CONFIG.keyWrite && name === CONFIG.keyWrite.file) {
    const { secret, input } = CONFIG.keyWrite;
    const onText = (on ?? []).join('\n');
    if (!new RegExp(`\\n\\s+${input}:\\s*\\n(\\s+[^\\n]*\\n){0,6}?\\s+type:\\s*boolean`).test(`${onText}\n`) || !new RegExp(`\\n\\s+${input}:\\s*\\n(\\s+[^\\n]*\\n){0,6}?\\s+default:\\s*false`).test(`${onText}\n`)) {
      refused.push(`${file} has no dispatch input ${input} (boolean, default false) for the step that writes ${secret}`);
    }
    const guardIf = new RegExp(`^\\s+if:\\s*(\\$\\{\\{\\s*)?inputs\\.${input}(\\s*==\\s*true)?(\\s*\\}\\})?\\s*$`);
    for (const job of jobs) {
      for (const step of stepsOf(job)) {
        if (has(step, new RegExp(`secret put ${secret}\\b`)) && !step.some((l) => guardIf.test(strip(l)))) {
          refused.push(`${file} writes ${secret} onto the live Worker without the dispatcher asking for it (if: inputs.${input})`);
        }
      }
    }
  }

  if (name === 'ci.yml' && CONFIG.ciSchedule) {
    if (!hasLine(on, /^ {2}schedule:\s*$/) || !hasLine(on, /^\s+- cron:\s*'[^']+'/)) refused.push(`${file} runs the board only when someone pushes (no daily schedule:)`);
    else if (!hasLine(on, /^\s+- cron:\s*'0 5,11,17 \* \* \*'\s*$/)) refused.push(`${file} does not run the board at 05:00, 11:00 and 17:00 UTC (want cron '0 5,11,17 * * *')`);
  }
  if (CONFIG.watch && name === CONFIG.watch) {
    if (!hasLine(on, /^\s+- cron:\s*'30 5,11,17 \* \* \*'\s*$/)) refused.push(`${file} does not watch half an hour after each board run (want cron '30 5,11,17 * * *')`);
    const ages = jobs.flatMap((job) => stepsOf(job)).filter((step) => has(step, /^\s*(?:-\s+)?run:\s*bash scripts\/watch-age\.sh /));
    if (ages.length === 0) refused.push(`${file} never prints how long ago the board and this watch last passed (bash scripts/watch-age.sh)`);
  }

  // 11. KEYS STAY IN THEIR BOX.
  const ev = evaluated(raw);
  if (CONFIG.keyBoxes) {
    const boxes = CONFIG.keyBoxes;
    const allows = (list, s) => list.some((n) => n === '*' || n === s || (n.endsWith('*') && s.startsWith(n.slice(0, -1))));
    const handedOver = new Set();
    const handOver = (line) => {
      if (handedOver.has(line)) return;
      handedOver.add(line);
      refused.push(`${file}:${line} hands keys over without naming them (toJSON(secrets), secrets[…] or secrets: inherit)`);
    };
    /** The keys a span names; a span that hands keys over unnamed is refused. */
    const namedIn = (from, to) => {
      const names = new Set();
      for (const { body, line } of expressionsOf(ev, from, to)) {
        const k = keysIn(body);
        if (k.unnamed) handOver(line);
        k.names.forEach((n) => names.add(n));
      }
      for (let i = from; i < to; i++) {
        if (/^\s*secrets:\s*["']?inherit["']?\s*$/i.test(ev[i].text)) handOver(i + 1);
      }
      return [...names];
    };
    // An anchor or alias copies a block this gate would then read in one place only.
    const anchorAt = ev.findIndex((l) => !l.inBlock && (/^\s*(?:-\s+)?(?:[^\s#'"][^#]*?:\s+)?[&*][A-Za-z0-9_-]+/.test(l.text) || /^\s*(?:-\s+)?<<\s*:/.test(l.text)));
    if (anchorAt >= 0) refused.push(`${file}:${anchorAt + 1} uses a YAML anchor or alias (write the block out where it is used)`);
    const jobsAt = raw.findIndex((l) => /^jobs:/.test(l));
    let jobsEnd = raw.length;
    if (jobsAt >= 0) {
      for (let i = jobsAt + 1; i < raw.length; i++) {
        if (raw[i].trim() !== '' && indentOf(raw[i]) === 0 && !raw[i].startsWith('#')) { jobsEnd = i; break; }
      }
    }
    // The jobs block, read the one way this gate reads it: each job id bare, at two spaces.
    const starts = [];
    if (jobsAt >= 0) {
      if (ev[jobsAt].text.trim() !== 'jobs:') refused.push(`${file}:${jobsAt + 1} writes jobs: in a form this gate cannot read (each job on its own line under it)`);
      for (let i = jobsAt + 1; i < jobsEnd; i++) {
        if (ev[i].inBlock || ev[i].text.trim() === '') continue;
        const ind = indentOf(ev[i].text);
        const id = ev[i].text.match(/^ {2}([\w-]+):\s*$/);
        if (id) { starts.push({ name: id[1], at: i }); continue; }
        if (ind <= 2 || starts.length === 0) {
          refused.push(`${file}:${i + 1} writes a job this gate cannot read (a job id bare and at two spaces, its keys deeper)`);
          break;
        }
      }
    }
    const outside = jobsAt < 0 ? namedIn(0, raw.length) : [...namedIn(0, jobsAt), ...namedIn(jobsEnd, raw.length)];
    for (const s of new Set(outside)) {
      if (!allows(boxes.none, s)) refused.push(`${file} reads ${s} outside any job's environment (there only ${boxes.none.join(', ')})`);
    }
    starts.forEach(({ name: jobName, at }, n) => {
      const job = jobs.find((j) => j.name === jobName);
      let env = job === undefined ? null : jobKey(job, 'environment');
      if (env === '') env = jobBlock(job, 'environment')?.slice(1).map((l) => l.match(/^\s+name:\s*(\S+)\s*$/)?.[1]).find(Boolean) ?? '';
      if (env !== null) env = env.replace(/^['"]|['"]$/g, '');
      const own = env === null ? [] : Object.hasOwn(boxes, env) && env !== 'none' ? boxes[env] : null;
      if (own === null) { refused.push(`${file} job ${jobName} runs in an environment this gate does not name (${env}); name it in keyBoxes with the keys it holds`); return; }
      const box = [...boxes.none, ...own];
      for (const s of namedIn(at + 1, starts[n + 1]?.at ?? jobsEnd)) {
        if (!allows(box, s)) refused.push(`${file} job ${jobName} reads ${s} ${env === null ? 'with no environment' : `in the « ${env} » environment`}, which does not hold it`);
      }
    });
  }

  // PUBLIC BUILDS: whatever the build step reads ends up in a page or an app
  // anyone can open. The file reads only the keys its list names, and the step
  // that builds (expo export, eas update) only its public names (and the Expo
  // token that publishes).
  const publicKeys = CONFIG.publicBuilds?.[name];
  if (publicKeys !== undefined) {
    const read = new Set();
    for (const { body } of expressionsOf(ev, 0, raw.length)) keysIn(body).names.forEach((n) => read.add(n));
    for (const k of read) {
      if (!publicKeys.includes(k)) refused.push(`${file} is a public build and reads ${k}, which its list does not hold (${publicKeys.join(', ')})`);
    }
    for (const job of jobs) {
      for (const st of stepsOf(job)) {
        if (!runScriptOf(st).some((l) => /\bexpo\s+export\b|\beas\s+update\b/.test(l))) continue;
        const label = stepKey(st, 'name') ?? st[0].trim();
        const names = new Set();
        for (const m of st.join('\n').matchAll(/\$\{\{([\s\S]*?)\}\}/g)) keysIn(m[1]).names.forEach((n) => names.add(n));
        for (const k of names) {
          if (!((k.startsWith('EXPO_PUBLIC_') || k === 'EXPO_TOKEN') && publicKeys.includes(k))) refused.push(`${file} step « ${label} » builds the public bundle and reads ${k} (a build step reads only its public names${publicKeys.includes('EXPO_TOKEN') ? ' and EXPO_TOKEN' : ''})`);
        }
      }
    }
  }

  // 12. Page and identity rights belong to the one job that uploads.
  if (hasLine(perms, /^\s+(pages|id-token):\s*write\s*$/) || /\b(pages|id-token)\s*:\s*write\b/.test(perms?.[0] ?? '')) refused.push(`${file} grants pages: write or id-token: write in its top-level permissions (give them to the one job that uploads)`);
  if (/^permissions:\s*write-all\s*$/.test(perms?.[0] ?? '')) refused.push(`${file} grants write-all in its top-level permissions (name each right, in the job that needs it)`);

  // 13. A hidden dispatch input never passes through ${{ }}: not by name,
  // not by index, and — where the file declares it — not inside the whole
  // `inputs`, `github.event` or `github` handed to a function.
  for (const input of CONFIG.hiddenInputs ?? []) {
    const declares = hasLine(on, new RegExp(`^\\s+${input}:\\s*$`));
    const byName = new RegExp(`\\b(?:inputs|github\\s*\\.\\s*event\\s*\\.\\s*inputs)\\s*(?:\\.\\s*${input}\\b|\\[\\s*['"]${input}['"]\\s*\\])`, 'i');
    const whole = [/\binputs\s*\[/i, /\binputs\b(?!\s*\.)/i, /\bgithub\s*\.\s*event\s*\.\s*inputs\b(?!\s*\.)/i, /\bgithub\s*\.\s*event\b(?!\s*\.)/i, /\bgithub\b(?!\s*\.)/i];
    const seen = new Set();
    for (const { body, line } of expressionsOf(ev, 0, raw.length)) {
      if (seen.has(line)) continue;
      if (byName.test(body) || (declares && whole.some((re) => re.test(body)))) {
        seen.add(line);
        refused.push(`${file}:${line} writes the dispatch input ${input} inside \${{ }} (the runner prints it in the log); read it from the event file and mask it`);
      }
    }
  }
}

if (repoMode) {
  const named = [...CONFIG.services, ...CONFIG.publishes, 'rollback.yml', ...(CONFIG.ciSchedule ? ['ci.yml'] : []), ...(CONFIG.watch ? [CONFIG.watch] : []), ...(CONFIG.keyWrite ? [CONFIG.keyWrite.file] : [])];
  for (const n of new Set(named)) {
    if (!existsSync(join(dir, n))) refused.push(`${join(dir, n)} is missing (this gate names it)`);
  }
}

const exact = /^\d+\.\d+\.\d+$/;
const wranglers = new Set();
{
  for (const [manifest, pkgName] of CONFIG.pins) {
    let spec;
    try {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      spec = pkg.devDependencies?.[pkgName] ?? pkg.dependencies?.[pkgName];
    } catch (err) {
      console.error(`deploy-chain-locked ERROR — cannot read ${manifest}: ${String(err)}`);
      process.exit(2);
    }
    if (spec === undefined) refused.push(`${manifest} does not pin ${pkgName} (the workflows call it from the lockfile)`);
    else if (!exact.test(spec)) refused.push(`${manifest} pins ${pkgName} to a range (${spec}), not one exact version`);
    if (pkgName === 'wrangler' && spec !== undefined) wranglers.add(spec);
  }
  if (wranglers.size > 1) refused.push(`wrangler is pinned to ${wranglers.size} different versions: ${[...wranglers].join(', ')}`);
}

if (refused.length > 0) {
  console.error(`deploy-chain-locked FAILED — ${refused.length} violation(s):`);
  for (const r of refused) console.error(`  - ${r}`);
  process.exit(1);
}
console.log(`deploy-chain-locked OK — ${files.length} workflow(s): actions SHA-pinned, no npx beyond the named exact one, permissions declared, no secret in a script, every service release starts with its guard, every app publish follows a green ci on main, obeys its decision and never cancels, the rollback only rolls back, every key read inside its environment${CONFIG.keyWrite ? ', the delivery key is written only when asked' : ''}${CONFIG.ciSchedule ? ', the board runs three times a day' : ''}${CONFIG.watch ? ', the live watch follows each board and prints the age of the last passes' : ''}${wranglers.size ? `; wrangler ${[...wranglers][0]} pinned exactly` : ''}`);
