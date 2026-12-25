import React from 'react';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ServicePush } from '../../../services/offer-service/test/doubles/service-push';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { admettre } from './admettre';
import { miniflareDuDepot } from './bundle-voisin';
import { installerTelephone, retirerTelephone, Telephone } from './doubles/telephone';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL + THE SEAM — SONNERIE-1: from the paid order to the phone in her hand ═══
 *
 * Each piece of the ring has its own proof; here they are one line. Her page,
 * mounted whole, asks the BUILT order service for its key and gives it her
 * phone's address. Shop+'s paid order comes in by the service's own door. Ten
 * seconds later, on the real clock, the service calls the phone's maker, which
 * wakes the page's OWN worker: the very `sw.js` a deploy uploads, written by
 * the deploy's own writer from the template and the catalog. The worker shows
 * its notification and tells the page, the page reads her orders again, and a
 * touch on the notification puts the order under her thumb. Then she turns the
 * ring off, and the next order rings nobody.
 *
 * Doubled: the browser's notification parts (doubles/telephone.ts), the phone
 * maker's service (offer-service test/doubles/service-push.ts) and, below,
 * what a browser lends a worker (`ouvrier`), each with its bounds beside it.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance, nor that a real phone rang.
 */

const racine = fileURLToPath(new URL('../../../', import.meta.url));
const OFFER_DIR = join(racine, 'services', 'offer-service');
const OFFER_BUNDLE = join(OFFER_DIR, 'dist', 'worker', 'worker.mjs');
const Miniflare = miniflareDuDepot();

const OPS = 'seam-ops-secret-sonnerie-page-kk';
const INTAKE = 'seam-fulfillment-write-sonnerie-page';
const T0 = '2026-12-08T08:00:00.000Z';
const CLE_CODE = 'boutik.fournisseur.code';

const push = new ServicePush();
let livre!: InstanceType<typeof Miniflare>;
let awa!: Awaited<ReturnType<typeof admettre>>;
let sw = '';
const dirs: string[] = [];
const previous = globalThis.fetch;
/** The doors her page called, in order. */
const appels: string[] = [];
const lectures = (): number => appels.filter((a) => a === 'GET /fulfillment/mine').length;

const temporaire = (nom: string): string => {
  const d = mkdtempSync(join(tmpdir(), nom));
  dirs.push(d);
  return d;
};

async function demander(method: 'GET' | 'POST', path: string, cle: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  return JSON.parse(text) as Record<string, unknown>;
}

