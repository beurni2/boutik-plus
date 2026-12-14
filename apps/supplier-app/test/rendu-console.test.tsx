import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { pageFournisseur } from './fournisseurs-nav';
import { SAccueilReel } from '../src/accueil/screen';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { VignetteProduit } from '../src/v2/components';

/**
 * ═══ RENDU-RÉEL — THE FOUNDER'S CONSOLE, DRIVEN ═══
 *
 * The first walk in this repo. It exists because of the standing order of
 * 2026-08-10 and it answers, for the two screens this slice touched, the four
 * questions a walk must be able to answer:
 *
 *   · did the tree survive the tap
 *   · is the primary action present AND pressable AND wired to something
 *   · does an act that fires by itself leave a way out when it fails
 *   · can he actually get to the next screen
 *
 * PLUS the thing PHOTO-À-TRAITER added: a paid order's product photograph is
 * REQUESTED, at the url the media base and the ref make together — and a row
 * without a photograph still renders its name instead of a hole.
 *
 * ⚠ CONTRACT-CERTIFIED to the Worker's real answers. Every body below is the
 * shape `services/offer-service/worker/fulfillment-do.ts` actually returns:
 * `{ ok: true, orders: [...] }` with snake-free camelCase row keys, and
 * `productPhotoRef` as the join this slice added at READ time. A fake richer
 * than the service is the §9.8 failure, and it has bitten this project twice.
 */

/** The REAL slot the console reads (`operations/service.ts`). Named here,
 *  not guessed: a wrong key would mount the door and the walk would prove
 *  nothing while looking green. */
const OPS_KEY_SLOT = 'boutik.operateur.cle';

/** Two orders: one WITH a photograph, one without — the two rows he will see. */
const AVEC_PHOTO = {
  orderId: 'ord-avec',
  productVersionId: 'pv-bazin',
  productName: 'Bazin riche',
  productPhotoRef: 'media/hero-bazin.jpg',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-08-10T09:00:00.000Z',
  zoneTo: 'Gounghin',
  sellerBasePrice: 25_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-08-10T09:00:01.000Z',
};

const SANS_PHOTO = {
  ...AVEC_PHOTO,
  orderId: 'ord-sans',
  productVersionId: 'pv-sac',
  productName: 'Sac en cuir',
  // '' is what the Worker sends for an unknown pv or a product with no assets.
  productPhotoRef: '',
  paidAt: '2026-08-10T08:00:00.000Z',
};

const livre = (orders: readonly unknown[]): Route => (path) =>
  path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders as never } } : null;

const contactsVides: Route = (path) =>
  path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;

