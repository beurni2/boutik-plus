#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { runScanGate } from './scan.mjs';

/**
 * CI gate: proof-honesty (B+I-09).
 * « Proof-of-access MUST be described honestly and MUST NOT be presented as
 * proof of ownership, authenticity, or current quantity. »
 *
 * A photo shows that someone could reach the article when it was taken —
 * nothing more. The violation is CO-OCCURRENCE, on one line, within 60
 * characters and in either order, of a proof word (photo · image · preuve ·
 * vidéo · cliché) with a claim the photo cannot carry: authenticity, a
 * guarantee or certificate, an « original » product, ownership, stock that is
 * there now, « the same article » or « what you will receive ». An identifier
 * that names a proof OF one of those (proofOfOwnership) fails too.
 *
 * Tuned so honest work never breaks: the claim words are FRENCH product
 * claims, ended by a letter look-ahead (JavaScript's \b does not see « é »),
 * so an English comment saying a stand-in is « certified » against its bounds,
 * a « proprietary » format or an « original image » never trips it.
 */

/* Run the gate only when EXECUTED, not when imported: `fr-pattern-coverage`
   imports PATTERNS to prove each one is exercised by a fixture and matches the
   checked-in roster. */
const isMainModule = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;

const PREUVE = String.raw`photos?|images?|preuves?|vid[ée]os?|clich[ée]s?`;
const NON_LETTRE = String.raw`(?![a-zA-ZÀ-ÿ])`;
const CLAIM =
  String.raw`authenti\w*|garanti\w*|certifi[ée]e?s?${NON_LETTRE}|(?:produit|article)s?\s+origina(?:l|le|les|ux)${NON_LETTRE}` +
  String.raw`|propri[ée]taire|propri[ée]t[ée]s?${NON_LETTRE}|stock\s+r[ée]el|en\s+stock|vrai\s+produit|m[êe]me\s+(?:article|produit)` +
  String.raw`|ce\s+que\s+vous\s+(?:allez\s+)?recev`;

export const PATTERNS = [
  { name: 'proof word→claim it cannot carry (fr)', regex: new RegExp(`(?<![\\w])(?:${PREUVE})[^\\n]{0,60}(?:${CLAIM})`, 'i') },
  { name: 'claim it cannot carry→proof word (fr)', regex: new RegExp(`(?:${CLAIM})[^\\n]{0,60}(?<![\\w])(?:${PREUVE})`, 'i') },
  { name: 'proof-of-claim identifier', regex: /(proof|preuve)[_-]?(?:of|de|d)?[_-]?(?:authenti|ownership|propri[ée]t|stock)/i },
];

if (isMainModule) {
  runScanGate({
    gateName: 'proof-honesty',
    invariant: 'B+I-09 proof-of-access is never presented as proof of ownership, authenticity or current quantity',
    patterns: PATTERNS,
  });
}
