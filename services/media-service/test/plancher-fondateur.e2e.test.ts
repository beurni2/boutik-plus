import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * THE FOUNDER'S REMOVAL KEY HAS A FLOOR OF 32 CHARACTERS — on the real media
 * bundle (dist/worker/worker.mjs) on workerd, with an R2 binding.
 *
 * A configured MEDIA_REVOKE_SECRET (or its _NEXT) shorter than 32 characters
 * counts as no key at all: the removal door answers exactly — status, body,
 * headers — as it does on a Worker where the key is not set, even to a caller
 * who presents that short value. A key of 32 removes. The bucket is asked,
 * never the answer alone. Each photograph enters through the rider's private
 * door, as Séra's service drops it: the public address takes no upload
 * (PORTE-PUBLIQUE-FERMEE).
 */

const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COURTE = 'test-media-revoke-courte-b36-'.padEnd(31, 'k');
const JUSTE = 'test-media-revoke-juste-b36-'.padEnd(32, 'j');
const LONGUE = 'test-media-revoke-longue-b36-'.padEnd(40, 'l');
const LIMITE = 60_000;

const config = unstable_readConfig({ config: TOML });
/** Séra's service: forwards a rider's photograph to `PreuveCoursier`. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + u.pathname, { method: request.method, body: await request.arrayBuffer() }));
  },
};`;
const dossiers: string[] = [];
const ouvrir = async (cles: { MEDIA_REVOKE_SECRET?: string; MEDIA_REVOKE_SECRET_NEXT?: string }): Promise<Miniflare> => {
  const d = mkdtempSync(join(tmpdir(), 'plancher-fondateur-media-'));
  dossiers.push(d);
  const m = new Miniflare({
    r2Persist: d,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
        compatibilityDate: config.compatibility_date,
        r2Buckets: { BUCKET: 'plancher-fondateur-bucket' },
        bindings: { ...cles },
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

let nonPosee!: Miniflare;
let courte!: Miniflare;
let suivanteCourte!: Miniflare;
let juste!: Miniflare;
let courteEtLongue!: Miniflare;

beforeAll(async () => {
  nonPosee = await ouvrir({});
  courte = await ouvrir({ MEDIA_REVOKE_SECRET: COURTE });
  suivanteCourte = await ouvrir({ MEDIA_REVOKE_SECRET_NEXT: COURTE });
  juste = await ouvrir({ MEDIA_REVOKE_SECRET: JUSTE });
  courteEtLongue = await ouvrir({ MEDIA_REVOKE_SECRET: COURTE, MEDIA_REVOKE_SECRET_NEXT: LONGUE });
}, LIMITE);
afterAll(async () => {
  for (const m of [nonPosee, courte, suivanteCourte, juste, courteEtLongue]) await m?.dispose();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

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

/** A photograph through the rider's private door: its ref. */
async function photo(m: Miniflare, remplissage: number): Promise<string> {
  const res = await (await m.getWorker('relais-coursier')).fetch('http://relais/media', { method: 'POST', body: jpeg(1280, 1280, 2_000, remplissage) } as never);
  const json = (await res.json()) as { ref?: unknown };
  if (res.status !== 201 || typeof json.ref !== 'string') throw new Error(`upload: ${res.status} ${JSON.stringify(json)}`);
  return json.ref;
}

/** The whole answer as a browser sees it: status, body and the headers it reads. */
async function retrait(m: Miniflare, cle: string | null, ref: string) {
  const res = await m.dispatchFetch('http://media/media/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cle === null ? {} : { 'X-Write-Key': cle }) },
    body: JSON.stringify({ ref }),
  });
  return {
    status: res.status,
    corps: await res.text(),
    cors: res.headers.get('Access-Control-Allow-Origin'),
    type: res.headers.get('Content-Type'),
  };
}

/** Is the photograph still where it was? The bucket's own word. */
async function present(m: Miniflare, ref: string): Promise<boolean> {
  return (await (await m.getR2Bucket('BUCKET')).head(ref)) !== null;
}

const NON = { status: 401, corps: JSON.stringify({ error: 'unauthorized' }), cors: '*', type: 'application/json' };

describe('the founder’s removal key has a floor of 32 characters', () => {
  it('the keys this suite configures are what their names say', () => {
    expect([COURTE.length, JUSTE.length, LONGUE.length]).toEqual([31, 32, 40]);
  });

  it('a key of 31 characters — as the key or as its next value — removes nothing, even for the caller who presents exactly it: the answer is byte for byte the one with no key set, and the photograph stays', async () => {
    const refCourte = await photo(courte, 0x21);
    const refSuivante = await photo(suivanteCourte, 0x22);
    const refNonPosee = await photo(nonPosee, 0x23);
    const sansCle = await retrait(nonPosee, COURTE, refNonPosee);
    expect(sansCle, 'the baseline is the refusal itself').toEqual(NON);
    expect({
      courte: await retrait(courte, COURTE, refCourte),
      suivanteCourte: await retrait(suivanteCourte, COURTE, refSuivante),
      rien: await retrait(courte, null, refCourte),
      encoreLa: [await present(courte, refCourte), await present(suivanteCourte, refSuivante)],
    }).toEqual({
      courte: sansCle,
      suivanteCourte: sansCle,
      rien: await retrait(nonPosee, null, refNonPosee),
      encoreLa: [true, true],
    });
  }, LIMITE);

  it('a key of exactly 32 characters removes; one character fewer does not', async () => {
    const ref = await photo(juste, 0x31);
    const moinsUn = await retrait(juste, JUSTE.slice(0, -1), ref);
    const encoreLa = await present(juste, ref);
    const parJuste = await retrait(juste, JUSTE, ref);
    expect({ moinsUn, encoreLa, parJuste: parJuste.status, partie: !(await present(juste, ref)) }).toEqual({
      moinsUn: NON,
      encoreLa: true,
      parJuste: 200,
      partie: true,
    });
  }, LIMITE);

  it('beside a short key, the long next value removes; the short one leaves the photograph where it was', async () => {
    const ref = await photo(courteEtLongue, 0x41);
    const parCourte = await retrait(courteEtLongue, COURTE, ref);
    const apresCourte = await present(courteEtLongue, ref);
    const parLongue = await retrait(courteEtLongue, LONGUE, ref);
    expect({ parCourte, apresCourte, parLongue: parLongue.status, apresLongue: await present(courteEtLongue, ref) }).toEqual({
      parCourte: NON,
      apresCourte: true,
      parLongue: 200,
      apresLongue: false,
    });
  }, LIMITE);
});
