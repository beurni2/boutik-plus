import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';
import { ProductMediaService } from '../src/media.js';
import { resolveMediaStore } from '../src/media-store.js';
import type { R2BucketLike } from '../src/media-store.js';

/**
 * ═══ A PHOTO TAKEN DOWN WAITS IN A HIDDEN BIN FOR 30 DAYS ═══
 *
 * The founder's choice (2026-11-28): « A photo you take down or replace goes
 * to a bin no one can open, and is erased after 30 days, the same window as
 * the ledgers. Voice notes are never kept. » R2 keeps no old versions, so the
 * bin is ours: a copy under `corbeille/` + the live key, in the same private
 * bucket. No route ever answers it; the hourly sweep erases it after 30 days;
 * the one way back is `POST /ops/restauration`, behind a key made for one run.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd, under the deployed compatibility date, with a real
 * R2 binding, the real `caches.default`, a caller bound to `AudioRead`, one
 * bound to `PhotoDepot`, the only door a clip or a vignette enters by
 * (PHOTO-PORTE-2), and one bound to `PreuveCoursier`, through which each
 * photograph here enters as Séra's service drops it: the public address takes
 * no upload (PORTE-PUBLIQUE-FERMEE), and that door marks nothing provisional.
 * Every outcome is asked of the bucket or the cache, never only of the answer.
 */

const LIMITE = 30_000;
const LONG = 90_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();

/** The upload key the public address once answered to: still set on the Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-corbeille';
const REVOKE = 'test-media-revoke-corbeille-kkkk';
const CLE = 'test-restauration-cle-corbeille';
const JUMELLE = 'test-restauration-cle-jumelle';
const CRON = '17 * * * *';
const JOUR = 86_400_000;
const UNIFORME = { service: 'media-service', status: 'not_found', reason: 'unknown_media_key' };
const NON = { error: 'unauthorized' };
const SANS_SEAU = { service: 'media-service', status: 'unavailable', reason: 'storage_unbound' };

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

const webmNote = (): Uint8Array => {
  const b = new Uint8Array(68).fill(0x42);
  b.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return b;
};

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
const mp4Of = (seconds: number): Uint8Array =>
  concat(boxOf('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])), boxOf('moov', mvhdV0(1_000, Math.round(seconds * 1_000))));

/** A caller Worker that holds the `AudioRead` binding — the shape Séra's and offer-service's use. */
/** The bound caller that drops a voice note, in Shop+'s place: a note enters by `AudioDepot` only. */
const DEPOSANT = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_DEPOT.fetch(new Request('https://media' + u.pathname + u.search, { method: 'POST', body: await request.arrayBuffer() }));
  },
};`;

const APPELANT = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_AUDIO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers }));
  },
};`;

