import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ PLAFONDS-PORTES-1 — THE UPLOAD DOORS HAVE ONE CEILING PER ADDRESS,
 * ASKED BEFORE ANY BYTE IS READ OR STORED ═══
 *
 * The real media bundle (dist/worker/worker.mjs, built by `pretest`) on
 * workerd with an R2 binding, and miniflare's OWN rate limiter bound under the
 * name wrangler.toml declares — read from the file by wrangler itself — at a
 * small ceiling. What must be true:
 *
 *   · the photograph, the one upload the public door takes (PHOTO-PORTE-2),
 *     is counted per address; past it the door answers `429
 *     too_many_requests` with a `Retry-After` and the CORS a browser needs to
 *     read it; an ask on the clip or the vignette road here is the unknown
 *     road's 404 (the write gate's 401 without the key), and is never counted;
 *   · past the ceiling NOTHING reaches the bucket — asked of the bucket's own
 *     listing, never of the answer alone;
 *   · another address still uploads in the same minute;
 *   · every ask on the founder's removal door — right key, wrong key or
 *     none — is counted per address on HIS OWN count, at the same ceiling:
 *     past it the removal answers 429 and the photograph stays in the bucket;
 *     the uploads' count and his never spend each other;
 *   · the voice note (a machine door), the photo-bin door and every read are
 *     never counted;
 *   · with no binding at all, the doors stay open (fail open, by law).
 *
 * MINIFLARE'S LIMITER IS A FIXED WINDOW on the wall clock where the
 * platform's slides: each walk starts with MARGE_MS or more left in its
 * minute and checks at its end that the minute did not change under it.
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const WRITE = 'test-media-write-plafond-0025';
const REVOKE = 'test-media-revoke-plafond-0025-b36-key';
const CLE = 'test-restauration-plafond-0025';
const PLAFOND = 3;
const PERIODE_MS = 60_000;
const MARGE_MS = 15_000;
const LIMITE = 60_000;

const ELLE = '203.0.113.10';
const AILLEURS = '198.51.100.20';
const CONTROLE = '203.0.113.40';
const OUVERT = '203.0.113.50';
// One site's /48 hands out many /64s; the ceiling counts the site once.
const V6_A = '2001:db8:9:9::1';
const V6_AUTRE_64 = '2001:db8:9:a::1';
const V6_AUTRE = '2001:db8:a:9::1';
const DEPOT = '192.0.2.60';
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

