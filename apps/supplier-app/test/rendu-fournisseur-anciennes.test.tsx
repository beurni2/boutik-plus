import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — HIS FINISHED ORDERS, A PAGE AT A TIME ═══
 *
 * His list now comes a page at a time: every order still on the road, the
 * newest finished ones, and a cursor for the older ones. On « Historique » (once « Livré ») he must
 * be able to reach the older ones — « Voir les commandes plus anciennes » is
 * there, pressable, and brings them in UNDER the ones he already sees; when
 * the book has none left, the button goes. A count of the finished orders is
 * never shown while some are still unread (it would be a false number).
 *
 * ⚠ CONTRACT-CERTIFIED: the pages are `/fulfillment/mine` as
 * `services/offer-service/test/commandes-pages.e2e.test.ts` proves them on the
 * real Worker — `{ok, orders, next?}`, the cursor sent back as `?cursor=`, the
 * last page with no `next`. Only `fetch` and storage are doubled. Appearance
 * is NOT claimed here.
 */

const CODE = 'FOURN-PAGES-1';
const PLUS = 'Voir les commandes plus anciennes';

const ligne = (orderId: string, productName: string, paidAt: string) => ({
  orderId,
  productName,
  productVersionId: `pv-${orderId}`,
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt,
  zoneTo: '',
  sellerBasePrice: 9_000,
  fulfillment: { refusedAt: '2026-09-26T09:00:00.000Z' },
});

const PAGE_1 = [ligne('o-neuve', 'Bazin riche', '2026-09-26T08:00:00.000Z')];
const PAGE_2 = [ligne('o-vieille', 'Pagne ancien', '2026-08-01T08:00:00.000Z')];

/** Every cursor the page sent back, as the route saw it (the harness keeps no query string). */
let curseurs: (string | null)[] = [];

const pages: Route[] = [
  (path, _b, search) => {
    if (path !== '/fulfillment/mine') return null;
    const cursor = search.get('cursor');
    curseurs.push(cursor);
    if (cursor === null) return { status: 200, json: { ok: true, orders: PAGE_1 as never, next: 'curseur-1' } };
    if (cursor === 'curseur-1') return { status: 200, json: { ok: true, orders: PAGE_2 as never } };
    return { status: 400, json: { ok: false, reason: 'malformed' } };
  },
  (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
];

beforeEach(() => {
  curseurs = [];
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Historique » (once « Livré ») reaches his older finished orders', () => {
  it('the newest are there, the button brings the older in under them with the cursor the book gave, and goes when none are left', async () => {
    wire(pages);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Historique');
    await screen.settle();
    expect(screen.shows('Bazin riche'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Pagne ancien')).toBe(false);
    expect(screen.shows('Terminées'), 'a count of finished orders while some are unread').toBe(false);
    expect(screen.canPress(PLUS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press(PLUS);
    await screen.settle();
    expect(curseurs, 'the cursor never went back').toContain('curseur-1');
    expect(screen.shows('Pagne ancien'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Bazin riche'), 'the newer ones were lost').toBe(true);
    const textes = screen.texts();
    expect(textes.indexOf('Bazin riche')).toBeLessThan(textes.indexOf('Pagne ancien'));
    expect(screen.canPress(PLUS), 'the button stays after the last page').toBe(false);
    expect(screen.shows('Terminées : 2'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    // the refresh re-reads the first page only: what he brought in stays
    await screen.press('Actualiser la liste');
    await screen.settle();
    expect(screen.shows('Pagne ancien'), `a refresh dropped the older orders. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Terminées : 2'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('an older page that fails leaves what he sees, and the button is still there to try again', async () => {
    let echec = true;
    wire([
      (path, _b, search) => {
        if (path !== '/fulfillment/mine') return null;
        curseurs.push(search.get('cursor'));
        if (search.get('cursor') === null) return { status: 200, json: { ok: true, orders: PAGE_1 as never, next: 'curseur-1' } };
        if (echec) return { status: 503, json: { ok: false } };
        return { status: 200, json: { ok: true, orders: PAGE_2 as never } };
      },
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Historique');
    await screen.settle();
    await screen.press(PLUS);
    await screen.settle();
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.canPress(PLUS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    echec = false;
    await screen.press(PLUS);
    await screen.settle();
    expect(screen.shows('Pagne ancien'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(curseurs.filter((c) => c === 'curseur-1')).toHaveLength(2);
    screen.unmount();
  });

  /**
   * The book moves while he looks: an order finishes, the first page's edge
   * moves up, and the newest of the old first page now belongs to the pages
   * behind it. Nothing may fall in the gap — no order missing from « Historique »
   * and no count that leaves one out.
   */
  const NOUVELLE = [ligne('o-nouvelle', 'Wax royal', '2026-09-27T08:00:00.000Z')];
  let livre: 'avant' | 'apres' = 'avant';
  const livreQuiBouge: Route[] = [
    (path, _b, search) => {
      if (path !== '/fulfillment/mine') return null;
      const cursor = search.get('cursor');
      curseurs.push(cursor);
      if (cursor === null) {
        return livre === 'avant'
          ? { status: 200, json: { ok: true, orders: PAGE_1 as never, next: 'curseur-1' } }
          : { status: 200, json: { ok: true, orders: NOUVELLE as never, next: 'curseur-0' } };
      }
      if (cursor === 'curseur-0' && livre === 'apres') return { status: 200, json: { ok: true, orders: PAGE_1 as never, next: 'curseur-1' } };
      if (cursor === 'curseur-1') return { status: 200, json: { ok: true, orders: PAGE_2 as never } };
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    },
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
  ];
  const jusquAuBout = async (screen: Awaited<ReturnType<typeof mountEcran>>): Promise<void> => {
    for (let i = 0; i < 5 && screen.canPress(PLUS); i += 1) {
      await screen.press(PLUS);
      await screen.settle();
    }
  };

  it('a refresh that moves the edge after he read every page: no order falls out of « Historique », and the count is never short', async () => {
    livre = 'avant';
    wire(livreQuiBouge);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Historique');
    await screen.settle();
    await jusquAuBout(screen);
    expect(screen.shows('Terminées : 2'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    livre = 'apres';
    await screen.press('Actualiser la liste');
    await screen.settle();
    expect(screen.shows('Wax royal'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    if (!screen.shows('Bazin riche')) {
      expect(screen.canPress(PLUS), `an order vanished with no way back. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows('Terminées'), `a count that leaves one out. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    }
    await jusquAuBout(screen);
    for (const nom of ['Wax royal', 'Bazin riche', 'Pagne ancien']) {
      expect(screen.shows(nom), `${nom} missing. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    }
    expect(screen.shows('Terminées : 3'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('an older page still on its way when the edge moves is not stitched on under the new edge', async () => {
    livre = 'avant';
    wire(livreQuiBouge);
    // Hold the older page's answer until the refresh has landed.
    const faux = globalThis.fetch;
    let lacher: () => void = () => {};
    const verrou = new Promise<void>((r) => { lacher = r; });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (new URL(input, 'http://boutik.test').searchParams.get('cursor') === 'curseur-1' && livre === 'apres') await verrou;
      return faux(input, init);
    }) as typeof fetch;
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Historique');
    await screen.settle();
    livre = 'apres';
    await screen.press(PLUS);
    await screen.press('Actualiser la liste');
    await screen.settle();
    lacher();
    await screen.settle();
    await jusquAuBout(screen);
    for (const nom of ['Wax royal', 'Bazin riche', 'Pagne ancien']) {
      expect(screen.shows(nom), `${nom} missing. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    }
    expect(screen.shows('Terminées : 3'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
