import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';
import { IMAGE_MAX_BYTES } from '../src/media.js';

/**
 * ═══ PHOTO-PORTE-2 + PHOTO-PROVISOIRE-1 — THE PRIVATE PHOTO DOOR, AND THE
 * UPLOADS NOTHING EVER USED ═══
 *
 * The founder's console and the supplier's page no longer hold the upload key:
 * offer-service uploads for them, behind the founder's key or the supplier's
 * own code, through `PhotoDepot` — a named entrypoint with no URL and no key,
 * reachable only by a Worker that declares the binding. A photograph or clip
 * that enters there is PROVISIONAL: a small mark under `provisoire/` says when
 * it came, until offer-service claims it (`POST /media/garder`) at the write
 * that stores its ref. The hourly sweep sends an upload still unclaimed after
 * 30 days to the hidden bin exactly as a takedown does; the bin's own sweep
 * erases it 30 days later. A photograph through the rider's door
 * (`PreuveCoursier`) is never marked: it is custody proof, and it is never
 * swept. That door takes a photograph only: a clip or a vignette enters here
 * alone, and the public address takes no upload at all
 * (PORTE-PUBLIQUE-FERMEE).
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd, with an R2 binding, the wrangler-declared ceiling
 * bound at a tiny limit, a caller that only forwards, as offer-service does,
 * and one in Séra's service's place. Every outcome is asked of the BUCKET,
 * never only of the answer.
 */

const LIMITE = 60_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const config = unstable_readConfig({ config: TOML });
const COMPAT = config.compatibility_date!;
const PLAFOND = config.ratelimits?.[0];
if (PLAFOND === undefined) throw new Error('wrangler.toml declares no ceiling');
const CRON = '17 3 * * *';
const JOUR = 86_400_000;
/** The upload key the public address once answered to: still set on the Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-photo-depot';
const REVOKE = 'test-media-revoke-photo-depot-kkk';
const IP = '203.0.113.77';
const INTROUVABLE = { error: 'not_found' };
const MAL = { error: 'malformed' };

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height`. */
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

