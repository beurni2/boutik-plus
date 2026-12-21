import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';
import { handleAudioEffacement } from '../worker/index.js';
import type { R2BucketLike, R2ObjectBodyLike } from '../src/media-store.js';

/**
 * ═══ A BUYER'S VOICE NOTE IS ERASED THROUGH A DOOR ONLY A BOUND SERVICE REACHES ═══
 *
 * The founder's rule (2026-12-03): her phone, map pin, landmark and voice note
 * are erased 30 days after the order ends, and Shop+'s own service erases the
 * note by itself, over a private link, with no key to set. `AudioEffacement`
 * is that link: a named entrypoint with no URL, reachable only by a Worker
 * that declares the binding. It erases voice notes and nothing else — the
 * same bucket holds every product photograph, vignette, clip and proof
 * photograph.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd. The caller is a stand-in that only forwards, as
 * Shop+'s Worker will; every outcome is asked of the BUCKET, never only of the
 * answer. The last block alone runs in Node, with an R2-shaped stand-in for
 * the bucket (the way `revoke-route.test.ts` does), because only a stand-in
 * can make a delete fail.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
/** The upload key the public address once answered to: still set on the Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-effacement';
const REVOKE = 'test-media-revoke-effacement-kkk';
const LIMITE = 30_000;

const INCONNUE = 'media/00000000-0000-4000-8000-000000000000';
const EFFACE = (ref: string) => ({ status: 'efface', ref });
const PAS_AUDIO = { error: 'rejected', reason: 'not_audio' };
const MALFORME = { error: 'malformed', param: 'ref' };
const INTROUVABLE = { error: 'not_found' };
const SANS_SEAU = { service: 'media-service', status: 'unavailable', reason: 'storage_unbound' };

/* ------------------------------------------------------------ fixtures -- */

/** Synthetic bytes the audio sniff accepts: the WebM magic, then filler. */
const webmNote = (remplissage = 0x42): Uint8Array => {
  const b = new Uint8Array(68).fill(remplissage);
  b.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return b;
};
/** The same for Ogg (`OggS`). */
const oggNote = (): Uint8Array => {
  const b = new Uint8Array(68).fill(0x51);
  b.set([0x4f, 0x67, 0x67, 0x53], 0);
  return b;
};

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height` (the corbeille.e2e forge). */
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
const mp4Of = (seconds: number): Uint8Array =>
  concat(boxOf('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])), boxOf('moov', mvhdV0(1_000, Math.round(seconds * 1_000))));

/* ------------------------------------------------------------- the rig -- */

/** The bound caller, in Shop+'s place: it holds the binding and only forwards. */
const APPELANT = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.MEDIA_EFFACEMENT.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

/** The bound caller that drops a voice note, in Shop+'s place: a note enters by `AudioDepot` only. */
const DEPOSANT = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_DEPOT.fetch(new Request('https://media' + u.pathname + u.search, { method: 'POST', body: await request.arrayBuffer() }));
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

/** The bound caller that drops a rider's proof photograph, in Séra's service's place: it enters by `PreuveCoursier`. */
const COURSIER = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + u.pathname, { method: 'POST', body: await request.arrayBuffer() }));
  },
};`;

