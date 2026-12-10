import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ═══ CORBEILLE-PHOTO-1 — the workflow that looks into the photo bin or
 *     brings photos back, read as text and run under bash ═══
 *
 * The run is the founder's own tap on the live media Worker, so what it may
 * never do is pinned here: start any other way, run from a branch, run before
 * the release guard, replay a ramener by « Re-run », keep its one-run key
 * anywhere but the shell that made it, print a page mark (it names a photo's
 * place in the bin), leave the key on the Worker, or write anything else. The
 * file is read inside each test, so a missing file is a red test, not a
 * broken suite.
 *
 * The steps that decide something are RUN, not only read: their own scripts,
 * cut out of the file, under the real bash, node and openssl. Only what would
 * reach a live service or the clock is stood in for, each stand-in bounded:
 *   · `curl` — the door. It answers by the act in the body, from a list of
 *     answers per act (the n-th call gets the n-th line, then the last again);
 *     « perdu » is an answer that never came (curl's own exit 28, code 000).
 *     It writes one journal line per call: the exact body sent, and a loud
 *     mark if the key header or the address is not what the run must send.
 *     It models no other behaviour of the door.
 *   · `pnpm` — wrangler. `secret put` records whether a 64-hex key came on
 *     stdin and exits FAUX_POSE; `secret list` prints wrangler 4.130.0's own
 *     JSON layout (`JSON.stringify(list, null, "  ")`) from a list of states
 *     per call (avec · sans · illisible); `secret delete` exits FAUX_EFFACE.
 *   · `date +%s` and `sleep N` — one fake clock in a file, so a 90 s wait
 *     takes no time; `sleep N` moves it N seconds. Nothing else is modelled.
 */

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));
const FICHIER = '.github/workflows/restauration-photo.yml';
const DEPLOIEMENT = '.github/workflows/media-deploy.yml';
const lire = (): string => readFileSync(join(RACINE, FICHIER), 'utf8');
const lignes = (): string[] => lire().split('\n');

