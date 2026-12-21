import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { miniflareDuDepot } from './bundle-voisin';
import { HttpMediaService } from '../src/supply/media';
import { jpegCarriesExif, stripJpegMetadata } from '../src/studio/normalization';

/**
 * ═══ THE APP'S OWN PHOTO CLEANING MAKES FILES THE REAL PHOTO DOOR STORES ═══
 *
 * A phone writes camera details into every photograph, the place it was taken
 * among them. The media Worker's photo door refuses any photograph that still
 * carries them, wherever in the file they stand; the supplier app cleans its
 * photographs before sending them. The two must agree, or every photograph the
 * app sends is refused at the door.
 *
 * Two JPEGs as a phone hands them back, each with Exif and a GPS position:
 * a baseline one, and a progressive one carrying metadata again between its
 * two scans. Sent as they are, through the app's own media port, the door
 * refuses them (`metadata_present`). Cleaned by the app's own function, the
 * door stores them, and the media Worker's own bucket holds exactly the
 * cleaned bytes. The bytes are built here; nothing else is doubled.
 */

const MEDIA_BUNDLE = fileURLToPath(new URL('../../../services/media-service/dist/worker/worker.mjs', import.meta.url));
const WRITE = 'test-media-write-photo-nettoyee';
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/media-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('media-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();

/* ------------------------------------------------------------ JPEG forge -- */

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0xff);
const u16 = (v: number): number[] => [(v >>> 8) & 0xff, v & 0xff];
const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const seg = (marker: number, payload: readonly number[]): number[] => [0xff, marker, ...u16(payload.length + 2), ...payload];
const rationnels = (...v: number[]): number[] => v.flatMap((n) => [...u32(n), ...u32(1)]);

/**
 * Exif as a phone writes it, with a real position: IFD0 points at a GPS IFD
 * holding latitude 12°22' N and longitude 1°31' W (Ouagadougou).
 */
const APP1_EXIF_GPS = seg(0xe1, [
  ...ascii('Exif'), 0, 0,
  ...ascii('MM'), ...u16(0x2a), ...u32(8),
  // IFD0 at 8: one entry, GPSInfo → the GPS IFD at 26
  ...u16(1), ...u16(0x8825), ...u16(4), ...u32(1), ...u32(26), ...u32(0),
  // GPS IFD at 26: four entries, values at 80 and 104
  ...u16(4),
  ...u16(0x0001), ...u16(2), ...u32(2), ...ascii('N'), 0, 0, 0,
  ...u16(0x0002), ...u16(5), ...u32(3), ...u32(80),
  ...u16(0x0003), ...u16(2), ...u32(2), ...ascii('W'), 0, 0, 0,
  ...u16(0x0004), ...u16(5), ...u32(3), ...u32(104),
  ...u32(0),
  ...rationnels(12, 22, 0),
  ...rationnels(1, 31, 0),
]);
const APP0_JFIF = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]);
const DHT = seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]);
const SOS = seg(0xda, [1, 1, 0, 0, 63, 0]);
const frame = (marker: number, w: number, h: number): number[] => seg(marker, [8, ...u16(h), ...u16(w), 1, 1, 0x11, 0]);
/** Entropy data with a stuffed 0xFF00 and restart markers, as an encoder writes them. */
const scan = (fill: number): number[] => [
  ...Array.from({ length: 200 }, () => fill), 0xff, 0x00,
  ...Array.from({ length: 200 }, () => fill), 0xff, 0xd0,
  ...Array.from({ length: 200 }, () => fill),
];

/** A baseline 1280 × 1280 photograph with Exif and GPS. */
const BASELINE = new Uint8Array([
  0xff, 0xd8, ...APP0_JFIF, ...APP1_EXIF_GPS,
  ...DQT, ...frame(0xc0, 1280, 1280), ...DHT, ...SOS, ...scan(0x21), 0xff, 0xd9,
]);
/** A progressive 1280 × 1280 photograph: Exif and GPS before the frame, and again between its two scans. */
const PROGRESSIVE = new Uint8Array([
  0xff, 0xd8, ...APP1_EXIF_GPS, ...DQT, ...frame(0xc2, 1280, 1280), ...DHT, ...SOS, ...scan(0x31),
  ...APP1_EXIF_GPS, ...DHT, ...SOS, ...scan(0x32), 0xff, 0xd9,
]);

type Porte = InstanceType<typeof Miniflare>;
let media!: Porte;
let dir = '';
const previous = globalThis.fetch;

beforeAll(async () => {
  if (!existsSync(MEDIA_BUNDLE)) throw new Error(`no bundle at ${MEDIA_BUNDLE} — pretest builds it`);
  dir = mkdtempSync(join(tmpdir(), 'photo-nettoyee-'));
  media = new Miniflare({
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    r2Buckets: { BUCKET: 'photo-nettoyee-bucket' },
    r2Persist: dir,
    bindings: { MEDIA_WRITE_SECRET: WRITE },
  });
  // NOT A FAKE: every call the app's port makes goes to the real Worker.
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
    media.dispatchFetch(String(url), init as never)) as unknown as typeof globalThis.fetch;
}, 60_000);
afterAll(async () => {
  globalThis.fetch = previous;
  await media?.dispose();
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

type Seau = { get(k: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> };
/** THE STORE: the bytes the media Worker's bucket holds under this ref. */
async function stockee(ref: string): Promise<Uint8Array | null> {
  const seau = await (media as unknown as { getR2Bucket(n: string): Promise<Seau> }).getR2Bucket('BUCKET');
  const objet = await seau.get(ref);
  return objet === null ? null : new Uint8Array(await objet.arrayBuffer());
}

describe('the app\'s own photo cleaning, at the real photo door', () => {
  for (const [quoi, brute] of [['a baseline JPEG', BASELINE], ['a progressive JPEG', PROGRESSIVE]] as const) {
    // PHOTO-PORTE-2 — waits for the order service's photo door in this seam: the console's photos now go there, on his operator key.
    it.todo(`${quoi} with Exif and GPS: refused as it is; cleaned by the app, stored byte for byte`, async () => {
      const port = new HttpMediaService('http://offer', 'http://media');
      expect(jpegCarriesExif(brute), 'the fixture carries Exif').toBe(true);

      const avant = await port.uploadImage(brute);
      expect(avant.ok, 'the door stored a photograph that still says where it was taken').toBe(false);
      expect(!avant.ok && avant.reason, 'refused for its metadata, nothing else').toContain('metadata_present');

      const propre = stripJpegMetadata(brute);
      expect(jpegCarriesExif(propre), 'the app\'s cleaning removes the Exif').toBe(false);
      const apres = await port.uploadImage(propre);
      expect(apres.ok, `the door refused the app's own cleaned photograph: ${!apres.ok ? apres.reason : ''}`).toBe(true);
      const ref = apres.ok ? apres.value.media.ref : '';
      expect(await stockee(ref), 'ASK THE STORE: the bucket holds exactly the cleaned bytes').toEqual(propre);
    });
  }
});