/** A reader bound to `AudioRead` — the shape Séra's and offer-service's use. */
const LECTEUR = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_AUDIO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers }));
  },
};`;

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Reponse { status: number; json: unknown; texte: string }
const lire = async (res: Response): Promise<Reponse> => {
  const texte = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(texte);
  } catch {
    json = null;
  }
  return { status: res.status, json, texte };
};

/** The media Worker (with its bucket unless `seau: false`), the bound caller and the reader, on a fresh disk. */
async function ouvrir(options: { seau?: boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'effacement-'));
  dirs.push(d);
  const mf = new Miniflare({
    r2Persist: d,
    cachePersist: join(d, 'cache'),
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        ...(options.seau === false ? {} : { r2Buckets: { BUCKET: 'effacement-bucket' } }),
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE },
      },
      {
        name: 'appelant',
        modules: [{ type: 'ESModule', path: 'appelant.mjs', contents: APPELANT }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_EFFACEMENT: { name: 'media-service', entrypoint: 'AudioEffacement' } },
      },
      {
        name: 'deposant',
        modules: [{ type: 'ESModule', path: 'deposant.mjs', contents: DEPOSANT }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_DEPOT: { name: 'media-service', entrypoint: 'AudioDepot' } },
      },
      {
        name: 'lecteur',
        modules: [{ type: 'ESModule', path: 'lecteur.mjs', contents: LECTEUR }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_AUDIO: { name: 'media-service', entrypoint: 'AudioRead' } },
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

  /** The media Worker's PUBLIC fetch — the web's only way in. */
  const publique = async (method: string, path: string, o: { headers?: Record<string, string>; body?: BodyInit } = {}): Promise<Reponse> =>
    lire((await mf.dispatchFetch(`http://media${path}`, { method, headers: o.headers ?? {}, ...(o.body !== undefined ? { body: o.body as never } : {}) })) as unknown as Response);
  /** A proof photograph enters by the rider's door: the public address takes no upload (PORTE-PUBLIQUE-FERMEE). */
  const deposerPreuve = async (bytes: Uint8Array): Promise<Reponse> => {
    const r = await lire((await (await mf.getWorker('coursier')).fetch('http://coursier/media', { method: 'POST', body: bytes } as never)) as unknown as Response);
    expect(r.status, r.texte).toBe(201);
    return r;
  };
  /** A photograph, a clip or a vignette enters by the private photo door (PHOTO-PORTE-2). */
  const deposerPrive = async (path: string, bytes: Uint8Array, headers: Record<string, string> = {}): Promise<Reponse> => {
    const r = await lire((await (await mf.getWorker('photographe')).fetch(`http://photographe${path}`, { method: 'POST', headers, body: bytes } as never)) as unknown as Response);
    expect(r.status, r.texte).toBe(201);
    return r;
  };
  /** A voice note enters by the private door only. */
  const note = async (octets: Uint8Array): Promise<string> => {
    const r = await lire((await (await mf.getWorker('deposant')).fetch('http://deposant/media/audio', { method: 'POST', body: octets } as never)) as unknown as Response);
    expect(r.status, r.texte).toBe(201);
    return (r.json as { ref: string }).ref;
  };
  /** The bound caller asks to erase. `brut` sends that exact body; `chemin` defaults to the convention Shop+ uses. */
  const effacer = async (corps: unknown, o: { methode?: string; brut?: string; chemin?: string } = {}): Promise<Reponse> => {
    const methode = o.methode ?? 'POST';
    const sansCorps = methode === 'GET' || methode === 'HEAD';
    const res = await (await mf.getWorker('appelant')).fetch(`http://appelant${o.chemin ?? '/audio/efface'}`, {
      method: methode,
      headers: { 'Content-Type': 'application/json' },
      ...(sansCorps ? {} : { body: o.brut ?? JSON.stringify(corps) }),
    } as never);
    return lire(res as unknown as Response);
  };
  const ecouter = async (ref: string): Promise<Reponse> =>
    lire((await (await mf.getWorker('lecteur')).fetch(`http://lecteur/${ref}`)) as unknown as Response);
  const seau = () => mf.getR2Bucket('BUCKET');
  const octetsDe = async (key: string): Promise<Uint8Array | null> => {
    const o = await (await seau()).get(key);
    return o === null ? null : new Uint8Array(await o.arrayBuffer());
  };
  /** ASK THE BUCKET: every key it holds, with its bytes, in key order. */
  const instantane = async (): Promise<{ key: string; octets: Uint8Array | null }[]> => {
    const cles: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list({ ...(cursor !== undefined ? { cursor } : {}) });
      cles.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    cles.sort();
    return Promise.all(cles.map(async (key) => ({ key, octets: await octetsDe(key) })));
  };
  return { mf, publique, deposerPreuve, deposerPrive, note, effacer, ecouter, seau, octetsDe, instantane };
}

let lie: Awaited<ReturnType<typeof ouvrir>> | undefined;
let sansSeau: Awaited<ReturnType<typeof ouvrir>> | undefined;
const banc = async () => (lie ??= await ouvrir());
const bancSansSeau = async () => (sansSeau ??= await ouvrir({ seau: false }));

/* ------------------------------------------------------------ the walk -- */