const dossiers: string[] = [];
const ouvrir = async (avecPlafond: boolean): Promise<Miniflare> => {
  const d = mkdtempSync(join(tmpdir(), 'plafond-televersement-'));
  dossiers.push(d);
  const m = new Miniflare({
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
    compatibilityDate: config.compatibility_date,
    r2Buckets: { BUCKET: 'plafond-televersement-bucket' },
    r2Persist: d,
    bindings: { MEDIA_WRITE_SECRET: WRITE, MEDIA_REVOKE_SECRET: REVOKE, RESTAURATION_CLE: CLE },
    ...(avecPlafond ? { ratelimits: { [NOM]: { namespace_id: bloc.namespace_id, simple: { limit: PLAFOND, period: 60 } } } } : {}),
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

async function appel(m: Miniflare, ip: string, method: string, path: string, o: { headers?: Record<string, string>; body?: Uint8Array | string } = {}): Promise<Reponse> {
  const res = await m.dispatchFetch(`http://media${path}`, {
    method,
    headers: { 'CF-Connecting-IP': ip, ...(o.headers ?? {}) },
    ...(o.body !== undefined ? { body: o.body } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json, retryAfter: res.headers.get('Retry-After'), cors: res.headers.get('Access-Control-Allow-Origin') };
}

const photo = (m: Miniflare, ip: string, remplissage: number) =>
  appel(m, ip, 'POST', '/media', { headers: { 'X-Write-Key': WRITE }, body: jpeg(1280, 1280, 2_000, remplissage) });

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

describe('PLAFONDS-PORTES-1 — the ceiling wrangler declares is the one the Worker reads', () => {
  it('wrangler reads ONE ceiling for the upload doors: its name, its own namespace, 100 a minute', () => {
    expect(config.ratelimits).toEqual([
      { name: 'LIMITE_TELEVERSEMENTS', namespace_id: '2002', simple: { limit: 100, period: 60 } },
    ]);
  });
});

describe('PLAFONDS-PORTES-1 — the upload doors meet one ceiling per address, before the bucket', () => {
  it('only the photograph is counted: asks on the clip and vignette roads at the public URL answer the unknown road’s 404 (401 with no key) however often; past the ceiling the photograph answers 429 by name, the bucket holds only what came within it, and another address still uploads', async () => {
    const debut = await fenetreFraiche();
    const avant = await cles(mf);
    const parent = await photo(mf, ELLE, 0x21);
    const vignette = `/media/thumb?for=${encodeURIComponent(String(parent.json['ref']))}`;
    const jeton = String(parent.json['thumbToken']);

    // PHOTO-PORTE-2 — neither enters by this door: asked more times than the
    // ceiling holds, with the key and the photograph's own token, then with no
    // key. Sent with no body: the door answers before it would read one, and
    // an unread body only races the answer on the socket.
    const avecCle: Reponse[] = [];
    for (let i = 0; i <= PLAFOND; i += 1) {
      avecCle.push(await appel(mf, ELLE, 'POST', '/media/video', { headers: { 'X-Write-Key': WRITE } }));
      avecCle.push(await appel(mf, ELLE, 'POST', vignette, { headers: { 'X-Write-Key': WRITE, 'X-Thumb-Token': jeton } }));
    }
    const sansCle = [
      await appel(mf, ELLE, 'POST', '/media/video'),
      await appel(mf, ELLE, 'POST', vignette, { headers: { 'X-Thumb-Token': jeton } }),
    ];

    // None of those was counted: the rest of the ceiling still takes photographs.
    const dans: Reponse[] = [parent];
    for (let i = 1; i < PLAFOND; i += 1) dans.push(await photo(mf, ELLE, 0x21 + i));
    const auDela = vu(await photo(mf, ELLE, 0x31));
    const apres = await cles(mf);
    const entres = apres.filter((k) => !avant.includes(k));
    const ailleurs = (await photo(mf, AILLEURS, 0x51)).status;

    expect(fenetre(), 'the walk crossed a minute boundary: its counts are not one window’s').toBe(debut);
    expect({
      avecCle: avecCle.map(vu),
      sansCle: sansCle.map(vu),
      dans: dans.map((r) => r.status),
      auDela,
      entres: entres.sort(),
      ailleurs,
    }).toEqual({
      avecCle: Array(2 * (PLAFOND + 1)).fill({ status: 404, corps: { service: 'media-service', status: 'not_found' }, retryAfter: null, cors: '*' }),
      sansCle: Array(2).fill({ status: 401, corps: { error: 'unauthorized' }, retryAfter: null, cors: '*' }),
      dans: Array<number>(PLAFOND).fill(201),
      auDela: REFUS,
      // the bucket's own word: the photographs within the ceiling, and nothing else
      entres: dans.map((r) => String(r.json['ref'])).sort(),
      ailleurs: 201,
    });
  }, LIMITE);

  it('an IPv6 caller is counted by its /48: another /64 of the same site meets the same ceiling, and nothing enters the bucket; the next /48 still uploads', async () => {
    const debut = await fenetreFraiche();
    const avant = await cles(mf);
    const dans: Reponse[] = [];
    for (let i = 0; i < PLAFOND; i += 1) dans.push(await photo(mf, V6_A, 0x91 + i));
    const autre64 = vu(await photo(mf, V6_AUTRE_64, 0x99));
    const entres = (await cles(mf)).filter((k) => !avant.includes(k));
    const autreBloc = (await photo(mf, V6_AUTRE, 0x9a)).status;

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ dans: dans.map((r) => r.status), autre64, entres: entres.sort(), autreBloc }).toEqual({
      dans: Array<number>(PLAFOND).fill(201),
      autre64: REFUS,
      entres: dans.map((r) => String(r.json['ref'])).sort(),
      autreBloc: 201,
    });
  }, LIMITE);

  it('from an address past the upload ceiling, the voice road, the revoke, the photo bin and the reads answer as before — the uploads’ count is not his, and the rest is never counted', async () => {
    const debut = await fenetreFraiche();
    const dans: Reponse[] = [];
    for (let i = 0; i < PLAFOND; i += 1) dans.push(await photo(mf, CONTROLE, 0x61 + i));
    const epuise = (await photo(mf, CONTROLE, 0x71)).status;

    const note = (await appel(mf, CONTROLE, 'POST', '/media/audio', { headers: { 'X-Write-Key': WRITE }, body: webmNote() })).status;
    const lecture = (await appel(mf, CONTROLE, 'GET', `/${String(dans[0]!.json['ref'])}`)).status;
    const retrait = vu(await appel(mf, CONTROLE, 'POST', '/media/revoke', {
      headers: { 'X-Write-Key': REVOKE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: dans[1]!.json['ref'] }),
    }));
    const corbeille = (await appel(mf, CONTROLE, 'POST', '/ops/restauration', {
      headers: { Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'regarder' }),
    })).status;
    const preflight = (await mf.dispatchFetch('http://media/media', { method: 'OPTIONS', headers: { 'CF-Connecting-IP': CONTROLE } })).status;
    const sante = (await appel(mf, CONTROLE, 'GET', '/health')).status;

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ epuise, note, lecture, retrait, corbeille, preflight, sante }).toEqual({
      epuise: 429,
      // The public road takes no voice note (it enters by AudioDepot only): its own 404, never the ceiling's 429.
      note: 404,
      lecture: 200,
      retrait: { status: 200, corps: { status: 'revoked', ref: dans[1]!.json['ref'] }, retryAfter: null, cors: '*' },
      corbeille: 200,
      preflight: 204,
      sante: 200,
    });
  }, LIMITE);
});

