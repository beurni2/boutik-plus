import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ THE PHOTO DOOR AND THE VIGNETTE DOOR REFUSE CAMERA METADATA ANYWHERE IN THE FILE ═══
 *
 * Imaging gate « EXIF stripped ». The phone strips before it sends; both doors
 * ask again, over the WHOLE file, before anything is stored:
 *
 *   JPEG — an APP1 (Exif, XMP) or APP13 (IPTC) wherever a segment can stand:
 *   in the header, between two scans, after the last one; an APP2 « MPF »
 *   block (its secondary pictures carry their own Exif); and any byte after
 *   the end-of-image marker. An APP2 colour profile and a JFIF APP0 are not
 *   metadata.
 *
 *   PNG — an eXIf, tEXt, zTXt or iTXt chunk, and any byte after IEND. Other
 *   chunks (pHYs, sRGB, gAMA) are not metadata.
 *
 * The refusal is the vignette door's existing one, `metadata_present`.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd with its R2 bucket, the vignette through `PhotoDepot`
 * — the only door it enters by (PHOTO-PORTE-2) — from a bound caller that
 * only forwards, as offer-service does, and the photograph through
 * `PreuveCoursier`, as Séra's service forwards it: the public address takes
 * no upload (PORTE-PUBLIQUE-FERMEE), and both doors hand the photograph to
 * the one upload handler, which marks no rider photograph provisional. Every
 * outcome is asked of the BUCKET. Every segment and chunk is built by hand
 * from the published layouts; the GPS blocks hold zeros, never a real
 * position.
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
const seg = (marker: number, payload: readonly number[]): number[] => [0xff, marker, ...u16(payload.length + 2), ...payload];

/** Exif as a phone writes it: TIFF header, IFD0 with a GPSInfo pointer, a GPS IFD of zeros. */
function exifAvecGps(): number[] {
  const entree = (tag: number, type: number, count: number, valeur: readonly number[]): number[] => [...u16(tag), ...u16(type), ...u32(count), ...valeur];
  const zeros3 = [...u32(0), ...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(1)];
  const tiff = [
    ...ascii('MM'), ...u16(0x2a), ...u32(8),
    ...u16(2),
    ...entree(0x010f, 2, 5, u32(38)),
    ...entree(0x8825, 4, 1, u32(44)),
    ...u32(0),
    ...ascii('TEST'), 0x00, 0x00,
    ...u16(4),
    ...entree(0x0001, 2, 2, [...ascii('N'), 0, 0, 0]),
    ...entree(0x0002, 5, 3, u32(98)),
    ...entree(0x0003, 2, 2, [...ascii('E'), 0, 0, 0]),
    ...entree(0x0004, 5, 3, u32(122)),
    ...u32(0),
    ...zeros3,
    ...zeros3,
  ];
  return [...ascii('Exif'), 0x00, 0x00, ...tiff];
}
const APP1_EXIF = seg(0xe1, exifAvecGps());
const APP1_XMP = seg(0xe1, [
  ...ascii('http://ns.adobe.com/xap/1.0/'), 0x00,
  ...ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="0,0.0N"/></rdf:RDF></x:xmpmeta>'),
]);
const APP13_IPTC = (() => {
  const iptc = [0x1c, 0x02, 0x78, ...u16(4), ...ascii('test')];
  return seg(0xed, [...ascii('Photoshop 3.0'), 0x00, ...ascii('8BIM'), ...u16(0x0404), 0x00, 0x00, ...u32(iptc.length), ...iptc, 0x00]);
})();
/** An MPF index (CIPA DC-007): « MPF\0 », a TIFF header, an MP index IFD with a version entry. */
const APP2_MPF = seg(0xe2, [...ascii('MPF'), 0x00, ...ascii('MM'), ...u16(0x2a), ...u32(8), ...u16(1), ...u16(0xb000), ...u16(7), ...u32(4), ...ascii('0100'), ...u32(0)]);
/** An ICC colour profile chunk: not metadata. */
const APP2_ICC = seg(0xe2, [...ascii('ICC_PROFILE'), 0x00, 0x01, 0x01, ...Array.from({ length: 40 }, () => 0x00)]);
const APP0_JFIF = seg(0xe0, [...ascii('JFIF'), 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
const DQT = seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]);
const sof = (w: number, h: number): number[] => seg(0xc0, [8, ...u16(h), ...u16(w), 1, 1, 0x11, 0]);
const DHT = seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]);
const SOS = seg(0xda, [1, 1, 0, 0, 63, 0]);
const EOI = [0xff, 0xd9];

