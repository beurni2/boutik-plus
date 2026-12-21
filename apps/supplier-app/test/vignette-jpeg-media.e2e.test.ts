import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { HttpMediaService } from '../src/supply/media';
import { uploadRole } from '../src/supply/upload-role';
import { renderThumbDerivative } from '../src/studio/capture';
import { bytesToBase64, jpegCarriesExif, stripJpegMetadata } from '../src/studio/normalization';

/**
 * ═══ THE APP'S OWN JPEG VIGNETTE PASSES THE REAL VIGNETTE DOOR ═══
 *
 * The vignette door refuses a JPEG whose header still carries camera metadata,
 * and refuses a header it cannot walk. The app makes its vignettes with its own
 * strip, so the two walks must agree: every vignette the app ships must be
 * stored, or every row of the founder's board falls back to the full photograph.
 *
 * THE SEAM: the image library is the native double, armed with the JPEG a
 * phone's encoder hands back (APP0, Exif with a zeroed GPS block, ICC, IPTC, a
 * comment, fill bytes, a TEM marker, restart markers in the scan, a progressive
 * file with a second scan). Everything after it is real: `renderThumbDerivative`
 * (strip and post-condition), `uploadRole`, this app's `HttpMediaService`, and
 * the media Worker on workerd with its R2 bucket. The outcome is asked of the
 * READ ROUTE, byte for byte, never taken from the upload's answer.
 *
 * The control proves each fixture really carries metadata the door sees: the
 * same bytes sent unstripped through the app's own port are refused.
 */

const MEDIA_BUNDLE = fileURLToPath(new URL('../../../services/media-service/dist/worker/worker.mjs', import.meta.url));
const WRITE = 'test-media-write-vignette-jpeg';
const MEDIA_COMPAT = ((): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/media-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('media-service wrangler.toml has no compatibility_date');
  return found[1]!;
})();

type MiniflareCtor = new (opts: Record<string, unknown>) => {
  dispatchFetch(url: string, init?: unknown): Promise<Response>;
  dispose(): Promise<void>;
};
function loadMiniflare(): MiniflareCtor | null {
  try {
    const req = createRequire(fileURLToPath(new URL('../../../services/offer-service/package.json', import.meta.url)));
    return (req('miniflare') as { Miniflare: MiniflareCtor }).Miniflare;
  } catch {
    return null;
  }
}
const Miniflare = loadMiniflare();

/* ------------------------------------------------------------ JPEG forge -- */

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0) & 0xff);
const u16 = (v: number): number[] => [(v >>> 8) & 0xff, v & 0xff];
const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const seg = (marker: number, payload: readonly number[]): number[] => [0xff, marker, ...u16(payload.length + 2), ...payload];

/** Exif as a phone writes it: IFD0 with a GPSInfo pointer, then a GPS IFD of zeros. */
const APP1_EXIF = seg(0xe1, [
  ...ascii('Exif'), 0, 0,
  ...ascii('MM'), ...u16(0x2a), ...u32(8),
  ...u16(1), ...u16(0x8825), ...u16(4), ...u32(1), ...u32(26), ...u32(0),
  ...u16(1), ...u16(0x0002), ...u16(5), ...u32(3), ...u32(44), ...u32(0),
  ...u32(0), ...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(1),
]);
const APP0_JFIF = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const APP2_ICC = seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, ...Array.from({ length: 40 }, () => 0)]);
const APP13_IPTC = seg(0xed, [...ascii('Photoshop 3.0'), 0, ...ascii('8BIM'), ...u16(0x0404), 0, 0, ...u32(9), 0x1c, 0x02, 0x78, ...u16(4), ...ascii('test'), 0]);
const COM = seg(0xfe, ascii('test comment'));
const DQT = seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]);
const DHT = seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]);
const DRI = seg(0xdd, u16(4));
const SOS = seg(0xda, [1, 1, 0, 0, 63, 0]);
const frame = (marker: number, w: number, h: number): number[] => seg(marker, [8, ...u16(h), ...u16(w), 1, 1, 0x11, 0]);
/** Entropy data with a stuffed 0xFF00 and restart markers, as an encoder writes them. */
const scan = (fill: number): number[] => [
  ...Array.from({ length: 200 }, () => fill), 0xff, 0x00,
  ...Array.from({ length: 200 }, () => fill), 0xff, 0xd0,
  ...Array.from({ length: 200 }, () => fill), 0xff, 0xd1,
  ...Array.from({ length: 200 }, () => fill),
];

