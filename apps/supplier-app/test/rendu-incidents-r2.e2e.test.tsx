import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, type Screen } from './rendu';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
import { SZoneIncidents } from '../src/incidents/zone';
import { poserActe } from '../src/colis-perdu/acte';

/**
 * ═══ RENDU-RÉEL × SEAM — BOUTIK-R2 phase 5b: « À VÉRIFIER » on the REAL Shop+ Worker ═══
 *
 * The Incidents room reads Shop+'s own order rows on his key C and lists the
 * ones Shop+ flags. Here the built Shop+ Worker answers — no stand-in on the
 * console's road. Shop+ is seeded the way its own suite does (a-verifier.e2e):
 * a reseller is admitted, her shop goes online, a buyer orders twice; the
 * provider confirms one payment with the right amount, and the other with an
 * amount that contradicts the quote, which Shop+ refuses and flags.
 *
 * Then the LEDGER is asked, and the room must agree with it: the doctored
 * order is listed with Shop+'s own words for what to check, the clean one is
 * not, and « Voir la commande » asks Commandes for that order. Left open, the
 * room lists within the minute an order Shop+ flags meanwhile. A key Shop+
 * refuses is said and forgotten.
 *
 * The Shop+ Worker's own OFFER door is the stand-in Shop+'s suite certifies
 * (gains-vrais.e2e); it is the Worker's outbound, not the console's road.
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

const CLE_C = 'test-cle-c-incidents-r2';
const WEBHOOK = 'test-webhook-incidents-r2';
const SHOP_BASE = 'http://shop.test';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const T0 = '2026-12-02T08:00:00.000Z';
const PV = 'pv-inc-1';
const VOIR = 'Voir les éléments à vérifier';
const MONTANT_FAUX = 'Le montant payé ne correspond pas au prix de la commande.';

const SUPPLY = {
  productVersionId: PV, offerVersion: 'ov-inc-1', basePrice: 10_000, resellerCommission: 1_000, available: 80,
  productName: 'Bazin riche', assetRefs: [] as string[], category: 'fashion_bags_fabrics', sellerTier: 'verified',
};

/** The Shop+ Worker's OFFER door, as Shop+'s own suite certifies it (gains-vrais.e2e). */
async function offre(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === 'POST' && path === '/fulfillment/order-confirmed') return Response.json({ ok: true, status: 'registered' });
  if (path === `/supply-projection/${PV}`) return Response.json({ version: 1, asOf: new Date().toISOString(), value: SUPPLY });
  return Response.json({ status: 'not_found' }, { status: 404 });
}

let shop!: Mf;
let dir = '';
const previous = globalThis.fetch;
/** Every call the room made, as « METHOD /path ». */
let envois: string[] = [];

