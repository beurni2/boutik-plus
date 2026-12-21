import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * THE FOUNDER'S BOARD ROW CARRIES THE BUYER'S DOOR REFUSAL.
 *
 * The book keeps the door refusal as its own mark (`porterefus:`), and the
 * supplier's own list already folds it into her row. The founder's board row —
 * the whole-book read and a page of it, built by one builder — carries it too,
 * so his console files such an order by the book's own marks, never by
 * « prêt » alone.
 *
 * Here the stall check never reached the book (no handover mark), which is the
 * one case where « prêt » would be the row's last mark. The real offer Worker
 * under Miniflare; the rows are read through the founder's own doors.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'carnet-porte-'));
const OPS = 'test-fulfillment-ops-secret-carnet-porte';
const INTAKE = 'test-fulfillment-write-secret-carnet-porte';
const T0 = '2026-12-01T08:00:00.000Z';
const PV = 'pv-carnet-porte';
const ORDER = 'ord-carnet-porte-1';

let mf: Miniflare;
let code = '';

async function post(path: string, body: unknown, bearer: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}
async function get(path: string, bearer: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, { headers: { Authorization: `Bearer ${bearer}` } });
  return (await res.json()) as Record<string, unknown>;
}
const ligne = async (path: string, bearer: string) =>
  ((await get(path, bearer))['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === ORDER);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_WRITE_SECRET: INTAKE, FULFILLMENT_OPS_SECRET: OPS },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  code = admis.code;
  const seed = await post('/offers', {
    commandId: 'seed-carnet-porte', offerId: `offer-${PV}`,
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Pagne', productCode: 'CP-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
      effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 10, assets: PHOTOS, asOf: T0,
  }, OPS);
  expect(seed.status, seed.text).toBe(200);
  const paye = await post('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `oc-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId: ORDER, productVersionId: PV, offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 10_000 },
  }, INTAKE);
  expect(paye.status, paye.text).toBe(200);
  expect((await post('/fulfillment/accept', { orderId: ORDER }, code)).status).toBe(200);
  const ch = await post('/fulfillment/ready/challenge', { orderId: ORDER }, code);
  const pret = await post('/fulfillment/ready', {
    orderId: ORDER, photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  }, code);
  expect(pret.status, pret.text).toBe(200);
  // The buyer refuses at her door; Séra's fact reaches the book.
  const porte = await post('/fulfillment/delivery-refused', {
    name: 'delivery.refused.v1',
    envelope: { command_id: `door-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 9, actor: 'sera:custody', serverTime: T0, version: 'v1' },
    payload: { order_id: ORDER, task_id: `task-${ORDER}`, family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true },
  }, INTAKE);
  expect(porte.status, porte.text).toBe(200);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('the founder\'s board row carries the buyer\'s door refusal', () => {
  it('her own list has the mark (the book holds it)', async () => {
    const sienne = await ligne('/fulfillment/mine', code);
    expect((sienne?.['fulfillment'] as Record<string, unknown> | undefined)?.['refuseePorteAt'], JSON.stringify(sienne)).toBe(T0);
  });

  it('the whole-book read: the row says the door refusal, at the book\'s instant', async () => {
    const sa = await ligne('/fulfillment/orders', OPS);
    expect((sa?.['fulfillment'] as Record<string, unknown> | undefined)?.['refuseePorteAt'], JSON.stringify(sa)).toBe(T0);
  });

  it('a page of the book: the same row, the same mark', async () => {
    const sa = await ligne('/fulfillment/orders?limit=100', OPS);
    expect((sa?.['fulfillment'] as Record<string, unknown> | undefined)?.['refuseePorteAt'], JSON.stringify(sa)).toBe(T0);
  });
});
