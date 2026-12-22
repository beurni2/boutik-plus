import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SProduitsReal, type ProduitsCache } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { formatF } from '../src/v2/money';
import { phraseCachee } from '../src/supply/produits-view';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — SUPPRIMER UN PRODUIT, INCLUDING ONE LISTED FOR ANOTHER
 * SUPPLIER (founder report, 2026-08-11) ═══
 *
 * « the boutik+ deleted products bug I am talking about is the products listed
 * for another supplier's listing. »
 *
 * WHAT WAS ALREADY RULED OUT BEFORE THIS WAS WRITTEN, by driving the REAL
 * combined Worker in miniflare: the server path is sound for another supplier
 * exactly as for his own — mint the other supplier's code, create the offer,
 * read it back through the scoped admin list, `POST /offers/delete` with the
 * offerId that list returned, and the product leaves `/supply-projections`
 * (the collection Shop+'s Opportunités reads) in the same request.
 *
 * SO THE ONLY PLACE LEFT TO LOOK IS THE SCREEN, and no test in this repo had
 * ever pressed « Supprimer ce produit ». This walk does: it scopes the list to
 * the OTHER supplier, opens the product, confirms the delete, and asserts the
 * bytes that left the app — because « the call site is in the file » cannot
 * tell you which offerId a row actually carried.
 */

const OPS_KEY = 'cle-ops';
const MOI = 'supplier-founder-001';
const AUTRE = 'supplier-aicha-002';

const row = (offerId: string, pv: string, name: string) => ({
  offerId,
  productVersionId: pv,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: [],
});

/** His book: the inventory, the delete, and who holds a code. */
function livre(bySupplier: Record<string, ReturnType<typeof row>[]>): {
  routes: Route[];
  state: { deleted: { offerId: string; productVersionId: string }[] };
} {
  const state = { deleted: [] as { offerId: string; productVersionId: string }[] };
  const routes: Route[] = [
    (path, body) => {
      if (path !== '/offers/delete') return null;
      const offerId = String(body?.['offerId'] ?? '');
      const productVersionId = String(body?.['productVersionId'] ?? '');
      state.deleted.push({ offerId, productVersionId });
      for (const id of Object.keys(bySupplier)) {
        bySupplier[id] = (bySupplier[id] ?? []).filter((r) => r.offerId !== offerId);
      }
      return { status: 200, json: { status: 'deleted', offerId } };
    },
    // THE INVENTORY — the read his device really makes, because his ops key is
    // on it. Every offer, tagged with whose it is; this is what makes « Tous »
    // true and what makes an orphan reachable.
    (path, _b, _s, headers) => {
      if (path !== '/offers/inventaire') return null;
      // THE CREDENTIAL IS CHECKED, as the real route checks it (verifier
      // BLOCKER). A fake that answered 200 to anything would go green over a
      // port sending the wrong header, with every suite still passing.
      if (headers['authorization'] !== `Bearer ${OPS_KEY}`) {
        return { status: 401, json: { error: 'unauthorized' } };
      }
      return {
        status: 200,
        json: {
          asOf: '2026-08-11T08:00:00.000Z',
          items: Object.entries(bySupplier).flatMap(([sup, rows]) =>
            rows.map((r) => ({ ...r, supplierId: sup })),
          ) as never,
        },
      };
    },
    // The roster read (his ops key) — the DOOR-HOLDERS half of the chip row.
    //
    // ⚠ `mintedAt` IS A REAL DATE, and that is a fix, not a detail (§9.8): this
    // fake used to answer `mintedAt: 'x'`, which `readCodeRow` DROPS as
    // malformed (`Date.parse` → NaN). So every row was silently discarded and
    // this half of the roster had never once reached the screen — the fake made
    // a wired read look wired while producing nothing.
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? {
            status: 200,
            json: {
              ok: true,
              codes: [
                { supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true },
                { supplierId: AUTRE, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true },
              ],
            },
          }
        : null,
  ];
  return { routes, state };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
  storage({ 'boutik.operateur.cle': OPS_KEY });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/**
 * BOUTIK-R2 phase 2b (pack F-06) — THE ROWS. One row per product, read in the
 * pack's order, and the two promises the old big cards kept: he sees at a
 * glance which products carry a clip (founder report 2026-08-03), and a hidden
 * product says why, never « En ligne ». Then the row is a real door: it opens
 * the product's page, and « Retour » brings him back to the same list.
 */
describe('PRODUITS — the rows say what each product is, and open its page', () => {
  const livre2 = () => {
    const vivant = { ...row('offer-bazin', 'pv-bazin', 'Bazin brodé'), assetRefs: ['media/hero-bazin'], videoRef: 'media/clip-bazin' };
    const cache = { ...row('offer-sac', 'pv-sac', 'Sac en raphia'), hiddenReason: 'stock_unconfirmed' };
    // hidden AND with a clip: the tag still says « Vidéo », never « En ligne »
    const cacheVideo = { ...row('offer-pagne', 'pv-pagne', 'Pagne tissé'), assetRefs: ['media/hero-pagne'], videoRef: 'media/clip-pagne', hiddenReason: 'stock_unconfirmed' };
    return livre({ [MOI]: [vivant as never, cache as never, cacheVideo as never] });
  };
  const nb = (screen: { texts(): string[] }, mot: string): number => screen.texts().filter((x) => x === mot).length;

  it('a product with a clip carries « Vidéo »; a live one « En ligne »; a hidden one its reason instead', async () => {
    const svc = livre2();
    wire(svc.routes);
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />,
    );
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(screen.shows('Sac en raphia')).toBe(true);
    expect(nb(screen, t('produits.tag_video')), 'two clips, two tags').toBe(2);
    expect(nb(screen, t('produits.tag_en_ligne')), 'one live product, one « En ligne »').toBe(1);
    const p = phraseCachee({ hiddenReason: 'stock_unconfirmed' }, Date.now());
    expect(screen.shows(t(p.key).replace('{date}', p.date)), 'the hidden row says why').toBe(true);
    // base price and commission, the supplier's two numbers — never a buyer price
    expect(screen.shows(`${formatF(10_000)} · ${t('publier.ligne_commission')} ${formatF(1_000)}`)).toBe(true);
    expect(screen.shows(t('produits.stock_n').replace('{n}', '5'))).toBe(true);
    screen.unmount();
  });

  it('no media base ⇒ no « Vidéo » tag: the list never names a clip it cannot reach', async () => {
    delete process.env['EXPO_PUBLIC_MEDIA_BASE'];
    const svc = livre2();
    wire(svc.routes);
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />,
    );
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(nb(screen, t('produits.tag_video'))).toBe(0);
    screen.unmount();
  });

  it('the row opens the product page, and « Retour » brings him back to the same list', async () => {
    const svc = livre2();
    wire(svc.routes);
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />,
    );
    await screen.press('Bazin brodé');
    expect(screen.canPress(t('nav.retour')), 'the page has its way back').toBe(true);
    expect(screen.canPress(t('produits.stock_confirmer')), 'its principal act is there and pressable').toBe(true);
    expect(screen.shows('Sac en raphia'), 'the list is gone while the page is open').toBe(false);
    await screen.press(t('nav.retour'));
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(screen.shows('Sac en raphia')).toBe(true);
    screen.unmount();
  });
});

