import { describe, expect, it } from 'vitest';
import worker from '../worker/index.js';
import type { R2BucketLike, R2ObjectBodyLike } from '../src/media-store.js';

/**
 * ═══ THE HOURLY BIN SWEEP LEAVES ONE OUTCOME, AND /health SAYS IT ═══
 *
 * A sweep that fails or stops short must reach the founder's live check,
 * which calls `/health` with no key. So each run of the hourly sweep writes
 * one outcome — `complet`, `coupe` (it stopped at its page bound) or `echec`
 * (it threw) — with the run's scheduled time, in the same private bucket but
 * OUTSIDE the bin and outside the photographs, and `/health` carries the
 * last one under `corbeille`. Before any sweep, `/health` is what it was.
 *
 * Driven through the Worker's own `scheduled` and `fetch`, nothing stubbed
 * but the bucket. What the live check does with the outcome is not here.
 */

const JOUR = 86_400_000;
const T0 = Date.parse('2026-12-01T03:17:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();

interface Objet { bytes: Uint8Array; contentType: string; uploaded: Date }

/** A bucket in memory, R2's list order and bounds, with a switch to make its list, its read or its writes fail. */
function seauEnMemoire() {
  const objets = new Map<string, Objet>();
  const pannes = { liste: false, lecture: false, ecriture: false };
  const bucket: R2BucketLike = {
    put: async (key, value, options) => {
      if (pannes.ecriture) throw new Error('écriture refusée');
      objets.set(key, { bytes: new Uint8Array(value), contentType: options?.httpMetadata?.contentType ?? 'application/octet-stream', uploaded: new Date() });
      return undefined;
    },
    delete: async (key) => {
      for (const k of Array.isArray(key) ? key : [key]) objets.delete(k);
    },
    get: async (key): Promise<R2ObjectBodyLike | null> => {
      if (pannes.lecture) throw new Error('lecture refusée');
      const hit = objets.get(key);
      if (!hit) return null;
      return {
        body: new ReadableStream({ start(c) { c.enqueue(hit.bytes); c.close(); } }),
        size: hit.bytes.length,
        httpMetadata: { contentType: hit.contentType },
      };
    },
    list: async ({ prefix = '', limit = 1000, startAfter }) => {
      if (pannes.liste) throw new Error('liste refusée');
      const cles = [...objets.keys()].filter((k) => k.startsWith(prefix) && (startAfter === undefined || k > startAfter)).sort();
      return { objects: cles.slice(0, limit).map((key) => ({ key, uploaded: objets.get(key)!.uploaded })), truncated: cles.length > limit };
    },
    head: async (key) => {
      const hit = objets.get(key);
      return hit ? { uploaded: hit.uploaded, customMetadata: {} } : null;
    },
  };
  /** Copies put in the bin at `quand`, as a take-down would. */
  const enCorbeille = (n: number, quand: number): void => {
    for (let i = 0; i < n; i += 1) {
      objets.set(`corbeille/media/${crypto.randomUUID()}`, { bytes: new Uint8Array([i & 255]), contentType: 'image/jpeg', uploaded: new Date(quand) });
    }
  };
  /** Every key neither in the bin nor a photograph's. */
  const horsBacEtPhotos = (): string[] => [...objets.keys()].filter((k) => !k.startsWith('corbeille/') && !k.startsWith('media/')).sort();
  return { bucket, objets, pannes, enCorbeille, horsBacEtPhotos };
}

type Seau = ReturnType<typeof seauEnMemoire>;

/** One run of the hourly sweep. Whether it throws on a failed run is not this test's question: only what it leaves. */
const balayer = async (s: Seau | null, scheduledTime: number): Promise<void> => {
  await worker.scheduled({ scheduledTime }, s === null ? {} : { BUCKET: s.bucket }).catch(() => undefined);
};

const sante = async (s: Seau | null): Promise<{ status: number; json: Record<string, unknown> }> => {
  const res = await worker.fetch(new Request('https://media.boutik.test/health'), s === null ? {} : { BUCKET: s.bucket });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

describe('each hourly sweep leaves its outcome, and /health carries the last one', () => {
  it('before any sweep, /health is what it was: no outcome', async () => {
    const s = seauEnMemoire();
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json).not.toHaveProperty('corbeille');
  });

  it('a sweep that finishes: complet, with its scheduled time', async () => {
    const s = seauEnMemoire();
    s.enCorbeille(3, T0 - 40 * JOUR);
    await balayer(s, T0);
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toEqual({ issue: 'complet', balayage: iso(T0) });
  });

  it('a sweep whose bucket list fails: echec, with its scheduled time', async () => {
    const s = seauEnMemoire();
    s.enCorbeille(3, T0 - 40 * JOUR);
    s.pannes.liste = true;
    await balayer(s, T0);
    s.pannes.liste = false;
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toEqual({ issue: 'echec', balayage: iso(T0) });
  });

  it('a sweep that stops at its page bound (10 pages of 1000): coupe', async () => {
    const s = seauEnMemoire();
    s.enCorbeille(10_001, T0 - 40 * JOUR);
    await balayer(s, T0);
    const r = await sante(s);
    expect(r.json['corbeille']).toEqual({ issue: 'coupe', balayage: iso(T0) });
  });

  it('the last sweep wins: a failure after a finished run shows, and a finished run after a failure clears it', async () => {
    const s = seauEnMemoire();
    await balayer(s, T0);
    expect((await sante(s)).json['corbeille']).toEqual({ issue: 'complet', balayage: iso(T0) });

    s.pannes.liste = true;
    await balayer(s, T0 + JOUR);
    s.pannes.liste = false;
    expect((await sante(s)).json['corbeille']).toEqual({ issue: 'echec', balayage: iso(T0 + JOUR) });

    await balayer(s, T0 + 2 * JOUR);
    expect((await sante(s)).json['corbeille']).toEqual({ issue: 'complet', balayage: iso(T0 + 2 * JOUR) });
  });

  it('the outcome is ONE object outside the bin and the photographs; the next sweep never erases it; no route serves it', async () => {
    const s = seauEnMemoire();
    s.enCorbeille(2, T0 - 40 * JOUR);
    await balayer(s, T0);
    const dehors = s.horsBacEtPhotos();
    expect(dehors, 'ASK THE BUCKET: one outcome, outside the bin and the photographs').toHaveLength(1);
    expect([...s.objets.keys()].filter((k) => k.startsWith('corbeille/')), 'the old copies are erased').toEqual([]);

    await balayer(s, T0 + 60 * JOUR);
    expect(s.horsBacEtPhotos(), 'still one outcome, the same key, after a sweep far past 30 days').toEqual(dehors);

    const lu = await worker.fetch(new Request(`https://media.boutik.test/${dehors[0]}`), { BUCKET: s.bucket });
    expect(lu.status, 'no route serves the outcome').toBe(404);
  });

  it('a bucket that cannot be read: /health still answers 200 ok, and says the outcome cannot be read', async () => {
    const s = seauEnMemoire();
    await balayer(s, T0);
    s.pannes.lecture = true;
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toBe('illisible');
  });

  it('an outcome stored as bytes that are not JSON: /health says « illisible »', async () => {
    const s = seauEnMemoire();
    await balayer(s, T0);
    const [cle] = s.horsBacEtPhotos();
    s.objets.set(cle!, { bytes: new TextEncoder().encode('pas du json'), contentType: 'application/json', uploaded: new Date() });
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['corbeille']).toBe('illisible');
  });

  it('an outcome with an issue word this build does not know: /health says « illisible »', async () => {
    const s = seauEnMemoire();
    await balayer(s, T0);
    const [cle] = s.horsBacEtPhotos();
    s.objets.set(cle!, { bytes: new TextEncoder().encode(JSON.stringify({ issue: 'nouveau', balayage: iso(T0) })), contentType: 'application/json', uploaded: new Date() });
    const r = await sante(s);
    expect(r.status).toBe(200);
    expect(r.json['corbeille']).toBe('illisible');
  });

  it('no bucket bound: the sweep leaves nothing, and /health says the outcome cannot be read', async () => {
    await balayer(null, T0);
    const r = await sante(null);
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toBe('illisible');
  });
});
