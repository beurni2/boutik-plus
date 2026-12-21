import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ A PUBLISH THAT STOPS HALFWAY LEAVES NOTHING THE ERASE CANNOT REACH ═══
 *
 * A product is three writes in three objects (its record, the pointer from
 * its product version, its row in the list), with no transaction across them.
 * « Supprimer définitivement » finds a supplier's products through the list,
 * so the row is written FIRST: whatever step a publish stops at, the erase
 * still reaches what was written.
 *
 * The real offer Worker under Miniflare. ONE STATED FAULT, for two named
 * offers only: the list's add door throws for « offer-moitie-liste », and the
 * version pointer door throws for « offer-moitie-pointeur ». Every other door,
 * and every other offer, is the real Worker. After the supplier is cut off and
 * erased, the stored records are read with the Worker stopped.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'publication-moitie-'));
const OPS = 'test-fulfillment-ops-secret-moitie';
const T0 = '2026-12-08T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const LISTE = 'offer-moitie-liste';
const POINTEUR = 'offer-moitie-pointeur';
const ENTIER = 'offer-entier';

const ENTREE = `
import worker, { FulfillmentDO, OfferDO as Vrai } from './worker.mjs';
export { FulfillmentDO };
export default worker;
export class OfferDO extends Vrai {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === 'PUT' && (pathname === '/index/add' || pathname === '/pointer')) {
      const corps = await request.clone().json().catch(() => ({}));
      if (pathname === '/index/add' && corps.offerId === '${LISTE}') throw new Error('the list cannot be reached');
      if (pathname === '/pointer' && corps.offerId === '${POINTEUR}') throw new Error('the pointer cannot be reached');
    }
    return super.fetch(request);
  }
}
`;

let mf: Miniflare | undefined = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'entree.mjs', contents: ENTREE },
    { type: 'ESModule', path: 'worker.mjs', contents: readFileSync(SCRIPT, 'utf8') },
  ],
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS },
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function ops(path: string, body: unknown): Promise<{ status: number; text: string }> {
  try {
    const res = await mf!.dispatchFetch(`http://o${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    return { status: 0, text: String(err) };
  }
}

const seed = (offerId: string) => ({
  commandId: `seed-${offerId}`,
  offerId,
  product: {
    id: `pv-${offerId}`, supplierId: SUPPLIER, version: 1, name: `Pagne ${offerId}`, productCode: offerId.toUpperCase(), facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: `pv-${offerId}`, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
    effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 3,
  assets: PHOTOS,
  asOf: T0,
});

/** Every stored product record, read from disk with the Worker stopped. */
function fiches(dir: string): { offerId: string; supplierId: string }[] {
  const fichiers: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else fichiers.push(p);
    }
  };
  marcher(dir);
  const out: { offerId: string; supplierId: string }[] = [];
  for (const f of fichiers.filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare("select key, value from _cf_KV where key = 'offer-entry'").all() as unknown as { value: Uint8Array }[]) {
        const e = deserialize(Buffer.from(r.value)) as { offerId: string; product: { supplierId: string } };
        out.push({ offerId: e.offerId, supplierId: e.product.supplierId });
      }
    } finally {
      db.close();
    }
  }
  return out;
}

beforeAll(async () => {
  expect((await admettre(mf!, OPS, 'Fournisseur Test Un')).supplierId).toBe(SUPPLIER);
});

describe('a publish that stops halfway', () => {
  it('each of the three publishes is tried; the healthy one is published', async () => {
    const entier = await ops('/offers', seed(ENTIER));
    expect(entier.status, entier.text).toBe(200);
    expect(JSON.parse(entier.text)).toMatchObject({ status: 'created' });
    // The two faulted publishes do not answer « created »; what they wrote is the question below.
    for (const id of [LISTE, POINTEUR]) {
      const r = await ops('/offers', seed(id));
      expect(r.status === 200 && r.text.includes('"created"'), `${id}: ${r.status} ${r.text}`).toBe(false);
    }
  });

  it('the supplier is cut off and erased', async () => {
    expect((await ops('/fulfillment/supplier-code/revoke', { supplierId: SUPPLIER })).status).toBe(200);
    const efface = await ops('/fulfillment/supplier/effacer', { supplierId: SUPPLIER });
    expect(efface.status, efface.text).toBe(200);
  });

  it('ASK THE STORE: no product record of his is left, whatever step its publish stopped at', async () => {
    await mf!.dispose();
    mf = undefined;
    expect(fiches(persist).filter((f) => f.supplierId === SUPPLIER).map((f) => f.offerId).sort()).toEqual([]);
  });
});
