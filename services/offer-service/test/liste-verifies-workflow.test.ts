import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { attestedTier, parseAttestedSuppliers } from '../src/attested-suppliers.js';

/**
 * ═══ THE FOUNDER'S SUPPLIER LIST IS CHECKED BEFORE THE NEW CODE GOES LIVE ═══
 *
 * The service reads VERIFIED_SUPPLIERS split on new lines and commas only; a
 * piece with a space inside, or anything that is not a supplier number,
 * matches nobody. A list typed with spaces between numbers would therefore
 * drop every supplier he vouched for, without a word. So offer-deploy reads
 * the list the same way BEFORE its Worker deploy and stops the release on a
 * piece the service would drop, naming its position and never its value.
 *
 * The steps are read from the workflow file inside each test (a missing step
 * is a red test) and RUN under the real bash and node. Only `pnpm` is stood
 * in, for the attestation step's one call: `pnpm exec wrangler secret put
 * VERIFIED_SUPPLIERS`, which reads the value on its standard input; its call
 * and that value are written down, and any other call is written down as NOT
 * EXPECTED. It models nothing else.
 */

const RACINE = join(import.meta.dirname, '../../..');
const LIGNES = readFileSync(join(RACINE, '.github/workflows/offer-deploy.yml'), 'utf8').split('\n');
const CONTROLE = "Check the founder's supplier list reads the way the service reads it (count only)";
const DEPLOI = 'Deploy to Cloudflare Workers';
const ATTESTATION = "Write the founder's supplier attestations onto the Worker";

/** The steps of the workflow's one steps: list, each as its lines (indent 6 items). */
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
const TOUTES = etapes(LIGNES);
const rangDe = (nom: string): number => TOUTES.findIndex((p) => nomDe(p) === nom);
function etape(nom: string): string[] {
  const rang = rangDe(nom);
  expect(rang, `step « ${nom} »`).toBeGreaterThanOrEqual(0);
  return TOUTES[rang]!;
}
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
/** The step's env: block, as its lines. */
function envDe(pas: string[]): string[] {
  const i = pas.findIndex((l) => /^ {8}env:\s*$/.test(l));
  if (i < 0) return [];
  const out: string[] = [];
  for (const l of pas.slice(i + 1)) {
    if (!/^ {10}\S/.test(l)) break;
    out.push(l.trim());
  }
  return out;
}

const FAUX_PNPM = `#!/usr/bin/env bash
if [ "$*" = "exec wrangler secret put VERIFIED_SUPPLIERS" ]; then
  cat > "$FAUX_RECU"
  echo "pnpm $*" >> "$FAUX_JOURNAL"
  exit 0
fi
echo "pnpm $* (NOT EXPECTED)" >> "$FAUX_JOURNAL"
exit 1
`;

/** `recu`: the value handed to Cloudflare, byte for byte; undefined when nothing was. */
interface Jeu { code: number; sortie: string; journal: string[]; recu: string | undefined }
const JETON = 'test-jeton-cloudflare-b21';

