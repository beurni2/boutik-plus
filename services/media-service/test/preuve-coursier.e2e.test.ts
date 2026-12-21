import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';
import { IMAGE_MAX_BYTES } from '../src/media.js';

/**
 * ═══ PREUVE-COURSIER — THE RIDER'S PHOTO DOOR ═══
 *
 * A Séra rider's photograph no longer comes with an upload key inside the
 * rider app: the rider sends it to Séra's delivery service with the rider's
 * own code, and that service hands it here through `PreuveCoursier` — a named
 * entrypoint with no URL and no key, reachable only by a Worker that declares
 * the binding. It takes a photograph and nothing else, answers exactly as the
 * order service's door (`PhotoDepot`) answers a photograph — the public
 * address takes no upload any more (PORTE-PUBLIQUE-FERMEE) — and the
 * photograph is proof: it is never provisional, so the hourly sweep never
 * touches it.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd, with an R2 binding, the wrangler-declared ceiling,
 * and a caller that only forwards, as Séra's service will. Every outcome is
 * asked of the BUCKET, never only of the answer.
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
const ANCIENNE_CLE = 'test-media-write-preuve-coursier';
const REVOKE = 'test-media-revoke-preuve-coursier-kkk';
const IP = '203.0.113.78';
const INTROUVABLE = { error: 'not_found' };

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

/** The same frame with an EXIF block (camera details) right after the start marker. */
function jpegAvecExif(width: number, height: number): Uint8Array {
  const base = jpeg(width, height, 2_000, 0x2a);
  const exif = new TextEncoder().encode('Exif\0\0MM\0*\0\0\0\x08\0\0');
  const app1 = new Uint8Array(4 + exif.length);
  app1.set([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff], 0);
  app1.set(exif, 4);
  const out = new Uint8Array(base.length + app1.length);
  out.set(base.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(base.subarray(2), 2 + app1.length);
  return out;
}

/** A bound caller that only forwards to `binding`: Séra's service for the rider's door, offer-service for PhotoDepot. */
const relais = (binding: string): string => `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.${binding}.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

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

/** A media Worker (with its bucket unless told otherwise) and the bound caller. */
async function ouvrir(o: { plafond?: number; sansSeau?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'preuve-coursier-'));
  dirs.push(d);
  const mf = new Miniflare({
    r2Persist: d,
    cachePersist: join(d, 'cache'),
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        ...(o.sansSeau === true ? {} : { r2Buckets: { BUCKET: 'preuve-coursier-bucket' } }),
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE },
        ratelimits: { [PLAFOND!.name]: { namespace_id: PLAFOND!.namespace_id, simple: { limit: o.plafond ?? 1_000, period: 60 } } },
      },
      {
        name: 'relais',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: relais('MEDIA_PREUVE') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
      {
        name: 'relais-offre',
        modules: [{ type: 'ESModule', path: 'relais-offre.mjs', contents: relais('MEDIA_PHOTO') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: { name: 'media-service', entrypoint: 'PhotoDepot' } },
      },
    ],
  });
  ouverts.push(mf);
  await mf.ready;

  /** Through the rider's door: the bound caller forwards, no key of any kind. */
  const preuve = async (methode: string, chemin: string, o2: { body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Reponse> =>
    lire((await (await mf.getWorker('relais')).fetch(`http://relais${chemin}`, {
      method: methode,
      headers: { 'CF-Connecting-IP': IP, ...(o2.headers ?? {}) },
      ...(o2.body !== undefined ? { body: o2.body } : {}),
    } as never)) as unknown as Response);
  /** Through offer-service's PhotoDepot: a provisional upload, for the sweep to act on. */
  const depotOffre = async (body: Uint8Array): Promise<Reponse> =>
    lire((await (await mf.getWorker('relais-offre')).fetch('http://relais-offre/media', { method: 'POST', body } as never)) as unknown as Response);
  /** His removal door, from the same address, his right key and nothing named: what the ceiling counts. */
  const retrait = async (): Promise<Reponse> =>
    lire((await mf.dispatchFetch('http://media/media/revoke', { method: 'POST', headers: { 'CF-Connecting-IP': IP, 'X-Write-Key': REVOKE } })) as unknown as Response);
  /** ASK THE BUCKET: every key it holds, sorted. */
  const cles = async (): Promise<string[]> => {
    const seau = await mf.getR2Bucket('BUCKET');
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await seau.list(cursor !== undefined ? { cursor } : {});
      out.push(...page.objects.map((x) => x.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  const octetsDe = async (ref: string): Promise<Uint8Array> =>
    new Uint8Array(await (await (await mf.getR2Bucket('BUCKET')).get(ref))!.arrayBuffer());
  const balayer = async (scheduledTime: number): Promise<void> => {
    await (await mf.getWorker('media-service')).scheduled({ scheduledTime: new Date(scheduledTime), cron: CRON });
  };
  return { preuve, depotOffre, retrait, cles, octetsDe, balayer };
}

describe('PreuveCoursier — the rider’s photo door', () => {
  it('a photograph through it answers exactly the six fields of the order service’s door, and the bucket holds those bytes with NO mark', async () => {
    const b = await ouvrir();
    const octets = jpeg(1280, 960, 2_000, 0x21);
    const r = await b.preuve('POST', '/media', { body: octets });
    expect(r.status, r.texte).toBe(201);
    expect(Object.keys(r.json).sort()).toEqual(['byteLength', 'contentType', 'height', 'ref', 'thumbToken', 'width']);
    expect(r.json).toMatchObject({ contentType: 'image/jpeg', width: 1280, height: 960, byteLength: 2_000 });
    const ref = r.json['ref'] as string;
    expect(ref).toMatch(/^media\/[0-9a-f-]{36}$/);
    expect(typeof r.json['thumbToken']).toBe('string');

    const offre = await b.depotOffre(jpeg(1280, 960, 2_000, 0x22));
    expect(offre.status, offre.texte).toBe(201);
    expect(Object.keys(offre.json).sort(), 'the same six fields as the order service’s door').toEqual(Object.keys(r.json).sort());
    const refOffre = offre.json['ref'] as string;

    expect(await b.cles(), 'ASK THE BUCKET: both photographs, and a provisional mark for the order service’s one alone').toEqual(
      [ref, refOffre, `provisoire/${refOffre}`].sort(),
    );
    expect(await b.octetsDe(ref)).toEqual(octets);
  }, LIMITE);

  it('no key is read and the declared type is ignored: a wrong key and a PNG label still store a JPEG, measured from its bytes', async () => {
    const b = await ouvrir();
    const r = await b.preuve('POST', '/media', {
      body: jpeg(800, 600, 1_800, 0x23),
      headers: { 'X-Write-Key': 'pas-la-cle', 'Content-Type': 'image/png' },
    });
    expect(r.status, r.texte).toBe(201);
    expect(r.json).toMatchObject({ contentType: 'image/jpeg', width: 800, height: 600, byteLength: 1_800 });
    expect(await b.cles()).toEqual([r.json['ref'] as string]);
  }, LIMITE);

  it('the hourly sweep never touches it: 31 days on it bins an unclaimed upload beside it and leaves the rider’s photograph; 62 days on, still there', async () => {
    const b = await ouvrir();
    const r = await b.preuve('POST', '/media', { body: jpeg(1024, 768, 2_000, 0x24) });
    expect(r.status, r.texte).toBe(201);
    const ref = r.json['ref'] as string;
    const offre = await b.depotOffre(jpeg(1024, 768, 2_000, 0x26));
    expect(offre.status, offre.texte).toBe(201);
    const refOffre = offre.json['ref'] as string;
    expect(await b.cles(), 'ASK THE BUCKET: only the unclaimed upload carries a mark').toEqual([ref, refOffre, `provisoire/${refOffre}`].sort());
    const maintenant = Date.now();
    await b.balayer(maintenant + 31 * JOUR);
    expect(await b.cles(), 'ASK THE BUCKET at +31 days: the sweep binned the unclaimed one, the rider’s photograph stays').toEqual(
      [ref, `corbeille/${refOffre}`, 'etat/corbeille-balayage'].sort(),
    );
    await b.balayer(maintenant + 62 * JOUR);
    const apres = await b.cles();
    expect(apres, 'ASK THE BUCKET at +62 days').toContain(ref);
    expect(apres.filter((k) => k.includes(ref.slice('media/'.length)) && k !== ref), 'no copy of it anywhere else').toEqual([]);
    expect(await b.octetsDe(ref)).toEqual(jpeg(1024, 768, 2_000, 0x24));
  }, LIMITE);

  it('each refusal is the upload handler’s own 400, and nothing reaches the bucket', async () => {
    const b = await ouvrir();
    const cas: ReadonlyArray<readonly [string, Uint8Array]> = [
      ['empty', new Uint8Array(0)],
      ['unsupported_type', new TextEncoder().encode('ceci n’est pas une photo')],
      ['bad_dimensions', jpeg(100, 100, 1_000)],
      ['bad_dimensions', jpeg(4000, 400, 2_000)],
      ['metadata_present', jpegAvecExif(800, 600)],
      ['too_large', new Uint8Array(IMAGE_MAX_BYTES + 1).fill(0x11)],
    ];
    for (const [raison, corps] of cas) {
      const r = await b.preuve('POST', '/media', { body: corps });
      expect([r.status, r.json], raison).toEqual([400, { error: 'rejected', reason: raison }]);
    }
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([]);
  }, LIMITE);

  it('any other road is the entrypoint’s own 404 — a clip, a vignette, a claim, a voice note, a takedown, a read — and nothing moves', async () => {
    const b = await ouvrir();
    const r = await b.preuve('POST', '/media', { body: jpeg(1280, 1280, 2_000, 0x25) });
    expect(r.status, r.texte).toBe(201);
    const ref = r.json['ref'] as string;
    const avant = await b.cles();
    for (const [methode, chemin] of [
      ['POST', '/media/video'],
      ['POST', `/media/thumb?for=${ref}`],
      ['POST', '/media/garder'],
      ['POST', '/media/audio'],
      ['POST', '/media/revoke'],
      ['POST', '/ops/restauration'],
      ['POST', '/health'],
      ['POST', '/media/'],
      ['POST', '/autre'],
      ['GET', `/${ref}`],
      ['GET', '/media'],
      ['PUT', '/media'],
    ] as const) {
      const corps = methode === 'GET' ? {} : { body: chemin.startsWith('/media/thumb') ? jpeg(320, 320, 1_000) : JSON.stringify({ refs: [ref], ref }) };
      const x = await b.preuve(methode, chemin, corps);
      expect([x.status, x.json], `${methode} ${chemin}`).toEqual([404, INTROUVABLE]);
    }
    expect(await b.cles(), 'ASK THE BUCKET: nothing moved, and no vignette was stored').toEqual(avant);
  }, LIMITE);

  it('the ceiling per address never counts it: from an address past his removal door’s ceiling, the rider’s door still stores', async () => {
    const b = await ouvrir({ plafond: 1 });
    expect((await b.retrait()).status, 'his right key with nothing named').toBe(400);
    expect((await b.retrait()).status, 'his door is past its ceiling for this address').toBe(429);
    for (let i = 0; i < 3; i += 1) {
      const r = await b.preuve('POST', '/media', { body: jpeg(1280, 1280, 2_000, 0x50 + i) });
      expect(r.status, r.texte).toBe(201);
    }
  }, LIMITE);

  it('with no bucket bound it says so, as the order service’s door does: 503 storage_unbound', async () => {
    const b = await ouvrir({ sansSeau: true });
    const r = await b.preuve('POST', '/media', { body: jpeg(1280, 960, 2_000) });
    expect([r.status, r.json]).toEqual([503, { service: 'media-service', status: 'unavailable', reason: 'storage_unbound' }]);
  }, LIMITE);
});
