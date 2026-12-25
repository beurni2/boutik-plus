import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — a parcel Séra declared lost, on the founder's « Commandes » ═══
 *
 * Founder choice 4: the order is finished. On his console it sits with the
 * incidents and says so in one line (« Séra a déclaré ce colis perdu. »).
 * Whether her money is on its way or back is Shop+'s word, said after it only
 * when Shop+ was read (`rendu-suivi-vrai.test.tsx`). It offers no « Signaler »
 * (nothing she did caused it), and « Retirer » takes it off his screen and the
 * supplier's.
 *
 * ⚠ CONTRACT-CERTIFIED: the row is `/fulfillment/orders` as the offer Worker
 * serves it, `lostAt` beside the marks the order already had, and the retire
 * answer is the one `purge-essai.e2e.test.ts` records; both are proved on the
 * real Worker by `services/offer-service/test/colis-perdu-carnet.e2e.test.ts`.
 * Only `fetch` and storage are doubled. No key C is typed here: the line is
 * the book's own word, read with his ops key alone.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const LIGNE = 'Séra a déclaré ce colis perdu.';

const PERDUE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-02T08:00:01.000Z',
  orderId: 'ord-perdue',
  productVersionId: 'pv-perdue',
  productName: 'Bazin riche',
  paidAt: '2026-12-02T08:00:00.000Z',
  fulfillment: {
    acceptedAt: '2026-12-02T08:10:00.000Z', readyAt: '2026-12-02T08:40:00.000Z',
    handedOverAt: '2026-12-02T10:00:00.000Z', lostAt: '2026-12-02T15:30:00.000Z',
  },
};

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_KEY_SLOT]: 'cle-ops' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

function livre(): { routes: Route[]; partis: Set<string> } {
  const partis = new Set<string>();
  return {
    partis,
    routes: [
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PERDUE].filter((o) => !partis.has(o.orderId)) as never } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (path, body) =>
        path === '/fulfillment/order/retirer'
          ? (partis.add(String(body?.['orderId'])), { status: 200, json: { ok: true, status: 'retire', orderId: String(body?.['orderId']) } })
          : null,
    ],
  };
}

describe('the lost parcel on his « Commandes »', () => {
  it('is with the incidents, says what happened, offers no « Signaler », and « Retirer » takes it away', async () => {
    const { routes, partis } = livre();
    const fil = wire(routes);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');
    await screen.settle();
    expect(screen.shows('Bazin riche'), `not with the incidents. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts(), 'the book alone: not a word on her money').toContain(LIGNE);

    await screen.press('Bazin riche');
    await screen.settle();
    expect(screen.canPress('Signaler'), 'a fault offered against her for a parcel Séra lost').toBe(false);
    expect(screen.shows('Collez la clé Shop+'), `a key asked for a fault that cannot be raised. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.canPress('Retirer cette commande'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Retirer cette commande');
    await screen.press('Oui, retirer');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/retirer').map((c) => c.body?.['orderId'])).toEqual(['ord-perdue']);
    expect(partis.has('ord-perdue')).toBe(true);
    expect(screen.shows('Bazin riche'), `still on his screen. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });

  it('« Retirer les commandes finies » counts it as finished', async () => {
    const { routes } = livre();
    wire(routes);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');
    await screen.settle();
    expect(screen.canPress('Retirer les commandes finies'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
