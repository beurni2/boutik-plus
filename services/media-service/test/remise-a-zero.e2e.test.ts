import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * ═══ REMISE-A-ZERO — THE FRESH START erases every photo of media-service,
 *     the hidden bin included, behind its own one-run key ═══
 *
 * The founder's card (2026-12-10 16:43 UTC, « All three apps and the fund
 * desk »): everything written while the apps were being tested is erased once.
 * This Worker holds no Durable Object, only the photo store: the door answers
 * the two photo actions the workflow's driver sends, `compter-photos` (one
 * page of the whole bucket counted) and `vider-photos` (one page of the whole
 * bucket listed and deleted).
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd, with a real R2 binding. Photographs and vignettes are
 * written through the service's own doors, one taken down so it waits in the
 * bin, and the daily sweep leaves its outcome in the bucket; « it is gone » is
 * asked of the bucket itself and of the read route.
 *
 * Then end to end: the workflow's own driver (scripts/remise-a-zero.mjs) run
 * as a process against this Worker, with CLASSES {} and PHOTOS=1 exactly as
 * the workflow's media-service step sets them. With no class the driver asks
 * Cloudflare nothing: the stand-in only records that it was never asked.
 */

const LIMIT = 120_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DRIVER = join(ROOT, 'scripts', 'remise-a-zero.mjs');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'remise-a-zero.yml');
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();

