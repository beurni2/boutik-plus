import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — RAMASSAGE-INCERTAIN-1: « Annuler et rembourser » when Séra cannot say who holds the parcel ═══
 *
 * After « prêt », the book asks Séra whether a rider already took the parcel
 * before it cancels. When Séra cannot say, the book cancels nothing and
 * answers `409 { ok: false, reason: 'ramassage_incertain' }`. His page says
 * that in words — nothing is cancelled, look at the course in Livraisons, then
 * try again — and the order stays where it was, with the act still his.
 *
 * Built against the door answer the book's slice gives (this lane fakes only
 * `fetch`); the real-service crossing is the integration's.
 * Appearance is NOT claimed here.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const ANNULER = 'Annuler et rembourser';
const OUI = 'Oui, annuler et rembourser';
const INCERTAIN = "Séra n'a pas pu dire si le coursier a déjà pris le colis. Rien n'est annulé : regardez la course dans Livraisons, puis réessayez.";
const ECHEC = "L'annulation n'a pas abouti. Réessayez.";
const FAIT = 'Vous avez annulé cette commande. La cliente sera remboursée.';

const PRETE = {
  orderId: 'ord-prete',
  productVersionId: 'pv-ord-prete',
  productName: 'Sac en cuir',
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'F-0013',
  supplierResolved: true,
  registeredAt: '2026-12-07T07:00:01.000Z',
  paidAt: '2026-12-07T07:00:00.000Z',
  fulfillment: { acceptedAt: '2026-12-07T07:10:00.000Z', readyAt: '2026-12-07T07:30:00.000Z' },
};
const livre: Route = (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PRETE] } } : null);
const contacts: Route = (path) =>
  path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;
const preuve: Route = (path) =>
  path === '/fulfillment/order-evidence'
    ? { status: 200, json: { ok: true, photoRef: { ref: 'media/p', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' }, readyAt: PRETE.fulfillment.readyAt, qty: 1, variant: '' } }
    : null;

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Annuler et rembourser » after « prêt »: Séra could not say whether the rider took the parcel', () => {
  it('said in words; nothing is shown cancelled; the order stays ready and the act is his again', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const fil = wire([
      (path) => (path === '/fulfillment/order/annuler' ? { status: 409, json: { ok: false, reason: 'ramassage_incertain' } } : null),
      livre,
      contacts,
      preuve,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    await screen.press(ANNULER);
    await screen.press(OUI);
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/annuler')).toHaveLength(1);
    expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(INCERTAIN);
    expect(screen.texts(), 'a refusal by name said as a bare failure').not.toContain(ECHEC);
    expect(screen.shows(FAIT), 'a cancel claimed that the book refused').toBe(false);
    // The order stays where it was: its page, its act, and « Prêt à livrer » on the list.
    expect(screen.canPress(ANNULER), 'no way left to try again').toBe(true);
    await screen.press('Retour');
    await screen.press('Prêt à livrer');
    expect(screen.shows('Sac en cuir'), `the order left « Prêt à livrer »: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
