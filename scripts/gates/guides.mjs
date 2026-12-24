#!/usr/bin/env node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * GUIDES-URGENCE-1 — an emergency guide says true button names, and no case of
 * the rule book is forgotten.
 *
 * A guide is followed word for word on a bad day. A button renamed since makes
 * its step impossible, and nothing else on the board reads a guide.
 *
 *  1. Every « … » in a guide is a text of the app's catalog: the whole text, or
 *     its beginning when the quote ends with « … ». Where the catalog has a
 *     {word} the screen fills in, the guide writes … or an example with a digit
 *     in it: any other word there would be a sentence no screen says. A
 *     beginning holds ten characters or more: a shorter one begins many texts.
 *     ROLLBACK.md and RESTAURATION.md are left out: they also quote what a
 *     GitHub run prints.
 *  2. Every case the Execution Contract lists in §5 is in README.md, word for word.
 *
 * Usage: guides.mjs [<guides folder>]
 * Exit 0 · 1 a guide breaks a rule · 2 nothing could be read, so nothing was checked.
 */
const DIR = process.argv[2] ?? 'docs/runbooks';
const CATALOG = 'apps/supplier-app/i18n/catalog.json';
const CONTRACT = 'docs/Ecosystem-Engineering-Execution-Contract.md';
const ALSO_QUOTE_RUNS = new Set(['ROLLBACK.md', 'RESTAURATION.md']);

const cannotRun = (why) => {
  console.error(`guides ERROR — ${why}: nothing was checked`);
  process.exit(2);
};
/** The catalog writes ’ as well as ', and a no-break space here and there. */
const plain = (s) => s.replaceAll('’', "'").replace(/\s+/g, ' ').trim();

let texts;
let contract;
let guides;
try {
  texts = JSON.parse(readFileSync(CATALOG, 'utf8')).map((e) => plain(e.fr));
  contract = readFileSync(CONTRACT, 'utf8');
  guides = readdirSync(DIR).filter((f) => f.endsWith('.md') && !ALSO_QUOTE_RUNS.has(f)).sort()
    .map((f) => ({ name: f, text: readFileSync(join(DIR, f), 'utf8') }));
} catch (err) {
  cannotRun(String(err));
}

const whole = texts.map((t) => new RegExp(`^${t.split(/\{[^}]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`));
const starts = texts.map((t) => t.split('{')[0]);
const filled = (word) => word === '…' || (word.length <= 20 && /[0-9]/.test(word));
const beginning = (quote) => (quote.endsWith('…') ? quote.slice(0, -1).trim() : '');
const onScreen = (quote) =>
  whole.some((re) => re.exec(quote)?.slice(1).every(filled) ?? false) ||
  (beginning(quote).length >= 10 && starts.some((s) => s.startsWith(beginning(quote))));

const failures = [];
let quotes = 0;
for (const { name, text } of guides) {
  text.split('\n').forEach((line, i) => {
    // « opens, » closes: a quote inside a quote would leave the outer one unread.
    if (/«[^»]*«/.test(line) || (line.match(/«/g) ?? []).length !== (line.match(/»/g) ?? []).length) {
      failures.push(`${name}:${i + 1} a « » inside another, or left open: quote its beginning and end it with …`);
      return;
    }
    for (const [, raw] of line.matchAll(/«([^«»]*)»/g)) {
      const quote = plain(raw);
      if (quote === '') continue; // « » on its own: the guide speaks of the marks
      quotes += 1;
      if (!onScreen(quote)) failures.push(`${name}:${i + 1} no screen says « ${quote} »`);
    }
  });
}
if (quotes === 0) cannotRun(`no « … » in the guides of ${DIR}`);

const section = contract.split(/^## /m).find((s) => s.startsWith('5. Production runbook registry')) ?? '';
const cases = [...section.matchAll(/^- \*\*[^*]+:\*\* (.+)$/gm)]
  .flatMap(([, list]) => list.replaceAll('**', '').replace(/\.$/, '').split(' · ')).map(plain);
if (cases.length === 0) cannotRun(`no case under §5 of ${CONTRACT}`);
const registry = plain(guides.find((g) => g.name === 'README.md')?.text ?? '');
for (const c of cases) if (!registry.includes(`| ${c} |`)) failures.push(`README.md does not list the case « ${c} » (Execution Contract §5)`);

if (failures.length > 0) {
  console.error(`guides FAILED — ${failures.length}:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`guides OK — ${quotes} quoted text(s) in ${guides.length} guide(s), all on a screen; ${cases.length} case(s) of §5, all listed`);
