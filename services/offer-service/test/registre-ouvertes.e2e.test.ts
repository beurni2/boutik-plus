import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * THE SUPPLIER LIST'S OPEN COUNT MOVES WHEN AN ORDER ENDS BY A LOST PARCEL.
 *
 * The book keeps each supplier's open-order count in memory, built at a list
 * read and dropped at any write that names an order or a mark ending one.
 * `registre-ouvertes.test.ts` proves it over a counting storage double for
 * the register and the delivery; this proves it on the real Worker for an
 * order that ends another way: Séra declares its parcel lost (`package.lost.v1`,
 * relayed by Shop+ on the intake key).
 *
 * The real offer Worker under Miniflare; the count is asked of the founder's
 * own supplier list, read before and after.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'registre-ouvertes-'));
const OPS = 'test-fulfillment-ops-secret-ouvertes';
const INTAKE = 'test-fulfillment-write-secret-ouvertes';
const T0 = '2026-12-08T08:00:00.000Z';
const PV = 'pv-ouvertes';
const ORDER = 'ord-ouvertes-1';

let mf: Miniflare;
let supplierId = '';

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

async function ouvertes(): Promise<unknown> {
  const r = await appel('GET', '/fulfillment/supplier-codes', null, OPS);
  expect(r.status, r.text).toBe(200);
  return (r.json['codes'] as Record<string, unknown>[]).find((c) => c['supplierId'] === supplierId)?.['commandesOuvertes'];
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  supplierId = admis.supplierId;
  const seed = await appel('POST', '/offers', {
    commandId: 'seed-ouvertes', offerId: `offer-${PV}`,
    product: {
      id: PV, supplierId, version: 1, name: 'Pagne', productCode: 'OU-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 3, assets: PHOTOS, asOf: T0,
  }, OPS);
  expect(seed.status, seed.text).toBe(200);
  const paye = await appel('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId: ORDER, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  }, INTAKE);
  expect(paye.status, paye.text).toBe(200);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('the supplier list read, around a parcel Séra declared lost', () => {
  it('read, the order ends by a lost parcel, read again: the count moved', async () => {
    expect(await ouvertes(), 'the paid order is open').toBe(1);
    const perdu = await appel('POST', '/fulfillment/package-lost', {
      name: 'package.lost.v1',
      envelope: { command_id: `perdu-${ORDER}`, correlation_id: `corr-perdu-${ORDER}`, aggregateVersion: 1, actor: 'sera:custody', serverTime: T0, version: 'v1' },
      payload: { orderId: ORDER, at: T0 },
    }, INTAKE);
    expect(perdu.status, perdu.text).toBe(200);
    expect(await ouvertes(), 'a lost parcel still counted open').toBe(0);
  }, 30_000);
});