/* A minimal true-to-spec MP4 (ftyp, then moov carrying an mvhd v0), the same forge as video-upload.test.ts. */
const w32 = (b: Uint8Array, at: number, v: number): void => {
  b[at] = (v >>> 24) & 255; b[at + 1] = (v >>> 16) & 255; b[at + 2] = (v >>> 8) & 255; b[at + 3] = v & 255;
};
function boxOf(type: string, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + payload.length);
  w32(b, 0, b.length);
  for (let i = 0; i < 4; i += 1) b[4 + i] = type.charCodeAt(i);
  b.set(payload, 8);
  return b;
}
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
function mvhdV0(timescale: number, duration: number): Uint8Array {
  const p = new Uint8Array(100);
  w32(p, 12, timescale);
  w32(p, 16, duration);
  return boxOf('mvhd', p);
}
const mp4Of = (seconds: number, remplissage = 0): Uint8Array =>
  concat(boxOf('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, remplissage])), boxOf('moov', mvhdV0(1_000, Math.round(seconds * 1_000))));

/** The bound caller, in offer-service's place: it holds the binding and only forwards. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.MEDIA_PHOTO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

/** The bound caller in Séra's service's place: it forwards a rider's photograph to `PreuveCoursier`. */
const COURSIER = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + u.pathname, { method: 'POST', body: await request.arrayBuffer() }));
  },
};`;

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Ligne = Record<string, unknown>;
interface Reponse { status: number; json: Record<string, unknown>; texte: string }
const lire = async (res: Response): Promise<Reponse> => {
  const texte = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(texte) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, json, texte };
};

/** A media Worker with its bucket and its ceiling (`plafond` a minute per address), and the bound caller. */
async function ouvrir(plafond = 1_000) {
  const d = mkdtempSync(join(tmpdir(), 'photo-depot-'));
  dirs.push(d);
  const sorties: string[] = [];
  const mf = new Miniflare({
    r2Persist: d,
    cachePersist: join(d, 'cache'),
    handleStructuredLogs: (l) => {
      sorties.push(l.message);
    },
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'photo-depot-bucket' },
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE },
        ratelimits: { [PLAFOND!.name]: { namespace_id: PLAFOND!.namespace_id, simple: { limit: plafond, period: 60 } } },
      },
      {
        name: 'relais',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: RELAIS }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: { name: 'media-service', entrypoint: 'PhotoDepot' } },
      },
      {
        name: 'coursier',
        modules: [{ type: 'ESModule', path: 'coursier.mjs', contents: COURSIER }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
    ],
  });
  ouverts.push(mf);
  await mf.ready;

  /** Through the private door: the bound caller forwards, no key of any kind. */
  const depot = async (methode: string, chemin: string, o: { body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Reponse> =>
    lire((await (await mf.getWorker('relais')).fetch(`http://relais${chemin}`, {
      method: methode,
      headers: { 'CF-Connecting-IP': IP, ...(o.headers ?? {}) },
      ...(o.body !== undefined ? { body: o.body } : {}),
    } as never)) as unknown as Response);
  /** A rider's photograph through Séra's door: never marked. */
  const coursier = async (body: Uint8Array): Promise<Reponse> =>
    lire((await (await mf.getWorker('coursier')).fetch('http://coursier/media', { method: 'POST', body } as never)) as unknown as Response);
  /** Through the public URL, with the old upload key unless told otherwise. */
  const publique = async (chemin: string, body: Uint8Array, headers: Record<string, string> = { 'X-Write-Key': ANCIENNE_CLE }): Promise<Reponse> =>
    lire((await mf.dispatchFetch(`http://media${chemin}`, { method: 'POST', headers: { 'CF-Connecting-IP': IP, ...headers }, body: body as never })) as unknown as Response);
  /** A removal ask from the same address: what his ceiling counts. */
  const retrait = async (): Promise<Reponse> =>
    lire((await mf.dispatchFetch('http://media/media/revoke', { method: 'POST', headers: { 'CF-Connecting-IP': IP, 'X-Write-Key': REVOKE } })) as unknown as Response);
  const garder = (corps: unknown): Promise<Reponse> =>
    depot('POST', '/media/garder', { body: typeof corps === 'string' ? corps : JSON.stringify(corps), headers: { 'Content-Type': 'application/json' } });
  const seau = () => mf.getR2Bucket('BUCKET');
  /** ASK THE BUCKET: every key it holds, sorted. */
  const cles = async (): Promise<string[]> => {
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list(cursor !== undefined ? { cursor } : {});
      out.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  const balayer = async (scheduledTime: number): Promise<void> => {
    await (await mf.getWorker('media-service')).scheduled({ scheduledTime: new Date(scheduledTime), cron: CRON });
  };
  const sante = async (): Promise<Record<string, unknown>> =>
    (await lire((await mf.dispatchFetch('http://media/health')) as unknown as Response)).json;
  const lignes = (): Ligne[] =>
    sorties.flatMap((m) => {
      try {
        const v = JSON.parse(m) as unknown;
        return typeof v === 'object' && v !== null ? [v as Ligne] : [];
      } catch {
        return [];
      }
    });
  /** A photograph through the private door, then its vignette with the token it answered. */
  const photoAvecVignette = async (remplissage: number): Promise<string> => {
    const r = await depot('POST', '/media', { body: jpeg(1280, 1280, 2_000, remplissage) });
    expect(r.status, r.texte).toBe(201);
    const ref = r.json['ref'] as string;
    const v = await depot('POST', `/media/thumb?for=${ref}`, { body: jpeg(320, 320, 1_500, remplissage + 0x40), headers: { 'X-Thumb-Token': r.json['thumbToken'] as string } });
    expect(v.status, v.texte).toBe(201);
    return ref;
  };
  return { mf, depot, coursier, publique, retrait, garder, seau, cles, balayer, sante, lignes, photoAvecVignette };
}

