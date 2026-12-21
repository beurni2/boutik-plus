import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ═══ RESTAURATION-TRACE-3 — a rewind key left on offer-service turns its
 *     release and its rollback red ═══
 *
 * A rewind run puts RESTAURATION_CLE on the Worker for itself and takes it off
 * in its last step. A run cut off before that step, or a rollback to a version
 * that held it, leaves it there. So offer-deploy and rollback each end with a
 * step that runs whatever happened before it, lists the Worker's key NAMES,
 * and goes red if that one is among them. It never deletes it: a rewind run
 * may be live at that moment.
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

const RACINE = join(import.meta.dirname, '../../..');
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

/** Runs the step's own script under bash, in its working directory, the stand-ins first on PATH (`faux` replaces or adds one). */
async function jouer(pas: string[], scene: Scene, env: Record<string, string> = {}, faux: Record<string, string> = {}): Promise<Jeu> {
  const ici = mkdtempSync(join(tmpdir(), 'cle-oubliee-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    for (const [nom, corps] of Object.entries({ pnpm: FAUX_PNPM, ...faux })) writeFileSync(join(bin, nom), corps, { mode: 0o755 });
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

describe('offer-deploy — a rewind key left on offer-service turns the release red, and is never deleted', () => {
  const F = 'offer-deploy.yml';
  const AUTRE = 'FULFILLMENT_OPS_SECRET';
  const S = scenes(AUTRE);

  it('is the final step, runs whatever happened, in offer-service, holding the account token alone, and only reads the live names', () => {
    leTexte(F);
    expect(cleDe(laDerniere(F).pas, 'working-directory')).toBe('services/offer-service');
  });

  it('live — alone, beside another key, or on a second version at a split — red, with the title and the way to remove it by hand; nothing deleted, no other name said', async () => {
    for (const nom of ['vivante', 'seule', 'partagee'] as const) {
      const j = await jouer(laDerniere(F).pas, S[nom]);
      expect(j.code, `${nom}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=Rewind key still on this service::'), nom).toBe(rouge('offer-service'));
      sobre(j, 'services/offer-service', AUTRE, nom);
    }
  });

  it('not live — only in the latest upload, absent, no key at all, no version, or a twin name — green, said in one line', async () => {
    for (const nom of ['derniereSeule', 'sans', 'vide', 'aucune', 'jumelle'] as const) {
      const j = await jouer(laDerniere(F).pas, S[nom]);
      expect(j.code, `${nom}\n${j.sortie}`).toBe(0);
      expect(j.sortie, nom).not.toContain('::error');
      expect(j.sortie.split('\n'), nom).toContain('RESTAURATION_CLE: not on offer-service');
      sobre(j, 'services/offer-service', AUTRE, nom);
      expect(j.sortie, nom).not.toContain('RESTAURATION_CLE_NEXT');
    }
  });

  it('a list Cloudflare does not give: a warning that says it was not checked, never « absent », never red', async () => {
    const j = await jouer(laDerniere(F).pas, S.illisible);
    expect(j.code, j.sortie).toBe(0);
    expect(ligneDe(j.sortie, '::warning title=Rewind key not checked::')).toBe(nonVerifiee('offer-service'));
    expect(j.sortie).not.toContain('not on offer-service');
    sobre(j, 'services/offer-service', AUTRE, 'illisible');
  });

  it('passes the release-chain gate as it stands', () => {
    laGate(F);
  });
});

describe('rollback — a version brought back that holds the rewind key turns the run red, on every run, and the key is never deleted', () => {
  const F = 'rollback.yml';
  const SERVICES = [['offer-service', 'FULFILLMENT_OPS_SECRET'], ['media-service', 'MEDIA_WRITE_SECRET']] as const;

  it('is the final step, runs whatever happened — a list-only run too — names the service from its input, and only reads the live names', () => {
    leTexte(F);
    const { pas } = laDerniere(F);
    expect(envDe(pas)).toContain('SERVICE: ${{ inputs.service }}');
    // Never skipped on a list-only run: nothing in it reads the rollback or version inputs.
    expect(pas.join('\n')).not.toMatch(/inputs\.(rollback|version)|DO_ROLLBACK|VERSION/);
  });

  it('live on either service — the version brought back, or one at a split — red, naming that service; nothing deleted, no other name said', async () => {
    for (const [service, autre] of SERVICES) {
      for (const nom of ['vivante', 'partagee'] as const) {
        const j = await jouer(laDerniere(F).pas, scenes(autre)[nom], { SERVICE: service });
        expect(j.code, `${service} ${nom}\n${j.sortie}`).toBe(1);
        expect(ligneDe(j.sortie, '::error title=Rewind key still on this service::'), service).toBe(rouge(service));
        sobre(j, `services/${service}`, autre, `${service} ${nom}`);
      }
    }
  });

  it('not live on either service — only in the latest upload, absent, or a twin — green', async () => {
    for (const [service, autre] of SERVICES) {
      for (const nom of ['derniereSeule', 'sans', 'jumelle'] as const) {
        const j = await jouer(laDerniere(F).pas, scenes(autre)[nom], { SERVICE: service });
        expect(j.code, `${service} ${nom}\n${j.sortie}`).toBe(0);
        expect(j.sortie.split('\n')).toContain(`RESTAURATION_CLE: not on ${service}`);
        sobre(j, `services/${service}`, autre, `${service} ${nom}`);
      }
    }
  });

  it('a list Cloudflare does not give: a warning, never « absent », never red', async () => {
    const j = await jouer(laDerniere(F).pas, scenes('MEDIA_WRITE_SECRET').illisible, { SERVICE: 'media-service' });
    expect(j.code, j.sortie).toBe(0);
    expect(ligneDe(j.sortie, '::warning title=Rewind key not checked::')).toBe(nonVerifiee('media-service'));
    sobre(j, 'services/media-service', 'MEDIA_WRITE_SECRET', 'illisible');
  });

  it('a service it does not know: red, and nothing listed', async () => {
    const j = await jouer(laDerniere(F).pas, scenes('FULFILLMENT_OPS_SECRET').vivante, { SERVICE: 'autre-service' });
    expect(j.code, j.sortie).toBe(1);
    expect(j.sortie).toContain('::error::unknown service');
    expect(j.journal).toEqual([]);
  });

  it('passes the release-chain gate as it stands (it still only rolls back)', () => {
    laGate(F);
  });
});

/**
 * The rollback itself, run under bash: only what reaches Cloudflare or the clock is stood in.
 *   · `pnpm exec wrangler versions list --json`, `versions view <id> --json` and
 *     `deployments list --json` answer in wrangler 4.130.0's JSON layout: two
 *     releases (the one brought back, which held the rewind key, and the live
 *     one), each version's key NAMES in its view, the live one at 100 %;
 *   · `curl` answers Cloudflare's API: one account, the switch refused with
 *     10220 (keys changed since that version), the forced switch accepted;
 *     every API call is written down; 200 to every /health read;
 *   · `sleep` takes no time. Each is written down with the folder it ran in; any
 *     other call is written down as NOT EXPECTED and fails.
 * The run reads its decision and floors from a local history made here, where
 * the version brought back is a release of main above its floor.
 * It models nothing else.
 */
const API = 'https://api.cloudflare.com/client/v4';
const fauxPnpmRetour = (autre: string, c2: string, c3: string): string => `#!/usr/bin/env bash
ici="\${PWD#"$FAUX_RACINE"/}"
case "$*" in
  "exec wrangler versions list --json")
    echo "pnpm $* (in $ici)" >> "$FAUX_JOURNAL"
    echo '[{"id":"${V1}","metadata":{"created_on":"2026-12-01T10:00:00.000000Z"},"annotations":{"workers/triggered_by":"upload","workers/message":"${c2} offer-deploy 70"}},{"id":"${V2}","metadata":{"created_on":"2026-12-02T10:00:00.000000Z"},"annotations":{"workers/triggered_by":"upload","workers/message":"${c3} offer-deploy 71"}}]' ;;
  "exec wrangler deployments list --json")
    echo "pnpm $* (in $ici)" >> "$FAUX_JOURNAL"
    echo '[{"id":"d-1","created_on":"2026-12-02T10:01:00.000000Z","versions":[{"version_id":"${V2}","percentage":100}]}]' ;;
  "exec wrangler versions view ${V1} --json")
    echo "pnpm $* (in $ici)" >> "$FAUX_JOURNAL"
    echo '{"id":"${V1}","resources":{"script":{"etag":"e1"},"bindings":[{"name":"${autre}","type":"secret_text"},{"name":"${CLE}","type":"secret_text"}]}}' ;;
  "exec wrangler versions view ${V2} --json")
    echo "pnpm $* (in $ici)" >> "$FAUX_JOURNAL"
    echo '{"id":"${V2}","resources":{"script":{"etag":"e2"},"bindings":[{"name":"${autre}","type":"secret_text"}]}}' ;;
  *) echo "pnpm $* (NOT EXPECTED)" >> "$FAUX_JOURNAL"; exit 1 ;;
esac
`;
const FAUX_CURL_RETOUR = `#!/usr/bin/env bash
cat > /dev/null
methode=GET; sortie=""; adresse=""
while [ $# -gt 0 ]; do
  case "$1" in
    -X) methode="$2"; shift 2 ;;
    -o) sortie="$2"; shift 2 ;;
    -H|-m|-w|--data-binary) shift 2 ;;
    -*) shift ;;
    *) adresse="$1"; shift ;;
  esac
