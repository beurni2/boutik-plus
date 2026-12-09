import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ═══ RESTAURATION-1 — the workflow that rewinds one book of offer-service,
 *     read as text and run under bash ═══
 *
 * The run is the founder's own tap on the live Worker, so what it may never do
 * is pinned here: start any other way, run from a branch, run before the
 * release guard, show the object's name before it is masked, keep its one-run
 * key anywhere but the shell that made it, leave that key on the Worker, call
 * a rewind « nothing » when it may be set, or write anything else. The file is
 * read inside each test, so a missing file is a red test, not a broken suite.
 *
 * The steps that decide something are RUN, not only read: their own scripts,
 * cut out of the file, under the real bash, node and openssl. Only what would
 * reach a live service or the clock is stood in for, each stand-in bounded:
 *   · `curl` — the door. It answers by the act in the body, from a list of
 *     answers per act (the n-th call gets the n-th line, then the last again);
 *     « perdu » is an answer that never came (curl's own exit 28, code 000).
 *     It writes one journal line per call: the act, any instant or marque, and
 *     a loud mark if the key header, the address or the body is not what the
 *     run must send. It models no other behaviour of the door.
 *   · `pnpm` — wrangler. `secret put` records whether a 64-hex key came on
 *     stdin and exits FAUX_POSE; `secret list` prints wrangler 4.130.0's own
 *     JSON layout (`JSON.stringify(list, null, "  ")`) from a list of states
 *     per call (avec · sans · illisible); `secret delete` exits FAUX_EFFACE.
 *   · `date +%s` and `sleep N` — one fake clock in a file, so a 90 s wait
 *     takes no time; `sleep N` moves it N seconds. Nothing else is modelled.
 */

const RACINE = fileURLToPath(new URL('../../../', import.meta.url));
const FICHIER = '.github/workflows/restauration.yml';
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

/** The steps of a job, each the raw lines of one `- ` item (a comment line between two steps goes with neither script). */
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

/** The one job, and its steps. */
function laTache(): { tache: Tache; pas: string[][]; texte: string[] } {
  const ts = taches(lignes());
  expect(ts.map((t) => t.nom)).toEqual(['restauration']);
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

/** The door's own class list, read from the Worker (the same constant the e2e pins to wrangler.toml). */
function classesDeLaPorte(): string[] {
  const src = readFileSync(join(RACINE, 'services/offer-service/worker/index.ts'), 'utf8');
  const m = src.match(/const CLASSES_RESTAURATION\b[^=]*=\s*\[([^\]]*)\]/);
  expect(m, 'CLASSES_RESTAURATION in worker/index.ts').not.toBeNull();
  return [...m![1]!.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]!);
}

/** The steps the tests run: the guard, the mask, the key-and-act step (id cle), the last. */
function lesEtapes(): { garde: number; masque: string[]; acte: string[]; dernier: string[]; pas: string[][]; texte: string[] } {
  const { pas, texte } = laTache();
  const garde = pas.findIndex((p) => scriptDe(p) !== '');
  const acte = pas.find((p) => cleDe(p, 'id') === 'cle');
  expect(acte, 'a step with id: cle').toBeDefined();
  return { garde, masque: pas[garde + 1]!, acte: acte!, dernier: pas[pas.length - 1]!, pas, texte };
}

/* ───────────────────────────── the stand-ins ───────────────────────────── */

/** The book now, as the look just before a rewind answers it. */
const AVANT = '0000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b';
/** The undo bookmark a restore answers. */
const RETOUR = '0000007c-0000b26f-00001539-0c3e87bb37b3db5cc52eedb93cd3b96c';
/** The bookmark the founder asks to go back to. */
const VOULUE = '00000070-0000a000-00001000-0c3e87bb37b3db5cc52eedb93cd3b900';
/** The book after a restart that took: neither the bookmark from before nor the undo one. */
const APRES = '0000007d-0000b270-0000153a-0c3e87bb37b3db5cc52eedb93cd3b96d';
const BASE = 'https://offer-service.exemple/';
const ADRESSE = 'https://offer-service.exemple/ops/restauration';
/** What the door answers for the run's object: the SHA-256 of « OFFER:<the name> », never the name. */
const EMPREINTE = createHash('sha256').update('OFFER:offre-essai-restauration', 'utf8').digest('hex');
const REGARDE = `200 {"ok":true,"maintenant":"${AVANT}","empreinte":"${EMPREINTE}"}`;
const REGARDE_APRES = `200 {"ok":true,"maintenant":"${APRES}","empreinte":"${EMPREINTE}"}`;
const RESTAURE = `200 {"ok":true,"retour":"${RETOUR}","empreinte":"${EMPREINTE}"}`;
const REDEMARRE = `202 {"ok":true,"redemarre":true,"empreinte":"${EMPREINTE}"}`;
const NON = '401 {"error":"unauthorized"}';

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
resume=$(node -e '
  const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const e = require(process.env.GITHUB_EVENT_PATH).inputs;
  let s = String(c.action);
  if (c.instant !== undefined) s += " instant=" + c.instant;
  if (c.marque !== undefined) s += " marque=" + c.marque;
  const autres = Object.keys(c).filter((k) => !["classe", "nom", "action", "instant", "marque"].includes(k));
  if (c.classe !== e.classe || c.nom !== e.nom || autres.length > 0) s += " CORPS-FAUX";
  process.stdout.write(s);
' "$corps")
action="\${resume%% *}"
[[ "$entete" =~ ^Authorization:\\ Bearer\\ [0-9a-f]{64}$ ]] || resume="$resume SANS-CLE"
[ "$adresse" = "$FAUX_ADRESSE" ] || resume="$resume AILLEURS"
echo "curl $resume" >> "$FAUX_JOURNAL"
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
      avec) node -e 'console.log(JSON.stringify([{ name: "FULFILLMENT_OPS_SECRET", type: "secret_text" }, { name: "RESTAURATION_CLE", type: "secret_text" }], null, "  "))' ;;
      sans) node -e 'console.log(JSON.stringify([{ name: "FULFILLMENT_OPS_SECRET", type: "secret_text" }], null, "  "))' ;;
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