describe('PhotoDepot — the private photo door', () => {
  it('a photograph through it answers exactly as the rider\'s door does, and the bucket holds it WITH its mark; one through the rider\'s door has none', async () => {
    const b = await ouvrir();
    const octets = jpeg(1280, 960, 2_000, 0x21);
    const prive = await b.depot('POST', '/media', { body: octets });
    expect(prive.status, prive.texte).toBe(201);
    expect(Object.keys(prive.json).sort()).toEqual(['byteLength', 'contentType', 'height', 'ref', 'thumbToken', 'width']);
    expect(prive.json).toMatchObject({ contentType: 'image/jpeg', width: 1280, height: 960, byteLength: 2_000 });
    const ref = prive.json['ref'] as string;
    expect(ref).toMatch(/^media\/[0-9a-f-]{36}$/);

    const duCoursier = await b.coursier(jpeg(1280, 960, 2_000, 0x22));
    expect(duCoursier.status, duCoursier.texte).toBe(201);
    expect(Object.keys(duCoursier.json).sort()).toEqual(Object.keys(prive.json).sort());
    expect(duCoursier.json).toMatchObject({ contentType: 'image/jpeg', width: 1280, height: 960, byteLength: 2_000 });
    const refCoursier = duCoursier.json['ref'] as string;

    expect(await b.cles(), 'ASK THE BUCKET: both photographs, and one mark — the offer one').toEqual(
      [ref, `provisoire/${ref}`, refCoursier].sort(),
    );
    const s = await b.seau();
    expect(new Uint8Array(await (await s.get(ref))!.arrayBuffer())).toEqual(octets);
  }, LIMITE);

  it('a clip through it is marked too; a vignette is stored for its photograph with no mark of its own', async () => {
    const b = await ouvrir();
    const clip = await b.depot('POST', '/media/video', { body: mp4Of(4) });
    expect(clip.status, clip.texte).toBe(201);
    expect(Object.keys(clip.json).sort()).toEqual(['byteLength', 'contentType', 'durationSeconds', 'ref']);
    const ref = await b.photoAvecVignette(0x30);
    const clipRef = clip.json['ref'] as string;
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([clipRef, ref, `${ref}~t`, `provisoire/${clipRef}`, `provisoire/${ref}`].sort());
  }, LIMITE);

  it('POST /media/garder takes the marks off and leaves the uploads; again, and for a ref with no mark, it is still 200', async () => {
    const b = await ouvrir();
    const un = await b.photoAvecVignette(0x31);
    const deux = await b.photoAvecVignette(0x32);
    const jamais = `media/${crypto.randomUUID()}`;
    const r = await b.garder({ refs: [un, jamais] });
    expect(r.status, r.texte).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(await b.cles(), 'ASK THE BUCKET: the claimed mark is gone, the other stays, every upload stays').toEqual(
      [un, `${un}~t`, deux, `${deux}~t`, `provisoire/${deux}`].sort(),
    );
    const encore = await b.garder({ refs: [un] });
    expect([encore.status, encore.json]).toEqual([200, { ok: true }]);
  }, LIMITE);

  it('a malformed claim is 400 malformed and moves nothing: no refs, 21 refs, a key of another shape, a stray field, not JSON', async () => {
    const b = await ouvrir();
    const ref = await b.photoAvecVignette(0x33);
    const avant = await b.cles();
    const vingtEtUn = Array.from({ length: 21 }, () => `media/${crypto.randomUUID()}`);
    for (const corps of [
      { refs: [] },
      { refs: vingtEtUn },
      { refs: [`${ref}~t`] },
      { refs: ['corbeille/' + ref] },
      { refs: ['media/../provisoire/x'] },
      { refs: [ref], encore: true },
      { refs: ref },
      [ref],
      'pas du json',
    ]) {
      const r = await b.garder(corps);
      expect([r.status, r.json], JSON.stringify(corps).slice(0, 60)).toEqual([400, MAL]);
    }
    expect(await b.cles(), 'ASK THE BUCKET: nothing moved').toEqual(avant);
    // Twenty is the most one claim names.
    const vingt = [ref, ...vingtEtUn.slice(0, 19)];
    expect((await b.garder({ refs: vingt })).status).toBe(200);
  }, LIMITE);

  it('any other road is the entrypoint’s own 404: a read, a voice note, a takedown, a GET on its own doors', async () => {
    const b = await ouvrir();
    const ref = await b.photoAvecVignette(0x34);
    const avant = await b.cles();
    for (const [methode, chemin] of [
      ['GET', `/${ref}`],
      ['POST', '/media/audio'],
      ['POST', '/media/revoke'],
      ['POST', '/ops/restauration'],
      ['GET', '/media'],
      ['GET', '/media/garder'],
      ['POST', '/health'],
      ['POST', '/autre'],
    ] as const) {
      const r = await b.depot(methode, chemin, methode === 'POST' ? { body: JSON.stringify({ ref }) } : {});
      expect([r.status, r.json], `${methode} ${chemin}`).toEqual([404, INTROUVABLE]);
    }
    expect(await b.cles(), 'ASK THE BUCKET: nothing moved').toEqual(avant);
  }, LIMITE);

  it('the public URL cannot claim, even with the old upload key: the mark stays', async () => {
    const b = await ouvrir();
    const ref = await b.photoAvecVignette(0x35);
    const avant = await b.cles();
    const r = await b.publique('/media/garder', new TextEncoder().encode(JSON.stringify({ refs: [ref] })), {
      'X-Write-Key': ANCIENNE_CLE,
      'Content-Type': 'application/json',
    });
    expect(r.status, r.texte).toBe(404);
    expect(await b.cles(), 'ASK THE BUCKET: the mark is still there').toEqual(avant);
    expect(avant).toContain(`provisoire/${ref}`);
  }, LIMITE);

  it('PHOTO-PORTE-2 — the public URL takes no clip and no vignette: with the old upload key or none, and the photograph’s own token, each is the unknown road’s 404, and the bucket holds nothing new; the private door takes the same two', async () => {
    const b = await ouvrir();
    const photo = await b.coursier(jpeg(1280, 1280, 2_000, 0x36));
    expect(photo.status, photo.texte).toBe(201);
    const ref = photo.json['ref'] as string;
    const jeton = photo.json['thumbToken'] as string;
    const clip = mp4Of(3);
    const vignette = jpeg(320, 320, 1_500, 0x76);
    const thumb = `/media/thumb?for=${encodeURIComponent(ref)}`;
    const avant = await b.cles();
    for (const [chemin, corps] of [['/media/video', clip], [thumb, vignette]] as const) {
      const avec = await b.publique(chemin, corps, { 'X-Write-Key': ANCIENNE_CLE, 'X-Thumb-Token': jeton });
      expect([avec.status, avec.json], `${chemin} with the old upload key`).toEqual([404, { service: 'media-service', status: 'not_found' }]);
      // No key: the road is answered before any byte is read, so no body rides it.
      const sans = await b.publique(chemin, new Uint8Array(0), { 'X-Thumb-Token': jeton });
      expect([sans.status, sans.json], `${chemin} with no key`).toEqual([404, { service: 'media-service', status: 'not_found' }]);
    }
    expect(await b.cles(), 'ASK THE BUCKET: the public URL wrote nothing').toEqual(avant);
    // The same clip, and the same vignette with the same token, through the private door: both stored.
    const prive = await b.depot('POST', '/media/video', { body: clip });
    expect(prive.status, prive.texte).toBe(201);
    const v = await b.depot('POST', thumb, { body: vignette, headers: { 'X-Thumb-Token': jeton } });
    expect(v.status, v.texte).toBe(201);
    const clipRef = prive.json['ref'] as string;
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([...avant, clipRef, `provisoire/${clipRef}`, `${ref}~t`].sort());
  }, LIMITE);

  it('the ceiling per address never counts it: from an address past his removal door’s ceiling, the private door still stores', async () => {
    const b = await ouvrir(1);
    expect((await b.retrait()).status, 'his right key with nothing named').toBe(400);
    expect((await b.retrait()).status, 'his door is past its ceiling for this address').toBe(429);
    for (let i = 0; i < 3; i += 1) {
      const r = await b.depot('POST', '/media', { body: jpeg(1280, 1280, 2_000, 0x50 + i) });
      expect(r.status, r.texte).toBe(201);
    }
  }, LIMITE);

  it('a body past the photograph’s cap is refused at the door, and nothing reaches the bucket', async () => {
    const b = await ouvrir();
    const r = await b.depot('POST', '/media', { body: new Uint8Array(IMAGE_MAX_BYTES + 1).fill(0x11) });
    expect([r.status, r.json]).toEqual([400, { error: 'rejected', reason: 'too_large' }]);
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([]);
  }, LIMITE);
});

