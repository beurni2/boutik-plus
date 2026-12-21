import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * ═══ PORTE-PUBLIQUE-FERMEE — THE PUBLIC UPLOAD DOOR IS GONE ═══
 *
 * Every app hands its photographs to a private door: the order service
 * through `PhotoDepot`, Séra's delivery service through `PreuveCoursier`. So
 * the public address takes no upload at all: `POST /media` answers what any
 * road this Worker does not have answers, with the old key, a wrong one or
 * none, and nothing reaches the bucket. Every other write there answers as
 * its road does too.
 *
 * The Worker below still HOLDS the old key and its twin, as a Worker does
 * until they are deleted by hand: on this bundle they open nothing.
 *
 * Each upload ask carries a real photograph, one the old door would have
 * stored, so the bucket can show it was not. At 2 KB it is on the socket
 * before the answer, which comes without reading it.
 *
 * Driven against the REAL bundle (`dist/worker/worker.mjs`, built by
 * `pretest`) on workerd, with its R2 binding, the wrangler-declared ceiling,
 * and callers that only forward, as the order service and Séra's service do.
 * Every outcome is asked of the BUCKET, never only of the answer.
 */

const LIMITE = 60_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const config = unstable_readConfig({ config: TOML });
const COMPAT = config.compatibility_date!;
const PLAFOND = config.ratelimits?.[0];
if (PLAFOND === undefined) throw new Error('wrangler.toml declares no ceiling');
const ANCIENNE_CLE = 'test-media-write-porte-publique-fermee';
const REVOKE = 'test-media-revoke-porte-publique-fermee-kkkk';
const IP = '203.0.113.91';
const NULLE_PART = { service: 'media-service', status: 'not_found' };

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

/** A bound caller that only forwards to `binding`. */
const relais = (binding: string): string => `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    return env.${binding}.fetch(new Request('https://media' + u.pathname + u.search, { method: request.method, headers: request.headers, body }));
  },
};`;

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Reponse { status: number; json: Record<string, unknown>; texte: string }
const lire = async (res: Response): Promise<Reponse> => {
  const texte = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(texte) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, json, texte };
};

