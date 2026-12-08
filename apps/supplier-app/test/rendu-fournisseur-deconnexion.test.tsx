import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — ONE PHONE, TWO SUPPLIERS: « Me déconnecter » ═══
 *
 * A supplier page lives on whatever phone is at hand, and a phone in a market
 * is often shared. The page keeps the code on the phone so nobody retypes it;
 * so the person holding the phone must also be able to take her code off it,
 * leave her products behind, and hand the phone to the next person, who then
 * sees only his own.
 *
 * Only native and host boundaries are doubled: `fetch` and the browser
 * storage. The page, its ports, its row readers and the catalog are the
 * shipped files. The stand-in grants each code its own rows and nothing else.
 */

const AWA = 'BF-QZHG-XAUP-B7QL-UCRK';
const ISSA = 'BF-MNPQ-RSTU-VWXY-Z234';
const CLE = 'boutik.fournisseur.code';

const produit = (offerId: string, name: string): Record<string, unknown> => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 6_000,
  available: 4,
  assetRefs: [],
});

const RANGEES: Record<string, Record<string, unknown>[]> = {
  [AWA]: [produit('o-awa', 'Pagne de Awa')],
  [ISSA]: [produit('o-issa', 'Sac de Issa')],
};

/** Each code reads its own products, and an unknown code is refused — the real door's rule. */
const lectures: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/mine' && path !== '/fulfillment/mine') return null;
    const code = (headers['authorization'] ?? '').replace(/^Bearer /, '');
    const rangees = RANGEES[code];
    if (rangees === undefined) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
    return path === '/offers/mine' ? { status: 200, json: { items: rangees } } : { status: 200, json: { ok: true, orders: [] } };
  },
];

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Me déconnecter » — the next person on the same phone starts at the door', () => {
  it('she leaves; the door comes back, the phone forgets her code, a reload keeps the door; he enters his code and sees only his products', async () => {
    const store = storage({ [CLE]: AWA });
    const w = wire(lectures);
    const avant = await mountEcran(<FournisseurApp />);
    expect(avant.shows('Pagne de Awa'), `on screen: ${JSON.stringify(avant.texts())}`).toBe(true);

    // The way out is on her page, pressable, and wired.
    expect(avant.canPress('Me déconnecter'), `on screen: ${JSON.stringify(avant.texts())}`).toBe(true);
    await avant.press('Me déconnecter');
    await avant.settle();
    expect(avant.shows('Votre espace Boutik+'), `the door did not come back. On screen: ${JSON.stringify(avant.texts())}`).toBe(true);
    expect(avant.shows('Pagne de Awa'), 'her products stayed on screen after she left').toBe(false);
    expect(store.has(CLE), 'the phone still holds her code').toBe(false);
    const apresDepart = w.calls.length;
    avant.unmount();

    // A reload: the page opens at the door, and nothing is asked with her code.
    const recharge = await mountEcran(<FournisseurApp />);
    expect(recharge.shows('Votre espace Boutik+'), `a reload opened her page again. On screen: ${JSON.stringify(recharge.texts())}`).toBe(true);
    expect(recharge.shows('Pagne de Awa')).toBe(false);

    // The next person: his code, his products, and only his.
    await recharge.type(ISSA, 'Votre code');
    await recharge.press('Ouvrir');
    await recharge.settle();
    expect(recharge.shows('Sac de Issa'), `on screen: ${JSON.stringify(recharge.texts())}`).toBe(true);
    expect(recharge.shows('Pagne de Awa'), 'her product is on his page').toBe(false);
    expect(store.get(CLE)).toBe(ISSA);
    const apres = w.calls.slice(apresDepart);
    expect(apres.length, 'nothing was read after she left').toBeGreaterThan(0);
    expect(apres.filter((c) => (c.headers['authorization'] ?? '').includes(AWA)), 'a request after she left carried her code').toEqual([]);
    recharge.unmount();
  });

  it('there is no way out before anyone is in: the door shows no « Me déconnecter »', async () => {
    storage();
    wire(lectures);
    const porte = await mountEcran(<FournisseurApp />);
    expect(porte.shows('Votre espace Boutik+')).toBe(true);
    expect(porte.shows('Me déconnecter')).toBe(false);
    porte.unmount();
  });
});
