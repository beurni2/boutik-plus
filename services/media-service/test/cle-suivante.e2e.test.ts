import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * A KEY CHANGES WITH NO GAP — the key this Worker CHECKS, on real workerd
 * (Execution Contract §11, « overlapping windows »).
 *
 * The media Worker checks one key, presented as `X-Write-Key`:
 *   · MEDIA_REVOKE_SECRET  — the founder's byte cleanup, `/media/revoke`.
 * It also accepts MEDIA_REVOKE_SECRET_NEXT while that is set: set it beside
 * the key · move the sender · put the new value in the key · delete the
 * twin — nothing refused between.
 *
 * PORTE-PUBLIQUE-FERMEE — the upload key it also checked, MEDIA_WRITE_SECRET,
 * went with the public upload door: every road it gated is answered as a road
 * this Worker does not have, so a value still set under that name, or under
 * its twin, opens nothing. Both stay set below on purpose, as on a Worker
 * whose old key has not been deleted yet.
 *
 * Same header for every value: so the proof that matters most here is that
 * the old upload key never opens the founder's door. Driven against the REAL
 * bundle (`dist/worker/worker.mjs`, built by `pretest`) with an R2 binding,
 * under the deployed compatibility date; the outcome of an act is asked of
 * the bucket (read the photograph back, then find it gone), never believed
 * from the response.
 */

const LIMITE = 30_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
const UN_401 = JSON.stringify({ error: 'unauthorized' });
const NULLE_PART = JSON.stringify({ service: 'media-service', status: 'not_found' });

const RETRAIT = { env: 'MEDIA_REVOKE_SECRET', ancienne: 'test-retrait-ancienne-b11-kkkkkk', nouvelle: 'test-retrait-nouvelle-b11-kkkkkk' } as const;
/** The old upload key and its twin, still set on the Worker: they open nothing. */
const ECRITURE = { env: 'MEDIA_WRITE_SECRET', ancienne: 'test-ecriture-ancienne-b11', nouvelle: 'test-ecriture-nouvelle-b11' } as const;

interface Porte {
  readonly methode: 'POST' | 'PUT';
  readonly chemin: string;
  readonly corps: string;
}

/** The one door behind a key gate (worker/index.ts). */
const PORTE_RETRAIT: Porte = { methode: 'POST', chemin: '/media/revoke', corps: '{}' };
/** Every road the old upload key gated: none is a road any more. */
const FERMEES: readonly Porte[] = [
  { methode: 'POST', chemin: '/media', corps: 'pas-une-image' },
  { methode: 'POST', chemin: '/media/video', corps: 'pas-une-video' },
  { methode: 'POST', chemin: '/media/audio', corps: 'pas-un-son' },
  { methode: 'POST', chemin: '/media/thumb', corps: 'pas-une-vignette' },
  { methode: 'PUT', chemin: '/media', corps: 'x' },
];

/** Séra's service: forwards a rider's photograph to `PreuveCoursier`, the one way a photograph enters here. */
const RELAIS = `
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    return env.MEDIA_PREUVE.fetch(new Request('https://media' + u.pathname, { method: request.method, body: await request.arrayBuffer() }));
  },
};`;
const MODULES = [{ type: 'ESModule' as const, path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }];
const dossiers: string[] = [];

function worker(bindings: Record<string, string>): Miniflare {
  const d = mkdtempSync(join(tmpdir(), 'cle-suivante-media-'));
  dossiers.push(d);
  return new Miniflare({
    r2Persist: d,
    workers: [
      { name: 'media-service', modules: MODULES, compatibilityDate: COMPAT, r2Buckets: { BUCKET: 'cle-suivante-bucket' }, bindings },
      {
        name: 'relais-coursier',
        modules: [{ type: 'ESModule', path: 'relais.mjs', contents: RELAIS }],
        compatibilityDate: COMPAT,
        serviceBindings: { MEDIA_PREUVE: { name: 'media-service', entrypoint: 'PreuveCoursier' } },
      },
    ],
  });
}

const ANCIENNE_ECRITURE = { [ECRITURE.env]: ECRITURE.ancienne, [`${ECRITURE.env}_NEXT`]: ECRITURE.nouvelle };
/** During a change: the key and its twin set, beside the old upload key and its twin. */
const pendant = worker({ [RETRAIT.env]: RETRAIT.ancienne, [`${RETRAIT.env}_NEXT`]: RETRAIT.nouvelle, ...ANCIENNE_ECRITURE });
/** After the change: the new value in the key, its twin deleted; the old upload key still set. */
const apres = worker({ [RETRAIT.env]: RETRAIT.nouvelle, ...ANCIENNE_ECRITURE });

