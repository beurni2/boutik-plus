#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

/**
 * PROOF of scripts/web-offline-shell.mjs (COQUILLE-WEB-1 — AUDIT-B+2 F-85),
 * on a copy of the committed fixture page (gates/fixtures/web-size-dist):
 *
 *   · it writes sw.js whose precache is EXACTLY index.html + the script
 *     index.html loads + every other script of the page (a section that
 *     loads later is its own file, which index.html never names) + the
 *     font — nothing guessed, nothing missing;
 *   · the same bytes give the same version (a redeploy of an unchanged page
 *     re-downloads nothing), and one changed byte gives a new version (a
 *     changed page is never served from an old cache);
 *   · it refuses, writing nothing, a template that names a placeholder twice
 *     and a page whose index.html loads a missing script.
 *
 * And it RUNS the written worker against stand-ins for the browser's cache
 * and network (bounds: an in-memory cache and a scripted fetch — enough to
 * see which URLs the worker asks for and what it stores; nothing about how a
 * browser schedules it):
 *   · the shell is fetched at the ROOT, never as /index.html, and a host
 *     that answers with a redirect still leaves a clean, non-redirected copy
 *     (Cloudflare Pages redirects /index.html → /, and a navigation refuses
 *     a redirected answer — the verifier's BLOCKER on this slice);
 *   · a failed navigation is answered with that copy;
 *   · a section's own file, fetched at install, is answered from the cache
 *     once the network is gone;
 *   · an HTML page sent back under a hashed script name is never kept.
 *
 * COQUILLE-DEUX-VERSIONS — and it runs one release's worker after another
 * against ONE cache store, as a phone meets them:
 *   · release 1 → 2 keeps both shells, and a page left open on release 1
 *     still gets a later part only release 1 had — from its shell, while the
 *     host now sends the new page for that name;
 *   · offline after release 1 → 2, a navigation opens release 2's page, never
 *     release 1's shell kept beside it (the store, like a browser's, searches
 *     every cache in the order they were made, and release 1's came first);
 *   · → 3 lets the oldest go and keeps the two newest;
 *   · a device with no registry yet (its shell came from a worker before this
 *     change) keeps the one older shell it holds;
 *   · a rewind to a release from before this change runs that release's own
 *     activation (kept verbatim below): it keeps its own shell only, and the
 *     registry outlives it; the next release keeps the rewound shell.
 *
 * What it does NOT claim: how a real browser runs the worker. That was walked
 * in a real Chromium behind a Pages-style redirect (online → offline →
 * reload → deep path → redeploy) and is journalled, not re-run here — this
 * repo carries no browser driver (a new dependency is the founder's call).
 */
const FIXTURE = resolve('gates/fixtures/web-size-dist');
const TEMPLATE = resolve('apps/supplier-app/sw.template.js');
const shell = resolve('scripts/web-offline-shell.mjs');
const work = mkdtempSync(join(tmpdir(), 'offline-shell-proof-'));
const failures = [];
const ok = (m) => console.log(`  ok — ${m}`);

/** A section loaded later: its own file, named by no tag in index.html. Written
 *  into each working copy (the committed fixture is the size gate's too). */
const SECTION = '_expo/static/js/web/section-9a8b7c6d.js';
const copy = (name) => {
  const d = join(work, name);
  cpSync(FIXTURE, d, { recursive: true });
  writeFileSync(join(d, SECTION), 'globalThis.section = 1;\n');
  return d;
};
const run = (dist, extra = []) => spawnSync('node', [shell, dist, ...extra], { encoding: 'utf8' });
const ORIGIN = 'https://boutik.example';
/** The browser's cache store, in memory. Like a browser's, every match hands
 *  back its own copy of the answer, so it can be read again later; and like
 *  CacheStorage.match, it searches only the cache `cacheName` names when one
 *  is named (nothing when there is no such cache), else every cache in the
 *  order they were made (a Map keeps that order). */