/** The bound caller that drops a clip or a vignette, in offer-service's place: they enter by `PhotoDepot` only. */
const PHOTOGRAPHE = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PHOTO.fetch(new Request('https://media' + u.pathname + u.search, { method: 'POST', headers: request.headers, body: await request.arrayBuffer() }));
  },
};`;

/** The bound caller that drops a photograph, in Séra's service's place: it enters by `PreuveCoursier`. */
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

const iso = (ms: number): string => new Date(ms).toISOString();
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function attendre(ok: () => boolean, ms = 3_000): Promise<void> {
  const debut = Date.now();
  while (!ok() && Date.now() - debut < ms) await pause(25);
  await pause(150);
}

type Ligne = Record<string, unknown>;
interface Reponse { status: number; headers: Headers; octets: Uint8Array; texte: string; json: unknown }
interface Photo { ref: string; jeton: string; octets: Uint8Array; vignette: Uint8Array }

/** One media Worker (with its bucket unless `seau: false`) and a caller bound to `AudioRead`, on a fresh disk. */
async function ouvrir(options: { cles?: Record<string, string>; seau?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'corbeille-'));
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
        ...(options.seau === false ? {} : { r2Buckets: { BUCKET: 'corbeille-bucket' } }),
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE, ...(options.cles ?? { RESTAURATION_CLE: CLE }) },
      },
      {
        name: 'appelant',
        modules: [{ type: 'ESModule', path: 'appelant.mjs', contents: APPELANT }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_AUDIO: { name: 'media-service', entrypoint: 'AudioRead' } },
      },
      {
        name: 'deposant',
        modules: [{ type: 'ESModule', path: 'deposant.mjs', contents: DEPOSANT }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_DEPOT: { name: 'media-service', entrypoint: 'AudioDepot' } },
      },
      {
        name: 'photographe',
        modules: [{ type: 'ESModule', path: 'photographe.mjs', contents: PHOTOGRAPHE }],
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

  const lire = async (res: Response): Promise<Reponse> => {
    const octets = new Uint8Array(await res.arrayBuffer());
    const texte = new TextDecoder().decode(octets);
    let json: unknown = null;
    try {
      json = JSON.parse(texte);
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, octets, texte, json };
  };
  const appel = async (method: string, path: string, o: { headers?: Record<string, string>; body?: BodyInit; cid?: string } = {}): Promise<Reponse> => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.cid !== undefined) headers['x-correlation-id'] = o.cid;
    const res = await mf.dispatchFetch(`http://media${path}`, { method, headers, ...(o.body !== undefined ? { body: o.body as never } : {}) });
    return lire(res as unknown as Response);
  };
  /** The door. `cle: null` sends no Authorization; `brut` sends that exact body. */
  const porte = (corps: unknown, o: { cle?: string | null; brut?: string; cid?: string; methode?: string; entetes?: Record<string, string> } = {}): Promise<Reponse> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(o.entetes ?? {}) };
    const cle = o.cle === undefined ? CLE : o.cle;
    if (cle !== null) headers['Authorization'] = `Bearer ${cle}`;
    const methode = o.methode ?? 'POST';
    const sansCorps = methode === 'GET' || methode === 'HEAD';
    return appel(methode, '/ops/restauration', {
      headers,
      ...(sansCorps ? {} : { body: o.brut ?? JSON.stringify(corps) }),
      ...(o.cid !== undefined ? { cid: o.cid } : {}),
    });
  };
  /** Through the private photo door: the bound caller forwards, no key. */
  const prive = async (path: string, o: { headers?: Record<string, string>; body: Uint8Array }): Promise<Reponse> =>
    lire((await (await mf.getWorker('photographe')).fetch(`http://photographe${path}`, { method: 'POST', headers: o.headers ?? {}, body: o.body } as never)) as unknown as Response);
  const deposer = async (path: string, bytes: Uint8Array): Promise<string> => {
    // A voice note enters by its private door only; a clip by the private photo door.
    const r = path === '/media/audio'
      ? await lire((await (await mf.getWorker('deposant')).fetch(`http://deposant${path}`, { method: 'POST', body: bytes } as never)) as unknown as Response)
      : await prive(path, { body: bytes });
    expect(r.status, r.texte).toBe(201);
    return (r.json as { ref: string }).ref;
  };
  const photographie = async (remplissage: number): Promise<{ ref: string; jeton: string; octets: Uint8Array }> => {
    const octets = jpeg(1280, 1280, 2_000, remplissage);
    const r = await lire((await (await mf.getWorker('coursier')).fetch('http://coursier/media', { method: 'POST', body: octets } as never)) as unknown as Response);
    expect(r.status, r.texte).toBe(201);
    const corps = r.json as { ref: string; thumbToken: string };
    return { ref: corps.ref, jeton: corps.thumbToken, octets };
  };
  const vignette = (pour: string, jeton: string, octets: Uint8Array): Promise<Reponse> =>
    prive(`/media/thumb?for=${pour}`, { headers: { 'X-Thumb-Token': jeton }, body: octets });
  const avecVignette = async (remplissage: number): Promise<Photo> => {
    const p = await photographie(remplissage);
    const v = jpeg(320, 320, 1_500, remplissage + 0x40);
    const r = await vignette(encodeURIComponent(p.ref), p.jeton, v);
    expect(r.status, r.texte).toBe(201);
    return { ...p, vignette: v };
  };
  const retirer = async (ref: string): Promise<void> => {
    const r = await appel('POST', '/media/revoke', { headers: { 'X-Write-Key': REVOKE, 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) });
    expect(r.status, r.texte).toBe(200);
  };
  const seau = () => mf.getR2Bucket('BUCKET');
  const octetsDe = async (key: string): Promise<Uint8Array | null> => {
    const o = await (await seau()).get(key);
    return o === null ? null : new Uint8Array(await o.arrayBuffer());
  };
  /** ASK THE BUCKET: every key under `corbeille/`, sorted. */
  const corbeille = async (): Promise<string[]> => {
    const cles: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list({ prefix: 'corbeille/', ...(cursor !== undefined ? { cursor } : {}) });
      cles.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return cles.sort();
  };
  const enCache = async (path: string): Promise<boolean> =>
    (await (await mf.getCaches()).default.match(`http://media${path}`)) !== undefined;
  const audio = async (path: string, init?: RequestInit): Promise<Reponse> =>
    lire((await (await mf.getWorker('appelant')).fetch(`http://appelant${path}`, init as never)) as unknown as Response);
  const balayer = async (scheduledTime: number): Promise<{ outcome: string }> =>
    (await mf.getWorker('media-service')).scheduled({ scheduledTime: new Date(scheduledTime), cron: CRON }) as Promise<{ outcome: string }>;
  const lignes = (): Ligne[] =>
    sorties.flatMap((m) => {
      try {
        const v = JSON.parse(m) as unknown;
        return typeof v === 'object' && v !== null ? [v as Ligne] : [];
      } catch {
        return [];
      }
    });
  const lignesDe = (cid: string): Ligne[] => lignes().filter((l) => l['correlation_id'] === cid);

  return { mf, sorties, appel, porte, deposer, photographie, vignette, avecVignette, retirer, seau, octetsDe, corbeille, enCache, audio, balayer, lignes, lignesDe };
}
type Banc = Awaited<ReturnType<typeof ouvrir>>;

/** ASK THE BUCKET: the photograph and its vignette both wait in the bin, bytes and type kept, the vignette token left behind. */
async function attendEnCorbeille(b: Banc, p: Photo): Promise<void> {
  const s = await b.seau();
  const copie = await s.head(`corbeille/${p.ref}`);
  expect(copie, 'ASK THE BUCKET: the photograph waits in the bin').not.toBeNull();
  expect(copie!.httpMetadata?.contentType).toBe('image/jpeg');
  expect(copie!.customMetadata, 'the vignette token stays behind').toEqual({});
  expect(await b.octetsDe(`corbeille/${p.ref}`)).toEqual(p.octets);
  const copieV = await s.head(`corbeille/${p.ref}~t`);
  expect(copieV, 'ASK THE BUCKET: the vignette waits in the bin').not.toBeNull();
  expect(copieV!.httpMetadata?.contentType).toBe('image/jpeg');
  expect(copieV!.customMetadata).toEqual({});
  expect(await b.octetsDe(`corbeille/${p.ref}~t`)).toEqual(p.vignette);
  expect(await s.head(p.ref), 'the live photograph is gone').toBeNull();
  expect(await s.head(`${p.ref}~t`), 'the live vignette is gone').toBeNull();
}

