import { describe, expect, it } from 'vitest';
import { handleAudioDepot, handleMediaUpload, handlePhotoDepot, handlePreuveCoursier, handleThumbUpload, handleVideoUpload } from '../worker/index.js';
import { AUDIO_MAX_BYTES, IMAGE_MAX_BYTES, THUMB_MAX_BYTES, VIDEO_MAX_BYTES } from '../src/media.js';
import type { R2BucketLike } from '../src/media-store.js';

/**
 * ═══ CORPS-BORNE-PHOTO — EVERY UPLOAD DOOR READS ITS BODY BOUNDED AT ITS OWN CAP ═══
 *
 * A door that read the whole body before judging its size held a stranger's
 * gigabyte in memory to say « too large ». Now each door counts while it
 * reads: a declared length over the cap is refused before a byte is pulled,
 * and an undeclared or understated one is refused the moment the count
 * crosses. The answer is the one the apps already read for a too-big file.
 *
 * The REAL handlers, each with a body that counts the bytes pulled out of it
 * (the proof of how much a door read) and a bucket that records every call
 * (the proof that nothing entered). The PhotoDepot doors are the private
 * entrypoint's, reached here through its own handler.
 */

const MORCEAU = 64 * 1024;
const TROP = { error: 'rejected', reason: 'too_large' };

/**
 * A body of `total` bytes, pulled one chunk at a time, that says how many were
 * pulled. High-water mark 0: the stream fills nothing ahead on its own, so
 * every byte counted is one a reader asked for.
 */
function corps(total: number): { flux: ReadableStream<Uint8Array>; tires: () => number } {
  let tires = 0;
  const flux = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (tires >= total) {
          c.close();
          return;
        }
        const n = Math.min(MORCEAU, total - tires);
        tires += n;
        c.enqueue(new Uint8Array(n));
      },
    },
    { highWaterMark: 0 },
  );
  return { flux, tires: () => tires };
}

/** A bucket that writes nothing and records every call made to it. */
function seau(): { bucket: R2BucketLike; appels: string[] } {
  const appels: string[] = [];
  const bucket: R2BucketLike = {
    put: async (key) => { appels.push(`put ${key}`); },
    get: async (key) => { appels.push(`get ${key}`); return null; },
    head: async (key) => { appels.push(`head ${key}`); return null; },
    delete: async () => { appels.push('delete'); },
    list: async () => { appels.push('list'); return { objects: [], truncated: false }; },
  };
  return { bucket, appels };
}

const PARENT = 'media/0f8fad5b-d9cb-469f-a165-70867728950e';

type Porte = {
  nom: string;
  max: number;
  appel: (request: Request, env: { BUCKET: R2BucketLike }) => Promise<Response>;
  chemin: string;
};

const PORTES: Porte[] = [
  { nom: 'POST /media', max: IMAGE_MAX_BYTES, chemin: '/media', appel: (r, env) => handleMediaUpload(r, env) },
  { nom: 'POST /media/video', max: VIDEO_MAX_BYTES, chemin: '/media/video', appel: (r, env) => handleVideoUpload(r, env) },
  { nom: 'POST /media/thumb', max: THUMB_MAX_BYTES, chemin: `/media/thumb?for=${PARENT}`, appel: (r, env) => handleThumbUpload(r, env) },
  { nom: 'AudioDepot POST /media/audio', max: AUDIO_MAX_BYTES, chemin: '/media/audio', appel: (r, env) => handleAudioDepot(r, env) },
  { nom: 'PhotoDepot POST /media', max: IMAGE_MAX_BYTES, chemin: '/media', appel: (r, env) => handlePhotoDepot(r, env) },
  { nom: 'PhotoDepot POST /media/video', max: VIDEO_MAX_BYTES, chemin: '/media/video', appel: (r, env) => handlePhotoDepot(r, env) },
  { nom: 'PhotoDepot POST /media/thumb', max: THUMB_MAX_BYTES, chemin: `/media/thumb?for=${PARENT}`, appel: (r, env) => handlePhotoDepot(r, env) },
  { nom: 'PreuveCoursier POST /media', max: IMAGE_MAX_BYTES, chemin: '/media', appel: (r, env) => handlePreuveCoursier(r, env) },
];

const demande = (chemin: string, flux: ReadableStream<Uint8Array>, longueur?: number): Request =>
  new Request(`https://media.boutik.test${chemin}`, {
    method: 'POST',
    body: flux,
    duplex: 'half',
    headers: { 'X-Thumb-Token': 'jeton', ...(longueur !== undefined ? { 'Content-Length': String(longueur) } : {}) },
  } as RequestInit);

describe('CORPS-BORNE-PHOTO — each upload door refuses a body past its own cap while reading it', () => {
  for (const p of PORTES) {
    it(`${p.nom}: a declared length over the cap is refused before a byte is read, and the bucket hears nothing`, async () => {
      const b = seau();
      const c = corps(p.max + 1);
      const res = await p.appel(demande(p.chemin, c.flux, p.max + 1), { BUCKET: b.bucket });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TROP);
      expect(c.tires(), 'bytes pulled before the refusal').toBe(0);
      expect(b.appels.filter((a) => a.startsWith('put')), 'nothing entered the bucket').toEqual([]);
    });

    it(`${p.nom}: an undeclared body is refused the chunk it crosses the cap, never read to its end`, async () => {
      const b = seau();
      const c = corps(p.max + 20 * MORCEAU);
      const res = await p.appel(demande(p.chemin, c.flux), { BUCKET: b.bucket });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TROP);
      expect(c.tires(), 'the door read past its cap').toBeLessThanOrEqual(p.max + MORCEAU);
      expect(b.appels.filter((a) => a.startsWith('put')), 'nothing entered the bucket').toEqual([]);
    });

    it(`${p.nom}: a lying Content-Length (small) over a body past the cap is refused the same way`, async () => {
      const b = seau();
      const c = corps(p.max + 20 * MORCEAU);
      const res = await p.appel(demande(p.chemin, c.flux, 100), { BUCKET: b.bucket });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TROP);
      expect(c.tires(), 'the door trusted the declared length').toBeLessThanOrEqual(p.max + MORCEAU);
      expect(b.appels.filter((a) => a.startsWith('put')), 'nothing entered the bucket').toEqual([]);
    });
  }

  it('control: a body exactly at the cap is read whole and judged by the door as before (never refused as too large)', async () => {
    const b = seau();
    const c = corps(THUMB_MAX_BYTES);
    const res = await handleThumbUpload(demande(`/media/thumb?for=${PARENT}`, c.flux, THUMB_MAX_BYTES), { BUCKET: b.bucket });
    expect(c.tires()).toBe(THUMB_MAX_BYTES);
    // Zeros are no image: the door's own validator answers, not the cap.
    expect(await res.json()).toEqual({ error: 'rejected', reason: 'unsupported_type' });
  });
});