describe('V1 — the bound caller erases a voice note: the bucket no longer holds it', () => {
  it('a note uploaded through the real door is erased; AudioRead then answers as for an unknown ref; the note beside it stays', async () => {
    const b = await banc();
    const elle = webmNote(0x42);
    const voisine = webmNote(0x43);
    const ref = await b.note(elle);
    const autre = await b.note(voisine);
    expect((await (await b.seau()).head(ref))?.httpMetadata?.contentType, 'ASK THE BUCKET: the note is stored').toBe('audio/webm');
    expect((await b.ecouter(ref)).status, 'control: AudioRead plays it before').toBe(200);
    const inconnue = await b.ecouter(INCONNUE);

    const res = await b.effacer({ ref });
    expect(res.status, res.texte).toBe(200);
    expect(res.json).toEqual(EFFACE(ref));

    expect(await (await b.seau()).head(ref), 'ASK THE BUCKET: the note is gone').toBeNull();
    expect((await b.instantane()).map((o) => o.key), 'ASK THE BUCKET: no key left for it').not.toContain(ref);
    const apres = await b.ecouter(ref);
    expect({ status: apres.status, json: apres.json }, 'AudioRead: the same answer as a ref that names nothing').toEqual({
      status: inconnue.status,
      json: inconnue.json,
    });
    expect(inconnue).toMatchObject({ status: 404, json: INTROUVABLE });
    expect(await b.octetsDe(autre), 'ASK THE BUCKET: only the ref asked for was erased').toEqual(voisine);
  }, LIMITE);

  it('an Ogg note and an MP4 note go the same way', async () => {
    const b = await banc();
    for (const [octets, type] of [[oggNote(), 'audio/ogg'], [mp4Of(3), 'audio/mp4']] as const) {
      const ref = await b.note(octets);
      expect((await (await b.seau()).head(ref))?.httpMetadata?.contentType, type).toBe(type);
      const res = await b.effacer({ ref });
      expect(res.status, `${type} ${res.texte}`).toBe(200);
      expect(res.json).toEqual(EFFACE(ref));
      expect(await (await b.seau()).head(ref), `ASK THE BUCKET: the ${type} note is gone`).toBeNull();
    }
  }, LIMITE);
});

describe('V2 — erasing is idempotent, and existence never enters the answer', () => {
  it('the same ref again: the same 200; a ref never minted: the same 200', async () => {
    const b = await banc();
    const ref = await b.note(webmNote(0x44));
    const premier = await b.effacer({ ref });
    const second = await b.effacer({ ref });
    expect(premier).toMatchObject({ status: 200, json: EFFACE(ref) });
    expect(second).toMatchObject({ status: 200, json: EFFACE(ref) });
    expect(second.texte, 'byte for byte the first answer').toBe(premier.texte);

    const jamais = await b.effacer({ ref: INCONNUE });
    expect(jamais).toMatchObject({ status: 200, json: EFFACE(INCONNUE) });
    expect(await (await b.seau()).head(ref)).toBeNull();
    expect(await (await b.seau()).head(INCONNUE)).toBeNull();
  }, LIMITE);
});

describe('V3 — only voice notes: everything else is refused by name and kept, byte for byte', () => {
  it('a photograph, its vignette, a proof photograph and a clip are refused; the same clip bytes stored as a note are erased', async () => {
    const b = await banc();
    const photoOctets = jpeg(1280, 1280, 2_000, 0x23);
    const photo = (await b.deposerPrive('/media', photoOctets)).json as { ref: string; thumbToken: string };
    const vignetteOctets = jpeg(320, 320, 1_500, 0x63);
    await b.deposerPrive(`/media/thumb?for=${encodeURIComponent(photo.ref)}`, vignetteOctets, { 'X-Thumb-Token': photo.thumbToken });
    const preuveOctets = jpeg(1280, 960, 2_400, 0x2f);
    const preuve = ((await b.deposerPreuve(preuveOctets)).json as { ref: string }).ref;
    const clipOctets = mp4Of(3);
    const clip = ((await b.deposerPrive('/media/video', clipOctets)).json as { ref: string }).ref;
    const s = await b.seau();
    expect((await s.head(photo.ref))?.httpMetadata?.contentType).toBe('image/jpeg');
    expect((await s.head(`${photo.ref}~t`))?.httpMetadata?.contentType).toBe('image/jpeg');
    expect((await s.head(preuve))?.httpMetadata?.contentType).toBe('image/jpeg');
    expect((await s.head(clip))?.httpMetadata?.contentType).toBe('video/mp4');
    const avant = await b.instantane();

    for (const ref of [photo.ref, preuve, clip]) {
      const res = await b.effacer({ ref });
      expect(res.status, `${ref} ${res.texte}`).toBe(409);
      expect(res.json, ref).toEqual(PAS_AUDIO);
    }
    const vignette = await b.effacer({ ref: `${photo.ref}~t` });
    expect(vignette.status, 'a vignette cannot even be named').toBe(400);
    expect(vignette.json).toEqual(MALFORME);

    expect(await b.instantane(), 'ASK THE BUCKET: every key and every byte as before').toEqual(avant);
    expect(await b.octetsDe(photo.ref)).toEqual(photoOctets);
    expect(await b.octetsDe(`${photo.ref}~t`)).toEqual(vignetteOctets);
    expect(await b.octetsDe(preuve)).toEqual(preuveOctets);
    expect(await b.octetsDe(clip)).toEqual(clipOctets);

    // The decision follows the STORED type, not the bytes: the clip's own bytes, stored as a note, go.
    const commeNote = await b.note(clipOctets);
    expect((await s.head(commeNote))?.httpMetadata?.contentType).toBe('audio/mp4');
    expect(await b.effacer({ ref: commeNote })).toMatchObject({ status: 200, json: EFFACE(commeNote) });
    expect(await s.head(commeNote)).toBeNull();
    expect(await b.octetsDe(clip), 'the clip stays').toEqual(clipOctets);
  }, LIMITE);
});

