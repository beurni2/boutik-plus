// THE ROLLBACK RUN — its floors, its stamp, and its one step, read as text and
// driven under bash. Runs with `node --test` (no dependency), beside the
// shared decision's own table (decide.test.mjs).
//
// What it pins:
//   1. scripts/rollback/decide.mjs and its test are the shared files, byte for
//      byte (the same two files in Séra, Boutik+ and Shop+);
//   2. each service's floor in docs/runbooks/rollback-floors.json is the one
//      the founder approved, and every floor is a real commit;
//   3. every Worker code upload in the release workflows carries the release
//      stamp the decision reads (« <sha> <workflow> <run> »);
//   4. rollback.yml decides before it switches anything, passes force only
//      when the dispatcher ticked keys_go_back, never calls the deploy tool's
//      own rollback, and never prints a raw answer;
//   5. after a forced switch it names each key that went back (names only,
//      from the two versions) with the way today's value comes back;
//   6. a Pages site's live release is the project's canonical one, never
//      merely its newest production release.
//
// The step that switches is RUN, not only read: its own script, cut out of
// the file, under the real bash, node and git (a local history made here).
// Only what would reach Cloudflare is stood in for, each stand-in bounded:
//   · `pnpm` — the deploy tool's three reads (versions list, versions view,
//     deployments list), printing the JSON layout wrangler 4.130.0 prints for
//     `--json` (versions oldest first, each with metadata and annotations;
//     deployments with their versions and percentages). Anything else it is
//     asked is journalled NOT EXPECTED and fails.
//   · `curl` — the API and the live page. It answers by method and address
//     from a list per address (the n-th call gets the n-th answer, then the
//     last again), writes one journal line per call (address, whether the
//     key header came, the body), and models nothing else.
//   · `sleep` — returns at once.
// Every answer carries the marker MARQUE-BRUTE (an account name, an author,
// an error text): a run that printed a raw answer prints the marker.

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../../', import.meta.url));
const lire = (f) => readFileSync(join(RACINE, f), 'utf8');
const sha256 = (octets) => createHash('sha256').update(octets).digest('hex');

/* ─────────────────────────────── 1. the shared decision ─────────────────────────────── */

const PARTAGES = {
  'scripts/rollback/decide.mjs': 'd02d89f6c90822b26ec97db103aac9f268a2630c2610dc446f18bc3b7bc32758',
  'scripts/rollback/decide.test.mjs': 'b374ea35e122f0b6f033dd15604cc8910ffeac26263a16366ab857b77be970a7',
};

test('the decision and its table are the shared files, byte for byte', () => {
  for (const [fichier, attendu] of Object.entries(PARTAGES)) {
    assert.equal(sha256(readFileSync(join(RACINE, fichier))), attendu, fichier);
  }
});

/* ─────────────────────────────── 2. the floors ─────────────────────────────── */

const FLOORS = 'docs/runbooks/rollback-floors.json';
const lesFloors = () => JSON.parse(lire(FLOORS));

/** What the founder approved, each floor by his own card. The media floor is the commit that closes its public address. */
const APPROUVES = {
  'offer-service': { kind: 'worker', sha: 'e3f3c3b7e0d15ffd0036eac6512f9562e1f31eff', label: 'offer-deploy, the release that can stop a category' },
  'media-service': { kind: 'worker', sha: 'e19640fbeb3341d47daca9627086f69ec6e200ef', label: 'media-deploy, the release that closes the public address' },
  'boutik-plus-web': { kind: 'pages', sha: '5f987ed66891a17d4804ed5e64726d93a7bea0a2', label: 'web-deploy 106' },
  'boutik-plus-fournisseur': { kind: 'pages', sha: '5f987ed66891a17d4804ed5e64726d93a7bea0a2', label: 'fournisseur-web-deploy 34' },
};
const OFFRE_CONNUES = [
  { id: 'a99003e5-ea59-4769-ac11-e792f2835c5f', sha: 'e3d95cdf61dc43dab3bac3b903104b8b80ebf9d8', label: 'offer-deploy 62' },
  { id: '83f34633-e0f1-46ed-9899-b9d7ba63ab46', sha: '07df961597d616653c39a9445cf1f866f8536f5f', label: 'offer-deploy 63' },
  { id: '1868e475-52bf-4f03-a2d2-bae056858d82', sha: '515eeb592de80eea77e6692cf7d48e854ead6d2e', label: 'offer-deploy 64' },
  { id: 'cc6fbe28-19b6-4d3a-8d84-db39f1adbbdf', sha: 'dd69a3dc7bcde3ebe9c50aa8e70876aa2cf424f8', label: 'offer-deploy 65' },
  { id: '28148e98-01cf-4b4b-a696-ba8e22d7a11b', sha: 'a089dd645006ca676f8f71d92717d493b3f0c3c9', label: 'offer-deploy 66' },
  { id: 'b5828318-0b1b-4b96-8c52-6578275b45e9', sha: '5f987ed66891a17d4804ed5e64726d93a7bea0a2', label: 'offer-deploy 67' },
];

describe('the floors file', () => {
  test('names exactly the four services, each with its kind, its floor and its reason in one sentence', () => {
    const f = lesFloors();
    assert.equal(f.version, 1);
    assert.deepEqual(Object.keys(f.services).sort(), Object.keys(APPROUVES).sort());
    for (const [service, a] of Object.entries(APPROUVES)) {
      const s = f.services[service];
      assert.equal(s.kind, a.kind, service);
      assert.equal(typeof s.floor.why, 'string', service);
      assert.ok(s.floor.why.trim().length > 0, `${service}: a floor with no reason`);
      assert.ok(Array.isArray(s.known), service);
    }
  });

  test('each floor written so far is the one the founder approved', () => {
    const f = lesFloors();
    for (const [service, a] of Object.entries(APPROUVES)) {
      if (a.sha === undefined) continue;
      assert.deepEqual({ sha: f.services[service].floor.sha, label: f.services[service].floor.label }, { sha: a.sha, label: a.label }, service);
    }
  });

  test('the offer releases deployed before the stamp are known by their version ids; no other service lists any', () => {
    const f = lesFloors();
    assert.deepEqual(f.services['offer-service'].known, OFFRE_CONNUES);
    for (const service of ['media-service', 'boutik-plus-web', 'boutik-plus-fournisseur']) assert.deepEqual(f.services[service].known, [], service);
  });

  // A floor that is not a commit lets no release of that service be chosen.
  test('every floor is a real commit, never a placeholder', () => {
    const f = lesFloors();
    for (const [service, s] of Object.entries(f.services)) {
      assert.match(s.floor.sha, /^[0-9a-f]{40}$/, `${service}: the floor is not a commit yet (${s.floor.sha})`);
    }
  });

  test('the run offers exactly the services that have a floor', () => {
    assert.deepEqual(optionsDuService().sort(), Object.keys(lesFloors().services).sort());
  });
});

