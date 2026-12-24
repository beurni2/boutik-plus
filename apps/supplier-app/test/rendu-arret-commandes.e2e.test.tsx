import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { ouvrir } from './console-nav';
import { bureauParametres, onglet } from './parametres-nav';
import { parLeNavigateur, type Porte } from './par-le-navigateur';
import { AppV2 } from '../src/v2/AppV2';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * ═══ RENDU-RÉEL + THE SEAM — ARRET-COMMANDES-CONSOLE-1: he stops every new order, on the two REAL Workers ═══
 *
 * Shop+'s own Worker and Boutik+'s order service run side by side, wired as
 * their two configs wire them, with a shop online and one product on sale. The
 * founder's whole console is mounted, and by his own taps he stops the new
 * orders, comes back to his overview, and lets them start again.
 *
 * The outcome is asked of SHOP+, never of the page: a buyer asks a new price
 * and is refused by name, while the buyer who already had hers can still order.
 *
 * Shop+'s door has no recorded form yet, so every answer walked here is its
 * real one, and it is reached as his browser reaches it: Shop+ is asked for
 * leave before his key is sent, and with no leave the call never goes out.
 * Two bad days are made on the way: an answer lost after Shop+ wrote it, and a
 * Shop+ that does not have the door — the real Worker is then asked for a door
 * it does not know, and what it says is its own.
 *
 * WHAT IT MAY NEVER CLAIM: appearance — the harness bound (test/rendu.tsx).
 */

const Miniflare = miniflareDuDepot();
type Monde = InstanceType<typeof Miniflare> & { getWorker(nom: string): Promise<Porte> };
type Json = Record<string, unknown>;

const OFFRE_SERVICE = fileURLToPath(new URL('../../../services/offer-service', import.meta.url));
const SHOP_SERVICE = join(SHOP.bundle, '..', '..', '..');
/** The day each Worker's own config names: the runtime it is deployed on. */
const compat = (service: string): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(join(service, 'wrangler.toml'), 'utf8'));
  if (found === null) throw new Error(`${service}/wrangler.toml has no compatibility_date`);
  return found[1]!;
};

const CLE_OPS = 'seam-ops-secret-arret-commandes-kkk';
const CLE_C = 'test-cle-c-arret-commandes';
const LIVRAISON = 'test-fulfillment-write-arret-cmd';
const LECTURE = 'test-supply-read-arret-commandes';
const PORTE = '/checkout/arret';
const PV = 'pv-arret-commandes';
const ZONE = 'Gounghin, Ouagadougou';