function magasin() {
  const store = new Map();
  const keyOf = (k) => (typeof k === 'string' ? k : k.url);
  const caches = {
    open: async (n) => {
      if (!store.has(n)) store.set(n, new Map());
      const m = store.get(n);
      return {
        put: async (k, v) => void m.set(keyOf(k), v),
        match: async (k) => m.get(keyOf(k))?.clone(),
        keys: async () => [...m.keys()].map((url) => ({ url })),
      };
    },
    match: async (k, options) => {
      const noms = options?.cacheName !== undefined ? [options.cacheName] : [...store.keys()];
      for (const n of noms) if (store.get(n)?.has(keyOf(k))) return store.get(n).get(keyOf(k)).clone();
      return undefined;
    },
    keys: async () => [...store.keys()],
    delete: async (n) => store.delete(n),
  };
  return { store, caches };
}
async function runTheWorker(sw, failures) {
  const listeners = {};
  const { caches } = magasin();
  const asked = [];
  let network = async (url) => {
    asked.push(url);
    if (url === `${ORIGIN}/`) {
      // Pages: the root, reached after a redirect — the flag a navigation refuses.
      return { ok: true, redirected: true, status: 200, statusText: 'OK', headers: new Headers({ 'content-type': 'text/html' }), blob: async () => new Blob(['<html>coquille</html>']) };
    }
    return new Response('ok', { headers: { 'content-type': url.endsWith('.ttf') ? 'font/ttf' : 'text/javascript' } });
  };
  const self = {
    location: { href: `${ORIGIN}/sw.js` },
    addEventListener: (type, fn) => void (listeners[type] = fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  runInNewContext(sw, { self, caches, fetch: (u, o) => network(typeof u === 'string' ? u : u.url, o), Response, Headers, Blob, URL, Promise, JSON, Set, Error });
  let done;
  listeners.install({ waitUntil: (p) => void (done = p) });
  await done;
  if (asked.includes(`${ORIGIN}/index.html`)) failures.push('the worker asked for /index.html — Pages answers that with a redirect');
  else ok('the shell is fetched at the root, never as /index.html');
  const shell = await caches.match(`${ORIGIN}/`);
  if (shell === undefined || shell.redirected !== false || (await shell.clone().text()) !== '<html>coquille</html>') {
    failures.push('the stored shell is missing, or still marked redirected — a navigation would refuse it');
  } else ok('a redirected answer is stored as a clean copy a navigation can use');

  const answer = async (request) => {
    let p;
    listeners.fetch({ request, respondWith: (x) => void (p = x) });
    return p;
  };
  network = async () => {
    throw new TypeError('offline');
  };
  const offline = await answer({ method: 'GET', url: `${ORIGIN}/une/page`, mode: 'navigate' });
  if (offline === undefined || (await offline.clone().text()) !== '<html>coquille</html>') failures.push('an offline navigation did not get the shell');
  else ok('an offline navigation is answered with the shell');

  if (!asked.includes(`${ORIGIN}/${SECTION}`)) failures.push('a section loaded later was not fetched at install');
  const section = await answer({ method: 'GET', url: `${ORIGIN}/${SECTION}`, mode: 'no-cors' }).catch(() => undefined);
  if (section === undefined || (await section.clone().text()) !== 'ok') failures.push('offline, a section loaded later was not answered from the cache');
  else ok('offline, a section loaded later is answered from the cache');

  network = async () => new Response('<html>app</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const lost = `${ORIGIN}/_expo/static/js/web/index-disparu.js`;
  await answer({ method: 'GET', url: lost, mode: 'no-cors' });
  if ((await caches.match(lost)) !== undefined) failures.push('an HTML page sent under a script name was kept in the cache');
  else ok('an HTML page sent under a hashed script name is never kept');
}

const read = (dist) => {
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  const version = sw.match(/^const VERSION = '([0-9a-f]+)';$/m)?.[1];
  const precache = JSON.parse(sw.match(/^const PRECACHE = (\[.*\]);$/m)?.[1] ?? 'null');
  return { sw, version, precache };
};

const a = copy('a');
const ra = run(a);
if (ra.status !== 0) failures.push(`the fixture page was refused: ${ra.stderr}`);
else {
  const { sw, version, precache } = read(a);
  const want = ['index.html', '_expo/static/js/web/index-0f1e2d3c.js', SECTION, 'assets/fonts/Fixture.0a1b2c.ttf'];
  if (JSON.stringify(precache) !== JSON.stringify(want)) failures.push(`precache is ${JSON.stringify(precache)}, want ${JSON.stringify(want)}`);
  else ok('the precache is exactly index.html, its script, the section loaded later and the font');
  if (!/^[0-9a-f]{16}$/.test(version ?? '') || sw.includes('__VERSION__') || sw.includes('__PRECACHE__')) failures.push('the placeholders were not filled');
  else ok(`both placeholders filled (version ${version})`);

  const b = copy('b');
  run(b);
  if (read(b).version !== version) failures.push('the same bytes gave a different version');
  else ok('the same bytes give the same version');

  await runTheWorker(sw, failures);

  const c = copy('c');
  appendFileSync(join(c, '_expo/static/js/web/index-0f1e2d3c.js'), '\n// one changed byte\n');
  run(c);
  if (read(c).version === version) failures.push('a changed script kept the old version — an old cache would serve it');
  else ok('one changed byte gives a new version');
}

/** The activation every release before COQUILLE-DEUX-VERSIONS shipped
 *  (sw.template.js, identical in every version until then): a rewind to one
 *  of those releases runs exactly this. */
const ACTIVATION_AVANT = `async function activer() {
  const noms = await caches.keys();
  const anciens = noms.filter((nom) => nom.startsWith('coquille-boutik-plus-') && nom !== CACHE);
  await Promise.all(anciens.map((nom) => caches.delete(nom)));
  await self.clients.claim();
}`;
const PREFIXE = 'coquille-boutik-plus-';

/** A release of the page: the fixture plus a later part only this release
 *  has, and a page of its own (one line names the release), so an answer
 *  says which release's shell it came from. */
function sortie(nom) {
  const dir = join(work, nom);
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, `_expo/static/js/web/partie-${nom}.js`), `globalThis.partie = '${nom}';\n`);
  appendFileSync(join(dir, 'index.html'), `<!-- sortie ${nom} -->\n`);
  const r = run(dir);
  if (r.status !== 0) failures.push(`release ${nom} was refused: ${r.stderr}`);
  return { nom, dir, ...read(dir), cache: '' };
}

/** The host: it serves the LIVE release only, and like Pages answers a name
 *  it does not have with the page itself, 200, as HTML. `horsLigne`: the
 *  phone has no network, every request fails as fetch fails. */
function hote() {
  const h = { live: null, horsLigne: false };
  h.reseau = async (url) => {
    if (h.horsLigne) throw new TypeError('offline');
    const chemin = new URL(url).pathname.slice(1) || 'index.html';
    const fichier = join(h.live.dir, chemin);
    if (existsSync(fichier) && statSync(fichier).isFile()) {
      return new Response(readFileSync(fichier), { headers: { 'content-type': chemin.endsWith('.html') ? 'text/html' : 'text/javascript' } });
    }
    return new Response('<html>la page</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  return h;
}

/** One release's worker, installed then activated; hands back its fetch answer. */
async function lancer(sw, caches, reseau, etapes = ['install', 'activate']) {
  const listeners = {};
  const self = {
    location: { href: `${ORIGIN}/sw.js` },
    addEventListener: (type, fn) => void (listeners[type] = fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  runInNewContext(sw, { self, caches, fetch: (u) => reseau(typeof u === 'string' ? u : u.url), Response, Headers, Blob, URL, Promise, JSON, Set, Error });
  for (const type of etapes) {
    let fini;
    listeners[type]({ waitUntil: (p) => void (fini = p) });
    await fini;
  }
  return async (request) => {
    let p;
    listeners.fetch({ request, respondWith: (x) => void (p = x) });
    return p;
  };
}

async function deuxVersions() {
  const v = Object.fromEntries(['r1', 'r2', 'r3', 'r4'].map((n) => [n, sortie(n)]));
  for (const r of Object.values(v)) r.cache = `${PREFIXE}${r.version}`;
  const egal = (x, y) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
  const coquilles = (store) => [...store.keys()].filter((n) => n.startsWith(PREFIXE));
  /** The registry: the one cache whose name is not a shell's, and the order it holds. */
  const registre = async (store) => {
    const noms = [...store.keys()].filter((n) => !n.startsWith(PREFIXE));
    if (noms.length !== 1) return { noms, ordre: null };
    const entrees = [...store.get(noms[0]).values()];
    return { noms, ordre: entrees.length === 1 ? JSON.parse(await entrees[0].clone().text()) : null };
  };

  const { store, caches } = magasin();
  const h = hote();
  h.live = v.r1;
  await lancer(v.r1.sw, caches, h.reseau);
  // Release 2: release 1's files are gone from the host.
  h.live = v.r2;
  const w2 = await lancer(v.r2.sw, caches, h.reseau);
  if (!egal(coquilles(store), [v.r1.cache, v.r2.cache])) failures.push(`after release 1 → 2 the device holds ${JSON.stringify(coquilles(store))}, want both shells`);
  else ok('release 1 → 2 keeps the previous shell beside the new one');
  const partie = await w2({ method: 'GET', url: `${ORIGIN}/_expo/static/js/web/partie-r1.js`, mode: 'no-cors' });
  const lu = partie === undefined ? '(no answer)' : await partie.clone().text();
  if (lu !== "globalThis.partie = 'r1';\n") failures.push(`a page left open on release 1 asked for its later part and got « ${lu.slice(0, 40)} »`);
  else ok('a page left open on release 1 still gets its later part, from the previous shell, while the host sends the new page');
  h.horsLigne = true;
  const hors = await w2({ method: 'GET', url: `${ORIGIN}/une/page`, mode: 'navigate' }).catch(() => undefined);
  h.horsLigne = false;
  const page = hors === undefined ? '(no answer)' : await hors.clone().text();
  if (page !== readFileSync(join(v.r2.dir, 'index.html'), 'utf8')) failures.push(`offline after release 1 → 2, a navigation got a page ending « ${page.trim().slice(-24)} », not release 2's`);
  else ok('offline after release 1 → 2, a navigation opens release 2\'s page — never release 1\'s shell kept beside it');
  const apres2 = await registre(store);
  if (apres2.noms.some((n) => n.startsWith(PREFIXE)) || !egal(apres2.ordre ?? [], [v.r1.cache, v.r2.cache]) || apres2.ordre?.[1] !== v.r2.cache) {
    failures.push(`the registry after release 2 is ${JSON.stringify(apres2)}, want [release 1, release 2] in a cache not named as a shell`);
  } else ok('the registry, in a cache not named as a shell, holds [release 1, release 2]');

  h.live = v.r3;
  await lancer(v.r3.sw, caches, h.reseau);
  if (!egal(coquilles(store), [v.r2.cache, v.r3.cache])) failures.push(`after release 3 the device holds ${JSON.stringify(coquilles(store))}, want releases 2 and 3`);
  else ok('a third release lets the oldest shell go and keeps the two newest');
  const apres3 = await registre(store);
  if (JSON.stringify(apres3.ordre) !== JSON.stringify([v.r2.cache, v.r3.cache])) failures.push(`the registry after release 3 is ${JSON.stringify(apres3.ordre)}`);
  else ok('the registry follows: [release 2, release 3]');

  // A rewind to a release from before this change: its worker installs its
  // own shell, then activates with the rule it shipped with.
  const avant = `${PREFIXE}0123456789abcdef`;
  await (await caches.open(avant)).put(`${ORIGIN}/`, new Response('<html>avant</html>', { headers: { 'content-type': 'text/html' } }));
  await runInNewContext(`${ACTIVATION_AVANT}\nactiver();`, { caches, self: { clients: { claim: async () => undefined } }, CACHE: avant, Promise });
  const rembobine = await registre(store);
  if (!egal(coquilles(store), [avant]) || JSON.stringify(rembobine.ordre) !== JSON.stringify([v.r2.cache, v.r3.cache])) {
    failures.push(`a rewind's old worker left ${JSON.stringify(coquilles(store))} and the registry ${JSON.stringify(rembobine)}`);
  } else ok('a rewind\'s old worker keeps only its own shell, and leaves the registry alone');
  h.live = v.r4;
  await lancer(v.r4.sw, caches, h.reseau);
  if (!egal(coquilles(store), [avant, v.r4.cache]) || JSON.stringify((await registre(store)).ordre) !== JSON.stringify([avant, v.r4.cache])) {
    failures.push(`the release after a rewind left ${JSON.stringify(coquilles(store))}, registry ${JSON.stringify((await registre(store)).ordre)}`);
  } else ok('the release after a rewind keeps the rewound shell as the previous one');

  // A device whose shell came from a worker before this change: no registry.
  const neuf = magasin();
  h.live = v.r1;
  await lancer(v.r1.sw, neuf.caches, h.reseau, ['install']);
  h.live = v.r2;
  await lancer(v.r2.sw, neuf.caches, h.reseau);
  if (!egal(coquilles(neuf.store), [v.r1.cache, v.r2.cache]) || JSON.stringify((await registre(neuf.store)).ordre) !== JSON.stringify([v.r1.cache, v.r2.cache])) {
    failures.push(`with no registry the device kept ${JSON.stringify(coquilles(neuf.store))}, want the one older shell kept`);
  } else ok('with no registry yet, the one older shell the device holds is kept as the previous one');
}
await deuxVersions();

const badTemplate = join(work, 'twice.template.js');
writeFileSync(badTemplate, `${readFileSync(TEMPLATE, 'utf8')}\n// __VERSION__ named twice\n`);
const d = copy('d');
const rd = run(d, ['--template', badTemplate]);
if (rd.status !== 1 || !rd.stderr.includes('not exactly once')) failures.push(`a template naming a placeholder twice was not refused (exit ${rd.status})`);
else ok('a template that names a placeholder twice is refused');

const e = copy('e');
rmSync(join(e, '_expo/static/js/web/index-0f1e2d3c.js'));
const re = run(e);
if (re.status !== 1 || !re.stderr.includes('missing file')) failures.push(`a page loading a missing script was not refused (exit ${re.status})`);
else ok('a page whose index.html loads a missing script is refused');

rmSync(work, { recursive: true, force: true });
if (failures.length > 0) {
  console.error(`web-offline-shell-proof FAILED — ${failures.length} case(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('web-offline-shell-proof OK — the shell precaches exactly the page, versions by its bytes, keeps the release it replaces, and refuses what it cannot build');