/* ─────────────────────────────── 3. the stamp ─────────────────────────────── */

const sansCommentaire = (l) => l.replace(/(^|\s)#.*$/, '');
const TELEVERSEMENTS = { 'offer-deploy.yml': 2, 'media-deploy.yml': 1 };

describe('every Worker code upload carries the release stamp', () => {
  test('each upload line of the two Worker releases passes --message "<sha> <workflow> <run>"', () => {
    for (const [fichier, combien] of Object.entries(TELEVERSEMENTS)) {
      const wf = fichier.replace(/\.yml$/, '');
      const lignes = lire(`.github/workflows/${fichier}`).split('\n').map(sansCommentaire).filter((l) => /\bwrangler\s+deploy\b/.test(l));
      assert.equal(lignes.length, combien, `${fichier}: the upload lines`);
      for (const l of lignes) {
        assert.ok(l.includes(`--message "\${{ github.sha }} ${wf} \${{ github.run_number }}"`), `${fichier}: an upload without the stamp: ${l.trim()}`);
      }
    }
  });

  test('no other workflow uploads Worker code', () => {
    const dossier = join(RACINE, '.github/workflows');
    for (const fichier of execFileSync('ls', [dossier], { encoding: 'utf8' }).split('\n').filter((n) => n.endsWith('.yml'))) {
      if (fichier in TELEVERSEMENTS) continue;
      const lignes = readFileSync(join(dossier, fichier), 'utf8').split('\n').map(sansCommentaire);
      assert.deepEqual(lignes.filter((l) => /\bwrangler\s+deploy\b/.test(l)), [], fichier);
    }
  });
});

/* ─────────────────────────────── 4. rollback.yml, read ─────────────────────────────── */

const ROLLBACK = '.github/workflows/rollback.yml';
const retrait = (l) => l.search(/\S/);

function blocDuHaut(ls, cle) {
  const debut = ls.findIndex((l) => new RegExp(`^${cle}:`).test(l));
  if (debut < 0) return null;
  const out = [ls[debut]];
  for (const l of ls.slice(debut + 1)) {
    if (l.trim() !== '' && retrait(l) === 0 && !l.startsWith('#')) break;
    out.push(l);
  }
  return out;
}
function taches(ls) {
  const out = [];
  for (const l of (blocDuHaut(ls, 'jobs') ?? []).slice(1)) {
    const m = l.match(/^ {2}([\w-]+):\s*$/);
    if (m) out.push({ nom: m[1], lignes: [] });
    else if (out.length > 0) out[out.length - 1].lignes.push(l);
  }
  return out;
}
function etapes(t) {
  const at = t.lignes.findIndex((l) => /^\s+steps:\s*$/.test(l));
  if (at < 0) return [];
  const out = [];
  let item = -1;
  for (const l of t.lignes.slice(at + 1)) {
    if (l.trim() === '') { if (out.length) out[out.length - 1].push(l); continue; }
    const ind = retrait(l);
    if (item < 0 && /^\s*- /.test(l)) item = ind;
    if (ind < item) break;
    if (ind === item && /^\s*- /.test(l)) out.push([l]);
    else if (out.length) out[out.length - 1].push(l);
  }
  return out;
}
function cleDe(pas, cle) {
  const item = retrait(pas[0]);
  const premier = pas[0].match(new RegExp(`^\\s*-\\s+${cle}:\\s*(.*)$`));
  if (premier) return sansCommentaire(premier[1]).trim();
  for (const l of pas.slice(1)) {
    if (retrait(l) !== item + 2) continue;
    const m = l.match(new RegExp(`^\\s*${cle}:\\s*(.*)$`));
    if (m) return sansCommentaire(m[1]).trim();
  }
  return null;
}
function scriptDe(pas) {
  const i = pas.findIndex((l) => /^\s*(?:-\s+)?run:/.test(l));
  if (i < 0) return '';
  const v = pas[i].replace(/^\s*(?:-\s+)?run:\s*/, '').trim();
  if (!/^[|>][-+]?$/.test(v)) return v;
  const cle = retrait(pas[i].replace(/^(\s*)-\s+/, '$1  '));
  const bloc = [];
  for (const l of pas.slice(i + 1)) {
    if (l.trim() !== '' && retrait(l) <= cle) break;
    bloc.push(l);
  }
  const marge = Math.min(...bloc.filter((l) => l.trim() !== '').map(retrait));
  return bloc.map((l) => l.slice(marge)).join('\n');
}
/** Every step of the one job, in order: its name, its condition, its script ('' for an action). */
function lesPas() {
  const ts = taches(lire(ROLLBACK).split('\n'));
  return etapes(ts[0]).map((p) => ({ nom: cleDe(p, 'name') ?? cleDe(p, 'uses'), si: cleDe(p, 'if'), script: scriptDe(p) }));
}
/** The step that switches: `id: rollback` in the one job. */
function etapeDuRetour() {
  const ts = taches(lire(ROLLBACK).split('\n'));
  assert.deepEqual(ts.map((t) => t.nom), ['rollback']);
  const pas = etapes(ts[0]).find((p) => cleDe(p, 'id') === 'rollback');
  assert.ok(pas !== undefined, 'a step with id: rollback');
  return scriptDe(pas);
}
function entree(nom) {
  const on = (blocDuHaut(lire(ROLLBACK).split('\n'), 'on') ?? []).map(sansCommentaire);
  const at = on.findIndex((l) => new RegExp(`^ {6}${nom}:\\s*$`).test(l));
  if (at < 0) return null;
  const out = [];
  for (const l of on.slice(at + 1)) {
    if (l.trim() === '') continue;
    if (retrait(l) <= 6) break;
    out.push(l);
  }
  return out;
}
function optionsDuService() {
  const ls = entree('service') ?? [];
  const at = ls.findIndex((l) => /^ {8}options:\s*$/.test(l));
  return at < 0 ? [] : ls.slice(at + 1).map((l) => l.match(/^ {10}-\s+(\S+)\s*$/)?.[1]).filter((x) => x !== undefined);
}
const lignesUtiles = (script) => script.split('\n').map(sansCommentaire);

describe('rollback.yml, read as text', () => {
  test('keys_go_back is a tick, unticked by default, asked in plain words', () => {
    const ls = entree('keys_go_back');
    assert.ok(ls !== null, 'a keys_go_back input');
    const texte = ls.join('\n');
    assert.match(texte, /^ {8}type:\s*boolean\s*$/m);
    assert.match(texte, /^ {8}default:\s*false\s*$/m);
    assert.match(texte, /Tick only if you accept that the keys go back to what that version had/);
  });

  test('it never calls the deploy tool\'s own rollback', () => {
    for (const l of lire(ROLLBACK).split('\n').map(sansCommentaire)) assert.doesNotMatch(l, /wrangler\s+rollback\b/, l.trim());
  });

  test('it decides before it sends anything that changes the service', () => {
    const ls = lignesUtiles(etapeDuRetour());
    const decide = ls.findIndex((l) => /scripts\/rollback\/decide\.mjs decide\b/.test(l));
    const post = ls.findIndex((l) => /\bPOST\b/.test(l));
    assert.ok(decide >= 0, 'the step runs the decision');
    assert.ok(post >= 0, 'the step switches through the API');
    assert.ok(decide < post, 'the first POST comes before the decision');
  });

  test('force is sent in one place only, behind the keys_go_back tick', () => {
    const ls = lignesUtiles(lire(ROLLBACK));
    const ou = ls.flatMap((l, i) => (/force=true/.test(l) ? [i] : []));
    assert.equal(ou.length, 1, 'force=true appears once');
    const garde = ls.slice(0, ou[0]).map((l, i) => [l, i]).filter(([l]) => /KEYS_GO_BACK/.test(l)).at(-1);
    assert.ok(garde !== undefined, 'no keys_go_back test before the forced call');
    assert.match(garde[0], /^\s*if \[ "\$KEYS_GO_BACK" != "true" \]; then\s*$/);
    assert.ok(ls.slice(garde[1], ou[0]).some((l) => /^\s*exit 1\s*$/.test(l)), 'the unticked branch does not stop before the forced call');
  });

  test('the step never pipes an answer it read to the log (no cat, tee or jq)', () => {
    for (const l of lignesUtiles(etapeDuRetour())) assert.doesNotMatch(l, /(^|[\s|;(])(cat|tee|jq)\s/, l.trim());
  });
});

/* ─────────────────────────────── 5. rollback.yml, run ─────────────────────────────── */

const JETON = 'jeton-du-banc-de-retour';
const MARQUE = 'MARQUE-BRUTE';
const API = 'https://api.cloudflare.com/client/v4';
const OFFRE = 'https://offer.exemple';
const RUN = '4242';

const FAUX_CURL = `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
let methode = 'GET', sortie = null, format = null, corps = null, adresse = null;
const entetes = [];
for (let i = 0; i < a.length; i += 1) {
  if (a[i] === '-X') methode = a[++i];
  else if (a[i] === '-o') sortie = a[++i];
  else if (a[i] === '-w') format = a[++i];
  else if (a[i] === '-m') i += 1;
  else if (a[i] === '-H') { const h = a[++i]; entetes.push(h === '@-' ? fs.readFileSync(0, 'utf8').trim() : h); }
  else if (a[i] === '--data-binary') corps = fs.readFileSync(a[++i].replace(/^@/, ''), 'utf8');
  else if (!a[i].startsWith('-')) adresse = a[i];
}
const cle = methode + ' ' + adresse;
const ligne = { curl: cle, cle: entetes.includes('Authorization: Bearer ' + process.env.FAUX_JETON), entete: entetes.some((h) => /^authorization:/i.test(h)) };
if (corps !== null) { try { ligne.corps = JSON.parse(corps); } catch { ligne.corps = corps; } }
const scene = JSON.parse(fs.readFileSync(process.env.FAUX_SCENE, 'utf8'));
const reponses = scene.curl[cle];
if (reponses === undefined) { ligne.inattendu = true; fs.appendFileSync(process.env.FAUX_JOURNAL, JSON.stringify(ligne) + '\\n'); process.exit(7); }
fs.appendFileSync(process.env.FAUX_JOURNAL, JSON.stringify(ligne) + '\\n');
const compteur = process.env.FAUX_JOURNAL + '.' + Buffer.from(cle).toString('hex');
const n = (fs.existsSync(compteur) ? Number(fs.readFileSync(compteur, 'utf8')) : 0) + 1;
fs.writeFileSync(compteur, String(n));
const [code, body] = reponses[Math.min(n, reponses.length) - 1];
if (code === 'perdu') { process.stdout.write('000'); process.exit(28); }
if (sortie !== null) fs.writeFileSync(sortie, typeof body === 'string' ? body : JSON.stringify(body));
if (format !== null) process.stdout.write(String(code));
`;

const FAUX_PNPM = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const dit = process.argv.slice(2).join(' ');
const ligne = { pnpm: dit, ici: path.relative(process.env.FAUX_RACINE, process.cwd()) };
const scene = JSON.parse(fs.readFileSync(process.env.FAUX_SCENE, 'utf8'));
const vue = /^exec wrangler versions view (\\S+) --json$/.exec(dit);
// The install step, only in a scene that drives the whole job.
if (dit === 'install --frozen-lockfile' && scene.installe === true) { fs.appendFileSync(process.env.FAUX_JOURNAL, JSON.stringify(ligne) + '\\n'); process.exit(0); }
let sortie;
if (dit === 'exec wrangler versions list --json') sortie = scene.versions;
else if (dit === 'exec wrangler deployments list --json') sortie = scene.deployments;
else if (vue !== null && scene.vues[vue[1]] !== undefined) sortie = scene.vues[vue[1]];
if (sortie === undefined) { ligne.inattendu = true; fs.appendFileSync(process.env.FAUX_JOURNAL, JSON.stringify(ligne) + '\\n'); process.exit(1); }
fs.appendFileSync(process.env.FAUX_JOURNAL, JSON.stringify(ligne) + '\\n');
process.stdout.write(JSON.stringify(sortie, null, 2) + '\\n');
`;

/** A local history: c1 → c2 → c3 → c4 on main, x9 on a side branch from c2. */
function histoire(depot) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Banc', '-c', 'user.email=banc@exemple.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: depot, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (nom) => {
    writeFileSync(join(depot, 'histoire.txt'), `${nom}\n`);
    git('add', 'histoire.txt');
    git('commit', '-q', '-m', nom);
    return git('rev-parse', 'HEAD');
  };
  const c1 = commit('c1');
  const c2 = commit('c2');
  git('checkout', '-q', '-b', 'cote');
  const x9 = commit('x9');
  git('checkout', '-q', 'main');
  const c3 = commit('c3');
  const c4 = commit('c4');
  return { c1, c2, c3, c4, x9 };
}

let banc;
/** The bench repository: the history, the shared decision, a floors file naming the bench's commits. */
function leBanc() {
  if (banc !== undefined) return banc;
  const depot = mkdtempSync(join(tmpdir(), 'rollback-banc-'));
  banc = { depot };
  const s = histoire(depot);
  mkdirSync(join(depot, 'scripts/rollback'), { recursive: true });
  copyFileSync(join(RACINE, 'scripts/rollback/decide.mjs'), join(depot, 'scripts/rollback/decide.mjs'));
  mkdirSync(join(depot, 'docs/runbooks'), { recursive: true });
  writeFileSync(join(depot, FLOORS), JSON.stringify({
    version: 1,
    services: {
      'offer-service': { kind: 'worker', floor: { sha: s.c2, label: 'offer-deploy 62', why: 'bench' }, known: [{ id: 'v-c2', sha: s.c2, label: 'offer-deploy 62' }] },
      'media-service': { kind: 'worker', floor: { sha: 'TO-BE-SET-AT-INTEGRATION', label: 'media-deploy', why: 'bench' }, known: [] },
      'boutik-plus-web': { kind: 'pages', floor: { sha: s.c2, label: 'web-deploy 106', why: 'bench' }, known: [] },
      'boutik-plus-fournisseur': { kind: 'pages', floor: { sha: s.c2, label: 'fournisseur-web-deploy 34', why: 'bench' }, known: [] },
    },
  }));
  for (const d of ['services/offer-service', 'services/media-service']) mkdirSync(join(depot, d), { recursive: true });
  banc = { depot, ...s };
  return banc;
}

const quand = (jour, h = '10:00') => `2026-12-0${jour}T${h}:00.000000Z`;
function version(id, jour, h, annotations, etag) {
  return {
    id,
    number: jour * 10,
    metadata: { created_on: quand(jour, h), modified_on: quand(jour, h), source: 'wrangler', author_id: MARQUE, author_email: `quelquun@${MARQUE}.test` },
    annotations: { 'workers/triggered_by': annotations.par ?? 'upload', ...(annotations.message !== undefined ? { 'workers/message': annotations.message } : {}) },
    etag,
  };
}
/** The key names each code upload's versions carry (a plain value sits beside them, never to be printed). */
const CLES_AVANT = ['SERA_INTAKE_SECRET', 'FULFILLMENT_OPS_SECRET', 'ANCIENNE_CLE'];
const CLES_C4 = ['SERA_INTAKE_SECRET', 'FULFILLMENT_OPS_SECRET', 'VERIFIED_SUPPLIERS'];
const liaisons = (noms) => [...noms.map((name) => ({ name, type: 'secret_text' })), { name: 'SERA_INTAKE_BASE', type: 'plain_text', text: MARQUE }];
/** The offer Worker's versions, oldest first as wrangler prints them, and their views. */
function versionsDeLOffre() {
  const { c1, c2, c3, c4, x9 } = leBanc();
  const vs = [
    version('v-c1', 1, '10:00', { message: `${c1} offer-deploy 60` }, 'e1'),
    version('v-c2', 2, '10:00', {}, 'e2'),
    version('v-c2-key', 2, '10:05', { par: 'secret' }, 'e2'),
    version('v-c3', 3, '10:00', { message: `${c3} offer-deploy 63` }, 'e3'),
    version('v-c3-key', 3, '10:05', { par: 'secret' }, 'e3'),
    version('v-x9', 4, '09:00', { message: `${x9} offer-deploy 64` }, 'ex'),
    version('v-hand', 4, '09:30', {}, 'eh'),
    version('v-c4', 4, '10:00', { message: `${c4} offer-deploy 65` }, 'e4'),
    version('v-c4-key', 4, '10:05', { par: 'secret' }, 'e4'),
  ];
  const vues = Object.fromEntries(vs.map(({ etag, ...v }) => [v.id, { ...v, resources: { script: { etag, handlers: ['fetch'] }, bindings: liaisons(etag === 'e4' ? CLES_C4 : CLES_AVANT) } }]));
  return { versions: vs.map(({ etag: _e, ...v }) => v), vues };
}
const deploiement = (versions) => ({
  id: 'dep-1', source: 'wrangler', strategy: 'percentage', author_email: `quelquun@${MARQUE}.test`, created_on: quand(4, '10:06'),
  annotations: { 'workers/triggered_by': 'secret' }, versions,
});
const UN_COMPTE = [200, { success: true, errors: [], messages: [], result: [{ id: 'acc-1', name: `${MARQUE} compte` }] }];
const AUCUN_COMPTE = [200, { success: true, errors: [], messages: [], result: [] }];
const DEUX_COMPTES = [200, { success: true, errors: [], messages: [], result: [{ id: 'acc-1', name: MARQUE }, { id: 'acc-2', name: MARQUE }] }];
const BASCULE = `${API}/accounts/acc-1/workers/scripts/offer-service/deployments`;
const BASCULE_OK = [200, { success: true, errors: [], messages: [], result: { id: 'dep-2', note: MARQUE } }];
const CLES_CHANGEES = [400, { success: false, errors: [{ code: 10220, message: `${MARQUE} secrets changed` }], messages: [], result: null }];
const AUTRE_ERREUR = [500, { success: false, errors: [{ code: 10007, message: `${MARQUE} boom` }], messages: [], result: null }];

/** An offer scene: the Worker as listed above, live on c4's last version, the API answering as given. */
function sceneOffre(curl = {}, extra = {}) {
  const { versions, vues } = versionsDeLOffre();
  return {
    versions,
    vues,
    deployments: [deploiement([{ version_id: 'v-c4-key', percentage: 100 }])],
    ...extra,
    curl: {
      [`GET ${API}/accounts`]: [UN_COMPTE],
      [`POST ${BASCULE}`]: [BASCULE_OK],
      [`GET ${OFFRE}/health`]: [[200, { service: 'offer-service', status: 'ok', release: leBanc().c3, canon: '3.37.0' }]],
      ...curl,
    },
  };
}
const SITE = 'https://boutik-plus-web.pages.dev';
const PROJET = `${API}/accounts/acc-1/pages/projects/boutik-plus-web`;
const PAGES = `${PROJET}/deployments`;
/** The project as Cloudflare describes it: its canonical (live) release, or none. */
const projet = (canonique) => [200, { success: true, errors: [], messages: [], result: { name: 'boutik-plus-web', note: MARQUE, ...(canonique === null ? {} : { canonical_deployment: { id: canonique, note: MARQUE } }), latest_deployment: { id: 'p-c4' } } }];
function scenePages(curl = {}) {
  const { c1, c2, c3, c4 } = leBanc();
  const d = (id, jour, sha) => ({
    id, created_on: quand(jour), environment: 'production', url: `https://${id}.boutik-plus-web.pages.dev`,
    deployment_trigger: { type: 'ad_hoc', metadata: { branch: 'main', commit_hash: sha, commit_message: MARQUE } },
  });
  return {
    versions: [], vues: {}, deployments: [],
    curl: {
      [`GET ${API}/accounts`]: [UN_COMPTE],
      [`GET ${PAGES}?env=production`]: [[200, { success: true, errors: [], messages: [], result: [d('p-c4', 4, c4), d('p-c3', 3, c3), d('p-c2', 2, c2), d('p-c1', 1, c1)] }]],
      [`GET ${PROJET}`]: [projet('p-c4')],
      [`POST ${PAGES}/p-c3/rollback`]: [[200, { success: true, errors: [], messages: [], result: { id: 'p-c3', note: MARQUE } }]],
      [`POST ${PAGES}/p-c4/rollback`]: [[200, { success: true, errors: [], messages: [], result: { id: 'p-c4', note: MARQUE } }]],
      [`GET ${SITE}/release.json`]: [[200, { release: c3, canon: '3.37.0' }]],
      ...curl,
    },
  };
}

