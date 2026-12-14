import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, type Screen } from './rendu';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
import { SGainsReel, type VueFinances } from '../src/gains/screen';
import { formatF } from '../src/v2/money';

/**
 * ═══ RENDU-RÉEL × SEAM — BOUTIK-R2 phase 5a: FINANCES on the REAL Shop+ Worker ═══
 *
 * Finances reads two of Shop+'s founder doors on his key C: the paid sales and
 * Shop+'s own order rows (for the refunds). Here the built Shop+ Worker answers
 * both — no stand-in on the console's road. The test seeds Shop+ the way its
 * own suite does (gains-vrais.e2e): a reseller is admitted, her shop goes
 * online, a buyer orders and the provider confirms the payment; a second paid
 * order is refused by Séra, so its refund is asked of the provider.
 *
 * Then the LEDGER is asked, and the screen must agree with it: the standing
 * sale is listed with the frozen figures Shop+ serves, the refused one is not a
 * sale, and the refunds view carries it as « en cours ».
 *
 * The Shop+ Worker's own OFFER door (Boutik+'s supply read and order register)
 * is the stand-in Shop+'s suite certifies; it is the Worker's outbound, not
 * the console's road.
 *
 * WHAT IT MAY NEVER CLAIM: appearance — the harness bound (test/rendu.tsx).
 */

const Miniflare = miniflareDuDepot();
type Mf = {
  dispatchFetch(url: string, init?: unknown): Promise<Response>;
  dispose(): Promise<void>;
  getDurableObjectNamespace(name: string): Promise<{ idFromName(n: string): unknown; get(id: unknown): { fetch(url: string): Promise<Response> } }>;
};
type Json = Record<string, unknown>;

const CLE_C = 'test-cle-c-finances-r2';
const WEBHOOK = 'test-webhook-finances-r2';
const SERA_PROGRESS = 'test-sera-progress-finances-r2';
const SHOP_BASE = 'http://shop.test';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const T0 = '2026-12-02T08:00:00.000Z';
const PV = 'pv-fin-1';

const SUPPLY = {
  productVersionId: PV, offerVersion: 'ov-fin-1', basePrice: 10_000, resellerCommission: 1_000, available: 80,
  productName: 'Bazin riche', assetRefs: [] as string[], category: 'fashion_bags_fabrics', sellerTier: 'verified',
};

/** The Shop+ Worker's OFFER door, as Shop+'s own suite certifies it (gains-vrais.e2e). */
async function offre(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === 'POST' && path === '/fulfillment/order-confirmed') return Response.json({ ok: true, status: 'registered' });
  if (request.method === 'POST' && path === '/fulfillment/delivery-refused') return Response.json({ ok: true, status: 'no_restock', faultClass: 'seller' });
  if (path === `/supply-projection/${PV}`) return Response.json({ version: 1, asOf: new Date().toISOString(), value: SUPPLY });
  return Response.json({ status: 'not_found' }, { status: 404 });
}

let shop!: Mf;
let dir = '';
const previous = globalThis.fetch;
/** Every call the console made, as « METHOD /path ». */
let envois: string[] = [];

/** NOT A FAKE: the console's fetch, routed to the real Worker. */
async function routee(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const u = new URL(String(input));
  const methode = init?.method ?? 'GET';
  if (`${u.protocol}//${u.host}` !== SHOP_BASE) throw new Error(`Finances called a host it has no business calling: ${u.host}`);
  envois.push(`${methode} ${u.pathname}`);
  const res = await shop.dispatchFetch(u.toString(), { method: methode, headers: init?.headers as Record<string, string> });
  return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json' } });
}

