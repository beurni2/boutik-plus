import * as Crypto from 'expo-crypto';
import { hexOfDigest, readUploadResult } from '../supply/media-wire';
import type { MediaRefInput } from '../supply/assets';
import { fetchBorne, PHOTO_MS } from '../reseau';
import { enTete } from './service';

/**
 * READINESS-WIRE-1b-ii verifier M1 — UPLOAD, AND NOTHING ELSE.
 *
 * The fournisseur surface first reused `resolveMediaService()`, and the
 * verifier measured the consequence on the real export: the WHOLE
 * `HttpMediaService` class rode the artifact — `uploadImage` (granted:
 * « upload photo prove of readiness ») AND `revokeImage` + its
 * `/media/revoke` route (NOT granted, and destructive).
 *
 * So this module exists: the same upload wire — hash BEFORE the fetch over the
 * exact bytes sent, raw body, typed failures, strict response read — with NO
 * import path to the class that carries revoke. The fournisseur artifact gate
 * fingerprints '/media/revoke' and 'revokeImage' as FORBIDDEN, so this
 * separation is measured on every run, not trusted.
 *
 * PHOTO-PORTE-2 — and no key rides this page any more. The photo goes to the
 * order service's `/fulfillment/media` on HIS code, the Bearer every one of
 * his acts already carries; the order service hands the bytes to the media
 * service over a service binding — its private photo door, with no key — and
 * answers what the media service answered.
 * Its own two answers: 401 when his code is refused (the page's refused-code
 * road, as for any act), 502 when the media service is out of reach.
 */

export type UploadResult =
  | { readonly ok: true; readonly value: MediaRefInput }
  /** `bad_code`: his code was refused at the door · `photo_echec`: the photo did not leave. */
  | { readonly ok: false; readonly reason: 'bad_code' | 'photo_echec' };

export function resolveReadinessUpload(): ((code: string, bytes: Uint8Array) => Promise<UploadResult>) | null {
  const base = process.env.EXPO_PUBLIC_OFFER_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/+$/, '');
  return async (code: string, bytes: Uint8Array): Promise<UploadResult> => {
    const sha256 = hexOfDigest(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
    let res: Response;
    let text: string;
    try {
      res = await fetchBorne(`${trimmed}/fulfillment/media`, {
        method: 'POST',
        headers: { Authorization: enTete(code) },
        body: bytes as unknown as Parameters<typeof fetch>[1] extends { body?: infer B } ? B : never,
      }, PHOTO_MS);
      text = await res.text();
    } catch {
      return { ok: false, reason: 'photo_echec' };
    }
    if (res.status === 401) return { ok: false, reason: 'bad_code' };
    if (!res.ok) return { ok: false, reason: 'photo_echec' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'photo_echec' };
    }
    // The SAME strict boundary reader the founder's app uses — media-wire.ts
    // is pure wire vocabulary (no class, no revoke route), safe to share.
    const image = readUploadResult(parsed);
    if (image === null) return { ok: false, reason: 'photo_echec' };
    return { ok: true, value: { ref: image.ref, sha256, mimeType: image.contentType } };
  };
}