/** The heading of the page of the stop: it stands there before Shop+ has answered. */
const TITRE = 'Toutes les commandes';
const OUVERT = 'Les clientes peuvent commander sur Shop+.';
const ARRETER = 'Arrêter les commandes';
const OUI_ARRETER = 'Oui, tout arrêter';
const ARRETEES = /^Commandes arrêtées (aujourd'hui|le \d\d\/\d\d) à \d{1,2} h \d\d\.$/;
const SENS = 'Les clientes voient encore les produits, mais ne peuvent plus commander. Un prix donné avant l’arrêt reste bon 15 minutes.';
const REPRENDRE = 'Reprendre les commandes';
const OUI_REPRENDRE = 'Oui, reprendre';
const RAPPEL = 'Toutes les nouvelles commandes sont arrêtées sur Shop+.';
const VOIR = 'Voir l’arrêt';
const INCONNU = 'On ne sait pas si les commandes sont arrêtées : pas de réponse claire. Réessayez.';
const INCERTAIN = 'Pas de réponse claire : le changement est peut-être passé. Voici ce que dit Shop+ maintenant.';
const REGLAGE = 'Les commandes sont arrêtées dans les réglages de Shop+. Vous ne pouvez pas les reprendre d’ici.';
const REFUSEE = "Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.";

let monde!: Monde;
let dir = '';
let boutique!: { slug: string; resellerId: string };
/** Any call a Worker tried to make to the open network: none has a reason to. */
const dehors: string[] = [];
const previous = globalThis.fetch;

/** Which Shop+ the console is wired to: the one of every walk, or one whose own settings hold the orders. */
let shopDuJour: 'shop' | 'regle' = 'shop';
/** Every call the console made on the stop's door, in order: the method, what it carried, and whether it is over. */
let demandes: { methode: string; corps: unknown; finie: boolean }[] = [];
/** The next answers of that door to lose on the way back, once Shop+ has written. */
let perdre = 0;
/** This Shop+ is older than the door. */
let sansLaPorte = false;
/** The key Shop+ takes today: changed there, the one the console held is refused on every door. */
let cleDuJour = CLE_C;
/** The next answer of that door waits here, on its way back, until the walk lets it go. */
let porteTenue: Promise<void> | null = null;

async function porte(nom: 'shop' | 'regle' | 'offre', chemin: string, corps?: unknown, entetes: Record<string, string> = {}): Promise<{ status: number; json: Json; text: string }> {
  const w = await monde.getWorker(nom);
  const res = await w.fetch(`http://${nom}.test${chemin}`, corps === undefined
    ? { headers: entetes }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps) });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* the text says it */ }
  return { status: res.status, json, text };
}
const porteur = (cle: string): Record<string, string> => ({ Authorization: `Bearer ${cle}` });
const photo = (n: string) => ({ ref: `media/0f8fad5b-d9cb-469f-a165-70867728950${n}`, sha256: n.repeat(64), mimeType: 'image/jpeg' });

/** A supplier admitted, his product in the book, and the offer version Shop+ must quote. */
async function produit(): Promise<string> {
  const offre = await monde.getWorker('offre');
  const admis = await admettre({ dispatchFetch: (url, init) => offre.fetch(url, init) }, 'http://offre.test', CLE_OPS, 'Chez Aminata');
  const seme = await porte('offre', '/offers', {
    commandId: 'seed-arret-commandes', offerId: 'offer-arret-commandes',
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Bazin brodé', productCode: 'ARRET-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
      effective: '2026-07-01T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
    },
    available: 10,
    asOf: '2026-12-02T08:00:00.000Z',
    // A product with no photo is not for sale.
    assets: {
      masterRef: { ref: `private/device/${'a'.repeat(64)}`, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
      heroSquare: photo('b'), heroVertical: photo('c'), proof: photo('d'),
      detail: [], hashes: ['a'.repeat(64)], processingVersion: 'premium-frame.v1',
    },
  }, porteur(CLE_OPS));
  expect(seme.status, seme.text).toBe(200);
  const lu = await porte('offre', `/supply-projection/${PV}`, undefined, porteur(LECTURE));
  expect(lu.status, lu.text).toBe(200);
  return String((lu.json['value'] as Json)['offerVersion']);
}

/** A reseller admitted on his key C, her shop online, the product in it. */
async function ouvrirBoutique(offerVersion: string): Promise<{ slug: string; resellerId: string }> {
  const at = '2026-12-02T08:00:00.000Z';
  const s = await porte('shop', '/reseller/signup', { name: 'Awa Traoré', email: 'awa.arret@example.bf', phone: '+226 70 11 22 00', password: 'grain-de-nere-77' });
  expect(s.status, s.text).toBe(200);
  const resellerId = String(s.json['accountId']);
  const elle = porteur(String(s.json['session']));
  const code = await porte('shop', '/reseller/accounts/access-code', { accountId: resellerId }, porteur(CLE_C));
  expect(code.status, code.text).toBe(200);
  expect((await porte('shop', '/reseller/admission', { code: code.json['code'] }, elle)).status).toBe(200);
  const d = /^rs-(\d{4})$/.exec(resellerId)?.[1];
  expect(d, resellerId).toBeDefined();
  const id = `sf-${d!}`;
  const shortCode = `ARRET-${d!}`;
  const cree = await porte('shop', '/storefronts', {
    commandId: `cmd-create-${id}`, id, resellerId, shortCode, name: 'Boutique de Awa', zone: 'Ouagadougou',
    category: 'Général', correlationId: 'corr-arret', at,
  }, elle);
  expect(cree.status, cree.text).toBe(200);
  await porte('shop', `/storefronts/${encodeURIComponent(id)}/publish`, { correlationId: 'corr-en-ligne' }, elle);
  const pub = await porte('shop', '/listings', {
    commandId: 'cmd-listing-arret', listingId: `lst-${id}-${PV}`, storefrontId: id, resellerId,
    productVersionId: PV, offerVersion, markup: 1_500, correlationId: 'corr-arret', at,
  }, elle);
  expect(pub.json['status'], pub.text).toBe('published');
  return { slug: shortCode.toLowerCase(), resellerId };
}

