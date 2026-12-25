#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

/**
 * COQUILLE-WEB-1 (AUDIT-B+2 F-85) — writes <dist>/sw.js from
 * apps/supplier-app/sw.template.js after a web export (both deploy workflows
 * run it between the export and the upload).
 *
 *   · PRECACHE = index.html + the scripts/styles index.html references +
 *     every other script of the page + the font files: what the page needs
 *     to open with no network. A section loaded later (`import()`) is its own
 *     script, named by no tag in index.html; this release's cache holds only
 *     what is fetched here (activation keeps one older shell beside it for
 *     pages left open, never more — COQUILLE-DEUX-VERSIONS), so a section not
 *     fetched here would not open offline.
 *   · VERSION  = sha-256 over every file the worker may serve (path + bytes),
 *     so any changed byte is a new worker and a fresh cache.
 *   · SONNERIE = the two texts of the new-order notification, from the app's
 *     own catalog: the worker shows them with no page open to ask (SONNERIE-1).
 *
 * It refuses (exit 1, nothing written) a template whose placeholders do not
 * appear exactly once, a reference index.html makes to a missing file, a
 * catalog without one of the two texts, or a result that does not compile as
 * a script. Exit 2 = no dist to work on.
 *
 * Usage: web-offline-shell.mjs <distDir> [--template <file>] [--catalog <file>]
 */
const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'supplier-app');
const dist = process.argv[2];
const option = (name, otherwise) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? otherwise : process.argv[at + 1];
};
const templatePath = option('--template', join(app, 'sw.template.js'));
const catalogPath = option('--catalog', join(app, 'i18n', 'catalog.json'));

if (!dist || !existsSync(join(dist, 'index.html'))) {
  console.error(`web-offline-shell ERROR — no index.html in ${dist ?? '(no dist given)'}`);
  process.exit(2);
}

const walk = (dir) =>
  readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : [relative(dist, p).split('\\').join('/')];
  });
const NOT_SERVED_BY_THE_WORKER = new Set(['sw.js', '_headers', 'metadata.json']);
const served = walk(dist).filter((f) => !NOT_SERVED_BY_THE_WORKER.has(f)).sort();

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const referenced = [...html.matchAll(/(?:src|href)="\/?([^"?#]+\.(?:js|css))"/g)].map((m) => m[1]);
const missing = referenced.filter((f) => !served.includes(f));
if (referenced.length === 0 || missing.length > 0) {
  console.error(`web-offline-shell FAILED — index.html references ${referenced.length === 0 ? 'no script' : `missing file(s): ${missing.join(', ')}`}`);
  process.exit(1);
}
const fonts = served.filter((f) => /\.(ttf|otf|woff2?)$/i.test(f));
const sections = served.filter((f) => /^_expo\/static\/js\/web\/[^/]+\.js$/.test(f) && !referenced.includes(f));
const precache = ['index.html', ...referenced, ...sections, ...fonts];

const hash = createHash('sha256');
for (const f of served) {
  hash.update(f);
  hash.update('\0');
  hash.update(readFileSync(join(dist, f)));
  hash.update('\0');
}
const version = hash.digest('hex').slice(0, 16);

const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
const text = (key) => {
  const fr = catalog.find((e) => e.key === key)?.fr;
  if (!fr) {
    console.error(`web-offline-shell FAILED — the catalog has no text for ${key}`);
    process.exit(1);
  }
  return fr;
};
const ring = { titre: text('sonnerie.notif_titre'), texte: text('sonnerie.notif_texte') };

const template = readFileSync(templatePath, 'utf8');
for (const ph of ['__VERSION__', '__PRECACHE__', '__SONNERIE__']) {
  const n = template.split(ph).length - 1;
  if (n !== 1) {
    console.error(`web-offline-shell FAILED — the template names ${ph} ${n} time(s), not exactly once`);
    process.exit(1);
  }
}
// The texts go in through a function: a « $ » in one would otherwise be read as a pattern.
const sw = template
  .replace('__VERSION__', version)
  .replace('__PRECACHE__', JSON.stringify(precache))
  .replace('__SONNERIE__', () => JSON.stringify(ring));
try {
  new Script(sw, { filename: 'sw.js' });
} catch (err) {
  console.error(`web-offline-shell FAILED — the filled worker does not compile: ${String(err)}`);
  process.exit(1);
}
writeFileSync(join(dist, 'sw.js'), sw);
console.log(`web-offline-shell OK — ${join(dist, 'sw.js')} version ${version}, ${precache.length} file(s) precached: ${precache.join(', ')}`);
