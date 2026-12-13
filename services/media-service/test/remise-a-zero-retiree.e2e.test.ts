import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The fresh start is over (founder's card 2026-12-13, « Yes, remove them »):
 * the erase door, its run and its driver are gone. Asked of the REAL bundle
 * under workerd: even with the old one-run key set on the Worker, the door's
 * address answers exactly what an address that never existed answers, and a
 * photo in the bucket stays.
 */

const LIMIT = 60_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const COMPAT = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'))?.[1];
if (COMPAT === undefined) throw new Error('wrangler.toml has no compatibility_date');
const WRITE = 'test-media-write-retiree';
const REVOKE = 'test-media-revoke-retiree-kkkkkkkkkkkk';
const RESTAURATION = 'test-media-restauration-retiree-ssssssss';
const ANCIENNE = 'test-retiree-ancienne-cle-media';
const PHOTO = 'products/F-0001/pv-retiree/p.jpg';

const dir = mkdtempSync(join(tmpdir(), 'media-retiree-'));
const mf = new Miniflare({
  r2Persist: dir,
  modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(BUNDLE, 'utf8') }],
  compatibilityDate: COMPAT,
  r2Buckets: { BUCKET: 'retiree-bucket' },
  bindings: { MEDIA_WRITE_SECRET: WRITE, MEDIA_REVOKE_SECRET: REVOKE, RESTAURATION_CLE: RESTAURATION, REMISE_A_ZERO_CLE: ANCIENNE },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(dir, { recursive: true, force: true });
}, LIMIT);

async function poste(chemin: string, cle: string, corps?: unknown): Promise<{ status: number; text: string }> {
  const res = await mf.dispatchFetch(`http://media${chemin}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(corps !== undefined ? { body: JSON.stringify(corps) } : {}),
  });
  return { status: res.status, text: await res.text() };
}

describe('the fresh-start door is gone from media-service', () => {
  it(
    'with the old key still set, its address answers as an address that never existed, and the photo stays',
    async () => {
      await mf.ready;
      const bucket = await mf.getR2Bucket('BUCKET');
      await bucket.put(PHOTO, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));

      // The photo service never had a path inside an object: the door lived at this one address only.
      for (const cle of [ANCIENNE, REVOKE, WRITE, RESTAURATION]) {
        for (const corps of [{ action: 'vider-photos' }, { action: 'compter-photos' }, { action: 'compter-photos', curseur: 'x' }]) {
          expect(await poste('/ops/remise-a-zero', cle, corps), corps.action).toStrictEqual(await poste('/ops/porte-qui-n-a-jamais-existe', cle, corps));
        }
      }
      expect(await bucket.head(PHOTO), 'the photo is still there').not.toBeNull();
    },
    LIMIT,
  );

  it('its run and its driver are gone from the repository', () => {
    expect(existsSync(join(ROOT, '.github', 'workflows', 'remise-a-zero.yml'))).toBe(false);
    expect(existsSync(join(ROOT, 'scripts', 'remise-a-zero.mjs'))).toBe(false);
  });
});
