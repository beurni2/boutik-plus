import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — AN ORDER THE BUYER REFUSED AT HER DOOR IS ON ITS WAY BACK ═══
 *
 * The book's board row carries the door refusal (`refuseePorteAt`, the same
 * mark the supplier's own list folds in). The founder's Commandes tab files it
 * by that mark: on the road (the parcel comes back to the supplier), never
 * « Prêt à livrer » — even when the stall check never reached the book and
 * « prêt » is its other last mark, and even with no Séra board to ask.
 *
 * The row below is the board row as the offer service answers it
 * (services/offer-service/test/carnet-refus-porte.e2e.test.ts reads it from
 * the real Worker). Only `fetch` and the browser storage are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'boutik.operateur.cle';
const REVIENT = 'Revient au fournisseur';
const REVIENT_LIGNE = "La cliente n'a pas reçu le colis. Séra le ramène au fournisseur.";
const ROW = {
  orderId: 'ord-porte-1', productVersionId: 'pv-porte', productName: 'Pagne refusé', productPhotoRef: '', offerVersion: '1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T07:00:00.000Z', zoneTo: 'Gounghin', sellerBasePrice: 10_000,
  supplierId: 'sup-porte', supplierResolved: true, correlationId: 'corr-ord-porte-1', registeredAt: '2026-12-01T07:00:01.000Z',
  fulfillment: { acceptedAt: '2026-12-01T07:10:00.000Z', readyAt: '2026-12-01T07:30:00.000Z', refuseePorteAt: '2026-12-01T09:40:00.000Z' },
};
const routes: Route[] = [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ROW] } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

beforeEach(() => wiredEnv());
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('an order refused at the buyer\'s door', () => {
  it('is filed « En route », never « Prêt à livrer »', async () => {
    storage({ [OPS]: 'cle-ops' });
    wire(routes);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Prêt à livrer');
    expect(s.shows('Pagne refusé'), `filed as ready to deliver. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    await s.press('En route');
    expect(s.shows('Pagne refusé'), JSON.stringify(s.texts())).toBe(true);
    s.unmount();
  });

  it('says it is coming back to the supplier — on its row and on its page — never « en route » to the buyer', async () => {
    storage({ [OPS]: 'cle-ops' });
    wire(routes);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    // The tab (drawn first); on « Tous » the row's own pill may carry the same words.
    await s.press('En route', 0);
    expect(s.shows(REVIENT), `its row. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press('Pagne refusé');
    expect(s.shows(REVIENT_LIGNE), `its page. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(REVIENT), 'the same word on its page').toBe(true);
    expect(s.shows('En route avec'), 'no carrier is taking it to the buyer').toBe(false);
    expect(s.canPress('Retour'), 'the way back to the list').toBe(true);
    s.unmount();
  });
});