/** Every shape that is not exactly an opaque minted ref (`media/<uuid v4>`), built around a real one. */
const malformes = (ref: string): readonly [string, { brut: string } | Record<string, unknown>][] => [
  ['not JSON', { brut: '{pas du json' }],
  ['an empty body', { brut: '' }],
  ['null', { brut: 'null' }],
  ['an array', { brut: JSON.stringify([ref]) }],
  ['no ref', {}],
  ['refs instead of ref', { refs: [ref] }],
  ['a number', { ref: 42 }],
  ['null ref', { ref: null }],
  ['not a uuid', { ref: 'media/pas-une-cle' }],
  ['a traversal', { ref: '../secrets' }],
  ['a traversal through a real ref', { ref: `${ref}/../${ref}` }],
  ['its vignette slot', { ref: `${ref}~t` }],
  ['its bin copy', { ref: `corbeille/${ref}` }],
  ['upper case', { ref: ref.toUpperCase() }],
  ['a leading space', { ref: ` ${ref}` }],
  ['the bare uuid', { ref: ref.slice('media/'.length) }],
];

describe('V4 — a malformed ref is refused before any storage is touched', () => {
  it('each shape: 400 naming ref, and the bucket is untouched, key for key and byte for byte', async () => {
    const b = await banc();
    const ref = await b.note(webmNote(0x45));
    const avant = await b.instantane();
    for (const [dit, corps] of malformes(ref)) {
      const res = 'brut' in corps ? await b.effacer(null, { brut: corps.brut as string }) : await b.effacer(corps);
      expect(res.status, `${dit} ${res.texte}`).toBe(400);
      expect(res.json, dit).toEqual(MALFORME);
    }
    expect(await b.instantane(), 'ASK THE BUCKET: nothing moved').toEqual(avant);
  }, LIMITE);

  it('with no bucket bound the same shapes are still 400, never 503: the shape is checked before storage is consulted', async () => {
    const b = await bancSansSeau();
    for (const [dit, corps] of malformes('media/5eed0000-0000-4000-8000-0000000000e4')) {
      const res = 'brut' in corps ? await b.effacer(null, { brut: corps.brut as string }) : await b.effacer(corps);
      expect(res.status, `${dit} ${res.texte}`).toBe(400);
      expect(res.json, dit).toEqual(MALFORME);
    }
  }, LIMITE);
});

describe('V5 — the public door cannot erase a voice note', () => {
  it('every path and method tried, with no key and with the old upload key: the note stays in the bucket, byte for byte', async () => {
    const b = await banc();
    const elle = webmNote(0x46);
    const ref = await b.note(elle);
    const avant = await b.instantane();
    const corps = JSON.stringify({ ref });
    const chemins = ['/audio/efface', '/media/audio/efface', '/efface', '/media/efface', '/AudioEffacement', `/${ref}`, '/media/audio', '/media/revoke'];
    const vus: string[] = [];
    for (const chemin of chemins) {
      for (const methode of ['POST', 'PUT', 'DELETE', 'PATCH']) {
        for (const [qui, cle] of [['no key', null], ['the old upload key', ANCIENNE_CLE]] as const) {
          const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(cle !== null ? { 'X-Write-Key': cle } : {}) };
          const res = await b.publique(methode, chemin, { headers, body: corps });
          vus.push(`${methode} ${chemin} ${qui} → ${res.status}`);
          expect((res.json as { status?: unknown } | null)?.status, `${methode} ${chemin} ${qui}`).not.toBe('efface');
        }
      }
    }
    expect(vus.filter((v) => / → 2\d\d$/.test(v)), 'no public call answered a success').toEqual([]);
    expect(await b.octetsDe(ref), 'ASK THE BUCKET: her note is still there').toEqual(elle);
    expect(await b.instantane(), 'ASK THE BUCKET: nothing moved').toEqual(avant);
  }, LIMITE);
});

