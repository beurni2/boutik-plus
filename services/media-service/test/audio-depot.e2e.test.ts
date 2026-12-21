import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';
import { AUDIO_MAX_BYTES } from '../src/media.js';

/**
 * ═══ A BUYER'S VOICE NOTE ENTERS THROUGH A DOOR ONLY A BOUND SERVICE REACHES ═══
 *
 * Shop+'s own service drops the buyer's voice note into the bucket through
 * `AudioDepot`: a named entrypoint with no URL and no key, reachable only by a
 * Worker that declares the binding, and it takes voice notes and nothing else
 * — the same bucket holds every product photograph, vignette, clip and proof
 * photograph. The public URL takes no voice note, with or without the old
 * upload key (and no upload at all: PORTE-PUBLIQUE-FERMEE): it is the only
 * road, not a second one.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd. The caller is a stand-in that only forwards, as
 * Shop+'s Worker will; every outcome is asked of the BUCKET, never only of the
 * answer.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
/** The upload key the public address once answered to: still set on the Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-depot';
const REVOKE = 'test-media-revoke-depot-kkkkkkkk';
const LIMITE = 30_000;
const INTROUVABLE = { error: 'not_found' };

/** Synthetic bytes the audio sniff accepts: the WebM magic, then filler. */
const webmNote = (remplissage = 0x42, longueur = 68): Uint8Array => {
  const b = new Uint8Array(longueur).fill(remplissage);
  b.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return b;
};
/** The first bytes of a JPEG: a photograph, never a voice note. */
const pasUneVoix = (): Uint8Array => {
  const b = new Uint8Array(68).fill(0x11);
  b.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return b;
};

/** The bound caller, in Shop+'s place: it holds the binding and only forwards. */
const DEPOSANT = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.MEDIA_DEPOT.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

/** A reader bound to `AudioRead` — the shape Séra's and offer-service's use. */
const LECTEUR = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_AUDIO.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers }));
  },
};`;

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Reponse { status: number; json: unknown; texte: string }
const lire = async (res: Response): Promise<Reponse> => {
  const texte = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(texte);
  } catch {
    json = null;
  }
  return { status: res.status, json, texte };
};

async function ouvrir() {
  const d = mkdtempSync(join(tmpdir(), 'depot-'));
  dirs.push(d);
  const mf = new Miniflare({
    r2Persist: d,
    cachePersist: join(d, 'cache'),
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'depot-bucket' },
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE },
      },
      {
        name: 'deposant',
        modules: [{ type: 'ESModule', path: 'deposant.mjs', contents: DEPOSANT }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_DEPOT: { name: 'media-service', entrypoint: 'AudioDepot' } },
      },
      {
        name: 'lecteur',
        modules: [{ type: 'ESModule', path: 'lecteur.mjs', contents: LECTEUR }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_AUDIO: { name: 'media-service', entrypoint: 'AudioRead' } },
      },
    ],
  });
  ouverts.push(mf);
  await mf.ready;

  /** The bound caller sends these bytes; no key of any kind. */
  const deposer = async (octets: Uint8Array | null, o: { methode?: string; chemin?: string } = {}): Promise<Reponse> =>
    lire((await (await mf.getWorker('deposant')).fetch(`http://deposant${o.chemin ?? '/media/audio'}`, {
      method: o.methode ?? 'POST',
      ...(octets !== null ? { body: octets } : {}),
    } as never)) as unknown as Response);
  const publique = async (path: string, octets: Uint8Array, headers: Record<string, string> = {}): Promise<Reponse> =>
    lire((await mf.dispatchFetch(`http://media${path}`, { method: 'POST', headers, body: octets as never })) as unknown as Response);
  const ecouter = async (ref: string): Promise<Reponse> =>
    lire((await (await mf.getWorker('lecteur')).fetch(`http://lecteur/${ref}`)) as unknown as Response);
  const seau = () => mf.getR2Bucket('BUCKET');
  const octetsDe = async (key: string): Promise<Uint8Array | null> => {
    const o = await (await seau()).get(key);
    return o === null ? null : new Uint8Array(await o.arrayBuffer());
  };
  /** ASK THE BUCKET: every key it holds, in key order. */
  const cles = async (): Promise<string[]> => {
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list({ ...(cursor !== undefined ? { cursor } : {}) });
      out.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  return { deposer, publique, ecouter, seau, octetsDe, cles };
}

