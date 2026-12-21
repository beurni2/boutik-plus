import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ PLAFONDS-PORTES-1 — THE FOUNDER'S REMOVAL DOOR HAS ONE CEILING PER
 * ADDRESS, ASKED BEFORE ANY KEY IS COMPARED ═══
 *
 * The real media bundle (dist/worker/worker.mjs, built by `pretest`) on
 * workerd with an R2 binding, and miniflare's OWN rate limiter bound under the
 * name wrangler.toml declares — read from the file by wrangler itself — at a
 * small ceiling. What must be true:
 *
 *   · every ask on the founder's removal door — right key, wrong key or
 *     none — is counted per address (an IPv6 site by its /48); past it the
 *     door answers `429 too_many_requests` with a `Retry-After` and the CORS
 *     a browser needs to read it, and the photograph stays — asked of the
 *     bucket's own listing, never of the answer alone;
 *   · another address still removes in the same minute;
 *   · PORTE-PUBLIQUE-FERMEE — the public address takes no upload, so it
 *     counts none: the photograph, clip and vignette roads answer the unknown
 *     road's 404 however often, with the old key or none, and nothing reaches
 *     the bucket; a photograph through a private door is never counted (a
 *     binding has no address);
 *   · the voice road, the photo-bin door, the reads, the preflight and the
 *     health door are never counted;
 *   · with no binding at all, the door stays open (fail open, by law).
 *
 * MINIFLARE'S LIMITER IS A FIXED WINDOW on the wall clock where the
 * platform's slides: each walk starts with MARGE_MS or more left in its
 * minute and checks at its end that the minute did not change under it.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
/** The upload key the public address once answered to: still set on the Worker, it opens nothing. */
const ANCIENNE_CLE = 'test-media-write-plafond-0025';
const REVOKE = 'test-media-revoke-plafond-0025-b36-key';
const CLE = 'test-restauration-plafond-0025';
const PLAFOND = 3;
const PERIODE_MS = 60_000;
const MARGE_MS = 15_000;
const LIMITE = 60_000;

const ELLE = '203.0.113.10';
const CONTROLE = '203.0.113.40';
const OUVERT = '203.0.113.50';
// One site's /48 hands out many /64s; the ceiling counts the site once.
const V6_A = '2001:db8:9:9::1';
const V6_AUTRE_64 = '2001:db8:9:a::1';
const V6_AUTRE = '2001:db8:a:9::1';
const RETRAIT = '203.0.113.60';
const RETRAIT_AILLEURS = '198.51.100.60';
const FAUSSE = 'test-media-revoke-fausse-0025-b36-key';

const config = unstable_readConfig({ config: TOML });
const bloc = (config.ratelimits ?? []).find((r) => r.namespace_id === '2002');
if (bloc === undefined) throw new Error('wrangler.toml declares no ceiling with namespace_id 2002');
const NOM = bloc.name;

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

/** Séra's service: forwards a rider's photograph to `PreuveCoursier`, the way a photograph enters here. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + u.pathname, { method: request.method, body: await request.arrayBuffer() }));
  },
};`;

const dossiers: string[] = [];
const ouvrir = async (avecPlafond: boolean): Promise<Miniflare> => {
  const d = mkdtempSync(join(tmpdir(), 'plafond-televersement-'));
  dossiers.push(d);
  const m = new Miniflare({
    r2Persist: d,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
        compatibilityDate: config.compatibility_date,
        r2Buckets: { BUCKET: 'plafond-televersement-bucket' },
        bindings: { MEDIA_WRITE_SECRET: ANCIENNE_CLE, MEDIA_REVOKE_SECRET: REVOKE, RESTAURATION_CLE: CLE },
        ...(avecPlafond ? { ratelimits: { [NOM]: { namespace_id: bloc.namespace_id, simple: { limit: PLAFOND, period: 60 } } } } : {}),
      },
      {
        name: 'relais-coursier',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: RELAIS }],
        compatibilityDate: config.compatibility_date,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
    ],
  });
  await m.ready;
  return m;
};

let mf!: Miniflare;
let ouvert: Miniflare | undefined;

beforeAll(async () => {
  mf = await ouvrir(true);
}, LIMITE);
afterAll(async () => {
  await mf?.dispose();
  await ouvert?.dispose();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

interface Reponse {
  readonly status: number;
  readonly json: Record<string, unknown>;
  readonly retryAfter: string | null;
  readonly cors: string | null;
}

async function lire(res: Response): Promise<Reponse> {
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json, retryAfter: res.headers.get('Retry-After'), cors: res.headers.get('Access-Control-Allow-Origin') };
}

async function appel(m: Miniflare, ip: string, method: string, path: string, o: { headers?: Record<string, string>; body?: Uint8Array | string } = {}): Promise<Reponse> {
  const res = await m.dispatchFetch(`http://media${path}`, {
    method,
    headers: { 'CF-Connecting-IP': ip, ...(o.headers ?? {}) },
    ...(o.body !== undefined ? { body: o.body } : {}),
  });
  return lire(res as unknown as Response);
}

/** A photograph through the rider's private door: a binding, so no address to count. */
const photo = async (m: Miniflare, remplissage: number): Promise<Reponse> =>
  lire((await (await m.getWorker('relais-coursier')).fetch('http://relais/media', {
    method: 'POST',
    body: jpeg(1280, 1280, 2_000, remplissage),
  } as never)) as unknown as Response);

