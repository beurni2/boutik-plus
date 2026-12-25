import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { PHOTOS } from './photos.js';

/**
 * LIEU-BOUTIQUE-1 — WHERE THE RIDER COLLECTS (founder, 2026-12-24, « Yes,
 * before the first customer »): the shop's place on the founder's card for a
 * supplier, through his own doors on the real offer Worker.
 *
 * One act writes one fact: the place never carries the name or the number, and
 * the card's own save never loses the place. The outcome is asked of the list
 * the console reads. ONE STATED FACT is planted: a supplier row with no card,
 * the way a release before the admission's card left it. Every name, number
 * and place here is a test value.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'lieu-boutique-'));
const OPS = 'test-fulfillment-ops-secret-lieu-boutique';
const INTAKE = 'test-fulfillment-write-secret-lieu-boutique';
const READ = 'test-supply-read-secret-lieu-boutique';
const SANS_CARTE = 'F-0777';

const ENTREE = `
import worker, { FulfillmentDO, OfferDO } from './worker.mjs';
export { OfferDO };
export default worker;
export class Carnet extends FulfillmentDO {
  async fetch(request) {
    if (new URL(request.url).pathname === '/test/sans-carte') {
      await this.state.storage.put('suppliercode:${SANS_CARTE}', { mintedAt: '2026-08-01T00:00:00.000Z' });
      return Response.json({ ok: true });
    }
    return super.fetch(request);
  }
}
`;

const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'entree.mjs', contents: ENTREE },
    { type: 'ESModule', path: 'worker.mjs', contents: readFileSync(SCRIPT, 'utf8') },
  ],
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'Carnet' },
  durableObjectsPersist: persist,
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body?: unknown, cle: string = OPS) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const poserLieu = (supplierId: string, lieu: unknown) => appel('POST', '/fulfillment/supplier-lieu', { supplierId, lieu });
const carteDe = async (supplierId: string): Promise<unknown> => {
  const res = await appel('GET', '/fulfillment/supplier-contacts');
  expect(res.status, res.text).toBe(200);
  return (res.json['contacts'] as { supplierId: string }[]).find((c) => c.supplierId === supplierId);
};

const LIEU = {
  pin: { lat: 12.3714, lng: -1.5197 },
  zone: 'Gounghin, Ouagadougou',
  landmark: 'À côté de la pharmacie, portail bleu',
  directions: '',
  maskedRelay: '',
};

let A = '';
let codeA = '';
let B = '';
beforeAll(async () => {
  const a = await admettre(mf, OPS, 'Fournisseur Test Un');
  A = a.supplierId;
  codeA = a.code;
  B = (await admettre(mf, OPS, 'Fournisseur Test Deux')).supplierId;
  const ns = await mf.getDurableObjectNamespace('FULFILLMENT');
  expect((await ns.get(ns.idFromName('paid-orders')).fetch('https://do/test/sans-carte', { method: 'POST' })).status).toBe(200);
});

describe('the shop\'s place on the founder\'s card for a supplier', () => {
  it('is saved beside the name and the number, and listed back exactly as sent', async () => {
    expect((await appel('POST', '/fulfillment/supplier-contact', { supplierId: A, name: 'Fournisseur Test Un', phone: '00 00 00 01' })).status).toBe(200);
    const r = await poserLieu(A, LIEU);
    expect({ status: r.status, corps: r.json }, r.text).toEqual({ status: 200, corps: { ok: true, status: 'saved' } });
    expect(await carteDe(A)).toEqual({ supplierId: A, name: 'Fournisseur Test Un', phone: '00 00 00 01', lieu: LIEU });
    expect(await carteDe(B), 'nobody else\'s card moved').toEqual({ supplierId: B, name: 'Fournisseur Test Deux', phone: '' });
  });

  it('the card\'s own save keeps the place, and the place\'s save keeps the number he just changed', async () => {
    expect((await appel('POST', '/fulfillment/supplier-contact', { supplierId: A, name: 'Fournisseur Test Un', phone: '00 00 00 11' })).status).toBe(200);
    expect(await carteDe(A), 'the number moved, the place stayed').toEqual({ supplierId: A, name: 'Fournisseur Test Un', phone: '00 00 00 11', lieu: LIEU });
    const autre = { ...LIEU, landmark: 'En face de la mosquée, porte verte' };
    expect((await poserLieu(A, autre)).status).toBe(200);
    expect(await carteDe(A)).toEqual({ supplierId: A, name: 'Fournisseur Test Un', phone: '00 00 00 11', lieu: autre });
  });

  it('a place without a map point is a whole place: the earlier point leaves with the save', async () => {
    const { pin: _pin, ...sansPoint } = LIEU;
    expect((await poserLieu(A, sansPoint)).status).toBe(200);
    expect(await carteDe(A)).toMatchObject({ lieu: sansPoint });
    expect((await carteDe(A) as { lieu: object }).lieu).not.toHaveProperty('pin');
    expect((await poserLieu(A, LIEU)).status).toBe(200);
  });

  it('a place Séra would refuse is refused here, by shape, and the card keeps the one it had', async () => {
    const mauvais: readonly [string, unknown][] = [
      ['no place', undefined],
      ['null', null],
      ['a text', 'Gounghin'],
      ['no quartier', { ...LIEU, zone: '' }],
      ['a blank landmark', { ...LIEU, landmark: '   ' }],
      ['no landmark', { ...LIEU, landmark: undefined }],
      ['a street address', { ...LIEU, street: 'Rue 12.34' }],
      ['a point in words', { ...LIEU, pin: { lat: '12.3714', lng: '-1.5197' } }],
      ['half a point', { ...LIEU, pin: { lat: 12.3714 } }],
      ['a point off the globe (north)', { ...LIEU, pin: { lat: 90.1, lng: 0 } }],
      ['a point off the globe (west)', { ...LIEU, pin: { lat: 0, lng: -180.1 } }],
      ['a landmark past 200 characters', { ...LIEU, landmark: 'x'.repeat(201) }],
      ['a quartier past 200 characters', { ...LIEU, zone: 'x'.repeat(201) }],
      ['directions past 200 characters', { ...LIEU, directions: 'x'.repeat(201) }],
      ['a relay past 200 characters', { ...LIEU, maskedRelay: 'x'.repeat(201) }],
    ];
    for (const [quoi, lieu] of mauvais) {
      const r = await poserLieu(A, lieu);
      expect({ quoi, status: r.status, reason: r.json['reason'] }).toEqual({ quoi, status: 400, reason: 'malformed' });
    }
    // The body holds the supplier and the place, nothing beside them.
    expect((await appel('POST', '/fulfillment/supplier-lieu', { supplierId: A, lieu: LIEU, phone: '70' })).status).toBe(400);
    expect((await appel('POST', '/fulfillment/supplier-lieu', { supplierId: '', lieu: LIEU })).status).toBe(400);
    expect(await carteDe(A)).toMatchObject({ lieu: LIEU });
  });

  it('the longest place is taken whole', async () => {
    const long = { ...LIEU, landmark: 'é'.repeat(200) };
    expect((await poserLieu(B, long)).status).toBe(200);
    expect(await carteDe(B)).toMatchObject({ lieu: long });
  });

  it('no place for a supplier the book does not know, or has no card for: refused, nothing stored', async () => {
    for (const id of ['F-0999', SANS_CARTE]) {
      const r = await poserLieu(id, LIEU);
      expect({ id, status: r.status, reason: r.json['reason'] }).toEqual({ id, status: 409, reason: 'inconnu' });
      expect(await carteDe(id)).toBeUndefined();
    }
  });

  it('the founder\'s key alone opens it; the supplier\'s own doors and Shop+\'s, with a product and a paid order of his on them, never show it', async () => {
    for (const cle of ['wrong-key', codeA, INTAKE, READ]) {
      expect((await appel('POST', '/fulfillment/supplier-lieu', { supplierId: A, lieu: LIEU }, cle)).status, cle).toBe(401);
    }
    const T0 = '2026-12-08T08:00:00.000Z';
    const produit = await appel('POST', '/offers', {
      commandId: 'seed-lieu', offerId: 'offer-lieu',
      product: {
        id: 'pv-lieu', supplierId: A, version: 1, name: 'Pagne Test', productCode: 'LIEU-1', facts: {},
        category: 'fashion_bags_fabrics', zone: 'Zogona', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: 'pv-lieu', basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
      },
      available: 5, assets: PHOTOS, asOf: new Date().toISOString(),
    });
    expect(produit.status, produit.text).toBe(200);
    const payee = await appel('POST', '/fulfillment/order-confirmed', {
      name: 'order.confirmed.v1',
      envelope: { command_id: 'ord-confirm-lieu', correlation_id: 'corr-lieu', aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
      payload: { orderId: 'ord-lieu', productVersionId: 'pv-lieu', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Ouagadougou', sellerBasePrice: 8_000 },
    }, INTAKE);
    expect(payee.json, payee.text).toEqual({ ok: true, status: 'registered' });

    for (const [porte, cle, dit] of [
      ['/fulfillment/mine', codeA, 'ord-lieu'],
      ['/offers/mine', codeA, 'Pagne Test'],
      ['/supply-projections', READ, 'Pagne Test'],
      ['/supply-projection/pv-lieu', READ, 'pv-lieu'],
    ] as const) {
      const r = await appel('GET', porte, undefined, cle);
      expect(r.status, `${porte}: ${r.text}`).toBe(200);
      expect(r.text, `${porte} speaks of his product`).toContain(dit);
      for (const mot of ['Gounghin', 'pharmacie', '12.3714', '1.5197', 'landmark']) expect(r.text, `${porte}: ${mot}`).not.toContain(mot);
    }
  });

  it('« Supprimer définitivement » takes the place with the card', async () => {
    expect((await appel('POST', '/fulfillment/supplier-code/revoke', { supplierId: B })).status).toBe(200);
    const r = await appel('POST', '/fulfillment/supplier/effacer', { supplierId: B });
    expect(r.status, r.text).toBe(200);
    expect(await carteDe(B)).toBeUndefined();
    expect((await poserLieu(B, LIEU)).status, 'and no place comes back for him').toBe(409);
  });
});
