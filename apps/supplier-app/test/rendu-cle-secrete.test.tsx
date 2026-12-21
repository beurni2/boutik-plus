import React from 'react';
import type { ReactTestInstance } from 'react-test-renderer';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { confierArrive } from './confier-nav';
import { SOperations } from '../src/operations/screen';
import { SGainsReel } from '../src/gains/screen';
import { SZoneFonds } from '../src/fonds/zone';

/**
 * ═══ RENDU-RÉEL — CLE-SECRETE-1: every key box of the console keeps the key exactly as typed ═══
 *
 * A phone that puts a capital on the first letter, or « fixes » a word, turns
 * a right key into a refused one; a browser that offers it back in its form
 * memory leaves it for the next person at a shared screen. Each key box of
 * the founder's console is reached on its real screen, the way he reaches it,
 * and the box is asked what it requests of the host: no capital, no
 * correction, no spelling, no form memory.
 *
 * Bound: what the app ASKS of the host — never how anything looks.
 */

const OPS = 'cle-ops';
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
const planche: Route[] = [
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PRETE] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (path, body) => (path === '/fulfillment/limite-provisoire' && body === null ? { status: 200, json: { ok: true, actif: true } } : null),
  (path) =>
    path === '/fulfillment/order-evidence'
      ? { status: 200, json: { ok: true, photoRef: { ref: 'media/p', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' }, readyAt: PRETE.fulfillment.readyAt, qty: 1, variant: '' } }
      : null,
];

/** A host text box labelled `libelle` (the host's own element, by its name). */
const estBoite = (n: ReactTestInstance, libelle: string): boolean =>
  (n.type as unknown) === 'TextInput' && n.props['accessibilityLabel'] === libelle;

/** The box labelled `libelle` on screen: exactly one, and what it asks of the host. */
function boite(screen: Screen, libelle: string): ReactTestInstance {
  const boites = screen.tree.root.findAll((n) => estBoite(n, libelle));
  expect(boites, `one box « ${libelle} ». On screen: ${JSON.stringify(screen.texts())}`).toHaveLength(1);
  return boites[0]!;
}
function gardeTelleQuelle(screen: Screen, libelle: string): void {
  const b = boite(screen, libelle);
  expect(
    [b.props['autoCapitalize'], b.props['autoCorrect'], b.props['spellCheck'], b.props['autoComplete']],
    `« ${libelle} »: capital, correction, spelling, form memory`,
  ).toEqual(['none', false, false, 'off']);
}

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('every key box of the console keeps the key exactly as typed', () => {
  it('Commandes: his operator key at the door', async () => {
    storage({});
    wire(planche);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    gardeTelleQuelle(screen, 'Collez la clé');
    screen.unmount();
  });

  it('an order\'s page: the Shop+ key for the buyer, and the Séra key to create the course', async () => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://sera.test';
    storage({ 'boutik.operateur.cle': OPS });
    wire(planche);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    await confierArrive(screen);
    gardeTelleQuelle(screen, 'Collez la clé Shop+');
    gardeTelleQuelle(screen, 'Collez la clé');
    screen.unmount();
  });

  it('the desk: his operator key; Revendeuses: the Shop+ key; Paramètres: the photo key', async () => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({});
    wire(planche);
    const porte = await mountEcran(<SOperations zone="fournisseurs" opsKey={null} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    gardeTelleQuelle(porte, "Votre clé d'opérateur");
    porte.unmount();

    storage({ 'boutik.operateur.cle': OPS });
    const revendeuses = await mountEcran(<SOperations zone="revendeuses" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(revendeuses, () => revendeuses.shows('Collez la clé Shop+'), 'the Shop+ key box');
    gardeTelleQuelle(revendeuses, 'Collez la clé Shop+');
    revendeuses.unmount();

    const parametres = await mountEcran(<SOperations zone="parametres" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(parametres, () => parametres.tree.root.findAll((n) => estBoite(n, 'Clé des photos')).length > 0, 'the photo key box');
    gardeTelleQuelle(parametres, 'Clé des photos');
    parametres.unmount();
  }, 20_000);

  it('Finances: the Shop+ key; the fund: its own key', async () => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://protection.test';
    storage({});
    wire([]);
    const finances = await mountEcran(<SGainsReel />);
    gardeTelleQuelle(finances, 'Collez la clé Shop+');
    finances.unmount();
    const fonds = await mountEcran(<SZoneFonds />);
    gardeTelleQuelle(fonds, 'Clé du fonds');
    fonds.unmount();
  });
});
