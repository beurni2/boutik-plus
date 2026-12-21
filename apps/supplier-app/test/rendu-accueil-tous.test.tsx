import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SAccueilReel } from '../src/accueil/screen';

/**
 * ═══ RENDU-RÉEL — ACCUEIL-TOUS: the overview counts every supplier's products ═══
 *
 * « Vue d'ensemble » is the founder's view of all of Boutik+, and its line
 * « {n} produits en ligne » counted only the products of the console's own
 * supplier id. It now reads every offer, whoever it belongs to, through the
 * door only his operator key opens (the same inventory « Produits » reads);
 * without his key on this device it claims no number at all.
 *
 * The offer book's door is faked as the Worker keeps it: `/offers/inventaire`
 * answers only `Authorization: Bearer <ops key>`.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'cle-ops';
const TAGLINE = "Tout Boutik+ en un coup d'œil : produits, commandes et livraisons.";
const ECHEC = "Vos produits ne s'affichent pas pour le moment. Réessayez dans un instant.";

const rangee = (offerId: string, supplierId: string, over: Record<string, unknown> = {}) => ({
  offerId, productVersionId: `pv-${offerId}`, name: `Produit ${offerId}`, category: 'fashion_bags_fabrics', basePrice: 10_000,
  resellerCommission: 1_000, available: 9, assetRefs: [] as string[], supplierId, ...over,
});
// Two suppliers: three products on sale, one held back by the ladder.
const INVENTAIRE = [
  rangee('o-1', 'F-0001'),
  rangee('o-2', 'F-0001'),
  rangee('o-3', 'F-0002'),
  rangee('o-4', 'F-0002', { hiddenReason: 'stock_epuise' }),
];
const livreVide: Route = (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null);
const inventaire = (reponse: () => { status: number; json: Record<string, unknown> }): Route => (path, _b, _s, headers) => {
  if (path !== '/offers/inventaire') return null;
  if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
  return reponse();
};
/** The console's own supplier's products: one only — the number Home used to show. */
const sesProduits: Route = (path) => (path === '/offers' ? { status: 200, json: { items: [rangee('o-1', 'F-0001')], asOf: '2026-12-01T08:00:00.000Z' } } : null);

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Vue d\'ensemble »: the products line counts every supplier\'s offers', () => {
  it('two suppliers\' products: the count is all of them on sale, read on his operator key', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    const fil = wire([livreVide, inventaire(() => ({ status: 200, json: { items: INVENTAIRE as never, asOf: '2026-12-01T08:00:00.000Z' } })), sesProduits]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey={OPS} />);
    await screen.settle();
    expect(screen.shows("3 produits en ligne · vous n'avancez rien, jamais."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const lus = fil.calls.filter((c) => c.path === '/offers/inventaire');
    expect(lus.length, 'every supplier\'s offers were never read').toBeGreaterThan(0);
    expect(lus.every((c) => c.headers['authorization'] === `Bearer ${OPS}`)).toBe(true);
    screen.unmount();
  });

  it('no operator key on this device: no number is claimed, the overview says what it is', async () => {
    storage({});
    const fil = wire([livreVide, sesProduits]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey={null} />);
    await screen.settle();
    expect(screen.shows(TAGLINE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts().some((x) => x.includes('en ligne')), 'a product number claimed with no key').toBe(false);
    expect(fil.calls.some((c) => c.path === '/offers'), 'one supplier\'s products read as the whole').toBe(false);
    screen.unmount();
  });

  it('the read fails: the honest failure and its retry, and no number', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    let panne = true;
    const fil = wire([
      livreVide,
      inventaire(() => (panne ? { status: 503, json: { error: 'unavailable' } } : { status: 200, json: { items: INVENTAIRE as never, asOf: '2026-12-01T08:00:00.000Z' } })),
      sesProduits,
    ]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey={OPS} />);
    await screen.settle();
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(TAGLINE)).toBe(true);
    expect(screen.texts().some((x) => x.includes('en ligne'))).toBe(false);
    panne = false;
    await screen.press('Réessayer');
    await screen.settle();
    expect(screen.shows("3 produits en ligne · vous n'avancez rien, jamais."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(fil.calls.filter((c) => c.path === '/offers/inventaire').length).toBe(2);
    screen.unmount();
  });
});