interface Jeu { code: number; sortie: string; journal: string[]; resume: string }
interface Scene {
  env?: Record<string, string>;
  inputs?: Record<string, string>;
  porte?: Partial<Record<'regarder' | 'restaurer' | 'redemarrer', string[]>>;
  listes?: string[];
}

/** Runs one step's own script under bash, the stand-ins first on PATH. */
async function jouer(script: string, scene: Scene = {}): Promise<Jeu> {
  expect(script, 'the step has a script').not.toBe('');
  const ici = mkdtempSync(join(tmpdir(), 'restauration-jeu-'));
  try {
    const bin = join(ici, 'bin');
    mkdirSync(bin);
    for (const [nom, corps] of [['curl', FAUX_CURL], ['pnpm', FAUX_PNPM], ['date', FAUX_DATE], ['sleep', FAUX_SLEEP]] as const) {
      writeFileSync(join(bin, nom), corps, { mode: 0o755 });
    }
    const porte = join(ici, 'porte');
    mkdirSync(porte);
    const reponses = { regarder: [REGARDE], restaurer: [RESTAURE], redemarrer: [REDEMARRE], ...scene.porte };
    for (const [action, ls] of Object.entries(reponses)) writeFileSync(join(porte, action), `${ls.join('\n')}\n`);
    const listes = join(ici, 'listes');
    writeFileSync(listes, `${(scene.listes ?? ['avec', 'sans']).join('\n')}\n`);
    const horloge = join(ici, 'horloge');
    writeFileSync(horloge, '1764000000');
    const evenement = join(ici, 'evenement.json');
    writeFileSync(evenement, JSON.stringify({ inputs: scene.inputs ?? { classe: 'OFFER', nom: 'offre-essai-restauration', action: 'regarder' } }));
    const journal = join(ici, 'journal');
    writeFileSync(journal, '');
    const resume = join(ici, 'resume.md');
    writeFileSync(resume, '');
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
            PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: ici, RUNNER_TEMP: ici, GITHUB_EVENT_PATH: evenement,
            FAUX_JOURNAL: journal, FAUX_PORTE: porte, FAUX_LISTES: listes, FAUX_HORLOGE: horloge, FAUX_ADRESSE: ADRESSE,
            GITHUB_STEP_SUMMARY: resume,
            ...scene.env,
          },
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          resolve(err === null ? { code: 0, sortie: stdout } : { code: typeof err.code === 'number' ? err.code : 1, sortie: `${stdout}${stderr}` });
        },
      );
      enfant.stdin?.end();
    });
    return { code, sortie, journal: readFileSync(journal, 'utf8').split('\n').filter(Boolean), resume: readFileSync(resume, 'utf8') };
  } finally {
    rmSync(ici, { recursive: true, force: true });
  }
}

const POSE = 'pnpm exec wrangler secret put RESTAURATION_CLE (a 64-hex key on stdin)';
const ligneDe = (sortie: string, debut: string): string => sortie.split('\n').find((l) => l.startsWith(debut)) ?? '';

/** The key-and-act step run for one act, the door answering as given. */
async function agir(action: string, extra: { instant?: string; marque?: string; env?: Record<string, string> } = {}, porte: Scene['porte'] = {}): Promise<Jeu> {
  const { acte } = lesEtapes();
  const inputs: Record<string, string> = { classe: 'OFFER', nom: 'offre-essai-restauration', action };
  if (extra.instant) inputs['instant'] = extra.instant;
  if (extra.marque) inputs['marque'] = extra.marque;
  return jouer(scriptDe(acte), {
    inputs,
    env: { OFFER_BASE: BASE, CLASSE: 'OFFER', ACTION: action, INSTANT: extra.instant ?? '', MARQUE: extra.marque ?? '', ...extra.env },
    porte,
  });
}

/* ─────────────────────────────── read as text ─────────────────────────────── */

