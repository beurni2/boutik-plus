import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * PAS DE PHOTO, PAS EN VENTE (founder ruling) — on REAL workerd through the
 * combined bundle. The founder's rule: « a product with no photo is not on sale
 * until one is added, and a live product with no photo leaves the shop until it
 * has one ». Asked of every road that reads the on-sale decision: the single
 * read Shop+ makes, the collection resellers browse, HIS list, the founder's
 * inventory. Then the photos are attached through the real completion path and
 * every road serves it again — no data step, no second act.
 *
 * A product WITH photos rides beside it the whole way, so a rung that refused
 * the wrong side would fail here as loudly as a missing one.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'sans-photo-'));
const WRITE_SECRET = 'test-offer-write-secret-0001';
const FULFILL_SECRET = 'test-fulfillment-write-secret-0001';
const OPS_SECRET = 'test-fulfillment-ops-secret-0001';
const READ_SECRET = 'test-supply-read-secret-0001';
const T0 = '2026-09-28T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission

const PV_SANS = 'pv-sans-photo';
const OFFER_SANS = 'offer-sans-photo';
const PV_AVEC = 'pv-avec-photo';
const OFFER_AVEC = 'offer-avec-photo';

const seedCmd = (offerId: string, pv: string, withPhotos: boolean) => ({
  commandId: `seed-${offerId}`,
  offerId,
  product: {
    id: pv,
    supplierId: SUPPLIER,
    version: 1,
    name: `Pagne ${offerId}`,
    productCode: pv.toUpperCase(),
    facts: {},
    category: 'fashion_bags_fabrics',
    zone: 'Gounghin',
    moderationState: 'approved',
    status: 'active',
    supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
    effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 3,
  asOf: T0,
  ...(withPhotos ? { assets: PHOTOS } : {}),
});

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
    SUPPLY_READ_SECRET: READ_SECRET,
  },
});
let supplierCode = '';

afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown, auth: string = `Bearer ${OPS_SECRET}`) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
async function get(path: string, auth: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, { headers: { Authorization: auth } });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

const lecture = (pv: string) => get(`/supply-projection/${pv}`, `Bearer ${READ_SECRET}`);
async function dansLaCollection(pv: string): Promise<boolean> {
  const r = await get('/supply-projections', `Bearer ${READ_SECRET}`);
  expect(r.status).toBe(200);
  return (r.json['items'] as { value?: { productVersionId?: string } }[]).some((i) => i.value?.productVersionId === pv);
}
async function saLigne(pv: string) {
  const r = await get('/offers/mine', `Bearer ${supplierCode}`);
  expect(r.status).toBe(200);
  return (r.json['items'] as Record<string, unknown>[]).find((i) => i['productVersionId'] === pv);
}
async function ligneInventaire(pv: string) {
  const r = await get('/offers/inventaire', `Bearer ${OPS_SECRET}`);
  expect(r.status).toBe(200);
  return (r.json['items'] as Record<string, unknown>[]).find((i) => i['productVersionId'] === pv);
}

beforeAll(async () => {
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  supplierCode = admis.code;
  expect((await post('/offers', seedCmd(OFFER_SANS, PV_SANS, false))).status).toBe(200);
  expect((await post('/offers', seedCmd(OFFER_AVEC, PV_AVEC, true))).status).toBe(200);
});

describe('a product with no photo is not on sale — every road says so, with its own reason', () => {
  it('the single read Shop+ makes answers 409 no_photo; the product with photos is served', async () => {
    const sans = await lecture(PV_SANS);
    expect(sans.status).toBe(409);
    expect(sans.json['status']).toBe('unavailable');
    expect(sans.json['reason']).toBe('no_photo');
    const avec = await lecture(PV_AVEC);
    expect(avec.status, JSON.stringify(avec.json)).toBe(200);
    expect((avec.json['value'] as { assetRefs: string[] }).assetRefs[0]).toBe(PHOTOS.heroSquare.ref);
  });

  it('the collection resellers browse leaves it out, and keeps the one with photos', async () => {
    expect(await dansLaCollection(PV_SANS)).toBe(false);
    expect(await dansLaCollection(PV_AVEC)).toBe(true);
  });

  it('HIS list still shows it — marked no_photo, never silently gone — and the other as live', async () => {
    const sans = await saLigne(PV_SANS);
    expect(sans, 'his product must stay on his list').toBeDefined();
    expect(sans!['hiddenReason']).toBe('no_photo');
    expect(sans!['assetRefs']).toEqual([]);
    const avec = await saLigne(PV_AVEC);
    expect(avec).toBeDefined();
    expect('hiddenReason' in avec!).toBe(false);
  });

  it("the founder's inventory marks it no_photo too", async () => {
    expect((await ligneInventaire(PV_SANS))?.['hiddenReason']).toBe('no_photo');
    expect('hiddenReason' in ((await ligneInventaire(PV_AVEC)) ?? { hiddenReason: 'absent row' })).toBe(false);
  });
});

describe('the photos arrive through the real completion path — it is back on every road, no data step', () => {
  it('POST /offers/assets, then the single read, the collection, his list and the inventory all serve it', async () => {
    const attach = await post('/offers/assets', { commandId: 'attach-sans-photo', offerId: OFFER_SANS, assets: PHOTOS });
    expect(attach.status, JSON.stringify(attach.json)).toBe(200);

    const lu = await lecture(PV_SANS);
    expect(lu.status, JSON.stringify(lu.json)).toBe(200);
    expect((lu.json['value'] as { assetRefs: string[] }).assetRefs[0]).toBe(PHOTOS.heroSquare.ref);
    expect(await dansLaCollection(PV_SANS)).toBe(true);
    const sienne = await saLigne(PV_SANS);
    expect(sienne).toBeDefined();
    expect('hiddenReason' in sienne!).toBe(false);
    const inv = await ligneInventaire(PV_SANS);
    expect(inv).toBeDefined();
    expect('hiddenReason' in inv!).toBe(false);
  });
});
