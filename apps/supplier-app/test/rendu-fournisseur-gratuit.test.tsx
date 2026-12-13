import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — the supplier is told, where he starts, that being here costs him nothing ═══
 *
 * Founder choice 5, his exact words, on the supplier's code door and on his
 * « Mes produits » page: « Être sur Boutik+ ne vous coûte rien. Boutik+ et
 * Shop+ ne gagnent que quand votre produit est vendu. » No amount, no rate,
 * no promise beyond what the founder decided.
 *
 * Only `fetch` and the browser storage are faked; the supplier page, its
 * ports and the catalog are the shipped files. Bound: nothing here claims how
 * anything LOOKS.
 */

const CODE = 'BF-QZHG-XAUP-B7QL-UCRK';
const GRATUIT = 'Être sur Boutik+ ne vous coûte rien. Boutik+ et Shop+ ne gagnent que quand votre produit est vendu.';

/** His two reads, as `/fulfillment/mine` and `/offers/mine` answer them (certified in rendu-fournisseur-vrai). */
const lectures: Route[] = [
  (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) =>
    path === '/offers/mine'
      ? { status: 200, json: { items: [{ offerId: 'o1', productVersionId: 'pv-o1', name: 'Pagne wax', category: 'fashion_bags_fabrics', basePrice: 6_000, available: 4, assetRefs: [] }] } }
      : null,
];

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« ne vous coûte rien », where he starts', () => {
  it('on the code door, before he types anything, and the door still opens', async () => {
    storage();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows("Tapez le code que l'équipe Boutik+ vous a donné."), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(GRATUIT), `the door does not say it. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.type(CODE, 'Votre code');
    await screen.press('Ouvrir');
    await screen.settle();
    expect(screen.shows('Voici où en sont vos colis.'), `the door did not open. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('on « Mes produits », under the page\'s own lines, beside his products', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    await screen.settle();
    expect(screen.shows('Pagne wax'), `his products did not load. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('C’est l’équipe Boutik+ qui ajoute vos produits.'), `the page's own lines. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(GRATUIT), `« Mes produits » does not say it. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