/** NOT A FAKE: the room's fetch, routed to the real Worker. Séra is not linked here, so the room asks it nothing. */
async function routee(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const u = new URL(String(input));
  const methode = init?.method ?? 'GET';
  if (`${u.protocol}//${u.host}` !== SHOP_BASE) throw new Error(`the room called a host it has no business calling: ${u.host}`);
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
async function audit(orderId: string): Promise<{ state: string; legKeys: Record<string, string> }> {
  const ns = await shop.getDurableObjectNamespace('ORDER');
  return (await (await ns.get(ns.idFromName(orderId)).fetch('https://do/entry/audit')).json()) as never;
}

/** A reseller admitted on his key C, her shop online, the product listed. */
async function boutique(): Promise<{ slug: string; resellerId: string }> {
  const s = await poste('/reseller/signup', { name: 'Awa Traoré', email: 'awa.inc@example.bf', phone: '+226 70 11 22 01', password: 'grain-de-nere-78' });
  expect(s.status, s.text).toBe(200);
  const accountId = String(s.json['accountId']);
  const bearer = { Authorization: `Bearer ${String(s.json['session'])}` };
  const m = await poste('/reseller/accounts/access-code', { accountId }, { Authorization: `Bearer ${CLE_C}` });
  expect(m.status, m.text).toBe(200);
  expect((await poste('/reseller/admission', { code: m.json['code'] }, bearer)).status).toBe(200);
  const d = /^rs-(\d{4})$/.exec(accountId)?.[1];
  expect(d, accountId).toBeDefined();
  const id = `sf-${d!}`;
  const shortCode = `INC-${d!}`;
  const cree = await poste('/storefronts', {
    commandId: `cmd-create-${id}`, id, resellerId: accountId, shortCode, name: 'Boutique de Awa', zone: 'Ouagadougou',
    category: 'Général', correlationId: 'corr-inc', at: T0,
  }, bearer);
  expect(cree.status, cree.text).toBe(200);
  await poste(`/storefronts/${encodeURIComponent(id)}/publish`, { correlationId: 'corr-en-ligne' }, bearer);
  const pub = await poste('/listings', {
    commandId: 'cmd-listing-inc', listingId: `lst-${id}-${PV}`, storefrontId: id, resellerId: accountId,
    productVersionId: PV, offerVersion: 'ov-inc-1', markup: 1_500, correlationId: 'corr-inc', at: T0,
  }, bearer);
  expect(pub.json['status'], pub.text).toBe('published');
  return { slug: shortCode.toLowerCase(), resellerId: accountId };
}

let n = 0;
/** A buyer orders; the provider then confirms her payment with `ecart` francs more than the quote. */
async function commande(b: { slug: string; resellerId: string }, ecart: number): Promise<{ orderId: string; statut: number }> {
  n += 1;
  const quote = await poste('/checkout/quote', {
    slug: b.slug, pid: PV, paymentMode: 'FULL_PREPAY', zoneTo: 'Ouagadougou',
    attributionResellerId: b.resellerId, requestKey: `rk-inc-${String(n).padStart(4, '0')}-${'q'.repeat(10)}`,
  });
  const quoteId = quote.json['quoteId'];
  expect(typeof quoteId, quote.text).toBe('string');
  const held = await poste(`/checkout/quote/${encodeURIComponent(String(quoteId))}/reserve`, { commandId: `cmd-reserve-${n}`, holderRef: `holder-${n}` });
  expect(held.status, held.text).toBe(200);
  const ordered = await poste('/checkout/order', {
    quoteId, holderRef: `holder-${n}`, commandId: `cmd-order-${n}`,
    contact: { phone: '76 00 99 87', quartier: 'Gounghin', repere: 'en face de la pharmacie' },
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
      amount: Number(vue['amountPaidAtCheckout']) + ecart, fee: 0, status: 'held', order_id: orderId, redelivery: false,
    },
  }, { 'X-Payment-Webhook-Key': WEBHOOK });
  return { orderId, statut: paid.status };
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

let vitrine!: { slug: string; resellerId: string };
let propre = '';
let faussee = '';

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('« À vérifier » on the REAL Shop+ Worker — what Shop+ flags, as its ledger has it'), () => {
  beforeAll(async () => {
    SHOP.exigerAJour();
    dir = mkdtempSync(join(tmpdir(), 'incidents-r2-shop-'));
    shop = new Miniflare({
      modules: [{ type: 'ESModule', path: 'shop.mjs', contents: readFileSync(SHOP.bundle, 'utf8') }],
      durableObjects: {
        STOREFRONT: 'StorefrontDO', LISTING: 'ListingDO', CHECKOUT: 'CheckoutDO', ORDER: 'OrderDO', ATTRIBUTION_LOCK: 'AttributionLockDO',
        LADDER: 'BuyerLadderDO', DISPATCH: 'DispatchIndexDO', RESELLER: 'ResellerFeedDO', COMPTES: 'ResellerAccountsDO', COMPTES_CLIENTES: 'BuyerAccountsDO',
      },
      durableObjectsPersist: dir,
      bindings: { PAYMENT_WEBHOOK_SECRET: WEBHOOK, CHECKOUT_OPS_SECRET: CLE_C },
      serviceBindings: { OFFER: offre },
    }) as unknown as Mf;
    vitrine = await boutique();
    const ok = await commande(vitrine, 0);
    expect(ok.statut, 'the right amount is taken').toBe(200);
    propre = ok.orderId;
    const faux = await commande(vitrine, 1);
    expect(faux.statut, 'an amount that contradicts the quote is refused').not.toBe(200);
    faussee = faux.orderId;
  }, 120_000);
  afterAll(async () => {
    await shop?.dispose();
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    poserActe(null);
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    envois = [];
    globalThis.fetch = routee as typeof globalThis.fetch;
  });
  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = previous;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  it('the flagged order is listed with Shop+’s words for what to check; the clean one is not; « Voir la commande » asks for THAT order', async () => {
    // ASK THE LEDGER first: what Shop+ itself serves on his key.
    const page = await lire('/checkout/dispatch?limit=40', CLE_C);
    const rows = page['orders'] as { orderId: string; aVerifier?: { elements: { classe: string }[] } | null }[];
    const classes = (id: string): string[] => (rows.find((r) => r.orderId === id)?.aVerifier?.elements ?? []).map((e) => e.classe);
    expect(classes(faussee), 'the ledger flags the doctored payment').toContain('provider_amount_contradicts_quote');
    expect(classes(propre), 'and nothing on the clean order').toEqual([]);
    const flaggees = rows.filter((r) => (r.aVerifier?.elements ?? []).length > 0).length;

    storage({ [CLE_C_SLOT]: CLE_C });
    const voulues: string[] = [];
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={(id) => voulues.push(id)} />);
    await attendre(screen, () => screen.canPress(VOIR), 'the room read Shop+');
    expect(envois).toContain('GET /checkout/dispatch');
    expect(envois).toContain('GET /checkout/dlq');
    const compte = flaggees === 1 ? 'Une commande à vérifier' : `${flaggees} commandes à vérifier`;
    expect(screen.shows(compte), `the count is the ledger's (${flaggees})`).toBe(true);

    await screen.press(VOIR);
    await attendre(screen, () => screen.shows(faussee), 'the flagged order on the page');
    expect(screen.texts().some((t) => t.startsWith(MONTANT_FAUX)), 'Shop+’s class, in his words').toBe(true);
    expect(screen.shows('Signalé par Shop+.')).toBe(true);
    expect(screen.shows(propre), 'a clean order has nothing to check').toBe(false);
    for (const t of screen.texts()) expect(t.includes('provider_amount_contradicts_quote'), `Shop+’s raw word on screen: « ${t} »`).toBe(false);

    const i = screen.texts().indexOf(faussee);
    const avant = screen.texts().slice(0, i).filter((t) => t === 'Voir la commande').length;
    await screen.press('Voir la commande', avant);
    expect(voulues, 'Commandes is asked for THAT order').toEqual([faussee]);
    screen.unmount();
  }, 60_000);

  it('the page left open: an order Shop+ flags meanwhile joins it within the minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    storage({ [CLE_C_SLOT]: CLE_C });
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.canPress(VOIR), 'the room read Shop+');
    await screen.press(VOIR);
    const neuve = await commande(vitrine, 1);
    expect(neuve.statut, 'refused, and flagged').not.toBe(200);
    expect(screen.shows(neuve.orderId)).toBe(false);
    envois = [];
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await attendre(screen, () => screen.shows(neuve.orderId), 'the order flagged meanwhile');
    expect(screen.shows(faussee), 'the first one is still there').toBe(true);
    expect(envois).toEqual(['GET /checkout/dispatch', 'GET /checkout/dlq']);
    screen.unmount();
  }, 60_000);

  it('a key Shop+ refuses: said, and the key this device held is forgotten', async () => {
    storage({ [CLE_C_SLOT]: 'une-cle-que-shop-ne-connait-pas' });
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows('Shop+ a refusé la clé. Tapez-la à nouveau dans Revendeuses.'), 'the refusal said');
    expect(localStorage.getItem(CLE_C_SLOT)).toBeNull();
    expect(screen.canPress(VOIR), 'nothing listed on a refused key').toBe(false);
    screen.unmount();
  }, 60_000);
});