/** His products list — the accueil reads it too; an empty book is a real state. */
const offresVides: Route = (path) =>
  path === '/offers' ? { status: 200, json: { items: [], asOf: '2026-08-10T09:00:00.000Z' } } : null;

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_KEY_SLOT]: 'cle-ops' });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('ACCUEIL — « À faire maintenant », the head of his queue', () => {
  it('mounts on REAL data, shows the waiting order, and asks the board for it', async () => {
    const w = wire([livre([AVEC_PHOTO, SANS_PHOTO]), offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);

    // The port was CALLED — not merely present in the file.
    expect(w.calls.map((c) => c.path)).toContain('/fulfillment/orders');
    // The tree survived its own effects: the section and both products are there.
    expect(screen.shows('À faire maintenant')).toBe(true);
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.shows('Sac en cuir')).toBe(true);
    // ⚠ AND NOTHING ELSE WAS ASKED FOR (verifier MINOR). The harness 404s and
    // RECORDS an unrouted call, but a recording nobody reads is not a check —
    // a port added later would reach a dead url under a green walk.
    expect([...new Set(w.calls.map((c) => c.path))].sort()).toEqual(['/fulfillment/orders', '/offers']);
    screen.unmount();
  });

  it('PHOTO-À-TRAITER — the row with a photograph REQUESTS it, at the media url', async () => {
    wire([livre([AVEC_PHOTO, SANS_PHOTO]), offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);

    // The ONE thing a source scan could never say: the app COMPUTED this url
    // and handed it to an <Image>. Base + ref, joined by `photoUri` — and since
    // THUMB-PRODUIT-1 the row asks for the VIGNETTE (`?v=thumb`), which is the
    // whole point of that slice: a 54 px square must not pull a 1280 px file.
    expect(screen.images()).toContain('http://media.test/media/hero-bazin.jpg?v=thumb');
    // …and exactly one, because only one of the two rows has a ref. A vignette
    // that rendered for the photo-less row would be a stand-in image, which
    // this project does not do.
    expect(screen.images()).toHaveLength(1);
    // The photo-less row is NOT a hole — its name is still readable.
    expect(screen.shows('Sac en cuir')).toBe(true);
    screen.unmount();
  });

  it('with NO media base configured the row is whole and asks for NO image', async () => {
    // The console CAN run unconfigured — `resolveMediaBase()` answers null and
    // the vignette must simply not exist. Proven on the real screen because
    // the alternative is a broken <Image> on his board, which no source scan
    // can rule out (verifier MAJOR).
    delete process.env['EXPO_PUBLIC_MEDIA_BASE'];
    wire([livre([AVEC_PHOTO]), offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);

    expect(screen.images()).toEqual([]);
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.shows('À faire maintenant')).toBe(true);
    screen.unmount();
  });

  it('STOCK-VENDU-1b — an OVERSOLD sale wears its warning on the row; a clean sale stays quiet', async () => {
    // The mark is DATA the book computed (money moved on an empty counter) —
    // the walk proves the sentence REACHES his eyes on the real screen, and
    // that a clean row never grows one by accident.
    const SURVENDU = { ...AVEC_PHOTO, orderId: 'ord-survendu', productVersionId: 'pv-couffin', productName: 'Couffin osier', productPhotoRef: '', oversold: true };
    wire([livre([SURVENDU, SANS_PHOTO]), offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);

    expect(screen.shows('Couffin osier')).toBe(true);
    expect(screen.shows('Vendu avec un stock à zéro')).toBe(true);
    // Exactly ONE warning — the clean row beside it carries none.
    expect(screen.texts().filter((t2) => t2.includes('Vendu avec un stock à zéro'))).toHaveLength(1);
    screen.unmount();
  });

  it('a row is PRESSABLE and lands him on Commandes — the next screen, reached', async () => {
    wire([livre([AVEC_PHOTO]), offresVides]);
    const vus: string[] = [];
    const screen = await mountEcran(
      <SAccueilReel d={(a) => vus.push(a.t === 'TAB' ? `TAB:${a.tab}` : a.t)} opsKey="cle-ops" />,
    );

    await screen.press('Bazin riche');
    // Wired to SOMETHING, and to the right something.
    expect(vus).toEqual(['TAB:commandes']);
    // And the tap did not blank the tree — the « écran blanc » question.
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });

  it('a FAILED board read leaves a way out that actually re-reads', async () => {
    const w = wire([
      (path) => (path === '/fulfillment/orders' ? { status: 500, json: { ok: false } } : null),
      offresVides,
    ]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);

    expect(screen.shows('La liste n’est pas arrivée.')).toBe(true);
    // PRESENT, PRESSABLE, AND WIRED — the three separate facts. « Réessayer »
    // over nothing to tap is precisely the bug that reached him twice.
    expect(screen.canPress('Réessayer')).toBe(true);
    const avant = w.calls.filter((c) => c.path === '/fulfillment/orders').length;
    await screen.press('Réessayer');
    expect(w.calls.filter((c) => c.path === '/fulfillment/orders').length).toBeGreaterThan(avant);
    screen.unmount();
  });

  it('with NO key it says so and asks the board for nothing at all', async () => {
    const w = wire([offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey={null} />);

    expect(screen.shows('Vos ventes arrivent ici avec votre clé')).toBe(true);
    // UNSET RESOLVES TO NOTHING, NEVER TO DEMO — no order call, no invented row.
    expect(w.calls.map((c) => c.path)).not.toContain('/fulfillment/orders');
    // …and no product read either (CLE-FONDATEUR-1): the list opens only on a
    // key typed on this device, and this storage holds the key — so drop it.
    screen.unmount();
    storage({});
    const sans = wire([offresVides]);
    const nue = await mountEcran(<SAccueilReel d={() => {}} opsKey={null} />);
    expect(sans.calls.filter((c) => c.path.startsWith('/offers')), 'a keyless device reads no product').toEqual([]);
    nue.unmount();
  });
});

/**
 * STOCK-VRAI-1 (AUDIT-B+2 F-53) — the home's counts claimed more than they
 * counted: frozen products « en ligne », « 1 produits », refunded sales as
 * « payées », a refunding order « à faire », orders Séra already carries
 * « prêtes à confier ». With his key C and Séra key on the device, the home now
 * reads what the Commandes tab reads — and changes neither key.
 */
describe('ACCUEIL — the counts count what they say (STOCK-VRAI-1, F-53)', () => {
  const CLE_C_SLOT = 'boutik.livraisons.cle';
  const CLE_SERA_SLOT = 'boutik.coursiers.cle';
  const CLE_FONDS_SLOT = 'boutik.fonds.cle';
  const PARTIELS = 'Chiffres incomplets : une clé manque ici, ou une lecture a échoué. Le détail est dans Commandes.';
  const T = '2026-09-28T08:00:00.000Z';
  const vente = (orderId: string, productName: string, fulfillment?: Record<string, string>) => ({
    ...SANS_PHOTO, orderId, productName, paidAt: T, ...(fulfillment !== undefined ? { fulfillment } : {}),
  });
  const LIVRE = [
    vente('ord-attente', 'Bazin riche'),
    vente('ord-remboursee', 'Pagne remboursé'),
    vente('ord-pret', 'Sac prêt', { acceptedAt: T, readyAt: T }),
    vente('ord-confiee', 'Couffin confié', { acceptedAt: T, readyAt: T }),
    vente('ord-refusee', 'Chapeau refusé', { refusedAt: T }),
  ];
  const offre = (offerId: string, over: Record<string, unknown> = {}) => ({
    offerId, productVersionId: `pv-${offerId}`, name: `Produit ${offerId}`, category: 'mode',
    basePrice: 10_000, resellerCommission: 1_000, available: 5, assetRefs: [], ...over,
  });
  const offres: Route = (path) =>
    path === '/offers'
      ? { status: 200, json: { asOf: T, items: [offre('o1'), offre('o2', { hiddenReason: 'stock_unconfirmed' })] as never } }
      : null;
  /** Shop+'s dispatch rows — certified key set (see rendu-commandes-remboursement). */
  const ligne = (orderId: string, remboursement: unknown) => ({
    ok: true, exists: true, orderId, state: 'confirmed', createdAt: T,
    contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
    productVersionId: 'pv', zoneTo: 'Gounghin', remboursement, aVerifier: null,
    refusParAcheteuse: false, colis: null, signalement: null,
  });
  const dispatch = (statut = 200, commandes = LIVRE): Route => (path) =>
    path === '/checkout/dispatch'
      ? statut === 200
        ? { status: 200, json: { ok: true, orders: commandes.map((o) => ligne(o.orderId, o.orderId === 'ord-remboursee' ? { etat: 'en_cours' } : null)) as never } }
        : { status: statut, json: { error: 'unauthorized' } }
      : null;
  const gains: Route = (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null);
  /** Séra's board, a live course on each order named (ord-confiee unless told) — the recorded row form. */
  const planche = (commandes: readonly string[] = ['ord-confiee']): Route => (path) =>
    path === '/ops/board'
      ? {
          status: 200,
          json: {
            ok: true,
            board: {
              queued: [], riders: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
              assignments: commandes.map((orderId, i) => ({
                ackDeadline: T, assignedAt: T, assignmentId: `as-${i + 1}`, correlationId: `corr-${i + 1}`, dispatcherId: 'fondateur',
                lease: { riderId: 'rider-1', taskId: `task-${i + 1}`, version: 1 },
                orderId, riderId: 'rider-1', status: 'acknowledged', taskId: `task-${i + 1}`,
              })),
            },
          },
        }
      : null;
  /** The figure printed right after a label — a prop the app computed, no pixels. */
  const apres = (textes: string[], label: string): string | undefined => textes[textes.indexOf(label) + 1];

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  it('one product on sale → « 1 produit en ligne »; the refund is neither « à faire » nor paid; the course Séra carries is not « prête »', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c', [CLE_SERA_SLOT]: 'cle-sera' });
    // A second course on the road, so « En route » (2) can never be read off
    // « Prêt à livrer » (1).
    const book = [...LIVRE, vente('ord-confiee-2', 'Panier confié', { acceptedAt: T, readyAt: T })];
    const w = wire([livre(book), offres, dispatch(200, book), gains, planche(['ord-confiee', 'ord-confiee-2'])]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    const textes = screen.texts();

    // the reads were CALLED, each with its own key
    const dit = (path: string) => w.calls.find((c) => c.path === path)?.headers['authorization'];
    expect(dit('/checkout/dispatch')).toBe('Bearer cle-c');
    expect(dit('/checkout/gains')).toBe('Bearer cle-c');
    expect(dit('/ops/board')).toBe('Bearer cle-sera');

    expect(screen.shows("1 produit en ligne · vous n'avancez rien, jamais."), `on screen: ${JSON.stringify(textes)}`).toBe(true);
    expect(screen.shows('Boutique ouverte')).toBe(false);
    // « À faire maintenant »: the waiting order only — the refunding one is not his to prepare
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.shows('Pagne remboursé')).toBe(false);
    expect(apres(textes, 'À faire maintenant')).toBe('1');
    // paid sales: attente, prêt, the two confiées — not the refund, not the refusal
    expect(apres(textes, 'Ventes payées')).toBe('4');
    // prêt à livrer: the ready one Séra does not carry yet
    expect(apres(textes, 'Prêt à livrer')).toBe('1');
    // BOUTIK-R2 phase 2 (pack F-03): every other stage of the SAME book, a count
    // each — the course Séra carries is en route; the refund and the refusal
    // are incidents.
    expect(apres(textes, 'En route')).toBe('2');
    expect(apres(textes, 'Incidents')).toBe('2');
    // No fund key on this device: the claims are not read, and the page SAYS
    // its counts are short of a source (pack F-03/F-05).
    expect(screen.shows(PARTIELS)).toBe(true);
    screen.unmount();
  });

  it('the fund key is here: a claimed order counts as an incident, as in Commandes — and with all four read, no « incomplets » line', async () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
    try {
      storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c', [CLE_SERA_SLOT]: 'cle-sera', [CLE_FONDS_SLOT]: 'cle-fonds' });
      // The recorded claim row form (rendu-commandes-incidents-lecture): one
      // open claim, on the order that was ready.
      const reclamation = {
        claim: { orderId: 'ord-pret', reason: 'non_conforme', amount: 12000, faultClass: 'seller', evidenceBundleId: 'ev-1', state: 'opened' },
        openedAt: T, refundRequired: true, advanced: [],
      };
      const fonds: Route = (path, _b, q) =>
        path === '/claims' ? { status: 200, json: { claims: q.get('part') === 'open' ? [reclamation] : [], nextBefore: null } } : null;
      const w = wire([livre(LIVRE), offres, dispatch(), gains, planche(), fonds]);
      const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
      await screen.settle();
      await screen.settle();
      const textes = screen.texts();
      expect(w.calls.find((c) => c.path === '/claims')?.headers['authorization'], 'read with HIS fund key').toBe('Bearer cle-fonds');
      expect(apres(textes, 'Incidents'), `on screen: ${JSON.stringify(textes)}`).toBe('3');
      expect(apres(textes, 'Prêt à livrer')).toBe('0');
      expect(screen.shows(PARTIELS), 'every source read: the counts are whole').toBe(false);
      screen.unmount();
    } finally {
      delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
    }
  });

  // Verifier MINOR (STOCK-VRAI-1): the road facts are extra reads that may walk
  // many pages; the home's queue must not wait on them.
  it('a slow Shop+ read never holds back « À faire maintenant »: the book shows first, the refund leaves when Shop+ answers', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c', [CLE_SERA_SLOT]: 'cle-sera' });
    wire([livre(LIVRE), offres, dispatch(), gains, planche()]);
    // Shop+'s dispatch read is held — only the network is doubled, as ever.
    const reseau = globalThis.fetch;
    let lacher!: () => void;
    const tenu = new Promise<void>((r) => { lacher = r; });
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (new URL(input, 'http://boutik.test').pathname === '/checkout/dispatch') await tenu;
      return reseau(input, init);
    }) as typeof fetch;
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    expect(screen.shows('Bazin riche'), `while Shop+ is slow: ${JSON.stringify(screen.texts())}`).toBe(true);

    lacher();
    await screen.settle();
    await screen.settle();
    const textes = screen.texts();
    expect(screen.shows('Pagne remboursé')).toBe(false);
    expect(apres(textes, 'À faire maintenant')).toBe('1');
    expect(apres(textes, 'Ventes payées')).toBe('3');
    screen.unmount();
  });

  it('Shop+ refuses his key C here: the counts fall back to the book, and the key is LEFT where it is (the home has no door)', async () => {
    const store = storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c-perimee' });
    wire([livre(LIVRE), offres, dispatch(401), (path) => (path === '/checkout/gains' ? { status: 401, json: { error: 'unauthorized' } } : null)]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    expect(screen.shows('Bazin riche'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // without the refund fact, only the book's refusal leaves the paid count
    expect(apres(screen.texts(), 'Ventes payées')).toBe('4');
    expect(store.get(CLE_C_SLOT)).toBe('cle-c-perimee');
    screen.unmount();
  });
});

describe('COMMANDES — the board itself', () => {
  it('opens on « Tous » with the photograph on the row, and the row opens the order\'s own page', async () => {
    wire([livre([AVEC_PHOTO, SANS_PHOTO]), contactsVides]);
    const screen = await mountEcran(<SCommandesReel />);

    // The stored key opened the door — no re-typing, which is the whole point
    // of the shared slot (`readStoredOpsKey`).
    expect(screen.shows('Commandes')).toBe(true);
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.shows('Sac en cuir')).toBe(true);
    // THUMB-PRODUIT-1 — the board's row asks for the vignette, not the photograph.
    expect(screen.images()).toContain('http://media.test/media/hero-bazin.jpg?v=thumb');

    // The row's primary act: open it. The tree must survive, and the order's
    // own page must actually appear (BOUTIK-R2 phase 3a, pack F-27) — a row
    // that opens nothing is a dead control.
    await screen.press('Bazin riche');
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.shows('ord-avec')).toBe(true);
    expect(screen.shows('Sac en cuir'), 'the page holds that one order, not the list').toBe(false);
    expect(screen.canPress('Retour')).toBe(true);
    // …and « Retour » brings the list back, both orders on it.
    await screen.press('Retour');
    expect(screen.shows('Sac en cuir')).toBe(true);
    expect(screen.canPress('Bazin riche')).toBe(true);
    screen.unmount();
  });

  it('a REFUSED key returns him to the door instead of a dead board', async () => {
    wire([
      (path) => (path === '/fulfillment/orders' ? { status: 401, json: { ok: false } } : null),
      contactsVides,
    ]);
    const screen = await mountEcran(<SCommandesReel />);

    // ⚠ « Commandes » IS THE TITLE OF THE DOOR, THE BOARD AND THE FAILURE CARD
    // ALIKE (verifier MAJOR) — asserting it proves nothing about which one he
    // is looking at. The door is identified by the ONE thing only it has: a
    // field to type a key into, and a pressable button to enter it. Route a
    // 401 to `commandes.echec` instead of `onCleRefusee` and this goes red.
    expect(screen.shows('Commandes')).toBe(true);
    expect(screen.shows('Votre clé d’opérateur')).toBe(true);
    expect(screen.canPress('Ouvrir')).toBe(true);
    await screen.type('nouvelle-cle');
    expect(screen.texts().join(' ')).not.toContain('Bazin riche');
    screen.unmount();
  });
});