describe('PRODUITS — supprimer, his own and another supplier’s alike', () => {
  it('a product listed FOR ANOTHER SUPPLIER can be opened and DELETED, with ITS OWN ids on the wire', async () => {
    const book = {
      [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')],
      [AUTRE]: [row('offer-autre', 'pv-autre', 'Sac de Aïcha')],
    };
    const svc = livre(book);
    const w = wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    // Both products are on his screen — the read happened.
    expect(screen.shows('Sac de Aïcha')).toBe(true);

    // Open the OTHER supplier's product…
    await screen.press('Sac de Aïcha');
    // …and its delete is offered, not hidden for a product that is not his.
    expect(screen.canPress('Supprimer ce produit'), 'the delete must be reachable').toBe(true);

    // Two taps: the control, then the confirmation.
    await screen.press('Supprimer ce produit');
    expect(screen.shows('Il sera retiré de votre boutique et de Shop+.')).toBe(true);
    await screen.press('Oui, supprimer');

    // THE BYTES THAT LEFT THE APP — the whole point. A row that carried the
    // wrong offerId would 200 as `idempotent` server-side and the product
    // would stay on Shop+ forever, which is exactly the reported symptom.
    expect(svc.state.deleted).toEqual([{ offerId: 'offer-autre', productVersionId: 'pv-autre' }]);
    const posts = w.calls.filter((c) => c.path === '/offers/delete');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.method).toBe('POST');

    // …and the screen re-read: the product is gone, HIS is untouched.
    expect(screen.texts().join(' '), 'the deleted product must leave the list').not.toContain('Sac de Aïcha');
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    screen.unmount();
  });

  it('two taps on « Oui, supprimer » in one frame send ONE delete (pack C15)', async () => {
    const book = { [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] };
    const svc = livre(book);
    const w = wire(svc.routes);
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />,
    );
    await screen.press('Bazin du fondateur');
    await screen.press('Supprimer ce produit');
    const oui = screen.tree.root.findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['accessibilityLabel'] === 'Oui, supprimer');
    expect(oui).toHaveLength(1);
    await act(async () => {
      (oui[0]!.props['onPress'] as () => void)();
      (oui[0]!.props['onPress'] as () => void)();
    });
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/offers/delete'), 'a double tap must not send twice').toHaveLength(1);
    screen.unmount();
  });

  it('his OWN product deletes with its own ids too — the two paths are one path', async () => {
    const book = {
      [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')],
      [AUTRE]: [row('offer-autre', 'pv-autre', 'Sac de Aïcha')],
    };
    const svc = livre(book);
    wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    await screen.press('Bazin du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');

    expect(svc.state.deleted).toEqual([{ offerId: 'offer-moi', productVersionId: 'pv-moi' }]);
    screen.unmount();
  });

  it('a REFUSED delete keeps the product and says so — never a silent disappearance', async () => {
    const book = { [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] };
    const svc = livre(book);
    // REFUSED BY NAME, as the real door refuses: a 5xx is a LOST answer and is
    // read again instead (REPONSE-PERDUE, walked in rendu-reponse-perdue-produits).
    wire([(path) => (path === '/offers/delete' ? { status: 400, json: { error: 'malformed' } } : null), ...svc.routes]);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    await screen.press('Bazin du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');

    // The fiche STAYS, with its designed sentence — a product that vanished
    // from the screen while the server still holds it is the worst outcome
    // here, because he would stop looking for it.
    // The REAL sentence, not the key, and not a disjunction with something that
    // is always true — `texts().length > 0` was the first spelling here and it
    // asserted nothing at all (§9.7, caught before it could lie).
    expect(screen.shows('La suppression n’a pas abouti. Vérifiez le réseau et réessayez.')).toBe(true);
    expect(screen.shows('Bazin du fondateur'), 'the product must still be on screen').toBe(true);
    expect(screen.canPress('Supprimer ce produit'), 'he must be able to try again').toBe(true);
    screen.unmount();
  });
});