/** Shop+ tells the service that an order of hers is paid, on its own door. */
const payer = (orderId: string, pv: string): Promise<unknown> =>
  demander('POST', '/fulfillment/order-confirmed', INTAKE, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `c-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 9_000 },
  });

/** THE BOOK's own word on an order. */
const auCarnet = async (orderId: string): Promise<Record<string, unknown> | undefined> =>
  ((await demander('GET', '/fulfillment/orders', OPS))['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);

/**
 * What a browser lends the page's worker. BOUNDS: the worker's events are
 * played when the walk says the maker delivers, and end once what the worker
 * asked to wait for has ended; the one window is her page, and a message to it
 * is copied on the way, as a browser copies it. The other phones (no page open,
 * one line per ring) are the worker's own proof, scripts/gates/web-offline-shell-proof.mjs.
 */
function ouvrier(tel: Telephone) {
  const oreilles = new Map<string, (e: Record<string, unknown>) => void>();
  const affichees: { readonly titre: string; readonly texte: unknown; close(): void }[] = [];
  let devant = 0;
  const fenetre = {
    postMessage: (m: unknown): void => tel.message(structuredClone(m)),
    focus: async (): Promise<void> => { devant += 1; },
  };
  const self = {
    location: { href: 'https://boutik-plus-fournisseur.pages.dev/sw.js' },
    addEventListener: (type: string, f: (e: Record<string, unknown>) => void): void => void oreilles.set(type, f),
    registration: {
      showNotification: async (titre: string, o: { readonly body?: unknown }): Promise<void> => {
        const n = { titre, texte: o.body, close: (): void => { affichees.splice(affichees.indexOf(n), 1); } };
        affichees.push(n);
      },
      getNotifications: async (): Promise<unknown[]> => [...affichees],
    },
    clients: { matchAll: async (): Promise<unknown[]> => [fenetre], openWindow: async (): Promise<void> => { throw new Error('a second page was opened beside hers'); } },
  };
  runInNewContext(sw, { self, URL });
  const jouer = async (type: string, e: Record<string, unknown>): Promise<void> => {
    let fini: Promise<unknown> | undefined;
    oreilles.get(type)?.({ ...e, waitUntil: (p: Promise<unknown>) => { fini = p; } });
    await fini;
  };
  return {
    affichees,
    devant: (): number => devant,
    /** The maker delivers. */
    pousser: (): Promise<void> => jouer('push', {}),
    /** She touches the notification. */
    toucher: (): Promise<void> => jouer('notificationclick', { notification: affichees[0]! }),
  };
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string, ms = 5_000): Promise<void> {
  const fin = Date.now() + ms;
  while (!fait() && Date.now() < fin) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no bundle at ${OFFER_BUNDLE} — pretest builds it`);
  const page = join(temporaire('sonnerie-page-'), 'dist');
  cpSync(join(racine, 'gates', 'fixtures', 'web-size-dist'), page, { recursive: true });
  execFileSync('node', [join(racine, 'scripts', 'web-offline-shell.mjs'), page]);
  sw = readFileSync(join(page, 'sw.js'), 'utf8');

  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(join(OFFER_DIR, 'wrangler.toml'), 'utf8'))![1],
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: temporaire('sonnerie-offre-'),
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
    outboundService: push.fetch,
  });
  awa = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo');
  for (const [pv, nom] of [['pv-sonne-pagne', 'Pagne tissé'], ['pv-sonne-panier', 'Panier tressé']] as const) {
    await demander('POST', '/offers', OPS, {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`,
      product: {
        id: pv, supplierId: awa.supplierId, version: 1, name: nom, productCode: pv, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
        effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 10, asOf: T0,
    });
  }
}, 60_000);

afterAll(async () => {
  await livre?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test
  storage({ [CLE_CODE]: awa.code });
  // NOT A FAKE: every call is ROUTED to the real Worker.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host !== 'offer.test') throw new Error(`the supplier page called a host it has no business calling: ${u.host}`);
    appels.push(`${init?.method ?? 'GET'} ${u.pathname}`);
    return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
  }) as unknown as typeof globalThis.fetch;
});
afterEach(() => {
  retirerTelephone();
  globalThis.fetch = previous;
});

describe('SONNERIE-1 — one line, from the paid order to the phone in her hand', () => {
  it('she asks once; a paid order rings her phone, shows on her page, and opens under her thumb; she turns it off and the next one rings nobody', async () => {
    const tel = installerTelephone(new Telephone({ fabricant: (cle) => push.abonner(cle) }));
    const w = ouvrier(tel);
    const screen = await mountEcran(<FournisseurApp />);
    await attendre(screen, () => screen.shows(t('fournisseur.a_jour')), 'her empty list');

    // 1. She asks, and her phone says yes.
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('granted'); });
    await attendre(screen, () => screen.shows(t('sonnerie.allumee')), 'the ring turned on');
    const adresse = tel.abonnement!.endpoint;

    // 2. An order is paid. Her page learns nothing by itself; the ring tells it.
    const lues = lectures();
    await payer('ord-sonne-1', 'pv-sonne-pagne');
    await attendre(screen, () => push.demandes.length > 0, 'the service’s call to the phone’s maker', 20_000);
    expect(push.demandes, 'ASK THE MAKER: one ring, for her phone, and it accepted it').toEqual([{ endpoint: adresse, status: 201 }]);
    expect(lectures(), 'the page read the order before the ring: this walk proves nothing').toBe(lues);
    expect(screen.shows('Pagne tissé')).toBe(false);

    await act(async () => { await w.pousser(); });
    expect(w.affichees.map((n) => [n.titre, n.texte]), 'what her phone shows').toEqual([[t('sonnerie.notif_titre'), t('sonnerie.notif_texte')]]);
    await attendre(screen, () => screen.shows('Pagne tissé'), 'the order on her page, at the ring');
    expect(lectures()).toBe(lues + 1);

    // 3. She was elsewhere; she touches the notification, and accepts.
    await screen.press(t('fournisseur.nav_aide'));
    expect(screen.shows('Pagne tissé')).toBe(false);
    await act(async () => { await w.toucher(); });
    expect({ lignes: w.affichees.length, devant: w.devant() }, 'the touch answers the notification and brings her page to the front').toEqual({ lignes: 0, devant: 1 });
    await attendre(screen, () => screen.shows('Pagne tissé'), 'the order, after the touch');
    await screen.laisserPoser();
    await screen.press(t('fournisseur.etape_accepter'));
    await attendre(screen, () => screen.shows(t('fournisseur.pret_photo')), 'her next step, once accepted');
    expect(await auCarnet('ord-sonne-1'), 'ASK THE BOOK: she accepted it').toMatchObject({ fulfillment: { acceptedAt: expect.any(String) } });

    // 4. She turns it off: the phone lets go, the book forgets, and an order rings nobody.
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await attendre(screen, () => screen.canPress(t('sonnerie.allumer')), 'the ring turned off');
    expect(tel.rendues).toEqual([adresse]);
    await payer('ord-sonne-2', 'pv-sonne-panier');
    await act(async () => { await new Promise((r) => setTimeout(r, 12_000)); });
    expect(await auCarnet('ord-sonne-2'), 'ASK THE BOOK: the second order is there').toBeDefined();
    expect(push.demandes, 'ASK THE MAKER: a phone turned off was called').toHaveLength(1);
    screen.unmount();
  }, 60_000);
});