/** Every road to a bin copy, sent plainly, percent-encoded and with dot segments: each answer equals the one for a key never binned. */
async function refusePartout(b: Banc, p: Photo): Promise<void> {
  const jumeau = `media/${crypto.randomUUID()}`;
  const enc = (k: string, x = '%2F'): string => k.replace('/', x);
  const lectures: readonly ((k: string) => string)[] = [
    (k) => `/${k}`,
    (k) => `/${k}?v=thumb`,
    (k) => `/corbeille/${k}`,
    (k) => `/corbeille/${k}~t`,
    (k) => `/corbeille/${k}?v=thumb`,
    (k) => `/corbeille%2F${enc(k)}`,
    (k) => `/corbeille%2f${enc(k, '%2f')}`,
    (k) => `/corbeille%2F${enc(k)}~t`,
    (k) => `/%63orbeille/${k}`,
    (k) => `/%63orbeille%2F${enc(k)}`,
    (k) => `/media/../corbeille/${k}`,
    (k) => `/media/%2e%2e/corbeille/${k}`,
    (k) => `/media/..%2Fcorbeille%2F${enc(k)}`,
    (k) => `/media%2F..%2Fcorbeille%2F${enc(k)}`,
    (k) => `/./corbeille/./${k}`,
  ];
  for (const chemin of lectures) {
    for (const headers of [{}, { Range: 'bytes=0-1' }, { Range: 'bytes=-4' }] as Record<string, string>[]) {
      const dit = `GET ${chemin('media/U')} ${JSON.stringify(headers)}`;
      const lu = await b.appel('GET', chemin(p.ref), { headers });
      const temoin = await b.appel('GET', chemin(jumeau), { headers });
      expect(lu.status, dit).toBe(404);
      expect(lu.texte, dit).toBe(temoin.texte);
      expect(lu.headers.get('Content-Type'), dit).toBe(temoin.headers.get('Content-Type'));
      expect(lu.headers.get('Content-Range'), dit).toBeNull();
    }
  }
  for (const chemin of [`/corbeille/${p.ref}`, `/corbeille/${p.ref}~t`, `/corbeille/${p.ref}?v=thumb`]) {
    expect(await b.enCache(chemin), `ASK THE CACHE: ${chemin}`).toBe(false);
  }

  // The vignette door's `for=`: a bin parent is never a parent.
  const pour: readonly ((k: string) => string)[] = [
    (k) => `corbeille/${k}`,
    (k) => `corbeille/${k}~t`,
    (k) => `corbeille%2F${enc(k)}`,
    (k) => `%63orbeille/${k}`,
    (k) => `media/../corbeille/${k}`,
    (k) => `media%2F..%2Fcorbeille%2F${enc(k)}`,
  ];
  for (const f of pour) {
    const dit = `for=${f('media/U')}`;
    const ecrit = await b.vignette(f(p.ref), p.jeton, jpeg(320, 320, 1_500, 0x66));
    const temoin = await b.vignette(f(jumeau), p.jeton, jpeg(320, 320, 1_500, 0x66));
    expect(ecrit.status, dit).toBe(400);
    expect(ecrit.json, dit).toEqual({ error: 'malformed', param: 'for' });
    expect(ecrit.texte, dit).toBe(temoin.texte);
  }

  // The revoke door's `ref`: a bin copy is never revoked, sized or confirmed.
  for (const ref of [
    `corbeille/${p.ref}`,
    `corbeille/${p.ref}~t`,
    `corbeille%2F${enc(p.ref)}`,
    `%63orbeille/${p.ref}`,
    `media/../corbeille/${p.ref}`,
    `/corbeille/${p.ref}`,
  ]) {
    const r = await b.appel('POST', '/media/revoke', { headers: { 'X-Write-Key': REVOKE, 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) });
    expect(r.status, ref.replace(p.ref, 'media/U')).toBe(400);
    expect(r.json).toEqual({ error: 'malformed', param: 'ref' });
  }

  // AudioRead, through the binding.
  for (const chemin of lectures) {
    for (const headers of [{}, { Range: 'bytes=0-1' }] as Record<string, string>[]) {
      const dit = `AudioRead ${chemin('media/U')} ${JSON.stringify(headers)}`;
      const lu = await b.audio(chemin(p.ref), { headers });
      const temoin = await b.audio(chemin(jumeau), { headers });
      expect(lu.status, dit).toBe(404);
      expect(lu.texte, dit).toBe(temoin.texte);
    }
  }

  // ASK THE BUCKET: after every one of those, the two copies are exactly as they were, and nothing new appeared.
  expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
  expect(await b.octetsDe(`corbeille/${p.ref}`)).toEqual(p.octets);
  expect(await b.octetsDe(`corbeille/${p.ref}~t`)).toEqual(p.vignette);
  expect(await (await b.seau()).head(p.ref)).toBeNull();
}