const WRITE = 'test-media-write-remise-b26';
const REVOKE = 'test-media-revoke-remise-b26-kkkkkkkk';
const RESTAURATION = 'test-restauration-cle-remise-b26';
const CLE = 'test-remise-cle-media-b26';
const CLE_JUMELLE = 'test-remise-cle-media-b26-jumelle';
const AUTRE = 'test-autre-cle-b26';
const CRON = '17 3 * * *';
const REFUS = '401 {"error":"unauthorized"}';

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height` (the forge corbeille.e2e uses). */
function jpeg(width: number, height: number, total: number, remplissage = 0x12): Uint8Array {
  const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
  const tete = [
    0xff, 0xd8,
    ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
    ...seg(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
  ];
  const out = new Uint8Array(total);
  out.set(tete, 0);
  out.fill(remplissage, tete.length, total - 2);
  out[total - 2] = 0xff;
  out[total - 1] = 0xd9;
  return out;
}

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
const serveurs: Server[] = [];
afterAll(async () => {
  for (const s of serveurs) s.close();
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}, LIMIT);

interface Reponse { status: number; text: string; json: Record<string, unknown>; headers: Headers }

/** One media Worker on a fresh disk, with its bucket unless `seau: false`; `cle: null` leaves the key unset. */
async function ouvrir(o: { cle?: string | null; seau?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'remise-media-'));
  dirs.push(d);
  const cle = o.cle === undefined ? CLE : o.cle;
  const mf = new Miniflare({
    r2Persist: d,
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
    compatibilityDate: COMPAT,
    ...(o.seau === false ? {} : { r2Buckets: { BUCKET: 'remise-bucket' } }),
    bindings: {
      MEDIA_WRITE_SECRET: WRITE, MEDIA_REVOKE_SECRET: REVOKE, RESTAURATION_CLE: RESTAURATION, REMISE_A_ZERO_CLE_NEXT: CLE_JUMELLE,
      ...(cle !== null ? { REMISE_A_ZERO_CLE: cle } : {}),
    },
  });
  ouverts.push(mf);
  await mf.ready;

  const appel = async (methode: string, chemin: string, entetes: Record<string, string> = {}, corps?: BodyInit): Promise<Reponse> => {
    const res = await mf.dispatchFetch(`http://media${chemin}`, { method: methode, headers: entetes, ...(corps !== undefined ? { body: corps as never } : {}) });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // not JSON
    }
    return { status: res.status, text, json, headers: res.headers as unknown as Headers };
  };
  /** The door. `cle: null` sends no Authorization; a string body is sent as is. */
  const porte = (corps: unknown, k: string | null = CLE, methode = 'POST'): Promise<Reponse> => {
    const entetes: Record<string, string> = { 'Content-Type': 'application/json' };
    if (k !== null) entetes['Authorization'] = `Bearer ${k}`;
    const sansCorps = methode === 'GET' || methode === 'HEAD';
    return appel(methode, '/ops/remise-a-zero', entetes, sansCorps ? undefined : typeof corps === 'string' ? corps : JSON.stringify(corps));
  };
  const seau = () => mf.getR2Bucket('BUCKET');
  /** ASK THE BUCKET: every key it holds, sorted, the bin and the sweep's outcome included. */
  const cles = async (): Promise<string[]> => {
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list({ ...(cursor !== undefined ? { cursor } : {}) });
      out.push(...page.objects.map((x) => x.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  /** A photograph with its vignette, through the service's own doors. */
  const avecVignette = async (remplissage: number): Promise<string> => {
    const r = await appel('POST', '/media', { 'X-Write-Key': WRITE }, jpeg(1280, 1280, 2_000, remplissage));
    expect(r.status, r.text).toBe(201);
    const { ref, thumbToken } = r.json as { ref: string; thumbToken: string };
    const v = await appel('POST', `/media/thumb?for=${encodeURIComponent(ref)}`, { 'X-Write-Key': WRITE, 'X-Thumb-Token': thumbToken }, jpeg(320, 320, 1_500, remplissage + 0x40));
    expect(v.status, v.text).toBe(201);
    return ref;
  };
  /** A live photograph, one taken down (it waits in the bin, with its vignette), and the sweep's outcome. */
  const remplir = async (): Promise<{ vive: string; retiree: string }> => {
    const vive = await avecVignette(0x21);
    const retiree = await avecVignette(0x33);
    const r = await appel('POST', '/media/revoke', { 'X-Write-Key': REVOKE, 'Content-Type': 'application/json' }, JSON.stringify({ ref: retiree }));
    expect(r.status, r.text).toBe(200);
    await (await mf.getWorker()).scheduled({ scheduledTime: new Date(), cron: CRON });
    const toutes = await cles();
    expect(toutes).toEqual([`corbeille/${retiree}`, `corbeille/${retiree}~t`, 'etat/corbeille-balayage', vive, `${vive}~t`].sort());
    return { vive, retiree };
  };
  return { mf, appel, porte, seau, cles, remplir };
}

/* ═══════════════════════════ the configuration ═══════════════════════════ */

describe('this Worker holds no book and one photo store, and the workflow says so', () => {
  it('wrangler.toml binds no Durable Object and the one bucket; the workflow’s media-service step sends CLASSES {} and PHOTOS=1', () => {
    const cfg = unstable_readConfig({ config: TOML });
    expect(cfg.durable_objects.bindings).toEqual([]);
    expect((cfg.r2_buckets ?? []).map((b) => b.binding)).toEqual(['BUCKET']);
    const m = /WORKER_SCRIPT: media-service\n\s+CLASSES: '([^']*)'\n\s+PHOTOS: '([^']*)'/.exec(readFileSync(WORKFLOW, 'utf8'));
    expect(m, 'the workflow’s media-service step').not.toBeNull();
    expect(JSON.parse(m![1]!)).toEqual({});
    expect(m![2]).toBe('1');
  });
});

/* ═══════════════════════════ (1) the key ═══════════════════════════ */

describe('401 — the one key of the run, closed when unset, never a twin, and the bucket is not touched', () => {
  it(
    'no key, a wrong one, an empty one, the twin and every other key the Worker knows are refused',
    async () => {
      const b = await ouvrir();
      await b.remplir();
      const avant = await b.cles();
      for (const action of ['compter-photos', 'vider-photos']) {
        for (const k of [null, AUTRE, '', CLE_JUMELLE, WRITE, REVOKE, RESTAURATION, `${CLE}x`]) {
          const r = await b.porte({ action }, k);
          expect(`${r.status} ${r.text}`, `${action} ${String(k)}`).toBe(REFUS);
        }
        const r = await b.appel('POST', '/ops/remise-a-zero', { 'X-Write-Key': WRITE }, JSON.stringify({ action }));
        expect(`${r.status} ${r.text}`).toBe(REFUS);
      }
      expect(await b.cles(), 'ASK THE BUCKET: nothing moved').toEqual(avant);
    },
    LIMIT,
  );

  it(
    'with REMISE_A_ZERO_CLE unset or empty, every key is refused — the twin set',
    async () => {
      for (const cle of [null, '']) {
        const b = await ouvrir({ cle });
        await b.remplir();
        const avant = await b.cles();
        for (const k of [null, '', CLE, CLE_JUMELLE, RESTAURATION]) {
          const r = await b.porte({ action: 'vider-photos' }, k);
          expect(`${r.status} ${r.text}`, `${String(cle)} ${String(k)}`).toBe(REFUS);
        }
        expect(await b.cles()).toEqual(avant);
      }
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (2) 405 and each 400 ═══════════════════════════ */

describe('405 and 400 — only POST, and every field checked by name before the bucket is touched', () => {
  it(
    'each refusal names its field; with no bucket bound the key still comes first, then 503',
    async () => {
      const b = await ouvrir();
      await b.remplir();
      const avant = await b.cles();
      for (const methode of ['GET', 'PUT', 'DELETE']) {
        const r = await b.porte({ action: 'vider-photos' }, CLE, methode);
        expect(r.status, methode).toBe(405);
        expect(r.headers.get('Allow')).toBe('POST');
      }
      const dit = async (corps: unknown): Promise<string> => {
        const r = await b.porte(corps);
        return `${r.status} ${r.text}`;
      };
      for (const corps of ['pas du json', '[]', 'null', '"vider-photos"', '42', '']) {
        expect(await dit(corps), corps).toBe('400 {"ok":false,"raison":"corps_invalide"}');
      }
      const invalide = (champ: string): string => `400 ${JSON.stringify({ ok: false, raison: 'champ_invalide', champ })}`;
      const inconnu = (champ: string): string => `400 ${JSON.stringify({ ok: false, raison: 'champ_inconnu', champ })}`;
      for (const action of [undefined, '', 'effacer', 'compter', 'VIDER-PHOTOS', 'constructor', '__proto__', 'toString', 42]) {
        expect(await dit({ action }), String(action)).toBe(invalide('action'));
      }
      expect(await dit({ classe: 'BUCKET', id: '0'.repeat(64), action: 'effacer' })).toBe(invalide('action'));
      expect(await dit({ action: 'vider-photos', classe: 'BUCKET' })).toBe(inconnu('classe'));
      expect(await dit({ action: 'vider-photos', curseur: 'x' })).toBe(inconnu('curseur'));
      expect(await dit({ action: 'compter-photos', prefixe: 'media/' })).toBe(inconnu('prefixe'));
      for (const curseur of ['', 42, null, 'x'.repeat(1025)]) {
        expect(await dit({ action: 'compter-photos', curseur }), String(curseur).slice(0, 8)).toBe(invalide('curseur'));
      }
      expect(await b.cles(), 'ASK THE BUCKET: nothing moved').toEqual(avant);

      const sansSeau = await ouvrir({ seau: false });
      expect((await sansSeau.porte({ action: 'vider-photos' }, AUTRE)).status).toBe(401);
      for (const action of ['compter-photos', 'vider-photos']) {
        const r = await sansSeau.porte({ action });
        expect(`${r.status} ${r.text}`).toBe('503 {"service":"media-service","status":"unavailable","reason":"storage_unbound"}');
      }
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (3) the photo actions ═══════════════════════════ */

describe('compter-photos counts the whole bucket; vider-photos empties it, the bin included', () => {
  it(
    'live photographs, their vignettes, the bin and the sweep’s outcome are all erased, and the read route answers 404',
    async () => {
      const b = await ouvrir();
      const { vive } = await b.remplir();
      // Not read before: a photograph already served stays in the edge cache up to its
      // bounded TTL (one hour, worker/index.ts), which erasing the bytes does not purge.
      expect((await (await b.seau()).head(vive)), 'the live photograph is in the bucket before').not.toBeNull();
      const compte = await b.porte({ action: 'compter-photos' });
      expect(`${compte.status} ${compte.text}`).toBe('200 {"ok":true,"nombre":5}');
      // compter changes nothing.
      expect((await b.cles()).length).toBe(5);

      const vide = await b.porte({ action: 'vider-photos' });
      expect(`${vide.status} ${vide.text}`).toBe('200 {"ok":true,"nombre":5,"reste":false}');
      expect(await b.cles(), 'ASK THE BUCKET: nothing is left, live or binned').toEqual([]);
      expect((await b.appel('GET', `/${vive}`)).status).toBe(404);
      expect(`${(await b.porte({ action: 'compter-photos' })).text}`).toBe('{"ok":true,"nombre":0}');
      // Emptying an empty store is safe.
      expect(`${(await b.porte({ action: 'vider-photos' })).text}`).toBe('{"ok":true,"nombre":0,"reste":false}');
    },
    LIMIT,
  );

  it(
    'past one page, compter-photos answers a curseur and vider-photos says reste, one page of 1000 at a time',
    async () => {
      const b = await ouvrir();
      await b.remplir();
      const s = await b.seau();
      // Stand-ins for many photographs, put straight in the bucket: 1003 + the 5 real ones = 1008.
      for (let i = 0; i < 1003; i += 1) await s.put(`media/remplissage-${String(i).padStart(4, '0')}`, 'x');
      const premier = await b.porte({ action: 'compter-photos' });
      expect(premier.json['nombre']).toBe(1000);
      expect(typeof premier.json['curseur']).toBe('string');
      const second = await b.porte({ action: 'compter-photos', curseur: premier.json['curseur'] });
      expect(`${second.status} ${second.text}`).toBe('200 {"ok":true,"nombre":8}');

      expect(`${(await b.porte({ action: 'vider-photos' })).text}`).toBe('{"ok":true,"nombre":1000,"reste":true}');
      expect((await b.cles()).length).toBe(8);
      expect(`${(await b.porte({ action: 'vider-photos' })).text}`).toBe('{"ok":true,"nombre":8,"reste":false}');
      expect(await b.cles()).toEqual([]);
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (4) end to end: the workflow's driver ═══════════════════════════ */

function conduire(action: string, env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DRIVER, action], { env: { PATH: process.env['PATH'] ?? '', ...env } });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (out += c.toString()));
    child.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

/** Cloudflare's API, played only to record that a photos-only run never asks it. */
async function standIn(): Promise<{ url: string; lectures: string[] }> {
  const stand = { url: '', lectures: [] as string[] };
  const serveur = createServer((req, res) => {
    stand.lectures.push(req.url ?? '');
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"success":false}');
  });
  serveurs.push(serveur);
  await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', () => r()));
  const addr = serveur.address();
  if (addr === null || typeof addr === 'string') throw new Error('no address');
  stand.url = `http://127.0.0.1:${addr.port}`;
  return stand;
}

describe('end to end: the workflow’s driver erases every photo through the door', () => {
  it(
    'compter counts and changes nothing; effacer erases them all over several pages and counts zero; a second effacer is safe',
    async () => {
      const b = await ouvrir();
      const { vive } = await b.remplir();
      const s = await b.seau();
      for (let i = 0; i < 1003; i += 1) await s.put(`media/remplissage-${String(i).padStart(4, '0')}`, 'x');
      const stand = await standIn();
      const url = (await b.mf.ready).toString().replace(/\/$/, '');
      const env = { CLOUDFLARE_API_TOKEN: 'test-cf-token', CF_API_BASE: stand.url, WORKER_SCRIPT: 'media-service', CLASSES: '{}', PHOTOS: '1', BASE: url, CLE };

      const compter = await conduire('compter', env);
      expect(compter.code, compter.out).toBe(0);
      expect(compter.out).toContain('media-service · photos before: 1008');
      expect((await b.cles()).length, 'compter changed nothing').toBe(1008);

      const effacer = await conduire('effacer', env);
      expect(effacer.code, effacer.out).toBe(0);
      expect(effacer.out).toContain('media-service · photos erased: 1008');
      expect(effacer.out).toContain('media-service · photos after: 0');
      expect(effacer.out).toContain('media-service: empty.');
      expect(effacer.out, 'no key is printed').not.toContain(vive);
      // Asked of the bucket, not of the driver.
      expect(await b.cles()).toEqual([]);
      expect((await b.appel('GET', `/${vive}`)).status).toBe(404);

      const encore = await conduire('effacer', env);
      expect(encore.code, encore.out).toBe(0);
      expect(encore.out).toContain('media-service · photos erased: 0');
      expect(stand.lectures, 'with no class, Cloudflare is never asked').toEqual([]);
    },
    LIMIT,
  );

  it(
    'a wrong door key or no key stops the run before anything is erased, compter included',
    async () => {
      const b = await ouvrir();
      await b.remplir();
      const stand = await standIn();
      const url = (await b.mf.ready).toString().replace(/\/$/, '');
      const env = { CLOUDFLARE_API_TOKEN: 'test-cf-token', CF_API_BASE: stand.url, WORKER_SCRIPT: 'media-service', CLASSES: '{}', PHOTOS: '1', BASE: url };
      for (const action of ['compter', 'effacer']) {
        const mauvaise = await conduire(action, { ...env, CLE: RESTAURATION, ATTENTE_PORTE_MS: '0' });
        expect(mauvaise.code, action).toBe(1);
        expect(mauvaise.out).toContain('the door still answers 401');
        const sansCle = await conduire(action, { ...env, CLE: '' });
        expect(sansCle.code, action).toBe(1);
      }
      expect((await b.cles()).length, 'nothing was erased').toBe(5);
    },
    LIMIT,
  );
});
