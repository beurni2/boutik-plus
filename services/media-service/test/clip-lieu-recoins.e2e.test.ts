import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ A PRODUCT CLIP THAT SAYS WHERE IT WAS FILMED IS REFUSED, WHICHEVER BOX SAYS IT ═══
 *
 * Founder ruling 2026-11-26: « refuse any clip still carrying a location, with
 * a clear message, never edit the clip ». `video-lieu.test.ts` holds the
 * movie, track and file-level places. This file holds the rest of the boxes a
 * writer may put a place in:
 *
 *   - a FRAGMENT (`moof`) and its track fragment (`traf`), which may carry
 *     their own user data, meta and XMP uuid boxes;
 *   - an XMP `uuid` box inside user data (`udta`), at movie or track level;
 *   - an XMP `xml ` box inside a `meta`.
 *
 * Driven against the REAL bundle on workerd, through `PhotoDepot` — the only
 * door a clip enters by (PHOTO-PORTE-2) — from a bound caller that only
 * forwards, as offer-service does; every outcome is asked of the BUCKET.
 * Every layout is built by hand from the published box layouts; the place is
 * a made-up position.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const COMPAT = ((): string => {
  const toml = readFileSync(fileURLToPath(new URL('../wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
const WRITE = 'test-media-write-clip-recoins';
/** The bound caller: forwards every request to `PhotoDepot`, as offer-service does. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.MEDIA_PHOTO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

/* ----------------------------------------------------- mp4 fixture forge -- */

const enc = (s: string): Uint8Array => new Uint8Array([...s].map((c) => c.charCodeAt(0) & 255));
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const u16 = (v: number): Uint8Array => new Uint8Array([(v >>> 8) & 255, v & 255]);
const u32 = (v: number): Uint8Array => new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const zeros = (n: number): Uint8Array => new Uint8Array(n);
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const rawBox = (type: Uint8Array, ...payload: Uint8Array[]): Uint8Array => {
  const body = concat(...payload);
  return concat(u32(8 + body.length), type, body);
};
const box = (type: string, ...payload: Uint8Array[]): Uint8Array => rawBox(enc(type), ...payload);
const fullBox = (type: string, ...payload: Uint8Array[]): Uint8Array => box(type, zeros(4), ...payload);

const FTYP = box('ftyp', enc('isom'), zeros(4), enc('isommp41'));
function mvhd(seconds: number): Uint8Array {
  const p = zeros(100);
  p.set(u32(1_000), 12);
  p.set(u32(Math.round(seconds * 1_000)), 16);
  return box('mvhd', p);
}
function mdhd(seconds: number): Uint8Array {
  const p = zeros(24);
  p.set(u32(1_000), 12);
  p.set(u32(Math.round(seconds * 1_000)), 16);
  return box('mdhd', p);
}
const hdlr = (handler: string): Uint8Array => fullBox('hdlr', zeros(4), enc(handler), zeros(12), utf8('Core Media\0'));
const udtaTexte = (type: string, text: string): Uint8Array => box(type, u16(utf8(text).length), u16(0x15c7), utf8(text));
const keys = (...names: string[]): Uint8Array =>
  fullBox('keys', u32(names.length), ...names.map((n) => concat(u32(8 + utf8(n).length), enc('mdta'), utf8(n))));
const ilstDe = (...values: string[]): Uint8Array =>
  box('ilst', ...values.map((v, i) => rawBox(u32(i + 1), box('data', u32(1), u32(0), utf8(v)))));
const metaQt = (entries: Array<[string, string]>): Uint8Array =>
  box('meta', hdlr('mdta'), keys(...entries.map(([k]) => k)), ilstDe(...entries.map(([, v]) => v)));

const XMP_UUID = new Uint8Array([0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac]);
const xmpPaquet = (inner: string): Uint8Array =>
  utf8(`<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description ${inner}/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`);

const trak = (opts: { udta?: Uint8Array } = {}): Uint8Array =>
  box(
    'trak',
    ...(opts.udta !== undefined ? [opts.udta] : []),
    box('mdia', mdhd(4), hdlr('vide'), box('minf', box('stbl', fullBox('stsd', u32(1), box('avc1', zeros(78)))))),
  );
/** A fragment: mfhd, then one track fragment (tfhd + extra boxes), then extra boxes of its own. */
const moof = (o: { dans?: Uint8Array[]; traf?: Uint8Array[] } = {}): Uint8Array =>
  box('moof', fullBox('mfhd', u32(1)), box('traf', fullBox('tfhd', u32(1)), ...(o.traf ?? [])), ...(o.dans ?? []));
/** ftyp · moov{ mvhd, …children } · [moof · mdat]… */
const clip = (children: Uint8Array[], fragments: Uint8Array[] = []): Uint8Array =>
  concat(FTYP, box('moov', mvhd(4), ...children), ...fragments.flatMap((f) => [f, box('mdat', zeros(16))]));

const LIEU = '+12.3714-001.5197/';
const XMP_LAT = (): Uint8Array => box('uuid', XMP_UUID, xmpPaquet('exif:GPSLatitude="12,22.284N"'));
const XMP_PROPRE = (): Uint8Array => box('uuid', XMP_UUID, xmpPaquet('xmp:CreatorTool="Montage"'));
/** ISO meta carrying an XML box (handler `xml `, then a full box `xml ` holding the packet). */
const metaXml = (inner: string): Uint8Array => fullBox('meta', hdlr('xml '), fullBox('xml ', xmpPaquet(inner)));

const LOCALISEES: Array<[string, Uint8Array]> = [
  ['a fragment carries user data with ©xyz', clip([trak()], [moof({ dans: [box('udta', udtaTexte('©xyz', LIEU))] })])],
  ['a fragment carries a meta naming an Apple location key', clip([trak()], [moof({ dans: [metaQt([['com.apple.quicktime.location.ISO6709', LIEU]])] })])],
  ['a fragment carries an XMP uuid naming exif:GPSLatitude', clip([trak()], [moof({ dans: [XMP_LAT()] })])],
  ['a track fragment carries user data with ©xyz', clip([trak()], [moof({ traf: [box('udta', udtaTexte('©xyz', LIEU))] })])],
  ['a track fragment carries an XMP uuid naming exif:GPSLatitude', clip([trak()], [moof({ traf: [XMP_LAT()] })])],
  ['the second of two fragments carries user data with loci', clip([trak()], [moof(), moof({ dans: [box('udta', fullBox('loci', u16(0x15c7), utf8('A\0'), new Uint8Array([0]), u32(0), u32(0), u32(0), utf8('earth\0'), utf8('\0')))] })])],
  ['the movie user data holds an XMP uuid naming exif:GPSLatitude', clip([box('udta', XMP_LAT()), trak()])],
  ['a track user data holds an XMP uuid naming exif:GPSLatitude', clip([trak({ udta: box('udta', XMP_LAT()) })])],
  ['a movie meta holds an XMP xml box naming exif:GPSLatitude', clip([metaXml('exif:GPSLatitude="12,22.284N"'), trak()])],
  ['a movie user data meta holds an XMP xml box naming photoshop:City', clip([box('udta', metaXml('photoshop:City="Ouagadougou"')), trak()])],
];

const PROPRES: Array<[string, Uint8Array]> = [
  ['a clip of two fragments with no place', clip([trak()], [moof(), moof()])],
  ['a fragment whose user data names the make only', clip([trak()], [moof({ dans: [box('udta', udtaTexte('©mak', 'samsung'))] })])],
  ['a user data holding an XMP uuid with no coordinates', clip([box('udta', XMP_PROPRE()), trak()])],
  ['a meta holding an XMP xml box with no coordinates', clip([metaXml('xmp:CreatorTool="Montage"'), trak()])],
];

/* --------------------------------------------------------- the real door -- */

let mf!: Miniflare;
let dir = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'clip-recoins-'));
  mf = new Miniflare({
    r2Persist: dir,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'clip-recoins-bucket' },
        bindings: { MEDIA_WRITE_SECRET: WRITE },
      },
      {
        name: 'relais',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: RELAIS }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: { name: 'media-service', entrypoint: 'PhotoDepot' } },
      },
    ],
  });
  await mf.ready;
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