describe('LA VIGNETTE — a blip must not hide a photograph for the rest of the session', () => {
  /**
   * ⚠ WRITTEN BECAUSE OF A VERIFIER MAJOR, and it is a React SEMANTIC no source
   * scan could reach. The board keys its rows by `orderId`, so the component
   * INSTANCE survives every `charger()` refresh. With a bare `broken` boolean,
   * one failed image load on a patchy connection hid that row's photograph
   * until he left the tab — and worse, kept hiding the NEXT product's
   * photograph once the row's data changed underneath it.
   *
   * These press the real `onError` and then change the prop. Nothing here says
   * anything about appearance: an `onError` is a callback and a `source.uri` is
   * a string the app computed.
   */
  it('a failed load hides THAT url — and a NEW url is tried on the same instance', async () => {
    const screen = await mountEcran(<VignetteProduit uri="http://media.test/a.jpg" />);
    expect(screen.images()).toEqual(['http://media.test/a.jpg']);

    await screen.imageError();
    expect(screen.images(), 'the url that failed must stop being requested').toEqual([]);

    // The SAME component instance, new data. Before the fix this stayed empty.
    await screen.rerender(<VignetteProduit uri="http://media.test/b.jpg" />);
    expect(screen.images(), 'a different photograph must never inherit the last one’s failure').toEqual([
      'http://media.test/b.jpg',
    ]);
    screen.unmount();
  });

  it('no ref and no base both render nothing at all — never an empty framed box', async () => {
    for (const uri of [null, '']) {
      const screen = await mountEcran(<VignetteProduit uri={uri} />);
      expect(screen.images()).toEqual([]);
      expect(screen.tree.toJSON()).toBeNull();
      screen.unmount();
    }
  });
});

