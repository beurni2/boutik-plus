import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * HIS ORDER LIST, A PAGE AT A TIME — on REAL workerd through the combined
 * bundle. His list used to leave whole, every minute, however many finished
 * orders the years piled up. Now one answer carries every order still on the
 * road — whatever its age — then the newest 40 finished ones, and a cursor
 * for the older ones; a package is never cut in two by the page edge.
 *
 * The book is the ledger asked here: every order this file registers must be
 * read back exactly once across the pages, none twice, none lost.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'commandes-pages-'));
const WRITE_SECRET = 'test-offer-write-secret-pages';
const FULFILL_SECRET = 'test-fulfillment-write-secret-pages';
const OPS_SECRET = 'test-fulfillment-ops-secret-pages';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-pages-pagne';
const T0 = '2026-09-01T08:00:00.000Z';

/** The minute `i` after T0 — the order paid then. */
const at = (i: number): string => new Date(Date.parse(T0) + i * 60_000).toISOString();

/** 44 finished orders alone, paid at minutes 10..53 (newest = 53). */
const SEULES = Array.from({ length: 44 }, (_, i) => ({ orderId: `ord-fini-${String(i).padStart(2, '0')}`, paidAt: at(10 + i) }));
/** A finished package of two, paid at minute 14.5: once the 39 newer lone
 *  orders fill the page, it is the 40th unit and must come WHOLE (41 rows). */
const COLIS = { packageId: 'col-pages-1', orderIds: ['ord-colis-a', 'ord-colis-b'] };
const COLIS_PAYE = new Date(Date.parse(T0) + 14.5 * 60_000).toISOString();
/** Still on the road: one paid before everything else, one after. */
const VIEILLE_OUVERTE = { orderId: 'ord-ouverte-vieille', paidAt: at(0) };
const NEUVE_OUVERTE = { orderId: 'ord-ouverte-neuve', paidAt: at(60) };
/** A second supplier: 41 finished orders alone and nothing else, so his first
 *  page ends on an order, not a package — exactly 40, then the cursor. His two
 *  oldest were paid in the same minute and the edge falls between them: the
 *  order id breaks the tie, so the cursor's place is one place. */
const SUPPLIER_2 = 'F-0002'; // … and at the second
const PV_2 = 'pv-pages-bazin';
const SEULES_2 = Array.from({ length: 41 }, (_, i) => ({ orderId: `ord-b-${String(i).padStart(2, '0')}`, paidAt: at(i === 0 ? 101 : 100 + i) }));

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
let code2 = '';

afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown, auth: string) {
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

async function page(cursor?: string, qui = code) {
  const q = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const res = await mf.dispatchFetch(`http://o/fulfillment/mine${q}`, { headers: { Authorization: `Bearer ${qui}` } });
  return { status: res.status, json: (await res.json()) as { ok?: boolean; orders?: { orderId: string }[]; next?: unknown; reason?: unknown } };
}

const paye = (orderId: string, paidAt: string, pkg?: typeof COLIS, pv = PV) => ({
  name: 'order.confirmed.v1',
  envelope: {
    command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
    aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: paidAt, version: 'v1',
  },
  payload: {
    orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
    paidAt, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
    ...(pkg !== undefined ? { package: pkg } : {}),
  },
});

beforeAll(async () => {
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  const seeded = await post('/offers', {
    commandId: 'seed-pages', offerId: 'offer-pages',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne wax', productCode: 'FASO-PG1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 100,
    asOf: T0,
    assets: PHOTOS,
  }, `Bearer ${OPS_SECRET}`);
  expect(seeded.status, seeded.text).toBe(200);
  const enregistrer = async (orderId: string, paidAt: string, pkg?: typeof COLIS) => {
    const r = await post('/fulfillment/order-confirmed', paye(orderId, paidAt, pkg), `Bearer ${FULFILL_SECRET}`);
    expect(r.status, `${orderId}: ${r.text}`).toBe(200);
  };
  const refuser = async (orderId: string) => {
    const r = await post('/fulfillment/refuse', { orderId }, `Bearer ${code}`);
    expect(r.json['ok'], `${orderId}: ${r.text}`).toBe(true);
  };
  for (const o of SEULES) {
    await enregistrer(o.orderId, o.paidAt);
    await refuser(o.orderId);
  }
  for (const o of COLIS.orderIds) await enregistrer(o, COLIS_PAYE, COLIS);
  for (const o of COLIS.orderIds) await refuser(o);
  await enregistrer(VIEILLE_OUVERTE.orderId, VIEILLE_OUVERTE.paidAt);
  await enregistrer(NEUVE_OUVERTE.orderId, NEUVE_OUVERTE.paidAt);

  const admis2 = await admettre(mf, OPS_SECRET, 'Fatou Sawadogo');
  expect(admis2.supplierId).toBe(SUPPLIER_2);
  code2 = admis2.code;
  const seeded2 = await post('/offers', {
    commandId: 'seed-pages-2', offerId: 'offer-pages-2',
    product: {
      id: PV_2, supplierId: SUPPLIER_2, version: 1, name: 'Bazin riche', productCode: 'FASO-PG2', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV_2, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 100,
    asOf: T0,
    assets: PHOTOS,
  }, `Bearer ${OPS_SECRET}`);
  expect(seeded2.status, seeded2.text).toBe(200);
  for (const o of SEULES_2) {
    const r = await post('/fulfillment/order-confirmed', paye(o.orderId, o.paidAt, undefined, PV_2), `Bearer ${FULFILL_SECRET}`);
    expect(r.status, `${o.orderId}: ${r.text}`).toBe(200);
    const x = await post('/fulfillment/refuse', { orderId: o.orderId }, `Bearer ${code2}`);
    expect(x.json['ok'], `${o.orderId}: ${x.text}`).toBe(true);
  }
});

describe('his order list comes a page at a time — the road whole, then the newest 40 finished, packages never cut', () => {
  it('the first page: both orders still on the road (even the oldest of all), the 39 newest finished alone, and the package WHOLE at the edge — then a cursor', async () => {
    const p1 = await page();
    expect(p1.status).toBe(200);
    const ids = (p1.json.orders ?? []).map((o) => o.orderId);
    expect(ids).toContain(VIEILLE_OUVERTE.orderId);
    expect(ids).toContain(NEUVE_OUVERTE.orderId);
    for (const o of COLIS.orderIds) expect(ids, `${o} — a package is never cut by the page edge`).toContain(o);
    const seulesVues = SEULES.filter((o) => ids.includes(o.orderId));
    expect(seulesVues.map((o) => o.orderId)).toEqual(SEULES.slice(5).map((o) => o.orderId)); // the 39 newest
    expect(ids).toHaveLength(2 + 39 + 2);
    expect(typeof p1.json.next).toBe('string');
  });

  it('the cursor gives the older finished ones; across the pages every order is read exactly once, none lost', async () => {
    const p1 = await page();
    const p2 = await page(p1.json.next as string);
    expect(p2.status).toBe(200);
    const ids2 = (p2.json.orders ?? []).map((o) => o.orderId);
    expect(ids2).toEqual(SEULES.slice(0, 5).map((o) => o.orderId).reverse()); // newest first
    expect('next' in p2.json).toBe(false);
    const toutes = [...(p1.json.orders ?? []), ...(p2.json.orders ?? [])].map((o) => o.orderId);
    expect(new Set(toutes).size).toBe(toutes.length);
    expect([...toutes].sort()).toEqual(
      [...SEULES.map((o) => o.orderId), ...COLIS.orderIds, VIEILLE_OUVERTE.orderId, NEUVE_OUVERTE.orderId].sort(),
    );
  });

  it('a page of single orders holds exactly 40, and the edge inside a same-minute tie loses no one and repeats no one', async () => {
    const p1 = await page(undefined, code2);
    expect(p1.status).toBe(200);
    const ids1 = (p1.json.orders ?? []).map((o) => o.orderId);
    expect(ids1).toHaveLength(40);
    expect(typeof p1.json.next).toBe('string');
    const p2 = await page(p1.json.next as string, code2);
    expect(p2.status).toBe(200);
    const ids2 = (p2.json.orders ?? []).map((o) => o.orderId);
    expect(ids2).toHaveLength(1);
    expect('next' in p2.json).toBe(false);
    const toutes = [...ids1, ...ids2];
    expect([...toutes].sort()).toEqual(SEULES_2.map((o) => o.orderId).sort());
    // the tie, newest first by id: ord-b-01 then ord-b-00, split by the edge
    expect(ids1.at(-1)).toBe('ord-b-01');
    expect(ids2).toEqual(['ord-b-00']);
  });

  it('a cursor that is not one of ours is refused by name — never read as « no more orders »', async () => {
    // the place must be ours: an instant that reads back as itself, then an order id of at most 256
    const pasUnInstant = ['2026|z', 'x|y', '2026-09-01T08:20:00Z|ord-fini-10'];
    for (const bad of ['nimporte-quoi', '|', `${at(20)}|`, ...pasUnInstant, `${at(20)}|${'o'.repeat(257)}`]) {
      const r = await page(bad);
      expect(r.status, bad).toBe(400);
      expect(r.json.reason, bad).toBe('malformed');
    }
  });
});
