import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — a parcel Séra declared lost ends the supplier's order, in his words ═══
 *
 * Founder choice 4: « Séra a déclaré ce colis perdu. L'acheteuse est
 * remboursée. Vous n'avez rien à faire. » The order leaves « En route » (it
 * is not on its way any more) and sits with his finished ones; it asks
 * nothing of him, and nothing is taken from him.
 *
 * ⚠ CONTRACT-CERTIFIED: the row is `/fulfillment/mine` as the offer Worker
 * serves it: a lost order's marks are Séra's instant ALONE, even after his
 * three acts (`services/offer-service/test/colis-perdu-carnet.e2e.test.ts`
 * proves that shape on the real Worker). A page older than this mark reads no
 * mark it knows there and leaves the row out; given his handover mark too, it
 * filed the parcel under « en route ». Only `fetch` and storage are doubled.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-PERDU-1';
const PERDU = "Séra a déclaré ce colis perdu. L'acheteuse est remboursée. Vous n'avez rien à faire.";
const EN_ROUTE = "Remis au coursier. Séra s'occupe de la livraison.";

const ligne = (orderId: string, productName: string, fulfillment: Record<string, string>) => ({
  orderId,
  productName,
  productVersionId: `pv-${orderId}`,
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-12-02T08:00:00.000Z',
  sellerBasePrice: 9_000,
  fulfillment,
});

const MARQUES = { acceptedAt: '2026-12-02T08:10:00.000Z', readyAt: '2026-12-02T08:40:00.000Z', handedOverAt: '2026-12-02T10:00:00.000Z' };
const PERDUE = ligne('o-perdue', 'Bazin riche', { lostAt: '2026-12-02T15:30:00.000Z' });
const EN_CHEMIN = ligne('o-en-chemin', 'Pagne wax', MARQUES);

const lectures: Route[] = [
  (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [PERDUE, EN_CHEMIN] as never } } : null),
  (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
];

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('his lost parcel, on his own page', () => {
  it('« En route » no longer holds it; the parcel still travelling stays there', async () => {
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.settle();
    await screen.press('Commandes');
    await screen.press('En route');
    await screen.settle();
    expect(screen.shows('Pagne wax'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Bazin riche'), `a lost parcel is still « en route ». On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });

  it('with his finished orders, it says what happened, that she is refunded, and that he has nothing to do', async () => {
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.settle();
    await screen.press('Historique');
    await screen.settle();
    expect(screen.shows('Bazin riche'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PERDU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(EN_ROUTE), 'it still says Séra is delivering it').toBe(false);
    for (const acte of ['Accepter', 'Confirmer', 'Envoyer', 'Vérifier le code de retour']) {
      expect(screen.canPress(acte), `« ${acte} » is offered on an order that asks nothing of him`).toBe(false);
    }
    screen.unmount();
  });
});