async function poste(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Json; text: string }> {
  const res = await shop.dispatchFetch(`${SHOP_BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* non-JSON */ }
  return { status: res.status, json, text };
}
async function lire(path: string, bearer: string): Promise<Json> {
  const res = await shop.dispatchFetch(`${SHOP_BASE}${path}`, { headers: { Authorization: `Bearer ${bearer}` } });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  return JSON.parse(text) as Json;
}
async function audit(orderId: string): Promise<{ state: string; legKeys: Record<string, string>; remboursement: { lignes: { etat: string }[] } | null }> {
  const ns = await shop.getDurableObjectNamespace('ORDER');
  return (await (await ns.get(ns.idFromName(orderId)).fetch('https://do/entry/audit')).json()) as never;
}

/** A reseller admitted on his key C, her shop online, the product listed. */
async function boutique(): Promise<{ slug: string; resellerId: string }> {
  const s = await poste('/reseller/signup', { name: 'Awa Traoré', email: 'awa.fin@example.bf', phone: '+226 70 11 22 00', password: 'grain-de-nere-77' });
  expect(s.status, s.text).toBe(200);
  const accountId = String(s.json['accountId']);
  const bearer = { Authorization: `Bearer ${String(s.json['session'])}` };
  const m = await poste('/reseller/accounts/access-code', { accountId }, { Authorization: `Bearer ${CLE_C}` });
  expect(m.status, m.text).toBe(200);
  expect((await poste('/reseller/admission', { code: m.json['code'] }, bearer)).status).toBe(200);
  const d = /^rs-(\d{4})$/.exec(accountId)?.[1];
  expect(d, accountId).toBeDefined();
  const id = `sf-${d!}`;
  const shortCode = `FIN-${d!}`;
  const cree = await poste('/storefronts', {
    commandId: `cmd-create-${id}`, id, resellerId: accountId, shortCode, name: 'Boutique de Awa', zone: 'Ouagadougou',
    category: 'Général', correlationId: 'corr-fin', at: T0,
  }, bearer);
  expect(cree.status, cree.text).toBe(200);
  await poste(`/storefronts/${encodeURIComponent(id)}/publish`, { correlationId: 'corr-en-ligne' }, bearer);
  const pub = await poste('/listings', {
    commandId: 'cmd-listing-fin', listingId: `lst-${id}-${PV}`, storefrontId: id, resellerId: accountId,
    productVersionId: PV, offerVersion: 'ov-fin-1', markup: 1_500, correlationId: 'corr-fin', at: T0,
  }, bearer);
  expect(pub.json['status'], pub.text).toBe('published');
  return { slug: shortCode.toLowerCase(), resellerId: accountId };
}

let n = 0;
/** A buyer orders; the provider confirms her payment. */
async function commandePayee(b: { slug: string; resellerId: string }): Promise<string> {
  n += 1;
  const quote = await poste('/checkout/quote', {
    slug: b.slug, pid: PV, paymentMode: 'FULL_PREPAY', zoneTo: 'Ouagadougou',
    attributionResellerId: b.resellerId, requestKey: `rk-fin-${String(n).padStart(4, '0')}-${'q'.repeat(10)}`,
  });
  const quoteId = quote.json['quoteId'];
  expect(typeof quoteId, quote.text).toBe('string');
  const held = await poste(`/checkout/quote/${encodeURIComponent(String(quoteId))}/reserve`, { commandId: `cmd-reserve-${n}`, holderRef: `holder-${n}` });
  expect(held.status, held.text).toBe(200);
  const ordered = await poste('/checkout/order', {
    quoteId, holderRef: `holder-${n}`, commandId: `cmd-order-${n}`,
    contact: { phone: '76 00 99 88', quartier: 'Gounghin', repere: 'en face de la pharmacie' },
  });
  expect(ordered.status, ordered.text).toBe(200);
  const orderId = `ord-${String(quoteId)}`;
  const vue = await lire(`/checkout/order/${encodeURIComponent(orderId)}`, String(ordered.json['buyerRef']));
  const legKey = (await audit(orderId)).legKeys['checkout'];
  expect(legKey).toBeDefined();
  const paid = await poste('/checkout/webhook/payment', {
    name: 'payment.checkout_leg_confirmed.v1',
    envelope: { command_id: `whk-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 1, actor: 'sandbox:founder', serverTime: new Date().toISOString(), version: '1' },
    payload: {
      provider: 'sandbox-provider', payment_attempt_id: legKey, collectRef: `collect-${orderId}`,
      amount: Number(vue['amountPaidAtCheckout']), fee: 0, status: 'held', order_id: orderId, redelivery: false,
    },
  }, { 'X-Payment-Webhook-Key': WEBHOOK });
  expect(paid.status, paid.text).toBe(200);
  expect((await audit(orderId)).state).toBe('confirmed');
  return orderId;
}

