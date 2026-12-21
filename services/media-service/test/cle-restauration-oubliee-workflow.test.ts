import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ═══ RESTAURATION-TRACE-3 — a rewind key left on media-service turns its
 *     release red ═══
 *
 * The photo rewind puts RESTAURATION_CLE on the media Worker for itself and
 * takes it off in its last step. A run cut off before that step, or a rollback
 * to a version that held it, leaves it there. So media-deploy ends with a step
 * that runs whatever happened before it, lists the key NAMES of the versions
 * that are live, and goes red if that one is among them. It never deletes it:
 * a rewind run may be live at that moment. (rollback.yml's own step, for both
 * services, is proven in
 * services/offer-service/test/cle-restauration-oubliee-workflow.test.ts.)
 *
 * The step is read from the workflow file inside each test (a missing step is
 * a red test) and RUN under the real bash and node. Only `pnpm` is stood in,
 * because it would reach Cloudflare:
 *   · `pnpm exec wrangler versions secret list` answers the versions that are
 *     LIVE, in wrangler 4.130.0's own layout (wrangler-dist/cli.js, the
 *     versionsSecretListHandler: for each version of the current deployment
 *     « -- Version <id> (<pct>%) secrets -- », one « Secret Name: <NAME> » per
 *     secret, then a blank line), or fails as Cloudflare does (illisible);
 *   · `pnpm exec wrangler secret list` (with or without --format json)
 *     answers a DIFFERENT list, the latest upload's, in its JSON layout: after
 *     a rollback the latest upload is not the live version, so a step reading
 *     it would miss a key that is live;
 *   · each of those calls is written down with the folder it ran in; any other
 *     call is written down as NOT EXPECTED and fails.
 * It models nothing else.
 */

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));
const lire = (f: string): string[] => readFileSync(join(RACINE, '.github/workflows', f), 'utf8').split('\n');
const ETAPE = 'A rewind key left on the service turns this run red (names only)';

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
/** One key of the step itself (indent 8), or null. */
const cleDe = (pas: string[], cle: string): string | null =>
  pas.map((l) => new RegExp(`^ {8}${cle}:\\s*(.*?)\\s*$`).exec(l)).find((m) => m !== null)?.[1] ?? null;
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
function laDerniere(f: string): { pas: string[]; rang: number; toutes: string[][] } {
  const toutes = etapes(lire(f));
  const rang = toutes.findIndex((p) => nomDe(p) === ETAPE);
  expect(rang, `step « ${ETAPE} » in ${f}`).toBeGreaterThanOrEqual(0);
  return { pas: toutes[rang]!, rang, toutes };
}

const FAUX_PNPM = `#!/usr/bin/env bash
case "$*" in
  "exec wrangler versions secret list"|"exec wrangler secret list"|"exec wrangler secret list --format json")
    echo "pnpm $* (in \${PWD#"$FAUX_RACINE"/})" >> "$FAUX_JOURNAL"
    exec node -e '
      const scene = JSON.parse(process.env.FAUX_SCENE);
      const vivantes = process.argv[1] === "versions";
      const liste = vivantes ? scene.vivantes : scene.derniere;
      if (liste === "illisible") { console.error("✘ [ERROR] A request to the Cloudflare API failed."); process.exit(1); }
      if (vivantes) {
        console.log("");
        console.log(" ⛅️ wrangler 4.130.0");
        console.log("───────────────────");
        for (const v of liste) {
          console.log("-- Version " + v.id + " (" + v.pct + "%) secrets --");
          for (const n of v.noms) console.log("Secret Name: " + n);
          console.log();
        }
      } else {
        console.log(JSON.stringify(liste.map((name) => ({ name, type: "secret_text" })), null, "  "));
      }
    ' "$3" ;;
  *) echo "pnpm $* (NOT EXPECTED)" >> "$FAUX_JOURNAL"; exit 1 ;;
esac
`;

