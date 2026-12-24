import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { SCommandesReel } from '../src/commandes/screen';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * ═══ RENDU-RÉEL + THE SEAM — COMMANDE-RETROUVEE-1 on the two REAL Workers ═══
 *
 * Shop+'s own Worker and Boutik+'s order service run side by side, wired to
 * each other as their two configs wire them. A shop is opened and buyers order
 * on Shop+'s own doors: one pays, one does not, one pays and receives her
 * parcel. Shop+ itself tells Boutik+ who paid. Then the founder's « Commandes »,
 * mounted whole on his two keys, looks for each of them by what she can say.
 *
 * Both LEDGERS are asked first — his book, and Shop+'s own rows — so what the
 * screen finds is held to what they hold: the paid order in his book, the
 * unpaid one only at Shop+, the delivered one without its buyer's number.
 * The photo service is the one stand-in: its claim door, certified against the
 * real one by the order service's own suite.
 *
 * The reference is SHOP+'S rule. It is written twice, once per app: the last
 * test reads Shop+'s own lines and holds ours to them, letter for letter.
 *
 * WHAT IT MAY NEVER CLAIM: appearance — the harness bound (test/rendu.tsx).
 */

const Miniflare = miniflareDuDepot();
type Porte = { fetch(url: string, init?: unknown): Promise<Response> };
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

const CLE_OPS = 'seam-ops-secret-recherche-kkkkkk';
const CLE_C = 'test-cle-c-recherche';
const WEBHOOK = 'test-webhook-recherche';
const LIVRAISON = 'test-fulfillment-write-recherche';
const LECTURE = 'test-supply-read-recherche';
const PROGRES = 'test-progress-write-recherche';
const SERA = 'test-sera-progress-recherche';
const T0 = '2026-12-02T08:00:00.000Z';
const PV = 'pv-recherche-1';
const ZONE = 'Patte d’Oie, Ouagadougou';
const CHAMP = 'Rechercher une commande';

let monde!: Monde;
let dir = '';
/** Any call a Worker tried to make to the open network: none has a reason to. */
const dehors: string[] = [];
const previous = globalThis.fetch;

async function porte(nom: 'shop' | 'offre', chemin: string, corps?: unknown, entetes: Record<string, string> = {}): Promise<{ status: number; json: Json; text: string }> {
  const w = await monde.getWorker(nom);
  const res = await w.fetch(`http://${nom}.test${chemin}`, corps === undefined
    ? { headers: entetes }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps) });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}
const porteur = (cle: string): Record<string, string> => ({ Authorization: `Bearer ${cle}` });
const webhook = { 'X-Payment-Webhook-Key': WEBHOOK };

const photo = (n: string) => ({ ref: `media/0f8fad5b-d9cb-469f-a165-70867728950${n}`, sha256: n.repeat(64), mimeType: 'image/jpeg' });