/**
 * SOI · [avant] · DQT · SOF · DHT · SOS · scan · { [entre] · DHT · SOS · scan }… · [fin] · EOI · [apres].
 * A scan's bytes carry a stuffed FF 00 and a restart marker, as encoders write them.
 */
function jpeg(o: { taille: number; avant?: number[][]; entre?: number[][][]; fin?: number[][]; apres?: number[]; longueur?: number; remplissage?: number }): Uint8Array {
  const scan = (): number[] => {
    const n = o.longueur ?? 600;
    const b = Array.from({ length: n }, () => o.remplissage ?? 0x12);
    b.splice(Math.floor(n / 3), 0, 0xff, 0x00);
    b.splice(Math.floor((2 * n) / 3), 0, 0xff, 0xd0);
    return b;
  };
  return new Uint8Array([
    0xff, 0xd8,
    ...(o.avant ?? []).flat(),
    ...DQT, ...sof(o.taille, o.taille), ...DHT, ...SOS, ...scan(),
    ...(o.entre ?? []).flatMap((segs) => [...segs.flat(), ...DHT, ...SOS, ...scan()]),
    ...(o.fin ?? []).flat(),
    ...EOI,
    ...(o.apres ?? []),
  ]);
}
const photoJpeg = (o: Omit<Parameters<typeof jpeg>[0], 'taille'> = {}): Uint8Array => jpeg({ taille: 1280, longueur: 1_500, ...o });
const vignetteJpeg = (o: Omit<Parameters<typeof jpeg>[0], 'taille'> = {}): Uint8Array => jpeg({ taille: 320, longueur: 900, ...o });

/* ------------------------------------------------------------- PNG forge -- */

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function chunk(type: string, data: readonly number[]): number[] {
  const corps = new Uint8Array([...ascii(type), ...data]);
  return [...u32(data.length), ...corps, ...u32(crc32(corps))];
}
const ihdr = (taille: number): number[] => chunk('IHDR', [...u32(taille), ...u32(taille), 8, 2, 0, 0, 0]);
const IDAT = chunk('IDAT', [0x78, 0x9c, ...Array.from({ length: 200 }, () => 0x33), 0x00, 0x00, 0x00, 0x01]);
const IEND = chunk('IEND', []);
function png(taille: number, o: { avant?: number[][]; apres?: number[] } = {}): Uint8Array {
  return new Uint8Array([...SIG, ...ihdr(taille), ...(o.avant ?? []).flat(), ...IDAT, ...IEND, ...(o.apres ?? [])]);
}
const EXIF_CHUNK = chunk('eXIf', exifAvecGps().slice(6));
const TEXT_CHUNK = chunk('tEXt', [...ascii('Comment'), 0x00, ...ascii('GPSLatitude 0,0.0N')]);
const ZTXT_CHUNK = chunk('zTXt', [...ascii('Comment'), 0x00, 0x00, 0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]);
const ITXT_CHUNK = chunk('iTXt', [...ascii('XML:com.adobe.xmp'), 0x00, 0x00, 0x00, 0x00, 0x00, ...ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>')]);
const PHYS = chunk('pHYs', [...u32(2835), ...u32(2835), 1]);
const SRGB = chunk('sRGB', [0]);
const GAMA = chunk('gAMA', u32(45455));
/** A PNG the vignette door reads as 320 × 320 (signature + IHDR, no IEND) — the existing control. */
function png320(): Uint8Array {
  const b = new Uint8Array(64);
  b.set(SIG, 0);
  b.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, ...u32(320), ...u32(320)], 8);
  return b;
}

/* --------------------------------------------------------- the real doors -- */

