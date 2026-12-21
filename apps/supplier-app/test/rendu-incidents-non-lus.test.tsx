import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — INCIDENTS-NON-LUS: « Tout est complet » only when this device read the incidents ═══
 *
 * A delivered order's page used to say « Livrée. Tout est complet. » whenever
 * no fund key sat on this device — that is, whenever nothing about its
 * incidents had been read at all. Now it says complete ONLY when this device
 * read the fund's claims and found none for the order. Not read — no fund
 * key, a read that failed, or one still on its way — the page says it was
 * delivered, that its incidents were not checked here, and where to open them.
 *
 * Only `fetch` and the browser storage are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'boutik.operateur.cle';
const FONDS = 'boutik.fonds.cle';
const COMPLET = 'Livrée. Tout est complet.';
const NON_VERIFIEE = "Livrée. Les incidents n'ont pas été vérifiés sur cet appareil.";
const PAS_RELIE = 'Pour voir les incidents ici, ouvrez une fois Fonds, dans Finances, avec votre clé du fonds.';

const LIVREE = {
  productPhotoRef: '', offerVersion: 'ov-9', paymentMode: 'FULL_PREPAY', zoneTo: 'Patte d’Oie',
  sellerBasePrice: 12_000, supplierId: 'sup-9', supplierResolved: true, registeredAt: '2026-11-02T07:00:01.000Z',
  paidAt: '2026-11-02T07:00:00.000Z', orderId: 'v1', productVersionId: 'pv-v1', productName: 'Boubou brodé',
  fulfillment: { acceptedAt: '2026-11-02T07:10:00.000Z', readyAt: '2026-11-02T07:30:00.000Z', handedOverAt: '2026-11-02T08:00:00.000Z', deliveredAt: '2026-11-02T09:00:00.000Z' },
};
const livre: Route[] = [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [LIVREE] } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
];
const aucune: Route = (p) => (p === '/claims' ? { status: 200, json: { claims: [], nextBefore: null } } : null);
const enPanne: Route = (p) => (p === '/claims' ? { status: 503, json: { error: 'unavailable' } } : null);

/** The order's own page, its last stage: the honest pair, in order, or « complet ». */
function ditNonVerifiee(texts: readonly string[]): boolean {
  const i = texts.indexOf(NON_VERIFIEE);
  return i >= 0 && texts[i + 1] === PAS_RELIE;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
});

describe('a delivered order\'s page says « complet » only when this device read its incidents', () => {
  it('no fund key on this device: delivered, not checked here, and where to open the incidents — never « complet »', async () => {
    storage({ [OPS]: 'cle-ops' });
    const fil = wire(livre);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Terminées');
    await s.press('Boubou brodé');
    expect(ditNonVerifiee(s.texts()), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(COMPLET), 'said complete with nothing read').toBe(false);
    expect(fil.calls.some((c) => c.path === '/claims'), 'a claims read with no fund key').toBe(false);
    s.unmount();
  });

  it('the fund key is here and the claims were read, none for this order: « complet », as before', async () => {
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    const fil = wire([...livre, aucune]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    expect(fil.calls.some((c) => c.path === '/claims'), 'the claims read was never called').toBe(true);
    await s.press('Terminées');
    await s.press('Boubou brodé');
    expect(s.shows(COMPLET), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(NON_VERIFIEE)).toBe(false);
    s.unmount();
  });

  it('the fund key is here and the claims read failed: the honest pair, never « complet »', async () => {
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    wire([...livre, enPanne]);
    // The page Finances opens (« Voir la commande »): the list holds a delivered order back while its incidents are unknown.
    const s = await mountEcran(<SCommandesReel ouvrir="v1" />);
    await s.settle();
    await s.settle();
    expect(ditNonVerifiee(s.texts()), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(COMPLET)).toBe(false);
    s.unmount();
  });

  it('the fund key is here and the claims read is still on its way: the honest pair, never « complet »', async () => {
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    wire(livre);
    const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
    // The fund's host never answers while the page is looked at.
    (globalThis as { fetch: unknown }).fetch = (i: string, n?: RequestInit) =>
      new URL(i, 'http://x').origin === 'http://fonds.test' ? new Promise<Response>(() => {}) : inner(i, n);
    const s = await mountEcran(<SCommandesReel ouvrir="v1" />);
    await s.settle();
    expect(ditNonVerifiee(s.texts()), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(COMPLET)).toBe(false);
    s.unmount();
  });
});