describe('RESTAURATION-1 — the rewind workflow, read as text', () => {
  it('starts only by a hand dispatch', () => {
    const on = (blocDuHaut(lignes(), 'on') ?? []).map(sansCommentaire);
    expect(on.length).toBeGreaterThan(0);
    const declencheurs = on.map((l) => l.match(/^ {2}([\w-]+):/)?.[1]).filter((x): x is string => x !== undefined);
    expect(declencheurs).toEqual(['workflow_dispatch']);
  });

  it('asks exactly classe (the door\'s own list, the offer book only), nom, action, instant and marque — no worker, this repo has one', () => {
    const e = entrees();
    expect([...e.keys()]).toEqual(['classe', 'nom', 'action', 'instant', 'marque']);

    const classe = e.get('classe')!;
    expect(propriete(classe, 'type')).toBe('choice');
    expect(propriete(classe, 'required')).toBe('true');
    expect(options(classe)).toEqual(classesDeLaPorte());
    // The founder's choice: the paid-order book is left out (worker/index.ts names why).
    expect(options(classe)).toEqual(['OFFER']);

    const nom = e.get('nom')!;
    expect(propriete(nom, 'type')).toBe('string');
    expect(propriete(nom, 'required')).toBe('true');
    // A default would be an object's name written in a public file.
    expect(propriete(nom, 'default')).toBeNull();

    const action = e.get('action')!;
    expect(propriete(action, 'type')).toBe('choice');
    expect(propriete(action, 'required')).toBe('true');
    // `regarder` first: it is what a hurried tap gets, and it changes nothing.
    expect(options(action)).toEqual(['regarder', 'restaurer', 'redemarrer']);

    for (const champ of ['instant', 'marque']) {
      expect(propriete(e.get(champ)!, 'type'), champ).toBe('string');
      expect(propriete(e.get(champ)!, 'required'), champ).toBe('false');
      expect(propriete(e.get(champ)!, 'default'), champ).toBeNull();
    }
  });

  it('holds read-only permissions, as the service releases (the guard reads ci through the job\'s token)', () => {
    const perms = (blocDuHaut(lignes(), 'permissions') ?? []).slice(1).map(sansCommentaire).map((l) => l.trim()).filter(Boolean);
    expect(perms.sort()).toEqual(['actions: read', 'contents: read']);
  });

  it('queues with every other run that changes the offer Worker and never cancels a run in flight', () => {
    const conc = (blocDuHaut(lignes(), 'concurrency') ?? []).slice(1).map(sansCommentaire).map((l) => l.trim()).filter(Boolean);
    // One queue per Worker: a release, a rollback and a rewind never act on it at once. A waiting run replaced by a newer one shows « cancelled » and is started again.
    expect(conc.sort()).toEqual(['cancel-in-progress: false', 'group: offer-service']);
  });

  it('runs one job, on main only, behind the production environment, with the release guard as its first run step', () => {
    const { tache } = laTache();
    const { garde, pas } = lesEtapes();
    const propres = tache.lignes.map(sansCommentaire);
    expect(propres.filter((l) => /^ {4}if:/.test(l)).map((l) => l.trimEnd())).toEqual(["    if: github.ref == 'refs/heads/main'"]);
    expect(propres.filter((l) => /^ {4}environment:/.test(l)).map((l) => l.trimEnd())).toEqual(['    environment: production']);

    expect(scriptDe(pas[garde]!).trim()).toBe('bash scripts/deploy-only-main.sh --rewind');
    expect(pas[garde]!.join('\n')).toMatch(/^\s+GH_TOKEN: \$\{\{ github\.token \}\}\s*$/m);
    // Only the step that fetches this commit may come before the guard: the same pinned action offer-deploy starts with.
    expect(garde).toBe(1);
    const premiere = cleDe(pas[0]!, 'uses') ?? '';
    expect(premiere).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}\b/);
    const deploiement = taches(readFileSync(join(RACINE, '.github/workflows/offer-deploy.yml'), 'utf8').split('\n'));
    expect(deploiement.length).toBeGreaterThan(0);
    expect(premiere).toBe(cleDe(etapes(deploiement[0]!)[0]!, 'uses'));
  });

  it('masks the object\'s name in the step right after the guard, before any other step reads the run\'s record', () => {
    const { garde, masque, texte } = lesEtapes();
    const lecteurs = texte.map((t, i) => (/GITHUB_EVENT_PATH/.test(t) ? i : -1)).filter((i) => i >= 0);
    expect(lecteurs[0]).toBe(garde + 1);
    const script = scriptDe(masque);
    expect(script).toMatch(/GITHUB_EVENT_PATH/);
    expect(script).toMatch(/::add-mask::/);
    // The runner reads %25 back as %, so a name holding « %0A » is masked whole.
    expect(script).toContain('.replace(/%/g, "%25")');
  });

  it('never writes the name as an expression, anywhere in the file (an env: value is printed before a mask applies)', () => {
    const tout = lire();
    expect(tout).not.toMatch(/inputs\.nom\b/);
    expect(tout).not.toMatch(/inputs\[\s*['"]nom['"]\s*\]/);
    expect(tout).not.toMatch(/github\.event\.inputs/);
    expect(tout).not.toMatch(/toJSON\(\s*(inputs|github)/);
    expect(tout).not.toMatch(/^run-name:/m);
  });

  it('makes one key for this run only — generated, masked, then piped onto the Worker — and it never leaves that step', () => {
    const tout = lire();
    const { masque, acte, pas } = lesEtapes();
    expect(tout.match(/secret put/g)).toHaveLength(1);
    expect(scriptDe(acte)).toMatch(/secret put/);
    const script = scriptDe(acte);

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
    expect(cleDe(acte, 'working-directory')).toBe('services/offer-service');
    expect(acte.join('\n')).toMatch(/^\s+CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}\s*$/m);

    // The key lives in that shell alone: never handed to a later step, never written to a file.
    expect(tout).not.toMatch(/GITHUB_ENV|GITHUB_OUTPUT/);
    expect(script).not.toMatch(/\$CLE"?\s*>/);
    expect(pas.indexOf(acte)).toBeGreaterThan(pas.indexOf(masque));
  });

  it('calls only this Worker, at the address its release checks (the secret EXPO_PUBLIC_OFFER_BASE, read through env:)', () => {
    const { acte } = lesEtapes();
    expect(acte.join('\n')).toMatch(/^\s+OFFER_BASE: \$\{\{ secrets\.EXPO_PUBLIC_OFFER_BASE \}\}\s*$/m);
    // The same secret, under the same name, as offer-deploy's health check.
    expect(readFileSync(join(RACINE, '.github/workflows/offer-deploy.yml'), 'utf8')).toMatch(/^\s+OFFER_BASE: \$\{\{ secrets\.EXPO_PUBLIC_OFFER_BASE \}\}\s*$/m);
    const script = scriptDe(acte);
    expect(script).toContain('"${OFFER_BASE%/}/ops/restauration"');
    // No address is written in the file but the platform-contracts grant of the install step.
    const adresses = [...lire().matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
    for (const a of adresses) {
      expect(/^https:\/\/(x-access-token:\$\{PLATFORM_CONTRACTS_READ_TOKEN\}@)?github\.com\/beurni2\/platform-contracts$/.test(a), a).toBe(true);
    }
  });

  it('bounds every wait: each call to the door 30 s, the step that holds the key 10 min, the job 20 min', () => {
    const { tache } = laTache();
    const { acte } = lesEtapes();
    const script = scriptDe(acte);
    const appels = script.split('\n').filter((l) => /\bcurl\b/.test(l));
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatch(/\bcurl -sS -m 30 /);
    expect(cleDe(acte, 'timeout-minutes')).toBe('10');
    expect(tache.lignes.map(sansCommentaire).filter((l) => /^ {4}timeout-minutes:/.test(l)).map((l) => l.trimEnd())).toEqual(['    timeout-minutes: 20']);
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
    expect(cleDe(dernier, 'working-directory')).toBe('services/offer-service');
    const corps = dernier.join('\n');
    expect(corps).toMatch(/^\s+CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}\s*$/m);
    expect(corps).toMatch(/^\s+CLE_ETAPE: \$\{\{ steps\.cle\.outcome \}\}\s*$/m);
    const script = scriptDe(dernier);
    // Never `list | grep -q` under pipefail: a list that cannot be read must be seen, never read as « absent ».
    expect(script).not.toMatch(/secret list[^\n]*\|/);
    const saute = script.indexOf('if [ "$CLE_ETAPE" = "skipped" ]; then');
    expect(saute).toBeGreaterThanOrEqual(0);
    expect(script.indexOf('wrangler')).toBeGreaterThan(saute);
    expect(script.indexOf('exit 0', saute)).toBeLessThan(script.indexOf('wrangler'));
  });

  it('every annotation has a title with no comma and no colon (either one would cut the title)', () => {
    const tout = lire();
    const annonces = [...tout.matchAll(/::(error|notice|warning)\b([^\n]*)/g)];
    expect(annonces.length).toBeGreaterThan(14);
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
    expect([...secrets].sort()).toEqual(['CLOUDFLARE_API_TOKEN', 'EXPO_PUBLIC_OFFER_BASE', 'PLATFORM_CONTRACTS_READ_TOKEN']);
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

describe('RESTAURATION-1 — the mask step, run under bash', () => {
  const masquer = (nom: string, action = 'regarder', tentative = '1'): Promise<Jeu> =>
    jouer(scriptDe(lesEtapes().masque), { inputs: { classe: 'OFFER', nom, action }, env: { GITHUB_RUN_ATTEMPT: tentative } });

  it('masks a good name at once, with % written %25, and touches nothing', async () => {
    const j = await masquer('offre%0Aessai');
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie.split('\n')[0]).toBe('::add-mask::offre%250Aessai');
    expect(j.journal).toEqual([]);
    const long = await masquer('n'.repeat(200));
    expect(long.code, long.sortie).toBe(0);
    expect(long.sortie).toContain(`::add-mask::${'n'.repeat(200)}`);
  });

  it('refuses a name with a line break, an empty one and one past 200 characters — and never prints it', async () => {
    for (const nom of ['qxa-ligne\nqxb-ligne', 'qxa-ligne\rqxb-ligne', '', 'qxa-ligne'.repeat(23)]) {
      const j = await masquer(nom);
      expect(j.code, JSON.stringify(nom)).toBe(1);
      expect(j.sortie).toContain('::error title=The name was refused::it must be one line of 1 to 200 characters. Nothing was touched.');
      expect(j.sortie).not.toContain('qxa-ligne');
      expect(j.sortie).not.toContain('qxb-ligne');
      expect(j.sortie).not.toContain('::add-mask::');
      expect(j.journal).toEqual([]);
    }
  });

  it('refuses a Re-run of restaurer (it replays the same inputs) before any key exists, the name masked first', async () => {
    const rejoue = await masquer('offre-essai-restauration', 'restaurer', '2');
    expect(rejoue.code, rejoue.sortie).toBe(1);
    const sortie = rejoue.sortie.split('\n');
    expect(sortie[0]).toBe('::add-mask::offre-essai-restauration');
    expect(rejoue.sortie).toContain('::error title=This is a Re-run of restaurer::Nothing was touched. Start a new run: Re-run replays the same inputs and would rewind again.');
    expect(rejoue.journal).toEqual([]);

    for (const [action, tentative] of [['restaurer', '1'], ['regarder', '2'], ['redemarrer', '3']] as const) {
      const j = await masquer('offre-essai-restauration', action, tentative);
      expect(j.code, `${action} ${tentative}\n${j.sortie}`).toBe(0);
      expect(j.sortie).not.toContain('Re-run');
    }
  });
});

describe('RESTAURATION-1 — the key and the wait, run under bash', () => {
  it('a key the deploy tool refuses to put: named, nothing changed, the door never called', async () => {
    const refuse = await agir('regarder', { env: { FAUX_POSE: '1' } });
    expect(refuse.code, refuse.sortie).toBe(1);
    expect(ligneDe(refuse.sortie, '::error title=The key could not be put::')).toContain('Nothing was changed.');
    expect(refuse.journal).toEqual([POSE]);

    // The control: the put accepted, the run reaches the door, waits once, then looks.
    const pose = await agir('regarder');
    expect(pose.code, pose.sortie).toBe(0);
    expect(pose.journal).toEqual([POSE, 'curl regarder', 'curl regarder']);
  });

  it('an empty address: refused before any key is made', async () => {
    const j = await agir('regarder', { env: { OFFER_BASE: '' } });
    expect(j.code, j.sortie).toBe(1);
    expect(j.sortie).toContain("::error title=The Worker's address is not set::EXPO_PUBLIC_OFFER_BASE is empty. Nothing was changed.");
    expect(j.journal).toEqual([]);
  });

  it('401 for 90 s: both causes said (the key did not take, or a release from before the door), and no act is asked', async () => {
    const j = await agir('restaurer', { marque: VOULUE }, { regarder: [NON] });
    expect(j.code, j.sortie).toBe(1);
    const ligne = ligneDe(j.sortie, '::error title=The door still answers 401::');
    expect(ligne).toContain('after 90 s');
    expect(ligne).toContain('Either the key did not take');
    expect(ligne).toContain('or the live Worker is a release from before the door, which answers 401 to every /ops path it does not know: then release it from main first.');
    expect(ligne).toContain('Nothing was changed.');
    // A look every 5 s on the fake clock, from 0 s to 90 s: 19 looks, never a restore.
    expect(j.journal).toEqual([POSE, ...Array.from({ length: 19 }, () => 'curl regarder')]);
  });

  it('no answer for 90 s: said as such, never as a 401', async () => {
    const j = await agir('regarder', {}, { regarder: ['perdu'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The Worker did not answer::')).toContain('for 90 s');
    expect(j.sortie).not.toContain('still answers 401');
    expect(j.journal.filter((l) => l.startsWith('curl'))).toHaveLength(19);
  });

  it('a key that takes after a few tries: the run goes on', async () => {
    const j = await agir('regarder', {}, { regarder: [NON, NON, 'perdu', REGARDE] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.journal).toEqual([POSE, 'curl regarder', 'curl regarder', 'curl regarder', 'curl regarder', 'curl regarder']);
  });
});

describe('RESTAURATION-1 — the acts, run under bash', () => {
  it('regarder prints the bookmark now, and the one of the moment asked', async () => {
    const j = await agir('regarder');
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie).toContain(`maintenant (this book now): ${AVANT}`);

    const instant = '2026-11-27T08:00:00Z';
    const a = await agir('regarder', { instant }, { regarder: [REGARDE, `200 {"ok":true,"maintenant":"${AVANT}","aInstant":"${RETOUR}"}`] });
    expect(a.code, a.sortie).toBe(0);
    expect(a.sortie).toContain(`aInstant (this book at ${instant}): ${RETOUR}`);
    expect(a.journal).toEqual([POSE, 'curl regarder', `curl regarder instant=${instant}`]);
  });

  it('a look the door refuses is red with its reason, and only machine words ever come out of an answer', async () => {
    const j = await agir('regarder', { marque: VOULUE }, { regarder: [REGARDE, '400 {"ok":false,"raison":"champ_invalide","champ":"marque","nom":"qxfuite"}'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=The look was refused::')).toContain('regarder answered 400 champ_invalide marque. Nothing was changed.');
    expect(j.sortie).not.toContain('qxfuite');
    // The marque given with a look is SENT, so the door refuses it, never silently dropped.
    expect(j.journal).toEqual([POSE, 'curl regarder', `curl regarder marque=${VOULUE}`]);
  });

  it('restaurer: the bookmark now is read and printed first, then the rewind, the undo line, the restart and a new look', async () => {
    const j = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, REGARDE_APRES] });
    expect(j.code, j.sortie).toBe(0);
    const s = j.sortie;
    const avant = s.indexOf(`maintenant (this book just before the rewind): ${AVANT}`);
    const annuler = s.indexOf(`::notice title=How to undo this restore::to undo, run this again with action restaurer and marque ${RETOUR}. That undo is itself a rewind: it forgets what the book writes after this restore.`);
    const apres = s.indexOf(`maintenant (this book now, after the rewind): ${APRES}`);
    expect(avant).toBeGreaterThanOrEqual(0);
    expect(annuler).toBeGreaterThan(avant);
    expect(apres).toBeGreaterThan(annuler);
    expect(j.journal).toEqual([POSE, 'curl regarder', 'curl regarder', `curl restaurer marque=${VOULUE}`, 'curl redemarrer', 'curl regarder']);
  });

  it('restaurer: no bookmark-shaped answer to the look just before — nothing is asked', async () => {
    for (const regard of ['200 {"ok":true}', '200 {"ok":true,"maintenant":"pas-une-marque"}', '200 null', '503 {"ok":false,"raison":"objet_indisponible"}']) {
      const j = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, regard] });
      expect(j.code, `${regard}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=Nothing was set::')).toContain('with no bookmark to come back to: the rewind was not asked.');
      expect(j.journal, regard).toEqual([POSE, 'curl regarder', 'curl regarder']);
    }
  });

  it('restaurer: a 4xx, 501 restauration_indisponible and 503 classe_indisponible say « Nothing was set »; every other answer says « may be set », with the bookmark from just before and no restart', async () => {
    const jusquAuRewind = [POSE, 'curl regarder', 'curl regarder', `curl restaurer marque=${VOULUE}`];
    for (const [reponse, mot] of [
      ['400 {"ok":false,"raison":"champ_invalide","champ":"marque"}', 'restaurer answered 400 champ_invalide marque: the door refused it before the book was touched.'],
      ['401 {"error":"unauthorized"}', 'restaurer answered 401'],
      ['404 {"service":"offer-service","status":"not_found"}', 'restaurer answered 404'],
      ['501 {"ok":false,"raison":"restauration_indisponible"}', 'restaurer answered 501 restauration_indisponible: the rewind was refused before it was set.'],
      ['503 {"ok":false,"raison":"classe_indisponible"}', 'restaurer answered 503 classe_indisponible: the rewind was refused before it was set.'],
    ] as const) {
      const j = await agir('restaurer', { marque: VOULUE }, { restaurer: [reponse] });
      expect(j.code, `${reponse}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=Nothing was set::'), reponse).toContain(mot);
      expect(j.sortie, reponse).not.toContain('may be set');
      expect(j.journal, reponse).toEqual(jusquAuRewind);
    }

    for (const reponse of [
      '503 {"ok":false,"raison":"objet_indisponible"}',
      '501 {"ok":false,"raison":"autre_chose"}',
      '501 {"ok":false}',
      '501 {"ok":false,"raison":"classe_indisponible"}',
      '503 {"ok":false,"raison":"restauration_indisponible"}',
      '500 {"ok":false,"raison":"restauration_indisponible"}',
      '502 <html>bad gateway</html>',
      '200 not json',
      'perdu',
    ]) {
      const j = await agir('restaurer', { marque: VOULUE }, { restaurer: [reponse] });
      expect(j.code, `${reponse}\n${j.sortie}`).toBe(1);
      if (reponse.startsWith('200')) {
        // A 200 is a rewind SET: the undo bookmark is missing, so it stops before the restart.
        const ligne = ligneDe(j.sortie, '::error title=The rewind is set but no undo bookmark came back::');
        expect(ligne, reponse).toContain(`To cancel the rewind, run again with action restaurer and marque ${AVANT}. That cancel is itself a rewind: it forgets what the book wrote since that bookmark.`);
      } else {
        const ligne = ligneDe(j.sortie, '::error title=The rewind may be set::');
        expect(ligne, `${reponse}\n${j.sortie}`).toContain(`To cancel it, run again with action restaurer and marque ${AVANT}. That cancel is itself a rewind: it forgets what the book wrote since that bookmark.`);
        // The cancel is ONE run: its own restore restarts the book. No second step named.
        expect(ligne, reponse).not.toContain('redemarrer');
      }
      expect(j.sortie, reponse).not.toContain('Nothing was set');
      expect(j.journal, reponse).toEqual(jusquAuRewind);
    }
  });

  it('restaurer: a 200 whose undo bookmark is missing or not in its shape stops before the restart, names the way back, and says the key coming off can be that restart', async () => {
    for (const reponse of ['200 {"ok":true}', '200 {"ok":true,"retour":"0000007c"}', `200 {"ok":true,"retour":"${RETOUR.toUpperCase()}"}`]) {
      const j = await agir('restaurer', { marque: VOULUE }, { restaurer: [reponse] });
      expect(j.code, `${reponse}\n${j.sortie}`).toBe(1);
      expect(ligneDe(j.sortie, '::error title=The rewind is set but no undo bookmark came back::'), reponse).toContain(
        `so the book was not restarted. The rewind happens at the book's next restart, and taking this run's key off at its end makes a new version of the Worker, which can be that restart. To cancel the rewind, run again with action restaurer and marque ${AVANT}.`,
      );
      expect(j.sortie, reponse).not.toContain('to undo, run this again');
      expect(j.journal.at(-1), reponse).toBe(`curl restaurer marque=${VOULUE}`);
    }
  });

  it('restaurer: a restart that fails after the rewind is set gives both ways out, and says the key coming off can be that restart', async () => {
    for (const redemarre of ['500 {"ok":false}', 'perdu', '503 {"ok":false,"raison":"objet_indisponible"}']) {
      const j = await agir('restaurer', { marque: VOULUE }, { redemarrer: [redemarre] });
      expect(j.code, `${redemarre}\n${j.sortie}`).toBe(1);
      const ligne = ligneDe(j.sortie, '::error title=The rewind is set but the book did not restart::');
      expect(ligne, redemarre).toContain("The rewind happens at the book's next restart, and taking this run's key off at its end makes a new version of the Worker, which can be that restart.");
      expect(ligne, redemarre).toContain('To make it happen now, run again with action redemarrer.');
      expect(ligne, redemarre).toContain(`To cancel it, run again with action restaurer and marque ${RETOUR}. That cancel is itself a rewind: it forgets what the book wrote since that bookmark.`);
      expect(j.journal.at(-1), redemarre).toBe('curl redemarrer');
    }
  });

  it('restaurer: a slow restart is read again for 30 s; a book that never answers is named with the undo line', async () => {
    const lent = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, 'perdu', '503 {"ok":false,"raison":"objet_indisponible"}', REGARDE_APRES] });
    expect(lent.code, lent.sortie).toBe(0);
    expect(lent.journal.slice(4)).toEqual(['curl redemarrer', 'curl regarder', 'curl regarder', 'curl regarder']);

    const muet = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, 'perdu'] });
    expect(muet.code, muet.sortie).toBe(1);
    const ligne = ligneDe(muet.sortie, '::error title=The book restarted but could not be read::');
    expect(ligne).toContain('for 30 s. Run again with action regarder to read it.');
    expect(ligne).toContain(`To undo the rewind, run again with action restaurer and marque ${RETOUR}. That undo is itself a rewind`);
    // A look every 3 s from 0 s to 30 s: 11 looks after the restart.
    expect(muet.journal.slice(5)).toEqual(Array.from({ length: 11 }, () => 'curl regarder'));
  });

  it('redemarrer alone restarts the book; a refused restart is red', async () => {
    const j = await agir('redemarrer');
    expect(j.code, j.sortie).toBe(0);
    expect(j.journal).toEqual([POSE, 'curl regarder', 'curl redemarrer']);
    const non = await agir('redemarrer', {}, { redemarrer: ['400 {"ok":false,"raison":"champ_inconnu","champ":"x"}'] });
    expect(non.code, non.sortie).toBe(1);
    expect(ligneDe(non.sortie, '::error title=The restart was refused::')).toContain('redemarrer answered 400 champ_inconnu x.');
  });

  it('every call carries the run\'s key, goes to this Worker\'s door, and sends the name only in its body', async () => {
    for (const j of [await agir('regarder'), await agir('restaurer', { marque: VOULUE }), await agir('redemarrer')]) {
      const appels = j.journal.filter((l) => l.startsWith('curl'));
      expect(appels.length).toBeGreaterThan(1);
      for (const l of appels) expect(l).not.toMatch(/SANS-CLE|AILLEURS|CORPS-FAUX/);
      expect(j.sortie).not.toContain('offre-essai-restauration');
    }
  });
});

