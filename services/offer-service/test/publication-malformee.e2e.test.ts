import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ A PUBLISH THE BOOK CALLS MALFORMED LEAVES NO INDEX ROW BEHIND ═══
 *
 * A publish writes the index row first, then asks the offer's own record to be
 * created, so « Supprimer définitivement » reaches whatever a publish managed
 * to write. When the record is NOT created, the row must go again — or it
 * names a supplier's product that never existed, and outlives his erase.
 *
 * A refused create already cleaned its row. A create the record calls
 * malformed (here: no price draft) did not. The real offer Worker under
 * Miniflare; the outcome is asked of the index's own store, never of the
 * publish's answer. Every name here is a test value.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'publication-malformee-'));
const OPS = 'test-fulfillment-ops-secret-malformee';
const T0 = '2026-12-08T08:00:00.000Z';

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: 'test-fulfillment-write-secret-malformee' },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown): Promise<{ status: number; text: string }> {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

type Rangee = { offerId: string; productVersionId: string; supplierId?: string };
/** THE STORE: the index's own rows. */
async function index(): Promise<Rangee[]> {
  const OFFER = await mf.getDurableObjectNamespace('OFFER');
  const res = await OFFER.get(OFFER.idFromName('index')).fetch('https://do/index');
  return (await res.json()) as Rangee[];
}

const produit = (supplierId: string, pv: string) => ({
  id: pv, supplierId, version: 1, name: `Produit ${pv}`, productCode: pv.slice(0, 20), facts: {},
  category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
});
const draft = (pv: string) => ({
  productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
  effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
});

let supplierId = '';
beforeAll(async () => {
  supplierId = (await admettre(mf, OPS, 'Fournisseur Test Malformé')).supplierId;
  const bon = await post('/offers', {
    commandId: 'seed-offer-bon', offerId: 'offer-bon', product: produit(supplierId, 'pv-bon'), draft: draft('pv-bon'), available: 2, asOf: T0,
  });
  expect(bon.status, bon.text).toBe(200);
}, 60_000);

describe('a malformed publish on the real offer Worker', () => {
  it('is answered malformed, and the index keeps no row for that offer', async () => {
    // A product the router accepts, with no price draft: the record calls it malformed.
    const mal = await post('/offers', { commandId: 'seed-offer-mal', offerId: 'offer-mal', product: produit(supplierId, 'pv-mal'), asOf: T0 });
    expect(mal.status, mal.text).toBe(400);
    expect(JSON.parse(mal.text)).toEqual({ error: 'malformed' });

    const rangees = await index();
    expect(rangees.map((r) => r.offerId), 'ASK THE STORE: a row names an offer that was never created').not.toContain('offer-mal');
    expect(rangees.map((r) => r.offerId), 'the good publish keeps its row').toContain('offer-bon');
  });

  it('a supplier erase afterwards leaves no row of his in the index', async () => {
    const coupe = await post('/fulfillment/supplier-code/revoke?limit=20', { supplierId });
    expect(coupe.status, coupe.text).toBe(200);
    const efface = await post('/fulfillment/supplier/effacer', { supplierId });
    expect(efface.status, efface.text).toBe(200);
    expect(JSON.parse(efface.text)).toMatchObject({ ok: true, supprimes: 1 });

    const siennes = (await index()).filter((r) => r.supplierId === supplierId || r.offerId === 'offer-mal' || r.offerId === 'offer-bon');
    expect(siennes, 'ASK THE STORE: a row of his outlived the erase').toEqual([]);
  });
});