/** A removal ask from `ip`; with no `ref`, no body at all. */
const retrait = (m: Miniflare, ip: string, cle: string, ref?: string): Promise<Reponse> =>
  appel(m, ip, 'POST', '/media/revoke', {
    headers: { 'X-Write-Key': cle, 'Content-Type': 'application/json' },
    ...(ref === undefined ? {} : { body: JSON.stringify({ ref }) }),
  });

/** Every key the bucket holds — the bucket's own word on what entered it. */
async function cles(m: Miniflare): Promise<string[]> {
  const seau = await m.getR2Bucket('BUCKET');
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await seau.list(cursor !== undefined ? { cursor } : {});
    out.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return out.sort();
}

const fenetre = (): number => Math.floor(Date.now() / PERIODE_MS);
async function fenetreFraiche(): Promise<number> {
  const reste = PERIODE_MS - (Date.now() % PERIODE_MS);
  if (reste < MARGE_MS) await new Promise((r) => setTimeout(r, reste + 50));
  return fenetre();
}

const vu = (r: Reponse) => ({ status: r.status, corps: r.json, retryAfter: r.retryAfter, cors: r.cors });
const REFUS = { status: 429, corps: { error: 'too_many_requests' }, retryAfter: '60', cors: '*' };
const NULLE_PART = { status: 404, corps: { service: 'media-service', status: 'not_found' }, retryAfter: null, cors: '*' };

describe('PLAFONDS-PORTES-1 — the ceiling wrangler declares is the one the Worker reads', () => {
  it('wrangler reads ONE ceiling: its name, its own namespace, 100 a minute — now for the founder’s removal door alone', () => {
    expect(config.ratelimits).toEqual([
      { name: 'LIMITE_TELEVERSEMENTS', namespace_id: '2002', simple: { limit: 100, period: 60 } },
    ]);
  });
});

describe('PLAFONDS-PORTES-1 — the public address takes no upload, so it counts none', () => {
  it('asks on the photograph, clip and vignette roads, with the old key or none, answer the unknown road’s 404 however often — never the ceiling’s 429 — and nothing reaches the bucket', async () => {
    const debut = await fenetreFraiche();
    const parent = await photo(mf, 0x21);
    expect(parent.status).toBe(201);
    const vignette = `/media/thumb?for=${encodeURIComponent(String(parent.json['ref']))}`;
    const jeton = String(parent.json['thumbToken']);
    const avant = await cles(mf);

    // Asked more times than the ceiling holds, with the old key and with none,
    // the vignette with the photograph's own token. Sent with no body: the
    // door answers before it would read one, and an unread body only races
    // the answer on the socket.
    const reponses: Reponse[] = [];
    for (let i = 0; i <= PLAFOND; i += 1) {
      for (const cle of [{ 'X-Write-Key': ANCIENNE_CLE }, {}]) {
        reponses.push(await appel(mf, ELLE, 'POST', '/media', { headers: cle }));
        reponses.push(await appel(mf, ELLE, 'POST', '/media/video', { headers: cle }));
        reponses.push(await appel(mf, ELLE, 'POST', vignette, { headers: { ...cle, 'X-Thumb-Token': jeton } }));
      }
    }
    const apres = await cles(mf);

    expect(fenetre(), 'the walk crossed a minute boundary: its counts are not one window’s').toBe(debut);
    expect({ reponses: reponses.map(vu), apres }).toEqual({
      reponses: Array(2 * 3 * (PLAFOND + 1)).fill(NULLE_PART),
      // the bucket's own word: nothing entered by the public address
      apres: avant,
    });
  }, LIMITE);
});