// The same reading rules as scripts/gates/deploy-chain-locked.mjs.
const sansCommentaire = (l: string): string => l.replace(/(^|\s)#.*$/, '');
const retrait = (l: string): number => l.search(/\S/);

function blocDuHaut(ls: string[], cle: string): string[] | null {
  const debut = ls.findIndex((l) => new RegExp(`^${cle}:`).test(l));
  if (debut < 0) return null;
  const out = [ls[debut]!];
  for (const l of ls.slice(debut + 1)) {
    if (l.trim() !== '' && retrait(l) === 0 && !l.startsWith('#')) break;
    out.push(l);
  }
  return out;
}

interface Tache { nom: string; lignes: string[] }
function taches(ls: string[]): Tache[] {
  const bloc = blocDuHaut(ls, 'jobs') ?? [];
  const out: Tache[] = [];
  for (const l of bloc.slice(1)) {
    const m = l.match(/^ {2}([\w-]+):\s*$/);
    if (m) out.push({ nom: m[1]!, lignes: [] });
    else if (out.length > 0) out[out.length - 1]!.lignes.push(l);
  }
  return out;
}

/** The steps of a job, each the raw lines of one `- ` item. */
function etapes(t: Tache): string[][] {
  const at = t.lignes.findIndex((l) => /^\s+steps:\s*$/.test(l));
  if (at < 0) return [];
  const out: string[][] = [];
  let item = -1;
  for (const l of t.lignes.slice(at + 1)) {
    if (l.trim() === '') { if (out.length) out[out.length - 1]!.push(l); continue; }
    const ind = retrait(l);
    if (item < 0 && /^\s*- /.test(l)) item = ind;
    if (ind < item) break;
    if (ind === item && /^\s*- /.test(l)) out.push([l]);
    else if (out.length) out[out.length - 1]!.push(l);
  }
  return out;
}

function laTache(): { tache: Tache; pas: string[][]; texte: string[] } {
  const ts = taches(lignes());
  expect(ts.map((t) => t.nom)).toEqual(['restauration-photo']);
  const tache = ts[0]!;
  const pas = etapes(tache);
  return { tache, pas, texte: pas.map((p) => p.join('\n')) };
}

/** A step's `run:` script as bash receives it: the block, cut where it ends, its indentation removed. */
function scriptDe(pas: string[]): string {
  const i = pas.findIndex((l) => /^\s*(?:-\s+)?run:/.test(l));
  if (i < 0) return '';
  const v = pas[i]!.replace(/^\s*(?:-\s+)?run:\s*/, '').trim();
  if (!/^[|>][-+]?$/.test(v)) return v;
  const cle = retrait(pas[i]!.replace(/^(\s*)-\s+/, '$1  '));
  const bloc: string[] = [];
  for (const l of pas.slice(i + 1)) {
    if (l.trim() !== '' && retrait(l) <= cle) break;
    bloc.push(l);
  }
  const marge = Math.min(...bloc.filter((l) => l.trim() !== '').map(retrait));
  return bloc.map((l) => l.slice(marge)).join('\n');
}

/** A step's own key (`if`, `id`, `name`, `working-directory`), never one under env:/with:. */
function cleDe(pas: string[], cle: string): string | null {
  const item = retrait(pas[0]!);
  const premier = pas[0]!.match(new RegExp(`^\\s*-\\s+${cle}:\\s*(.*)$`));
  if (premier) return sansCommentaire(premier[1]!).trim();
  for (const l of pas.slice(1)) {
    if (retrait(l) !== item + 2) continue;
    const m = l.match(new RegExp(`^\\s*${cle}:\\s*(.*)$`));
    if (m) return sansCommentaire(m[1]!).trim();
  }
  return null;
}

/** The dispatch inputs: name → its own lines. */
function entrees(): Map<string, string[]> {
  const on = (blocDuHaut(lignes(), 'on') ?? []).map(sansCommentaire);
  const at = on.findIndex((l) => /^ {4}inputs:\s*$/.test(l));
  const out = new Map<string, string[]>();
  if (at < 0) return out;
  let courant: string | null = null;
  for (const l of on.slice(at + 1)) {
    if (l.trim() === '') continue;
    if (retrait(l) <= 4) break;
    const m = l.match(/^ {6}([\w-]+):\s*$/);
    if (m) { courant = m[1]!; out.set(courant, []); continue; }
    if (courant) out.get(courant)!.push(l);
  }
  return out;
}
const propriete = (ls: string[], cle: string): string | null =>
  ls.map((l) => l.match(new RegExp(`^ {8}${cle}:\\s*(.*)$`))?.[1]?.trim()).find((v) => v !== undefined) ?? null;
const options = (ls: string[]): string[] => {
  const at = ls.findIndex((l) => /^ {8}options:\s*$/.test(l));
  if (at < 0) return [];
  const out: string[] = [];
  for (const l of ls.slice(at + 1)) {
    const m = l.match(/^ {10}-\s+(\S+)\s*$/);
    if (!m) break;
    out.push(m[1]!);
  }
  return out;
};

/** The steps the tests run: the guard, the Re-run refusal right after it, the key-and-act step (id cle), the last. */
function lesEtapes(): { garde: number; reprise: string[]; acte: string[]; dernier: string[]; pas: string[][]; texte: string[] } {
  const { pas, texte } = laTache();
  const garde = pas.findIndex((p) => scriptDe(p) !== '');
  const acte = pas.find((p) => cleDe(p, 'id') === 'cle');
  expect(acte, 'a step with id: cle').toBeDefined();
  return { garde, reprise: pas[garde + 1]!, acte: acte!, dernier: pas[pas.length - 1]!, pas, texte };
}

/* ───────────────────────────── the stand-ins ───────────────────────────── */

const BASE = 'https://media-service.exemple/';
const ADRESSE = 'https://media-service.exemple/ops/restauration';
const DEPUIS = '2026-11-27T08:00:00Z';
const REGARDE = '200 {"ok":true,"photos":3,"vignettes":2,"complet":true,"plusAncienne":"2026-11-20T10:00:00.000Z","plusRecente":"2026-11-27T10:00:00.000Z"}';
const NON = '401 {"error":"unauthorized"}';
/** Page marks: the door sends a bin key (`corbeille/` and a key) and the run only checks one line of 1 to 1024 characters, so these are sentinels no line of the run may print. */
const SUITE_1 = 'cXhzdWl0ZS11bg==';
const SUITE_2 = 'cXhzdWl0ZS1kZXV4';
const page = (ramenees: number, dejaLa: number, suite?: string): string =>
  `200 ${JSON.stringify({ ok: true, ramenees, dejaLa, ...(suite !== undefined ? { suite } : {}) })}`;
const corpsRegard = 'curl {"action":"regarder"}';
const corpsRamener = (depuis = DEPUIS, suite?: string): string =>
  `curl ${JSON.stringify({ action: 'ramener', ...(depuis !== '' ? { depuis } : {}), ...(suite !== undefined ? { suite } : {}) })}`;

const FAUX_CURL = `#!/usr/bin/env bash
set -u
sortie=""; corps=""; entete=""; adresse=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) sortie="$2"; shift 2 ;;
    -m|-w|-X) shift 2 ;;
    -H) if [ "$2" = "@-" ]; then entete=$(cat); fi; shift 2 ;;
    --data-binary) corps="\${2#@}"; shift 2 ;;
    -*) shift ;;
    *) adresse="$1"; shift ;;
  esac
done
envoye=$(cat "$corps")
motif='^[{]"action":"([a-z]+)"'
action=inconnue
if [[ "$envoye" =~ $motif ]]; then action="\${BASH_REMATCH[1]}"; fi
marques=""
motif_cle='^Authorization: Bearer [0-9a-f]{64}$'
[[ "$entete" =~ $motif_cle ]] || marques="$marques SANS-CLE"
[ "$adresse" = "$FAUX_ADRESSE" ] || marques="$marques AILLEURS"
echo "curl $envoye$marques" >> "$FAUX_JOURNAL"
fichier="$FAUX_PORTE/$action"
n=$(( $(cat "$fichier.n" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$fichier.n"
total=$(wc -l < "$fichier")
ligne=$(sed -n "$(( n < total ? n : total ))p" "$fichier")
if [ "$ligne" = "perdu" ]; then printf 000; exit 28; fi
printf '%s' "\${ligne#* }" > "$sortie"
printf '%s' "\${ligne%% *}"
`;

const FAUX_PNPM = `#!/usr/bin/env bash
entree=$(cat)
case "$*" in
  "exec wrangler secret put RESTAURATION_CLE")
    if [[ "$entree" =~ ^[0-9a-f]{64}$ ]]; then echo "pnpm $* (a 64-hex key on stdin)" >> "$FAUX_JOURNAL"; else echo "pnpm $* (no key on stdin)" >> "$FAUX_JOURNAL"; fi
    exit "\${FAUX_POSE:-0}" ;;
  "exec wrangler secret list")
    echo "pnpm $*" >> "$FAUX_JOURNAL"
    n=$(( $(cat "$FAUX_LISTES.n" 2>/dev/null || echo 0) + 1 ))
    echo "$n" > "$FAUX_LISTES.n"
    total=$(wc -l < "$FAUX_LISTES")
    etat=$(sed -n "$(( n < total ? n : total ))p" "$FAUX_LISTES")
    case "$etat" in
      avec) node -e 'console.log(JSON.stringify([{ name: "MEDIA_REVOKE_SECRET", type: "secret_text" }, { name: "MEDIA_WRITE_SECRET", type: "secret_text" }, { name: "RESTAURATION_CLE", type: "secret_text" }], null, "  "))' ;;
      sans) node -e 'console.log(JSON.stringify([{ name: "MEDIA_REVOKE_SECRET", type: "secret_text" }, { name: "MEDIA_WRITE_SECRET", type: "secret_text" }], null, "  "))' ;;
      *) echo "✘ [ERROR] A request to the Cloudflare API failed." >&2; exit 1 ;;
    esac ;;
  "exec wrangler secret delete RESTAURATION_CLE")
    echo "pnpm $* (stdin: $entree)" >> "$FAUX_JOURNAL"
    exit "\${FAUX_EFFACE:-0}" ;;
  *) echo "pnpm $* (NOT EXPECTED)" >> "$FAUX_JOURNAL"; exit 1 ;;
esac
`;

const FAUX_DATE = `#!/usr/bin/env bash
if [ "$*" != "+%s" ]; then echo "date $* (NOT EXPECTED)" >> "$FAUX_JOURNAL"; exit 1; fi
cat "$FAUX_HORLOGE"
`;
const FAUX_SLEEP = `#!/usr/bin/env bash
echo $(( $(cat "$FAUX_HORLOGE") + $1 )) > "$FAUX_HORLOGE"
`;

interface Jeu { code: number; sortie: string; journal: string[] }
interface Scene {
  env?: Record<string, string>;
  porte?: Partial<Record<'regarder' | 'ramener', string[]>>;
  listes?: string[];
}

/** Runs one step's own script under bash, the stand-ins first on PATH. */
async function jouer(script: string, scene: Scene = {}): Promise<Jeu> {
  expect(script, 'the step has a script').not.toBe('');
  const ici = mkdtempSync(join(tmpdir(), 'restauration-photo-jeu-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    for (const [nom, corps] of [['curl', FAUX_CURL], ['pnpm', FAUX_PNPM], ['date', FAUX_DATE], ['sleep', FAUX_SLEEP]] as const) {
      writeFileSync(join(bin, nom), corps, { mode: 0o755 });
    }
    const porte = join(ici, 'porte');
    mkdirSync(porte);
    const reponses = { regarder: [REGARDE], ramener: [page(1, 0)], ...scene.porte };
    for (const [action, ls] of Object.entries(reponses)) writeFileSync(join(porte, action), `${ls.join('\n')}\n`);
    const listes = join(ici, 'listes');
    writeFileSync(listes, `${(scene.listes ?? ['avec', 'sans']).join('\n')}\n`);
    const horloge = join(ici, 'horloge');
    writeFileSync(horloge, '1764000000');
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    // Run without holding vitest's worker: while bash runs, the worker can still answer
    // its main process, which drops a worker silent for 60 s (this file's runs take about
    // a minute on GitHub's runner). stdin is closed at once, as the blocking call did.
    const { code, sortie } = await new Promise<{ code: number; sortie: string }>((resolve) => {
      const enfant = execFile(
        'bash',
        ['-c', script],
        {
          cwd: ici,
          env: {
            PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: ici, RUNNER_TEMP: ici,
            FAUX_JOURNAL: journal, FAUX_PORTE: porte, FAUX_LISTES: listes, FAUX_HORLOGE: horloge, FAUX_ADRESSE: ADRESSE,
            ...scene.env,
          },
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          resolve(err === null ? { code: 0, sortie: stdout } : { code: typeof err.code === 'number' ? err.code : 1, sortie: `${stdout}${stderr}` });
        },
      );
      enfant.stdin?.end();
    });
    return { code, sortie, journal: readFileSync(journal, 'utf8').split('\n').filter(Boolean) };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const POSE = 'pnpm exec wrangler secret put RESTAURATION_CLE (a 64-hex key on stdin)';
const ligneDe = (sortie: string, debut: string): string => sortie.split('\n').find((l) => l.startsWith(debut)) ?? '';

/** The key-and-act step run for one act, the door answering as given. */
async function agir(action: string, extra: { depuis?: string; env?: Record<string, string> } = {}, porte: Scene['porte'] = {}): Promise<Jeu> {
  const { acte } = lesEtapes();
  return jouer(scriptDe(acte), {
    env: { MEDIA_BASE: BASE, ACTION: action, DEPUIS: extra.depuis ?? '', ...extra.env },
    porte,
  });
}

/* ─────────────────────────────── read as text ─────────────────────────────── */

describe('CORBEILLE-PHOTO-1 — the photo bin workflow, read as text', () => {
  it('starts only by a hand dispatch', () => {
    const on = (blocDuHaut(lignes(), 'on') ?? []).map(sansCommentaire);
    expect(on.length).toBeGreaterThan(0);
    const declencheurs = on.map((l) => l.match(/^ {2}([\w-]+):/)?.[1]).filter((x): x is string => x !== undefined);
    expect(declencheurs).toEqual(['workflow_dispatch']);
  });

  it('asks exactly action (regarder first) and depuis (optional, no default)', () => {
    const e = entrees();
    expect([...e.keys()]).toEqual(['action', 'depuis']);
    const action = e.get('action')!;
    expect(propriete(action, 'type')).toBe('choice');
    expect(propriete(action, 'required')).toBe('true');
    // `regarder` first: it is what a hurried tap gets, and it changes nothing.
    expect(options(action)).toEqual(['regarder', 'ramener']);
    const depuis = e.get('depuis')!;
    expect(propriete(depuis, 'type')).toBe('string');
    expect(propriete(depuis, 'required')).toBe('false');
    expect(propriete(depuis, 'default')).toBeNull();
  });

  it('holds read-only permissions, as the service releases (the guard reads ci through the job\'s token)', () => {
    const perms = (blocDuHaut(lignes(), 'permissions') ?? []).slice(1).map(sansCommentaire).map((l) => l.trim()).filter(Boolean);
    expect(perms.sort()).toEqual(['actions: read', 'contents: read']);
  });

  it('queues with every other run that changes the media Worker and never cancels a run in flight', () => {
    const conc = (blocDuHaut(lignes(), 'concurrency') ?? []).slice(1).map(sansCommentaire).map((l) => l.trim()).filter(Boolean);
    expect(conc.sort()).toEqual(['cancel-in-progress: false', 'group: media-service']);
  });

  it('runs one job, on main only, behind the production environment, with the release guard as its first run step', () => {
    const { tache } = laTache();
    const { garde, pas } = lesEtapes();
    const propres = tache.lignes.map(sansCommentaire);
    expect(propres.filter((l) => /^ {4}if:/.test(l)).map((l) => l.trimEnd())).toEqual(["    if: github.ref == 'refs/heads/main'"]);
    expect(propres.filter((l) => /^ {4}environment:/.test(l)).map((l) => l.trimEnd())).toEqual(['    environment: production']);

    expect(scriptDe(pas[garde]!).trim()).toBe('bash scripts/deploy-only-main.sh --rewind');
    expect(pas[garde]!.join('\n')).toMatch(/^\s+GH_TOKEN: \$\{\{ github\.token \}\}\s*$/m);
    // Only the step that fetches this commit comes before the guard: the same pinned action media-deploy starts with.
    expect(garde).toBe(1);
    const premiere = cleDe(pas[0]!, 'uses') ?? '';
    expect(premiere).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}\b/);
    const deploiement = taches(readFileSync(join(RACINE, DEPLOIEMENT), 'utf8').split('\n'));
    expect(deploiement.length).toBeGreaterThan(0);
    expect(premiere).toBe(cleDe(etapes(deploiement[0]!)[0]!, 'uses'));
  });

  it('refuses a Re-run of ramener in the step right after the guard, before the key step', () => {
    const { garde, reprise, acte, pas } = lesEtapes();
    expect(pas.indexOf(reprise)).toBe(garde + 1);
    expect(pas.indexOf(acte)).toBeGreaterThan(garde + 1);
    expect(scriptDe(reprise)).toMatch(/GITHUB_RUN_ATTEMPT/);
    expect(reprise.join('\n')).toMatch(/^\s+ACTION: \$\{\{ inputs\.action \}\}\s*$/m);
  });

  it('every input and secret reaches a script only through env: — no expression is written inside any run: script', () => {
    const { pas } = laTache();
    for (const p of pas) expect(scriptDe(p), cleDe(p, 'name') ?? '').not.toMatch(/\$\{\{/);
    const { acte } = lesEtapes();
    const corps = acte.join('\n');
    expect(corps).toMatch(/^\s+ACTION: \$\{\{ inputs\.action \}\}\s*$/m);
    expect(corps).toMatch(/^\s+DEPUIS: \$\{\{ inputs\.depuis \}\}\s*$/m);
    expect(lire()).not.toMatch(/github\.event\.inputs|^run-name:/m);
  });

  it('makes one key for this run only — generated, masked, then piped onto the Worker — and it never leaves that step', () => {
    const tout = lire();
    const { reprise, acte, pas } = lesEtapes();
    expect(tout.match(/secret put/g)).toHaveLength(1);
    const script = scriptDe(acte);
    expect(script).toMatch(/secret put/);

    const genere = script.indexOf('CLE=$(openssl rand -hex 32)');
    const masqueCle = script.indexOf('echo "::add-mask::$CLE"');
    const pose = script.search(/^printf '%s' "\$CLE" \| pnpm exec wrangler secret put RESTAURATION_CLE /m);
    expect(genere).toBeGreaterThanOrEqual(0);
    expect(masqueCle).toBeGreaterThan(genere);
    expect(pose).toBeGreaterThan(masqueCle);
    // A put that fails is named, never only red: while a rolled-back version is live Cloudflare refuses it (code 10215).
    const ligne = script.slice(pose, script.indexOf('\n', pose));
    expect(ligne).toMatch(/^printf '%s' "\$CLE" \| pnpm exec wrangler secret put RESTAURATION_CLE \|\| \{ echo "::error title=The key could not be put::[^"\n]*"; exit 1; \}$/);
    expect(ligne).toMatch(/Nothing was changed\./);
    expect(ligne).toMatch(/While a rolled-back version is live Cloudflare refuses every key change \(code 10215\): release the fix from main first, then start a new run/);
    expect(cleDe(acte, 'working-directory')).toBe('services/media-service');
    expect(acte.join('\n')).toMatch(/^\s+CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}\s*$/m);

    expect(tout).not.toMatch(/GITHUB_ENV|GITHUB_OUTPUT/);
    expect(script).not.toMatch(/\$CLE"?\s*>/);
    expect(pas.indexOf(acte)).toBeGreaterThan(pas.indexOf(reprise));
  });

  it('calls only this Worker, at the address its release checks (the secret EXPO_PUBLIC_MEDIA_BASE, read through env:)', () => {
    const { acte } = lesEtapes();
    expect(acte.join('\n')).toMatch(/^\s+MEDIA_BASE: \$\{\{ secrets\.EXPO_PUBLIC_MEDIA_BASE \}\}\s*$/m);
    // The same secret, under the same name, as media-deploy's health check.
    expect(readFileSync(join(RACINE, DEPLOIEMENT), 'utf8')).toMatch(/^\s+MEDIA_BASE: \$\{\{ secrets\.EXPO_PUBLIC_MEDIA_BASE \}\}\s*$/m);
    expect(scriptDe(acte)).toContain('"${MEDIA_BASE%/}/ops/restauration"');
    const adresses = [...lire().matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
    for (const a of adresses) {
      expect(/^https:\/\/(x-access-token:\$\{PLATFORM_CONTRACTS_READ_TOKEN\}@)?github\.com\/beurni2\/platform-contracts$/.test(a), a).toBe(true);
    }
  });

  it('bounds every wait: each call to the door 30 s, the step that holds the key 20 min, the job 30 min', () => {
    const { tache } = laTache();
    const { acte } = lesEtapes();
    const appels = scriptDe(acte).split('\n').filter((l) => /\bcurl\b/.test(l));
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatch(/\bcurl -sS -m 30 /);
    expect(cleDe(acte, 'timeout-minutes')).toBe('20');
    expect(tache.lignes.map(sansCommentaire).filter((l) => /^ {4}timeout-minutes:/.test(l)).map((l) => l.trimEnd())).toEqual(['    timeout-minutes: 30']);
  });

  it('sends the key only as a header read from stdin, and never asks curl to print headers', () => {
    const tout = lire().split('\n').map(sansCommentaire);
    const avecCle = tout.filter((l) => /Authorization/.test(l));
    expect(avecCle.length).toBeGreaterThan(0);
    for (const l of avecCle) expect(l).toMatch(/printf 'Authorization: Bearer %s' "\$CLE" \| curl\b.*-H @-/);
    for (const l of tout.filter((x) => /\bcurl\b/.test(x))) {
      expect(l).not.toMatch(/\s(-v|--verbose|--trace\S*|-i|--include|-D|--dump-header)\b/);
    }
  });

  it('the last step takes the key off in every outcome, reads the key step\'s outcome, and never pipes a list into grep', () => {
    const { dernier } = lesEtapes();
    expect(cleDe(dernier, 'if')).toBe('always()');
    expect(cleDe(dernier, 'working-directory')).toBe('services/media-service');
    const corps = dernier.join('\n');
    expect(corps).toMatch(/^\s+CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}\s*$/m);
    expect(corps).toMatch(/^\s+CLE_ETAPE: \$\{\{ steps\.cle\.outcome \}\}\s*$/m);
    const script = scriptDe(dernier);
    expect(script).not.toMatch(/secret list[^\n]*\|/);
    const saute = script.indexOf('if [ "$CLE_ETAPE" = "skipped" ]; then');
    expect(saute).toBeGreaterThanOrEqual(0);
    expect(script.indexOf('wrangler')).toBeGreaterThan(saute);
    expect(script.indexOf('exit 0', saute)).toBeLessThan(script.indexOf('wrangler'));
  });

  it('every annotation has a title with no comma and no colon (either one would cut the title)', () => {
    const annonces = [...lire().matchAll(/::(error|notice|warning)\b([^\n]*)/g)];
    expect(annonces.length).toBeGreaterThan(12);
    for (const a of annonces) expect(a[2]!, a[0]).toMatch(/^ title=[^,:%\n]+::/);
  });

  it('writes nothing else: no other key, no deploy, no rollback, no build, no other secret', () => {
    const tout = lire();
    const ecritures = [...tout.matchAll(/wrangler\s+secret\s+(put|delete|bulk)\s*(\S*)/g)];
    expect(ecritures.map((m) => `${m[1]} ${m[2]}`).sort()).toEqual(['delete RESTAURATION_CLE', 'put RESTAURATION_CLE']);
    for (const l of tout.split('\n')) {
      expect(l).not.toMatch(/wrangler(\s+\S+)*\s+(deploy|rollback|versions)\b/);
      expect(l).not.toMatch(/pnpm build|bundle:worker|esbuild|wrangler\s+(d1|kv|r2|queues)\b/);
    }
    expect(tout).not.toMatch(/RESTAURATION_CLE_NEXT/);
    const secrets = new Set([...tout.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]));
    expect([...secrets].sort()).toEqual(['CLOUDFLARE_API_TOKEN', 'EXPO_PUBLIC_MEDIA_BASE', 'PLATFORM_CONTRACTS_READ_TOKEN']);
  });

  it('passes the release-chain gate as it stands (SHA pins, no npx, permissions, no secret in a script, the guard first)', () => {
    let sortie = '';
    let code = 0;
    try {
      sortie = execFileSync('node', ['scripts/gates/deploy-chain-locked.mjs', FICHIER], { cwd: RACINE, encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      code = e.status ?? 1;
      sortie = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    expect(sortie).not.toMatch(/FAILED|ERROR/);
    expect(sortie).toMatch(/^deploy-chain-locked OK — 1 workflow\(s\)/);
    expect(code).toBe(0);
  });
});

/* ─────────────────────────────── run under bash ─────────────────────────────── */

describe('CORBEILLE-PHOTO-1 — the Re-run refusal, run under bash', () => {
  const reprendre = (action: string, tentative: string): Promise<Jeu> =>
    jouer(scriptDe(lesEtapes().reprise), { env: { ACTION: action, GITHUB_RUN_ATTEMPT: tentative } });

  it('a Re-run of ramener is refused before any key exists; a first ramener and any regarder go on', async () => {
    const rejoue = await reprendre('ramener', '2');
    expect(rejoue.code, rejoue.sortie).toBe(1);
    expect(rejoue.sortie).toContain('::error title=This is a Re-run of ramener::Nothing was touched. Start a new run: Re-run replays the same inputs.');
    expect(rejoue.journal).toEqual([]);

    for (const [action, tentative] of [['ramener', '1'], ['regarder', '1'], ['regarder', '2']] as const) {
      const j = await reprendre(action, tentative);
      expect(j.code, `${action} ${tentative}\n${j.sortie}`).toBe(0);
      expect(j.sortie).not.toContain('Re-run');
      expect(j.journal).toEqual([]);
    }
  });
});

describe('CORBEILLE-PHOTO-1 — the key and the wait, run under bash', () => {
  it('a key the deploy tool refuses to put: named, nothing changed, the door never called', async () => {
    const refuse = await agir('regarder', { env: { FAUX_POSE: '1' } });
    expect(refuse.code, refuse.sortie).toBe(1);
    expect(ligneDe(refuse.sortie, '::error title=The key could not be put::')).toContain('Nothing was changed.');
    expect(refuse.journal).toEqual([POSE]);

    // The control: the put accepted, the run reaches the door, waits once, then looks.
    const pose = await agir('regarder');
    expect(pose.code, pose.sortie).toBe(0);
    expect(pose.journal).toEqual([POSE, corpsRegard, corpsRegard]);
  });

  it('an empty address: refused before any key is made', async () => {
    const j = await agir('regarder', { env: { MEDIA_BASE: '' } });
    expect(j.code, j.sortie).toBe(1);
    expect(j.sortie).toContain("::error title=The Worker's address is not set::EXPO_PUBLIC_MEDIA_BASE is empty. Nothing was changed.");
    expect(j.journal).toEqual([]);
  });

  it('401 for 90 s: both causes said (the key did not take, or a release from before the door), and no act is asked', async () => {
    const j = await agir('ramener', { depuis: DEPUIS }, { regarder: [NON] });
    expect(j.code, j.sortie).toBe(1);
    const ligne = ligneDe(j.sortie, '::error title=The door still answers 401::');
    expect(ligne).toContain('after 90 s');
    expect(ligne).toContain('Either the key did not take');
    expect(ligne).toContain('or the live Worker is a release from before the door, which answers 401 to every POST it does not know: then release it from main first.');
    expect(ligne).toContain('Nothing was changed.');
    // A look every 5 s on the fake clock, from 0 s to 90 s: 19 looks, never a ramener.
    expect(j.journal).toEqual([POSE, ...Array.from({ length: 19 }, () => corpsRegard)]);
  });

  it('no answer for 90 s: said as such, never as a 401', async () => {
    const j = await agir('regarder', {}, { regarder: ['perdu'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The Worker did not answer::')).toContain('for 90 s, at the address in EXPO_PUBLIC_MEDIA_BASE. Nothing was changed.');
    expect(j.sortie).not.toContain('still answers 401');
    expect(j.journal.filter((l) => l.startsWith('curl'))).toHaveLength(19);
  });

  it('a key that takes after a few tries: the run goes on', async () => {
    const j = await agir('regarder', {}, { regarder: [NON, NON, 'perdu', REGARDE] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.journal).toEqual([POSE, corpsRegard, corpsRegard, corpsRegard, corpsRegard, corpsRegard]);
  });
});

describe('CORBEILLE-PHOTO-1 — the acts, run under bash', () => {
  it('regarder prints the counts and the oldest and newest bin times, and nothing else of the answer', async () => {
    const j = await agir('regarder');
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie).toContain('photos in the bin: 3\n');
    expect(j.sortie).toContain('vignettes in the bin: 2\n');
    expect(j.sortie).toContain('oldest in the bin: 2026-11-20T10:00:00.000Z\n');
    expect(j.sortie).toContain('newest in the bin: 2026-11-27T10:00:00.000Z\n');
    expect(j.sortie).not.toContain('The count is not complete');

    const vide = await agir('regarder', {}, { regarder: ['200 {"ok":true,"photos":0,"vignettes":0,"complet":true}'] });
    expect(vide.code, vide.sortie).toBe(0);
    expect(vide.sortie).toContain('photos in the bin: 0\n');
    expect(vide.sortie).not.toContain('oldest in the bin');

    const plein = await agir('regarder', {}, { regarder: [REGARDE.replace('"complet":true', '"complet":false').replace('"photos":3', '"photos":10000')] });
    expect(plein.code, plein.sortie).toBe(0);
    expect(ligneDe(plein.sortie, '::warning title=The count is not complete::')).toContain('The numbers above are the least it holds.');
  });

  it('a look the door refuses is red with its reason; a depuis given with regarder is SENT, so the door refuses it; only machine words come out', async () => {
    const j = await agir('regarder', { depuis: DEPUIS }, { regarder: [REGARDE, '400 {"ok":false,"raison":"champ_invalide","champ":"depuis","autre":"qxfuite"}'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The look was refused::')).toContain('regarder answered 400 champ_invalide depuis. Nothing was changed.');
    expect(j.sortie).not.toContain('qxfuite');
    expect(j.journal).toEqual([POSE, corpsRegard, `curl {"action":"regarder","depuis":"${DEPUIS}"}`]);
  });

  it('ramener walks the pages: each next call carries the page mark the last answer gave, the totals are printed, and the marks are masked and never printed', async () => {
    const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [page(2, 0, SUITE_1), page(1, 1, SUITE_2), page(2, 0)] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.journal).toEqual([POSE, corpsRegard, corpsRamener(), corpsRamener(DEPUIS, SUITE_1), corpsRamener(DEPUIS, SUITE_2)]);
    expect(j.sortie).toContain('photos brought back: 5\n');
    expect(j.sortie).toContain('left in the bin because something is live at their place: 1\n');
    const sortie = j.sortie.split('\n');
    expect(sortie).toContain(`::add-mask::${SUITE_1}`);
    expect(sortie).toContain(`::add-mask::${SUITE_2}`);
    for (const l of sortie.filter((x) => !x.startsWith('::add-mask::'))) {
      expect(l).not.toContain(SUITE_1);
      expect(l).not.toContain(SUITE_2);
    }
    expect(sortie.indexOf(`::add-mask::${SUITE_1}`)).toBeLessThan(sortie.indexOf('photos brought back: 5'));
  });

  it('a page mark holding a % is masked as %25 (the runner reads %25 back as %)', async () => {
    const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [page(0, 0, 'qx%0Asuite'), page(0, 0)] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie.split('\n')).toContain('::add-mask::qx%250Asuite');
    expect(j.journal.at(-1)).toBe(corpsRamener(DEPUIS, 'qx%0Asuite'));
  });

  it('ramener with one page and no mark: one call, the totals', async () => {
    const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [page(3, 0)] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.journal).toEqual([POSE, corpsRegard, corpsRamener()]);
    expect(j.sortie).toContain('photos brought back: 3\n');
    expect(j.sortie).toContain('left in the bin because something is live at their place: 0\n');
  });

  it('ramener with no depuis: sent without it, so the door refuses it, red with its reason', async () => {
    const j = await agir('ramener', {}, { ramener: ['400 {"ok":false,"raison":"champ_invalide","champ":"depuis"}'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=ramener stopped::')).toContain('call 1 answered 400 champ_invalide depuis.');
    expect(j.journal).toEqual([POSE, corpsRegard, corpsRamener('')]);
  });

  it('a call refused or lost partway: red, with what came back before it, and no further call', async () => {
    for (const panne of ['500 {"ok":false}', 'perdu', '503 {"service":"media-service","status":"unavailable","reason":"storage_unbound"}', NON]) {
      const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [page(2, 0, SUITE_1), panne] });
      expect(j.code, `${panne}\n${j.sortie}`).toBe(1);
      const ligne = ligneDe(j.sortie, '::error title=ramener stopped::');
      expect(ligne, panne).toContain(`call 2 answered ${panne === 'perdu' ? '000' : panne.slice(0, 3)}`);
      expect(ligne, panne).toContain('Before it 2 photo(s) came back and 0 were left in the bin');
      expect(ligne, panne).toContain('A new run with the same depuis starts again from the beginning. The photos already brought back have left the bin and older ones are passed over, so it reaches further and never brings a photo back twice.');
      expect(ligne, panne).not.toContain('goes on from there');
      expect(j.journal, panne).toEqual([POSE, corpsRegard, corpsRamener(), corpsRamener(DEPUIS, SUITE_1)]);
      expect(j.sortie).not.toContain('photos brought back:');
    }
  });

  it('a 200 the run cannot read: red, named, no further call', async () => {
    for (const mauvais of [
      '200 not json',
      '200 {"ok":true}',
      '200 {"ok":true,"ramenees":-1,"dejaLa":0}',
      '200 {"ok":true,"ramenees":1.5,"dejaLa":0}',
      '200 {"ok":false,"ramenees":1,"dejaLa":0}',
      '200 {"ok":true,"ramenees":1,"dejaLa":0,"suite":""}',
      '200 {"ok":true,"ramenees":1,"dejaLa":0,"suite":7}',
      `200 {"ok":true,"ramenees":1,"dejaLa":0,"suite":"${'a'.repeat(1025)}"}`,
      '200 {"ok":true,"ramenees":1,"dejaLa":0,"suite":"qx\\nsuite"}',
    ]) {
      const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [mauvais] });
      expect(j.code, `${mauvais.slice(0, 80)}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=The answer could not be read::'), mauvais.slice(0, 80)).toContain('call 1 answered 200');
      expect(ligneDe(j.sortie, '::error title=The answer could not be read::'), mauvais.slice(0, 80)).toContain('A new run with the same depuis starts again from the beginning. The photos already brought back have left the bin and older ones are passed over, so it reaches further and never brings a photo back twice.');
      expect(j.journal, mauvais.slice(0, 80)).toEqual([POSE, corpsRegard, corpsRamener()]);
      expect(j.sortie).not.toContain('::add-mask::qx');
    }
  });

  it('at most 250 calls in one run: then red, with the totals and the way to go on', async () => {
    const j = await agir('ramener', { depuis: DEPUIS }, { ramener: [page(1, 0, SUITE_1)] });
    expect(j.code, j.sortie.slice(-2_000)).toBe(1);
    const ligne = ligneDe(j.sortie, '::error title=More photos wait in the bin::');
    expect(ligne).toContain('after 250 calls. 250 photo(s) came back and 0 were left in the bin');
    expect(ligne).toContain('Each call brings back at most 4 photos, so one run of 250 calls brings back up to 1,000 photos with their small pictures.');
    expect(ligne).toContain('A new run with the same depuis starts again from the beginning. The photos already brought back have left the bin and older ones are passed over, so it reaches further and never brings a photo back twice.');
    const ramenes = j.journal.filter((l) => l.startsWith('curl {"action":"ramener"'));
    expect(ramenes).toHaveLength(250);
    expect(ramenes[0]).toBe(corpsRamener());
    expect(ramenes[1]).toBe(corpsRamener(DEPUIS, SUITE_1));
  }, 120_000);

  it('every call carries the run\'s key and goes to this Worker\'s door', async () => {
    for (const j of [await agir('regarder'), await agir('ramener', { depuis: DEPUIS }, { ramener: [page(1, 0, SUITE_1), page(1, 0)] })]) {
      const appels = j.journal.filter((l) => l.startsWith('curl'));
      expect(appels.length).toBeGreaterThan(1);
      for (const l of appels) expect(l).not.toMatch(/SANS-CLE|AILLEURS/);
    }
  });
});

describe('CORBEILLE-PHOTO-1 — taking the key off, run under bash', () => {
  const retirer = (cleEtape: string, listes: string[], env: Record<string, string> = {}): Promise<Jeu> =>
    jouer(scriptDe(lesEtapes().dernier), { env: { CLE_ETAPE: cleEtape, ...env }, listes });
  const AMAIN = 'Remove it by hand now: Cloudflare dashboard, Workers & Pages, media-service, Settings, Variables and Secrets, RESTAURATION_CLE, delete (docs/runbooks/RESTAURATION.md).';

  it('the key step never ran: no key was put, said, green, and the deploy tool is never called', async () => {
    const j = await retirer('skipped', ['illisible']);
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie).toContain('The key step never ran, so this run put no key: nothing to take off.');
    expect(j.journal).toEqual([]);
  });

  it('listed, deleted, gone: green, with the list read again after the delete', async () => {
    for (const etape of ['success', 'failure', 'cancelled']) {
      const j = await retirer(etape, ['avec', 'sans']);
      expect(j.code, `${etape}\n${j.sortie}`).toBe(0);
      expect(j.sortie).toContain('RESTAURATION_CLE: taken off the Worker (the list read after the delete says so)');
      expect(j.journal).toEqual(['pnpm exec wrangler secret list', 'pnpm exec wrangler secret delete RESTAURATION_CLE (stdin: y)', 'pnpm exec wrangler secret list']);
    }
  });

  it('not listed: nothing to delete, green', async () => {
    const j = await retirer('failure', ['sans']);
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie).toContain('RESTAURATION_CLE: not on the Worker, nothing to take off');
    expect(j.journal).toEqual(['pnpm exec wrangler secret list']);
  });

  it('still listed after the delete: red, with the way to take it off by hand', async () => {
    const j = await retirer('success', ['avec', 'avec']);
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The key is still on the Worker::')).toBe(`::error title=The key is still on the Worker::RESTAURATION_CLE is still listed after the delete. ${AMAIN}`);
  });

  it('a delete that fails: red, named, with the way by hand', async () => {
    const j = await retirer('success', ['avec', 'sans'], { FAUX_EFFACE: '1' });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The key is still on the Worker::')).toBe(`::error title=The key is still on the Worker::taking RESTAURATION_CLE off failed. ${AMAIN}`);
    expect(j.journal).toEqual(['pnpm exec wrangler secret list', 'pnpm exec wrangler secret delete RESTAURATION_CLE (stdin: y)']);
  });

  it('a list that cannot be read, before or after the delete: red, never read as « absent »', async () => {
    const avant = await retirer('success', ['illisible']);
    expect(avant.code, avant.sortie).toBe(1);
    expect(ligneDe(avant.sortie, '::error title=The key list could not be read::')).toBe(`::error title=The key list could not be read::so RESTAURATION_CLE may still be on the Worker. ${AMAIN}`);
    expect(avant.journal).toEqual(['pnpm exec wrangler secret list']);

    const apres = await retirer('success', ['avec', 'illisible']);
    expect(apres.code, apres.sortie).toBe(1);
    expect(ligneDe(apres.sortie, '::error title=The key list could not be read::')).toBe(`::error title=The key list could not be read::after the delete, so RESTAURATION_CLE may still be on the Worker. ${AMAIN}`);
  });
});
