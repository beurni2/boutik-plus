import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { formatF } from '../src/v2/money';

/**
 * ═══ RENDU-RÉEL — RECOIT-PAR-VENTE-1: on each product, what one sale leaves him ═══
 *
 * Boutik+ Build-Spec B+4: the supplier « sees sellerNet and receivable examples
 * using the 5.4 waterfall ». His page showed one bare amount, his base price,
 * and never the reseller's commission it pays for: he could believe that a
 * 10 000 product brings him 10 000.
 *
 * His card now reads as a subtraction on paper: « Votre prix », less
 * « Commission de la revendeuse », gives « Vous recevez par vente ». It names
 * WHOSE commission it is, because the same page says that Boutik+ costs him
 * nothing (founder choice 5).
 *
 * Only `fetch` and the browser storage are faked; the page, its reader, the
 * canon's money function and the catalog are the shipped files. The same card
 * over the REAL service is walked in `rendu-lister-publier.e2e.test.tsx`, and
 * at a fee rate above zero in `rendu-frais-au-taux.test.tsx`.
 *
 * ⚠ WHAT THESE WALKS MAY NEVER CLAIM: appearance. Words, amounts and their order only.
 */

const CODE = 'BF-QZHG-XAUP-B7QL-UCRK';
const PRIX = 'Votre prix';
const COMMISSION = 'Commission de la revendeuse';
const RECOIT = 'Vous recevez par vente';

/** One product as `/offers/mine` sends it (`SupplierOfferRow`), the commission included. */
const produit = (offerId: string, name: string, basePrice: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  offerId, productVersionId: `pv-${offerId}`, name, category: 'fashion_bags_fabrics',
  basePrice, resellerCommission: 1_000, available: 4, assetRefs: [], ...over,
});

async function mesProduits(items: Record<string, unknown>[]): Promise<Screen> {
  const lectures: Route[] = [
    (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/offers/mine' ? { status: 200, json: { items } } : null),
  ];
  wire(lectures);
  const screen = await mountEcran(<FournisseurApp />);
  await screen.press('Produits');
  return screen;
}

/** The card of one product: every text from its name to the next product's name. */
function carte(screen: Screen, nom: string, noms: readonly string[]): string[] {
  const textes = screen.texts();
  const debut = textes.indexOf(nom);
  expect(debut, `« ${nom} » is not on his list. On screen: ${JSON.stringify(textes)}`).toBeGreaterThanOrEqual(0);
  const suite = textes.slice(debut + 1);
  const fin = suite.findIndex((x) => noms.includes(x) || x === 'Actualiser');
  expect(fin, 'the list ended without « Actualiser »').toBeGreaterThanOrEqual(0);
  return suite.slice(0, fin);
}
/** The money lines of a card, each label with the amount beside it. */
const lignes = (textes: readonly string[]): [string, string][] =>
  textes.flatMap((x, i) => ([PRIX, COMMISSION, RECOIT].includes(x) ? [[x, textes[i + 1] ?? ''] as [string, string]] : []));

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Mes produits » — his price, the reseller\'s commission, what he receives', () => {
  it('10 000 less 1 000 reads 9 000, in that order, each amount beside its words; and no fee line, for a fee that is zero', async () => {
    const screen = await mesProduits([produit('o1', 'Pagne wax', 10_000)]);
    const textes = carte(screen, 'Pagne wax', []);
    expect(lignes(textes), `on his card: ${JSON.stringify(textes)}`).toEqual([
      [PRIX, formatF(10_000)],
      [COMMISSION, `−${formatF(1_000)}`],
      [RECOIT, formatF(9_000)],
    ]);
    expect(screen.shows('Frais côté fournisseur'), 'a fee line for a fee that does not exist').toBe(false);
    // the page stays usable around it
    expect(screen.canPress('Actualiser')).toBe(true);
    screen.unmount();
  });

  it('two products: each card holds its own three amounts, never its neighbour\'s', async () => {
    const noms = ['Pagne wax', 'Sac en cuir'];
    const screen = await mesProduits([
      produit('o1', 'Pagne wax', 12_500, { resellerCommission: 1_250 }),
      produit('o2', 'Sac en cuir', 45_000, { resellerCommission: 3_333 }),
    ]);
    expect(lignes(carte(screen, 'Pagne wax', noms))).toEqual([
      [PRIX, formatF(12_500)], [COMMISSION, `−${formatF(1_250)}`], [RECOIT, formatF(11_250)],
    ]);
    expect(lignes(carte(screen, 'Sac en cuir', noms))).toEqual([
      [PRIX, formatF(45_000)], [COMMISSION, `−${formatF(3_333)}`], [RECOIT, formatF(41_667)],
    ]);
    screen.unmount();
  });

  it('no commission on the offer: no line of zero to puzzle over, he receives his whole price', async () => {
    const screen = await mesProduits([produit('o1', 'Pagne wax', 10_000, { resellerCommission: 0 })]);
    expect(lignes(carte(screen, 'Pagne wax', []))).toEqual([[PRIX, formatF(10_000)], [RECOIT, formatF(10_000)]]);
    screen.unmount();
  });

  it('a product not on sale keeps its lines, beside the reason it is not', async () => {
    const screen = await mesProduits([produit('o1', 'Pagne wax', 10_000, { hiddenReason: 'stock_unconfirmed' })]);
    const textes = carte(screen, 'Pagne wax', []);
    expect(lignes(textes)).toHaveLength(3);
    expect(textes).toContain("Plus en vente pour le moment : l'équipe Boutik+ doit confirmer votre stock.");
    screen.unmount();
  });
});

describe('a commission he cannot be told — his price stays, and nothing is guessed', () => {
  it.each([
    ['absent (an older service)', undefined],
    ['written as a word', '1000'],
    ['below zero', -1_000],
    ['with a fraction', 1_000.5],
    ['null', null],
  ])('%s: the product stays on his list with « Votre prix » alone', async (_cas, resellerCommission) => {
    const screen = await mesProduits([produit('o1', 'Pagne wax', 10_000, { resellerCommission })]);
    const textes = carte(screen, 'Pagne wax', []);
    expect(lignes(textes), `on his card: ${JSON.stringify(textes)}`).toEqual([[PRIX, formatF(10_000)]]);
    expect(screen.shows('1 en ligne chez les revendeuses'), 'the row itself was dropped').toBe(true);
    screen.unmount();
  });

  it('a commission as large as the price: never « Vous recevez » nothing, or less than nothing', async () => {
    for (const resellerCommission of [10_000, 12_000]) {
      const screen = await mesProduits([produit('o1', 'Pagne wax', 10_000, { resellerCommission, hiddenReason: 'commission_leaves_no_net' })]);
      expect(lignes(carte(screen, 'Pagne wax', []))).toEqual([[PRIX, formatF(10_000)]]);
      screen.unmount();
    }
  });

  it('a price below zero never blanks his page: the canon refuses to reckon it, his list still opens', async () => {
    const screen = await mesProduits([produit('o1', 'Pagne wax', -10_000, { resellerCommission: 0 }), produit('o2', 'Sac en cuir', 10_000)]);
    expect(lignes(carte(screen, 'Pagne wax', ['Sac en cuir']))).toEqual([[PRIX, formatF(-10_000)]]);
    expect(lignes(carte(screen, 'Sac en cuir', ['Pagne wax']))).toHaveLength(3);
    screen.unmount();
  });
});