describe('the seam: taken down, waiting unseen, counted, brought back whole', () => {
  it('photo + vignette through the real doors → revoke → 404 and in the bin → refused on every road → regarder 1 and 1 → ramener → the same bytes served → the bin empty', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x21);
    const avant = Date.now() - 1_000;
    await b.retirer(p.ref);
    const apres = Date.now() + 1_000;

    const lu = await b.appel('GET', `/${p.ref}`);
    expect(lu.status).toBe(404);
    expect(lu.json).toEqual(UNIFORME);
    const luV = await b.appel('GET', `/${p.ref}?v=thumb`);
    expect(luV.status).toBe(404);
    expect(luV.json).toEqual(UNIFORME);
    await attendEnCorbeille(b, p);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    await refusePartout(b, p);

    const cidR = 'cid-corbeille-regarder';
    const regard = await b.porte({ action: 'regarder' }, { cid: cidR });
    expect(regard.status, regard.texte).toBe(200);
    expect(regard.json).toEqual({ ok: true, photos: 1, vignettes: 1, complet: true, plusAncienne: expect.any(String), plusRecente: expect.any(String) });
    const { plusAncienne, plusRecente } = regard.json as { plusAncienne: string; plusRecente: string };
    for (const t of [plusAncienne, plusRecente]) {
      expect(new Date(t).toISOString()).toBe(t);
      expect(Date.parse(t)).toBeGreaterThanOrEqual(avant);
      expect(Date.parse(t)).toBeLessThanOrEqual(apres);
    }
    expect(Date.parse(plusAncienne)).toBeLessThanOrEqual(Date.parse(plusRecente));
    expect(await b.corbeille(), 'regarder changes nothing').toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    const depuis = iso(avant);
    const cidM = 'cid-corbeille-ramener';
    const ramene = await b.porte({ action: 'ramener', depuis }, { cid: cidM });
    expect(ramene.status, ramene.texte).toBe(200);
    expect(ramene.json).toEqual({ ok: true, ramenees: 1, dejaLa: 0 });

    const revu = await b.appel('GET', `/${p.ref}`);
    expect(revu.status).toBe(200);
    expect(revu.headers.get('Content-Type')).toBe('image/jpeg');
    expect(revu.octets).toEqual(p.octets);
    const revuV = await b.appel('GET', `/${p.ref}?v=thumb`);
    expect(revuV.status).toBe(200);
    expect(revuV.headers.get('Content-Type')).toBe('image/jpeg');
    expect(revuV.octets).toEqual(p.vignette);
    expect(await b.corbeille(), 'ASK THE BUCKET: the bin is empty').toEqual([]);
    const s = await b.seau();
    expect((await s.head(p.ref))?.customMetadata, 'the photograph came back without its token').toEqual({});
    expect((await s.head(`${p.ref}~t`))?.httpMetadata?.contentType).toBe('image/jpeg');

    // Its old vignette token opens nothing now: the vignette in place is left as it was.
    const tard = await b.vignette(encodeURIComponent(p.ref), p.jeton, jpeg(320, 320, 1_500, 0x55));
    expect(tard.status, tard.texte).toBe(403);
    expect(tard.json).toEqual({ error: 'rejected', reason: 'wrong_token' });
    expect(await b.octetsDe(`${p.ref}~t`)).toEqual(p.vignette);

    // The log: route, method, status and the action; never a key, never depuis.
    await attendre(() => b.lignesDe(cidM).length > 0);
    for (const [cid, action] of [[cidR, 'regarder'], [cidM, 'ramener']] as const) {
      expect(b.lignesDe(cid)).toEqual([
        {
          ts: expect.any(String),
          level: 'info',
          correlation_id: cid,
          service: 'media-service',
          msg: 'request',
          route: '/ops/restauration',
          method: 'POST',
          status: 200,
          durationMs: expect.any(Number),
          action,
        },
      ]);
    }
    const uuid = p.ref.slice('media/'.length);
    for (const l of b.sorties) {
      expect(l).not.toContain(uuid);
      expect(l).not.toContain(depuis);
      expect(l).not.toContain('corbeille/');
      expect(l).not.toContain(CLE);
    }
  }, LONG);
});

describe('a voice note and a product video are erased for good, never kept', () => {
  it('a note, a clip and a photo taken down: only the photo waits in the bin (ask the bucket)', async () => {
    const b = await ouvrir();
    const note = await b.deposer('/media/audio', webmNote());
    const clip = await b.deposer('/media/video', mp4Of(3));
    const p = await b.photographie(0x23);
    const s = await b.seau();
    expect((await s.head(note))?.httpMetadata?.contentType, 'ASK THE BUCKET: the note is stored').toBe('audio/webm');
    expect((await s.head(clip))?.httpMetadata?.contentType, 'ASK THE BUCKET: the clip is stored').toBe('video/mp4');

    for (const ref of [note, clip, p.ref]) await b.retirer(ref);

    expect(await b.corbeille(), 'ASK THE BUCKET: the photograph alone waits').toEqual([`corbeille/${p.ref}`]);
    expect(await b.octetsDe(`corbeille/${p.ref}`)).toEqual(p.octets);
    for (const ref of [note, clip]) {
      expect(await s.head(ref)).toBeNull();
      expect(await s.head(`corbeille/${ref}`)).toBeNull();
    }
    const regard = await b.porte({ action: 'regarder' });
    expect(regard.status, regard.texte).toBe(200);
    expect(regard.json).toMatchObject({ ok: true, photos: 1, vignettes: 0, complet: true });
  }, LIMITE);
});

