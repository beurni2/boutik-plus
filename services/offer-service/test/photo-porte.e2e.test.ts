import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_readConfig } from 'wrangler';
import { admettre } from './admettre.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { IMAGE_MAX_BYTES, THUMB_MAX_BYTES, VIDEO_MAX_BYTES } from '../../media-service/src/media.js';

/**
 * ═══ PHOTO-PORTE-2 + PHOTO-PROVISOIRE-1 — PHOTOS GO IN THROUGH THIS WORKER,
 * AND A PHOTO NOTHING USES DOES NOT STAY ═══
 *
 * The founder's console and the supplier's page no longer hold media's upload
 * key. The founder uploads here behind his own key (`/offers/media`, its clip
 * and vignette doors), the supplier behind his own code (`/fulfillment/media`),
 * and this Worker relays the bytes to media-service's private `PhotoDepot`
 * entrypoint over a service binding. What enters there is PROVISIONAL until a
 * write here claims it: a publish, a photo attach and a « prêt » each claim
 * every photo they name BEFORE they store it, and store nothing when no claim
 * can be made. Media's hourly run sends what was never claimed to the hidden
 * bin after 30 days.
 *
 * Both Workers are the REAL bundles on workerd: this service's
 * `dist/worker/worker.mjs` (built by `pretest`), and media-service's deployed
 * entry built here as its `bundle:worker` builds it, with an R2 binding.
 * Every outcome is asked of the BUCKET or of this Worker's own reads, never
 * only of the answer.
 */

const OFFER = 'dist/worker/worker.mjs';
const MEDIA_DIR = fileURLToPath(new URL('../../media-service/', import.meta.url));
const OPS = 'test-fulfillment-ops-secret-photo-porte';
const INTAKE = 'test-fulfillment-write-secret-photo-porte';
const COMPAT = '2025-07-05';
const CRON = '17 3 * * *';
const JOUR = 86_400_000;
const LIMITE = 60_000;
const T0 = '2026-12-20T08:00:00.000Z';
const PHOTO_MAX = 5 * 1024 * 1024;

/** The binding as wrangler.toml declares it: the harness binds what the deploy binds, nothing it invents. */
const LIAISON = (unstable_readConfig({ config: fileURLToPath(new URL('../wrangler.toml', import.meta.url)) }).services ?? [])
  .find((s) => s.binding === 'MEDIA_PHOTO');
const PHOTO_DEPOT = { name: LIAISON?.service ?? '(absent de wrangler.toml)', entrypoint: LIAISON?.entrypoint ?? '(absent)' };

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height` (media's own test forge). */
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

/* A minimal true-to-spec MP4 (ftyp, then moov carrying an mvhd v0), media's own test forge. */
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
function mp4Of(seconds: number): Uint8Array {
  const mvhd = new Uint8Array(100);
  w32(mvhd, 12, 1_000);
  w32(mvhd, 16, Math.round(seconds * 1_000));
  const ftyp = boxOf('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]));
  const moov = boxOf('moov', boxOf('mvhd', mvhd));
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

/** A caller bound to the REAL PhotoDepot, to hear the real claim door in the stand-in's certification. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.MEDIA_PHOTO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;
/** Séra's side of its own photo door: a caller bound to the REAL PreuveCoursier, as Séra's delivery service is. */
const COURSIER = `
export default {
  async fetch(request, env) {
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + new URL(request.url).pathname, { method: 'POST', body: await request.arrayBuffer() }));
  },
};`;

const dirs: string[] = [];
const dossier = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'photo-porte-'));
  dirs.push(d);
  return d;
};
const ouverts: Miniflare[] = [];
let media = '';

beforeAll(() => {
  const sortie = join(dossier(), 'media.mjs');
  // media-service's `bundle:worker`, as an API call (its flags, its entry).
  buildSync({
    entryPoints: [join(MEDIA_DIR, 'worker/entry.ts')],
    absWorkingDir: MEDIA_DIR,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    conditions: ['import'],
    external: ['cloudflare:workers'],
    define: { __BOUTIK_RELEASE__: "'dev'", __BOUTIK_CANON__: "'dev'" },
    outfile: sortie,
    logLevel: 'silent',
  });
  media = readFileSync(sortie, 'utf8');
});
afterAll(async () => {
  for (const m of ouverts) await m.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const offre = (serviceBindings: Record<string, unknown>) => ({
  name: 'offer-service',
  modules: true,
  scriptPath: OFFER,
  compatibilityDate: COMPAT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
  serviceBindings,
});

/** The offer Worker bound to the real media Worker's PhotoDepot, plus a caller bound to the same door. */
async function ouvrir(): Promise<Miniflare> {
  const d = dossier();
  const mf = new Miniflare({
    r2Persist: d,
    durableObjectsPersist: d,
    workers: [
      offre({ MEDIA_PHOTO: PHOTO_DEPOT }),
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: media }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'photo-porte-bucket' },
      },
      {
        name: 'relais',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: RELAIS }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: PHOTO_DEPOT },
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
  return mf;
}

/** The offer Worker with its media binding pointing at `script` (a broken or silent media), or with none. */
async function ouvrirSans(script?: string): Promise<Miniflare> {
  const mf = new Miniflare({
    durableObjectsPersist: dossier(),
    workers: [
      offre(script === undefined ? {} : { MEDIA_PHOTO: 'media-casse' }),
      ...(script === undefined ? [] : [{ name: 'media-casse', modules: true, script, compatibilityDate: COMPAT }]),
    ],
  });
  ouverts.push(mf);
  await mf.ready;
  return mf;
}

interface Reponse { status: number; json: Record<string, unknown>; texte: string }
async function lire(res: Response): Promise<Reponse> {
  const texte = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(texte) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json, texte };
}

const appel = async (mf: Miniflare, methode: string, chemin: string, o: { cle?: string | null; body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Reponse> =>
  lire((await mf.dispatchFetch(`http://o${chemin}`, {
    method: methode,
    headers: { ...(o.cle === null ? {} : { Authorization: `Bearer ${o.cle ?? OPS}` }), ...(o.headers ?? {}) },
    ...(o.body !== undefined ? { body: o.body } : {}),
  } as never)) as unknown as Response);
