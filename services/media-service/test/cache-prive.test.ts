import { describe, expect, it } from 'vitest';
import worker, {
  AUDIO_UPLOAD_PATH,
  CACHE_CONTROL,
  RESTAURATION_PATH,
  REVOKE_PATH,
  THUMB_UPLOAD_PATH,
  UPLOAD_PATH,
  VIDEO_UPLOAD_PATH,
} from '../worker/index.js';
import { mintMediaKey } from '../src/media-key.js';
import type { R2BucketLike, R2ObjectBodyLike } from '../src/media-store.js';

/**
 * ═══ CACHE-PRIVE — EVERY ANSWER THE MEDIA WORKER DID NOT CHOOSE A CACHE FOR
 * SAYS « DO NOT KEEP » ═══
 *
 * The founder's rule for gated routes: `Cache-Control: private` EXPLICITLY,
 * never by omission. The Worker's single exit stamps `private, no-store` on
 * any answer without its own header — the revoke, the photo bin's door, every
 * refusal. An answer that DID choose — the public photo read's bounded cache,
 * the voice note's own `private, no-store` — keeps exactly what it chose.
 * PORTE-PUBLIQUE-FERMEE — no upload answers at this exit any more: every
 * upload enters through a private door, and its answer goes to the bound
 * service alone.
 *
 * Driven through the Worker's own `fetch`, nothing stubbed but the bucket.
 */

/** The upload key the public address once answered to: still set on a Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-secret-cache';
const PRIVE = 'private, no-store';

function png(w = 800, h = 600): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  const be32 = (v: number, at: number) => b.set([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], at);
  be32(w, 16); be32(h, 20);
  return b;
}

const memoryBucket = (seed: Record<string, { bytes: Uint8Array; contentType: string }> = {}): R2BucketLike => {
  const objects = new Map(Object.entries(seed));
  return {
    put: async (key, value) => { objects.set(key, { bytes: value as Uint8Array, contentType: 'application/octet-stream' }); return undefined; },
    delete: async (key) => { objects.delete(key); },
    get: async (key): Promise<R2ObjectBodyLike | null> => {
      const hit = objects.get(key);
      if (!hit) return null;
      return {
        body: new ReadableStream({ start(c) { c.enqueue(hit.bytes); c.close(); } }),
        size: hit.bytes.length,
        httpMetadata: { contentType: hit.contentType },
      };
    },
  };
};

describe('every answer the media Worker did not choose a cache for says « do not keep »', () => {
  it('a photograph sent to the public address with the old upload key — refused as any road — says it', async () => {
    const res = await worker.fetch(
      new Request(`http://m${UPLOAD_PATH}`, { method: 'POST', headers: { 'X-Write-Key': ANCIENNE_CLE }, body: png() }),
      { MEDIA_WRITE_SECRET: ANCIENNE_CLE, BUCKET: memoryBucket() },
    );
    expect({ status: res.status, cache: res.headers.get('Cache-Control') }).toEqual({ status: 404, cache: PRIVE });
  });

  it('every named door, asked with no key, says it on its refusal', async () => {
    const portes = [UPLOAD_PATH, VIDEO_UPLOAD_PATH, AUDIO_UPLOAD_PATH, THUMB_UPLOAD_PATH, REVOKE_PATH, RESTAURATION_PATH, '/health', '/nulle-part'];
    for (const path of portes) {
      // OPTIONS too: a browser's preflight is an answer like any other.
      for (const method of ['GET', 'POST', 'OPTIONS'] as const) {
        const res = await worker.fetch(new Request(`http://m${path}`, { method }), { BUCKET: memoryBucket() });
        expect({ route: `${method} ${path}`, cache: res.headers.get('Cache-Control') }).toEqual({ route: `${method} ${path}`, cache: PRIVE });
      }
    }
  });

  it('the public photo read keeps the bounded cache it chose — the stamp never overwrites a choice', async () => {
    const key = mintMediaKey();
    const res = await worker.fetch(
      new Request(`https://media.boutik.test/${key}`),
      { BUCKET: memoryBucket({ [key]: { bytes: png(), contentType: 'image/png' } }) },
    );
    expect({ status: res.status, cache: res.headers.get('Cache-Control') }).toEqual({ status: 200, cache: CACHE_CONTROL });
  });
});