describe('a replaced photo waits in the bin too', () => {
  it('replace over the real bucket: the old photo and vignette in the bin without the token; the new one live through the read route', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x24);
    const store = resolveMediaStore({ BUCKET: (await b.seau()) as unknown as R2BucketLike });
    expect(store).not.toBeNull();
    const neuve = jpeg(1280, 1280, 2_200, 0x34);

    const issue = await new ProductMediaService(store!).replace(p.ref, neuve, new Date().toISOString());

    expect(issue.ok).toBe(true);
    const nouvelle = issue.ok ? issue.image.key : '';
    await attendEnCorbeille(b, p);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    const lu = await b.appel('GET', `/${nouvelle}`);
    expect(lu.status).toBe(200);
    expect(lu.octets).toEqual(neuve);
  }, LIMITE);
});

describe('ramener never overwrites a live object', () => {
  it('something live at the photo key: left byte-identical, counted dejaLa, both copies left in the bin', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x25);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const s = await b.seau();
    const autre = jpeg(1280, 1280, 2_100, 0x35);
    await s.put(p.ref, autre, { httpMetadata: { contentType: 'image/jpeg' } });

    const r = await b.porte({ action: 'ramener', depuis });

    expect(r.status, r.texte).toBe(200);
    expect(r.json).toEqual({ ok: true, ramenees: 0, dejaLa: 1 });
    expect(await b.octetsDe(p.ref), 'ASK THE BUCKET: the live object is untouched').toEqual(autre);
    expect(await s.head(`${p.ref}~t`), 'nothing was put beside it').toBeNull();
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    expect(await b.octetsDe(`corbeille/${p.ref}`)).toEqual(p.octets);
    expect(await b.octetsDe(`corbeille/${p.ref}~t`)).toEqual(p.vignette);
  }, LIMITE);

  it('the photo slot empty but a vignette live in its slot: the photo comes back, the live vignette is left byte-identical, its copy stays in the bin', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x26);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const s = await b.seau();
    const autre = jpeg(320, 320, 1_400, 0x36);
    await s.put(`${p.ref}~t`, autre, { httpMetadata: { contentType: 'image/jpeg' } });

    const r = await b.porte({ action: 'ramener', depuis });

    expect(r.status, r.texte).toBe(200);
    expect(r.json).toEqual({ ok: true, ramenees: 1, dejaLa: 0 });
    expect(await b.octetsDe(p.ref)).toEqual(p.octets);
    expect(await b.octetsDe(`${p.ref}~t`), 'ASK THE BUCKET: the live vignette is untouched').toEqual(autre);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}~t`]);
    expect(await b.octetsDe(`corbeille/${p.ref}~t`)).toEqual(p.vignette);
  }, LIMITE);
});

describe('ramener purges both cache entries, as revoke does', () => {
  it('stale entries in the edge for the photo and its vignette are gone after ramener (ask the cache)', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x27);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const caches = await b.mf.getCaches();
    for (const chemin of [`/${p.ref}`, `/${p.ref}?v=thumb`]) {
      await caches.default.put(
        `http://media${chemin}`,
        new MfResponse(jpeg(64, 64, 300, 0x77), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=300, s-maxage=3600' } }),
      );
      expect(await b.enCache(chemin), `the seed landed: ${chemin}`).toBe(true);
    }

    const r = await b.porte({ action: 'ramener', depuis });

    expect(r.status, r.texte).toBe(200);
    expect(r.json).toEqual({ ok: true, ramenees: 1, dejaLa: 0 });
    for (const chemin of [`/${p.ref}`, `/${p.ref}?v=thumb`]) {
      expect(await b.enCache(chemin), `ASK THE CACHE: ${chemin}`).toBe(false);
    }
    expect((await b.appel('GET', `/${p.ref}`)).octets).toEqual(p.octets);
    expect((await b.appel('GET', `/${p.ref}?v=thumb`)).octets).toEqual(p.vignette);
  }, LIMITE);
});

