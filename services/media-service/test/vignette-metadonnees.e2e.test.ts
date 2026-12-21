import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ THE VIGNETTE DOOR REFUSES A PICTURE THAT STILL CARRIES CAMERA METADATA ═══
 *
 * Every buyer tile and every row of the founder's board loads a product's
 * vignette, so the vignette door holds the imaging gate « EXIF stripped »
 * itself: a JPEG whose header segments carry an APP1 (Exif, where a phone
 * writes its GPS, or XMP) or an APP13 (IPTC) is refused as
 * `metadata_present`, before anything is stored. The walk over the header is
 * bounded, and a header that cannot be walked is refused as
 * `unsupported_type`, never accepted.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd with its R2 bucket, the vignette through `PhotoDepot`
 * — the only door it enters by (PHOTO-PORTE-2) — from a bound caller that
 * only forwards, as offer-service does, and the photograph it hangs on
 * through `PreuveCoursier`, as Séra's service forwards it: the public address
 * takes no upload (PORTE-PUBLIQUE-FERMEE), and that door marks nothing
 * provisional, so the bucket holds only what each step stored. The outcome is
 * asked of the BUCKET, never taken from the answer. The controls matter as much: the same
 * vignette without its metadata segment, one carrying only a JFIF APP0, and a
 * PNG are stored and read back byte-identical.
 *
 * Every segment here is built by hand from the published layouts. The GPS
 * block holds zeros, never a real position.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const COMPAT = ((): string => {
  const toml = readFileSync(fileURLToPath(new URL('../wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
/** A bound caller that forwards every request to `binding`: offer-service to `PhotoDepot`, Séra's service to `PreuveCoursier`. */
const relais = (binding: string): string => `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.${binding}.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

/* ------------------------------------------------------------ JPEG forge -- */

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0xff);
const u16 = (v: number): number[] => [(v >>> 8) & 0xff, v & 0xff];
const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
/** One header segment: FF, marker, its 2-byte length (which counts itself), payload. */
const seg = (marker: number, payload: readonly number[]): number[] => [0xff, marker, ...u16(payload.length + 2), ...payload];

/** Exif as a phone writes it: a big-endian TIFF header, IFD0 (Make, GPSInfo
 *  pointer), then the GPS IFD (latitude, longitude, both refs) — all zeros. */
function exifAvecGps(): number[] {
  const entree = (tag: number, type: number, count: number, valeur: readonly number[]): number[] => [...u16(tag), ...u16(type), ...u32(count), ...valeur];
  const ASCII = 2;
  const LONG = 4;
  const RATIONAL = 5;
  const zeros3 = [...u32(0), ...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(1)];
  // offsets from the TIFF header: IFD0 at 8 (2 entries → 30 bytes), "TEST\0" at 38,
  // GPS IFD at 44 (4 entries → 54 bytes), latitude at 98, longitude at 122.
  const tiff = [
    ...ascii('MM'), ...u16(0x2a), ...u32(8),
    ...u16(2),
    ...entree(0x010f, ASCII, 5, u32(38)),
    ...entree(0x8825, LONG, 1, u32(44)),
    ...u32(0),
    ...ascii('TEST'), 0x00, 0x00,
    ...u16(4),
    ...entree(0x0001, ASCII, 2, [...ascii('N'), 0, 0, 0]),
    ...entree(0x0002, RATIONAL, 3, u32(98)),
    ...entree(0x0003, ASCII, 2, [...ascii('E'), 0, 0, 0]),
    ...entree(0x0004, RATIONAL, 3, u32(122)),
    ...u32(0),
    ...zeros3,
    ...zeros3,
  ];
  return [...ascii('Exif'), 0x00, 0x00, ...tiff];
}
const APP1_EXIF = seg(0xe1, exifAvecGps());
const APP1_XMP = seg(0xe1, [
  ...ascii('http://ns.adobe.com/xap/1.0/'), 0x00,
  ...ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="0,0.0N" exif:GPSLongitude="0,0.0E"/></rdf:RDF></x:xmpmeta>'),
]);
/** IPTC inside Photoshop's resource block: 8BIM 0x0404, empty name, one caption record. */
const APP13_IPTC = (() => {
  const iptc = [0x1c, 0x02, 0x78, ...u16(4), ...ascii('test')];
  return seg(0xed, [...ascii('Photoshop 3.0'), 0x00, ...ascii('8BIM'), ...u16(0x0404), 0x00, 0x00, ...u32(iptc.length), ...iptc, 0x00]);
})();
const APP0_JFIF = seg(0xe0, [...ascii('JFIF'), 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
const DQT = seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]);
const sof = (w: number, h: number): number[] => seg(0xc0, [8, ...u16(h), ...u16(w), 1, 1, 0x11, 0]);
const DHT = seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]);
const SOS = seg(0xda, [1, 1, 0, 0, 63, 0]);

/** A 320 × 320 vignette: SOI · [before] · DQT · SOF · [after] · DHT · SOS · scan · EOI. */
function vignette(o: { avant?: number[][]; apres?: number[][]; remplissage?: number } = {}): Uint8Array {
  const tete = [0xff, 0xd8, ...(o.avant ?? []).flat(), ...DQT, ...sof(320, 320), ...(o.apres ?? []).flat(), ...DHT, ...SOS];
  return new Uint8Array([...tete, ...Array.from({ length: 900 }, () => o.remplissage ?? 0x12), 0xff, 0xd9]);
}
/** The 1280 × 1280 photograph each vignette hangs on. */
const photo = (remplissage: number): Uint8Array =>
  new Uint8Array([0xff, 0xd8, ...DQT, ...sof(1280, 1280), ...DHT, ...SOS, ...Array.from({ length: 1_500 }, () => remplissage), 0xff, 0xd9]);
/** A PNG the door reads as 320 × 320 (signature + IHDR). */
function png320(): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, ...u32(320), ...u32(320)], 8);
  return b;
}

/* --------------------------------------------------------- the real door -- */

let mf!: Miniflare;
let dir = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'vignette-metadonnees-'));
  mf = new Miniflare({
    r2Persist: dir,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'vignette-metadonnees-bucket' },
      },
      {
        name: 'relais',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: relais('MEDIA_PHOTO') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: { name: 'media-service', entrypoint: 'PhotoDepot' } },
      },
      {
        name: 'relais-coursier',
        modules: [{ type: 'ESModule', path: 'relais-coursier.mjs', contents: relais('MEDIA_PREUVE') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
    ],
  });
  await mf.ready;
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

/** ASK THE BUCKET: every key it holds right now. */
const cles = async (): Promise<string[]> => (await (await mf.getR2Bucket('BUCKET')).list()).objects.map((o) => o.key);

let suivante = 0x20;
/** A photograph through the rider's private door: its ref and its one-time vignette token. */
async function photographie(): Promise<{ ref: string; jeton: string }> {
  suivante += 1;
  const res = (await (await mf.getWorker('relais-coursier')).fetch('http://relais-coursier/media', {
    method: 'POST',
    body: photo(suivante),
  } as never)) as unknown as Response;
  expect(res.status, await res.clone().text()).toBe(201);
  const corps = (await res.json()) as { ref: string; thumbToken: string };
  return { ref: corps.ref, jeton: corps.thumbToken };
}
/** A vignette through the private door: the bound caller forwards it with the photograph's token, no key. */
const envoyerVignette = async (ref: string, jeton: string, octets: Uint8Array): Promise<Response> =>
  (await mf.getWorker('relais')).fetch(`http://relais/media/thumb?for=${encodeURIComponent(ref)}`, {
    method: 'POST',
    headers: { 'X-Thumb-Token': jeton },
    body: octets,
  } as never) as unknown as Promise<Response>;

async function refusee(octets: Uint8Array, raison: string): Promise<{ ref: string; jeton: string }> {
  const p = await photographie();
  const avant = await cles();
  const res = await envoyerVignette(p.ref, p.jeton, octets);
  const corps = (await res.json()) as Record<string, unknown>;
  expect({ status: res.status, corps }).toEqual({ status: 400, corps: { error: 'rejected', reason: raison } });
  const apres = await cles();
  expect(apres, 'ASK THE BUCKET: nothing was written').toEqual(avant);
  expect(apres, 'ASK THE BUCKET: the vignette slot is still empty').not.toContain(`${p.ref}~t`);
  return p;
}
async function stockee(p: { ref: string; jeton: string }, octets: Uint8Array): Promise<void> {
  const avant = await cles();
  const res = await envoyerVignette(p.ref, p.jeton, octets);
  expect(res.status, await res.clone().text()).toBe(201);
  expect(await cles(), 'ASK THE BUCKET: the vignette is stored at its slot').toEqual([...avant, `${p.ref}~t`].sort());
  const lue = await mf.dispatchFetch(`http://media/${p.ref}?v=thumb`);
  expect(lue.status).toBe(200);
  expect(new Uint8Array(await lue.arrayBuffer()), 'read back byte-identical').toEqual(octets);
}

describe('the vignette door refuses camera metadata in the header, before anything is stored — asked of the bucket', () => {
  it('APP1 Exif with a GPS block is refused; the same vignette without it is stored on the same slot, byte-identical', async () => {
    const p = await refusee(vignette({ avant: [APP1_EXIF] }), 'metadata_present');
    await stockee(p, vignette());
  });

  const AVEC_METADONNEES: Array<[string, Uint8Array]> = [
    ['APP1 XMP carrying GPS attributes', vignette({ avant: [APP1_XMP] })],
    ['APP13 IPTC alone', vignette({ avant: [APP13_IPTC] })],
    ['APP1 Exif placed after a JFIF APP0 and the frame header', vignette({ avant: [APP0_JFIF], apres: [APP1_EXIF] })],
  ];
  for (const [quoi, octets] of AVEC_METADONNEES) {
    it(`refused as metadata_present, nothing stored: ${quoi}`, async () => {
      await refusee(octets, 'metadata_present');
    });
  }

  /** Headers that cannot be walked. Each still yields a frame size today, so only the walk can refuse them. */
  const ILLISIBLES: Array<[string, Uint8Array]> = [
    ['a stray byte where a marker must stand, before an APP1', vignette({ apres: [[0x00], APP1_EXIF] })],
    ['a segment whose length runs past the end of the file', vignette({ apres: [[0xff, 0xfe, 0xff, 0xf0, 0x41]] })],
    ['a segment whose length is under two', vignette({ apres: [[0xff, 0xfe, 0x00, 0x01]] })],
    // A marker with no length, followed by two bytes that read as one: taken
    // for a segment, it would be stepped over — and whatever it covers with it.
    ['a fill byte where a marker must stand', vignette({ apres: [[0xff, 0xff, 0x00, 0x02]] })],
    ['an end-of-image marker before the scan', vignette({ apres: [[0xff, 0xd9, 0x00, 0x02]] })],
    ['a restart marker before the scan', vignette({ apres: [[0xff, 0xd0, 0x00, 0x02]] })],
    ['a marker with no length whose next bytes would cover an APP1', vignette({ apres: [[0xff, 0x01, ...u16(APP1_EXIF.length + 2)], APP1_EXIF] })],
    ['a header that ends before any scan', new Uint8Array([0xff, 0xd8, ...DQT, ...sof(320, 320), ...DHT])],
  ];
  for (const [quoi, octets] of ILLISIBLES) {
    it(`refused as unsupported_type, nothing stored: ${quoi}`, async () => {
      await refusee(octets, 'unsupported_type');
    });
  }

  it('the body is judged before the ref is looked up: a ref never uploaded, or a wrong token, still answers metadata_present', async () => {
    // Were the check placed after the storage questions, these would answer
    // `no_parent` / `wrong_token`, and the door would tell whoever reaches it
    // whether a ref exists.
    const jamais = `media/${crypto.randomUUID()}`;
    const avant = await cles();
    const sansParent = await envoyerVignette(jamais, 'jeton-quelconque', vignette({ avant: [APP1_EXIF] }));
    expect({ status: sansParent.status, corps: await sansParent.json() }).toEqual({ status: 400, corps: { error: 'rejected', reason: 'metadata_present' } });
    const p = await photographie();
    const avecParent = await cles();
    const mauvaisJeton = await envoyerVignette(p.ref, `${p.jeton}x`, vignette({ avant: [APP13_IPTC] }));
    expect({ status: mauvaisJeton.status, corps: await mauvaisJeton.json() }).toEqual({ status: 400, corps: { error: 'rejected', reason: 'metadata_present' } });
    expect(await cles(), 'ASK THE BUCKET: nothing was written').toEqual(avecParent);
    expect(avecParent, 'ASK THE BUCKET: only the photograph was added').toEqual([...avant, p.ref].sort());
  });

  it('a JFIF APP0 alone is not metadata: stored, byte-identical', async () => {
    await stockee(await photographie(), vignette({ avant: [APP0_JFIF], remplissage: 0x34 }));
  });

  it('a PNG vignette is stored as before, byte-identical', async () => {
    await stockee(await photographie(), png320());
  });
});