done
case "$methode $adresse" in
  "GET ${API}/accounts") echo "curl $methode $adresse" >> "$FAUX_JOURNAL"; printf '{"success":true,"errors":[],"result":[{"id":"acc-1"}]}' > "$sortie"; printf 200 ;;
  "POST ${API}/accounts/acc-1/workers/scripts/"*"/deployments") echo "curl $methode $adresse" >> "$FAUX_JOURNAL"; printf '{"success":false,"errors":[{"code":10220}],"result":null}' > "$sortie"; printf 400 ;;
  "POST ${API}/accounts/acc-1/workers/scripts/"*"/deployments?force=true") echo "curl $methode $adresse" >> "$FAUX_JOURNAL"; printf '{"success":true,"errors":[],"result":{}}' > "$sortie"; printf 200 ;;
  "GET "*/health) printf '{}' > "$sortie"; printf 200 ;;
  *) echo "curl $methode $adresse (NOT EXPECTED)" >> "$FAUX_JOURNAL"; exit 7 ;;
esac
`;
const FAUX_SLEEP = '#!/usr/bin/env bash\nexit 0\n';

/** A local history c1 → c2 → c3 on main, the shared decision, and floors at c1 for both Workers. */
function leBancDuRetour(): { depot: string; c2: string; c3: string } {
  const depot = mkdtempSync(join(tmpdir(), 'cle-retour-'));
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Banc', '-c', 'user.email=banc@exemple.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: depot, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (nom: string): string => {
    writeFileSync(join(depot, 'histoire.txt'), `${nom}\n`);
    git('add', 'histoire.txt');
    git('commit', '-q', '-m', nom);
    return git('rev-parse', 'HEAD');
  };
  const c1 = commit('c1');
  const c2 = commit('c2');
  const c3 = commit('c3');
  mkdirSync(join(depot, 'scripts/rollback'), { recursive: true });
  writeFileSync(join(depot, 'scripts/rollback/decide.mjs'), readFileSync(join(RACINE, 'scripts/rollback/decide.mjs')));
  mkdirSync(join(depot, 'docs/runbooks'), { recursive: true });
  const plancher = (label: string) => ({ kind: 'worker', floor: { sha: c1, label, why: 'bench' }, known: [] });
  writeFileSync(join(depot, 'docs/runbooks/rollback-floors.json'), JSON.stringify({ version: 1, services: { 'offer-service': plancher('offer-deploy 69'), 'media-service': plancher('media-deploy 69') } }));
  for (const d of ['services/offer-service', 'services/media-service']) mkdirSync(join(depot, d), { recursive: true });
  return { depot, c2, c3 };
}

describe('rollback — the rewind key named among the keys that went back is never to be put back', () => {
  const ETAPE_RETOUR = 'rollback';
  const laRecul = (): string[] => {
    const pas = etapes(lire('rollback.yml')).find((p) => p.some((l) => new RegExp(`^ {8}id:\\s*${ETAPE_RETOUR}\\s*$`).test(l)));
    expect(pas, `step id: ${ETAPE_RETOUR}`).toBeDefined();
    return pas!;
  };

  it('RESTAURATION_CLE listed as changed: its warning says never to put it back and where the way to remove it is; every other key keeps its own way back', async () => {
    for (const [service, autre, conseil] of [
      ['offer-service', 'FULFILLMENT_OPS_SECRET', "Today's value comes back only by moving forward: run offer-deploy on main first. It does not write this key, so put it again the way it was first set only after offer-deploy has run, never on the rolled-back code."],
      ['media-service', 'MEDIA_REVOKE_SECRET', "Today's value comes back only by moving forward: run media-deploy on main first. It does not write this key, so put it again the way it was first set only after media-deploy has run, never on the rolled-back code."],
      // PORTE-PUBLIQUE-FERMEE — the old upload key and its twin: never put back, deleted by hand.
      ['media-service', 'MEDIA_WRITE_SECRET', 'Never put this key back: the photo service on main no longer reads it. Once media-deploy has run on main, delete it by hand: Cloudflare dashboard, Workers & Pages, media-service, Settings, Variables and Secrets, MEDIA_WRITE_SECRET, delete.'],
      ['media-service', 'MEDIA_WRITE_SECRET_NEXT', 'Never put this key back: the photo service on main no longer reads it. Once media-deploy has run on main, delete it by hand: Cloudflare dashboard, Workers & Pages, media-service, Settings, Variables and Secrets, MEDIA_WRITE_SECRET_NEXT, delete.'],
    ] as const) {
      const { depot, c2, c3 } = leBancDuRetour();
      const j = await jouer(
        laRecul(),
        scenes(autre).sans,
        {
          SERVICE: service, DO_ROLLBACK: 'true', VERSION: V1, KEYS_GO_BACK: 'true',
          BASE_0: 'https://offer.exemple', BASE_1: 'https://media.exemple', GITHUB_RUN_ID: '7',
          GITHUB_SHA: c3, GITHUB_WORKSPACE: depot, FAUX_RACINE: depot,
        },
        { pnpm: fauxPnpmRetour(autre, c2, c3), curl: FAUX_CURL_RETOUR, sleep: FAUX_SLEEP },
      ).finally(() => rmSync(depot, { recursive: true, force: true }));
      const dit = `${service}\n${j.sortie}`;
      expect(j.code, dit).toBe(0);
      expect(ligneDe(j.sortie, `::warning title=Key ${CLE} went back with the version::`), dit).toBe(
        `::warning title=Key ${CLE} went back with the version::${CLE} now holds the value it had in that older version. Never put this key back: it lives for one rewind run only. If it is still on the service, the red step « Rewind key still on this service » says how to remove it.`,
      );
      // The other key's own way back: the rule for a key its release does not write, or never, for the retired upload key.
      expect(ligneDe(j.sortie, `::warning title=Key ${autre} went back with the version::`), dit).toBe(
        `::warning title=Key ${autre} went back with the version::${autre} now holds the value it had in that older version. ${conseil}`,
      );
      const S = `${API}/accounts/acc-1/workers/scripts/${service}/deployments`;
      expect(j.journal, dit).toEqual([
        `pnpm exec wrangler versions list --json (in services/${service})`,
        `pnpm exec wrangler deployments list --json (in services/${service})`,
        `pnpm exec wrangler versions view ${V2} --json (in services/${service})`,
        `pnpm exec wrangler versions view ${V1} --json (in services/${service})`,
        `curl GET ${API}/accounts`,
        `curl POST ${S}`,
        `curl POST ${S}?force=true`,
      ]);
    }
  });

  it('keys it cannot name: « put it again » never covers the retired upload keys of the photo service', async () => {
    // A name Cloudflare should never give, so the run names no key at all.
    const illisible = 'NOM-ILLISIBLE';
    for (const [service, deploi, sauf] of [
      ['media-service', 'media-deploy', ', except MEDIA_WRITE_SECRET and MEDIA_WRITE_SECRET_NEXT: never put those back, delete them by hand once media-deploy has run on main'],
      ['offer-service', 'offer-deploy', ''],
    ] as const) {
      const { depot, c2, c3 } = leBancDuRetour();
      const j = await jouer(
        laRecul(),
        scenes(illisible).sans,
        {
          SERVICE: service, DO_ROLLBACK: 'true', VERSION: V1, KEYS_GO_BACK: 'true',
          BASE_0: 'https://offer.exemple', BASE_1: 'https://media.exemple', GITHUB_RUN_ID: '7',
          GITHUB_SHA: c3, GITHUB_WORKSPACE: depot, FAUX_RACINE: depot,
        },
        { pnpm: fauxPnpmRetour(illisible, c2, c3), curl: FAUX_CURL_RETOUR, sleep: FAUX_SLEEP },
      ).finally(() => rmSync(depot, { recursive: true, force: true }));
      const dit = `${service}\n${j.sortie}`;
      expect(j.code, dit).toBe(0);
      expect(ligneDe(j.sortie, '::warning title=Keys not named::'), dit).toBe(
        `::warning title=Keys not named::some keys of ${service} could not be read, so they are not named here. Today's values come back only by moving forward: run ${deploi} on main, then put again the way it was first set, only after ${deploi} has run, any key it does not write${sauf}. Never put a key on the rolled-back code.`,
      );
    }
  });
});
