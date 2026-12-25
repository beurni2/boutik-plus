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
 * SONNERIE-1 — and it rings it, as the phone maker does, with a push that
 * carries nothing (bounds in `sonneur`, below):
 *   · one notification, in the catalog's own two texts, with an icon the page
 *     ships; then every open page is told, and what the push itself might
 *     carry is never read;
 *   · a second order rings again, on the same line;
 *   · a tap brings the page she last had open to the front, on her orders, or
 *     opens one, and leaves no older line behind it on a phone that keeps one
 *     line per order;
 *   · the writer refuses a catalog that lacks one of the two texts.
 *
 * What it does NOT claim: how a real browser runs the worker. That was walked
 * in a real Chromium behind a Pages-style redirect (online → offline →
 * reload → deep path → redeploy) and is journalled, not re-run here — this
 * repo carries no browser driver (a new dependency is the founder's call).
 */
const FIXTURE = resolve('gates/fixtures/web-size-dist');
const TEMPLATE = resolve('apps/supplier-app/sw.template.js');
const CATALOG = resolve('apps/supplier-app/i18n/catalog.json');
const PUBLIC = resolve('apps/supplier-app/public');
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

/**
 * SONNERIE-1 — the phone, for the worker's ring: its notifications and the
 * pages open in it. BOUNDS, each as a browser has it:
 *   · `matchAll` hands back windows only when asked for them, and the pages
 *     this worker does not control only when asked for those too (a page
 *     opened before the worker took over is one); the last used comes first;
 *   · a notification shown under a tag already on screen takes its place, in
 *     silence unless `renotify`; `renotify` with no tag is refused. `empile`
 *     is the iPhone: tags unknown, one line per ring (WebKit bug 258922);
 *   · `refuse` is a browser that does not carry the tap out: bringing a page to
 *     the front, or opening one, is refused;
 *   · nothing here is instant: what a browser answers later comes later, so a
 *     worker that does not wait is seen not waiting.
 */
function sonneur(sw, { pages = [], empile = false, refuse = false } = {}) {
  const listeners = {};
  /** What the phone and its pages saw, in order. */
  const vu = [];
  let affichees = [];
  let alertes = 0;
  const plusTard = () => new Promise((r) => setTimeout(r, 1));
  const permis = async () => {
    await plusTard();
    if (refuse) throw new Error('InvalidAccessError');
  };
  const self = {
    location: { href: `${ORIGIN}/sw.js` },
    addEventListener: (type, fn) => void (listeners[type] = fn),
    registration: {
      showNotification: async (titre, options = {}) => {
        await plusTard();
        if (options.renotify === true && !options.tag) throw new TypeError('renotify without a tag');
        const meme = empile || !options.tag ? undefined : affichees.find((n) => n.options.tag === options.tag);
        if (meme === undefined || options.renotify === true) alertes += 1;
        affichees = affichees.filter((n) => n !== meme);
        const n = { titre, options, close: () => void (affichees = affichees.filter((x) => x !== n)) };
        affichees.push(n);
        vu.push('notification');
      },
      getNotifications: async () => {
        await plusTard();
        return [...affichees];
      },
    },
    clients: {
      matchAll: async (o) => {
        await plusTard();
        if (o?.type !== 'window') return [];
        return pages.filter((p) => p.controlee || o.includeUncontrolled === true).map((p) => ({
          postMessage: (m) => void vu.push(`${p.nom} : ${JSON.stringify(m)}`),
          focus: async () => {
            await permis();
            vu.push(`${p.nom} : devant`);
          },
        }));
      },
      openWindow: async (url) => {
        await permis();
        vu.push(`nouvelle page : ${url}`);
      },
    },
  };
  runInNewContext(sw, { self, URL, Promise, JSON });
  /** One event, over once what the worker asked to wait for is over. */
  const jouer = async (type, event) => {
    let fini;
    event.waitUntil = (p) => void (fini = p);
    listeners[type]?.(event);
    await fini;
  };
  return {
    vu,
    affichees: () => affichees,
    alertes: () => alertes,
    // The ring carries nothing; a worker that looked inside would be told so.
    pousser: () => jouer('push', { get data() { throw new Error('the ring was opened: it carries nothing'); } }),
    toucher: (n) => jouer('notificationclick', { notification: n }),
  };
}

async function laSonnerie(sw) {
  const catalogue = JSON.parse(readFileSync(CATALOG, 'utf8'));
  const fr = (cle) => catalogue.find((e) => e.key === cle)?.fr;
  const deux = [{ nom: 'devant', controlee: true }, { nom: 'ancienne', controlee: false }];
  const egal = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const dire = (quoi) => JSON.stringify({ sonnerie: quoi });

  const t = sonneur(sw, { pages: deux });
  await t.pousser();
  const [n] = t.affichees();
  if (t.affichees().length !== 1 || n.titre !== fr('sonnerie.notif_titre') || n.options.body !== fr('sonnerie.notif_texte') || n.options.lang !== 'fr') {
    failures.push(`a ring showed ${JSON.stringify(t.affichees())}, want one notification in the catalog's two texts, in French`);
  } else ok('a ring that carries nothing shows one notification, in the catalog\'s own words');
  if (typeof n?.options.icon !== 'string' || !existsSync(join(PUBLIC, new URL(n.options.icon, `${ORIGIN}/sw.js`).pathname))) {
    failures.push(`the notification's icon (${n?.options.icon}) is no file the page ships`);
  } else ok('its icon is a file the page ships');
  if (!egal(t.vu, ['notification', `devant : ${dire('nouvelle')}`, `ancienne : ${dire('nouvelle')}`])) {
    failures.push(`at a ring the phone and its pages saw ${JSON.stringify(t.vu)}, want the notification first, then every open page told`);
  } else ok('the notification first, then every open page is told, the one opened before this worker too');

  await t.pousser();
  if (t.affichees().length !== 1 || t.alertes() !== 2) failures.push(`after a second ring the phone holds ${t.affichees().length} line(s) and rang ${t.alertes()} time(s), want one line, rung twice`);
  else ok('a second order rings again, on the same line');

  t.vu.length = 0;
  if (n !== undefined) await t.toucher(t.affichees()[0]);
  if (t.affichees().length !== 0 || !egal([...t.vu].sort(), [`devant : ${dire('ouvrir')}`, 'devant : devant'].sort())) {
    failures.push(`a tap left ${t.affichees().length} line(s) and did ${JSON.stringify(t.vu)}, want the page last used told and brought to the front, and it alone`);
  } else ok('a tap brings the page she last used to the front, on her orders, and opens no other');

  const ferme = sonneur(sw);
  await ferme.pousser();
  if (ferme.affichees().length === 1) await ferme.toucher(ferme.affichees()[0]);
  if (!egal(ferme.vu, ['notification', `nouvelle page : ${ORIGIN}/`])) failures.push(`with no page open, a ring then a tap did ${JSON.stringify(ferme.vu)}, want one page opened at the root`);
  else ok('with no page open the ring is shown all the same, and a tap opens the page');

  const iphone = sonneur(sw, { empile: true });
  await iphone.pousser();
  await iphone.pousser();
  if (iphone.affichees().length === 2) await iphone.toucher(iphone.affichees()[1]);
  if (iphone.alertes() !== 2 || iphone.affichees().length !== 0) failures.push(`on a phone that keeps one line per ring, two rings alerted ${iphone.alertes()} time(s) and a tap left ${iphone.affichees().length} line(s)`);
  else ok('on a phone that keeps one line per ring, one tap answers them all');

  const sourd = sonneur(sw, { pages: deux, refuse: true });
  await sourd.pousser();
  await sourd.toucher(sourd.affichees()[0]).catch(() => undefined);
  if (sourd.affichees().length !== 0) failures.push('a tap the browser did not carry out left its line on the phone');
  else ok('a tap the browser does not carry out takes its line away all the same');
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
  if (!/^[0-9a-f]{16}$/.test(version ?? '') || ['__VERSION__', '__PRECACHE__', '__SONNERIE__'].some((ph) => sw.includes(ph))) failures.push('the placeholders were not filled');
  else ok(`every placeholder filled (version ${version})`);

  const b = copy('b');
  run(b);
  if (read(b).version !== version) failures.push('the same bytes gave a different version');
  else ok('the same bytes give the same version');

  await runTheWorker(sw, failures);
  await laSonnerie(sw);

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
for (const ph of ['__VERSION__', '__PRECACHE__', '__SONNERIE__']) {
  writeFileSync(badTemplate, `${readFileSync(TEMPLATE, 'utf8')}\n// ${ph} named twice\n`);
  const rd = run(copy(`twice${ph}`), ['--template', badTemplate]);
  if (rd.status !== 1 || !rd.stderr.includes('not exactly once')) failures.push(`a template naming ${ph} twice was not refused (exit ${rd.status})`);
  else ok(`a template that names ${ph} twice is refused`);
}

const muet = join(work, 'muet.catalog.json');
for (const cle of ['sonnerie.notif_titre', 'sonnerie.notif_texte']) {
  writeFileSync(muet, JSON.stringify(JSON.parse(readFileSync(CATALOG, 'utf8')).filter((x) => x.key !== cle)));
  const f = copy(`muet-${cle}`);
  const rf = run(f, ['--catalog', muet]);
  if (rf.status !== 1 || !rf.stderr.includes(cle) || existsSync(join(f, 'sw.js'))) failures.push(`a catalog without ${cle} was not refused (exit ${rf.status})`);
  else ok(`a catalog without ${cle} is refused, and nothing is written`);
}

// « $& » means something to String.replace: a text goes in as it is written, whatever it holds.
const dollar = join(work, 'dollar.catalog.json');
writeFileSync(dollar, JSON.stringify(JSON.parse(readFileSync(CATALOG, 'utf8')).map((x) => (x.key === 'sonnerie.notif_texte' ? { ...x, fr: '1 $& 2' } : x))));
const g = copy('g');
const rg = run(g, ['--catalog', dollar]);
if (rg.status !== 0 || !read(g).sw.includes('"texte":"1 $& 2"')) failures.push(`a text holding « $& » did not go in as written (exit ${rg.status})`);
else ok('a text goes in as it is written, whatever it holds');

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
console.log('web-offline-shell-proof OK — the shell precaches exactly the page, versions by its bytes, keeps the release it replaces, rings for a new order, and refuses what it cannot build');