describe('PHOTO-PROVISOIRE-1 — the hourly sweep sends what nothing claimed in 30 days to the bin', () => {
  it('+29 days moves nothing; +31 days bins the unclaimed photograph with its vignette, erases the unclaimed clip, and leaves the claimed one and the rider\'s one', async () => {
    const b = await ouvrir();
    const seul = await b.photoAvecVignette(0x60);
    const garde = await b.photoAvecVignette(0x61);
    const clip = (await b.depot('POST', '/media/video', { body: mp4Of(3) })).json['ref'] as string;
    const duCoursier = (await b.coursier(jpeg(1280, 1280, 2_000, 0x62))).json['ref'] as string;
    expect((await b.garder({ refs: [garde] })).status).toBe(200);
    const t = Date.now();

    await b.balayer(t + 29 * JOUR);
    expect(await b.cles(), 'ASK THE BUCKET: nothing moved at +29 days').toEqual(
      [seul, `${seul}~t`, garde, `${garde}~t`, clip, duCoursier, `provisoire/${seul}`, `provisoire/${clip}`, 'etat/corbeille-balayage'].sort(),
    );

    await b.balayer(t + 31 * JOUR);
    expect(await b.cles(), 'ASK THE BUCKET: the unclaimed photograph and vignette wait in the bin, the clip is gone, the marks are gone').toEqual(
      [`corbeille/${seul}`, `corbeille/${seul}~t`, garde, `${garde}~t`, duCoursier, 'etat/corbeille-balayage'].sort(),
    );
    expect(await b.sante()).toMatchObject({ corbeille: { issue: 'complet', balayage: new Date(t + 31 * JOUR).toISOString() } });
    const corbeille = b.lignes().filter((l) => l['msg'] === 'corbeille');
    expect(corbeille.map((l) => [l['effacees'], l['gardees'], l['provisoires'], l['complet']]), 'one line of counts per run').toEqual([
      [0, 0, 0, true],
      [0, 0, 2, true],
    ]);
    for (const l of corbeille) for (const k of [seul, clip, garde]) expect(JSON.stringify(l)).not.toContain(k.slice('media/'.length));
  }, LIMITE);

  it('a run treats two old uploads at most: the third waits for the next run, and /health says the run was cut', async () => {
    const b = await ouvrir();
    const refs = [await b.photoAvecVignette(0x70), await b.photoAvecVignette(0x71), await b.photoAvecVignette(0x72)];
    await new Promise((r) => setTimeout(r, 20));
    // Both runs on the same day: the marks came before `t`, the bin copies of
    // the first run after it, so the second run's bin sweep keeps those copies.
    const t = Date.now();
    await b.balayer(t + 30 * JOUR);
    const apresUn = await b.cles();
    expect(apresUn.filter((k) => k.startsWith('provisoire/')), 'one mark left after the first run').toHaveLength(1);
    expect(apresUn.filter((k) => k.startsWith('corbeille/media/') && !k.endsWith('~t')), 'two photographs in the bin').toHaveLength(2);
    expect(await b.sante()).toMatchObject({ corbeille: { issue: 'coupe' } });
    await b.balayer(t + 30 * JOUR);
    expect((await b.cles()).filter((k) => !k.startsWith('etat/')), 'ASK THE BUCKET: all three in the bin, no mark left').toEqual(
      refs.flatMap((r) => [`corbeille/${r}`, `corbeille/${r}~t`]).sort(),
    );
    expect(await b.sante()).toMatchObject({ corbeille: { issue: 'complet' } });
  }, LIMITE);
});