/* ── ASK SHOP+, as a buyer ── */

let n = 0;
/** A buyer asks a new price, as her phone asks it. */
const devis = () => porte('shop', '/checkout/quote', {
  slug: boutique.slug, pid: PV, paymentMode: 'FULL_PREPAY', zoneTo: ZONE,
  attributionResellerId: boutique.resellerId, requestKey: `rk-arret-${String((n += 1)).padStart(3, '0')}-${'q'.repeat(12)}`,
});
/** What a buyer who comes now meets. */
async function uneCliente(): Promise<string> {
  const r = await devis();
  return r.status === 200 ? 'elle a son prix' : `${r.status} ${String(r.json['error'])}`;
}
const ARRETEE = '503 checkout_killed';
/** She goes on with the price she has: her unit held, then her order. */
async function commander(quoteId: string): Promise<{ status: number; text: string }> {
  const tenu = await porte('shop', `/checkout/quote/${encodeURIComponent(quoteId)}/reserve`, { commandId: 'cmd-reserve-arret', holderRef: 'holder-arret' });
  expect(tenu.status, tenu.text).toBe(200);
  return porte('shop', '/checkout/order', {
    quoteId, holderRef: 'holder-arret', commandId: 'cmd-order-arret',
    contact: { phone: '70 12 34 56', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  });
}

/* ── his console ── */

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
const aLEcran = (s: Screen) => `on screen: ${JSON.stringify(s.texts())}`;
const arretees = (s: Screen): boolean => s.texts().some((x) => ARRETEES.test(x));
const presses = () => demandes.filter((d) => d.methode === 'POST').map((d) => d.corps);
/** The console's n-th call on that door is over, and the page has drawn what it brought. */
async function reponse(screen: Screen, n: number): Promise<void> {
  await attendre(screen, () => demandes.length >= n && demandes[n - 1]!.finie, `answer ${n} of the stop's door`);
  await screen.settle();
}

/** He opens the console: its first page is his overview, read to the end. */
async function console_(): Promise<Screen> {
  demandes = [];
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await attendre(screen, () => screen.canPress('Menu') && screen.shows('À faire maintenant'), 'the console');
  return screen;
}
/** A minute goes by while he looks at the page (only the minutes are held: `setInterval`). */
async function minute(screen: Screen): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(60_000); });
  await screen.settle();
}
/** His other device, on the same key. */
const ailleurs = async (stopped: boolean): Promise<void> => {
  expect((await porte('shop', PORTE, { stopped }, porteur(CLE_C))).json['stopped']).toBe(stopped);
};
/** « Arrêter les ventes », by the menu. */
async function pageArret(screen: Screen): Promise<void> {
  await ouvrir(screen, 'Paramètres');
  await bureauParametres(screen);
  await onglet(screen, 'Arrêter les ventes');
}

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('« Arrêter les ventes » on the REAL Shop+ — every new order, from his console'), () => {
  beforeAll(async () => {
    SHOP.exigerAJour();
    dir = mkdtempSync(join(tmpdir(), 'arret-commandes-'));
    const dehorsDe = (nom: string) => async (request: Request): Promise<Response> => {
      dehors.push(`${nom}: ${request.method} ${new URL(request.url).host}`);
      return new Response('', { status: 502 });
    };
    const shop = (name: string, bindings: Record<string, string>) => ({
      name,
      modules: [{ type: 'ESModule', path: `${name}.mjs`, contents: readFileSync(SHOP.bundle, 'utf8') }],
      compatibilityDate: compat(SHOP_SERVICE),
      durableObjects: {
        STOREFRONT: 'StorefrontDO', LISTING: 'ListingDO', CHECKOUT: 'CheckoutDO', ORDER: 'OrderDO', DISPATCH: 'DispatchIndexDO',
        RESELLER: 'ResellerFeedDO', LADDER: 'BuyerLadderDO', COMPTES: 'ResellerAccountsDO', ATTRIBUTION_LOCK: 'AttributionLockDO',
        WISHLIST: 'WishlistDO', DLQ: 'DeadLetterDO', PAYMENT_GROUP: 'PaymentGroupDO', COMPTES_CLIENTES: 'BuyerAccountsDO',
      },
      bindings: { CHECKOUT_OPS_SECRET: CLE_C, FULFILLMENT_WRITE_SECRET: LIVRAISON, SUPPLY_READ_SECRET: LECTURE, ...bindings },
      serviceBindings: { OFFER: 'offre' },
      outboundService: dehorsDe(name),
    });
    monde = new Miniflare({
      durableObjectsPersist: dir,
      workers: [
        shop('shop', {}),
        shop('regle', { CHECKOUT_KILL: '1' }),
        {
          name: 'offre',
          modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(join(OFFRE_SERVICE, 'dist/worker/worker.mjs'), 'utf8') }],
          compatibilityDate: compat(OFFRE_SERVICE),
          durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
          bindings: { FULFILLMENT_OPS_SECRET: CLE_OPS, FULFILLMENT_WRITE_SECRET: LIVRAISON, SUPPLY_READ_SECRET: LECTURE },
          serviceBindings: { STOREFRONT: 'shop', MEDIA_PHOTO: gardePhotos },
          outboundService: dehorsDe('offre'),
        },
      ],
    }) as unknown as Monde;
    boutique = await ouvrirBoutique(await produit());
  }, 120_000);
  afterAll(async () => {
    await monde?.dispose();
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    wiredEnv();
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offre.test';
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({ 'boutik.operateur.cle': CLE_OPS, 'boutik.livraisons.cle': CLE_C });
    shopDuJour = 'shop';
    perdre = 0;
    sansLaPorte = false;
    cleDuJour = CLE_C;
    porteTenue = null;
    // NOT A FAKE: the console's fetch, routed to the real Worker its host names.
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const nom = u.host === 'shop.test' ? shopDuJour : u.host === 'offre.test' ? 'offre' : null;
      if (nom === null) throw new Error(`the console called a host it has no business calling: ${u.host}`);
      const w = await monde.getWorker(nom);
      const lire = async (r: Response): Promise<Response> => new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      if (nom === 'offre') return lire(await w.fetch(u.toString(), init));
      const sienne = (init?.headers as Record<string, string> | undefined)?.['Authorization'] === `Bearer ${cleDuJour}`;
      const envoi = { ...init, headers: { ...init?.headers, ...porteur(sienne ? CLE_C : 'une-cle-refusee') } };
      if (u.pathname !== PORTE) return lire(await w.fetch(u.toString(), envoi));
      const demande = { methode: init?.method ?? 'GET', corps: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null, finie: false };
      demandes.push(demande);
      try {
        const res = await lire(await parLeNavigateur(w, sansLaPorte ? 'http://shop.test/checkout/porte-inconnue' : u.toString(), envoi));
        const attente = porteTenue;
        porteTenue = null;
        await attente;
        if (perdre > 0) {
          perdre -= 1;
          throw new TypeError('the answer was lost on the way back');
        }
        return res;
      } finally {
        demande.finie = true;
      }
    }) as typeof globalThis.fetch;
    // Every walk starts with nothing stopped, whatever the one before it left.
    const leve = await porte('shop', PORTE, { stopped: false }, porteur(CLE_C));
    expect(leve.json['stopped'], leve.text).toBe(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = previous;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  it('one question says what stops and what goes on; « Annuler » sends nothing; his yes refuses every new price, and the buyer who has hers still orders', async () => {
    const screen = await console_();
    await reponse(screen, 1);
    expect(screen.shows(RAPPEL), 'nothing is stopped, and his overview says it is').toBe(false);
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    expect(screen.texts(), aLEcran(screen)).toContain(OUVERT);
    const elleASonPrix = await devis();
    expect(elleASonPrix.status, elleASonPrix.text).toBe(200);

    await screen.press(ARRETER);
    expect(screen.shows('Arrêter toutes les nouvelles commandes sur Shop+ ?'), aLEcran(screen)).toBe(true);
    expect(screen.shows('Une cliente qui a déjà son prix a encore 15 minutes pour commander.'), aLEcran(screen)).toBe(true);
    expect(screen.shows('Les commandes déjà payées continuent.'), aLEcran(screen)).toBe(true);
    await screen.press('Annuler');
    expect(presses(), '« Annuler » pressed something at Shop+').toEqual([]);
    expect(await uneCliente(), 'ASK SHOP+').toBe('elle a son prix');

    await screen.press(ARRETER);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => screen.canPress(REPRENDRE), 'Shop+\'s answer');
    expect(arretees(screen), aLEcran(screen)).toBe(true);
    expect(screen.texts(), aLEcran(screen)).toContain(SENS);
    expect(screen.texts(), 'the page says two things at once').not.toContain(OUVERT);
    expect(screen.canPress(ARRETER)).toBe(false);
    expect(presses(), 'one yes, one press').toEqual([{ stopped: true }]);

    expect(await uneCliente(), 'ASK SHOP+: a new buyer still gets a price').toBe(ARRETEE);
    const commande = await commander(String(elleASonPrix.json['quoteId']));
    expect(commande.status, `the buyer who had her price: ${commande.text}`).toBe(200);
    // the other stop is still there, under this one
    expect(screen.canPress('Arrêter une catégorie'), aLEcran(screen)).toBe(true);
    screen.unmount();
  }, 60_000);

  it('his overview says the orders are stopped, and takes him straight to the button that starts them again', async () => {
    await porte('shop', PORTE, { stopped: true }, porteur(CLE_C));
    const screen = await console_();
    await attendre(screen, () => screen.shows(RAPPEL), 'the reminder');
    await screen.press(VOIR);
    await attendre(screen, () => screen.canPress(REPRENDRE), 'the page of the stop, with no tab to find');
    expect(arretees(screen), aLEcran(screen)).toBe(true);
    expect(screen.texts(), aLEcran(screen)).toContain(TITRE);

    await screen.press(REPRENDRE);
    expect(screen.shows('Reprendre les commandes sur Shop+ ?'), aLEcran(screen)).toBe(true);
    await screen.press('Annuler');
    expect(presses()).toEqual([]);
    expect(await uneCliente(), 'the question alone started them again').toBe(ARRETEE);
    await screen.press(REPRENDRE);
    await screen.press(OUI_REPRENDRE);
    await attendre(screen, () => screen.canPress(ARRETER), 'Shop+\'s answer');
    expect(screen.texts(), aLEcran(screen)).toContain(OUVERT);
    expect(presses()).toEqual([{ stopped: false }]);
    expect(await uneCliente(), 'ASK SHOP+').toBe('elle a son prix');

    await ouvrir(screen, "Vue d'ensemble");
    await attendre(screen, () => screen.shows('À faire maintenant'), 'his overview again');
    await reponse(screen, 4); // the overview, the page, his yes, the overview again
    expect(screen.shows(RAPPEL), 'a stop that is over is still announced').toBe(false);
    // The menu opens the room where it always does: the way straight to the stop was for that one tap.
    await ouvrir(screen, 'Paramètres');
    await bureauParametres(screen);
    expect(screen.texts(), 'the menu lands on the stop').not.toContain(TITRE);
    screen.unmount();
  }, 60_000);

  it('a second tap that was already on its way never answers the question, one way or the other', async () => {
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    await screen.laisserPoser();
    await screen.tapeAveugle(ARRETER);
    await screen.tapeAveugle(OUI_ARRETER);
    await screen.settle();
    expect(presses(), 'the end of a double tap stopped every sale').toEqual([]);
    expect(screen.canPress('Annuler'), 'and he can leave at once').toBe(true);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => screen.canPress(REPRENDRE), 'his yes, once it has stood a moment');
    await screen.tapeAveugle(REPRENDRE);
    await screen.tapeAveugle(OUI_REPRENDRE);
    await screen.settle();
    expect(presses(), 'the end of a double tap started the sales again').toEqual([{ stopped: true }]);
    expect(await uneCliente()).toBe(ARRETEE);
    screen.unmount();
  }, 60_000);

  it('Shop+ wrote the stop and its answer was lost: the page asks again, says what Shop+ says, and says it was not sure', async () => {
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    perdre = 1;
    await screen.press(ARRETER);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => screen.canPress(REPRENDRE), 'the stop, read again');
    expect(screen.texts(), aLEcran(screen)).toContain(INCERTAIN);
    expect(arretees(screen), aLEcran(screen)).toBe(true);
    expect(presses(), 'pressed twice for one yes').toEqual([{ stopped: true }]);
    expect(await uneCliente(), 'ASK SHOP+').toBe(ARRETEE);
    await screen.press(REPRENDRE);
    await screen.press(OUI_REPRENDRE);
    await attendre(screen, () => screen.canPress(ARRETER), 'the way back');
    expect(screen.shows(INCERTAIN), 'a doubt that is over is still said').toBe(false);
    screen.unmount();
  }, 60_000);

  it('no answer at all: neither « stopped » nor « open », no act offered, only « Réessayer »; and nothing is announced on his overview', async () => {
    await porte('shop', PORTE, { stopped: true }, porteur(CLE_C));
    perdre = 1;
    const screen = await console_();
    await reponse(screen, 1);
    expect(screen.shows(RAPPEL), 'announced without an answer').toBe(false);
    perdre = 1;
    await pageArret(screen);
    await attendre(screen, () => screen.shows(INCONNU), 'the page saying it does not know');
    expect(screen.texts()).not.toContain(OUVERT);
    expect(arretees(screen)).toBe(false);
    expect(screen.canPress(ARRETER) || screen.canPress(REPRENDRE), aLEcran(screen)).toBe(false);
    // the other stop does not wait for Shop+
    expect(screen.canPress('Arrêter une catégorie'), aLEcran(screen)).toBe(true);
    await screen.press('Réessayer');
    await attendre(screen, () => screen.canPress(REPRENDRE), 'Shop+\'s answer');
    expect(arretees(screen), aLEcran(screen)).toBe(true);
    screen.unmount();
  }, 60_000);

  it('the orders are held by Shop+\'s own settings: the page says so, and offers no button that cannot lift it', async () => {
    shopDuJour = 'regle';
    const screen = await console_();
    await attendre(screen, () => screen.shows(RAPPEL), 'the reminder');
    await pageArret(screen);
    await attendre(screen, () => screen.shows(REGLAGE), 'the page saying who holds them');
    expect(screen.texts()).not.toContain(OUVERT);
    expect(screen.canPress(ARRETER) || screen.canPress(REPRENDRE), aLEcran(screen)).toBe(false);
    // His own button is on too: it still cannot give the orders back, so it is not offered.
    await porte('regle', PORTE, { stopped: true }, porteur(CLE_C));
    screen.unmount();
    const encore = await console_();
    await pageArret(encore);
    await attendre(encore, () => encore.shows(REGLAGE), 'the same page');
    expect(encore.canPress(REPRENDRE), aLEcran(encore)).toBe(false);
    encore.unmount();
  }, 60_000);

  it('a Shop+ older than the button gives his browser no leave: the page does not know, claims nothing, and his key is not blamed', async () => {
    sansLaPorte = true;
    const screen = await console_();
    await reponse(screen, 1);
    expect(screen.shows(RAPPEL)).toBe(false);
    await pageArret(screen);
    await attendre(screen, () => screen.shows(INCONNU), 'the page saying it does not know');
    expect(screen.texts()).not.toContain(OUVERT);
    expect(screen.shows(REFUSEE), 'his good key called wrong').toBe(false);
    expect(screen.canPress(ARRETER) || screen.canPress(REPRENDRE)).toBe(false);
    expect(screen.canPress('Arrêter une catégorie'), aLEcran(screen)).toBe(true);
    // Shop+ is brought up to date: the same page, asked again.
    sansLaPorte = false;
    await screen.press('Réessayer');
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    screen.unmount();
  }, 60_000);

  it('his key was changed at Shop+ while the page stood open: his yes is refused, the page says the key is wrong and claims no stop', async () => {
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    cleDuJour = 'la-cle-changee-chez-shop';
    await screen.press(ARRETER);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => screen.shows(REFUSEE), 'Shop+\'s refusal');
    expect(arretees(screen), aLEcran(screen)).toBe(false);
    expect(screen.texts()).not.toContain(OUVERT);
    expect(screen.canPress('Ressaisir la clé'), aLEcran(screen)).toBe(true);
    expect(await uneCliente(), 'ASK SHOP+').toBe('elle a son prix');
    screen.unmount();
  }, 60_000);

  it('no Shop+ key on this device: its door stands there, the category beside it is not held back, and the key opens the stop; a refused one says so and claims nothing', async () => {
    const store = storage({ 'boutik.operateur.cle': CLE_OPS });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress('Arrêter une catégorie'), 'the categories, without Shop+\'s key');
    expect(demandes, 'asked without a key').toEqual([]);
    await screen.type('une-autre-cle', 'Collez la clé Shop+');
    await screen.press('Ouvrir avec la clé Shop+');
    await attendre(screen, () => screen.shows(REFUSEE), 'Shop+\'s refusal');
    expect(screen.texts()).not.toContain(OUVERT);
    expect(screen.canPress(ARRETER) || screen.canPress(REPRENDRE)).toBe(false);
    await screen.press('Ressaisir la clé');
    await screen.type(CLE_C, 'Collez la clé Shop+');
    await screen.press('Ouvrir avec la clé Shop+');
    await attendre(screen, () => screen.canPress(ARRETER), 'the stop, opened by his key');
    expect(screen.texts(), aLEcran(screen)).toContain(OUVERT);
    expect(store.get('boutik.livraisons.cle')).toBe(CLE_C);
    expect(dehors, 'a Worker called the open network').toEqual([]);
    screen.unmount();
  }, 60_000);

  it('the page left open: a stop made on his other device shows at the next minute, and so does its end; under an open question nothing is asked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    await ailleurs(true);
    let lues = demandes.length;
    await minute(screen);
    await reponse(screen, lues + 1);
    await attendre(screen, () => arretees(screen), 'the stop he made elsewhere');
    expect(screen.texts(), 'the page still says that buyers can order').not.toContain(OUVERT);
    expect(screen.canPress(REPRENDRE), aLEcran(screen)).toBe(true);

    await screen.press(REPRENDRE);
    lues = demandes.length;
    await ailleurs(false);
    await minute(screen);
    expect(demandes, 'asked again under the open question').toHaveLength(lues);
    expect(screen.shows('Reprendre les commandes sur Shop+ ?'), aLEcran(screen)).toBe(true);
    await screen.press('Annuler');
    await minute(screen);
    await reponse(screen, lues + 1);
    await attendre(screen, () => screen.texts().includes(OUVERT), 'the end of the stop');
    expect(presses(), 'reading pressed something at Shop+').toEqual([]);
    screen.unmount();
  }, 60_000);

  it('a minute without an answer claims nothing any more, and the next answer says it again without a tap', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    const lues = demandes.length;
    perdre = 1;
    await minute(screen);
    await reponse(screen, lues + 1);
    await attendre(screen, () => screen.shows(INCONNU), 'the page saying it does not know');
    expect(screen.texts()).not.toContain(OUVERT);
    await minute(screen);
    await reponse(screen, lues + 2);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says, once it answers');
    expect(screen.shows(INCONNU)).toBe(false);
    screen.unmount();
  }, 60_000);

  it('the minute\'s answer lands while he reads the question: the question keeps its sense, and his yes stops the orders', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    const lues = demandes.length;
    let lacher: () => void = () => {};
    porteTenue = new Promise<void>((r) => { lacher = r; });
    await ailleurs(true); // he stopped them from his phone, and forgot
    await minute(screen);
    expect(demandes, 'precondition: the minute asked').toHaveLength(lues + 1);
    expect(screen.texts(), 'the page went blank while it asked').toContain(OUVERT);
    await screen.press(ARRETER);
    lacher();
    await reponse(screen, lues + 1);
    expect(screen.shows('Arrêter toutes les nouvelles commandes sur Shop+ ?'), aLEcran(screen)).toBe(true);
    expect(screen.canPress(OUI_REPRENDRE), 'the question turned into the other one under his finger').toBe(false);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => arretees(screen), 'Shop+\'s answer');
    expect(presses()).toEqual([{ stopped: true }]);
    expect(await uneCliente(), 'ASK SHOP+').toBe(ARRETEE);
    screen.unmount();
  }, 60_000);

  it('while his act is on its way the minute asks nothing; and a read asked before it, landing after it, never says « open » again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    let lacher: () => void = () => {};
    // The minute's read leaves while the orders are open, and is slow to come back.
    porteTenue = new Promise<void>((r) => { lacher = r; });
    await minute(screen);
    await screen.press(ARRETER);
    await screen.press(OUI_ARRETER);
    await attendre(screen, () => arretees(screen), 'Shop+\'s answer to his act');
    let lues = demandes.length;
    lacher();
    await reponse(screen, lues);
    await screen.settle();
    expect(arretees(screen), 'the older answer was put back over his stop').toBe(true);
    expect(screen.texts()).not.toContain(OUVERT);

    // His way back, held on the road this time.
    porteTenue = new Promise<void>((r) => { lacher = r; });
    await screen.press(REPRENDRE);
    await screen.press(OUI_REPRENDRE);
    lues = demandes.length;
    await minute(screen);
    expect(demandes, 'a read raced his act').toHaveLength(lues);
    lacher();
    await attendre(screen, () => screen.texts().includes(OUVERT), 'Shop+\'s answer to his act');
    expect(presses()).toEqual([{ stopped: true }, { stopped: false }]);
    screen.unmount();
  }, 60_000);

  it('his key was changed, and he typed the new one in another window: the page takes it by itself and goes on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const appareil = storage({ 'boutik.operateur.cle': CLE_OPS, 'boutik.livraisons.cle': CLE_C });
    const screen = await console_();
    await pageArret(screen);
    await attendre(screen, () => screen.canPress(ARRETER), 'what Shop+ says');
    cleDuJour = 'la-cle-changee-chez-shop';
    appareil.set('boutik.livraisons.cle', cleDuJour);
    const lues = demandes.length;
    await minute(screen);
    await reponse(screen, lues + 2);
    await attendre(screen, () => screen.canPress(ARRETER), 'the page, read with the new key');
    expect(screen.texts(), aLEcran(screen)).toContain(OUVERT);
    expect(screen.shows(INCONNU) || screen.shows(REFUSEE), 'a key that is already here was called wrong').toBe(false);
    expect(appareil.get('boutik.livraisons.cle')).toBe('la-cle-changee-chez-shop');
    screen.unmount();
  }, 60_000);
});