describe('ramener brings back at most 4 photos per call, and goes on after suite', () => {
  it('11 photos with vignettes: 4, 4, 3 over 3 calls, each mark the last photo examined, the last call without one; a copy put behind the mark waits for a new run; all served again; the bin empty', async () => {
    const b = await ouvrir();
    const photos: Photo[] = [];
    for (let i = 0; i < 11; i += 1) photos.push(await b.avecVignette(0x30 + i));
    const depuis = iso(Date.now() - 1_000);
    for (const p of photos) await b.retirer(p.ref);
    expect(await b.corbeille()).toHaveLength(22);
    const regard = await b.porte({ action: 'regarder' });
    expect(regard.json).toEqual({ ok: true, photos: 11, vignettes: 11, complet: true, plusAncienne: expect.any(String), plusRecente: expect.any(String) });
    const cles = photos.map((p) => p.ref).sort();
    // Taken down during the run, at a key that sorts before every other: behind the first mark.
    const derriere = 'media/00000000-0000-4000-8000-000000000000';
    const octetsDerriere = jpeg(1280, 1280, 2_000, 0x7a);

    const pages: Record<string, unknown>[] = [];
    let suite: string | undefined;
    do {
      const r = await b.porte({ action: 'ramener', depuis, ...(suite !== undefined ? { suite } : {}) });
      expect(r.status, r.texte).toBe(200);
      const page = r.json as Record<string, unknown>;
      pages.push(page);
      suite = page['suite'] as string | undefined;
      if (pages.length === 1) await (await b.seau()).put(`corbeille/${derriere}`, octetsDerriere, { httpMetadata: { contentType: 'image/jpeg' } });
    } while (suite !== undefined && pages.length < 20);

    expect(pages.map((p) => p['ramenees'])).toEqual([4, 4, 3]);
    expect(pages.map((p) => p['dejaLa'])).toEqual([0, 0, 0]);
    expect(pages.map((p) => p['suite'])).toEqual([`corbeille/${cles[3]}`, `corbeille/${cles[7]}`, undefined]);
    expect(await b.corbeille(), 'ASK THE BUCKET: the run went on after its marks, and left the copy behind them').toEqual([`corbeille/${derriere}`]);

    const nouvelle = await b.porte({ action: 'ramener', depuis });
    expect(nouvelle.json, 'a new run starts again from the beginning').toEqual({ ok: true, ramenees: 1, dejaLa: 0 });
    expect(await b.corbeille(), 'ASK THE BUCKET: the bin is empty').toEqual([]);
    expect((await b.appel('GET', `/${derriere}`)).octets).toEqual(octetsDerriere);
    for (const p of photos) {
      expect((await b.appel('GET', `/${p.ref}`)).octets).toEqual(p.octets);
      expect((await b.appel('GET', `/${p.ref}?v=thumb`)).octets).toEqual(p.vignette);
    }
    const suites = pages.map((p) => p['suite']).filter((x): x is string => typeof x === 'string');
    for (const l of b.sorties) for (const x of suites) expect(l).not.toContain(x);
  }, LONG);

  it('stopped early and resumed: 6 photos come back 4 then 2, the mark between them (ask the bucket at each step)', async () => {
    const b = await ouvrir();
    const photos: Photo[] = [];
    for (let i = 0; i < 6; i += 1) photos.push(await b.avecVignette(0x50 + i));
    const depuis = iso(Date.now() - 1_000);
    for (const p of photos) await b.retirer(p.ref);
    const tri = [...photos].sort((x, y) => (x.ref < y.ref ? -1 : 1));
    const s = await b.seau();

    const un = await b.porte({ action: 'ramener', depuis });
    expect(un.status, un.texte).toBe(200);
    expect(un.json).toEqual({ ok: true, ramenees: 4, dejaLa: 0, suite: `corbeille/${tri[3]!.ref}` });
    expect(await b.corbeille(), 'ASK THE BUCKET: the two after the mark still wait').toEqual(
      tri.slice(4).flatMap((p) => [`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]),
    );
    for (const p of tri.slice(0, 4)) expect(await b.octetsDe(p.ref)).toEqual(p.octets);
    for (const p of tri.slice(4)) expect(await s.head(p.ref)).toBeNull();

    const deux = await b.porte({ action: 'ramener', depuis, suite: (un.json as { suite: string }).suite });
    expect(deux.status, deux.texte).toBe(200);
    expect(deux.json).toEqual({ ok: true, ramenees: 2, dejaLa: 0 });
    expect(await b.corbeille(), 'ASK THE BUCKET: the bin is empty').toEqual([]);
    for (const p of tri) {
      expect(await b.octetsDe(p.ref)).toEqual(p.octets);
      expect(await b.octetsDe(`${p.ref}~t`)).toEqual(p.vignette);
    }
  }, LONG);
});

describe('the hourly sweep erases what waited more than 30 days, and only that', () => {
  it('wrangler.toml carries one schedule, every hour (PHOTO-PROVISOIRE-1)', () => {
    expect(unstable_readConfig({ config: TOML }).triggers).toEqual({ crons: [CRON] });
  });

  it('+29 days keeps the copies, +31 days erases them; the live photo is untouched; one line of counts per run, never a key', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x28);
    const vivante = await b.photographie(0x29);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    await pause(20);
    const t = Date.now();

    expect((await b.balayer(t + 29 * JOUR)).outcome).toBe('ok');
    expect(await b.corbeille(), 'ASK THE BUCKET: kept at +29 days').toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    expect((await b.balayer(t + 31 * JOUR)).outcome).toBe('ok');
    expect(await b.corbeille(), 'ASK THE BUCKET: erased at +31 days').toEqual([]);
    expect(await b.octetsDe(vivante.ref), 'the live photograph is untouched').toEqual(vivante.octets);

    await attendre(() => b.lignes().filter((l) => l['msg'] === 'corbeille').length >= 2);
    const ligne = (effacees: number, gardees: number): Ligne => ({
      ts: expect.any(String),
      level: 'info',
      correlation_id: expect.any(String),
      service: 'media-service',
      msg: 'corbeille',
      effacees,
      gardees,
      // PHOTO-PROVISOIRE-1 — the same run's count of unclaimed uploads taken down: none here.
      provisoires: 0,
      complet: true,
    });
    expect(b.lignes().filter((l) => l['msg'] === 'corbeille')).toEqual([ligne(0, 2), ligne(2, 0)]);
    for (const uuid of [p.ref, vivante.ref].map((r) => r.slice('media/'.length))) {
      for (const l of b.sorties) expect(l).not.toContain(uuid);
    }
  }, LIMITE);
});

describe('the door: one key made for one run, closed when unset', () => {
  it('no key, a wrong key, the old upload key or the revoke key, another scheme, a GET: 401 every time, and the bin untouched (ask the bucket)', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x2a);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const ramener = { action: 'ramener', depuis };

    for (const [dit, o] of [
      ['no Authorization', { cle: null }],
      ['a wrong key', { cle: 'test-pas-la-bonne-cle' }],
      ['the key and one more character', { cle: `${CLE}x` }],
      ['the key cut by one character', { cle: CLE.slice(0, -1) }],
      ['an empty key', { cle: '' }],
      ['the old upload key', { cle: ANCIENNE_CLE }],
      ['the revoke key', { cle: REVOKE }],
      ['the old upload key in its own header', { cle: null, entetes: { 'X-Write-Key': ANCIENNE_CLE } }],
      ['the revoke key in its own header', { cle: null, entetes: { 'X-Write-Key': REVOKE } }],
      ['another scheme', { cle: null, entetes: { Authorization: `Basic ${CLE}` } }],
      ['the right key on a GET', { methode: 'GET' }],
      ['the right key on a PUT', { methode: 'PUT' }],
    ] as const) {
      const r = await b.porte(ramener, o as never);
      expect(r.status, dit).toBe(401);
      expect(r.json, dit).toEqual(NON);
    }
    for (const corps of [{ action: 'regarder' }, ramener]) {
      expect((await b.porte(corps, { cle: 'test-pas-la-bonne-cle' })).status).toBe(401);
    }

    await attendEnCorbeille(b, p);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    const cid = 'cid-corbeille-refusee';
    await b.porte(ramener, { cle: 'test-pas-la-bonne-cle', cid });
    await attendre(() => b.lignesDe(cid).length > 0);
    expect(b.lignesDe(cid), 'a refused call names no action').toEqual([
      expect.objectContaining({ msg: 'request', route: '/ops/restauration', method: 'POST', status: 401, level: 'warn' }),
    ]);
    expect(b.lignesDe(cid)[0]).not.toHaveProperty('action');
  }, LONG);

  it('RESTAURATION_CLE unset: 401 on every call, with RESTAURATION_CLE_NEXT set too (there is no twin)', async () => {
    const b = await ouvrir({ cles: { RESTAURATION_CLE_NEXT: JUMELLE } });
    const p = await b.avecVignette(0x2b);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);

    for (const cle of [JUMELLE, CLE, '', null]) {
      for (const corps of [{ action: 'regarder' }, { action: 'ramener', depuis }]) {
        const r = await b.porte(corps, { cle });
        expect(r.status, `${String(cle)} ${corps.action}`).toBe(401);
        expect(r.json).toEqual(NON);
      }
    }
    await attendEnCorbeille(b, p);
  }, LIMITE);

  it('RESTAURATION_CLE set to the empty value: 401 (empty never matches)', async () => {
    const b = await ouvrir({ cles: { RESTAURATION_CLE: '' } });
    const p = await b.avecVignette(0x2c);
    const depuis = iso(Date.now() - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);

    for (const o of [{ cle: '' }, { cle: null }, { cle: null, entetes: { Authorization: 'Bearer' } }]) {
      const r = await b.porte({ action: 'ramener', depuis }, o);
      expect(r.status).toBe(401);
      expect(r.json).toEqual(NON);
    }
    await attendEnCorbeille(b, p);
  }, LIMITE);

  it('the key is checked before the body is read: no key, a wrong key or no key set is 401 whatever the body (ask the bucket)', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x2e);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const sansCle = await ouvrir({ cles: {} });
    const q = await sansCle.avecVignette(0x2f);
    await sansCle.retirer(q.ref);
    await attendEnCorbeille(sansCle, q);

    const cas: readonly [string, Banc, { cle?: string | null; brut: string }][] = [
      ['no key, the body {bad', b, { cle: null, brut: '{bad' }],
      ['no key, a field the door does not know', b, { cle: null, brut: '{"classe":"x"}' }],
      ['a wrong key, an array', b, { cle: 'test-pas-la-bonne-cle', brut: '[]' }],
      ['RESTAURATION_CLE unset, an action the door does not know', sansCle, { brut: '{"action":"effacer"}' }],
    ];
    const vus: { dit: string; status: number; json: unknown }[] = [];
    for (const [dit, ou, o] of cas) {
      const r = await ou.porte(null, o);
      vus.push({ dit, status: r.status, json: r.json });
    }
    expect(vus).toEqual(cas.map(([dit]) => ({ dit, status: 401, json: NON })));

    await attendEnCorbeille(b, p);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    await attendEnCorbeille(sansCle, q);
    expect(await sansCle.corbeille()).toEqual([`corbeille/${q.ref}`, `corbeille/${q.ref}~t`]);
  }, LONG);

  it('each 400 has its one shape, and nothing is touched (ask the bucket)', async () => {
    const b = await ouvrir();
    const p = await b.avecVignette(0x2d);
    const maintenant = Date.now();
    const bon = iso(maintenant - 1_000);
    await b.retirer(p.ref);
    await attendEnCorbeille(b, p);
    const hier = iso(maintenant - JOUR).slice(0, 10);
    const corps = { ok: false, raison: 'corps_invalide' };
    const inconnu = (champ: string) => ({ ok: false, raison: 'champ_inconnu', champ });
    const invalide = (champ: string) => ({ ok: false, raison: 'champ_invalide', champ });

    const cas: readonly [string, { brut: string } | Record<string, unknown>, unknown][] = [
      ['not JSON', { brut: '{pas du json' }, corps],
      ['an empty body', { brut: '' }, corps],
      ['an array', { brut: '[{"action":"regarder"}]' }, corps],
      ['null', { brut: 'null' }, corps],
      ['a string', { brut: '"regarder"' }, corps],
      ['a number', { brut: '3' }, corps],
      ['a field the door does not know', { action: 'regarder', classe: 'OFFER' }, inconnu('classe')],
      ['a field the door does not know, beside a bad action', { action: 'effacer', nom: 'x' }, inconnu('nom')],
      ['no action', {}, invalide('action')],
      ['an action the door does not know', { action: 'effacer' }, invalide('action')],
      ['the offer book action', { action: 'restaurer' }, invalide('action')],
      ['an action that is not a string', { action: 1 }, invalide('action')],
      ['ramener without depuis', { action: 'ramener' }, invalide('depuis')],
      ['depuis on 30 February', { action: 'ramener', depuis: '2026-02-30T00:00:00Z' }, invalide('depuis')],
      ['depuis at 24:00 yesterday, which rolls over', { action: 'ramener', depuis: `${hier}T24:00:00Z` }, invalide('depuis')],
      ['depuis with an offset', { action: 'ramener', depuis: `${hier}T08:00:00+01:00` }, invalide('depuis')],
      ['depuis with no zone', { action: 'ramener', depuis: `${hier}T08:00:00` }, invalide('depuis')],
      ['depuis a day alone', { action: 'ramener', depuis: hier }, invalide('depuis')],
      ['depuis a number', { action: 'ramener', depuis: maintenant - 1_000 }, invalide('depuis')],
      ['depuis more than 60 s ahead', { action: 'ramener', depuis: iso(maintenant + 5 * 60_000) }, invalide('depuis')],
      ['depuis older than 30 days', { action: 'ramener', depuis: iso(maintenant - 31 * JOUR) }, invalide('depuis')],
      ['depuis with regarder', { action: 'regarder', depuis: bon }, invalide('depuis')],
      ['suite with regarder', { action: 'regarder', suite: 'x' }, invalide('suite')],
      ['suite empty', { action: 'ramener', depuis: bon, suite: '' }, invalide('suite')],
      ['suite not a string', { action: 'ramener', depuis: bon, suite: 4 }, invalide('suite')],
      ['suite past 1024 characters', { action: 'ramener', depuis: bon, suite: 'a'.repeat(1025) }, invalide('suite')],
      ['suite outside the bin', { action: 'ramener', depuis: bon, suite: 'abc' }, invalide('suite')],
      ['suite a live key, without the bin prefix', { action: 'ramener', depuis: bon, suite: p.ref }, invalide('suite')],
      ['suite the bin prefix alone', { action: 'ramener', depuis: bon, suite: 'corbeille/' }, invalide('suite')],
    ];
    for (const [dit, envoi, attendu] of cas) {
      const r = 'brut' in envoi && typeof envoi['brut'] === 'string' && Object.keys(envoi).length === 1
        ? await b.porte(null, { brut: envoi['brut'] })
        : await b.porte(envoi);
      expect(r.status, dit).toBe(400);
      expect(r.json, dit).toEqual(attendu);
    }

    // Any key inside the bin is a mark, even one whose shape the door does not know: it sorts after the copy, so nothing is reached.
    const autre = await b.porte({ action: 'ramener', depuis: bon, suite: 'corbeille/x' });
    expect(autre.status, autre.texte).toBe(200);
    expect(autre.json).toEqual({ ok: true, ramenees: 0, dejaLa: 0 });

    await attendEnCorbeille(b, p);
    expect(await b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    const cid = 'cid-corbeille-400';
    await b.porte({ action: 'effacer' }, { cid });
    await attendre(() => b.lignesDe(cid).length > 0);
    expect(b.lignesDe(cid)).toEqual([expect.objectContaining({ route: '/ops/restauration', method: 'POST', status: 400 })]);
    expect(b.lignesDe(cid)[0]).not.toHaveProperty('action');
  }, LONG);

  it('an empty bin: regarder counts nothing, ramener brings nothing; depuis at both ends of its window is taken', async () => {
    const b = await ouvrir();
    const regard = await b.porte({ action: 'regarder' });
    expect(regard.status, regard.texte).toBe(200);
    expect(regard.json).toEqual({ ok: true, photos: 0, vignettes: 0, complet: true });
    for (const depuis of [iso(Date.now() - 30 * JOUR + 60_000), iso(Date.now() + 30_000)]) {
      const r = await b.porte({ action: 'ramener', depuis });
      expect(r.status, `${depuis} ${r.texte}`).toBe(200);
      expect(r.json).toEqual({ ok: true, ramenees: 0, dejaLa: 0 });
    }
    const cle = `media/${crypto.randomUUID()}`;
    for (const suite of [`corbeille/${cle}`, `corbeille/${cle}~t`]) {
      const r = await b.porte({ action: 'ramener', depuis: iso(Date.now() - 1_000), suite });
      expect(r.status, `a photo's or a vignette's bin key is a mark: ${r.texte}`).toBe(200);
      expect(r.json).toEqual({ ok: true, ramenees: 0, dejaLa: 0 });
    }
  }, LIMITE);

  it('no bucket bound: a well-formed call is 503 storage_unbound; a refused key is still 401 and a bad body still 400', async () => {
    const b = await ouvrir({ seau: false });
    for (const corps of [{ action: 'regarder' }, { action: 'ramener', depuis: iso(Date.now() - 1_000) }]) {
      const r = await b.porte(corps);
      expect(r.status, r.texte).toBe(503);
      expect(r.json).toEqual(SANS_SEAU);
    }
    expect((await b.porte({ action: 'regarder' }, { cle: null })).status).toBe(401);
    const mauvais = await b.porte({ action: 'effacer' });
    expect(mauvais.status).toBe(400);
    expect(mauvais.json).toEqual({ ok: false, raison: 'champ_invalide', champ: 'action' });
  }, LIMITE);
});