describe('RESTAURATION-1 — taking the key off, run under bash', () => {
  const retirer = (cleEtape: string, listes: string[], env: Record<string, string> = {}): Promise<Jeu> =>
    jouer(scriptDe(lesEtapes().dernier), { env: { CLE_ETAPE: cleEtape, ...env }, listes });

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

  const AMAIN = 'Remove it by hand now: Cloudflare dashboard, Workers & Pages, offer-service, Settings, Variables and Secrets, RESTAURATION_CLE, delete (docs/runbooks/RESTAURATION.md).';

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

/* ─────────────── RESTAURATION-TRACE-3 — the fingerprint, the summary, the restart confirmed ─────────────── */

const LIGNE_EMPREINTE = `empreinte (this object's fingerprint): ${EMPREINTE}`;
const lignesEmpreinte = (sortie: string): string[] => sortie.split('\n').filter((l) => l.startsWith('empreinte ('));
/** The run summary: one list item per line the run said, in order. */
const resumeDe = (...ls: string[]): string => ls.map((l) => `- ${l}\n`).join('');
const SANS_EMPREINTE =
  '::warning title=No fingerprint::the door gave no fingerprint for this object, so this run cannot be found by it later. The live service is a release from before fingerprints; the act goes on.';

describe('RESTAURATION-TRACE-3 — the fingerprint and the run summary, run under bash', () => {
  it('only appends to the run summary, and nothing else new is written', () => {
    const tout = lire();
    const ecrits = tout.split('\n').map(sansCommentaire).filter((l) => /GITHUB_STEP_SUMMARY/.test(l));
    expect(ecrits.length).toBeGreaterThan(0);
    for (const l of ecrits) expect(l).toMatch(/>> "\$GITHUB_STEP_SUMMARY"/);
    expect(tout).not.toMatch(/GITHUB_ENV|GITHUB_OUTPUT/);
  });

  it('every act prints its fingerprint once, from the look that ends the key wait, and the summary holds the act, the fingerprint and the bookmarks', async () => {
    const vue = await agir('regarder');
    expect(vue.code, vue.sortie).toBe(0);
    expect(lignesEmpreinte(vue.sortie)).toEqual([LIGNE_EMPREINTE]);
    expect(vue.resume).toBe(resumeDe("action (this run's act): regarder", LIGNE_EMPREINTE, `maintenant (this book now): ${AVANT}`));

    const instant = '2026-11-27T08:00:00Z';
    const aInstant = await agir('regarder', { instant }, { regarder: [REGARDE, `200 {"ok":true,"maintenant":"${AVANT}","aInstant":"${RETOUR}","empreinte":"${EMPREINTE}"}`] });
    expect(aInstant.code, aInstant.sortie).toBe(0);
    expect(aInstant.resume).toBe(
      resumeDe("action (this run's act): regarder", LIGNE_EMPREINTE, `maintenant (this book now): ${AVANT}`, `aInstant (this book at ${instant}): ${RETOUR}`),
    );

    // Every answer of a restore carries the fingerprint: it is still said once.
    const rewind = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, REGARDE_APRES] });
    expect(rewind.code, rewind.sortie).toBe(0);
    expect(lignesEmpreinte(rewind.sortie)).toEqual([LIGNE_EMPREINTE]);
    expect(rewind.sortie).toContain(`retour (the bookmark that undoes this restore): ${RETOUR}`);
    expect(rewind.resume).toBe(
      resumeDe(
        "action (this run's act): restaurer",
        LIGNE_EMPREINTE,
        `maintenant (this book just before the rewind): ${AVANT}`,
        `marque (the bookmark asked for): ${VOULUE}`,
        `retour (the bookmark that undoes this restore): ${RETOUR}`,
        `maintenant (this book now, after the rewind): ${APRES}`,
      ),
    );

    const restart = await agir('redemarrer');
    expect(restart.code, restart.sortie).toBe(0);
    expect(lignesEmpreinte(restart.sortie)).toEqual([LIGNE_EMPREINTE]);
    expect(restart.resume).toBe(resumeDe("action (this run's act): redemarrer", LIGNE_EMPREINTE));
  });

  it('a red run keeps what it reached in the summary; a run that never got past the key wait writes none', async () => {
    const peutEtre = await agir('restaurer', { marque: VOULUE }, { restaurer: ['503 {"ok":false,"raison":"objet_indisponible"}'] });
    expect(peutEtre.code, peutEtre.sortie).toBe(1);
    expect(ligneDe(peutEtre.sortie, '::error title=The rewind may be set::')).not.toBe('');
    expect(peutEtre.resume).toBe(
      resumeDe("action (this run's act): restaurer", LIGNE_EMPREINTE, `maintenant (this book just before the rewind): ${AVANT}`, `marque (the bookmark asked for): ${VOULUE}`),
    );

    const ferme = await agir('restaurer', { marque: VOULUE }, { regarder: [NON] });
    expect(ferme.code, ferme.sortie).toBe(1);
    expect(ferme.resume).toBe('');
    expect(lignesEmpreinte(ferme.sortie)).toEqual([]);
  });

  it('a fingerprint not exactly 64 lowercase hex never comes out: a warning, and the act goes on', async () => {
    for (const mauvaise of [
      undefined,
      7,
      'offre-essai-restauration',
      'index',
      EMPREINTE.toUpperCase(),
      EMPREINTE.slice(1),
      `${EMPREINTE}a`,
      `${EMPREINTE}\n`,
      ` ${EMPREINTE}`,
      AVANT,
      'objet_indisponible',
    ]) {
      const attente = `200 ${JSON.stringify({ ok: true, maintenant: AVANT, empreinte: mauvaise })}`;
      const j = await agir('regarder', {}, { regarder: [attente, REGARDE] });
      const dit = `${JSON.stringify(mauvaise)}\n${j.sortie}`;
      expect(j.code, dit).toBe(0);
      expect(lignesEmpreinte(j.sortie), dit).toEqual([]);
      expect(ligneDe(j.sortie, '::warning title=No fingerprint::'), dit).toBe(SANS_EMPREINTE);
      if (typeof mauvaise === 'string' && mauvaise !== AVANT) expect(j.sortie, dit).not.toContain(mauvaise.trim());
      // The act still ran, and its own answer's fingerprint is not read in its place.
      expect(j.journal, dit).toEqual([POSE, 'curl regarder', 'curl regarder']);
      expect(j.resume, dit).toBe(resumeDe("action (this run's act): regarder", `maintenant (this book now): ${AVANT}`));
    }
  });

  it('a marque that is not in a bookmark\'s shape (an object id typed in the wrong field) is sent for the door to refuse, never said in the log or the summary', async () => {
    const tapee = 'pv:3f2b8c1e-5d4a-4e7b-9c6f-0a1d2e3f4b5c';
    const j = await agir('restaurer', { marque: tapee }, { restaurer: ['400 {"ok":false,"raison":"champ_invalide","champ":"marque"}'] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=Nothing was set::')).toBe(
      '::error title=Nothing was set::restaurer answered 400 champ_invalide marque: the door refused it before the book was touched.',
    );
    for (const morceau of [tapee, '3f2b8c1e-5d4a-4e7b-9c6f-0a1d2e3f4b5c', 'marque (']) {
      expect(j.sortie, morceau).not.toContain(morceau);
      expect(j.resume, morceau).not.toContain(morceau);
    }
    expect(j.resume).toBe(resumeDe("action (this run's act): restaurer", LIGNE_EMPREINTE, `maintenant (this book just before the rewind): ${AVANT}`));
    expect(j.journal).toEqual([POSE, 'curl regarder', 'curl regarder', `curl restaurer marque=${tapee}`]);
  });

  it('the look that ends the key wait must be a 200: any other answer is red, nothing is asked, and nothing is said about a fingerprint', async () => {
    for (const fin of ['503 {"ok":false,"raison":"objet_indisponible"}', '404 {"service":"offer-service","status":"not_found"}', '400 {"ok":false,"raison":"champ_invalide","champ":"nom"}', '502 <html>bad gateway</html>']) {
      const code = fin.slice(0, 3);
      const mots = fin.startsWith('503') ? `${code} objet_indisponible` : fin.startsWith('400') ? `${code} champ_invalide nom` : code;
      for (const action of ['regarder', 'restaurer', 'redemarrer']) {
        // After the refused look the door would answer 200: only the new check stops the act.
        const j = await agir(action, action === 'restaurer' ? { marque: VOULUE } : {}, { regarder: [fin, REGARDE, REGARDE_APRES] });
        const dit = `${action} ${fin}\n${j.sortie}`;
        expect(j.code, dit).toBe(1);
        expect(ligneDe(j.sortie, '::error title=The look was refused::'), dit).toBe(
          `::error title=The look was refused::the door answered ${mots} to the look that ends the wait. Nothing was changed.`,
        );
        expect(j.sortie, dit).not.toContain('No fingerprint');
        expect(j.journal, dit).toEqual([POSE, 'curl regarder']);
        expect(j.resume, dit).toBe('');
      }
    }
  });

  it('the control: 64 hex in any field but the fingerprint still never comes out', async () => {
    const X = 'ab'.repeat(32);
    const vue = await agir('regarder', {}, { regarder: [REGARDE, `200 {"ok":true,"maintenant":"${X}","empreinte":"${EMPREINTE}"}`] });
    expect(vue.code, vue.sortie).toBe(0);
    expect(vue.sortie).not.toContain(X);
    const non = await agir('regarder', { marque: VOULUE }, { regarder: [REGARDE, `400 {"ok":false,"raison":"${X}","champ":"${X}"}`] });
    expect(non.code, non.sortie).toBe(1);
    expect(ligneDe(non.sortie, '::error title=The look was refused::')).toBe('::error title=The look was refused::regarder answered 400. Nothing was changed.');
    expect(non.sortie).not.toContain(X);
  });
});