let mf!: Miniflare;
let dir = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metadonnees-partout-'));
  mf = new Miniflare({
    r2Persist: dir,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'metadonnees-partout-bucket' },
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
const cles = async (): Promise<string[]> => (await (await mf.getR2Bucket('BUCKET')).list()).objects.map((o) => o.key).sort();

/** A photograph through the rider's private door: the bound caller forwards it, no key. */
const envoyerPhoto = async (octets: Uint8Array): Promise<Response> =>
  (await mf.getWorker('relais-coursier')).fetch('http://relais-coursier/media', { method: 'POST', body: octets } as never) as unknown as Promise<Response>;
/** A vignette through the private door: the bound caller forwards it with the photograph's token, no key. */
const envoyerVignette = async (ref: string, jeton: string, octets: Uint8Array): Promise<Response> =>
  (await mf.getWorker('relais')).fetch(`http://relais/media/thumb?for=${encodeURIComponent(ref)}`, {
    method: 'POST',
    headers: { 'X-Thumb-Token': jeton },
    body: octets,
  } as never) as unknown as Promise<Response>;

let suivante = 0x20;
/** A clean photograph through the real door: its ref and its one-time vignette token. */
async function parent(): Promise<{ ref: string; jeton: string }> {
  suivante += 1;
  const res = await envoyerPhoto(photoJpeg({ remplissage: suivante }));
  expect(res.status, await res.clone().text()).toBe(201);
  const corps = (await res.json()) as { ref: string; thumbToken: string };
  return { ref: corps.ref, jeton: corps.thumbToken };
}

async function photoRefusee(octets: Uint8Array, raison: string): Promise<void> {
  const avant = await cles();
  const res = await envoyerPhoto(octets);
  const corps = (await res.json()) as Record<string, unknown>;
  expect({ status: res.status, corps }).toEqual({ status: 400, corps: { error: 'rejected', reason: raison } });
  expect(await cles(), 'ASK THE BUCKET: nothing was written').toEqual(avant);
}
async function photoStockee(octets: Uint8Array): Promise<void> {
  const avant = await cles();
  const res = await envoyerPhoto(octets);
  expect(res.status, await res.clone().text()).toBe(201);
  const { ref } = (await res.json()) as { ref: string };
  expect(await cles(), 'ASK THE BUCKET: one object more, at its ref').toEqual([...avant, ref].sort());
  const lue = await mf.dispatchFetch(`http://media/${ref}`);
  expect(lue.status).toBe(200);
  expect(new Uint8Array(await lue.arrayBuffer()), 'read back byte-identical').toEqual(octets);
}
async function vignetteRefusee(octets: Uint8Array, raison: string): Promise<void> {
  const p = await parent();
  const avant = await cles();
  const res = await envoyerVignette(p.ref, p.jeton, octets);
  const corps = (await res.json()) as Record<string, unknown>;
  expect({ status: res.status, corps }).toEqual({ status: 400, corps: { error: 'rejected', reason: raison } });
  const apres = await cles();
  expect(apres, 'ASK THE BUCKET: nothing was written').toEqual(avant);
  expect(apres, 'ASK THE BUCKET: the vignette slot is still empty').not.toContain(`${p.ref}~t`);
}
async function vignetteStockee(octets: Uint8Array): Promise<void> {
  const p = await parent();
  const avant = await cles();
  const res = await envoyerVignette(p.ref, p.jeton, octets);
  expect(res.status, await res.clone().text()).toBe(201);
  expect(await cles(), 'ASK THE BUCKET: the vignette is stored at its slot').toEqual([...avant, `${p.ref}~t`].sort());
  const lue = await mf.dispatchFetch(`http://media/${p.ref}?v=thumb`);
  expect(lue.status).toBe(200);
  expect(new Uint8Array(await lue.arrayBuffer()), 'read back byte-identical').toEqual(octets);
}

/* ------------------------------------------------------------- the walks -- */

const SECONDE_IMAGE = [...vignetteJpeg({ avant: [APP1_EXIF], longueur: 200 })];

describe('the photo door: camera metadata anywhere in the file is refused, nothing stored', () => {
  const REFUSEES: Array<[string, Uint8Array]> = [
    ['an APP1 Exif with a GPS block in the header', photoJpeg({ avant: [APP1_EXIF] })],
    ['an APP1 XMP in the header', photoJpeg({ avant: [APP0_JFIF, APP1_XMP] })],
    ['an APP13 IPTC in the header', photoJpeg({ avant: [APP13_IPTC] })],
    ['an APP1 Exif between two scans', photoJpeg({ entre: [[APP1_EXIF]] })],
    ['an APP13 IPTC after the last scan', photoJpeg({ entre: [[]], fin: [APP13_IPTC] })],
    ['an APP2 MPF block in the header', photoJpeg({ avant: [APP2_MPF] })],
    ['a second picture with its own Exif after the end-of-image marker', photoJpeg({ apres: SECONDE_IMAGE })],
    ['plain bytes after the end-of-image marker', photoJpeg({ apres: [...ascii('SEFHtrailer'), 0x00, 0x01] })],
    ['a PNG with an eXIf chunk', png(1280, { avant: [EXIF_CHUNK] })],
    ['a PNG with a tEXt chunk', png(1280, { avant: [TEXT_CHUNK] })],
    ['a PNG with a zTXt chunk', png(1280, { avant: [ZTXT_CHUNK] })],
    ['a PNG with an iTXt XMP chunk', png(1280, { avant: [ITXT_CHUNK] })],
    ['a PNG with bytes after IEND', png(1280, { apres: TEXT_CHUNK })],
  ];
  for (const [quoi, octets] of REFUSEES) {
    it(`refused as metadata_present: ${quoi}`, async () => {
      await photoRefusee(octets, 'metadata_present');
    });
  }

  const PROPRES: Array<[string, Uint8Array]> = [
    ['a baseline JPEG', photoJpeg({ remplissage: 0x41 })],
    ['a JPEG with a JFIF APP0', photoJpeg({ avant: [APP0_JFIF], remplissage: 0x42 })],
    ['a JPEG with an APP2 colour profile', photoJpeg({ avant: [APP0_JFIF, APP2_ICC], remplissage: 0x43 })],
    ['a JPEG of three scans', photoJpeg({ entre: [[], []], remplissage: 0x44 })],
    ['a PNG with IHDR, IDAT and IEND', png(1280)],
    ['a PNG with pHYs, sRGB and gAMA', png(1024, { avant: [PHYS, SRGB, GAMA] })],
  ];
  for (const [quoi, octets] of PROPRES) {
    it(`stored, byte-identical: ${quoi}`, async () => {
      await photoStockee(octets);
    });
  }
});

describe('the vignette door: the same rule over the whole file', () => {
  const REFUSEES: Array<[string, Uint8Array]> = [
    ['an APP1 Exif between two scans', vignetteJpeg({ entre: [[APP1_EXIF]] })],
    ['an APP13 IPTC after the last scan', vignetteJpeg({ fin: [APP13_IPTC] })],
    ['an APP2 MPF block in the header', vignetteJpeg({ avant: [APP2_MPF] })],
    ['bytes after the end-of-image marker', vignetteJpeg({ apres: [...ascii('trailer')] })],
    ['a PNG with an eXIf chunk', png(320, { avant: [EXIF_CHUNK] })],
    ['a PNG with a tEXt chunk', png(320, { avant: [TEXT_CHUNK] })],
    ['a PNG with bytes after IEND', png(320, { apres: [0x00, 0x01, 0x02] })],
  ];
  for (const [quoi, octets] of REFUSEES) {
    it(`refused as metadata_present: ${quoi}`, async () => {
      await vignetteRefusee(octets, 'metadata_present');
    });
  }

  const PROPRES: Array<[string, Uint8Array]> = [
    ['a JPEG of two scans', vignetteJpeg({ entre: [[]], remplissage: 0x51 })],
    ['a JPEG with an APP2 colour profile', vignetteJpeg({ avant: [APP2_ICC], remplissage: 0x52 })],
    ['a PNG with IHDR, IDAT and IEND', png(320)],
    ['the signature-and-IHDR PNG the vignette suite already stores', png320()],
  ];
  for (const [quoi, octets] of PROPRES) {
    it(`stored, byte-identical: ${quoi}`, async () => {
      await vignetteStockee(octets);
    });
  }
});
