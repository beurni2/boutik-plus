import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ « RETIRER »: THE « PRÊT » PHOTO LEAVES WITH ITS ORDER ═══
 *
 * The photo a supplier attaches to « Produit prêt » is kept on the order's
 * readiness row. « Retirer » deletes that row; the photograph itself can only
 * be destroyed by the founder's console, with the photo key this Worker never
 * holds. So the answer hands the console what it must destroy — the same road
 * « Effacer le fournisseur » already takes for his catalogue (`refs`).
 *
 * The real offer Worker under Miniflare; the answer is checked against the
 * readiness row the Worker itself serves before the retire.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'retirer-photo-'));
const OPS = 'test-fulfillment-ops-secret-retirer-photo';
const INTAKE = 'test-fulfillment-write-secret-retirer-photo';
const T0 = '2026-12-08T08:00:00.000Z';
const PV = 'pv-retirer-photo';
const PHOTO = { ref: 'media/5d2c9a4e-7b1f-4c3e-9a6d-2f8e1b0c7d43', sha256: 'c'.repeat(64), mimeType: 'image/jpeg' };

let mf: Miniflare | undefined;
let code = '';
let supplierId = '';

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const post = (path: string, body: unknown, cle: string = OPS) => appel('POST', path, body, cle);

const payer = (orderId: string, pkg?: { packageId: string; orderIds: string[] }) => post('/fulfillment/order-confirmed', {
  name: 'order.confirmed.v1',
  envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
  payload: {
    orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000,
    ...(pkg !== undefined ? { package: pkg } : {}),
  },
}, INTAKE);

const livrer = (orderId: string) => post('/fulfillment/delivered', {
  name: 'delivery.validated.v1',
  envelope: { command_id: `delivered-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 12, actor: 'sera:custody', serverTime: T0, version: 'v1' },
  payload: { order_id: orderId, task_id: `task-${orderId}`, validation_id: `val-${orderId}`, result: 'validated', settlement_eligibility: true, supplier_ref: supplierId },
}, INTAKE);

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
  code = admis.code;
  supplierId = admis.supplierId;
  const r = await post('/offers', {
    commandId: 'seed-retirer-photo',
    offerId: 'offer-retirer-photo',
    product: {
      id: PV, supplierId, version: 1, name: 'Pagne bleu', productCode: 'RP-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 6,
    assets: PHOTOS,
    asOf: T0,
  });
  expect(r.status, r.text).toBe(200);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('« Retirer » hands back the « prêt » photo it takes away', () => {
  it('a delivered order made ready with a photo: the answer names that photo', async () => {
    const ORDER = 'ord-retirer-photo-1';
    expect((await payer(ORDER)).status).toBe(200);
    expect((await post('/fulfillment/accept', { orderId: ORDER }, code)).json['ok']).toBe(true);
    const ch = await post('/fulfillment/ready/challenge', { orderId: ORDER }, code);
    expect(ch.json['ok'], ch.text).toBe(true);
    const pret = await post('/fulfillment/ready', {
      orderId: ORDER, photoRef: PHOTO, readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: T0,
    }, code);
    expect(pret.json['status'], pret.text).toBe('ready');
    const d = await livrer(ORDER);
    expect(d.status, d.text).toBe(200);

    // The photo the Worker itself holds for this order, asked before the retire.
    const preuve = await appel('GET', `/fulfillment/order-evidence?orderId=${ORDER}`, null, OPS);
    expect(preuve.json['photoRef'], preuve.text).toEqual(PHOTO);

    const r = await post('/fulfillment/order/retirer', { orderId: ORDER });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toEqual({ ok: true, status: 'retire', orderId: ORDER, refs: [PHOTO.ref] });

    const apres = await appel('GET', `/fulfillment/order-evidence?orderId=${ORDER}`, null, OPS);
    expect(apres.status, 'the readiness row outlived the retire').toBe(404);
  });

  it('a delivered order never made ready: the answer names no photo', async () => {
    const ORDER = 'ord-retirer-photo-2';
    expect((await payer(ORDER)).status).toBe(200);
    expect((await livrer(ORDER)).status).toBe(200);
    const r = await post('/fulfillment/order/retirer', { orderId: ORDER });
    expect(r.json, r.text).toEqual({ ok: true, status: 'retire', orderId: ORDER });
  });

  it('a parcel of two made ready with ONE photo: the first retire keeps it (the other article still names it), the last one hands it back', async () => {
    const A = 'ord-retirer-colis-a';
    const B = 'ord-retirer-colis-b';
    const COLIS = { packageId: 'col-retirer-photo', orderIds: [A, B] };
    const PARTAGEE = { ref: 'media/7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918', sha256: 'e'.repeat(64), mimeType: 'image/jpeg' };
    for (const o of [A, B]) {
      expect((await payer(o, COLIS)).status).toBe(200);
      expect((await post('/fulfillment/accept', { orderId: o }, code)).json['ok']).toBe(true);
    }
    const ch = await post('/fulfillment/ready/challenge', { orderId: A }, code);
    expect(ch.json['ok'], ch.text).toBe(true);
    for (const o of [A, B]) {
      const pret = await post('/fulfillment/ready', {
        orderId: o, photoRef: PARTAGEE, readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: T0,
      }, code);
      expect(pret.json['status'], `${o}: ${pret.text}`).toBe('ready');
      expect((await livrer(o)).status).toBe(200);
    }

    const premier = await post('/fulfillment/order/retirer', { orderId: A });
    expect(premier.json, premier.text).toEqual({ ok: true, status: 'retire', orderId: A });
    const reste = await appel('GET', `/fulfillment/order-evidence?orderId=${B}`, null, OPS);
    expect(reste.json['photoRef'], 'the other article still shows its photo').toEqual(PARTAGEE);

    const dernier = await post('/fulfillment/order/retirer', { orderId: B });
    expect(dernier.json, dernier.text).toEqual({ ok: true, status: 'retire', orderId: B, refs: [PARTAGEE.ref] });
  });
});