const envoyer = async (bytes: Uint8Array): Promise<Response> =>
  (await mf.getWorker('relais')).fetch('http://relais/media/video', { method: 'POST', body: bytes } as never) as unknown as Promise<Response>;
/** ASK THE BUCKET: how many objects it holds right now. */
const compte = async (): Promise<number> => (await (await mf.getR2Bucket('BUCKET')).list()).objects.length;

describe('a clip that says where it was filmed is refused whichever box says it — asked of the bucket', () => {
  for (const [quoi, bytes] of LOCALISEES) {
    it(`refused, nothing stored: ${quoi}`, async () => {
      const avant = await compte();
      const res = await envoyer(bytes);
      const corps = (await res.json()) as Record<string, unknown>;
      expect({ status: res.status, corps }).toEqual({ status: 400, corps: { error: 'rejected', reason: 'location_present' } });
      expect(await compte(), 'ASK THE BUCKET: nothing was written').toBe(avant);
    });
  }

  for (const [quoi, bytes] of PROPRES) {
    it(`stored and read back byte-identical: ${quoi}`, async () => {
      const avant = await compte();
      const res = await envoyer(bytes);
      expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
      const { ref } = (await res.json()) as { ref: string };
      // The clip, and the mark that keeps it provisional until offer-service claims it.
      expect(await compte(), 'ASK THE BUCKET: the clip and its mark').toBe(avant + 2);
      expect(await (await mf.getR2Bucket('BUCKET')).head(`provisoire/${ref}`), 'ASK THE BUCKET: the mark').not.toBeNull();
      const lu = await mf.dispatchFetch(`http://media/${ref}`);
      expect(lu.status).toBe(200);
      expect(new Uint8Array(await lu.arrayBuffer())).toEqual(bytes);
    });
  }
});