/** A supplier admitted, his product in the book, and the offer version Shop+ must quote. */
async function produit(): Promise<string> {
  const offre = await monde.getWorker('offre');
  const admis = await admettre({ dispatchFetch: (url, init) => offre.fetch(url, init) }, 'http://offre.test', CLE_OPS, 'Chez Aminata');
  const seme = await porte('offre', '/offers', {
    commandId: 'seed-recherche', offerId: 'offer-recherche',
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Bazin brodé', productCode: 'RECH-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
      effective: '2026-07-01T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
    },
    available: 10,
    asOf: T0,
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
async function boutique(offerVersion: string): Promise<{ slug: string; resellerId: string }> {
  const s = await porte('shop', '/reseller/signup', { name: 'Awa Traoré', email: 'awa.rech@example.bf', phone: '+226 70 11 22 00', password: 'grain-de-nere-77' });
  expect(s.status, s.text).toBe(200);
  const resellerId = String(s.json['accountId']);
  const elle = porteur(String(s.json['session']));
  const code = await porte('shop', '/reseller/accounts/access-code', { accountId: resellerId }, porteur(CLE_C));
  expect(code.status, code.text).toBe(200);
  expect((await porte('shop', '/reseller/admission', { code: code.json['code'] }, elle)).status).toBe(200);
  const d = /^rs-(\d{4})$/.exec(resellerId)?.[1];
  expect(d, resellerId).toBeDefined();
  const id = `sf-${d!}`;
  const shortCode = `RECH-${d!}`;
  const cree = await porte('shop', '/storefronts', {
    commandId: `cmd-create-${id}`, id, resellerId, shortCode, name: 'Boutique de Awa', zone: 'Ouagadougou',
    category: 'Général', correlationId: 'corr-rech', at: T0,
  }, elle);
  expect(cree.status, cree.text).toBe(200);
  await porte('shop', `/storefronts/${encodeURIComponent(id)}/publish`, { correlationId: 'corr-en-ligne' }, elle);
  const pub = await porte('shop', '/listings', {
    commandId: 'cmd-listing-rech', listingId: `lst-${id}-${PV}`, storefrontId: id, resellerId,
    productVersionId: PV, offerVersion, markup: 1_500, correlationId: 'corr-rech', at: T0,
  }, elle);
  expect(pub.json['status'], pub.text).toBe('published');
  return { slug: shortCode.toLowerCase(), resellerId };
}

/** A buyer orders with her phone. Not paid: Shop+ holds it, Boutik+ has never heard of it. */
async function commander(b: { slug: string; resellerId: string }, n: string, phone: string): Promise<string> {
  const devis = await porte('shop', '/checkout/quote', {
    slug: b.slug, pid: PV, paymentMode: 'FULL_PREPAY', zoneTo: ZONE,
    attributionResellerId: b.resellerId, requestKey: `rk-rech-${n}-${'q'.repeat(12)}`,
  });
  const quoteId = devis.json['quoteId'];
  expect(typeof quoteId, devis.text).toBe('string');
  const tenu = await porte('shop', `/checkout/quote/${encodeURIComponent(String(quoteId))}/reserve`, { commandId: `cmd-reserve-${n}`, holderRef: `holder-${n}` });
  expect(tenu.status, tenu.text).toBe(200);
  const cree = await porte('shop', '/checkout/order', {
    quoteId, holderRef: `holder-${n}`, commandId: `cmd-order-${n}`,
    contact: { phone, quartier: 'Patte d’Oie', repere: 'Face à la pharmacie' },
  });
  expect(cree.status, cree.text).toBe(200);
  return `ord-${String(quoteId)}`;
}

/** The payment provider confirms her payment, at Shop+'s own payment door. */
async function payer(orderId: string): Promise<void> {
  const id = encodeURIComponent(orderId);
  const avant = await porte('shop', `/checkout/webhook/order/${id}`, undefined, webhook);
  expect(avant.json['state'], avant.text).toBe('payment_pending');
  const cle = await porte('shop', `/checkout/webhook/leg-key/${id}?leg=checkout`, undefined, webhook);
  expect(typeof cle.json['legKey'], cle.text).toBe('string');
  const paye = await porte('shop', '/checkout/webhook/payment', {
    name: 'payment.checkout_leg_confirmed.v1',
    envelope: { command_id: `whk-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 1, actor: 'sandbox:founder', serverTime: new Date().toISOString(), version: '1' },
    payload: {
      provider: 'sandbox-provider', payment_attempt_id: cle.json['legKey'], collectRef: `collect-${orderId}`,
      amount: Number(avant.json['amountPaidAtCheckout']), fee: 0, status: 'held', order_id: orderId, redelivery: false,
    },
  }, webhook);
  expect(paye.status, paye.text).toBe(200);
}

/** Séra's « delivered », on Séra's own key. */
async function livrer(orderId: string): Promise<void> {
  const r = await porte('shop', '/fulfillment/progress', {
    name: 'delivery.validated.v1',
    envelope: { command_id: `eligibility-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 9, actor: 'custody-service:e1', serverTime: new Date().toISOString(), version: '1' },
    payload: { order_id: orderId, task_id: `task-${orderId}`, validation_id: `val-${orderId}`, result: 'validated', settlement_eligibility: true, supplier_ref: 'supplier-recherche' },
  }, porteur(SERA));
  expect(r.status, r.text).toBe(200);
}

/** THE LEDGERS: his book (the orders Boutik+ holds) and Shop+'s own rows. */
async function carnet(): Promise<Json[]> {
  const r = await porte('offre', '/fulfillment/orders', undefined, porteur(CLE_OPS));
  expect(r.status, r.text).toBe(200);
  return r.json['orders'] as Json[];
}
async function chezShop(orderId: string): Promise<Json | undefined> {
  const r = await porte('shop', '/checkout/dispatch', undefined, porteur(CLE_C));
  expect(r.status, r.text).toBe(200);
  return (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
}
async function jusqua(fait: () => Promise<boolean>, quoi: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (await fait()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`setup: ${quoi} never happened`);
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
const numeros = (s: Screen): string[] => s.texts().filter((x) => /^ord-/.test(x));

/** What the buyer reads on her phone, worked out here from the number itself. */
const surSonTelephone = (orderId: string): string => {
  const id = orderId.replaceAll('-', '');
  return id.slice(id.length - 6).toUpperCase();
};

const TEL_PAYEE = '78 90 12 34';
const TEL_IMPAYEE = '61 20 30 40';
const TEL_LIVREE = '65 43 21 09';
let payee = '';
let impayee = '';
let livree = '';

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('Commandes on the REAL Shop+ and the REAL order service — he finds a buyer’s order by what she can say'), () => {
  beforeAll(async () => {
    SHOP.exigerAJour();
    dir = mkdtempSync(join(tmpdir(), 'recherche-deux-'));
    const dehorsDe = (nom: string) => async (request: Request): Promise<Response> => {
      dehors.push(`${nom}: ${request.method} ${new URL(request.url).host}`);
      return new Response('', { status: 502 });
    };
    monde = new Miniflare({
      durableObjectsPersist: dir,
      workers: [
        {
          name: 'shop',
          modules: [{ type: 'ESModule', path: 'shop.mjs', contents: readFileSync(SHOP.bundle, 'utf8') }],
          compatibilityDate: compat(SHOP_SERVICE),
          durableObjects: {
            STOREFRONT: 'StorefrontDO', LISTING: 'ListingDO', CHECKOUT: 'CheckoutDO', ORDER: 'OrderDO', DISPATCH: 'DispatchIndexDO',
            RESELLER: 'ResellerFeedDO', LADDER: 'BuyerLadderDO', COMPTES: 'ResellerAccountsDO', ATTRIBUTION_LOCK: 'AttributionLockDO',
            WISHLIST: 'WishlistDO', DLQ: 'DeadLetterDO', PAYMENT_GROUP: 'PaymentGroupDO', COMPTES_CLIENTES: 'BuyerAccountsDO',
          },
          bindings: {
            PAYMENT_WEBHOOK_SECRET: WEBHOOK, CHECKOUT_OPS_SECRET: CLE_C, FULFILLMENT_WRITE_SECRET: LIVRAISON,
            SUPPLY_READ_SECRET: LECTURE, PROGRESS_WRITE_SECRET: PROGRES, SERA_PROGRESS_SECRET: SERA,
          },
          serviceBindings: { OFFER: 'offre' },
          outboundService: dehorsDe('shop'),
        },
        {
          name: 'offre',
          modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(join(OFFRE_SERVICE, 'dist/worker/worker.mjs'), 'utf8') }],
          compatibilityDate: compat(OFFRE_SERVICE),
          durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
          bindings: {
            FULFILLMENT_OPS_SECRET: CLE_OPS, FULFILLMENT_WRITE_SECRET: LIVRAISON, SUPPLY_READ_SECRET: LECTURE, PROGRESS_WRITE_SECRET: PROGRES,
          },
          serviceBindings: { STOREFRONT: 'shop', MEDIA_PHOTO: gardePhotos },
          outboundService: dehorsDe('offre'),
        },
      ],
    }) as unknown as Monde;
    const b = await boutique(await produit());
    payee = await commander(b, '1', TEL_PAYEE);
    impayee = await commander(b, '2', TEL_IMPAYEE);
    livree = await commander(b, '3', TEL_LIVREE);
    await payer(payee);
    await payer(livree);
    await jusqua(async () => (await carnet()).length === 2, 'Shop+ telling Boutik+ of the two paid orders');
    await livrer(livree);
    await jusqua(
      async () => ((await carnet()).find((o) => o['orderId'] === livree)?.['fulfillment'] as Json | undefined)?.['deliveredAt'] !== undefined,
      'the delivery reaching his book',
    );
  }, 120_000);
  afterAll(async () => {
    await monde?.dispose();
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offre.test';
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    // NOT A FAKE: the console's fetch, routed to the two real Workers.
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const nom = u.host === 'shop.test' ? 'shop' : u.host === 'offre.test' ? 'offre' : null;
      if (nom === null) throw new Error(`Commandes called a host it has no business calling: ${u.host}`);
      const res = await (await monde.getWorker(nom)).fetch(u.toString(), init);
      return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json' } });
    }) as typeof globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = previous;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  it('paid: in his book, found by her reference and by her phone; unpaid: found at Shop+, with why; delivered: her number is gone, her reference still finds it', async () => {
    // ASK THE LEDGERS first.
    expect((await carnet()).map((o) => o['orderId']).sort(), 'his book holds the two paid orders, and no other').toEqual([payee, livree].sort());
    expect((await chezShop(impayee))?.['state']).toBe('payment_pending');
    expect(((await chezShop(payee))?.['contact'] as Json)['phone'], 'Shop+ keeps her number while the order runs').toBe(TEL_PAYEE);
    expect(await chezShop(livree), 'and holds it back once it is delivered').toMatchObject({ contact: null, contactMasque: true });

    storage({ 'boutik.operateur.cle': CLE_OPS, 'boutik.livraisons.cle': CLE_C });
    const s = await mountEcran(<SCommandesReel />);
    await attendre(s, () => numeros(s).length === 2 && s.shows(`Réf. ${surSonTelephone(payee)}`), 'his book on screen');

    await s.type(`Réf. ${surSonTelephone(payee)}`, CHAMP);
    expect(numeros(s), JSON.stringify(s.texts())).toEqual([payee]);
    expect(s.shows('Chez Aminata')).toBe(true);
    await s.press('Bazin brodé');
    await s.settle();
    expect(s.canPress('Retour'), 'her order did not open').toBe(true);
    expect(s.texts()).toContain(payee);
    await s.press('Retour');

    // Shop+'s rows land after the book: her phone, as she says it, finds her order once they have.
    await s.type('+226 78 90 12 34', CHAMP);
    await attendre(s, () => numeros(s).length === 1, 'her order by her phone');
    expect(numeros(s)).toEqual([payee]);
    // CLIENTE-JOIGNABLE-1 — her supplier has not even accepted it, and he can call her from its page.
    await s.press('Bazin brodé');
    expect(s.texts(), JSON.stringify(s.texts())).toContain('La cliente');
    expect(s.texts()).toContain(TEL_PAYEE);
    await s.press('Retour');

    for (const tape of [surSonTelephone(impayee), TEL_IMPAYEE]) {
      await s.type(tape, CHAMP);
      expect(numeros(s), `« ${tape} ». On screen: ${JSON.stringify(s.texts())}`).toEqual([impayee]);
      expect(s.shows('Le paiement n’est pas encore confirmé. Dès qu’il l’est, la commande arrive dans votre carnet.')).toBe(true);
    }

    await s.type(TEL_LIVREE, CHAMP);
    expect(numeros(s), 'a finished order found by a number Shop+ no longer gives').toEqual([]);
    expect(s.texts()).toContain('Une commande terminée ne garde pas le numéro de la cliente. Tapez plutôt sa référence.');
    await s.type(surSonTelephone(livree), CHAMP);
    expect(numeros(s)).toEqual([livree]);
    expect(dehors, 'a Worker went out to the open network').toEqual([]);
    s.unmount();
  }, 60_000);

  it('the reference is one rule, written twice: ours is Shop+’s, letter for letter', () => {
    const regle = (fichier: string): string => {
      const trouve = /export function referenceCourte\(orderId: string\): string \{\n([\s\S]*?)\n\}/.exec(readFileSync(fichier, 'utf8'));
      if (trouve === null) throw new Error(`no referenceCourte in ${fichier}`);
      return trouve[1]!.trim();
    };
    const laLeur = regle(join(SHOP_SERVICE, '..', '..', 'apps/buyer-pwa/src/cliente/screens.ts'));
    expect(laLeur).toContain('slice(-6)');
    expect(regle(fileURLToPath(new URL('../src/commandes/view.ts', import.meta.url)))).toBe(laLeur);
  });
});