/**
 * ═══ RETRAIT-ACCÈS · FOURNISSEURS — A CUT-OFF SUPPLIER MUST STILL BE FINDABLE ═══
 *
 * Founder, 2026-08-11: « if re-minting a supplier's code restores exactly the
 * offers this act retired, on fournisseurs the supplier's name and everything is
 * gone, there is no way to remint code under the same supplier again. »
 *
 * He was right, and the reversal was true on the wire and impossible on the
 * screen: the row was erased, so putting him back meant remembering and
 * retyping an id like `supplier-aicha-002` with nothing on screen to read it
 * from. A revoke now leaves a TOMBSTONE and this walk is the proof it reaches
 * him — « the row is in the file » cannot say whether the button is pressable.
 */
describe('OPÉRATIONS — the supplier whose access was cut', () => {
  const OPS = 'cle-ops';
  const ACTIF = 'supplier-actif-001';
  const COUPE = 'supplier-coupe-002';

  function console_(codes: Record<string, unknown>[]): Route[] {
    return [
      (path) =>
        path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes } } : null,
      // Everything else the board reads, answered emptily so the codes section
      // renders rather than the board's failure state.
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ];
  }

  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
    // ⚠ THE MEDIA KEYS, because the erase destroys BYTES and the offer service
    // cannot. The upload key rides the build; the REVOKE key is the one he
    // typed on this device (CLE-FONDATEUR-1 — the erase does not even arm
    // without it, see rendu-cle-fondateur.test.tsx).
    process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = 'cle-media';
    storage({ 'boutik.operateur.cle': OPS, 'boutik.photos.cle': 'cle-revoke' });
  });

  it('stays on screen, MARKED, and its one control is the way back', async () => {
    const w = wire(
      console_([
        { supplierId: ACTIF, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true },
        { supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' },
      ]),
    );
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();

    // HIS SENTENCE: the supplier is still there to be found.
    expect(screen.shows(COUPE), 'a cut-off supplier must not vanish from Fournisseurs').toBe(true);
    // …and he is MARKED, with the consequence stated where the cause is read.
    expect(screen.shows('Accès coupé le 2026-08-11. Ses produits ne sont plus en vente.')).toBe(true);
    // Phase 4a — his row opens his own page, where the acts are.
    await pageFournisseur(screen, COUPE);
    expect(screen.shows('Accès coupé le 2026-08-11. Ses produits ne sont plus en vente.'), 'his page says it too').toBe(true);

    // THE WAY BACK IS PRESENT AND PRESSABLE — not merely rendered.
    expect(screen.canPress('Redonner un code'), 'and there must be one tap back').toBe(true);
    await screen.press('Redonner un code');
    await screen.settle();
    // AND IT IS WIRED TO A MINT FOR THAT SUPPLIER — the bytes on the wire, because
    // a button that posts the wrong id would look identical on screen.
    const mint = w.calls.find((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(mint, 'the tap must actually mint').toBeDefined();
    expect(mint?.body?.['supplierId'], 'for HIM, not for whatever is in the draft field').toBe(COUPE);

    screen.unmount();
  });

  it('the ACTIVE supplier keeps his own controls, and the cut-off one is not offered a cut', async () => {
    // The narrowness: « marked » must not mean « the screen changed for
    // everyone ». The live door still cuts and still rereads.
    wire(
      console_([
        { supplierId: ACTIF, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true },
        { supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' },
      ]),
    );
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, ACTIF);
    expect(screen.canPress("Couper l'accès"), 'the live door still cuts').toBe(true);
    expect(screen.canPress('Voir le code'), 'and still rereads').toBe(true);
    expect(screen.shows('Créé le 2026-08-01'), 'and still reads as a live door').toBe(true);
    await screen.press('Retour');
    await pageFournisseur(screen, COUPE);
    expect(screen.shows("Couper l'accès"), 'a cut-off door is not offered a cut').toBe(false);
    screen.unmount();
  });

  /**
   * PURGE-FOURNISSEUR (founder 2026-08-11: « add a button to remove and erase
   * completely the supplier and all its products »). ONE-WAY, so the walk's
   * first job is proving it CANNOT fire on a single press.
   */
  it('the erase is ARMED first — one press destroys nothing', async () => {
    const w = wire(
      console_([{ supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' }]),
    );
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, COUPE);

    expect(screen.canPress('Supprimer définitivement')).toBe(true);
    await screen.press('Supprimer définitivement');
    await screen.settle();
    // NOTHING LEFT THE APP on the first press — the assertion that matters.
    expect(w.calls.some((c) => c.path === '/fulfillment/supplier/effacer'), 'one press must not erase').toBe(false);
    // …and he is told what the second press will do, with the way out present.
    expect(screen.shows('Ses produits et ses vidéos seront effacés tout de suite, sans retour. Ses photos restent cachées 30 jours, puis elles sont effacées.')).toBe(true);
    expect(screen.canPress('Non, garder'), 'the way out must be reachable').toBe(true);

    // Backing out really disarms — the tree survives and the door closes.
    await screen.press('Non, garder');
    await screen.settle();
    expect(screen.canPress('Supprimer définitivement'), 'the tree survived the cancel').toBe(true);
    expect(w.calls.some((c) => c.path === '/fulfillment/supplier/effacer')).toBe(false);
    screen.unmount();
  });

  it('the SECOND press erases him, for HIM, and destroys his photographs', async () => {
    const w = wire([
      (path, _b, _s, headers) =>
        path === '/fulfillment/supplier/effacer'
          ? headers['authorization'] === `Bearer ${OPS}`
            ? { status: 200, json: { ok: true, supplierId: COUPE, supprimes: 1, refs: ['media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] } }
            : { status: 401, json: { error: 'unauthorized' } }
          : null,
      (path, _b, _s, headers) => (path === '/media/revoke' ? (headers['x-write-key'] === 'cle-revoke' ? { status: 200, json: { status: 'revoked', ref: 'media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } } : { status: 401, json: { error: 'unauthorized' } }) : null),
      ...console_([{ supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' }]),
    ]);
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, COUPE);
    await screen.press('Supprimer définitivement');
    await screen.settle();
    await screen.press('Oui, tout effacer');
    await screen.settle();

    const efface = w.calls.find((c) => c.path === '/fulfillment/supplier/effacer');
    expect(efface, 'the second press must actually erase').toBeDefined();
    // FOR HIM — naming the wrong supplier here destroys the wrong catalogue.
    expect(efface?.body?.['supplierId']).toBe(COUPE);
    // AND THE PHOTOGRAPHS GO WITH HIM: the offer service cannot destroy bytes,
    // so a console that dropped the refs would leave every photograph readable
    // at its url while calling the supplier « effacé ».
    const revoke = w.calls.find((c) => c.path === '/media/revoke');
    expect(revoke, 'the bytes must be destroyed too').toBeDefined();
    expect(revoke?.body?.['ref']).toBe('media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    screen.unmount();
  });

  it('a supplier WITH ORDERS is refused, in words he can act on', async () => {
    wire([
      (path) =>
        path === '/fulfillment/supplier/effacer'
          ? { status: 409, json: { ok: false, reason: 'a_des_commandes' } }
          : null,
      ...console_([{ supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' }]),
    ]);
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, COUPE);
    await screen.press('Supprimer définitivement');
    await screen.settle();
    await screen.press('Oui, tout effacer');
    await screen.settle();
    // The refusal is an ANSWER, and it says what stays true — not only what failed.
    expect(
      screen.shows('Ce fournisseur a des commandes. Ses produits restent, pour que les commandes gardent leur sens.'),
    ).toBe(true);
    // …and the tree survived: he can still act on this row.
    expect(screen.canPress('Redonner un code')).toBe(true);
    screen.unmount();
  });

  it('an ACTIVE supplier is never offered the erase at all', async () => {
    wire(console_([{ supplierId: ACTIF, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }]));
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, ACTIF);
    expect(screen.canPress("Couper l'accès"), 'his page is open').toBe(true);
    // Cut him off first — a one-way door must not sit beside a live supplier.
    expect(screen.shows('Supprimer définitivement')).toBe(false);
    screen.unmount();
  });

  /**
   * ⚠ THE PARTIAL — the branch a verifier found silently leaking (BLOCKER).
   *
   * The service deletes the CATALOGUE first and the registry row last. When the
   * second half fails it answers 502 `registre_echoue` — carrying the media refs
   * it already orphaned. The products are gone for good at that point, and a
   * retry CANNOT recompute those refs, because it re-walks an index those
   * offers have already left. So this is the only moment those photographs can
   * ever be destroyed, and the first version treated it as a plain failure:
   * every one of them stayed readable at its url, forever, on an irreversible
   * act — and the founder was told « réessayez » about something that had
   * already happened.
   */
  it('a HALF-DONE erase still destroys the photographs, and says what really happened', async () => {
    const REF = 'media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const w = wire([
      (path) =>
        path === '/fulfillment/supplier/effacer'
          ? { status: 502, json: { ok: false, reason: 'registre_echoue', supprimes: 1, refs: [REF] } }
          : null,
      (path, _b, _s, headers) => (path === '/media/revoke' ? (headers['x-write-key'] === 'cle-revoke' ? { status: 200, json: { status: 'revoked', ref: REF } } : { status: 401, json: { error: 'unauthorized' } }) : null),
      ...console_([{ supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' }]),
    ]);
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    await pageFournisseur(screen, COUPE);
    await screen.press('Supprimer définitivement');
    await screen.settle();
    await screen.press('Oui, tout effacer');
    await screen.settle();

    // THE BYTES GO ANYWAY — the assertion this branch exists for.
    const revoke = w.calls.find((c) => c.path === '/media/revoke');
    expect(revoke, 'the only chance to destroy these photographs must not be missed').toBeDefined();
    expect(revoke?.body?.['ref']).toBe(REF);
    // …and he is told the TRUTH: the products are gone, the supplier is not —
    // and nothing is claimed about the photos before they are (F-68: a photo
    // that did not go is counted separately, see rendu-cle-fondateur).
    expect(
      screen.shows("Les produits sont effacés, mais le fournisseur est resté. Appuyez encore pour l'enlever."),
    ).toBe(true);
    expect(screen.shows("n'a pas pu être effacée"), 'this photo WENT — no leftover sentence').toBe(false);
    // Never the generic « réessayez », which would be false here.
    expect(screen.shows("La suppression n'a pas abouti. Réessayez.")).toBe(false);
    // The tree survived, and the row can still be acted on.
    expect(screen.canPress('Redonner un code')).toBe(true);
    screen.unmount();
  });
});

/**
 * BOUTIK-R2 phase 2 (pack F-04, F-05) — Vue d'ensemble: each source speaks for
 * itself. His products not read must be SAID beside them, with a way to read
 * again — never the warm tagline standing in for a list that did not come — and
 * the order book, read well, stays whole beside it. With no key, the page says
 * where his sales come from and offers the one tap to the key.
 */
describe('VUE D\'ENSEMBLE — one source failing costs only itself', () => {
  it('the product read fails: it is said, the queue stays, and « Réessayer » reads the products again', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const w = wire([livre([{ ...SANS_PHOTO, orderId: 'ord-1', productName: 'Bazin riche', paidAt: '2026-09-28T08:00:00.000Z' }]), (path) => (path === '/offers' ? { status: 503, json: { error: 'unavailable' } } : null)]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    expect(screen.shows("Vos produits ne s'affichent pas pour le moment."), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Bazin riche'), 'the order book, read well, stays whole').toBe(true);
    const avant = w.calls.filter((c) => c.path === '/offers').length;
    const livreAvant = w.calls.filter((c) => c.path === '/fulfillment/orders').length;
    await screen.press('Réessayer');
    expect(w.calls.filter((c) => c.path === '/offers').length, '« Réessayer » reads the products again').toBeGreaterThan(avant);
    // …and ONLY the products: the orders are neither asked again nor put back
    // to « loading » while the products are re-read.
    expect(w.calls.filter((c) => c.path === '/fulfillment/orders').length, 'the orders are not asked again').toBe(livreAvant);
    expect(screen.shows('Bazin riche'), 'the queue stayed through the retry').toBe(true);
    screen.unmount();
  });

  it('no key: where his sales come from, and the one tap to the key', async () => {
    storage({});
    wire([]);
    const vus: string[] = [];
    const screen = await mountEcran(<SAccueilReel d={(a) => vus.push(a.t === 'TAB' ? `TAB:${a.tab}` : a.t)} opsKey={null} />);
    expect(screen.shows("Vos ventes arrivent ici avec votre clé d'opérateur.")).toBe(true);
    await screen.press("Entrer votre clé d'opérateur");
    expect(vus).toEqual(['TAB:operations']);
    expect(screen.canPress('Vendre un nouveau produit'), 'with no sales to show, the new product is the one action').toBe(true);
    screen.unmount();
  });
});
