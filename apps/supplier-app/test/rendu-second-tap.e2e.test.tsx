import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { admettre } from './admettre';
import { miniflareDuDepot } from './bundle-voisin';
import { pageFournisseur } from './fournisseurs-nav';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { SOperations } from '../src/operations/screen';
import { SProduitsReal, type ProduitsCache } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { SUPPLIER_ID } from '../src/supply/service';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL + THE SEAM — SECOND-TAP-1 and LISTE-TENUE-1 on the BUILT offer Worker ═══
 *
 * Every call goes to the built offer Worker in miniflare, and THE BOOK is asked
 * after each act, never the screen's word for it:
 *
 *   1. the supplier taps « Accepter la commande » twice: the book holds ONE
 *      accepted order, and the other is still his to accept;
 *   2. the founder taps « Changer son code », then « Couper l'accès », twice:
 *      the supplier's code still opens his page, his access is not cut;
 *   3. 45 products, and the list's second page does not come: the Catalogue says
 *      the list did not arrive; « Réessayer » brings all 45; a supplier's button
 *      shows his, and nothing is read again.
 *
 * Only the browser storage is doubled, and in 3 one answer is lost on its way.
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance, nor where a control stands.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Porte = InstanceType<typeof Miniflare>;

const OPS = 'seam-ops-secret-second-tap-kkkkkk';
const INTAKE = 'seam-fulfillment-write-second-tap';
const AWA = 'Awa Ouédraogo';
const MOUSSA = 'Moussa Traoré';
const JOUR = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();

let livre!: Porte;
let dossier = '';
const previous = globalThis.fetch;
/** What went on the wire, and whether the list's second page gets lost on its way back. */
const appels: string[] = [];
let suitePerdue = false;

async function porte(path: string, cle: string, body?: unknown): Promise<unknown> {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  expect(res.status, `${path} ${text}`).toBe(200);
  return JSON.parse(text);
}
const produit = (n: number, supplierId: string, name: string) => ({
  commandId: `seed-tape-${n}`,
  offerId: `offer-tape-${String(n).padStart(2, '0')}`,
  product: {
    id: `pv-tape-${n}`, supplierId, version: 1, name,
    productCode: `FASO-T${n}`, facts: {}, category: 'fashion_bags_fabrics',
    zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: `pv-tape-${n}`, basePrice: 8_000, resellerCommission: 800,
    eligibleVariants: [], zones: [], effective: iso(Date.now() - JOUR), expiry: iso(Date.now() + 90 * JOUR),
  },
  available: 3,
  asOf: iso(Date.now()),
});
/** What Shop+ sends when a buyer has paid: the recorded wire. */
const paye = (orderId: string, pv: string, paidAt: string) => ({
  name: 'order.confirmed.v1',
  envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: paidAt, version: 'v1' },
  payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000 },
});
const acceptees = async (): Promise<string[]> =>
  ((await porte('/fulfillment/orders', OPS)) as { orders: { orderId: string; fulfillment?: { acceptedAt?: string } }[] }).orders
    .filter((o) => o.fulfillment?.acceptedAt !== undefined)
    .map((o) => o.orderId);