describe('INVENTAIRE-COMPLET — an ORPHANED product is reachable and deletable', () => {
  /**
   * FOUNDER REPORT 2026-08-11, with a screenshot of three products still on
   * Opportunités: « these 3 products was deleted from boutik+ and does not
   * exist anymore there, but they are still present in opportunites on shop+. »
   *
   * THEY WERE NEVER DELETED. His Produits tab can only ask `?supplierId=…`, and
   * it took those ids from the ACTIVE-CODE roster — so the moment a supplier's
   * code is revoked, that supplier's products fall out of every read the screen
   * can make: invisible here, undeletable here, and still served to Shop+'s
   * Opportunités forever, because that collection walks the INDEX and the index
   * does not care who holds a code.
   *
   * THIS WALK IS THE BUG, REPRODUCED: the roster names ONLY him, and a product
   * belongs to a supplier who holds no code. Before the fix the screen rendered
   * nothing for it and there was no way to reach the delete.
   */
  const ORPHELIN = 'supplier-code-revoque-003';

  function livreAvecOrphelin(): ReturnType<typeof livre> & { book: Record<string, ReturnType<typeof row>[]> } {
    const book = {
      [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')],
      [ORPHELIN]: [row('offer-orphelin', 'pv-orphelin', 'CHOIN')],
    };
    const base = livre(book);
    const routes: Route[] = [
      // The INVENTORY — every offer, tagged with whose it is. This is the read
      // that makes an orphan reachable.
      // The ROSTER names only HIM — the orphan's code was revoked. This is
      // exactly the state that made the product unreachable. (The inventory
      // route itself comes from `livre` below, credential check included.)
      (path) =>
        path === '/fulfillment/supplier-codes'
          ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
          : null,
      ...base.routes,
    ];
    return { ...base, routes, book };
  }

  it('a product whose supplier holds NO CODE is still on his screen', async () => {
    const svc = livreAvecOrphelin();
    wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    expect(
      screen.shows('CHOIN'),
      'a product nobody can see is a product nobody can delete — and Shop+ keeps selling it',
    ).toBe(true);
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    screen.unmount();
  });

  it('and he can DELETE it — the ids on the wire are the orphan’s own', async () => {
    const svc = livreAvecOrphelin();
    wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    await screen.press('CHOIN');
    expect(screen.canPress('Supprimer ce produit')).toBe(true);
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');

    expect(svc.state.deleted).toEqual([{ offerId: 'offer-orphelin', productVersionId: 'pv-orphelin' }]);
    screen.unmount();
  });

  it('with NO ops key on the device NOTHING is read — no inventory, no scoped list — and the screen says where the key goes', async () => {
    // CLE-FONDATEUR-1: the scoped list used to run on the key baked into the
    // page, so a keyless browser still read his products. It no longer can.
    storage({});
    const svc = livreAvecOrphelin();
    const w = wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    expect(w.calls.filter((c) => c.path.startsWith('/offers')), 'a keyless device reads nothing').toEqual([]);
    expect(screen.shows("Vos produits s'affichent ici avec votre clé d'opérateur.")).toBe(true);
    expect(screen.texts().join(' ')).not.toContain('Bazin du fondateur');
    expect(screen.texts().join(' ')).not.toContain('CHOIN');
    screen.unmount();
  });
});

describe('L’INVENTAIRE EST SA LECTURE — the credential on the wire', () => {
  /**
   * VERIFIER BLOCKER: nothing in this app could assert a credential, because
   * the harness did not record headers. A port sending the wrong header name,
   * the wrong scheme, or the bundled write key would have left every suite
   * green while his Produits tab silently fell back to the poorer read.
   */
  it('sends HIS ops key as a Bearer — not the bundled write key', async () => {
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] });
    const w = wire(svc.routes);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    const inv = w.calls.find((c) => c.path === '/offers/inventaire');
    expect(inv, 'the inventory must actually be asked for').toBeDefined();
    expect(inv?.headers['authorization']).toBe(`Bearer ${OPS_KEY}`);
    // The bundled write key must NEVER be what opens supplier identity.
    expect(inv?.headers['x-write-key']).toBeUndefined();
    screen.unmount();
  });

  /**
   * ═══ RETRAIT-ACCÈS (founder, 2026-08-11) ═══
   *
   * « these 3 suppliers was cut access from fournisseurs but they are still
   * showing with their products on produits », then « their products and their
   * chip on boutik+ gets removed as well when they have been cut access ».
   *
   * The SERVICE side is proven on real workerd (revoke → the product leaves
   * `/supply-projections` and the inventory; re-mint → it comes back). What only
   * a walk can answer is his actual sentence: is the CHIP gone from the screen.
   */
  it('a cut-off supplier loses his chip AND his products — his own are untouched', async () => {
    // The service has already retired Aïcha's products: they are in neither the
    // inventory nor the code roster, which is exactly what the real Worker
    // answers after a revoke.
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] });
    wire([
      (path) =>
        path === '/fulfillment/supplier-codes'
          ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
          : null,
      ...svc.routes,
    ]);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );

    // Settled FULLY first — otherwise « the chip is gone » would be proven by a
    // read that had simply not landed yet, which is no proof at all.
    await screen.settle();
    // HIS SENTENCE, asserted: the supplier is nowhere on the screen.
    expect(screen.shows(AUTRE), 'the cut-off supplier’s chip must be gone').toBe(false);
    expect(screen.shows('Sac de Aïcha'), 'and his products with it').toBe(false);
    // …and the founder's own product is still there — the act is scoped to one
    // supplier, and a screen that lost everything would « pass » this test.
    expect(screen.shows('Bazin du fondateur'), 'his own products survive').toBe(true);
    screen.unmount();
  });

  it('a supplier who holds a code but has listed NOTHING keeps his chip', async () => {
    // The narrowness that stops the fix over-reaching: the chip row is the
    // union of door-holders and product-owners, so a real supplier with an
    // empty shelf is still selectable — his honest « rien encore », not an
    // absence that looks like a cut-off.
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] });
    wire(svc.routes); // the default roster names MOI *and* AUTRE
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );
    // The roster read is a SECOND round trip behind the inventory's — settle
    // once more so the chip row is asserted against the screen he ends up with,
    // not the one that exists for a few milliseconds.
    await screen.settle();
    expect(screen.shows(AUTRE), 'a door-holder with no products keeps his chip').toBe(true);
    // …and choosing him never strands the founder (pack F-07, phase 2b
    // review): the empty list keeps the supplier choice, « Tous » brings the
    // others back.
    await screen.press(AUTRE);
    expect(screen.shows('Bazin du fondateur')).toBe(false);
    expect(screen.canPress(t('produits.filtre_tous')), 'the way back to every supplier').toBe(true);
    await screen.press(t('produits.filtre_tous'));
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    screen.unmount();
  });

  /**
   * ⚠ THE SHRINK, ON A SCREEN THAT IS ALREADY OPEN (verifier MAJOR).
   *
   * The two walks above both mount FRESH with the revoke already applied, so
   * neither could see the real defect: the door-holders half of the chip row was
   * read once at mount and frozen for the component's lifetime. This is a web
   * app and he keeps tabs open — cut a supplier off in Fournisseurs, come back
   * to Produits, and the chip was still there, served by the frozen half, while
   * his products had correctly gone. That is his original complaint, recreated
   * by the fix meant to end it.
   *
   * So this walk keeps ONE mounted screen and changes what the service answers
   * underneath it, exactly as a revoke in another tab does.
   */
  it('a supplier cut off WHILE THIS SCREEN IS OPEN loses his chip on the next read', async () => {
    // ⚠ AÏCHA HOLDS A DOOR AND OWNS NOTHING — and that is the whole design of
    // this test. If she owned products, the INVENTORY half alone would drop her
    // chip when they were retired, and this walk would pass while the frozen
    // door-holder half stayed broken (it did, in its first version — proven by
    // mutation: freezing that half left this green). Her chip can ONLY come from
    // the code roster, so only a REFRESHED roster can take it away.
    const book: Record<string, ReturnType<typeof row>[]> = {
      [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur'), row('offer-pagne', 'pv-pagne', 'Pagne du fondateur')],
    };
    // The roster the service answers, MUTABLE — this is the revoke.
    //
    // ⚠ A REVOKE LEAVES A TOMBSTONE, IT DOES NOT ERASE THE ROW (founder
    // 2026-08-11: erasing it left « no way to remint code under the same
    // supplier again »). So the fake must answer what the real service
    // answers — the row STILL THERE, carrying `revokedAt` — or this walk
    // would prove nothing about the filter that has to drop it. Proven by
    // mutation: with the row simply removed, deleting the filter stayed green.
    let coupe: string | null = null;
    const svc = livre(book);
    wire([
      (path) =>
        path === '/fulfillment/supplier-codes'
          ? {
              status: 200,
              json: {
                ok: true,
                codes: [MOI, AUTRE].map((supplierId) => ({
                  supplierId,
                  mintedAt: '2026-08-01T08:00:00.000Z',
                  revelable: true,
                  ...(supplierId === coupe ? { revokedAt: '2026-08-11T15:00:00.000Z' } : {}),
                })),
              },
            }
          : null,
      ...svc.routes,
    ]);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(
      <SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />,
    );
    await screen.settle();
    expect(screen.shows(AUTRE), 'he is on screen to begin with').toBe(true);

    // ── THE REVOKE, in another tab: her row is MARKED, not removed ──
    coupe = AUTRE;

    // LISTE-TENUE-1 — a supplier choice reads nothing any more, so « the next
    // read » is one an act of his asks for. No remount.
    await screen.press('Pagne du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();

    expect(screen.shows(AUTRE), 'the chip must go without an app restart').toBe(false);
    expect(screen.shows('Bazin du fondateur'), 'his own products survive').toBe(true);
    screen.unmount();
  });
});