const json = (corps: unknown): { body: string; headers: Record<string, string> } => ({ body: JSON.stringify(corps), headers: { 'Content-Type': 'application/json' } });

/** ASK THE BUCKET: every key media holds, sorted. */
async function cles(mf: Miniflare): Promise<string[]> {
  const seau = await mf.getR2Bucket('BUCKET', 'media-service');
  const out: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await seau.list(cursor !== undefined ? { cursor } : {});
    out.push(...page.objects.map((o) => o.key));
    if (!page.truncated) break;
    cursor = page.cursor;
  }
  return out.sort();
}

/** One photograph through his door: its ref and its vignette token. */
async function sienne(mf: Miniflare, remplissage: number): Promise<{ ref: string; jeton: string }> {
  const r = await appel(mf, 'POST', '/offers/media', { body: jpeg(1280, 1280, 2_000, remplissage) });
  expect(r.status, r.texte).toBe(201);
  return { ref: r.json['ref'] as string, jeton: r.json['thumbToken'] as string };
}

const mediaRef = (ref: string) => ({ ref, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' });
const photos = (hero: string, vertical: string, proof: string) => ({
  masterRef: mediaRef('private/master/photo-porte'),
  heroSquare: mediaRef(hero),
  heroVertical: mediaRef(vertical),
  proof: mediaRef(proof),
  detail: [],
  hashes: ['a'.repeat(64)],
  processingVersion: 'premium-frame.v1',
});
/** A publish for `supplierId`, with `assets` or none. */
const publication = (offerId: string, pv: string, supplierId: string, assets?: unknown) => ({
  commandId: `seed-${offerId}`,
  offerId,
  product: {
    id: pv, supplierId, version: 1, name: 'Pagne bleu', productCode: `PP-${offerId}`, facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 6,
  ...(assets !== undefined ? { assets } : {}),
  asOf: T0,
});
/** His own list of a supplier's offers, as text: what this Worker stored, read back. */
const sesOffres = async (mf: Miniflare, supplierId: string): Promise<string> => {
  const r = await appel(mf, 'GET', `/offers?supplierId=${encodeURIComponent(supplierId)}`);
  expect(r.status, r.texte).toBe(200);
  return r.texte;
};

describe('PHOTO-PORTE-2 — wrangler.toml binds this Worker to media’s photo door', () => {
  it('MEDIA_PHOTO is media-service’s named PhotoDepot entrypoint (what every walk below is bound to)', () => {
    expect(PHOTO_DEPOT).toEqual({ name: 'media-service', entrypoint: 'PhotoDepot' });
  });
});

describe('PHOTO-PORTE-2 — his photos go in through his key, a supplier’s through his code', () => {
  let mf: Miniflare;
  beforeAll(async () => {
    mf = await ouvrir();
  }, LIMITE);

  it('his photograph through /offers/media: media’s own answer, and the bucket holds it WITH its mark; no key or a wrong one stores nothing', async () => {
    const avant = await cles(mf);
    for (const cle of [null, 'pas-la-bonne-cle-pas-la-bonne-cle-xx']) {
      const r = await appel(mf, 'POST', '/offers/media', { cle, body: jpeg(1280, 960, 2_000, 0x20) });
      expect(r.status, String(cle)).toBe(401);
    }
    expect(await cles(mf), 'ASK THE BUCKET: nothing without his key').toEqual(avant);

    const r = await appel(mf, 'POST', '/offers/media', { body: jpeg(1280, 960, 2_000, 0x21) });
    expect(r.status, r.texte).toBe(201);
    expect(Object.keys(r.json).sort()).toEqual(['byteLength', 'contentType', 'height', 'ref', 'thumbToken', 'width']);
    expect(r.json).toMatchObject({ contentType: 'image/jpeg', width: 1280, height: 960, byteLength: 2_000 });
    const ref = r.json['ref'] as string;
    expect(await cles(mf), 'ASK THE BUCKET: the photograph and its mark').toEqual([...avant, ref, `provisoire/${ref}`].sort());
  }, LIMITE);

  it('media’s refusals cross word for word: a photograph of the wrong size, a vignette with the wrong token', async () => {
    const petite = await appel(mf, 'POST', '/offers/media', { body: jpeg(100, 100, 2_000, 0x22) });
    expect([petite.status, petite.json]).toEqual([400, { error: 'rejected', reason: 'bad_dimensions' }]);
    const { ref } = await sienne(mf, 0x23);
    const faux = await appel(mf, 'POST', `/offers/media/thumb?for=${ref}`, { body: jpeg(320, 320, 1_500, 0x24), headers: { 'X-Thumb-Token': 'pas-le-jeton' } });
    expect([faux.status, faux.json]).toEqual([403, { error: 'rejected', reason: 'wrong_token' }]);
  }, LIMITE);

  it('his vignette with its token, and his clip: stored as media stores them; the clip marked, the vignette never', async () => {
    const { ref, jeton } = await sienne(mf, 0x25);
    const v = await appel(mf, 'POST', `/offers/media/thumb?for=${ref}`, { body: jpeg(320, 320, 1_500, 0x26), headers: { 'X-Thumb-Token': jeton } });
    expect(v.status, v.texte).toBe(201);
    expect(v.json).toEqual({ status: 'stored', for: ref, byteLength: 1_500 });
    const clip = await appel(mf, 'POST', '/offers/media/video', { body: mp4Of(4) });
    expect(clip.status, clip.texte).toBe(201);
    expect(Object.keys(clip.json).sort()).toEqual(['byteLength', 'contentType', 'durationSeconds', 'ref']);
    const clipRef = clip.json['ref'] as string;
    const tout = await cles(mf);
    expect(tout).toEqual(expect.arrayContaining([ref, `${ref}~t`, `provisoire/${ref}`, clipRef, `provisoire/${clipRef}`]));
    expect(tout).not.toContain(`provisoire/${ref}~t`);
  }, LIMITE);

  it('the preflight lets his console send the vignette token with the raw bytes', async () => {
    const pre = (await mf.dispatchFetch('http://o/offers/media/thumb', {
      method: 'OPTIONS',
      headers: { Origin: 'https://boutik-plus-web.pages.dev', 'Access-Control-Request-Headers': 'authorization, content-type, x-thumb-token' },
    })) as unknown as Response;
    expect(pre.status).toBe(204);
    const permis = (pre.headers.get('Access-Control-Allow-Headers') ?? '').split(',').map((h) => h.trim().toLowerCase());
    expect(permis).toEqual(expect.arrayContaining(['authorization', 'content-type', 'x-thumb-token']));
  }, LIMITE);

  it('the supplier’s door: no code, a wrong code, a cut code → 401 and the bucket hears nothing; his code → 201 and a marked photograph', async () => {
    const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
    const coupe = await admettre(mf, OPS, 'Mariam Kaboré');
    expect((await appel(mf, 'POST', '/fulfillment/supplier-code/revoke', json({ supplierId: coupe.supplierId }))).status).toBe(200);
    const avant = await cles(mf);
    for (const cle of [null, 'pas-un-code', coupe.code]) {
      const r = await appel(mf, 'POST', '/fulfillment/media', { cle, body: jpeg(1280, 1280, 2_000, 0x30) });
      expect([r.status, r.json], String(cle)).toEqual([401, { ok: false, reason: 'unauthorized' }]);
    }
    expect(await cles(mf), 'ASK THE BUCKET: no byte crossed without a live code').toEqual(avant);

    const r = await appel(mf, 'POST', '/fulfillment/media', { cle: admis.code, body: jpeg(1280, 1280, 2_000, 0x31) });
    expect(r.status, r.texte).toBe(201);
    const ref = r.json['ref'] as string;
    expect(await cles(mf), 'ASK THE BUCKET').toEqual([...avant, ref, `provisoire/${ref}`].sort());
    // A body past the photograph's cap is refused before it travels.
    const trop = await appel(mf, 'POST', '/fulfillment/media', { cle: admis.code, body: new Uint8Array(PHOTO_MAX + 1).fill(0x11) });
    expect([trop.status, trop.json]).toEqual([400, { error: 'rejected', reason: 'too_large' }]);
    expect(await cles(mf)).toEqual([...avant, ref, `provisoire/${ref}`].sort());
  }, LIMITE);

  it('the stand-in answers every claim as the real door does (its certification)', async () => {
    const reel = async (methode: string, chemin: string, corps?: string): Promise<[number, unknown]> => {
      const r = await lire((await (await mf.getWorker('relais')).fetch(`http://relais${chemin}`, {
        method: methode,
        ...(corps !== undefined ? { body: corps, headers: { 'Content-Type': 'application/json' } } : {}),
      } as never)) as unknown as Response);
      return [r.status, r.json];
    };
    const substitut = async (methode: string, chemin: string, corps?: string): Promise<[number, unknown]> => {
      const r = await lire(await gardePhotos(new Request(`https://media${chemin}`, {
        method: methode,
        ...(corps !== undefined ? { body: corps, headers: { 'Content-Type': 'application/json' } } : {}),
      })));
      return [r.status, r.json];
    };
    const un = `media/${crypto.randomUUID()}`;
    const vingt = Array.from({ length: 20 }, () => `media/${crypto.randomUUID()}`);
    const cas: [string, string, string | undefined][] = [
      ['POST', '/media/garder', JSON.stringify({ refs: [un] })],
      ['POST', '/media/garder', JSON.stringify({ refs: vingt })],
      ['POST', '/media/garder', JSON.stringify({ refs: [...vingt, un] })],
      ['POST', '/media/garder', JSON.stringify({ refs: [] })],
      ['POST', '/media/garder', JSON.stringify({ refs: [`${un}~t`] })],
      ['POST', '/media/garder', JSON.stringify({ refs: [`corbeille/${un}`] })],
      ['POST', '/media/garder', JSON.stringify({ refs: [un], encore: 1 })],
      ['POST', '/media/garder', JSON.stringify({ refs: un })],
      ['POST', '/media/garder', JSON.stringify([un])],
      ['POST', '/media/garder', 'pas du json'],
      ['GET', '/media/garder', undefined],
      ['POST', '/media/autre', JSON.stringify({ refs: [un] })],
      ['GET', `/${un}`, undefined],
    ];
    for (const [methode, chemin, corps] of cas) {
      expect(await substitut(methode, chemin, corps), `${methode} ${chemin} ${String(corps).slice(0, 40)}`).toEqual(await reel(methode, chemin, corps));
    }
  }, LIMITE);
});

describe('PHOTO-PROVISOIRE-1 — a write claims every photo it names before it stores it', () => {
  let mf: Miniflare;
  let fournisseur: { supplierId: string; code: string };
  beforeAll(async () => {
    mf = await ouvrir();
    fournisseur = await admettre(mf, OPS, 'Awa Ouédraogo');
  }, LIMITE);

  it('a publish naming his uploads takes their marks off; an attach the same for the photos it adds; a photo named nowhere keeps its mark', async () => {
    const [a, b, c, d, e, f, g, h, jamais] = await Promise.all([0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x47, 0x48, 0x46].map((n) => sienne(mf, n)));
    // Every place an offer stores a photo: the three heroes, a detail and the clip (`video`).
    const clip = await appel(mf, 'POST', '/offers/media/video', { body: mp4Of(4) });
    expect(clip.status, clip.texte).toBe(201);
    const clipRef = clip.json['ref'] as string;
    const complet = { ...photos(a!.ref, b!.ref, c!.ref), detail: [mediaRef(g!.ref)], video: { ...mediaRef(clipRef), mimeType: 'video/mp4', durationSec: 4 } };
    const pub = await appel(mf, 'POST', '/offers', json(publication('offre-pp-1', 'pv-pp-1', fournisseur.supplierId, complet)));
    expect(pub.status, pub.texte).toBe(200);
    const sansPhoto = await appel(mf, 'POST', '/offers', json(publication('offre-pp-2', 'pv-pp-2', fournisseur.supplierId)));
    expect(sansPhoto.status, sansPhoto.texte).toBe(200);
    const ajout = { ...photos(d!.ref, e!.ref, f!.ref), detail: [mediaRef(h!.ref)] };
    const att = await appel(mf, 'POST', '/offers/assets', json({ commandId: 'att-pp-2', offerId: 'offre-pp-2', assets: ajout }));
    expect(att.status, att.texte).toBe(200);

    const marques = (await cles(mf)).filter((k) => k.startsWith('provisoire/'));
    expect(marques, 'ASK THE BUCKET: only the photo no write named keeps its mark').toEqual([`provisoire/${jamais!.ref}`]);
    const stocke = await sesOffres(mf, fournisseur.supplierId);
    for (const p of [a, b, c, d, e, f, g, h]) expect(stocke, 'and the offers hold them').toContain(p!.ref);
    expect(stocke, 'the clip too').toContain(clipRef);
  }, LIMITE);

  it('« prêt » naming the supplier’s upload takes its mark off', async () => {
    const pv = 'pv-pp-pret';
    const [h, v, p] = await Promise.all([0x50, 0x51, 0x52].map((n) => sienne(mf, n)));
    expect((await appel(mf, 'POST', '/offers', json(publication('offre-pp-pret', pv, fournisseur.supplierId, photos(h!.ref, v!.ref, p!.ref))))).status).toBe(200);
    const ORDER = 'ord-photo-porte-pret';
    const paye = await appel(mf, 'POST', '/fulfillment/order-confirmed', {
      cle: INTAKE,
      ...json({
        name: 'order.confirmed.v1',
        envelope: { command_id: `ord-confirm-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
        payload: { orderId: ORDER, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
      }),
    });
    expect(paye.status, paye.texte).toBe(200);
    expect((await appel(mf, 'POST', '/fulfillment/accept', { cle: fournisseur.code, ...json({ orderId: ORDER }) })).json['ok']).toBe(true);
    const ch = await appel(mf, 'POST', '/fulfillment/ready/challenge', { cle: fournisseur.code, ...json({ orderId: ORDER }) });
    expect(ch.json['ok'], ch.texte).toBe(true);
    const up = await appel(mf, 'POST', '/fulfillment/media', { cle: fournisseur.code, body: jpeg(1280, 1280, 2_000, 0x53) });
    expect(up.status, up.texte).toBe(201);
    const preuve = up.json['ref'] as string;
    expect(await cles(mf)).toContain(`provisoire/${preuve}`);

    const pret = await appel(mf, 'POST', '/fulfillment/ready', {
      cle: fournisseur.code,
      ...json({ orderId: ORDER, photoRef: mediaRef(preuve), readinessChallenge: ch.json['challenge'], qty: 1, variant: pv, availableConfirmed: true, at: T0 }),
    });
    expect(pret.json['status'], pret.texte).toBe('ready');
    expect(await cles(mf), 'ASK THE BUCKET: the « prêt » photo is kept').not.toContain(`provisoire/${preuve}`);
    expect(await cles(mf)).toContain(preuve);
    const lu = await appel(mf, 'GET', `/fulfillment/order-evidence?orderId=${ORDER}`);
    expect(lu.json['photoRef'], 'and the order holds it').toEqual(mediaRef(preuve));
  }, LIMITE);
});

describe('PHOTO-PROVISOIRE-1 — media’s hourly run sends what no write claimed to the bin', () => {
  it('31 days on: the upload nothing claimed is in the bin with its vignette, the claimed ones and the rider’s proof are untouched', async () => {
    const mf = await ouvrir();
    const f = await admettre(mf, OPS, 'Awa Ouédraogo');
    const seule = await sienne(mf, 0x60);
    const v = await appel(mf, 'POST', `/offers/media/thumb?for=${seule.ref}`, { body: jpeg(320, 320, 1_500, 0x61), headers: { 'X-Thumb-Token': seule.jeton } });
    expect(v.status, v.texte).toBe(201);
    const [g1, g2, g3] = await Promise.all([0x62, 0x63, 0x64].map((n) => sienne(mf, n)));
    expect((await appel(mf, 'POST', '/offers', json(publication('offre-pp-garde', 'pv-pp-garde', f.supplierId, photos(g1!.ref, g2!.ref, g3!.ref))))).status).toBe(200);
    // Séra's rider keeps his proof through his own door: never marked, never swept.
    const pub = await lire((await (await mf.getWorker('coursier')).fetch('http://coursier/media', {
      method: 'POST', body: jpeg(1280, 1280, 2_000, 0x65),
    } as never)) as unknown as Response);
    expect(pub.status, pub.texte).toBe(201);
    const duCoursier = pub.json['ref'] as string;
    const avant = await cles(mf);
    expect(avant.filter((k) => k.startsWith('provisoire/')), 'one mark: the upload no write named').toEqual([`provisoire/${seule.ref}`]);

    await (await mf.getWorker('media-service')).scheduled({ scheduledTime: new Date(Date.now() + 31 * JOUR), cron: CRON });
    const reste = [g1!.ref, g2!.ref, g3!.ref, duCoursier];
    expect(await cles(mf), 'ASK THE BUCKET').toEqual(
      [`corbeille/${seule.ref}`, `corbeille/${seule.ref}~t`, ...reste, 'etat/corbeille-balayage'].sort(),
    );
  }, LIMITE);
});

describe('PHOTO-PROVISOIRE-1 — media out of reach: nothing that names a photo is written', () => {
  const INDISPO = [502, { error: 'media_indisponible' }];
  // An upload carries media's own answer when media gives one (its 500 too): only no binding, a throw or
  // silence become this side's 502. A claim is different: anything but media's « ok » means not kept.
  for (const [nom, script, televerse] of [
    ['no binding', undefined, INDISPO],
    ['a media door that throws', "export default { fetch() { throw new Error('binding down'); } };", INDISPO],
    ['a media door that errs', "export default { fetch: () => Response.json({ error: 'boom' }, { status: 500 }) };", [500, { error: 'boom' }]],
  ] as const) {
    it(`${nom}: his upload and the supplier’s get no photograph; a publish or an attach naming a photo → 502 and nothing stored; a publish naming none goes through`, async () => {
      const mf = await ouvrirSans(script);
      const f = await admettre(mf, OPS, 'Awa Ouédraogo');
      const lui = await appel(mf, 'POST', '/offers/media', { body: jpeg(1280, 1280, 2_000, 0x70) });
      expect([lui.status, lui.json], 'his upload').toEqual(televerse);
      const sien = await appel(mf, 'POST', '/fulfillment/media', { cle: f.code, body: jpeg(1280, 1280, 2_000, 0x71) });
      expect([sien.status, sien.json], 'the supplier’s upload').toEqual(televerse);

      const a = `media/${crypto.randomUUID()}`;
      const b = `media/${crypto.randomUUID()}`;
      const c = `media/${crypto.randomUUID()}`;
      const pub = await appel(mf, 'POST', '/offers', json(publication('offre-pp-panne', 'pv-pp-panne', f.supplierId, photos(a, b, c))));
      expect([pub.status, pub.json], 'a publish naming photos').toEqual(INDISPO);
      expect(await sesOffres(mf, f.supplierId), 'ASK HIS LIST: the offer was not written').not.toContain('offre-pp-panne');

      const nue = await appel(mf, 'POST', '/offers', json(publication('offre-pp-nue', 'pv-pp-nue', f.supplierId)));
      expect(nue.status, `a publish naming no photo needs no claim: ${nue.texte}`).toBe(200);
      const att = await appel(mf, 'POST', '/offers/assets', json({ commandId: 'att-pp-nue', offerId: 'offre-pp-nue', assets: photos(a, b, c) }));
      expect([att.status, att.json], 'an attach naming photos').toEqual(INDISPO);
      const liste = await sesOffres(mf, f.supplierId);
      expect(liste, 'the bare offer is there').toContain('offre-pp-nue');
      for (const r of [a, b, c]) expect(liste, 'ASK HIS LIST: no photo was attached').not.toContain(r);
    }, LIMITE);
  }
});

describe('PHOTO-PORTE-2 — each door reads its body bounded at the cap of the media door it feeds', () => {
  /**
   * What reached media, door by door. This stand-in judges nothing and
   * stores nothing: it only records the bytes each relay delivered, so the
   * bound proven here is THIS side's, never media's own (which answers the
   * same refusal and would hide a missing bound here).
   */
  const recus: { chemin: string; octets: number }[] = [];
  const enregistre = async (request: Request): Promise<Response> => {
    recus.push({ chemin: new URL(request.url).pathname, octets: (await request.arrayBuffer()).byteLength });
    return Response.json({ status: 'stored' }, { status: 201 });
  };
  let mf: Miniflare;
  let code = '';
  beforeAll(async () => {
    mf = new Miniflare({ ...offre({ MEDIA_PHOTO: enregistre }), durableObjectsPersist: dossier() });
    ouverts.push(mf);
    await mf.ready;
    code = (await admettre(mf, OPS, 'Awa Ouédraogo')).code;
  }, LIMITE);

  const TROP = { status: 400, json: { error: 'rejected', reason: 'too_large' } };
  const VIGNETTE = `/offers/media/thumb?for=media/${crypto.randomUUID()}`;
  /** Each door, its own cap (media's constant, imported: the two cannot drift), the media road it feeds. */
  const portes = (): [string, string, number, string, string][] => [
    ['his photograph', '/offers/media', IMAGE_MAX_BYTES, '/media', OPS],
    ['his clip', '/offers/media/video', VIDEO_MAX_BYTES, '/media/video', OPS],
    ['his vignette', VIGNETTE, THUMB_MAX_BYTES, '/media/thumb', OPS],
    ['the supplier’s photograph', '/fulfillment/media', IMAGE_MAX_BYTES, '/media', code],
  ];

  /** A body sent as a stream: no length is declared, the Worker must count the bytes. */
  const enFlux = async (chemin: string, cle: string, taille: number): Promise<Reponse> => {
    let envoye = 0;
    const flux = new ReadableStream<Uint8Array>({
      pull(ctl) {
        if (envoye >= taille) { ctl.close(); return; }
        const n = Math.min(64 * 1024, taille - envoye);
        ctl.enqueue(new Uint8Array(n).fill(0x5a));
        envoye += n;
      },
    });
    return lire((await mf.dispatchFetch(`http://o${chemin}`, {
      method: 'POST', headers: { Authorization: `Bearer ${cle}` }, body: flux, duplex: 'half',
    } as never)) as unknown as Response);
  };

  /**
   * A declared length past the cap, its bytes HELD BACK: half of it (at most
   * 64 KiB) goes at once, the rest waits until the Worker has answered (or
   * 3 s pass). The refusal must come while the rest is unsent — the Worker
   * never read what it refused.
   */
  const declareRetenu = async (chemin: string, cle: string, taille: number): Promise<Reponse & { avantLaSuite: boolean }> => {
    let ouvrir!: () => void;
    const porte = new Promise<void>((r) => { ouvrir = r; });
    let parMinuterie = false;
    let repondu = false;
    const minuterie = setTimeout(() => { parMinuterie = true; ouvrir(); }, 3_000);
    let envoye = Math.min(64 * 1024, Math.floor(taille / 2));
    const flux = new ReadableStream<Uint8Array>({
      start(ctl) { ctl.enqueue(new Uint8Array(envoye).fill(0x5a)); },
      async pull(ctl) {
        await porte;
        if (repondu || envoye >= taille) { ctl.close(); return; }
        const n = Math.min(64 * 1024, taille - envoye);
        ctl.enqueue(new Uint8Array(n).fill(0x5a));
        envoye += n;
      },
    });
    const res = await mf.dispatchFetch(`http://o${chemin}`, {
      method: 'POST', headers: { Authorization: `Bearer ${cle}`, 'Content-Length': String(taille) }, body: flux, duplex: 'half',
    } as never);
    const avantLaSuite = !parMinuterie;
    clearTimeout(minuterie);
    const rep = await lire(res as unknown as Response);
    repondu = true;
    ouvrir();
    return { ...rep, avantLaSuite };
  };

  it('exactly the cap reaches media whole, at every door', async () => {
    for (const [nom, chemin, cap, route, cle] of portes()) {
      recus.length = 0;
      const r = await appel(mf, 'POST', chemin, { cle, body: new Uint8Array(cap).fill(0x5a) });
      expect(r.status, `${nom}: ${r.texte}`).toBe(201);
      expect(recus, nom).toEqual([{ chemin: route, octets: cap }]);
    }
  }, LIMITE);

  it('one byte past the cap, declared: refused 400 too_large before the rest is sent, and media hears nothing', async () => {
    for (const [nom, chemin, cap, , cle] of portes()) {
      recus.length = 0;
      const r = await declareRetenu(chemin, cle, cap + 1);
      expect({ status: r.status, json: r.json }, nom).toEqual(TROP);
      expect(r.avantLaSuite, `${nom}: answered only after the whole body`).toBe(true);
      expect(recus, `${nom}: media heard it`).toEqual([]);
    }
  }, LIMITE);

  it('one byte past the cap, with no length declared: counted while it streams, refused 400 too_large, and media hears nothing', async () => {
    for (const [nom, chemin, cap, , cle] of portes()) {
      recus.length = 0;
      const r = await enFlux(chemin, cle, cap + 1);
      expect({ status: r.status, json: r.json }, nom).toEqual(TROP);
      expect(recus, `${nom}: media heard it`).toEqual([]);
    }
  }, LIMITE);
});

describe('RELAIS-BORNE — a media door that takes the bytes and never answers', () => {
  it('each door ends on this side’s clock: his photograph, his vignette and the supplier’s photograph after 25 s, his clip after 110 s — 502 media_indisponible, never media’s silence', async () => {
    const mf = await ouvrirSans(
      'export default { async fetch() { await new Promise((r) => setTimeout(r, 150000)); return new Response("trop tard"); } };',
    );
    const f = await admettre(mf, OPS, 'Awa Ouédraogo');
    const debut = Date.now();
    const chrono = async (p: Promise<Reponse>): Promise<{ status: number; json: Record<string, unknown>; ms: number }> => {
      const r = await p;
      return { status: r.status, json: r.json, ms: Date.now() - debut };
    };
    const [photo, vignette, sienne, clip] = await Promise.all([
      chrono(appel(mf, 'POST', '/offers/media', { body: jpeg(1280, 1280, 2_000, 0x72) })),
      chrono(appel(mf, 'POST', `/offers/media/thumb?for=media/${crypto.randomUUID()}`, { body: jpeg(320, 320, 1_500, 0x73), headers: { 'X-Thumb-Token': 'jeton' } })),
      chrono(appel(mf, 'POST', '/fulfillment/media', { cle: f.code, body: jpeg(1280, 1280, 2_000, 0x74) })),
      chrono(appel(mf, 'POST', '/offers/media/video', { body: mp4Of(4) })),
    ]);
    const INDISPO = { status: 502, json: { error: 'media_indisponible' } };
    for (const [nom, r] of [['his photograph', photo], ['his vignette', vignette], ['the supplier’s photograph', sienne]] as const) {
      expect({ status: r.status, json: r.json }, nom).toEqual(INDISPO);
      expect(r.ms, `${nom}: waited its own 25 s`).toBeGreaterThanOrEqual(24_500);
      expect(r.ms, `${nom}: not media’s 150 s`).toBeLessThan(40_000);
    }
    expect({ status: clip.status, json: clip.json }, 'his clip').toEqual(INDISPO);
    expect(clip.ms, 'his clip: waited its own 110 s, longer than a photograph').toBeGreaterThanOrEqual(109_500);
    expect(clip.ms, 'his clip: not media’s 150 s').toBeLessThan(130_000);
  }, 180_000);
});