/** Séra's refusal fact, seller's fault, on Séra's own credential: the refund is asked of the provider. */
async function refuseeParSera(orderId: string): Promise<void> {
  const r = await poste('/fulfillment/progress', {
    name: 'delivery.refused.v1',
    envelope: { command_id: `refus-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 9, actor: 'custody-service:e1', serverTime: T0, version: '1' },
    payload: { order_id: orderId, task_id: `task-${orderId}`, rejection: 'valid_rejection', fault_class: 'seller' },
  }, { Authorization: `Bearer ${SERA_PROGRESS}` });
  expect(r.status, r.text).toBe(200);
  for (let i = 0; i < 160; i += 1) {
    if ((await audit(orderId)).remboursement?.lignes[0]?.etat === 'demande') return;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`the refund of ${orderId} was never asked`);
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function finances(): Promise<{ screen: Screen; vers: (v: VueFinances) => Promise<void> }> {
  let changer: (v: VueFinances) => void = () => undefined;
  function Hote() {
    const [v, setV] = React.useState<VueFinances>('ventes');
    changer = setV;
    return <SGainsReel vue={v} onVoirCommande={() => undefined} />;
  }
  const screen = await mountEcran(<Hote />);
  await screen.settle();
  return { screen, vers: async (v) => { await act(async () => changer(v)); await screen.settle(); } };
}

let vendue = '';
let remboursee = '';

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('Finances on the REAL Shop+ Worker — his sales and the refunds, as the ledger has them'), () => {
  beforeAll(async () => {
    SHOP.exigerAJour();
    dir = mkdtempSync(join(tmpdir(), 'finances-r2-shop-'));
    shop = new Miniflare({
      modules: [{ type: 'ESModule', path: 'shop.mjs', contents: readFileSync(SHOP.bundle, 'utf8') }],
      durableObjects: {
        STOREFRONT: 'StorefrontDO', LISTING: 'ListingDO', CHECKOUT: 'CheckoutDO', ORDER: 'OrderDO', ATTRIBUTION_LOCK: 'AttributionLockDO',
        LADDER: 'BuyerLadderDO', DISPATCH: 'DispatchIndexDO', RESELLER: 'ResellerFeedDO', COMPTES: 'ResellerAccountsDO', COMPTES_CLIENTES: 'BuyerAccountsDO',
      },
      durableObjectsPersist: dir,
      bindings: { PAYMENT_WEBHOOK_SECRET: WEBHOOK, CHECKOUT_OPS_SECRET: CLE_C, SERA_PROGRESS_SECRET: SERA_PROGRESS },
      serviceBindings: { OFFER: offre },
    }) as unknown as Mf;
    const b = await boutique();
    vendue = await commandePayee(b);
    remboursee = await commandePayee(b);
    await refuseeParSera(remboursee);
  }, 120_000);
  afterAll(async () => {
    await shop?.dispose();
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;
    envois = [];
    globalThis.fetch = routee as typeof globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = previous;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  it('the standing sale is listed with the figures Shop+ froze; the refused one is not a sale; its refund is « en cours » in Remboursements', async () => {
    // ASK THE LEDGER first: what Shop+ itself serves on his key.
    const servi = await lire('/checkout/gains?limit=40', CLE_C);
    const rangs = servi['gains'] as { orderId: string; split: Record<string, number> }[];
    expect(rangs.map((r) => r.orderId), 'the ledger serves the standing sale only').toEqual([vendue]);
    const split = rangs[0]!.split;

    storage({ [CLE_C_SLOT]: CLE_C });
    const { screen, vers } = await finances();
    await attendre(screen, () => screen.canPress(vendue), 'the sale listed from the real Worker');
    expect(screen.shows(remboursee), 'a refused order is never a sale').toBe(false);
    expect(envois).toContain('GET /checkout/gains');
    expect(envois).toContain('GET /checkout/dispatch');

    await screen.press(vendue);
    for (const [ligne, cle] of [
      ['La cliente a payé', 'buyerTotal'],
      ['Sous-total des produits', 'productSubtotal'],
      ['Part du fournisseur', 'sellerNet'],
      ['Part de la revendeuse', 'resellerNet'],
      ['Livraison', 'deliveryFee'],
    ] as const) {
      const tx = screen.texts();
      const i = tx.indexOf(ligne);
      expect(i, `${ligne}: ${JSON.stringify(tx)}`).toBeGreaterThanOrEqual(0);
      expect(tx[i + 1], `${ligne} is not the ledger's ${cle}`).toBe(formatF(split[cle]!));
    }
    expect(screen.shows('Pas encore livrée.'), 'Séra has not delivered it').toBe(true);
    await screen.press('Retour');

    await vers('remboursements');
    await attendre(screen, () => screen.shows(remboursee), 'the refund listed');
    expect(screen.shows('Remboursement en cours')).toBe(true);
    expect(screen.shows(vendue), 'a sale with no refund is not in Remboursements').toBe(false);
    screen.unmount();
  }, 60_000);

  it('a key Shop+ refuses: the door shows and the key this device held is forgotten', async () => {
    storage({ [CLE_C_SLOT]: 'une-cle-que-shop-ne-connait-pas' });
    const { screen } = await finances();
    await attendre(screen, () => screen.shows('Entrez la clé Shop+ pour voir les ventes payées et les remboursements.'), 'the door');
    expect(localStorage.getItem(CLE_C_SLOT)).toBeNull();
    // his right key opens it again, on the same page
    await screen.type(CLE_C, 'Collez la clé Shop+');
    await screen.press('Ouvrir');
    await attendre(screen, () => screen.canPress(vendue), 'his key opened Finances');
    expect(localStorage.getItem(CLE_C_SLOT)).toBe(CLE_C);
    screen.unmount();
  }, 60_000);
});