describe('PLAFONDS-PORTES-1 — the founder’s removal door keeps its own count per address', () => {
  it('every removal ask is counted, wrong key or right: past the ceiling his right key meets 429 and the photograph stays; uploads from that address still pass; another address removes', async () => {
    const debut = await fenetreFraiche();
    const a = String((await photo(mf, DEPOT, 0xa1)).json['ref']);
    const b = String((await photo(mf, DEPOT, 0xa2)).json['ref']);
    const retrait = (ip: string, cle: string, ref?: string) => appel(mf, ip, 'POST', '/media/revoke', {
      headers: { 'X-Write-Key': cle, 'Content-Type': 'application/json' },
      ...(ref === undefined ? {} : { body: JSON.stringify({ ref }) }),
    });

    // Within the count: two wrong keys and one right key with nothing to remove — each its own answer.
    const dans = [
      (await retrait(RETRAIT, FAUSSE, a)).status,
      (await retrait(RETRAIT, FAUSSE, a)).status,
      (await retrait(RETRAIT, REVOKE)).status,
    ];
    const auDela = vu(await retrait(RETRAIT, REVOKE, a));
    const toujoursLa = (await cles(mf)).includes(a);
    const lue = (await appel(mf, DEPOT, 'GET', `/${a}`)).status;
    const televersement = (await photo(mf, RETRAIT, 0xa3)).status;
    const ailleurs = vu(await retrait(RETRAIT_AILLEURS, REVOKE, b));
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
});

describe('PLAFONDS-PORTES-1 — with no ceiling bound, the upload doors stay open (fail open)', () => {
  it('one address uploads past any number the ceiling would hold', async () => {
    ouvert = await ouvrir(false);
    const statuts: number[] = [];
    for (let i = 0; i < PLAFOND + 3; i += 1) statuts.push((await photo(ouvert, OUVERT, 0x81 + i)).status);
    expect(statuts).toEqual(Array<number>(PLAFOND + 3).fill(201));
  }, LIMITE);
});
