import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { SCommandesReel } from '../src/commandes/screen';
import { t } from '../src/i18n';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * ═══ RENDU-RÉEL + THE SEAM — « Retirer » on a paid order, pressed for real ═══
 *
 * RETRAIT-PAYE-1. The founder's own Commandes tab, mounted whole, every call
 * of his book going to the BUILT offer Worker in miniflare — the same door,
 * the same ledger. He opens a paid order whose road has not ended and presses
 * « Retirer cette commande », or sweeps a segment holding one. The outcome is
 * asked of the LEDGER (the Worker's own board read) and of what the Shop+
 * stand-in actually received, never of the screen's hope.
 *
 * The four questions: the tree survives the press · the refusal is said in
 * words and the order stays · the way on is there (« Annuler et rembourser »
 * before « prêt ») and it is WIRED (her refund reaches Shop+) · the sweep ends
 * with a true count.
 *
 * Only native boundaries are doubled. Shop+ is a stand-in on two sides: its
 * progress door (a service binding of the Worker — it takes what that door
 * takes, on its secret) and the founder's key-C reads, answered only with
 * forms Shop+'s own suite recorded (the harness refuses any other).
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Livre = InstanceType<typeof Miniflare>;

const OPS = 'seam-ops-secret-retrait-kkkkkkkk';
const FULFILL = 'seam-fulfillment-write-retrait';
const PROGRESS = 'seam-progress-write-retrait';
const OPS_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const T0 = '2026-12-01T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission, on each fresh book

const dirs: string[] = [];
const previous = globalThis.fetch;
/** What the Shop+ progress stand-in received, verbatim. */
const recu: string[] = [];
/** Every call the app made to the book, in order — what went on the wire. */
const appels: { method: string; path: string; body: Record<string, unknown> | null }[] = [];

function ouvrirLivre(): Livre {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no offer bundle at ${OFFER_BUNDLE} — pretest builds it`);
  const d = mkdtempSync(join(tmpdir(), 'rendu-retrait-'));
  dirs.push(d);
  return new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL, PROGRESS_WRITE_SECRET: PROGRESS },
    serviceBindings: {
      // PHOTO-PORTE-2 — media's claim door, as the certified stand-in answers it: « prêt » claims its photo first.
      MEDIA_PHOTO: gardePhotos,
      STOREFRONT: async (request: Request) => {
        if (request.headers.get('Authorization') !== `Bearer ${PROGRESS}`) {
          return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
        }
        recu.push(await request.text());
        return Response.json({ ok: true, status: 'recorded' });
      },
    },
  });
}

/** The test's own hand on the book — seeding and reading the ledger, never the app's road. */
async function livreAppel(livre: Livre, method: 'GET' | 'POST', path: string, body: unknown, auth: string) {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

async function scene(livre: Livre, produits: readonly { pv: string; nom: string }[]): Promise<string> {
  const admis = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  for (const { pv, nom } of produits) {
    const s = await livreAppel(livre, 'POST', '/offers', {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`,
      product: {
        id: pv, supplierId: SUPPLIER, version: 1, name: nom, productCode: `RR-${pv}`.slice(0, 20), facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
        effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 10,
      asOf: T0,
    }, `Bearer ${OPS}`);
    expect(s.status, s.text).toBe(200);
  }
  return admis.code;
}

async function payer(livre: Livre, orderId: string, pv: string): Promise<void> {
  const r = await livreAppel(livre, 'POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    },
  }, `Bearer ${FULFILL}`);
  expect(r.status, r.text).toBe(200);
}

async function accepter(livre: Livre, orderId: string, code: string): Promise<void> {
  const r = await livreAppel(livre, 'POST', '/fulfillment/accept', { orderId }, `Bearer ${code}`);
  expect(r.status, r.text).toBe(200);
}

async function pret(livre: Livre, orderId: string, pv: string, code: string): Promise<void> {
  await accepter(livre, orderId, code);
  const ch = await livreAppel(livre, 'POST', '/fulfillment/ready/challenge', { orderId }, `Bearer ${code}`);
  expect(ch.status, ch.text).toBe(200);
  const ready = await livreAppel(livre, 'POST', '/fulfillment/ready', {
    orderId,
    photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'd'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch.json['challenge'], qty: 1, variant: pv, availableConfirmed: true, at: new Date().toISOString(),
  }, `Bearer ${code}`);
  expect(ready.status, ready.text).toBe(200);
}

/** THE LEDGER: the order ids his book holds, read with his key. */
async function carnet(livre: Livre): Promise<string[]> {
  const r = await livreAppel(livre, 'GET', '/fulfillment/orders', null, `Bearer ${OPS}`);
  expect(r.status, r.text).toBe(200);
  return (r.json['orders'] as { orderId: string }[]).map((o) => o.orderId);
}

const rejetsPour = (orderId: string) =>
  recu.filter((body) => {
    const e = JSON.parse(body) as { name?: string; payload?: { orderId?: string } };
    return e.name === 'fulfillment.rejected.v1' && e.payload?.orderId === orderId;
  });

