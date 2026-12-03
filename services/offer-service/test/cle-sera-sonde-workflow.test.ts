import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * offer-deploy's check that Séra accepts Boutik+'s intake key on Boutik+'s
 * door and refuses it on Shop+'s, run under bash as the runner would run it.
 * Every answer Séra can give — the two expected ones, a refusal, an outage,
 * no answer at all — must end in the line that names it, and never print the
 * key or Séra's address.
 *
 * Only `curl` is stood in (it would reach Séra). bash is the real one, and
 * the script is read from the workflow file inside each test, so a missing
 * step is a red test.
 */

const RACINE = join(import.meta.dirname, '../../..');
const lire = (f: string): string[] => readFileSync(join(RACINE, '.github/workflows', f), 'utf8').split('\n');

/** The steps of a workflow's one steps: list, each as its lines (indent 6 items). */
function etapes(ls: string[]): string[][] {
  const at = ls.findIndex((l) => /^ {4}steps:\s*$/.test(l));
  expect(at, 'steps:').toBeGreaterThanOrEqual(0);
  const out: string[][] = [];
  for (const l of ls.slice(at + 1)) {
    if (/^ {6}- /.test(l)) out.push([l]);
    else if (l.trim() !== '' && l.search(/\S/) <= 6) { if (/^ {6}#/.test(l)) continue; break; }
    else if (out.length) out[out.length - 1]!.push(l);
  }
  return out;
}
const nomDe = (pas: string[]): string => pas[0]!.match(/^ {6}- name:\s*(.*)$/)?.[1]?.trim() ?? '';
/** A step's `run: |` block, dedented. */
function scriptDe(pas: string[]): string {
  const i = pas.findIndex((l) => /^ {8}run: \|\s*$/.test(l));
  expect(i, `run: | in « ${nomDe(pas)} »`).toBeGreaterThanOrEqual(0);
  const corps: string[] = [];
  for (const l of pas.slice(i + 1)) {
    if (l.trim() !== '' && l.search(/\S/) < 10) break;
    corps.push(l.slice(10));
  }
  return corps.join('\n');
}
function etape(f: string, nom: string): { pas: string[]; rang: number; toutes: string[][] } {
  const toutes = etapes(lire(f));
  const rang = toutes.findIndex((p) => nomDe(p) === nom);
  expect(rang, `step « ${nom} » in ${f}`).toBeGreaterThanOrEqual(0);
  return { pas: toutes[rang]!, rang, toutes };
}

// Séra's stand-in. It answers each door with the code the test gives it, or
// with nothing at all (« perdu »: curl's own failure, which -w still writes
// as 000). Every call is written down: method, door, how the key came, body.
const FAUX_CURL = `#!/usr/bin/env bash
set -u
methode=GET; url=""; corps=""; cle="aucune"
while [ $# -gt 0 ]; do
  case "$1" in
    -X) methode="$2"; shift 2 ;;
    -H) case "$2" in "Authorization: Bearer "*) if [ "\${2#Authorization: Bearer }" = "$FAUX_CLE" ]; then cle="la-cle"; else cle="autre"; fi ;; esac; shift 2 ;;
    -d) corps="$2"; shift 2 ;;
    -o|-w|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
porte="\${url#"$FAUX_BASE"}"
echo "$methode $porte $cle $corps" >> "$FAUX_JOURNAL"
case "$porte" in
  /intake/funding) reponse="$FAUX_FUNDING" ;;
  /intake/readiness) reponse="$FAUX_READINESS" ;;
  *) reponse=404 ;;
esac
if [ "$reponse" = "perdu" ]; then printf 000; exit 28; fi
printf '%s' "$reponse"
`;

interface Jeu { code: number; sortie: string; journal: string[] }

function jouer(script: string, env: Record<string, string>, evenement: unknown = {}): Jeu {
  const ici = mkdtempSync(join(tmpdir(), 'sonde-jeu-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'curl'), FAUX_CURL, { mode: 0o755 });
    const ev = join(ici, 'evenement.json');
    writeFileSync(ev, JSON.stringify(evenement));
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    let code = 0;
    let sortie = '';
    try {
      sortie = execFileSync('bash', ['-c', script], {
        env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: ici, GITHUB_EVENT_PATH: ev, FAUX_JOURNAL: journal, ...env },
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      code = e.status ?? 1;
      sortie = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    return { code, sortie, journal: readFileSync(journal, 'utf8').split('\n').filter(Boolean) };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const SONDE = "Check that Séra accepts this key on Boutik+'s door, and only there";
const BASE = 'https://sera-intake.exemple.invalid';
const CLE = 'k3y-b0u7-0nly-4d2a8f';

function sonder(readiness: string, funding: string, sans: Partial<Record<'base' | 'cle', true>> = {}): Jeu {
  const { pas } = etape('offer-deploy.yml', SONDE);
  return jouer(scriptDe(pas), {
    SERA_INTAKE_BASE: sans.base ? '' : `${BASE}/`,
    SERA_INTAKE_SECRET: sans.cle ? '' : CLE,
    FAUX_BASE: BASE,
    FAUX_CLE: CLE,
    FAUX_READINESS: readiness,
    FAUX_FUNDING: funding,
  });
}

/** Neither the key nor Séra's address ever reaches the log. */
function rienDeSecret(j: Jeu): void {
  expect(j.sortie).not.toContain(CLE);
  expect(j.sortie).not.toContain('exemple.invalid');
}

describe('offer-deploy — the release checks Séra holds its key, on its own door only', () => {
  it('runs after the key is armed and after every other check, behind production: the last step before the always-run rewind-key check, which is the final step', () => {
    const ls = lire('offer-deploy.yml');
    expect(ls.some((l) => /^ {4}environment:\s*production\s*$/.test(l))).toBe(true);
    const { rang, toutes } = etape('offer-deploy.yml', SONDE);
    const arme = toutes.findIndex((p) => /^Arm the Séra intake key/.test(nomDe(p)));
    expect(arme).toBeGreaterThanOrEqual(0);
    expect(rang).toBeGreaterThan(arme);
    const { pas: cleOubliee, rang: fin } = etape('offer-deploy.yml', 'A rewind key left on the service turns this run red (names only)');
    expect(fin).toBe(toutes.length - 1);
    expect(rang).toBe(fin - 1);
    expect(cleOubliee.filter((l) => /^ {8}if:/.test(l))).toEqual(['        if: always()']);
  });

  it('400 on its own door and 401 on Shop+\'s: the key is right, and the release stays green', () => {
    const j = sonder('400', '401');
    expect(j.code).toBe(0);
    expect(j.sortie).toContain('KEY OK');
    expect(j.journal).toEqual(['POST /intake/readiness la-cle {}', 'POST /intake/funding la-cle {}']);
    rienDeSecret(j);
  });

  it('401 on its own door: Séra does not hold this key, said by name', () => {
    const j = sonder('401', '401');
    expect(j.code).toBe(1);
    expect(j.sortie).toContain('::error title=Cle Sera refusee::');
    rienDeSecret(j);
  });

  it('an outage or no answer on its own door is « could not be checked », never a wrong key', () => {
    for (const own of ['503', '500', '404', 'perdu']) {
      const j = sonder(own, '401');
      expect(j.code, own).toBe(1);
      expect(j.sortie, own).toContain('::error title=Cle Sera non verifiee::');
      expect(j.sortie, own).not.toContain('KEY OK');
      expect(j.sortie, own).not.toContain('Cle Sera refusee');
      rienDeSecret(j);
    }
  });

  it('400 on Shop+\'s door too: the key opens both doors, said by name', () => {
    const j = sonder('400', '400');
    expect(j.code).toBe(1);
    expect(j.sortie).toContain('::error title=Cle Sera trop large::');
    rienDeSecret(j);
  });

  it('an outage or no answer on Shop+\'s door is « could not be checked », never « too wide »', () => {
    for (const other of ['503', '500', '404', 'perdu']) {
      const j = sonder('400', other);
      expect(j.code, other).toBe(1);
      expect(j.sortie, other).toContain('::error title=Cle Sera non verifiee::Séra answered HTTP');
      expect(j.sortie, other).toContain("on Shop+'s door");
      expect(j.sortie, other).not.toContain('trop large');
      expect(j.sortie, other).not.toContain('KEY OK');
      rienDeSecret(j);
    }
  });

  it('with no Séra address or no key, it warns, asks Séra nothing, and leaves the release green', () => {
    for (const sans of [{ base: true }, { cle: true }] as const) {
      const j = sonder('400', '401', sans);
      expect(j.code).toBe(0);
      expect(j.sortie).toContain('::warning title=Cle Sera non verifiee::');
      expect(j.journal).toEqual([]);
      rienDeSecret(j);
    }
  });
});