async function ouvrir(plafond = 1_000) {
  const d = mkdtempSync(join(tmpdir(), 'porte-publique-fermee-'));
  dirs.push(d);
  const mf = new Miniflare({
    r2Persist: d,
    cachePersist: join(d, 'cache'),
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'porte-publique-fermee-bucket' },
        // The old key is still set on this Worker, on purpose.
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_WRITE_SECRET_NEXT: `${ANCIENNE_CLE}-suivante`, MEDIA_REVOKE_SECRET: REVOKE },
        ratelimits: { [PLAFOND!.name]: { namespace_id: PLAFOND!.namespace_id, simple: { limit: plafond, period: 60 } } },
      },
      {
        name: 'relais-coursier',
        modules: [{ type: 'ESModule', path: 'relais-coursier.mjs', contents: relais('MEDIA_PREUVE') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
      {
        name: 'relais-offre',
        modules: [{ type: 'ESModule', path: 'relais-offre.mjs', contents: relais('MEDIA_PHOTO') }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PHOTO: { name: 'media-service', entrypoint: 'PhotoDepot' } },
      },
    ],
  });
  ouverts.push(mf);
  await mf.ready;

  /** At the public address, as a stranger, an old page or an old rider app would send it. */
  const publique = async (methode: string, chemin: string, o: { body?: Uint8Array; cle?: string } = {}): Promise<Reponse> =>
    lire((await mf.dispatchFetch(`http://media${chemin}`, {
      method: methode,
      headers: { 'CF-Connecting-IP': IP, 'Content-Type': 'image/jpeg', ...(o.cle !== undefined ? { 'X-Write-Key': o.cle } : {}) },
      ...(o.body !== undefined ? { body: o.body as never } : {}),
    })) as unknown as Response);
  const parRelais = async (nom: string, body: Uint8Array): Promise<Reponse> =>
    lire((await (await mf.getWorker(nom)).fetch(`http://${nom}/media`, { method: 'POST', body } as never)) as unknown as Response);
  /** ASK THE BUCKET: every key it holds, sorted. */
  const cles = async (): Promise<string[]> => {
    const seau = await mf.getR2Bucket('BUCKET');
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await seau.list(cursor !== undefined ? { cursor } : {});
      out.push(...page.objects.map((x) => x.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  return { publique, parRelais, cles };
}

describe('the public address takes no upload any more', () => {
  it('a photograph with the old key, its twin, a wrong key or none: the same answer as a road that does not exist, and the bucket stays empty', async () => {
    const b = await ouvrir();
    const temoin = await b.publique('POST', '/nulle-part', { body: jpeg(1280, 960, 2_000, 0x31) });
    expect([temoin.status, temoin.json]).toEqual([404, NULLE_PART]);
    for (const [cas, cle] of [
      ['the old key', ANCIENNE_CLE],
      ['its twin', `${ANCIENNE_CLE}-suivante`],
      ['a wrong key', 'pas-la-cle'],
      ['no key', undefined],
    ] as const) {
      const r = await b.publique('POST', '/media', { body: jpeg(1280, 960, 2_000, 0x32), ...(cle !== undefined ? { cle } : {}) });
      expect([r.status, r.json], cas).toEqual([404, NULLE_PART]);
    }
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([]);
  }, LIMITE);

  it('a clip and a vignette sent with the old key are refused the same way, and nothing is stored', async () => {
    const b = await ouvrir();
    for (const chemin of ['/media/video', '/media/thumb?for=media/00000000-0000-4000-8000-000000000000'] as const) {
      const r = await b.publique('POST', chemin, { body: jpeg(320, 320, 1_500, 0x33), cle: ANCIENNE_CLE });
      expect([r.status, r.json], chemin).toEqual([404, NULLE_PART]);
    }
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([]);
  }, LIMITE);

  it('knocking on it uses up no count: with a ceiling of one a minute, the founder’s removal door still answers to his key afterwards', async () => {
    const b = await ouvrir(1);
    for (let i = 0; i < 3; i += 1) {
      const r = await b.publique('POST', '/media', { body: jpeg(1280, 960, 2_000, 0x34), cle: ANCIENNE_CLE });
      expect([r.status, r.json], `knock ${i + 1}`).toEqual([404, NULLE_PART]);
    }
    const retrait = await b.publique('POST', '/media/revoke', { cle: REVOKE });
    expect([retrait.status, retrait.json], 'his removal door is reached (a body it cannot read), never 429').toEqual([400, { error: 'malformed', param: 'ref' }]);
  }, LIMITE);

  it('every other write there answers as its road, whatever key it carries — the unknown road’s 404, or /health’s own answer — and a stored photograph is untouched', async () => {
    const b = await ouvrir();
    const photo = await b.parRelais('relais-coursier', jpeg(1280, 960, 2_000, 0x37));
    expect(photo.status, photo.texte).toBe(201);
    const ref = photo.json['ref'] as string;
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([ref]);
    for (const methode of ['PUT', 'PATCH', 'DELETE'] as const) {
      for (const cle of [ANCIENNE_CLE, undefined]) {
        const sur = cle !== undefined ? { cle } : {};
        const surLaPhoto = await b.publique(methode, `/${ref}`, sur);
        expect([surLaPhoto.status, surLaPhoto.json], `${methode} on the stored photograph, key ${String(cle)}`).toEqual([404, NULLE_PART]);
        const ailleurs = await b.publique(methode, '/nulle-part', sur);
        expect([ailleurs.status, ailleurs.json], `${methode} elsewhere, key ${String(cle)}`).toEqual([404, NULLE_PART]);
      }
    }
    for (const methode of ['POST', 'PUT', 'DELETE'] as const) {
      const sante = await b.publique(methode, '/health', { cle: ANCIENNE_CLE });
      expect([sante.status, sante.json['service'], sante.json['status']], `${methode} /health`).toEqual([200, 'media-service', 'ok']);
    }
    expect(await b.cles(), 'ASK THE BUCKET: the photograph is still there, alone').toEqual([ref]);
    const lu = await b.publique('GET', `/${ref}`);
    expect(lu.status, 'and still read').toBe(200);
  }, LIMITE);

  it('the two private doors still store: the rider’s photograph for good, the order service’s until it is claimed', async () => {
    const b = await ouvrir();
    const coursier = await b.parRelais('relais-coursier', jpeg(1280, 960, 2_000, 0x35));
    expect(coursier.status, coursier.texte).toBe(201);
    const offre = await b.parRelais('relais-offre', jpeg(1280, 960, 2_000, 0x36));
    expect(offre.status, offre.texte).toBe(201);
    const refCoursier = coursier.json['ref'] as string;
    const refOffre = offre.json['ref'] as string;
    expect(await b.cles(), 'ASK THE BUCKET').toEqual([refCoursier, refOffre, `provisoire/${refOffre}`].sort());
  }, LIMITE);
});
