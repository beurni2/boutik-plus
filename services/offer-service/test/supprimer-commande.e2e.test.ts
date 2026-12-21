import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { journalDeLOffre } from './journal-offre.js';

/**
 * NOT WHILE ONE OF ITS ORDERS IS STILL ON THE ROAD — on REAL workerd through
 * the combined bundle. A paid order keeps needing its product after payment:
 * the stock count, the return to sale of a refused unit. Deleting the product
 * under it left that order pointing at nothing. Now the delete is refused by
 * name while an order of THAT product is not finished, nothing is removed and
 * nothing is written; once the order ends, the same delete goes through.
 *
 * The ledger is asked, never the answer: the founder's inventory still lists
 * the product after the refusal, and its stock journal has not moved.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'supprimer-commande-'));
const WRITE_SECRET = 'test-offer-write-secret-supprimer';
const FULFILL_SECRET = 'test-fulfillment-write-secret-supprimer';
const OPS_SECRET = 'test-fulfillment-ops-secret-supprimer';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission, on each fresh book
const PV = 'pv-supprimer-pagne';
const PV_AUTRE = 'pv-supprimer-sandales';
const T0 = '2026-09-20T08:00:00.000Z';
const ORDER = 'ord-supprimer-1';

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: {
    OFFER_WRITE_SECRET: WRITE_SECRET,
    FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
    FULFILLMENT_OPS_SECRET: OPS_SECRET,
  },
});
let code = '';

afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown, auth = `Bearer ${OPS_SECRET}`) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
async function get(path: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, { headers: { Authorization: `Bearer ${OPS_SECRET}` } });
  return (await res.json()) as Record<string, unknown>;
}
const inventaire = async (pv: string) =>
  ((await get('/offers/inventaire'))['items'] as { productVersionId?: string }[]).some((i) => i.productVersionId === pv);
const journal = async (offerId: string) => (await journalDeLOffre(mf, offerId)).json['rows'];

const offre = (pv: string, n: string) => ({
  commandId: `seed-supprimer-${n}`, offerId: `offer-${pv}`,
  product: {
    id: pv, supplierId: SUPPLIER, version: 1, name: `Article ${n}`, productCode: `FASO-S${n}`, facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 3,
  asOf: T0,
  assets: PHOTOS,
});

beforeAll(async () => {
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  for (const [pv, n] of [[PV, '1'], [PV_AUTRE, '2']] as const) {
    const seeded = await post('/offers', offre(pv, n));
    expect(seeded.status, seeded.text).toBe(200);
  }
  const paid = await post('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${ORDER}`, correlation_id: `corr-${ORDER}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId: ORDER, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
    },
  }, `Bearer ${FULFILL_SECRET}`);
  expect(paid.status, paid.text).toBe(200);
});

describe('a product with an order still on the road cannot be deleted — refused by name, nothing removed, nothing written', () => {
  it('refused 409 commande_ouverte while its paid order is not finished; still in the inventory; the stock journal has not moved', async () => {
    const avant = await journal(`offer-${PV}`);
    const del = await post('/offers/delete', { commandId: 'del-1', offerId: `offer-${PV}`, productVersionId: PV });
    expect(`${del.status} ${del.json['error']}`, del.text).toBe('409 commande_ouverte');
    expect(await inventaire(PV)).toBe(true);
    expect(await journal(`offer-${PV}`)).toEqual(avant);
  });

  it('another product of his, with no order of its own, deletes as before', async () => {
    const del = await post('/offers/delete', { commandId: 'del-autre', offerId: `offer-${PV_AUTRE}`, productVersionId: PV_AUTRE });
    expect(`${del.status} ${del.json['status']}`, del.text).toBe('200 deleted');
    expect(await inventaire(PV_AUTRE)).toBe(false);
  });

  it('once the order has ended (his refusal), the same delete goes through', async () => {
    const refus = await post('/fulfillment/refuse', { orderId: ORDER }, `Bearer ${code}`);
    expect(refus.json['ok'], refus.text).toBe(true);
    const del = await post('/offers/delete', { commandId: 'del-2', offerId: `offer-${PV}`, productVersionId: PV });
    expect(`${del.status} ${del.json['status']}`, del.text).toBe('200 deleted');
    expect(await inventaire(PV)).toBe(false);
  });

  it('a replayed delete of a product already gone still answers as before (the walk is idempotent)', async () => {
    const del = await post('/offers/delete', { commandId: 'del-3', offerId: `offer-${PV}`, productVersionId: PV });
    expect(`${del.status} ${del.json['status']}`, del.text).toBe('200 idempotent');
  });
});

/**
 * A BOOK THAT DOES NOT ANSWER REFUSES THE DELETE. The product is published
 * with the real book (it must know the supplier); then the SAME stored state
 * is reopened with the book's binding on an object that has no open-orders
 * door at all (the offer class), so « is an order of this product on the
 * road? » gets no answer. The delete must not run blind: 503, and the product
 * is still in his inventory.
 */
describe('a book that does not answer refuses the delete — 503, nothing removed', () => {
  const persistMuet = mkdtempSync(join(tmpdir(), 'supprimer-muet-'));
  const bindings = { OFFER_WRITE_SECRET: WRITE_SECRET, FULFILLMENT_WRITE_SECRET: FULFILL_SECRET, FULFILLMENT_OPS_SECRET: OPS_SECRET };
  let muet: Miniflare | undefined;
  const appel = async (sur: Miniflare, path: string, body?: unknown) => {
    const res = await sur.dispatchFetch(`http://o${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS_SECRET}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
    return { status: res.status, text, json };
  };
  const liste = async (sur: Miniflare) =>
    ((await appel(sur, '/offers/inventaire')).json['items'] as { productVersionId?: string }[]).some((i) => i.productVersionId === PV);

  beforeAll(async () => {
    const vrai = new Miniflare({ modules: true, scriptPath: SCRIPT, durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' }, serviceBindings: { MEDIA_PHOTO: gardePhotos }, durableObjectsPersist: persistMuet, bindings });
    expect((await admettre(vrai, OPS_SECRET, 'Awa Ouédraogo')).supplierId).toBe(SUPPLIER);
    const seeded = await appel(vrai, '/offers', offre(PV, '9'));
    expect(seeded.status, seeded.text).toBe(200);
    await vrai.dispose();
    muet = new Miniflare({ modules: true, scriptPath: SCRIPT, durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'OfferDO' }, serviceBindings: { MEDIA_PHOTO: gardePhotos }, durableObjectsPersist: persistMuet, bindings });
  });
  afterAll(async () => {
    await muet?.dispose();
    rmSync(persistMuet, { recursive: true, force: true });
  });

  it('the delete answers 503 and the product is still listed', async () => {
    expect(await liste(muet!), 'the published product carried over (control)').toBe(true);
    const del = await appel(muet!, '/offers/delete', { commandId: 'del-muet', offerId: `offer-${PV}`, productVersionId: PV });
    expect(del.status, del.text).toBe(503);
    expect(await liste(muet!), 'the product left while the book was silent').toBe(true);
  });
});