/** Runs a step's own script under bash, the pnpm stand-in first on PATH. */
async function jouer(pas: string[], liste: string | undefined): Promise<Jeu> {
  const ici = mkdtempSync(join(tmpdir(), 'liste-verifies-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), FAUX_PNPM, { mode: 0o755 });
    mkdirSync(join(ici, 'services/offer-service'), { recursive: true });
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    const recu = join(ici, 'recu');
    const dossier = pas.map((l) => /^ {8}working-directory:\s*(.*?)\s*$/.exec(l)).find((m) => m !== null)?.[1];
    const { code, sortie } = await new Promise<{ code: number; sortie: string }>((resolve) => {
      const enfant = execFile(
        'bash',
        ['-c', scriptDe(pas)],
        {
          cwd: dossier === undefined ? ici : join(ici, dossier),
          env: {
            PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: ici, FAUX_JOURNAL: journal, FAUX_RECU: recu,
            CLOUDFLARE_API_TOKEN: JETON,
            // GitHub hands an unset secret to the step as an empty string.
            VERIFIED_SUPPLIERS: liste ?? '',
          },
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          resolve(err === null ? { code: 0, sortie: `${stdout}${stderr}` } : { code: typeof err.code === 'number' ? err.code : 1, sortie: `${stdout}${stderr}` });
        },
      );
      enfant.stdin?.end();
    });
    return { code, sortie, journal: readFileSync(journal, 'utf8').split('\n').filter(Boolean), recu: existsSync(recu) ? readFileSync(recu, 'utf8') : undefined };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const erreur = (n: number, de: number): string =>
  `::error title=Supplier list::number ${n} of ${de} in VERIFIED_SUPPLIERS is not a supplier number (letters, digits and dashes only). Put one number per line, or a comma between numbers; a space inside a piece is not a separator.`;
const LONG = `F-${'1'.repeat(255)}`;

/** Lists the service reads whole, with how many numbers each holds. */
const BONNES: ReadonlyArray<readonly [string, number]> = [
  ['F-0001\nF-0002\n', 2],
  ['F-0001,F-0002', 2],
  [' F-0001 , F-0002 ,, ', 2],
  ['F-0001\r\n F-0002\r\n\r\n', 2],
  ['F-0001,\nF-0002', 2],
  // A lone carriage return (an old phone's line end) is a separator too.
  ['F-0001\rF-0002', 2],
  ['F-0012', 1],
  ['supplier-founder-001\nF-0013', 2],
];
/** Lists with a piece the service drops, with the positions the run must name. */
const MAUVAISES: ReadonlyArray<readonly [string, number[], number]> = [
  ['F-0001 F-0002', [1], 1],
  ['F-0003\nF-0001 F-0002', [2], 2],
  ['F_0001,F-0002', [1], 2],
  ['É-1\nF-0002', [1], 2],
  ['F-0001\tF-0002,F-0003', [1], 2],
  [`F-0001,${LONG}6,F-0002`, [2], 3],
  ['F-0001;F-0002,F-0003 x', [1, 2], 2],
];

describe('the founder\'s supplier list, checked before the release', () => {
  it('runs before the Worker deploy, reads only the list, writes nothing and calls no deploy tool', () => {
    const rang = rangDe(CONTROLE);
    expect(rang, `step « ${CONTROLE} »`).toBeGreaterThanOrEqual(0);
    expect(rang).toBeLessThan(rangDe(DEPLOI));
    expect(rang).toBeLessThan(rangDe(ATTESTATION));
    const pas = etape(CONTROLE);
    expect(envDe(pas)).toEqual(['VERIFIED_SUPPLIERS: ${{ secrets.VERIFIED_SUPPLIERS }}']);
    expect(pas.some((l) => /^ {8}(if|continue-on-error):/.test(l)), 'never skipped, never allowed to fail').toBe(false);
    const script = scriptDe(pas);
    expect(script).not.toMatch(/\bwrangler\b|\bpnpm\b|\bcurl\b/);
    // The value is read once and never printed: the only things the run prints are a position and a count.
    expect(script.match(/process\.env\.VERIFIED_SUPPLIERS/g)).toHaveLength(1);
    expect([...new Set([...script.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]))].sort()).toEqual(['VERIFIED_SUPPLIERS', 'n', 'pieces.length']);
    expect(script).not.toMatch(/\becho\b[^\n]*\$\{?VERIFIED_SUPPLIERS/);
  });

  it('unset is a plain note, never a red: the attestation step says what it means', async () => {
    for (const vide of [undefined, '']) {
      const j = await jouer(etape(CONTROLE), vide);
      expect(j.code, JSON.stringify(vide)).toBe(0);
      expect(j.sortie).not.toContain('::error');
      expect(j.journal).toEqual([]);
    }
  });

  it('a list set to nothing but separators passes with a warning: no supplier is counted as checked', async () => {
    const j = await jouer(etape(CONTROLE), ' , \n ,');
    expect(j.code).toBe(0);
    expect(j.sortie).toContain('::warning title=Supplier list::VERIFIED_SUPPLIERS is set but holds no supplier number: no supplier is counted as checked.');
    expect(j.sortie).toContain('the list holds 0 supplier number(s)');
    expect(j.sortie).not.toContain('::error');
    expect(parseAttestedSuppliers(' , \n ,')).toEqual([]);
  });

  it('a list the service reads whole passes, with its count and no number printed', async () => {
    for (const [liste, n] of BONNES) {
      const j = await jouer(etape(CONTROLE), liste);
      expect(j.code, JSON.stringify(liste)).toBe(0);
      expect(j.sortie, JSON.stringify(liste)).toContain(`the list holds ${n} supplier number(s), each one read as the service reads it`);
      expect(j.sortie).not.toContain('::error');
      for (const id of parseAttestedSuppliers(liste)) expect(j.sortie, id).not.toContain(id);
      expect(j.journal).toEqual([]);
    }
  });

  it('a piece the service would drop stops the release, named by its position only', async () => {
    for (const [liste, positions, total] of MAUVAISES) {
      const j = await jouer(etape(CONTROLE), liste);
      expect(j.code, JSON.stringify(liste)).not.toBe(0);
      const erreurs = j.sortie.split('\n').filter((l) => l.startsWith('::error'));
      expect(erreurs, JSON.stringify(liste)).toEqual(positions.map((p) => erreur(p, total)));
      for (const morceau of liste.split(/[\r\n,]+/).map((p) => p.trim()).filter(Boolean)) {
        expect(j.sortie, morceau).not.toContain(morceau);
      }
      expect(j.journal).toEqual([]);
    }
  });

  it('the run and the service agree: it passes exactly when the service matches every piece', async () => {
    for (const [liste, n] of BONNES) expect(parseAttestedSuppliers(liste), JSON.stringify(liste)).toHaveLength(n);
    for (const [liste, positions, total] of MAUVAISES) {
      expect(parseAttestedSuppliers(liste), JSON.stringify(liste)).toHaveLength(total - positions.length);
    }
  });

  it('the attestation step counts the same numbers and still writes the list once, piped', async () => {
    for (const [liste, n] of BONNES) {
      const j = await jouer(etape(ATTESTATION), liste);
      expect(j.code, JSON.stringify(liste)).toBe(0);
      expect(j.sortie).toContain(`attesting ${n} supplier number(s)`);
      expect(j.sortie).not.toContain(JETON);
      for (const id of parseAttestedSuppliers(liste)) expect(j.sortie, id).not.toContain(id);
      expect(j.journal).toEqual(['pnpm exec wrangler secret put VERIFIED_SUPPLIERS']);
      expect(j.recu, 'the service is given his list, whole').toBe(liste);
    }
  });

  /**
   * VERIFIE-VU-1 — a deploy never deletes a Worker's secret (Cloudflare,
   * `wrangler deploy`: « Secrets are never deleted by a deployment »). With no
   * list on GitHub the service therefore goes on with the last one it was
   * given: the run must not tell him that nobody is counted as checked.
   */
  it('unset writes nothing, and says that the service keeps the last list it was given', async () => {
    for (const vide of [undefined, '']) {
      const j = await jouer(etape(ATTESTATION), vide);
      expect(j.code, JSON.stringify(vide)).toBe(0);
      expect(j.journal, 'nothing is written on the Worker').toEqual([]);
      expect(j.sortie).toContain('::warning title=Supplier list::VERIFIED_SUPPLIERS is not set on GitHub: this release writes no list, and the service keeps the last one it was given.');
      expect(j.sortie).not.toMatch(/no supplier is|provisional|Option B/i);
    }
  });

  it('the guide’s way to empty the list, one line that is nobody’s number: the release takes it, writes it, and nobody is counted as checked', async () => {
    const guide = readFileSync(join(RACINE, 'docs/runbooks/FOURNISSEURS-VERIFIES.md'), 'utf8');
    const mot = 'personne';
    expect(guide).toContain(`Write a list of one line, \`${mot}\`, and release it.`);
    const controle = await jouer(etape(CONTROLE), mot);
    expect(controle.code).toBe(0);
    expect(controle.sortie).toContain('the list holds 1 supplier number(s)');
    const ecrit = await jouer(etape(ATTESTATION), mot);
    expect(ecrit.journal).toEqual(['pnpm exec wrangler secret put VERIFIED_SUPPLIERS']);
    expect(ecrit.recu, 'the word itself reaches the service').toBe(mot);
    for (const id of ['F-0001', 'F-0002', 'supplier-founder-001']) {
      expect(attestedTier(id, { VERIFIED_SUPPLIERS: mot }), id).toBe('provisional');
    }
  });
});
