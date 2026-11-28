import { describe, expect, it } from 'vitest';
import { ProductMediaService } from '../src/media.js';
import { InMemoryMediaStore } from '../src/media-store.js';

/**
 * ═══ THE BIN, OVER THE IN-MEMORY STORE: ORDER, CONTENT AND THE 30-DAY LINE ═══
 *
 * What the real-Worker test cannot reach cheaply: a copy that FAILS (the live
 * photograph must survive it), the exact 30-day boundary on an injectable
 * clock, the page bounds of the sweep and the look (10 pages of 1000), more
 * than one list of copies `ramener` passes over, and the calls one `ramener`
 * call makes, counted.
 * The store is the repo's own in-memory fake; the bin module is imported
 * where it is used, so its absence is a red test, not a broken file.
 */

const JOUR = 86_400_000;
const T0 = Date.parse('2026-11-01T10:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const bac = async () => import('../src/corbeille.js');

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height`. */
function jpeg(width: number, height: number, total: number, remplissage = 0x12): Uint8Array {
  const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
  const tete = [
    0xff, 0xd8,
    ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
    ...seg(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
  ];
  const out = new Uint8Array(total);
  out.set(tete, 0);
  out.fill(remplissage, tete.length, total - 2);
  out[total - 2] = 0xff;
  out[total - 1] = 0xd9;
  return out;
}
const webmNote = (): Uint8Array => {
  const b = new Uint8Array(68).fill(0x42);
  b.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return b;
};
const w32 = (b: Uint8Array, at: number, v: number): void => {
  b[at] = (v >>> 24) & 255; b[at + 1] = (v >>> 16) & 255; b[at + 2] = (v >>> 8) & 255; b[at + 3] = v & 255;
};
function boxOf(type: string, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + payload.length);
  w32(b, 0, b.length);
  for (let i = 0; i < 4; i += 1) b[4 + i] = type.charCodeAt(i);
  b.set(payload, 8);
  return b;
}
function mp4Of(seconds: number): Uint8Array {
  const mvhd = new Uint8Array(100);
  w32(mvhd, 12, 1_000);
  w32(mvhd, 16, Math.round(seconds * 1_000));
  const ftyp = boxOf('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]));
  const moov = boxOf('moov', boxOf('mvhd', mvhd));
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

/** A store whose copies into the bin are refused — the photograph and its vignette (`tout`) or the vignette alone (`vignette`). */
class CopieRefusee extends InMemoryMediaStore {
  constructor(private readonly refus: 'tout' | 'vignette', now: () => Date) {
    super('https://media.boutik.test', now);
  }
  override async put(key: string, bytes: Uint8Array, contentType: string, meta?: Readonly<Record<string, string>>) {
    if (key.startsWith('corbeille/') && (this.refus === 'tout' || key.endsWith('~t'))) throw new Error('copie refusée');
    return super.put(key, bytes, contentType, meta);
  }
}

/** The in-memory store, counting every call made of it: in R2MediaStore each of these is one call to the bucket. */
class Comptee extends InMemoryMediaStore {
  appels = 0;
  override async put(key: string, bytes: Uint8Array, contentType: string, meta?: Readonly<Record<string, string>>) {
    this.appels += 1;
    return super.put(key, bytes, contentType, meta);
  }
  override async remove(key: string) {
    this.appels += 1;
    return super.remove(key);
  }
  override async stat(key: string) {
    this.appels += 1;
    return super.stat(key);
  }
  override async read(key: string) {
    this.appels += 1;
    return super.read(key);
  }
  override async list(prefix: string, limit: number, apres?: string) {
    this.appels += 1;
    return super.list(prefix, limit, apres);
  }
  override async removeMany(keys: readonly string[]) {
    this.appels += 1;
    return super.removeMany(keys);
  }
}

function banc(sorte?: 'tout' | 'vignette' | 'compte') {
  let t = T0;
  const horloge = () => new Date(t);
  const store =
    sorte === undefined
      ? new InMemoryMediaStore('https://media.boutik.test', horloge)
      : sorte === 'compte'
        ? new Comptee('https://media.boutik.test', horloge)
        : new CopieRefusee(sorte, horloge);
  const purges: string[] = [];
  const service = new ProductMediaService(store, async (k) => {
    purges.push(k);
  });
  return {
    store,
    purges,
    service,
    a: (ms: number) => {
      t = ms;
    },
    maintenant: () => iso(t),
    corbeille: () => [...store.objects.keys()].filter((k) => k.startsWith('corbeille/')).sort(),
  };
}
type Banc = ReturnType<typeof banc>;

async function photo(b: Banc, remplissage: number): Promise<{ ref: string; octets: Uint8Array; vignette: Uint8Array }> {
  const octets = jpeg(1280, 1280, 2_000, remplissage);
  const up = await b.service.upload(octets, b.maintenant());
  if (!up.ok) throw new Error(up.reason);
  const vignette = jpeg(320, 320, 1_500, remplissage + 0x40);
  const v = await b.service.putThumb(up.image.key, vignette, b.maintenant(), up.image.thumbToken);
  expect(v.ok).toBe(true);
  return { ref: up.image.key, octets, vignette };
}

describe('revoke and replace copy an image to the bin first', () => {
  it('revoke: the photograph and its vignette wait in the bin, bytes and type kept, the token left behind; the live pair gone; both purges ran', async () => {
    const b = banc();
    const p = await photo(b, 0x21);
    expect(b.store.objects.get(p.ref)?.meta).toHaveProperty('thumbToken');

    await b.service.revoke(p.ref);

    expect(b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    const copie = b.store.objects.get(`corbeille/${p.ref}`)!;
    expect(copie.bytes).toEqual(p.octets);
    expect(copie.contentType).toBe('image/jpeg');
    expect(copie.meta).toEqual({});
    const copieV = b.store.objects.get(`corbeille/${p.ref}~t`)!;
    expect(copieV.bytes).toEqual(p.vignette);
    expect(copieV.contentType).toBe('image/jpeg');
    expect(copieV.meta).toEqual({});
    expect(b.store.objects.has(p.ref)).toBe(false);
    expect(b.store.objects.has(`${p.ref}~t`)).toBe(false);
    expect(b.purges).toEqual([p.ref, `${p.ref}?v=thumb`]);
  });

  it('a photograph with no vignette: only its own copy', async () => {
    const b = banc();
    const up = await b.service.upload(jpeg(1280, 1280, 2_000, 0x22), b.maintenant());
    if (!up.ok) throw new Error(up.reason);
    await b.service.revoke(up.image.key);
    expect(b.corbeille()).toEqual([`corbeille/${up.image.key}`]);
  });

  it('a copy that fails: revoke fails, the live photograph and its vignette are untouched, nothing is purged', async () => {
    for (const refus of ['tout', 'vignette'] as const) {
      const b = banc(refus);
      const p = await photo(b, 0x23);

      await expect(b.service.revoke(p.ref), refus).rejects.toThrow('copie refusée');

      expect(b.store.objects.get(p.ref)?.bytes, refus).toEqual(p.octets);
      expect(b.store.objects.get(`${p.ref}~t`)?.bytes, refus).toEqual(p.vignette);
      expect(b.purges, refus).toEqual([]);
    }
  });

  it('revoking twice keeps the first copy (there is nothing live to copy the second time)', async () => {
    const b = banc();
    const p = await photo(b, 0x24);
    await b.service.revoke(p.ref);
    b.a(T0 + JOUR);
    await b.service.revoke(p.ref);
    expect(b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    expect(b.store.objects.get(`corbeille/${p.ref}`)?.bytes).toEqual(p.octets);
    expect(b.store.objects.get(`corbeille/${p.ref}`)?.uploadedAt.getTime()).toBe(T0);
  });

  it('replace: the old photograph and vignette wait in the bin without the token; the new one is live', async () => {
    const b = banc();
    const p = await photo(b, 0x25);
    const neuve = jpeg(1280, 1280, 2_200, 0x35);

    const issue = await b.service.replace(p.ref, neuve, b.maintenant());

    expect(issue.ok).toBe(true);
    if (!issue.ok) return;
    expect(b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    expect(b.store.objects.get(`corbeille/${p.ref}`)?.bytes).toEqual(p.octets);
    expect(b.store.objects.get(`corbeille/${p.ref}`)?.meta).toEqual({});
    expect(b.store.objects.get(`corbeille/${p.ref}~t`)?.bytes).toEqual(p.vignette);
    expect(b.store.objects.has(p.ref)).toBe(false);
    expect(b.store.objects.get(issue.image.key)?.bytes).toEqual(neuve);
  });

  it('replace with a copy that fails: the call fails and the old photograph and its vignette are untouched', async () => {
    const b = banc('tout');
    const p = await photo(b, 0x26);
    await expect(b.service.replace(p.ref, jpeg(1280, 1280, 2_200, 0x36), b.maintenant())).rejects.toThrow('copie refusée');
    expect(b.store.objects.get(p.ref)?.bytes).toEqual(p.octets);
    expect(b.store.objects.get(`${p.ref}~t`)?.bytes).toEqual(p.vignette);
    expect(b.purges).toEqual([]);
  });

  it('a voice note and a video are erased for good, never copied; the photograph beside them is', async () => {
    const b = banc();
    const note = await b.service.uploadAudio(webmNote(), b.maintenant());
    const clip = await b.service.uploadVideo(mp4Of(3), b.maintenant());
    const up = await b.service.upload(jpeg(1280, 1280, 2_000, 0x27), b.maintenant());
    if (!note.ok || !clip.ok || !up.ok) throw new Error('the fixtures were refused');
    expect(b.store.objects.get(note.audio.key)?.contentType).toMatch(/^audio\//);
    expect(b.store.objects.get(clip.video.key)?.contentType).toBe('video/mp4');

    for (const k of [note.audio.key, clip.video.key, up.image.key]) await b.service.revoke(k);

    expect(b.corbeille()).toEqual([`corbeille/${up.image.key}`]);
    expect(b.store.objects.has(note.audio.key)).toBe(false);
    expect(b.store.objects.has(clip.video.key)).toBe(false);
  });
});

describe('the sweep: more than 30 days in the bin, erased', () => {
  it('a copy exactly 30 days old is kept, one millisecond older is erased; a live photograph is never touched', async () => {
    const { effacerLaCorbeille } = await bac();
    const b = banc();
    const p = await photo(b, 0x28);
    const vivante = await photo(b, 0x29);
    await b.service.revoke(p.ref);

    expect(await effacerLaCorbeille(b.store, T0 + 30 * JOUR)).toEqual({ effacees: 0, gardees: 2, complet: true });
    expect(b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);

    expect(await effacerLaCorbeille(b.store, T0 + 30 * JOUR + 1)).toEqual({ effacees: 2, gardees: 0, complet: true });
    expect(b.corbeille()).toEqual([]);
    expect(b.store.objects.get(vivante.ref)?.bytes).toEqual(vivante.octets);
    expect(b.store.objects.get(`${vivante.ref}~t`)?.bytes).toEqual(vivante.vignette);
  });

  it('one run reads at most 10 pages of 1000 and says the count is not complete; the next run finishes', async () => {
    const { effacerLaCorbeille } = await bac();
    const b = banc();
    for (let i = 0; i < 10_001; i += 1) await b.store.put(`corbeille/media/${crypto.randomUUID()}`, new Uint8Array([i & 255]), 'image/jpeg');

    expect(await effacerLaCorbeille(b.store, T0 + 31 * JOUR)).toEqual({ effacees: 10_000, gardees: 0, complet: false });
    expect(b.corbeille()).toHaveLength(1);
    expect(await effacerLaCorbeille(b.store, T0 + 31 * JOUR)).toEqual({ effacees: 1, gardees: 0, complet: true });
    expect(b.corbeille()).toEqual([]);
  });
});

describe('regarder: counts only', () => {
  it('photos and vignettes, the oldest and newest bin time, complete; nothing changes', async () => {
    const { regarderLaCorbeille } = await bac();
    const b = banc();
    const p = await photo(b, 0x2a);
    const q = await photo(b, 0x2b);
    await b.service.revoke(p.ref);
    b.a(T0 + 5 * 60_000);
    const up = await b.service.upload(jpeg(1280, 1280, 2_000, 0x2c), b.maintenant());
    if (!up.ok) throw new Error(up.reason);
    await b.service.revoke(up.image.key);
    const avant = b.corbeille();

    expect(await regarderLaCorbeille(b.store)).toEqual({
      photos: 2,
      vignettes: 1,
      complet: true,
      plusAncienne: iso(T0),
      plusRecente: iso(T0 + 5 * 60_000),
    });
    expect(b.corbeille()).toEqual(avant);
    expect(b.store.objects.has(q.ref)).toBe(true);
  });

  it('an empty bin: zero, complete, no times', async () => {
    const { regarderLaCorbeille } = await bac();
    expect(await regarderLaCorbeille(banc().store)).toEqual({ photos: 0, vignettes: 0, complet: true });
  });

  it('past 10 pages of 1000 it says the count is not complete', async () => {
    const { regarderLaCorbeille } = await bac();
    const b = banc();
    for (let i = 0; i < 10_001; i += 1) await b.store.put(`corbeille/media/${crypto.randomUUID()}`, new Uint8Array([1]), 'image/jpeg');
    expect(await regarderLaCorbeille(b.store)).toMatchObject({ photos: 10_000, vignettes: 0, complet: false });
  });
});

describe('ramener: from depuis on, never over a live object', () => {
  it('only copies put in the bin at or after depuis come back, each with both purges', async () => {
    const { ramenerDeLaCorbeille } = await bac();
    const b = banc();
    const tot = await photo(b, 0x2d);
    await b.service.revoke(tot.ref);
    b.a(T0 + 60 * 60_000);
    const tard = await photo(b, 0x2e);
    await b.service.revoke(tard.ref);
    const purges: string[] = [];
    const purge = async (k: string): Promise<void> => {
      purges.push(k);
    };

    expect(await ramenerDeLaCorbeille(b.store, T0 + 60 * 60_000, undefined, purge)).toEqual({ ramenees: 1, dejaLa: 0 });
    expect(b.store.objects.get(tard.ref)?.bytes).toEqual(tard.octets);
    expect(b.store.objects.get(`${tard.ref}~t`)?.bytes).toEqual(tard.vignette);
    expect(b.store.objects.get(tard.ref)?.meta).toEqual({});
    expect(purges).toEqual([tard.ref, `${tard.ref}?v=thumb`]);
    expect(b.corbeille()).toEqual([`corbeille/${tot.ref}`, `corbeille/${tot.ref}~t`]);

    expect(await ramenerDeLaCorbeille(b.store, T0, undefined, purge)).toEqual({ ramenees: 1, dejaLa: 0 });
    expect(b.store.objects.get(tot.ref)?.bytes).toEqual(tot.octets);
    expect(b.corbeille()).toEqual([]);
  });

  it('a live object at the key: untouched, counted, its copies left in the bin, nothing purged', async () => {
    const { ramenerDeLaCorbeille } = await bac();
    const b = banc();
    const p = await photo(b, 0x2f);
    await b.service.revoke(p.ref);
    const autre = jpeg(1280, 1280, 2_100, 0x3f);
    await b.store.put(p.ref, autre, 'image/jpeg');
    const purges: string[] = [];

    expect(await ramenerDeLaCorbeille(b.store, T0, undefined, async (k) => {
      purges.push(k);
    })).toEqual({ ramenees: 0, dejaLa: 1 });
    expect(b.store.objects.get(p.ref)?.bytes).toEqual(autre);
    expect(b.store.objects.has(`${p.ref}~t`)).toBe(false);
    expect(b.corbeille()).toEqual([`corbeille/${p.ref}`, `corbeille/${p.ref}~t`]);
    expect(purges).toEqual([]);
  });

  it('1,001 copies older than depuis sort first: they cost no call, and the 2 photographs after them come back on the second call', async () => {
    const { ramenerDeLaCorbeille } = await bac();
    const b = banc();
    const vieilles = Array.from({ length: 1_001 }, (_, i) => `corbeille/media/00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const k of vieilles) await b.store.put(k, new Uint8Array([1]), 'image/jpeg');
    const depuis = T0 + 60 * 60_000;
    b.a(depuis);
    const p = await photo(b, 0x31);
    const q = await photo(b, 0x32);
    await b.service.revoke(p.ref);
    await b.service.revoke(q.ref);

    const un = await ramenerDeLaCorbeille(b.store, depuis, undefined);
    expect(un).toEqual({ ramenees: 0, dejaLa: 0, suite: vieilles[999] });
    expect(await ramenerDeLaCorbeille(b.store, depuis, un.suite)).toEqual({ ramenees: 2, dejaLa: 0 });

    for (const x of [p, q]) {
      expect(b.store.objects.get(x.ref)?.bytes).toEqual(x.octets);
      expect(b.store.objects.get(`${x.ref}~t`)?.bytes).toEqual(x.vignette);
    }
    expect(b.corbeille(), 'the old copies are left for the sweep').toEqual(vieilles);
  });

  it('no call makes more than 37 calls: 1 list, then for each of at most 4 photographs with vignettes 7 store calls and 2 purges', async () => {
    const { ramenerDeLaCorbeille } = await bac();
    const b = banc('compte');
    const store = b.store as Comptee;
    const photos: { ref: string }[] = [];
    for (let i = 0; i < 9; i += 1) photos.push(await photo(b, 0x40 + i));
    for (const p of photos) await b.service.revoke(p.ref);

    const appels: { magasin: number; purges: string[]; ramenees: number }[] = [];
    let suite: string | undefined;
    do {
      store.appels = 0;
      const purges: string[] = [];
      const page = await ramenerDeLaCorbeille(b.store, T0, suite, async (k) => {
        purges.push(k);
      });
      appels.push({ magasin: store.appels, purges, ramenees: page.ramenees });
      suite = page.suite;
    } while (suite !== undefined && appels.length < 10);

    expect(appels.map((a) => a.ramenees)).toEqual([4, 4, 1]);
    expect(appels.map((a) => a.magasin)).toEqual([1 + 4 * 7, 1 + 4 * 7, 1 + 7]);
    expect(appels.map((a) => a.purges.length)).toEqual([4 * 2, 4 * 2, 2]);
    for (const a of appels) expect(a.magasin + a.purges.length).toBeLessThanOrEqual(37);
    const cles = photos.map((p) => p.ref).sort();
    expect(appels.flatMap((a) => a.purges)).toEqual(cles.flatMap((k) => [k, `${k}?v=thumb`]));
    expect(b.corbeille()).toEqual([]);
  });
});