interface Version { id: string; pct: number; noms: string[] }
/** What Cloudflare holds: the live versions, and the latest upload's list. */
interface Scene { vivantes: Version[] | 'illisible'; derniere: string[] | 'illisible' }

const V1 = '5c1f0a7e-2b9d-4e8a-9f13-7d6c4b2a1e90';
const V2 = '9e3d2c1b-8a7f-4e6d-b5c4-3a2b1c0d9e8f';
const CLE = 'RESTAURATION_CLE';
/** The scenes every release step is run against, by the other key the Worker holds. */
function scenes(autre: string): Record<'vivante' | 'seule' | 'partagee' | 'derniereSeule' | 'sans' | 'vide' | 'aucune' | 'jumelle' | 'illisible', Scene> {
  return {
    // Live, though the latest upload no longer holds it: a rollback brought it back.
    vivante: { vivantes: [{ id: V1, pct: 100, noms: [autre, CLE] }], derniere: [autre] },
    seule: { vivantes: [{ id: V1, pct: 100, noms: [CLE] }], derniere: [CLE] },
    // A gradual release: the version that holds it answers one call in ten.
    partagee: { vivantes: [{ id: V1, pct: 90, noms: [autre] }, { id: V2, pct: 10, noms: [autre, CLE] }], derniere: [autre] },
    // Only in an upload that is not live: it opens nothing.
    derniereSeule: { vivantes: [{ id: V1, pct: 100, noms: [autre] }], derniere: [autre, CLE] },
    sans: { vivantes: [{ id: V1, pct: 100, noms: [autre] }], derniere: [autre] },
    vide: { vivantes: [{ id: V1, pct: 100, noms: [] }], derniere: [] },
    aucune: { vivantes: [], derniere: [] },
    jumelle: { vivantes: [{ id: V1, pct: 100, noms: [autre, `${CLE}_NEXT`, `AUTRE_${CLE}`] }], derniere: [autre, `${CLE}_NEXT`] },
    illisible: { vivantes: 'illisible', derniere: [autre, CLE] },
  };
}

interface Jeu { code: number; sortie: string; journal: string[] }
const JETON = 'test-jeton-cloudflare-b28';

