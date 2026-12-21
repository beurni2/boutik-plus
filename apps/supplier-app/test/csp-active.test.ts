import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CSP-ACTIVE — both pages ship their content policy ENFORCED, not only
 * reported. The file is read the way Cloudflare Pages reads it: the `/*`
 * rule's lines, and a header named twice joined with ", " (the Pages parser
 * in the repo's own wrangler does exactly that); the browser then reads each
 * comma-separated part as a policy of its own, every one enforced.
 *
 * The policy is pinned whole: it is the one both pages were walked under in
 * a browser before it was switched on. Loosening it, or tightening it, is a
 * new look first.
 */
const fichier = readFileSync(join(import.meta.dirname, '..', 'public', '_headers'), 'utf8');

function regle(texte: string, chemin: string): Map<string, string> {
  const enTetes = new Map<string, string>();
  let dedans = false;
  for (const ligne of texte.split('\n')) {
    if (ligne.trim() === '' || ligne.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(ligne)) {
      dedans = ligne.trim() === chemin;
      continue;
    }
    if (!dedans) continue;
    const i = ligne.indexOf(':');
    const nom = ligne.slice(0, i).trim().toLowerCase();
    const valeur = ligne.slice(i + 1).trim();
    const avant = enTetes.get(nom);
    enTetes.set(nom, avant === undefined ? valeur : `${avant}, ${valeur}`);
  }
  return enTetes;
}

function politiques(valeur: string | undefined): Map<string, string>[] {
  return (valeur ?? '').split(',').map((p) => {
    const directives = new Map<string, string>();
    for (const d of p.split(';').map((x) => x.trim()).filter((x) => x !== '')) {
      const [nom = '', ...sources] = d.split(/\s+/);
      directives.set(nom.toLowerCase(), sources.join(' '));
    }
    return directives;
  });
}

const MARCHEE = new Map<string, string>([
  ['default-src', "'self'"],
  ['script-src', "'self'"],
  ['style-src', "'self' 'unsafe-inline'"],
  ['img-src', "'self' data: blob: https:"],
  ['media-src', "'self' blob: https:"],
  ['connect-src', "'self' data: blob: https:"],
  ['font-src', "'self' data:"],
  ['object-src', "'none'"],
  ['base-uri', "'none'"],
  ['form-action', "'none'"],
  ['frame-ancestors', "'none'"],
]);

describe('CSP-ACTIVE — the pages’ content policy is enforced', () => {
  const enTetes = regle(fichier, '/*');

  it('the whole policy rides the enforced header, as walked: scripts from our own files only, no eval, no inline script', () => {
    const appliquees = politiques(enTetes.get('content-security-policy'));
    const complete = appliquees.find((p) => p.has('default-src'));
    expect(complete, `enforced policies: ${enTetes.get('content-security-policy')}`).toBeDefined();
    expect(Object.fromEntries(complete ?? [])).toEqual(Object.fromEntries(MARCHEE));
  });

  it('nothing is left only reported: the report-only copy is gone', () => {
    expect(enTetes.has('content-security-policy-report-only')).toBe(false);
  });

  it('every other header line stays as it was, the anti-framing policy included', () => {
    expect(fichier).toContain("\n  Content-Security-Policy: frame-ancestors 'none'\n");
    expect(politiques(enTetes.get('content-security-policy')).filter((p) => p.get('frame-ancestors') === "'none'").length).toBe(2);
    expect(enTetes.get('x-frame-options')).toBe('DENY');
    expect(enTetes.get('x-content-type-options')).toBe('nosniff');
    expect(enTetes.get('referrer-policy')).toBe('strict-origin');
    expect([...enTetes.keys()].sort()).toEqual(['content-security-policy', 'referrer-policy', 'x-content-type-options', 'x-frame-options']);
  });
});