/**
 * Route the app's calls: his book to the REAL Worker; Shop+'s key-C reads (when
 * a walk needs them) to the harness's recorded-answer stand-in.
 */
function brancher(livre: Livre, shop: readonly Route[] = []): void {
  wire(shop);
  const shopFake = globalThis.fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host === 'offer.test') {
      const brut = typeof init?.body === 'string' ? init.body : null;
      let body: Record<string, unknown> | null = null;
      try { body = brut === null ? null : (JSON.parse(brut) as Record<string, unknown>); } catch { body = null; }
      appels.push({ method: init?.method ?? 'GET', path: u.pathname, body });
      return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
    }
    if (shop.length > 0 && u.host === 'shop.test') return shopFake(String(url), init);
    throw new Error(`the Commandes tab called a host it has no business calling: ${u.host}`);
  }) as unknown as typeof globalThis.fetch;
}

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
/** Let the screen finish what a press started (the answer, then any re-read). */
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}

const retraits = () => appels.filter((a) => a.path === '/fulfillment/order/retirer');

beforeEach(() => {
  wiredEnv();
  recu.length = 0;
  appels.length = 0;
});
afterEach(() => {
  globalThis.fetch = previous;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ROUTE_ANNULER =
  'La cliente a payé, la commande reste ici. Pour l\'arrêter, touchez « Annuler et rembourser » : la cliente sera remboursée.';
const ROUTE_EN_COURS =
  'La cliente a payé, la commande reste ici. Vous pourrez la retirer quand le colis sera livré ou revenu chez le fournisseur.';

describe('R3 — « Retirer cette commande » on a paid order whose road has not ended', () => {
  let livre: Livre;
  let code = '';
  beforeAll(async () => {
    livre = ouvrirLivre();
    code = await scene(livre, [{ pv: 'pv-r3-bazin', nom: 'Bazin riche' }, { pv: 'pv-r3-sac', nom: 'Sac en cuir' }]);
    await payer(livre, 'ord-r3-attente', 'pv-r3-bazin');
    await accepter(livre, 'ord-r3-attente', code);
    await payer(livre, 'ord-r3-prete', 'pv-r3-sac');
    await pret(livre, 'ord-r3-prete', 'pv-r3-sac', code);
  });
  afterAll(async () => {
    await livre?.dispose();
  });

  it('before « prêt »: the order stays, the refusal is said with what to do next, and « Annuler et rembourser » refunds her', async () => {
    storage({ [OPS_SLOT]: OPS });
    brancher(livre);
    const screen = await mountEcran(<SCommandesReel />);
    await attendre(screen, () => screen.shows('Bazin riche'), 'the paid order on « À traiter »');

    await screen.press('Bazin riche');
    await screen.press('Retirer cette commande');
    await screen.press('Oui, retirer');
    await attendre(screen, () => retraits().length === 1, 'the retire call');
    await laisser(screen);

    expect.soft(await carnet(livre), 'the LEDGER lost a paid order').toContain('ord-r3-attente');
    expect.soft(screen.shows('Bazin riche'), `the row left his screen. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect.soft(screen.texts(), 'the refusal is not said in his words').toContain(ROUTE_ANNULER);
    expect.soft(screen.shows("n'a pas été retirée"), 'a refusal told as a failure to retry').toBe(false);
    expect(screen.canPress('Annuler et rembourser'), 'the way on is not there').toBe(true);

    // …and it is WIRED: her refund leaves for Shop+, once.
    await screen.press('Annuler et rembourser');
    await screen.press('Oui, annuler et rembourser');
    await attendre(screen, () => rejetsPour('ord-r3-attente').length === 1, 'the refusal reaching Shop+');
    await laisser(screen);
    expect(rejetsPour('ord-r3-attente')).toHaveLength(1);
    // each order on its own page (BOUTIK-R2 phase 3a): back to the list
    await screen.press('Retour');
    await screen.press('Incidents');
    expect(screen.shows('Bazin riche'), 'the cancelled order is not under « Incidents »').toBe(true);
    screen.unmount();
  }, 30_000);

  it('after « prêt »: the order stays, the sentence says it can leave once the parcel is delivered or back, and « Annuler et rembourser » stays offered until a rider takes the parcel (founder choice 3)', async () => {
    storage({ [OPS_SLOT]: OPS });
    brancher(livre);
    const screen = await mountEcran(<SCommandesReel />);
    await attendre(screen, () => screen.canPress('Prêt à livrer'), 'the board');
    await screen.press('Prêt à livrer');
    await attendre(screen, () => screen.shows('Sac en cuir'), 'the ready order on « Prêt à livrer »');

    await screen.press('Sac en cuir');
    await screen.press('Retirer cette commande');
    await screen.press('Oui, retirer');
    await attendre(screen, () => retraits().length === 1, 'the retire call');
    await laisser(screen);

    expect.soft(await carnet(livre), 'the LEDGER lost a paid order on its road').toContain('ord-r3-prete');
    expect.soft(screen.shows('Sac en cuir'), `the row left his screen. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts(), 'the refusal is not said in his words').toContain(ROUTE_EN_COURS);
    // Before batch 21 no cancel was offered after « prêt »; now it is, until the supplier hands the parcel to a rider.
    expect(screen.canPress('Annuler et rembourser'), 'no cancel offered on a ready parcel no rider has taken').toBe(true);
    expect(screen.canPress('Retirer cette commande'), 'no way to ask again later').toBe(true);
    screen.unmount();
  }, 30_000);
});

describe('R4 — « Retirer les commandes finies » on a tab where one order is still on its way', () => {
  let livre: Livre;
  beforeAll(async () => {
    livre = ouvrirLivre();
    const code = await scene(livre, [{ pv: 'pv-r4-pagne', nom: 'Pagne wax' }, { pv: 'pv-r4-robe', nom: 'Robe brodée' }]);
    // Ended: he cancelled it, and the refusal reached Shop+.
    await payer(livre, 'ord-r4-annulee', 'pv-r4-pagne');
    const annule = await livreAppel(livre, 'POST', '/fulfillment/order/annuler', { orderId: 'ord-r4-annulee' }, `Bearer ${OPS}`);
    expect(annule.status, annule.text).toBe(200);
    for (let i = 0; i < 240 && rejetsPour('ord-r4-annulee').length === 0; i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(rejetsPour('ord-r4-annulee')).toHaveLength(1);
    // The delivered mark is written just after Shop+ answers — give it a beat.
    await new Promise((r) => setTimeout(r, 500));
    // NOT ended: she refused it at her door; the parcel is on its way back, not yet in his hands.
    await payer(livre, 'ord-r4-porte', 'pv-r4-robe');
    await pret(livre, 'ord-r4-porte', 'pv-r4-robe', code);
    const refus = await livreAppel(livre, 'POST', '/fulfillment/delivery-refused', {
      name: 'delivery.refused.v1',
      envelope: {
        command_id: 'refusal-ord-r4-porte', correlation_id: 'corr-ord-r4-porte',
        aggregateVersion: 9, actor: 'sera:custody', serverTime: '2026-12-01T11:00:00.000Z', version: 'v1',
      },
      payload: {
        order_id: 'ord-r4-porte', task_id: 'task-ord-r4-porte',
        family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true,
      },
    }, `Bearer ${FULFILL}`);
    expect(refus.status, refus.text).toBe(200);
  });
  afterAll(async () => {
    await livre?.dispose();
  });

  /** Shop+'s rows for his key C — both orders refunding, in the form Shop+'s suite recorded. */
  const ligneShop = (orderId: string) => ({
    ok: true, exists: true, orderId, state: 'confirmed', createdAt: T0,
    contact: { phone: '70123456', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
    productVersionId: orderId === 'ord-r4-annulee' ? 'pv-r4-pagne' : 'pv-r4-robe', zoneTo: 'Gounghin',
    remboursement: { etat: 'en_cours' }, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
  });
  const shop: Route[] = [
    (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
    (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    (path) =>
      path === '/checkout/dispatch'
        ? { status: 200, json: { ok: true, orders: [ligneShop('ord-r4-annulee'), ligneShop('ord-r4-porte')] } }
        : null,
  ];

  it('only the finished order leaves; the one on its way back stays, in the book and on screen, and the end says so with a true count', async () => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({ [OPS_SLOT]: OPS, [CLE_C_SLOT]: 'cle-c' });
    brancher(livre, shop);
    const screen = await mountEcran(<SCommandesReel />);
    await attendre(screen, () => screen.canPress('Incidents'), 'the board');
    await screen.press('Incidents');
    await attendre(screen, () => screen.shows('Pagne wax') && screen.shows('Robe brodée'), 'both orders under « Incidents »');

    expect.soft(screen.canPress('Retirer les commandes finies'), `the sweep's words. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(t('operations.balayage_action'));
    expect.soft(screen.shows('Retirer la commande finie de cet écran ?'), 'the question names what will leave').toBe(true);
    await screen.press(t('operations.balayage_oui'));
    // the end line, or an emptied list that took the sweep away with it
    await attendre(screen, () => screen.shows('retirée') || (!screen.shows('Pagne wax') && !screen.shows('Robe brodée')), 'the end of the sweep');
    await laisser(screen);

    // ONE named call, for the finished order only.
    expect.soft(retraits().map((a) => a.body?.['orderId']), 'what the sweep sent').toEqual(['ord-r4-annulee']);
    const apres = await carnet(livre);
    expect.soft(apres, 'the finished order is still in the book').not.toContain('ord-r4-annulee');
    expect(apres, 'the LEDGER lost an order on its way back to him').toContain('ord-r4-porte');
    expect(screen.shows('Robe brodée'), `the unfinished order left his screen. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Pagne wax'), 'the finished order is still on screen').toBe(false);
    expect(screen.texts()).toContain('1 commande retirée.');
    expect(screen.texts(), 'the kept order is not said').toContain('Gardée : 1. Cette commande est payée et pas encore finie.');
    expect(screen.shows("n'ont pas pu l'être"), 'a kept order counted as a failure').toBe(false);
    screen.unmount();
  }, 30_000);
});