/** Runs the step's own script under bash, in its working directory, the stand-in first on PATH. */
async function jouer(pas: string[], scene: Scene, env: Record<string, string> = {}): Promise<Jeu> {
  const ici = mkdtempSync(join(tmpdir(), 'cle-oubliee-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), FAUX_PNPM, { mode: 0o755 });
    for (const d of ['services/offer-service', 'services/media-service']) mkdirSync(join(ici, d), { recursive: true });
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    const dossier = cleDe(pas, 'working-directory');
    const { code, sortie } = await new Promise<{ code: number; sortie: string }>((resolve) => {
      const enfant = execFile(
        'bash',
        ['-c', scriptDe(pas)],
        {
          cwd: dossier === null ? ici : join(ici, dossier),
          env: {
            PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: ici,
            FAUX_RACINE: ici, FAUX_JOURNAL: journal, FAUX_SCENE: JSON.stringify(scene),
            CLOUDFLARE_API_TOKEN: JETON,
            ...env,
          },
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          resolve(err === null ? { code: 0, sortie: `${stdout}${stderr}` } : { code: typeof err.code === 'number' ? err.code : 1, sortie: `${stdout}${stderr}` });
        },
      );
      enfant.stdin?.end();
    });
    return { code, sortie, journal: readFileSync(journal, 'utf8').split('\n').filter(Boolean) };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const rouge = (worker: string): string =>
  `::error title=Rewind key still on this service::RESTAURATION_CLE is on ${worker}: a rewind run was cut off, or a rollback brought back a version that held it. Remove it: Cloudflare dashboard, Workers, ${worker}, Settings, Variables and Secrets.`;
const nonVerifiee = (worker: string): string =>
  `::warning title=Rewind key not checked::the keys of ${worker} could not be listed, so this run cannot say whether RESTAURATION_CLE is on it. Look by hand: Cloudflare dashboard, Workers, ${worker}, Settings, Variables and Secrets.`;
const ligneDe = (sortie: string, debut: string): string => sortie.split('\n').find((l) => l.startsWith(debut)) ?? '';
const LISTE = (dossier: string): string => `pnpm exec wrangler versions secret list (in ${dossier})`;

/** What every run of the step must keep: one list, no write, no other name said, no token. */
function sobre(j: Jeu, dossier: string, autre: string, dit: string): void {
  expect(j.journal, dit).toEqual([LISTE(dossier)]);
  expect(j.sortie, dit).not.toContain(autre);
  expect(j.sortie, dit).not.toContain(JETON);
}

function leTexte(f: string): void {
  const { pas, rang, toutes } = laDerniere(f);
  expect(rang, 'the final step').toBe(toutes.length - 1);
  expect(pas.filter((l) => /^ {8}if:/.test(l))).toEqual(['        if: always()']);
  const env = envDe(pas);
  expect(env).toContain('CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}');
  expect(env.filter((l) => /secrets\./.test(l))).toEqual(['CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}']);
  const script = scriptDe(pas);
  // It reads the LIVE versions' names, and that is all it asks of the deploy tool: no delete, no put, no deploy.
  expect([...script.matchAll(/\bwrangler\b[^\n]*/g)].map((m) => m[0])).toEqual(['wrangler versions secret list); then']);
  expect(script).not.toMatch(/secret\s+(put|delete|bulk)\b/);
  for (const l of script.split('\n')) expect(l).not.toMatch(/wrangler(\s+\S+)*\s+(deploy|rollback)\b/);
  // Never `list | grep` under pipefail: a list that cannot be read is said, never read as « absent ».
  expect(script).not.toMatch(/secret list[^\n]*\|/);
}

function laGate(f: string): void {
  let sortie = '';
  let code = 0;
  try {
    sortie = execFileSync('node', ['scripts/gates/deploy-chain-locked.mjs', `.github/workflows/${f}`], { cwd: RACINE, encoding: 'utf8', stdio: 'pipe' });
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    code = e.status ?? 1;
    sortie = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  expect(sortie).not.toMatch(/FAILED|ERROR/);
  expect(sortie).toMatch(/^deploy-chain-locked OK — 1 workflow\(s\)/);
  expect(code).toBe(0);
}

describe('media-deploy — a rewind key left on media-service turns the release red, and is never deleted', () => {
  const F = 'media-deploy.yml';
  const AUTRE = 'MEDIA_WRITE_SECRET';
  const S = scenes(AUTRE);

  it('is the final step, runs whatever happened, in media-service, holding the account token alone, and only reads the live names', () => {
    leTexte(F);
    expect(cleDe(laDerniere(F).pas, 'working-directory')).toBe('services/media-service');
  });

  it('live — alone, beside another key, or on a second version at a split — red, with the title and the way to remove it by hand; nothing deleted, no other name said', async () => {
    for (const nom of ['vivante', 'seule', 'partagee'] as const) {
      const j = await jouer(laDerniere(F).pas, S[nom]);
      expect(j.code, `${nom}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=Rewind key still on this service::'), nom).toBe(rouge('media-service'));
      sobre(j, 'services/media-service', AUTRE, nom);
    }
  });

  it('not live — only in the latest upload, absent, no key at all, no version, or a twin name — green, said in one line', async () => {
    for (const nom of ['derniereSeule', 'sans', 'vide', 'aucune', 'jumelle'] as const) {
      const j = await jouer(laDerniere(F).pas, S[nom]);
      expect(j.code, `${nom}\n${j.sortie}`).toBe(0);
      expect(j.sortie, nom).not.toContain('::error');
      expect(j.sortie.split('\n'), nom).toContain('RESTAURATION_CLE: not on media-service');
      sobre(j, 'services/media-service', AUTRE, nom);
      expect(j.sortie, nom).not.toContain('RESTAURATION_CLE_NEXT');
    }
  });

  it('a list Cloudflare does not give: a warning that says it was not checked, never « absent », never red', async () => {
    const j = await jouer(laDerniere(F).pas, S.illisible);
    expect(j.code, j.sortie).toBe(0);
    expect(ligneDe(j.sortie, '::warning title=Rewind key not checked::')).toBe(nonVerifiee('media-service'));
    expect(j.sortie).not.toContain('not on media-service');
    sobre(j, 'services/media-service', AUTRE, 'illisible');
  });

  it('passes the release-chain gate as it stands', () => {
    laGate(F);
  });
});

/**
 * PORTE-PUBLIQUE-FERMEE — media-deploy's key-change step, run under the same
 * stand-in (`wrangler secret list --format json` answers the latest upload's
 * names). The retired upload key and its twin open nothing now: each release
 * names them to be deleted by hand, never as a key change in progress, and a
 * real change beside them is still named as one.
 */
describe('media-deploy — the retired upload keys are named to be deleted, never as a key change in progress', () => {
  const F = 'media-deploy.yml';
  const ETAPE_CHANGE = 'Say which key changes are still open (names only)';
  const lEtape = (): string[] => {
    const pas = etapes(lire(F)).find((p) => nomDe(p) === ETAPE_CHANGE);
    expect(pas, `step « ${ETAPE_CHANGE} »`).toBeDefined();
    return pas!;
  };
  const scene = (noms: string[]): Scene => ({ vivantes: [{ id: V1, pct: 100, noms }], derniere: noms });
  const aSupprimer = (nom: string): string =>
    `::warning title=Ancienne clé encore là::${nom} is still set on the Worker. The photo service no longer reads it: delete it by hand (Cloudflare dashboard, Workers & Pages, media-service, Settings, Variables and Secrets, ${nom}, delete).`;
  const avertis = (sortie: string): string[] => sortie.split('\n').filter((l) => l.startsWith('::warning'));

  it('both still set, beside a real key change: each named to be deleted, the real change still named, the twin never called a change', async () => {
    const j = await jouer(lEtape(), scene(['MEDIA_REVOKE_SECRET', 'MEDIA_REVOKE_SECRET_NEXT', 'MEDIA_WRITE_SECRET', 'MEDIA_WRITE_SECRET_NEXT']));
    expect(j.code, j.sortie).toBe(0);
    expect(avertis(j.sortie), j.sortie).toEqual([
      '::warning title=Changement de clé en cours::MEDIA_REVOKE_SECRET_NEXT is set on the Worker — the old and the new value of MEDIA_REVOKE_SECRET both open its doors. Finish the change and delete MEDIA_REVOKE_SECRET_NEXT.',
      aSupprimer('MEDIA_WRITE_SECRET'),
      aSupprimer('MEDIA_WRITE_SECRET_NEXT'),
    ]);
    expect(j.journal).toEqual(['pnpm exec wrangler secret list --format json (in services/media-service)']);
  });

  it('only the twin still set: no key change said to be open, the twin named to be deleted', async () => {
    const j = await jouer(lEtape(), scene(['MEDIA_REVOKE_SECRET', 'MEDIA_WRITE_SECRET_NEXT']));
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie.split('\n')).toContain('No key change open on this Worker.');
    expect(avertis(j.sortie), j.sortie).toEqual([aSupprimer('MEDIA_WRITE_SECRET_NEXT')]);
  });

  it('both gone: nothing to delete and nothing said about them', async () => {
    const j = await jouer(lEtape(), scene(['MEDIA_REVOKE_SECRET']));
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie.split('\n')).toContain('No key change open on this Worker.');
    expect(j.sortie).not.toContain('MEDIA_WRITE_SECRET');
  });
});