afterAll(async () => {
  await pendant.dispose();
  await apres.dispose();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

/** `null` = no X-Write-Key header at all. */
async function frapper(mf: Miniflare, methode: string, chemin: string, cle: string | null, corps: BodyInit) {
  const res = await mf.dispatchFetch(`http://m${chemin}`, {
    method: methode,
    headers: cle === null ? {} : { 'X-Write-Key': cle },
    body: corps,
  });
  return { status: res.status, texte: await res.text() };
}

/** ASK THE BUCKET: every key it holds right now. */
const cles = async (mf: Miniflare): Promise<string[]> => (await (await mf.getR2Bucket('BUCKET')).list()).objects.map((o) => o.key);

/** A baseline JPEG frame of exactly `total` bytes declaring `width`×`height` (the upload validator's own reading). */
function jpeg(width: number, height: number, total: number): Uint8Array {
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
  out.fill(0x12, tete.length, total - 2);
  out[total - 2] = 0xff;
  out[total - 1] = 0xd9;
  return out;
}

describe(`${RETRAIT.env} — during a change (${RETRAIT.env} and ${RETRAIT.env}_NEXT both set)`, () => {
  const porte = PORTE_RETRAIT;
  it(`${porte.methode} ${porte.chemin}: the next value gets exactly the answer the current value gets`, async () => {
    const actuelle = await frapper(pendant, porte.methode, porte.chemin, RETRAIT.ancienne, porte.corps);
    expect(actuelle.status, actuelle.texte).not.toBe(401);
    const suivante = await frapper(pendant, porte.methode, porte.chemin, RETRAIT.nouvelle, porte.corps);
    expect(suivante.status, suivante.texte).toBe(actuelle.status);
    expect(suivante.texte).toBe(actuelle.texte);
  }, LIMITE);

  it(`${porte.methode} ${porte.chemin}: any other value, an empty one, none, and both values of the old upload key get the one 401`, async () => {
    for (const [quoi, valeur] of [
      ['another value', 'test-ni-ancienne-ni-nouvelle-b11'],
      ['an empty value', ''],
      ['no header', null],
      [ECRITURE.env, ECRITURE.ancienne],
      [`${ECRITURE.env}_NEXT`, ECRITURE.nouvelle],
    ] as const) {
      const r = await frapper(pendant, porte.methode, porte.chemin, valeur, porte.corps);
      expect(r.status, `${quoi} → ${r.texte}`).toBe(401);
      expect(r.texte, quoi).toBe(UN_401);
    }
  }, LIMITE);
});

describe(`${RETRAIT.env} — after the change (the new value in ${RETRAIT.env}, ${RETRAIT.env}_NEXT deleted)`, () => {
  const porte = PORTE_RETRAIT;
  it(`${porte.methode} ${porte.chemin}: the old value, an empty one and none get the one 401; the new value passes`, async () => {
    for (const [quoi, valeur] of [
      ['the old value', RETRAIT.ancienne],
      ['an empty value', ''],
      ['no header', null],
    ] as const) {
      const r = await frapper(apres, porte.methode, porte.chemin, valeur, porte.corps);
      expect(r.status, `${quoi} → ${r.texte}`).toBe(401);
      expect(r.texte, quoi).toBe(UN_401);
    }
    const nouvelle = await frapper(apres, porte.methode, porte.chemin, RETRAIT.nouvelle, porte.corps);
    expect(nouvelle.status, nouvelle.texte).not.toBe(401);
  }, LIMITE);
});

describe(`${ECRITURE.env} — still set, it opens no road (PORTE-PUBLIQUE-FERMEE)`, () => {
  for (const porte of FERMEES) {
    it(`${porte.methode} ${porte.chemin}: both upload values, both revoke values and none find the road this Worker does not have — nothing stored`, async () => {
      for (const mf of [pendant, apres]) {
        const avant = await cles(mf);
        for (const [quoi, valeur] of [
          [ECRITURE.env, ECRITURE.ancienne],
          [`${ECRITURE.env}_NEXT`, ECRITURE.nouvelle],
          [RETRAIT.env, RETRAIT.ancienne],
          [`${RETRAIT.env}_NEXT`, RETRAIT.nouvelle],
          ['no header', null],
        ] as const) {
          const r = await frapper(mf, porte.methode, porte.chemin, valeur, porte.corps);
          expect([r.status, r.texte], quoi).toEqual([404, NULLE_PART]);
        }
        expect(await cles(mf), 'ASK THE BUCKET: nothing stored').toEqual(avant);
      }
    }, LIMITE);
  }
});

describe('the bucket, not the response: an act done with the next value', () => {
  it('a photograph dropped through the rider\'s door is read back; revoked with the revoke NEXT value, it is gone', async () => {
    const octets = jpeg(1280, 1280, 2_000);
    const envoi = await (await pendant.getWorker('relais-coursier')).fetch('http://relais/media', { method: 'POST', body: octets } as never);
    const texte = await envoi.text();
    expect(envoi.status, texte).toBe(201);
    const ref = (JSON.parse(texte) as { ref: string }).ref;

    const lu = await pendant.dispatchFetch(`http://m/${ref}`);
    expect(lu.status).toBe(200);
    expect(new Uint8Array(await lu.arrayBuffer())).toEqual(octets);

    const retrait = await frapper(pendant, 'POST', '/media/revoke', RETRAIT.nouvelle, JSON.stringify({ ref }));
    expect(retrait.status, retrait.texte).toBe(200);
    const apresRetrait = await pendant.dispatchFetch(`http://m/${ref}`);
    expect(apresRetrait.status).toBe(404);
    await apresRetrait.arrayBuffer();
  }, LIMITE);
});
