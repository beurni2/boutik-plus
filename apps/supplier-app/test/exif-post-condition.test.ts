import { afterEach, describe, expect, it, vi } from 'vitest';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { ExifLeakError, bytesToBase64, jpegCarriesExif, stripJpegMetadata } from '../src/studio/normalization';
import { captureShot, derivativeBytesFromUri, renderCropDerivative, renderThumbDerivative } from '../src/studio/capture';
import { nativeImageSource } from '../src/studio/pick-native';
import { shotFromAsset } from '../src/studio/pick';
import { heroSquareCrop } from '../src/studio/crops';

/**
 * ═══ EVERY POST-CONDITION ON THE SHIPPED BYTES CAN FAIL — AND DOES ═══
 *
 * Each photograph the studio makes ends in `assertExifFree` on the exact bytes
 * that ship: the camera shot, the two hero crops, the vignette, the decode of a
 * previewed derivative, and a picked or dropped file. The strip before it is
 * our own, so on a real phone it never leaves an APP1 behind — which is why no
 * other test can see whether the post-condition is still there.
 *
 * THE SEAM: in this file only, the module mock below replaces ONE export of
 * `src/studio/normalization.ts`, `stripJpegMetadata`, with a strip that removes
 * nothing. `assertExifFree` and everything else in that module stay real, and
 * so does every line of capture.ts and pick.ts. The image library is the native
 * double, armed with a JPEG whose header carries an APP1 Exif block. So the
 * bytes reaching each post-condition still carry metadata, and each must throw.
 * The controls feed the same paths a clean JPEG, which must pass.
 */

vi.mock('../src/studio/normalization', async (importOriginal) => {
  const reel = await importOriginal<typeof import('../src/studio/normalization')>();
  return { ...reel, stripJpegMetadata: (bytes: Uint8Array): Uint8Array => bytes };
});

const seg = (marker: number, payload: readonly number[]): number[] => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const exif = seg(0xe1, [...'Exif\0\0MM\0*\0\0\0\x08\0\0\0\0\0\0'].map((c) => c.charCodeAt(0)));
function jpeg(width: number, height: number, avecExif: boolean): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...(avecExif ? exif : []),
    ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
    ...seg(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
    ...Array.from({ length: 600 }, () => 0x12),
    0xff, 0xd9,
  ]);
}
const MASTER = { width: 4000, height: 3000 } as const;
const camera = { takePictureAsync: async () => ({ uri: 'file:///camera/maitre.jpg', ...MASTER }) };
const choisie = { uri: 'file:///galerie/sac.jpg', mimeType: 'image/jpeg' };
const dataUri = (bytes: Uint8Array): string => `data:image/jpeg;base64,${bytesToBase64(bytes)}`;

function armer(width: number, height: number, avecExif: boolean): void {
  armerManipulateur({ base64: bytesToBase64(jpeg(width, height, avecExif)), width, height });
}
async function fuite(acte: () => Promise<unknown>): Promise<ExifLeakError> {
  const erreur = await acte().then(() => null, (e: unknown) => e);
  expect(erreur, 'the post-condition must refuse the bytes').toBeInstanceOf(ExifLeakError);
  expect((erreur as ExifLeakError).detail, 'refused as a metadata leak, not as unreadable bytes').toBe('exif_leak');
  return erreur as ExifLeakError;
}

afterEach(() => armerManipulateur(null));

describe('the seam is in place: a strip that leaves an APP1 behind', () => {
  it('the bytes it hands on still carry the APP1, so only the post-condition stands in the way', () => {
    const avec = jpeg(1280, 960, true);
    expect(stripJpegMetadata(avec)).toBe(avec);
    expect(jpegCarriesExif(stripJpegMetadata(avec))).toBe(true);
  });
});

describe('each post-condition on the shipped bytes refuses metadata the strip left behind', () => {
  it('the camera shot', async () => {
    armer(1280, 960, true);
    await fuite(() => captureShot(camera as never));
  });

  it('a hero crop', async () => {
    armer(1280, 1280, true);
    await fuite(() => renderCropDerivative('file:///camera/maitre.jpg', heroSquareCrop(MASTER.width, MASTER.height)));
  });

  it('the vignette', async () => {
    armer(320, 240, true);
    await fuite(() => renderThumbDerivative('data:image/jpeg;base64,AAAA', 1280, 960));
  });

  it('the decode of a previewed derivative', async () => {
    await fuite(async () => derivativeBytesFromUri(dataUri(jpeg(1280, 960, true))));
  });

  it('a picked or dropped file', async () => {
    armer(1280, 960, true);
    await fuite(() => shotFromAsset(nativeImageSource, choisie));
  });
});

describe('the same paths with a clean JPEG pass — the refusals above are the metadata, nothing else', () => {
  it('camera shot, hero crop, vignette, decode and pick all succeed', async () => {
    armer(1280, 960, false);
    expect((await captureShot(camera as never)).derivative.uri).toBe(dataUri(jpeg(1280, 960, false)));
    armer(1280, 1280, false);
    expect((await renderCropDerivative('file:///camera/maitre.jpg', heroSquareCrop(MASTER.width, MASTER.height))).bytes).toEqual(jpeg(1280, 1280, false));
    armer(320, 240, false);
    expect((await renderThumbDerivative('data:image/jpeg;base64,AAAA', 1280, 960)).bytes).toEqual(jpeg(320, 240, false));
    expect(derivativeBytesFromUri(dataUri(jpeg(1280, 960, false)))).toEqual(jpeg(1280, 960, false));
    armer(1280, 960, false);
    expect((await shotFromAsset(nativeImageSource, choisie)).kind).toBe('picked');
  });
});
