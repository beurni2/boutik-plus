import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv } from './rendu';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';

/**
 * ═══ RENDU-RÉEL — deleting a product while one of its orders is still on the road ═══
 *
 * The founder taps « Supprimer ce produit », confirms, and the service refuses
 * because a paid order of that product is not finished. The fiche must say
 * THAT — never « vérifiez le réseau », which would send him to retry a delete
 * that cannot succeed until the order ends — and leave him on the fiche, the
 * product still his, the delete still reachable for later.
 *
 * ⚠ CONTRACT-CERTIFIED: `409 {error: 'commande_ouverte'}` is the answer the real
 * offer Worker gives — `services/offer-service/test/supprimer-commande.e2e.test.ts`
 * proves it on real workerd. Only `fetch` and storage are doubled; no app code
 * is. Appearance is NOT claimed here.
 */

const OPS = 'cle-ops';
const PHRASE = 'Une commande de ce produit est encore en route. Vous pourrez le supprimer quand elle sera terminée.';

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
  // The photo key too: a product with photos offers its delete only once the
  // key that can erase them is on the device.
  storage({ 'boutik.operateur.cle': OPS, 'boutik.photos.cle': 'cle-revoke' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('delete refused while an order of the product is on the road — the fiche says why, and he stays on it', () => {
  it('confirm the delete → the refusal sentence, never the network line → the product is still there and the delete still pressable', async () => {
    const ligne = {
      offerId: 'offer-moi', productVersionId: 'pv-moi', name: 'Bazin du fondateur', category: 'fashion_bags_fabrics',
      basePrice: 10_000, resellerCommission: 1_000, available: 5, assetRefs: ['media/h1', 'media/hv1', 'media/p1'],
      supplierId: 'supplier-founder-001',
    };
    const w = wire([
      (path) => (path === '/offers/delete' ? { status: 409, json: { error: 'commande_ouverte' } } : null),
      (path) => (path === '/offers/inventaire' ? { status: 200, json: { asOf: '2026-09-26T08:00:00.000Z', items: [ligne] } } : null),
      (path) => (path === '/offers/stock/attente' ? { status: 200, json: { enAttente: 0 } } : null),
      (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
    ]);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId="supplier-founder-001" cache={cache} />,
    );
    await screen.settle();
    await screen.press('Bazin du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(w.calls.map((c) => c.path), 'the delete was never sent').toContain('/offers/delete');
    expect(w.calls.map((c) => c.path), 'a refused delete erased its photos').not.toContain('/media/revoke');
    expect(screen.shows(PHRASE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Vérifiez le réseau'), 'a deliberate refusal blamed on the network').toBe(false);
    expect(screen.shows('Une cliente est en train de payer'), 'the wrong refusal').toBe(false);
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    expect(screen.canPress('Supprimer ce produit')).toBe(true);
    screen.unmount();
  });
});