let banc: Awaited<ReturnType<typeof ouvrir>> | undefined;
const leBanc = async () => (banc ??= await ouvrir());

describe('D1 — the bound caller drops a voice note with no key: the bucket holds it', () => {
  it('a WebM note is stored as a voice note, byte for byte, and AudioRead plays it', async () => {
    const b = await leBanc();
    const elle = webmNote(0x42);
    const res = await b.deposer(elle);
    expect(res.status, res.texte).toBe(201);
    const ref = (res.json as { ref?: unknown }).ref;
    expect(typeof ref === 'string' && /^media\/[0-9a-f-]{36}$/.test(ref), res.texte).toBe(true);
    expect(res.json).toMatchObject({ contentType: 'audio/webm', byteLength: elle.length });
    expect((await (await b.seau()).head(ref as string))?.httpMetadata?.contentType, 'ASK THE BUCKET: stored as a voice note').toBe('audio/webm');
    expect(await b.octetsDe(ref as string), 'ASK THE BUCKET: the same bytes').toEqual(elle);
    expect((await b.ecouter(ref as string)).status, 'AudioRead plays it').toBe(200);
  }, LIMITE);
});

describe('D2 — it takes voice notes and nothing else', () => {
  it('a photograph is refused by the sniff, with the sniff\'s own reason, and nothing is stored', async () => {
    const b = await leBanc();
    const avant = await b.cles();
    const res = await b.deposer(pasUneVoix());
    expect({ status: res.status, json: res.json }, res.texte).toEqual({ status: 400, json: { error: 'rejected', reason: 'unsupported_type' } });
    expect(await b.cles(), 'ASK THE BUCKET: nothing new').toEqual(avant);
  }, LIMITE);

  it('a note one byte over the ceiling is refused, and nothing is stored', async () => {
    const b = await leBanc();
    const avant = await b.cles();
    const res = await b.deposer(webmNote(0x44, AUDIO_MAX_BYTES + 1));
    expect({ status: res.status, json: res.json }, res.texte).toEqual({ status: 400, json: { error: 'rejected', reason: 'too_large' } });
    expect(await b.cles(), 'ASK THE BUCKET: nothing new').toEqual(avant);
  }, LIMITE);

  it('every other road through it is a 404, even with a voice note in hand, and nothing is stored', async () => {
    const b = await leBanc();
    const avant = await b.cles();
    const roads: { methode: string; chemin: string; corps: Uint8Array | null }[] = [
      { methode: 'POST', chemin: '/media', corps: webmNote() },
      { methode: 'POST', chemin: '/media/video', corps: webmNote() },
      { methode: 'POST', chemin: '/media/thumb?for=media/00000000-0000-4000-8000-000000000000', corps: webmNote() },
      { methode: 'POST', chemin: '/media/revoke', corps: webmNote() },
      { methode: 'POST', chemin: '/audio/efface', corps: webmNote() },
      { methode: 'PUT', chemin: '/media/audio', corps: webmNote() },
      { methode: 'GET', chemin: '/media/audio', corps: null },
      { methode: 'GET', chemin: '/health', corps: null },
    ];
    for (const r of roads) {
      const res = await b.deposer(r.corps, { methode: r.methode, chemin: r.chemin });
      expect({ status: res.status, json: res.json }, `${r.methode} ${r.chemin}: ${res.texte}`).toEqual({ status: 404, json: INTROUVABLE });
    }
    expect(await b.cles(), 'ASK THE BUCKET: nothing new').toEqual(avant);
  }, LIMITE);
});

describe('D3 — a voice note enters by the private door only: the public road takes none', () => {
  it('no key and the old upload key both find the unknown road’s 404; the private door still stores a note', async () => {
    const b = await leBanc();
    const avant = await b.cles();
    const sans = await b.publique('/media/audio', webmNote(0x45));
    expect(sans.status, `the public road answered more than its 404: ${sans.texte}`).toBe(404);
    const avec = await b.publique('/media/audio', webmNote(0x46), { 'X-Write-Key': ANCIENNE_CLE });
    expect(avec.status, `the public road still took a voice note: ${avec.texte}`).toBe(404);
    expect(await b.cles(), 'ASK THE BUCKET: nothing stored by the public road').toEqual(avant);
    const prive = await b.deposer(webmNote(0x47));
    expect(prive.status, prive.texte).toBe(201);
  }, LIMITE);
});
