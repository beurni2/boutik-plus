import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ ONE ORDER NUMBER, ONE PRODUCT: A PAID-ORDER MESSAGE TAKES A UNIT ONLY FROM ITS OWN ORDER'S PRODUCT ═══
 *
 * Shop+ tells this book an order is paid (`order.confirmed.v1`), and a unit
 * leaves the product's counter. The book keeps the first message for each
 * order number. A second message under the same number naming ANOTHER
 * product is not that order: it is refused by name (409
 * `order_other_product`) and takes no unit from anything. The same message
 * again (same order, same product) stays what it was: absorbed, nothing
 * taken twice.
 *
 * The real offer Worker under Miniflare; the counter is asked through the
 * read Shop+ sells from, and the order through the founder's board.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'numero-commande-produit-'));
const OPS = 'test-fulfillment-ops-secret-numero-produit';
const INTAKE = 'test-fulfillment-write-secret-numero-produit';
const READ = 'test-supply-read-secret-numero-produit';
const SUPPLIER = 'F-0001';
const T0 = '2026-12-08T08:00:00.000Z';

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const payee = (orderId: string, pv: string) =>
  appel('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}-${pv}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  }, INTAKE);
const enVente = async (pv: string): Promise<number> => {
  const r = await appel('GET', `/supply-projection/${pv}`, null, READ);
  expect(r.status, r.text).toBe(200);
  return (r.json['value'] as { available: number }).available;
};

beforeAll(async () => {
  expect((await admettre(mf, OPS, 'Awa Ouédraogo')).supplierId).toBe(SUPPLIER);
  for (const pv of ['pv-num-a', 'pv-num-b']) {
    const r = await appel('POST', '/offers', {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`,
      product: {
        id: pv, supplierId: SUPPLIER, version: 1, name: `Pagne ${pv}`, productCode: pv.toUpperCase(), facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 5, assets: PHOTOS, asOf: new Date().toISOString(),
    }, OPS);
    expect(r.status, r.text).toBe(200);
  }
}, 60_000);

describe('a paid-order message under a number the book already holds', () => {
  it('the first message registers and takes one unit of its product', async () => {
    const r = await payee('ord-num-1', 'pv-num-a');
    expect(r.json, r.text).toEqual({ ok: true, status: 'registered' });
    expect(await enVente('pv-num-a')).toBe(4);
  });

  it('the same message again is absorbed and takes nothing more', async () => {
    const r = await payee('ord-num-1', 'pv-num-a');
    expect(r.json, r.text).toEqual({ ok: true, status: 'duplicate' });
    expect(await enVente('pv-num-a')).toBe(4);
  });

  it('the same number naming another product is refused by name, and takes no unit from either product', async () => {
    const r = await payee('ord-num-1', 'pv-num-b');
    // One look at all three, so a red names every one that is wrong.
    expect({ status: r.status, json: r.json, enVenteB: await enVente('pv-num-b'), enVenteA: await enVente('pv-num-a') }, r.text)
      .toEqual({ status: 409, json: { ok: false, reason: 'order_other_product' }, enVenteB: 5, enVenteA: 4 });
    const board = await appel('GET', '/fulfillment/orders', null, OPS);
    const rows = (board.json['orders'] as Record<string, unknown>[]).filter((o) => o['orderId'] === 'ord-num-1');
    expect(rows.map((o) => o['productVersionId']), 'the book still holds the first order as it was').toEqual(['pv-num-a']);
  });
});