/** A baseline 320 × 320 vignette carrying everything a camera roll can carry. */
const BASELINE = new Uint8Array([
  0xff, 0xd8, ...APP0_JFIF, ...APP1_EXIF, ...APP2_ICC, ...APP13_IPTC, ...COM,
  ...DQT, ...frame(0xc0, 320, 320), 0xff, 0xff, 0xff, 0x01, ...DHT, ...DRI, ...SOS, ...scan(0x21), 0xff, 0xd9,
]);
/** A progressive 320 × 320 vignette: metadata before the frame and again between its two scans. */
const PROGRESSIVE = new Uint8Array([
  0xff, 0xd8, ...APP1_EXIF, ...DQT, ...frame(0xc2, 320, 320), ...DHT, ...SOS, ...scan(0x31),
  ...APP13_IPTC, ...DHT, ...SOS, ...scan(0x32), 0xff, 0xd9, ...ascii('after-eoi'),
]);
/** The 1280 × 1280 photograph each vignette hangs on. */
const PHOTO = new Uint8Array([0xff, 0xd8, ...DQT, ...frame(0xc0, 1280, 1280), ...DHT, ...SOS, ...scan(0x41), 0xff, 0xd9]);

afterEach(() => armerManipulateur(null));

describe('the app’s own JPEG vignette is stored by the real vignette door — asked of the read route', () => {
  it('the seam is RUNNABLE: miniflare resolved and the media bundle is built', () => {
    expect(Miniflare, 'miniflare must resolve from services/offer-service').not.toBeNull();
    expect(existsSync(MEDIA_BUNDLE), `run pnpm --filter @boutik/media-service bundle:worker — missing ${MEDIA_BUNDLE}`).toBe(true);
  });

  for (const [quoi, encodee] of [['a baseline vignette', BASELINE], ['a progressive vignette', PROGRESSIVE]] as const) {
    // PHOTO-PORTE-2 — waits for the order service's photo door in this seam: the console's photos now go there, on his operator key.
    it.todo(`${quoi}: stripped by the app, stored by the door, read back byte-identical; unstripped, refused`, async () => {
      expect(jpegCarriesExif(encodee), 'the fixture carries an APP1').toBe(true);
      const dir = mkdtempSync(join(tmpdir(), 'vignette-jpeg-seam-'));
      const mf = new Miniflare!({
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
        compatibilityDate: MEDIA_COMPAT,
        r2Buckets: { BUCKET: 'vignette-jpeg-seam-bucket' },
        r2Persist: dir,
        bindings: { MEDIA_WRITE_SECRET: WRITE },
      });
      const previous = globalThis.fetch;
      // NOT A FAKE: every call the app's port makes is routed to the real Worker.
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
        mf.dispatchFetch(String(url), init as never)) as unknown as typeof globalThis.fetch;
      try {
        const port = new HttpMediaService('http://offer', 'http://media');
        armerManipulateur({ base64: bytesToBase64(encodee), width: 320, height: 320 });
        const attendue = stripJpegMetadata(encodee);
        expect(jpegCarriesExif(attendue), 'the app strip removes the APP1').toBe(false);

        const source = { bytes: PHOTO, uri: 'data:image/jpeg;base64,', width: 1280, height: 1280 };
        const res = await uploadRole(port, source, renderThumbDerivative);
        expect(res.upload.ok, 'the photograph is up').toBe(true);
        expect(res.vignette, 'the door stores the app’s own vignette').toBe('stored');
        const ref = res.upload.ok ? res.upload.ref.ref : '';

        const lue = await mf.dispatchFetch(`http://media/${ref}?v=thumb`);
        expect(lue.status).toBe(200);
        expect(new Uint8Array(await lue.arrayBuffer()), 'READ ROUTE: the vignette is the app’s stripped bytes, byte for byte').toEqual(attendue);

        // CONTROL: the same encoder output, unstripped, through the app's own port.
        const brute = await port.uploadImage(PHOTO);
        expect(brute.ok).toBe(true);
        const refusee = brute.ok ? await port.uploadThumb(brute.value.media.ref, brute.value.thumbToken, encodee) : null;
        expect(refusee?.ok, 'the door sees the metadata the app strips').toBe(false);
        expect(refusee !== null && !refusee.ok && refusee.reason).toContain('metadata_present');
      } finally {
        globalThis.fetch = previous;
        await mf.dispose();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