async function attendre(screen: Screen, fait: () => boolean | Promise<boolean>, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !(await fait()); i += 1) {
    await act(async () => { await new Promise((r) => { setTimeout(r, 25); }); });
    await screen.settle();
  }
  expect(await fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

let awa!: { supplierId: string; code: string };

beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no bundle at ${OFFER_BUNDLE} — pretest builds it`);
  dossier = mkdtempSync(join(tmpdir(), 'second-tap-offre-'));
  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: dossier,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
  });
  awa = await admettre(livre, 'http://offer', OPS, AWA);
  const moussa = await admettre(livre, 'http://offer', OPS, MOUSSA);
  // 45 products: one page of the inventory, and 5 more on the next.
  for (let n = 1; n <= 45; n += 1) {
    const aMoussa = n > 42;
    await porte('/offers', OPS, produit(n, aMoussa ? moussa.supplierId : awa.supplierId, aMoussa ? `Sandales ${n}` : `Bazin ${n}`));
  }
  await porte('/fulfillment/order-confirmed', INTAKE, paye('ord-tape-1', 'pv-tape-1', iso(Date.now() - 7_200_000)));
  await porte('/fulfillment/order-confirmed', INTAKE, paye('ord-tape-2', 'pv-tape-2', iso(Date.now() - 3_600_000)));
}, 120_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await livre?.dispose();
  rmSync(dossier, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test
  appels.length = 0;
  suitePerdue = false;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host !== 'offer.test') throw new Error(`a host this page has no business calling: ${u.host}`);
    appels.push(u.pathname);
    const res = await livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
    if (suitePerdue && u.pathname === '/offers/inventaire' && u.searchParams.has('cursor')) throw new TypeError('Network request failed');
    return res;
  }) as unknown as typeof globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = previous;
});

describe('two taps in the same place, on the built offer Worker — the book is asked', () => {
  it('« Accepter la commande » twice: the book holds one accepted order, and the other is still his to accept', async () => {
    const ACCEPTER = t('fournisseur.etape_accepter');
    storage({ 'boutik.fournisseur.code': awa.code });
    const screen = await mountEcran(<FournisseurApp />);
    await attendre(screen, () => screen.shows('Commandes'), 'his page');
    await screen.press('Commandes');
    await attendre(screen, () => screen.shows(ACCEPTER), 'his orders');
    await screen.press(ACCEPTER, 0);
    await attendre(screen, () => screen.shows(t('fournisseur.pret_photo')), 'the accepted order at its photo step');
    // The other order's « Accepter » is now the only one on the page.
    await screen.tapeAveugle(ACCEPTER, 0);
    await screen.tapeAveugle(ACCEPTER, 0);
    await screen.settle();
    expect(appels.filter((p) => p === '/fulfillment/accept')).toHaveLength(1);
    expect(await acceptees(), 'ASK THE BOOK: one order was accepted, the one he chose').toHaveLength(1);

    await screen.press(ACCEPTER, 0);
    // « Accepter » leaves the page as soon as the request does: wait for the book, not for the button.
    await attendre(screen, async () => (await acceptees()).length === 2, 'both orders accepted in the book');
    expect((await acceptees()).sort(), 'ASK THE BOOK').toEqual(['ord-tape-1', 'ord-tape-2']);
    screen.unmount();
  }, 60_000);

  it('« Changer son code » and « Couper l’accès » twice: his code still opens his page', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(AWA), 'his list');
    await pageFournisseur(screen, AWA);
    for (const [ouvre, oui] of [
      [t('operations.code_changer'), t('fournisseurs.changer_oui')],
      [t('operations.code_couper'), t('fournisseurs.couper_oui')],
    ] as const) {
      await attendre(screen, () => screen.canPress(ouvre), ouvre);
      await screen.press(ouvre);
      await screen.tapeAveugle(oui);
      await screen.settle();
      await porte('/fulfillment/mine', awa.code); // ASK THE DOOR: 200, or `porte` fails here
      await screen.press(t('coursiers.retrait_annuler'));
    }
    const { codes } = (await porte('/fulfillment/supplier-codes', OPS)) as { codes: { supplierId: string; revokedAt?: string }[] };
    expect(codes.find((c) => c.supplierId === awa.supplierId)?.revokedAt, 'ASK THE BOOK: not cut').toBeUndefined();
    screen.unmount();
  }, 60_000);
});

describe('the Catalogue, 45 products on the built offer Worker', () => {
  it('its second page lost: the list did not arrive; « Réessayer » brings all 45; a supplier’s button reads nothing', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    const cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } };
    suitePerdue = true;
    const screen = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={SUPPLIER_ID} cache={cache} />);
    await attendre(screen, () => screen.shows(t('produits.lecture_echec')), 'the list that did not arrive');
    expect(screen.texts().join(' ')).not.toContain('Bazin');
    expect(cache.current.rows, 'half a list is never kept').toBeNull();

    suitePerdue = false;
    await screen.press(t('produits.reessayer'));
    await attendre(screen, () => screen.shows('Bazin'), 'the list');
    expect(cache.current.rows, 'every product of both pages').toHaveLength(45);
    const lus = appels.length;
    await screen.press(MOUSSA, 0);
    expect(['Sandales 43', 'Sandales 44', 'Sandales 45'].filter((n) => screen.shows(n))).toHaveLength(3);
    expect(screen.shows('Bazin')).toBe(false);
    expect(appels.slice(lus), 'a choice is not a read').toEqual([]);
    screen.unmount();
  }, 60_000);
});
