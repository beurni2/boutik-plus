import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';

/**
 * ═══ ONE OPEN ORDER AT A TIME FOR A SUPPLIER NOT YET CHECKED — HIS SWITCH, OFF UNTIL HE TURNS IT ON ═══
 *
 * When a buyer's payment starts, Shop+ asks Boutik+ to set a unit aside. With
 * the founder's switch on, a supplier he has not yet checked (not on his
 * checked list) may have ONE open order: a unit already set aside for another
 * order, or a paid order still on its road, makes the next ask a refusal by
 * name (409 `one_open_order`) and nothing is set aside. The same order's own
 * retry still holds. Once that order ends — its hold given back, or the order
 * cancelled — the next one may be held. A supplier on his checked list is
 * never limited. The switch ships OFF, is read and turned only with his own
 * key, and off means no limit at all. No money amount is involved.
 *
 * Two asks at the same moment are decided one after the other by the book:
 * exactly one is set aside.
 *
 * The real offer Worker under Miniflare; every outcome is also asked of the
 * selling road Shop+ reads (the projection's net count).
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-fulfillment-ops-secret-une';
const INTAKE = 'test-fulfillment-write-secret-une';
const READ = 'test-supply-read-secret-une';
const persist = mkdtempSync(join(tmpdir(), 'une-commande-'));
const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: {
    FULFILLMENT_OPS_SECRET: OPS,
    FULFILLMENT_WRITE_SECRET: INTAKE,
    SUPPLY_READ_SECRET: READ,
    // The second supplier admitted below is the one he checked.
    VERIFIED_SUPPLIERS: 'F-0002',
  },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string | null) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cle === null ? {} : { Authorization: `Bearer ${cle}` }) },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const limite = (cle: string | null = OPS) => appel('GET', '/fulfillment/limite-provisoire', null, cle);
const basculer = (corps: unknown, cle: string | null = OPS) => appel('POST', '/fulfillment/limite-provisoire', corps, cle);
const retenir = (pv: string, reservationId: string, orderId: string) =>
  appel('POST', '/fulfillment/stock-hold', { productVersionId: pv, reservationId, orderId }, INTAKE);
const rendre = (pv: string, reservationId: string) =>
  appel('POST', '/fulfillment/stock-hold/release', { productVersionId: pv, reservationId, reason: 'payment_failed' }, INTAKE);
const enVente = async (pv: string): Promise<number> => {
  const r = await appel('GET', `/supply-projection/${pv}`, null, READ);
  expect(r.status, r.text).toBe(200);
  return (r.json['value'] as { available: number }).available;
};
const payee = (orderId: string, pv: string) =>
  appel('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: new Date().toISOString(), version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: new Date().toISOString(), zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  }, INTAKE);

/** Two products for each supplier, on sale, five in stock. */
async function deuxProduits(supplierId: string, tag: string): Promise<void> {
  for (const lettre of ['a', 'b']) {
    const pv = `pv-${tag}-${lettre}`;
    const r = await appel('POST', '/offers', {
      commandId: `seed-${tag}-${lettre}`,
      offerId: `offer-${tag}-${lettre}`,
      product: {
        id: pv, supplierId, version: 1, name: `Pagne ${tag} ${lettre}`, productCode: `UNE-${tag}-${lettre}`, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 5,
      assets: PHOTOS,
      asOf: new Date().toISOString(),
    }, OPS);
    expect(r.status, r.text).toBe(200);
  }
}

beforeAll(async () => {
  const noms = ['Awa Ouédraogo', 'Issa Kaboré', 'Mariam Sawadogo', 'Fatou Zongo', 'Salif Compaoré'];
  const tags = ['p1', 'v', 'p2', 'p3', 'p4'];
  for (const [i, nom] of noms.entries()) {
    const admis = await admettre(mf, OPS, nom);
    expect(admis.supplierId).toBe(`F-000${i + 1}`);
    await deuxProduits(admis.supplierId, tags[i]!);
  }
}, 60_000);

describe('the founder\'s switch', () => {
  it('ships off; only his key reads or turns it; a turn that is not yes or no is refused', async () => {
    const r = await limite();
    expect(r.status, r.text).toBe(200);
    expect(r.json).toEqual({ ok: true, actif: false });
    for (const cle of [INTAKE, 'mauvaise', null]) {
      expect((await limite(cle)).status, `read with ${cle}`).toBe(401);
      expect((await basculer({ actif: true }, cle)).status, `turn with ${cle}`).toBe(401);
    }
    for (const corps of [{ actif: 'oui' }, { actif: true, plafond: 1 }, {}, null]) {
      const b = await basculer(corps);
      expect(b.status, JSON.stringify(corps)).toBe(400);
      expect(b.json, JSON.stringify(corps)).toEqual({ ok: false, reason: 'malformed' });
    }
    expect((await limite()).json['actif'], 'a refused turn moved the switch').toBe(false);
  });

  it('the codes list says which suppliers he checked', async () => {
    const r = await appel('GET', '/fulfillment/supplier-codes', null, OPS);
    expect(r.status, r.text).toBe(200);
    const lignes = r.json['codes'] as { supplierId: string; verifie?: unknown }[];
    expect(lignes.find((l) => l.supplierId === 'F-0002')?.verifie).toBe(true);
    for (const id of ['F-0001', 'F-0003', 'F-0004', 'F-0005']) expect(lignes.find((l) => l.supplierId === id)?.verifie, id).toBe(false);
  });
});

describe('switched off, nothing is limited', () => {
  it('a new supplier\'s second open order is set aside like any other', async () => {
    expect((await retenir('pv-p1-a', 'res-p1-1', 'ord-p1-1')).status).toBe(200);
    const deuxieme = await retenir('pv-p1-b', 'res-p1-2', 'ord-p1-2');
    expect(deuxieme.status, deuxieme.text).toBe(200);
    expect(deuxieme.json['status']).toBe('held');
  });
});

describe('switched on', () => {
  it('his key turns it on, and it reads on', async () => {
    const r = await basculer({ actif: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, actif: true });
    expect((await limite()).json).toMatchObject({ ok: true, actif: true });
  });

  it('a second open order for a new supplier is refused by name and nothing is set aside; the first order\'s own retry still holds; once its hold is given back, the next one holds', async () => {
    expect((await retenir('pv-p2-a', 'res-p2-1', 'ord-p2-1')).status).toBe(200);
    const avant = await enVente('pv-p2-b');
    const refus = await retenir('pv-p2-b', 'res-p2-2', 'ord-p2-2');
    expect(refus.status, refus.text).toBe(409);
    expect(refus.json).toEqual({ error: 'one_open_order' });
    expect(await enVente('pv-p2-b'), 'a refused ask set a unit aside').toBe(avant);

    const encore = await retenir('pv-p2-a', 'res-p2-1', 'ord-p2-1');
    expect(encore.status, `the same order's retry was refused: ${encore.text}`).toBe(200);

    expect((await rendre('pv-p2-a', 'res-p2-1')).status).toBe(200);
    const ensuite = await retenir('pv-p2-b', 'res-p2-2', 'ord-p2-2');
    expect(ensuite.status, ensuite.text).toBe(200);
    expect(ensuite.json['status']).toBe('held');
  });

  it('a paid order still on its road counts; once it is cancelled, the next one may be held', async () => {
    expect((await retenir('pv-p3-a', 'res-p3-1', 'ord-p3-1')).status).toBe(200);
    expect((await payee('ord-p3-1', 'pv-p3-a')).status).toBe(200);
    const refus = await retenir('pv-p3-b', 'res-p3-2', 'ord-p3-2');
    expect(refus.status, `a paid order on its road did not count: ${refus.text}`).toBe(409);
    expect(refus.json).toEqual({ error: 'one_open_order' });

    const annule = await appel('POST', '/fulfillment/order/annuler', { orderId: 'ord-p3-1' }, OPS);
    expect(annule.json['status'], annule.text).toBe('annulee');
    const ensuite = await retenir('pv-p3-b', 'res-p3-2', 'ord-p3-2');
    expect(ensuite.status, `an ended order still blocked him: ${ensuite.text}`).toBe(200);
  });

  it('a supplier he checked is never limited', async () => {
    expect((await retenir('pv-v-a', 'res-v-1', 'ord-v-1')).status).toBe(200);
    const deuxieme = await retenir('pv-v-b', 'res-v-2', 'ord-v-2');
    expect(deuxieme.status, deuxieme.text).toBe(200);
  });

  it('six asks at the same moment for one new supplier: exactly one is set aside', async () => {
    const asks = Array.from({ length: 6 }, (_, i) => retenir(i % 2 === 0 ? 'pv-p4-a' : 'pv-p4-b', `res-p4-${i}`, `ord-p4-${i}`));
    const r = await Promise.all(asks);
    expect(r.filter((x) => x.status === 200), JSON.stringify(r.map((x) => x.text))).toHaveLength(1);
    expect(r.filter((x) => x.status === 409 && x.json['error'] === 'one_open_order')).toHaveLength(5);
    expect((await enVente('pv-p4-a')) + (await enVente('pv-p4-b')), 'more than one unit was set aside').toBe(9);
  });
});

describe('switched off again', () => {
  it('the limit is gone at once', async () => {
    const r = await basculer({ actif: false });
    expect(r.status, r.text).toBe(200);
    expect((await limite()).json).toMatchObject({ ok: true, actif: false });
    const ensuite = await retenir('pv-p2-a', 'res-p2-3', 'ord-p2-3');
    expect(ensuite.status, ensuite.text).toBe(200);
  });
});
