import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import offerRouter, { OfferDO } from '../worker/offer-do.js';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { founderOneCreateCommand } from '../src/supply-endpoint.js';
import { EspaceOffres, StockageCompteur } from './doubles/stockage-compteur.js';

/**
 * RETRAIT-PAYE-1 — a returned order leaves only once its unit is back on sale.
 *
 * His return code ends the parcel's road, but the unit's put-back on sale is
 * its own waiting row; retiring the order while that row waits would delete it,
 * and the unit would never go back. Real workerd delivers the row at once, so
 * the window cannot be held there: this drives the REAL `FulfillmentDO`, the
 * REAL offer router and REAL `OfferDO` over the counting doubles (bounds at the
 * top of `doubles/stockage-compteur.ts`), with the alarm moved by hand.
 *
 * Likewise a refusal: it ends the road only once its notice was DELIVERED to
 * Shop+. With no notice queued, or one parked, the buyer's refund has not left,
 * and those two states cannot be held on workerd either.
 */

const T0 = '2026-12-01T08:00:00.000Z';
const SUPPLIER = 'supplier-retrait-u';

let espace: EspaceOffres;
let storage: StockageCompteur;
let book: FulfillmentDO;

const offres = (path: string, init?: RequestInit) => offerRouter.fetch(new Request(`https://do${path}`, init), { OFFER: espace } as never);
const livre = (path: string, body: unknown) => book.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }));
const rangee = (orderId: string) => storage.data.get(`progressoutbox:${orderId}:rayon`) as { status: string; attempts: number } | undefined;
const retirer = async (orderId: string) => {
  const r = await livre('/order/retirer', { orderId });
  return `${r.status} ${JSON.stringify(await r.json())}`;
};
const lesSiennes = (orderId: string) => [...storage.data.keys()].filter((k) => k.includes(orderId));

async function disponible(pv: string): Promise<number> {
  const r = await offres(`/supply-entry/${pv}`);
  return ((await r.json()) as { available: number }).available;
}

/** An offer of 3, one unit sold to `orderId`, the order in the book, refused at her door, and his return confirmed. */
async function revenue(pv: string, orderId: string): Promise<void> {
  const base = founderOneCreateCommand(T0);
  const created = await offres('/offers', {
    method: 'POST',
    body: JSON.stringify({
      ...base, commandId: `cmd-${pv}`, offerId: `offer-${pv}`, available: 3,
      product: { ...base.product, id: pv, supplierId: SUPPLIER }, draft: { ...base.draft, productVersionId: pv },
    }),
  });
  expect(created.status).toBe(200);
  expect((await offres(`/supply-consume/${pv}`, { method: 'POST', body: JSON.stringify({ orderId }) })).status).toBe(200);
  expect(await disponible(pv)).toBe(2);
  await storage.put(`order:${orderId}`, {
    orderId, productVersionId: pv, offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: '',
    sellerBasePrice: 10_000, productName: 'Pagne', supplierId: SUPPLIER, supplierResolved: true, correlationId: `corr-${orderId}`, registeredAt: T0,
  });
  await storage.put(`commandefournisseur:${SUPPLIER}:${orderId}`, 1);
  await storage.put(`retour:${orderId}`, { orderId, returnedAt: T0 });
  const r = (await (await livre('/porte-refusee', { orderId, at: T0, remettre: true })).json()) as { status: string };
  expect(r.status).toBe('restock_queued');
}

beforeEach(() => {
  espace = new EspaceOffres((etat) => new OfferDO(etat as unknown as DurableObjectState, {}));
  storage = new StockageCompteur();
  book = new FulfillmentDO({ storage } as unknown as DurableObjectState, { OFFER: espace as unknown as DurableObjectNamespace });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('RETRAIT-PAYE-1 — a returned order waits for its unit to go back on sale', () => {
  it('while the put-back waits (and while it fails) the retire is refused and writes nothing; once it is done, the order leaves', async () => {
    await revenue('pv-rp-u1', 'ord-rp-u1');
    expect(rangee('ord-rp-u1')?.status, 'the stage: the put-back waits').toBe('pending');

    const avant = new Map(storage.data);
    storage.reset();
    expect(await retirer('ord-rp-u1')).toBe('409 {"ok":false,"reason":"route_en_cours"}');
    expect(storage.rowsWritten, 'a refusal writes nothing').toBe(0);
    expect(storage.data).toEqual(avant);

    // the counter cannot be reached: the row stays on its ladder, and so does the order
    espace.plafond = espace.appels;
    await book.alarm();
    expect(rangee('ord-rp-u1')).toMatchObject({ status: 'pending', attempts: 1 });
    expect(await retirer('ord-rp-u1')).toBe('409 {"ok":false,"reason":"route_en_cours"}');

    // the next wake puts the unit back — then, and only then, the order can go
    espace.plafond = Number.POSITIVE_INFINITY;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2_000);
    await book.alarm();
    expect(rangee('ord-rp-u1')?.status).toBe('delivered');
    expect(await disponible('pv-rp-u1'), 'the unit reached the counter').toBe(3);
    expect(await retirer('ord-rp-u1')).toBe('200 {"ok":true,"status":"retire","orderId":"ord-rp-u1"}');
    expect(lesSiennes('ord-rp-u1')).toEqual([]);
  });

  it('a put-back that can never land (the product was deleted) does not trap the order: parked, then retired', async () => {
    await revenue('pv-rp-u2', 'ord-rp-u2');
    const del = await offres('/offers/delete', {
      method: 'POST',
      body: JSON.stringify({ commandId: 'del-rp-u2', offerId: 'offer-pv-rp-u2', productVersionId: 'pv-rp-u2' }),
    });
    expect(del.status).toBe(200);
    await book.alarm();
    expect(rangee('ord-rp-u2')?.status).toBe('unsendable');
    expect(await retirer('ord-rp-u2')).toBe('200 {"ok":true,"status":"retire","orderId":"ord-rp-u2"}');
    expect(lesSiennes('ord-rp-u2')).toEqual([]);
  });
});

describe('RETRAIT-PAYE-1 — a refused order leaves only once its refund notice reached Shop+', () => {
  it.each([
    ['none queued', 'ord-rp-u3', undefined],
    ['parked', 'ord-rp-u4', { status: 'unsendable', event: { name: 'fulfillment.rejected.v1' }, attempts: 8, nextAttemptAt: 0, reason: 'parked' }],
  ] as const)('a refusal whose notice never reached Shop+ (%s) keeps the order, and writes nothing', async (_quoi, orderId, rejet) => {
    await storage.put(`order:${orderId}`, {
      orderId, productVersionId: 'pv-rp-refus', offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: '',
      sellerBasePrice: 10_000, productName: 'Pagne', supplierId: SUPPLIER, supplierResolved: true, correlationId: `corr-${orderId}`, registeredAt: T0,
    });
    await storage.put(`refus:${orderId}`, { orderId, supplierId: SUPPLIER, refusedAt: T0 });
    if (rejet !== undefined) await storage.put(`progressoutbox:${orderId}:rejected`, rejet);
    const avant = new Map(storage.data);
    storage.reset();
    expect(await retirer(orderId)).toBe('409 {"ok":false,"reason":"route_en_cours"}');
    expect(storage.rowsWritten, 'a refusal writes nothing').toBe(0);
    expect(storage.data).toEqual(avant);
    expect(storage.data.has(`refus:${orderId}`), 'the refusal mark is still there').toBe(true);
  });
});