describe('PLAFONDS-PORTES-1 — the founder’s removal door keeps its own count per address', () => {
  it('every removal ask is counted, wrong key or right: past the ceiling his right key meets 429 and the photograph stays; a photograph through a private door still enters; another address removes', async () => {
    const debut = await fenetreFraiche();
    const a = String((await photo(mf, 0xa1)).json['ref']);
    const b = String((await photo(mf, 0xa2)).json['ref']);

    // Within the count: two wrong keys and one right key with nothing to remove — each its own answer.
    const dans = [
      (await retrait(mf, RETRAIT, FAUSSE, a)).status,
      (await retrait(mf, RETRAIT, FAUSSE, a)).status,
      (await retrait(mf, RETRAIT, REVOKE)).status,
    ];
    const auDela = vu(await retrait(mf, RETRAIT, REVOKE, a));
    const toujoursLa = (await cles(mf)).includes(a);
    const lue = (await appel(mf, RETRAIT_AILLEURS, 'GET', `/${a}`)).status;
    const televersement = (await photo(mf, 0xa3)).status;
    const ailleurs = vu(await retrait(mf, RETRAIT_AILLEURS, REVOKE, b));
    const partie = !(await cles(mf)).includes(b);

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ dans, auDela, toujoursLa, lue, televersement, ailleurs, partie }).toEqual({
      dans: [401, 401, 400],
      auDela: REFUS,
      // the bucket's own word: the removal asked past the ceiling took nothing
      toujoursLa: true,
      lue: 200,
      televersement: 201,
      ailleurs: { status: 200, corps: { status: 'revoked', ref: b }, retryAfter: null, cors: '*' },
      partie: true,
    });
  }, LIMITE);

  it('an IPv6 caller is counted by its /48: another /64 of the same site meets the same ceiling and the photograph stays; the next /48 still removes', async () => {
    const debut = await fenetreFraiche();
    const a = String((await photo(mf, 0x91)).json['ref']);
    const dans: number[] = [];
    for (let i = 0; i < PLAFOND; i += 1) dans.push((await retrait(mf, V6_A, FAUSSE, a)).status);
    const autre64 = vu(await retrait(mf, V6_AUTRE_64, REVOKE, a));
    const toujoursLa = (await cles(mf)).includes(a);
    const autreBloc = vu(await retrait(mf, V6_AUTRE, REVOKE, a));
    const partie = !(await cles(mf)).includes(a);

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ dans, autre64, toujoursLa, autreBloc, partie }).toEqual({
      dans: Array<number>(PLAFOND).fill(401),
      autre64: REFUS,
      toujoursLa: true,
      autreBloc: { status: 200, corps: { status: 'revoked', ref: a }, retryAfter: null, cors: '*' },
      partie: true,
    });
  }, LIMITE);

  it('from an address past his ceiling, the closed upload road, the voice road, the reads, the photo bin, the preflight and the health door answer as before — nothing else is counted', async () => {
    const debut = await fenetreFraiche();
    const ref = String((await photo(mf, 0x61)).json['ref']);
    for (let i = 0; i < PLAFOND; i += 1) await retrait(mf, CONTROLE, FAUSSE, ref);
    const epuise = (await retrait(mf, CONTROLE, REVOKE, ref)).status;

    const televersement = vu(await appel(mf, CONTROLE, 'POST', '/media', { headers: { 'X-Write-Key': ANCIENNE_CLE } }));
    const note = (await appel(mf, CONTROLE, 'POST', '/media/audio', { headers: { 'X-Write-Key': ANCIENNE_CLE }, body: webmNote() })).status;
    const lecture = (await appel(mf, CONTROLE, 'GET', `/${ref}`)).status;
    const corbeille = (await appel(mf, CONTROLE, 'POST', '/ops/restauration', {
      headers: { Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'regarder' }),
    })).status;
    const preflight = (await mf.dispatchFetch('http://media/media', { method: 'OPTIONS', headers: { 'CF-Connecting-IP': CONTROLE } })).status;
    const sante = (await appel(mf, CONTROLE, 'GET', '/health')).status;

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ epuise, televersement, note, lecture, corbeille, preflight, sante }).toEqual({
      epuise: 429,
      // The public address takes no upload: its own 404, never the ceiling's 429.
      televersement: NULLE_PART,
      // Nor a voice note (it enters by AudioDepot only).
      note: 404,
      lecture: 200,
      corbeille: 200,
      preflight: 204,
      sante: 200,
    });
  }, LIMITE);
});

describe('PLAFONDS-PORTES-1 — with no ceiling bound, his removal door stays open (fail open)', () => {
  it('one address asks past any number the ceiling would hold, and is answered every time', async () => {
    ouvert = await ouvrir(false);
    const statuts: number[] = [];
    // His right key with nothing named: the door's own 400 each time, never the ceiling's 429.
    for (let i = 0; i < PLAFOND + 3; i += 1) statuts.push((await retrait(ouvert, OUVERT, REVOKE)).status);
    expect(statuts).toEqual(Array<number>(PLAFOND + 3).fill(400));
  }, LIMITE);
});
