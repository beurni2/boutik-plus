import { describe, expect, it } from 'vitest';
import worker, { handlePreuveCoursier } from '../worker/index.js';
import type { R2BucketLike, R2ObjectBodyLike } from '../src/media-store.js';

/**
 * BOUTIK-WEB-W4 — CORS at media-service's deployed entry. The route's own old
 * comment said "NO CORS, deliberately: this is called by the supplier app, not
 * a browser" — and the founder's web ruling overturned that premise: the
 * supplier app IS a browser now, and a browser preflights a POST carrying
 * `X-Write-Key` and refuses any response without Access-Control-Allow-Origin.
 * Same three properties the offer-service CORS tests pin: the preflight
 * answers, the real response is stamped, and NEITHER weakens the founder's key gate.
 *
 * PORTE-PUBLIQUE-FERMEE — no browser uploads here any more: photographs reach
 * the bucket through the private doors, so the photographs below enter
 * through the rider's door. The keyed write a browser still sends is the
 * founder's removal, and the public address's refusal of an upload is stamped
 * like every other exit.
 */
/** The upload key the public address once answered to: still set on a Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-secret';
const REVOKE = 'test-media-revoke-secret-cors-kkkk';

function png(w = 800, h = 600): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  const be32 = (v: number, at: number) => b.set([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], at);
  be32(w, 16); be32(h, 20);
  return b;
}

const memoryBucket = (): R2BucketLike => {
  const objects = new Map<string, Uint8Array>();
  return {
    put: async (key, value) => { objects.set(key, value); return undefined; },
    delete: async (key) => { objects.delete(key); },
    get: async (key): Promise<R2ObjectBodyLike | null> => {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { body: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }) };
    },
  };
};

/** One photograph through the rider's private door: no key, no address. */
async function deposer(bucket: R2BucketLike): Promise<string> {
  const res = await handlePreuveCoursier(new Request('http://m/media', { method: 'POST', body: png() }), { BUCKET: bucket });
  expect(res.status).toBe(201);
  return ((await res.json()) as { ref: string }).ref;
}

describe('CORS — the browser can ask, the founder\'s key still gates (BOUTIK-WEB-W4)', () => {
  it('a bare OPTIONS preflight (no key — browsers strip custom headers) answers 204 with the grants and touches no storage', async () => {
    const res = await worker.fetch(
      new Request('http://m/media', {
        method: 'OPTIONS',
        headers: { Origin: 'https://boutik.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-write-key' },
      }),
      {}, // NO bucket, NO secret — a fall-through to handle() would answer 200/404 (health), never 204, so the 204 pins the dedicated preflight path
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Write-Key');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('the founder\'s keyed removal is 200 AND stamped — without the stamp the browser discards the answer and the page cannot say the photo is gone', async () => {
    const bucket = memoryBucket();
    const ref = await deposer(bucket);
    const res = await worker.fetch(
      new Request('http://m/media/revoke', { method: 'POST', headers: { 'X-Write-Key': REVOKE }, body: JSON.stringify({ ref }) }),
      { MEDIA_REVOKE_SECRET: REVOKE, BUCKET: bucket },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('CORS opens no upload: a POST to the public address is 404 with or without the old key — and stamped, so a page left open from before reads a refusal instead of an opaque network error', async () => {
    const ecrites: string[] = [];
    const bucket: R2BucketLike = { ...memoryBucket(), put: async (key) => { ecrites.push(key); return undefined; } };
    for (const headers of [{}, { 'X-Write-Key': ANCIENNE_CLE }]) {
      const res = await worker.fetch(
        new Request('http://m/media', { method: 'POST', headers, body: png() }),
        { MEDIA_WRITE_SECRET: ANCIENNE_CLE, BUCKET: bucket },
      );
      expect(res.status, JSON.stringify(headers)).toBe(404);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    }
    expect(ecrites, 'ASK THE BUCKET: nothing written').toEqual([]);
  });

  it('the read route is stamped on a cache MISS (Node has no edge cache, so this is the no-cache path)', async () => {
    const env = { BUCKET: memoryBucket() };
    const ref = await deposer(env.BUCKET);
    const read = await worker.fetch(new Request(`http://m/${ref}`), env);
    expect(read.status).toBe(200);
    expect(read.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('a cache HIT is stamped too, exactly once, and the hit never re-puts — the cache stores UNSTAMPED copies and the wrapper stamps every exit (W4 verifier finding: the old test NAME claimed this without asserting it)', async () => {
    // a caches.default fake so the edge path runs in Node — installed for this
    // test only and removed in finally, so no other file inherits an edge cache.
    const stored = new Map<string, Response>();
    let putCount = 0;
    const fakeCache = {
      match: async (req: Request) => {
        const hit = stored.get(req.url);
        return hit === undefined ? undefined : hit.clone();
      },
      put: async (req: Request, res: Response) => {
        putCount += 1;
        stored.set(req.url, res);
      },
    };
    const g = globalThis as { caches?: unknown };
    g.caches = { default: fakeCache };
    try {
      const env = { BUCKET: memoryBucket() };
      const ref = await deposer(env.BUCKET);

      const miss = await worker.fetch(new Request(`http://m/${ref}`), env);
      expect(miss.status).toBe(200);
      expect(miss.headers.get('Access-Control-Allow-Origin')).toBe('*');
      // THE PROPERTY: the CACHED copy is unstamped — the stamp never poisons the cache
      expect(putCount).toBe(1);
      expect(stored.get(`http://m/${ref}`)?.headers.get('Access-Control-Allow-Origin')).toBeNull();

      const hit = await worker.fetch(new Request(`http://m/${ref}`), env);
      expect(hit.status).toBe(200);
      expect(hit.headers.get('Access-Control-Allow-Origin')).toBe('*'); // exactly '*', never '*, *'
      expect(putCount).toBe(1); // the hit never re-put
    } finally {
      delete g.caches;
    }
  });
});