/**
 * ═══ LISTE-TENUE-1 — the list that arrived is the list he works on ═══
 *
 * The inventory is his ONE read. When it does not arrive, whole, the screen
 * says that and nothing else: not that he has no product, not that his key is
 * wrong. And once it has arrived, choosing a supplier is a choice in the list
 * he holds, not a new walk of the whole catalogue.
 */
describe('LISTE-TENUE-1 — the inventory arrives whole, or the screen says it did not', () => {
  const PAGE_1 = [
    { ...row('offer-moi', 'pv-moi', 'Bazin du fondateur'), supplierId: MOI },
    { ...row('offer-autre', 'pv-autre', 'Sac de Aïcha'), supplierId: AUTRE },
  ];
  const PAGE_2 = [{ ...row('offer-autre-2', 'pv-autre-2', 'Panier de Aïcha'), supplierId: AUTRE }];
  /** The inventory in two pages, and what its second page answers right now. */
  const enDeuxPages = (seconde: { panne: boolean }): Route[] => [
    (path, _b, search) => {
      if (path !== '/offers/inventaire') return null;
      if (search.get('cursor') === null) return { status: 200, json: { items: PAGE_1 as never, next: 'offer-autre' } };
      return seconde.panne ? { status: 503, json: { error: 'unavailable' } } : { status: 200, json: { items: PAGE_2 as never } };
    },
    ...livre({}).routes,
  ];
  const monter = (cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } }) =>
    mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />);
  const ECHEC = t('produits.lecture_echec');

  it('ONE page of two fails: the list did not arrive — never « aucun produit », never his key — and « Réessayer » brings it', async () => {
    const seconde = { panne: true };
    const w = wire(enDeuxPages(seconde));
    const screen = await monter();
    await screen.settle();
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const lu = screen.texts().join(' ');
    for (const faux of [t('produits.vide'), 'Aucun produit', 'clé', 'Liste partielle']) expect(lu, faux).not.toContain(faux);
    // A half list is not shown either: « Panier de Aïcha » would be missing with nothing saying so.
    expect(screen.shows('Bazin du fondateur')).toBe(false);
    // The inventory answers for every supplier: no poorer list is asked for behind it.
    expect(w.calls.filter((c) => c.path === '/offers')).toEqual([]);

    seconde.panne = false;
    await screen.press(t('produits.reessayer'));
    await screen.settle();
    for (const nom of ['Bazin du fondateur', 'Sac de Aïcha', 'Panier de Aïcha']) expect(screen.shows(nom), nom).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('he comes back to the page and the read fails: the last good list stays, WHOLE and named as older', async () => {
    const seconde = { panne: false };
    wire(enDeuxPages(seconde));
    const cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } };
    const avant = await monter(cache);
    await avant.settle();
    // He leaves on one supplier's list: what is kept is the whole of it all the same.
    await avant.press(AUTRE, 0);
    avant.unmount();

    seconde.panne = true;
    const screen = await monter(cache);
    await screen.settle();
    expect(screen.shows(ECHEC)).toBe(true);
    expect(screen.shows(t('produits.lecture_echec_cache')), 'an older list is never shown as today’s').toBe(true);
    for (const nom of ['Bazin du fondateur', 'Sac de Aïcha', 'Panier de Aïcha']) expect(screen.shows(nom), nom).toBe(true);
    expect(screen.texts().join(' ')).not.toContain('clé');
    // Still a list he can use: a product opens from it.
    await screen.press('Panier de Aïcha');
    expect(screen.canPress(t('nav.retour'))).toBe(true);
    screen.unmount();
  });

  it('the kept list is searched and filtered like the list, and still says it is partial', async () => {
    const panne = { vrai: false };
    wire([
      (path) =>
        path !== '/offers/inventaire' ? null
        : panne.vrai ? { status: 503, json: { error: 'unavailable' } }
        // The page cap: every page names a next one, so the read stops there.
        : { status: 200, json: { items: [...PAGE_1, ...PAGE_2] as never, next: 'encore' } },
      ...livre({}).routes,
    ]);
    const cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } };
    const avant = await monter(cache);
    await avant.settle();
    expect(avant.shows(t('produits.inventaire_partiel'))).toBe(true);
    avant.unmount();

    panne.vrai = true;
    const screen = await monter(cache);
    await screen.settle();
    expect(screen.shows(ECHEC)).toBe(true);
    expect(screen.shows(t('produits.inventaire_partiel')), 'an older partial list is partial all the same').toBe(true);
    await screen.press(t('produits.filtre_vous'));
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    expect(screen.shows('Sac de Aïcha')).toBe(false);
    await screen.press(t('produits.filtre_tous'));
    await screen.type('panier');
    expect(screen.shows('Panier de Aïcha')).toBe(true);
    expect(screen.shows('Bazin du fondateur')).toBe(false);
    screen.unmount();
  });

  it('he counts, or deletes, and the read behind it fails: he keeps his list, without the product he deleted', async () => {
    const panne = { vrai: false };
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur'), row('offer-pagne', 'pv-pagne', 'Pagne du fondateur'), row('offer-sac', 'pv-sac', 'Sac du fondateur')] });
    const w = wire([
      (path) => (path === '/offers/inventaire' && panne.vrai ? { status: 503, json: { error: 'unavailable' } } : null),
      (path) => (path === '/offers/stock/attente' ? { status: 200, json: { enAttente: 0 } } : null),
      (path) => (path === '/offers/stock' ? { status: 200, json: { status: 'adjusted', available: 7, stockConfirmedAt: '2026-12-22T08:00:00.000Z', compte: 7, enAttente: 0 } } : null),
      ...svc.routes,
    ]);
    const screen = await monter();
    await screen.settle();
    const voit = (): string[] => ['Bazin du fondateur', 'Pagne du fondateur', 'Sac du fondateur'].filter((n) => screen.shows(n));

    panne.vrai = true;
    await screen.press('Bazin du fondateur');
    await screen.press('Confirmer le stock');
    await screen.type('7');
    await screen.press('Envoyer');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/offers/stock'), 'the count went').toHaveLength(1);
    await screen.press(t('nav.retour'));
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('produits.lecture_echec_cache'))).toBe(true);
    expect(voit()).toEqual(['Bazin du fondateur', 'Pagne du fondateur', 'Sac du fondateur']);

    await screen.press('Pagne du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(svc.state.deleted.map((x) => x.offerId)).toEqual(['offer-pagne']);
    expect(screen.shows(ECHEC)).toBe(true);
    expect(voit(), 'a deleted product is in no list, older or not').toEqual(['Bazin du fondateur', 'Sac du fondateur']);
    screen.unmount();
  });

  it('a read asked before he deleted, by a visit he has left, does not bring the product back', async () => {
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur'), row('offer-pagne', 'pv-pagne', 'Pagne du fondateur')] });
    wire(svc.routes);
    const cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } };
    // The first visit's inventory read is answered by the service, but its answer stays on the road.
    const reseau = globalThis.fetch;
    let arrive: (() => void) | null = null;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const res = await reseau(url, init);
      if (arrive === null && String(url).includes('/offers/inventaire')) await new Promise<void>((r) => { arrive = r; });
      return res;
    }) as typeof globalThis.fetch;
    const avant = await monter(cache);
    await avant.settle();
    expect(arrive, 'the first read is out').not.toBeNull();
    avant.unmount();

    const screen = await monter(cache);
    await screen.settle();
    await screen.press('Pagne du fondateur');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(screen.shows('Pagne du fondateur')).toBe(false);

    await act(async () => { arrive!(); await Promise.resolve(); });
    await screen.settle();
    await screen.type('a'); // any redraw
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    expect(screen.shows('Pagne du fondateur'), 'a deleted product came back « En ligne »').toBe(false);
    screen.unmount();
  });

  it('he counts, then deletes while the read behind the count is still out: that older answer does not put the product back', async () => {
    const svc = livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur'), row('offer-pagne', 'pv-pagne', 'Pagne du fondateur')] });
    wire([
      (path) => (path === '/offers/stock/attente' ? { status: 200, json: { enAttente: 0 } } : null),
      (path) => (path === '/offers/stock' ? { status: 200, json: { status: 'adjusted', available: 7, stockConfirmedAt: '2026-12-22T08:00:00.000Z', compte: 7, enAttente: 0 } } : null),
      ...svc.routes,
    ]);
    const reseau = globalThis.fetch;
    let lectures = 0;
    let arrive: (() => void) | null = null;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).includes('/offers/inventaire')) return reseau(url, init);
      lectures += 1;
      const n = lectures;
      if (n === 3) throw new TypeError('Network request failed');
      const res = await reseau(url, init);
      if (n === 2) await new Promise<void>((r) => { arrive = r; });
      return res;
    }) as typeof globalThis.fetch;
    const screen = await monter();
    await screen.settle();
    await screen.press('Pagne du fondateur');
    await screen.press('Confirmer le stock');
    await screen.type('7');
    await screen.press('Envoyer');
    await screen.settle();
    expect(arrive, 'the read behind the count is out').not.toBeNull();
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(svc.state.deleted.map((x) => x.offerId)).toEqual(['offer-pagne']);
    await act(async () => { arrive!(); await Promise.resolve(); });
    await screen.settle();
    expect(lectures, 'the read the delete asked for was made').toBe(3);
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    expect(screen.shows('Pagne du fondateur'), 'a deleted product came back').toBe(false);
    screen.unmount();
  });

  it('the last product of a supplier who holds no code is deleted: his button goes, and the list is « Tous » again', async () => {
    const PARTI = 'supplier-parti-009';
    wire(livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')], [PARTI]: [row('offer-parti', 'pv-parti', 'Chaise pliante')] }).routes);
    const screen = await monter();
    await screen.settle();
    await screen.press(PARTI, 0);
    await screen.press('Chaise pliante');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(screen.shows(PARTI)).toBe(false);
    expect(screen.shows(t('produits.vide')), 'his catalogue is not empty').toBe(false);
    expect(screen.shows('Bazin du fondateur'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a supplier’s button shows his products from the list on screen: nothing is read again', async () => {
    const w = wire(enDeuxPages({ panne: false }));
    const screen = await monter();
    await screen.settle();
    const lus = w.calls.length;
    const voit = (): string[] => ['Bazin du fondateur', 'Sac de Aïcha', 'Panier de Aïcha'].filter((n) => screen.shows(n));

    await screen.press(AUTRE, 0); // the button: the rows under it carry the same id
    expect(voit()).toEqual(['Sac de Aïcha', 'Panier de Aïcha']);
    await screen.press(t('produits.filtre_vous'));
    expect(voit()).toEqual(['Bazin du fondateur']);
    await screen.press(t('produits.filtre_tous'));
    expect(voit()).toEqual(['Bazin du fondateur', 'Sac de Aïcha', 'Panier de Aïcha']);
    expect(w.calls.slice(lus).map((c) => c.path), 'a choice is not a read').toEqual([]);

    // Whose product each row is stays true under every choice: the row opened
    // is the row named.
    await screen.press(AUTRE, 0);
    await screen.press('Panier de Aïcha');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    expect(w.calls.find((c) => c.path === '/offers/delete')?.body).toMatchObject({ offerId: 'offer-autre-2', productVersionId: 'pv-autre-2' });
    screen.unmount();
  });

  it('a supplier with nothing listed: said as his, and « Voir tous les produits » needs no read', async () => {
    const w = wire(livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] }).routes);
    const screen = await monter();
    await screen.settle();
    const lus = w.calls.length;
    await screen.press(AUTRE);
    expect(screen.shows(t('produits.vide_fournisseur'))).toBe(true);
    await screen.press(t('produits.voir_tous'));
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    expect(w.calls.slice(lus).map((c) => c.path)).toEqual([]);
    screen.unmount();
  });

  it('his key left this device while the list was open: the next read says where the key goes, never « aucun produit »', async () => {
    const cles = storage({ 'boutik.operateur.cle': OPS_KEY });
    wire(livre({ [MOI]: [row('offer-moi', 'pv-moi', 'Bazin du fondateur')] }).routes);
    const screen = await monter();
    await screen.settle();
    await screen.press('Bazin du fondateur');
    cles.clear(); // « Oublier » in another tab
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    await screen.settle();
    expect(screen.shows(t('produits.sans_cle')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('produits.vide'))).toBe(false);
    screen.unmount();
  });
});