describe('V6 — no bucket bound: said, never claimed', () => {
  it('a well-formed ref answers 503 storage_unbound, never efface', async () => {
    const b = await bancSansSeau();
    for (const ref of [INCONNUE, 'media/5eed0000-0000-4000-8000-0000000000e6']) {
      const res = await b.effacer({ ref });
      expect(res.status, res.texte).toBe(503);
      expect(res.json).toEqual(SANS_SEAU);
    }
  }, LIMITE);
});

describe('V7 — only POST erases', () => {
  it('PUT, DELETE and PATCH carrying the ref, a GET and a HEAD: AudioRead’s wrong-method 404, and the note stays', async () => {
    const b = await banc();
    const elle = webmNote(0x47);
    const ref = await b.note(elle);
    for (const methode of ['PUT', 'DELETE', 'PATCH']) {
      const res = await b.effacer({ ref }, { methode });
      expect(res.status, `${methode} ${res.texte}`).toBe(404);
      expect(res.json, methode).toEqual(INTROUVABLE);
    }
    expect(await b.effacer(null, { methode: 'GET' })).toMatchObject({ status: 404, json: INTROUVABLE });
    expect((await b.effacer(null, { methode: 'HEAD' })).status).toBe(404);
    expect(await b.octetsDe(ref), 'ASK THE BUCKET: her note is still there').toEqual(elle);
  }, LIMITE);
});

describe('V4 — the shape gate comes before the bucket is asked anything at all', () => {
  it('each malformed shape: 400 naming ref, and the bucket heard not one call (no read, no head, no list, no write, no delete)', async () => {
    const appels: string[] = [];
    // An R2-shaped stand-in that only records: any call before the gate shows here.
    const bucket = {
      put: async (key: string) => { appels.push(`put ${key}`); },
      get: async (key: string) => { appels.push(`get ${key}`); return null; },
      head: async (key: string) => { appels.push(`head ${key}`); return null; },
      delete: async (key: string | string[]) => { appels.push(`delete ${String(key)}`); },
      list: async () => { appels.push('list'); return { objects: [], truncated: false }; },
    } as unknown as R2BucketLike;
    for (const [dit, corps] of malformes('media/5eed0000-0000-4000-8000-0000000000e4')) {
      const demande = new Request('https://media/audio/efface', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'brut' in corps ? (corps.brut as string) : JSON.stringify(corps),
      });
      const res = await handleAudioEffacement(demande, { BUCKET: bucket });
      expect(res.status, dit).toBe(400);
      expect(await res.json(), dit).toEqual(MALFORME);
    }
    expect(appels, 'the bucket was never asked').toEqual([]);
  });
});

describe('V8 — a delete the bucket refuses reaches the caller as a failure', () => {
  it('the delete throws: the call fails, never a 200 efface; the delete was really asked for', async () => {
    const ref = 'media/5eed0000-0000-4000-8000-0000000000e8';
    const elle = webmNote(0x48);
    const objets = new Map<string, { octets: Uint8Array; type: string }>([[ref, { octets: elle, type: 'audio/webm' }]]);
    const appels: string[] = [];
    // An R2-shaped stand-in for the bucket only: it serves what it holds and refuses every delete.
    const bucket: R2BucketLike = {
      put: async (key, value, options) => {
        objets.set(key, { octets: value, type: options?.httpMetadata?.contentType ?? 'application/octet-stream' });
      },
      get: async (key): Promise<R2ObjectBodyLike | null> => {
        appels.push(`get ${key}`);
        const o = objets.get(key);
        if (o === undefined) return null;
        return {
          body: new ReadableStream({ start(c) { c.enqueue(o.octets); c.close(); } }),
          httpMetadata: { contentType: o.type },
          size: o.octets.length,
        };
      },
      delete: async (key) => {
        appels.push(`delete ${String(key)}`);
        throw new Error('suppression refusée');
      },
      list: async () => ({ objects: [], truncated: false }),
    };
    const demande = new Request('https://media/audio/efface', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref }),
    });

    await expect(handleAudioEffacement(demande, { BUCKET: bucket })).rejects.toThrow('suppression refusée');
    expect(appels.at(-1), 'the failure came from the delete of that very ref').toBe(`delete ${ref}`);
    expect(objets.get(ref)?.octets).toEqual(elle);
  });
});