/** Runs the switching step's own script under bash at the bench, the stand-ins first on PATH. */
async function jouer(scene, entrees, script = etapeDuRetour()) {
  const { depot, c4 } = leBanc();
  const ici = mkdtempSync(join(tmpdir(), 'rollback-jeu-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'curl'), FAUX_CURL, { mode: 0o755 });
    writeFileSync(join(bin, 'pnpm'), FAUX_PNPM, { mode: 0o755 });
    writeFileSync(join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    const fichierScene = join(ici, 'scene.json');
    writeFileSync(fichierScene, JSON.stringify(scene));
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    const { code, sortie } = await new Promise((resolve) => {
      const enfant = execFile('bash', ['-c', script], {
        cwd: depot,
        env: {
          PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: ici, RUNNER_TEMP: ici,
          GITHUB_SHA: c4, GITHUB_RUN_ID: RUN, GITHUB_WORKSPACE: depot,
          CLOUDFLARE_API_TOKEN: JETON, BASE_0: OFFRE, BASE_1: 'https://media.exemple',
          SERVICE: 'offer-service', DO_ROLLBACK: 'false', VERSION: '', KEYS_GO_BACK: 'false',
          ...entrees,
          FAUX_SCENE: fichierScene, FAUX_JOURNAL: journal, FAUX_JETON: JETON, FAUX_RACINE: depot,
        },
        encoding: 'utf8',
      }, (err, stdout, stderr) => {
        resolve(err === null ? { code: 0, sortie: `${stdout}${stderr}` } : { code: typeof err.code === 'number' ? err.code : 1, sortie: `${stdout}${stderr}` });
      });
      enfant.stdin?.end();
    });
    const lignes = readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { code, sortie, journal: lignes };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const posts = (j) => j.filter((l) => typeof l.curl === 'string' && l.curl.startsWith('POST '));
/** Whatever else the scene asserts: nothing raw and no key in the log, nothing unexpected asked. */
function propre(r) {
  assert.ok(!r.sortie.includes(MARQUE), `a raw answer reached the log:\n${r.sortie}`);
  assert.ok(!r.sortie.includes(JETON), 'the key reached the log');
  assert.deepEqual(r.journal.filter((l) => l.inattendu === true), [], 'a call the stand-ins do not answer');
  for (const l of r.journal.filter((x) => typeof x.curl === 'string')) {
    if (l.curl.includes(API)) assert.equal(l.cle, true, `${l.curl}: sent without the key`);
    else assert.equal(l.entete, false, `${l.curl}: the key was sent to the live page`);
  }
}
const WORDS = {
  version_required: 'Give the version to go back to: copy it from the list. An empty version is never used.',
  not_a_release: 'That version is not a release (a hand upload or a restore run). Pick a release from the list.',
  not_on_main: 'That version was built from code that is not on main. Pick a release from the list.',
  below_floor: 'That release is below this service\'s floor: it would misread what the service stored. Pick a release at or above the floor.',
  same_release_as_live: 'That version is the release already live: nothing would change. Pick an older release.',
  not_last_of_release: 'Use the last version of that release, so its keys come back as the release left them:',
};

describe('rollback.yml, run: the offer Worker', () => {
  test('unticked, it lists the releases newest first, each by its last version, and changes nothing', async () => {
    const r = await jouer(sceneOffre(), {});
    assert.equal(r.code, 0, r.sortie);
    const lignes = r.sortie.split('\n');
    const ordre = ['offer-deploy 65', 'offer-deploy 64', 'offer-deploy 63', 'offer-deploy 62', 'offer-deploy 60'].map((label) => lignes.findIndex((l) => l.includes(label)));
    assert.ok(ordre.every((i) => i >= 0), `a release is missing from the list:\n${r.sortie}`);
    assert.deepEqual([...ordre].sort((a, b) => a - b), ordre, 'the list is not newest first');
    assert.match(lignes[ordre[0]], /v-c4-key/);
    assert.match(lignes[ordre[2]], /v-c3-key/);
    assert.match(lignes[ordre[3]], /v-c2-key/);
    assert.match(lignes[ordre[4]], /below the floor/i);
    assert.doesNotMatch(lignes[ordre[3]], /below the floor/i);
    assert.deepEqual(posts(r.journal), [], 'a list-only run sent a POST');
    propre(r);
  });

  // A look that changes nothing also proves the key reaches its one account,
  // read-only, before a real rollback needs it — and never prints the id.
  const comptes = (j) => j.filter((l) => l.curl === `GET ${API}/accounts`).length;
  test('unticked, the key finds its one account read-only: « account found: yes », never the id, and the live release is named', async () => {
    const r = await jouer(sceneOffre(), {});
    assert.equal(r.code, 0, r.sortie);
    assert.equal(comptes(r.journal), 1, 'the account was not asked once');
    assert.ok(r.sortie.split('\n').includes('account found: yes'), r.sortie);
    assert.ok(!r.sortie.includes('acc-1'), `the account id reached the log:\n${r.sortie}`);
    assert.ok(r.sortie.split('\n').includes('Live now: offer-deploy 65 (its last version v-c4-key).'), r.sortie);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  for (const [quoi, reponse, mots] of [
    ['no account', AUCUN_COMPTE, /this key reaches no account: nothing changed/],
    ['two accounts', DEUX_COMPTES, /this key reaches more than one account: nothing changed/],
  ]) {
    test(`unticked, a key that reaches ${quoi}: said and refused, nothing sent`, async () => {
      const r = await jouer(sceneOffre({ [`GET ${API}/accounts`]: [reponse] }), {});
      assert.equal(r.code, 1, r.sortie);
      assert.match(r.sortie, mots);
      assert.ok(!r.sortie.includes('account found'), r.sortie);
      assert.ok(!r.sortie.includes('acc-1') && !r.sortie.includes('acc-2'), `an account id reached the log:\n${r.sortie}`);
      assert.deepEqual(posts(r.journal), []);
      propre(r);
    });
  }

  const REFUS = [
    ['an empty version', '', 'version_required'],
    ['a hand upload', 'v-hand', 'not_a_release'],
    ['a release built from a commit that never reached main', 'v-x9', 'not_on_main'],
    ['a release below the floor', 'v-c1', 'below_floor'],
    ['the release already live', 'v-c4', 'same_release_as_live'],
    ['the code upload of a release, not its last version', 'v-c3', 'not_last_of_release'],
  ];
  for (const [quoi, v, code] of REFUS) {
    test(`ticked, ${quoi}: refused in its own words, nothing sent`, async () => {
      const r = await jouer(sceneOffre(), { DO_ROLLBACK: 'true', VERSION: v });
      assert.equal(r.code, 1, r.sortie);
      assert.ok(r.sortie.includes(WORDS[code]), `the words of ${code} are not in the log:\n${r.sortie}`);
      assert.deepEqual(posts(r.journal), []);
      propre(r);
    });
  }

  test('ticked, while a split deployment is live: refused, nothing sent', async () => {
    const r = await jouer(sceneOffre({}, { deployments: [deploiement([{ version_id: 'v-c4-key', percentage: 50 }, { version_id: 'v-c3-key', percentage: 50 }])] }), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key' });
    assert.equal(r.code, 1, r.sortie);
    assert.match(r.sortie, /a split deployment is live: finish it first/);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  test('ticked, with a key that reaches two accounts: refused, nothing sent', async () => {
    const r = await jouer(sceneOffre({ [`GET ${API}/accounts`]: [DEUX_COMPTES] }), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key' });
    assert.equal(r.code, 1, r.sortie);
    assert.match(r.sortie, /this key reaches more than one account/);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  test('ticked, the last version of an older release: one switch, never forced, then the live page is read', async () => {
    const r = await jouer(sceneOffre(), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key' });
    assert.equal(r.code, 0, r.sortie);
    assert.deepEqual(posts(r.journal), [{
      curl: `POST ${BASCULE}`, cle: true, entete: true,
      corps: { strategy: 'percentage', versions: [{ version_id: 'v-c3-key', percentage: 100 }], annotations: { 'workers/message': `rollback from GitHub run ${RUN}` } },
    }]);
    assert.ok(r.journal.some((l) => l.curl === `GET ${OFFRE}/health`), 'the live page was never read');
    assert.ok(r.journal.findLastIndex((l) => l.curl === `GET ${OFFRE}/health`) > r.journal.findIndex((l) => l.curl === `POST ${BASCULE}`), 'the live page was not read after the switch');
    propre(r);
  });

  test('keys changed since that version, keys_go_back unticked: nothing changes, the consequence is said, never forced', async () => {
    const r = await jouer(sceneOffre({ [`POST ${BASCULE}`]: [CLES_CHANGEES] }), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key' });
    assert.equal(r.code, 1, r.sortie);
    assert.deepEqual(posts(r.journal).map((l) => l.curl), [`POST ${BASCULE}`]);
    assert.match(r.sortie, /Nothing changed/);
    assert.match(r.sortie, /keys_go_back/);
    propre(r);
  });

  test('keys changed since that version, keys_go_back ticked: the same switch, forced, and the keys rule is said', async () => {
    const r = await jouer(sceneOffre({ [`POST ${BASCULE}`]: [CLES_CHANGEES], [`POST ${BASCULE}?force=true`]: [BASCULE_OK] }), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key', KEYS_GO_BACK: 'true' });
    assert.equal(r.code, 0, r.sortie);
    const p = posts(r.journal);
    assert.deepEqual(p.map((l) => l.curl), [`POST ${BASCULE}`, `POST ${BASCULE}?force=true`]);
    assert.deepEqual(p[1].corps, p[0].corps, 'the forced switch is not the same switch');
    assert.match(r.sortie, /keys are back to what that version had/);
    assert.match(r.sortie, /moving forward again/);
    // Each key named, from the two versions' names: those the version now live
    // holds, and the one only the version that was live held.
    const avis = r.sortie.split('\n').filter((l) => l.startsWith('::warning title=Key '));
    assert.deepEqual(avis, [
      "::warning title=Key ANCIENNE_CLE went back with the version::ANCIENNE_CLE now holds the value it had in that older version. Today's value comes back only by moving forward: run offer-deploy on main first. It does not write this key, so put it again the way it was first set only after offer-deploy has run, never on the rolled-back code.",
      "::warning title=Key FULFILLMENT_OPS_SECRET went back with the version::FULFILLMENT_OPS_SECRET now holds the value it had in that older version. Today's value comes back only by moving forward: run offer-deploy on main first. It does not write this key, so put it again the way it was first set only after offer-deploy has run, never on the rolled-back code.",
      "::warning title=Key SERA_INTAKE_SECRET went back with the version::SERA_INTAKE_SECRET now holds the value it had in that older version. Today's value comes back only by moving forward: run offer-deploy on main (it writes this key). Never put a key on the rolled-back code.",
      "::warning title=Key VERIFIED_SUPPLIERS went back with the version::VERIFIED_SUPPLIERS is not on that version: it comes back only when the service moves forward. Today's value comes back only by moving forward: run offer-deploy on main (it writes this key). Never put a key on the rolled-back code.",
    ]);
    assert.doesNotMatch(r.sortie, /SERA_INTAKE_BASE/, 'a plain value was named as a key');
    propre(r);
  });

  test('a switch that was not forced names no key', async () => {
    const r = await jouer(sceneOffre(), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key', KEYS_GO_BACK: 'true' });
    assert.equal(r.code, 0, r.sortie);
    assert.doesNotMatch(r.sortie, /::warning title=Key |keys are back/);
    propre(r);
  });

  test('on media-service no workflow writes a key: every key comes back only after media-deploy has run', async () => {
    const BASCULE_MEDIA = `${API}/accounts/acc-1/workers/scripts/media-service/deployments`;
    const scene = sceneOffre({
      [`POST ${BASCULE_MEDIA}`]: [CLES_CHANGEES],
      [`POST ${BASCULE_MEDIA}?force=true`]: [BASCULE_OK],
      [`GET https://media.exemple/health`]: [[200, { release: leBanc().c3, canon: '3.37.0' }]],
    });
    // A bench floor for the media Worker, standing in for the real one.
    const banc = leBanc();
    const floors = JSON.parse(readFileSync(join(banc.depot, FLOORS), 'utf8'));
    const avant = JSON.stringify(floors);
    floors.services['media-service'].floor.sha = banc.c2;
    floors.services['media-service'].known = [{ id: 'v-c2', sha: banc.c2, label: 'media-deploy 20' }];
    writeFileSync(join(banc.depot, FLOORS), JSON.stringify(floors));
    try {
      const r = await jouer(scene, { SERVICE: 'media-service', DO_ROLLBACK: 'true', VERSION: 'v-c3-key', KEYS_GO_BACK: 'true' });
      assert.equal(r.code, 0, r.sortie);
      const avis = r.sortie.split('\n').filter((l) => l.startsWith('::warning title=Key '));
      assert.equal(avis.length, 4, r.sortie);
      for (const l of avis) assert.ok(l.endsWith("Today's value comes back only by moving forward: run media-deploy on main first. It does not write this key, so put it again the way it was first set only after media-deploy has run, never on the rolled-back code."), l);
      propre(r);
    } finally {
      writeFileSync(join(banc.depot, FLOORS), avant);
    }
  });

  test('any other refusal: its code only, nothing forced even with keys_go_back ticked', async () => {
    const r = await jouer(sceneOffre({ [`POST ${BASCULE}`]: [AUTRE_ERREUR] }), { DO_ROLLBACK: 'true', VERSION: 'v-c3-key', KEYS_GO_BACK: 'true' });
    assert.equal(r.code, 1, r.sortie);
    assert.match(r.sortie, /10007/);
    assert.deepEqual(posts(r.journal).map((l) => l.curl), [`POST ${BASCULE}`]);
    propre(r);
  });
});

describe('rollback.yml, run: a Pages site, the whole job', () => {
  test('a Pages switch that succeeds ends green, step by step: no step after it turns the run red', async () => {
    const entrees = {
      SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c3',
      GIT_CONFIG_GLOBAL: join(tmpdir(), `rollback-gitconfig-${process.pid}`), PLATFORM_CONTRACTS_READ_TOKEN: '',
    };
    const scene = { ...scenePages(), installe: true };
    let vert = true;
    const menes = [];
    for (const p of lesPas()) {
      if (p.script === '') continue; // an action (checkout, pnpm, node): not driven here
      // GitHub's rule: a step with no condition runs only while every step before it passed.
      if (p.si !== 'always()' && !vert) continue;
      const r = await jouer(scene, entrees, p.script);
      menes.push(p.nom);
      assert.equal(r.code, 0, `« ${p.nom} » turned a successful Pages rollback red:\n${r.sortie}`);
      propre(r);
      if (r.code !== 0) vert = false;
    }
    assert.deepEqual(menes, [
      'Install (frozen lockfile) with a scoped platform-contracts grant, discarded after',
      'List the releases, then roll back if asked and allowed, then read the live page',
      'A rewind key left on the service turns this run red (names only)',
    ]);
  });

  test('control: the rewind-key step still refuses a service it does not know', async () => {
    const pas = lesPas().find((p) => p.nom === 'A rewind key left on the service turns this run red (names only)');
    assert.ok(pas !== undefined);
    const r = await jouer(scenePages(), { SERVICE: 'service-inconnu' }, pas.script);
    assert.equal(r.code, 1, r.sortie);
    assert.match(r.sortie, /::error::unknown service/);
    assert.deepEqual(r.journal, [], 'it asked something for a service it does not know');
  });
});

describe('rollback.yml, run: a Pages site', () => {
  test('unticked: the account found read-only, the live release read from the project and named, nothing sent', async () => {
    const r = await jouer(scenePages({ [`GET ${PROJET}`]: [projet('p-c3')] }), { SERVICE: 'boutik-plus-web' });
    assert.equal(r.code, 0, r.sortie);
    assert.ok(r.sortie.split('\n').includes('account found: yes'), r.sortie);
    assert.ok(!r.sortie.includes('acc-1'), `the account id reached the log:\n${r.sortie}`);
    assert.ok(r.journal.some((l) => l.curl === `GET ${PROJET}`), 'the project was never read');
    assert.match(r.sortie.split('\n').find((l) => l.startsWith('Live now: ')) ?? '', /\(its last version p-c3\)\.$/);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  for (const [quoi, reponse] of [['no account', AUCUN_COMPTE], ['two accounts', DEUX_COMPTES]]) {
    test(`unticked, a key that reaches ${quoi}: refused before any release is read, nothing sent`, async () => {
      const r = await jouer(scenePages({ [`GET ${API}/accounts`]: [reponse] }), { SERVICE: 'boutik-plus-web' });
      assert.equal(r.code, 1, r.sortie);
      assert.match(r.sortie, /this key reaches (no account|more than one account): nothing changed/);
      assert.deepEqual(r.journal.filter((l) => typeof l.curl === 'string' && l.curl.includes('/pages/')), []);
      propre(r);
    });
  }

  test('ticked, an older production deployment: the Pages rollback, no deploy-tool call, then release.json is read', async () => {
    const r = await jouer(scenePages(), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c3' });
    assert.equal(r.code, 0, r.sortie);
    assert.deepEqual(posts(r.journal).map((l) => l.curl), [`POST ${PAGES}/p-c3/rollback`]);
    assert.deepEqual(r.journal.filter((l) => l.pnpm !== undefined), [], 'a Pages run called the deploy tool');
    assert.ok(r.journal.some((l) => l.curl === `GET ${SITE}/release.json`), 'release.json was never read');
    propre(r);
  });

  test('ticked, a deployment below the floor: refused, nothing sent', async () => {
    const r = await jouer(scenePages(), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c1' });
    assert.equal(r.code, 1, r.sortie);
    assert.ok(r.sortie.includes(WORDS.below_floor), r.sortie);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  test('ticked, the deployment already live: refused, nothing sent', async () => {
    const r = await jouer(scenePages(), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c4' });
    assert.equal(r.code, 1, r.sortie);
    assert.ok(r.sortie.includes(WORDS.same_release_as_live), r.sortie);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });

  // After a Pages rollback the newest production release is no longer the
  // live one: Cloudflare names the live one as the project's canonical release.
  test('after a rollback, the live release is the canonical one, not the newest: a second request is judged against it', async () => {
    const premier = await jouer(scenePages(), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c3' });
    assert.equal(premier.code, 0, premier.sortie);
    assert.deepEqual(posts(premier.journal).map((l) => l.curl), [`POST ${PAGES}/p-c3/rollback`]);
    propre(premier);

    // What Cloudflare answers after that switch: p-c4 still the newest, p-c3 canonical.
    const apres = { [`GET ${PROJET}`]: [projet('p-c3')] };
    const liste = await jouer(scenePages(apres), { SERVICE: 'boutik-plus-web' });
    assert.equal(liste.code, 0, liste.sortie);
    const lignes = liste.sortie.split('\n');
    assert.match(lignes.find((l) => l.includes('p-c3')) ?? '', /live now/);
    assert.doesNotMatch(lignes.find((l) => l.includes('p-c4')) ?? '', /live now/);
    assert.match(lignes.find((l) => l.includes('p-c1')) ?? '', /below the floor/);
    propre(liste);

    const encore = await jouer(scenePages(apres), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c3' });
    assert.equal(encore.code, 1, encore.sortie);
    assert.ok(encore.sortie.includes(WORDS.same_release_as_live), encore.sortie);
    assert.deepEqual(posts(encore.journal), []);
    propre(encore);

    const plusBas = await jouer(scenePages(apres), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c1' });
    assert.equal(plusBas.code, 1, plusBas.sortie);
    assert.ok(plusBas.sortie.includes(WORDS.below_floor), plusBas.sortie);
    assert.deepEqual(posts(plusBas.journal), []);
    propre(plusBas);

    const enAvant = await jouer(scenePages(apres), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c4' });
    assert.equal(enAvant.code, 0, enAvant.sortie);
    assert.deepEqual(posts(enAvant.journal).map((l) => l.curl), [`POST ${PAGES}/p-c4/rollback`]);
    propre(enAvant);
  });

  test('a project that names no live release: refused « cannot tell which version is live », nothing sent', async () => {
    const r = await jouer(scenePages({ [`GET ${PROJET}`]: [projet(null)] }), { SERVICE: 'boutik-plus-web', DO_ROLLBACK: 'true', VERSION: 'p-c3' });
    assert.equal(r.code, 1, r.sortie);
    assert.match(r.sortie, /cannot tell which version is live/);
    assert.deepEqual(posts(r.journal), []);
    propre(r);
  });
});

after(() => {
  if (banc !== undefined) rmSync(banc.depot, { recursive: true, force: true });
});