describe('RESTAURATION-TRACE-3 — a restart is confirmed by a moved bookmark, run under bash', () => {
  const ATTEND = `::error title=Rewind still waiting::the rewind is still waiting: the book has not restarted (its bookmark is still ${AVANT}). The rewind happens at the book's next restart, and taking this run's key off at its end makes a new version of the Worker, which can be that restart. To make it happen now, run again with action redemarrer. To cancel it, run again with action restaurer and marque ${RETOUR}. That cancel is itself a rewind: it forgets what the book wrote since that bookmark.`;

  it('restaurer: the look after the restart answers the bookmark from just before the rewind — red, still waiting, with both ways out', async () => {
    const j = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, REGARDE] });
    expect(j.code, j.sortie).toBe(1);
    expect(ligneDe(j.sortie, '::error title=Rewind still waiting::')).toBe(ATTEND);
    expect(j.journal).toEqual([POSE, 'curl regarder', 'curl regarder', `curl restaurer marque=${VOULUE}`, 'curl redemarrer', 'curl regarder']);

    // A slow book that comes back with the same bookmark is still waiting too.
    const lent = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, 'perdu', REGARDE] });
    expect(lent.code, lent.sortie).toBe(1);
    expect(ligneDe(lent.sortie, '::error title=Rewind still waiting::')).toBe(ATTEND);
  });

  it('the control: a bookmark that moved is green and says nothing of waiting', async () => {
    const j = await agir('restaurer', { marque: VOULUE }, { regarder: [REGARDE, REGARDE, REGARDE_APRES] });
    expect(j.code, j.sortie).toBe(0);
    expect(j.sortie).not.toContain('still waiting');
  });
});
