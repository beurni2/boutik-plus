import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL + THE SEAM — « Retirer cette commande » TAKES THE « PRÊT » PHOTO WITH IT ═══
 *
 * When a supplier marks an order « prêt », the photograph she takes of the
 * parcel is stored by the media Worker and named on the order's readiness row.
 * « Retirer cette commande » deletes that row; the photograph itself can only
 * be destroyed with the founder's photo key, which lives on his device. So the
 * retire must hand the console the photograph, and the console must destroy
 * it — or, when it cannot yet, keep it on the device's list of photographs
 * still to destroy (the list « Réessayer d'effacer les photos » works from).
 *
 * The founder's own Commandes tab, mounted whole; every call goes to the BUILT
 * offer and media Workers in miniflare. The outcome is asked of the media
 * Worker's own bucket and of the book, never of the screen.
 *
 * Only native boundaries are doubled. Shop+ is a stand-in on its progress
 * door (a service binding of the offer Worker), taking what that door takes.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const MEDIA_BUNDLE = fileURLToPath(new URL('../../../services/media-service/dist/worker/worker.mjs', import.meta.url));
const compat = (svc: string): string => {
  const toml = readFileSync(fileURLToPath(new URL(`../../../services/${svc}/wrangler.toml`, import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error(`${svc} wrangler.toml has no compatibility_date`);
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Porte = InstanceType<typeof Miniflare>;

const OPS = 'seam-ops-secret-retirer-photo-kk';
const FULFILL = 'seam-fulfillment-write-retirer-photo';
const PROGRESS = 'seam-progress-write-retirer-photo';
const MEDIA_WRITE = 'seam-media-write-retirer-photo';
const REVOKE = 'seam-media-revoke-retirer-photo-';
const OPS_SLOT = 'boutik.operateur.cle';
const PHOTOS_SLOT = 'boutik.photos.cle';
const RESTANTES = 'boutik.photos.restantes';
const T0 = '2026-12-08T08:00:00.000Z';

/** A baseline JPEG the media Worker stores as a photograph (256 × 256). */
const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 1, 0, 1, 0, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);

let livre!: Porte;
let media!: Porte;
let code = '';
let supplierId = '';
const dirs: string[] = [];
const previous = globalThis.fetch;
const appels: { method: string; path: string }[] = [];

async function appel(porte: Porte, method: 'GET' | 'POST', url: string, body: unknown, auth: string) {
  const res = await porte.dispatchFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const offre = (method: 'GET' | 'POST', path: string, body: unknown, auth: string) => appel(livre, method, `http://offer${path}`, body, auth);

/** The test's own hand: a « prêt » photograph really stored by the media Worker. */
async function photoStockee(): Promise<string> {
  const res = await media.dispatchFetch('http://media/media', { method: 'POST', headers: { 'X-Write-Key': MEDIA_WRITE }, body: JPEG });
  const text = await res.text();
  expect(res.status, text).toBe(201);
  return (JSON.parse(text) as { ref: string }).ref;
}

/** A delivered order whose « prêt » carried `ref`, on the book. */
async function livreeAvecPhoto(orderId: string, pv: string, ref: string): Promise<void> {
  const paye = await offre('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 9_000 },
  }, `Bearer ${FULFILL}`);
  expect(paye.status, paye.text).toBe(200);
  expect((await offre('POST', '/fulfillment/accept', { orderId }, `Bearer ${code}`)).status).toBe(200);
  const ch = await offre('POST', '/fulfillment/ready/challenge', { orderId }, `Bearer ${code}`);
  expect(ch.status, ch.text).toBe(200);
  const pret = await offre('POST', '/fulfillment/ready', {
    orderId, photoRef: { ref, sha256: 'd'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch.json['challenge'], qty: 1, variant: pv, availableConfirmed: true, at: T0,
  }, `Bearer ${code}`);
  expect(pret.status, pret.text).toBe(200);
  const livree = await offre('POST', '/fulfillment/delivered', {
    name: 'delivery.validated.v1',
    envelope: { command_id: `delivered-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 12, actor: 'sera:custody', serverTime: T0, version: 'v1' },
    payload: { order_id: orderId, task_id: `task-${orderId}`, validation_id: `val-${orderId}`, result: 'validated', settlement_eligibility: true, supplier_ref: supplierId },
  }, `Bearer ${FULFILL}`);
  expect(livree.status, livree.text).toBe(200);
}

/** THE BUCKET: is this photograph still readable at its address? */
const lisible = async (ref: string): Promise<boolean> => (await media.dispatchFetch(`http://media/${ref}`)).status === 200;
type Seau = { head(k: string): Promise<unknown> };
const enCorbeille = async (ref: string): Promise<boolean> => {
  const seau = await (media as unknown as { getR2Bucket(n: string): Promise<Seau> }).getR2Bucket('BUCKET');
  return (await seau.head(`corbeille/${ref}`)) !== null;
};
/** THE BOOK: the order ids it holds. */
async function carnet(): Promise<string[]> {
  const r = await offre('GET', '/fulfillment/orders', null, `Bearer ${OPS}`);
  expect(r.status, r.text).toBe(200);
  return (r.json['orders'] as { orderId: string }[]).map((o) => o.orderId);
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 16; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}

beforeAll(async () => {
  for (const b of [OFFER_BUNDLE, MEDIA_BUNDLE]) if (!existsSync(b)) throw new Error(`no bundle at ${b} — pretest builds it`);
  const d1 = mkdtempSync(join(tmpdir(), 'retirer-photo-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'retirer-photo-media-'));
  dirs.push(d1, d2);
  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat('offer-service'),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d1,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL, PROGRESS_WRITE_SECRET: PROGRESS },
    serviceBindings: {
      STOREFRONT: async (request: Request) =>
        request.headers.get('Authorization') !== `Bearer ${PROGRESS}`
          ? Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 })
          : Response.json({ ok: true, status: 'recorded' }),
    },
  });
  media = new Miniflare({
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
    compatibilityDate: compat('media-service'),
    r2Buckets: { BUCKET: 'retirer-photo-bucket' },
    r2Persist: d2,
    bindings: { MEDIA_WRITE_SECRET: MEDIA_WRITE, MEDIA_REVOKE_SECRET: REVOKE },
  });
  const admis = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo');
  code = admis.code;
  supplierId = admis.supplierId;
  for (const [pv, nom] of [['pv-rp-panier', 'Panier tressé'], ['pv-rp-bazin', 'Bazin brodé']] as const) {
    const s = await offre('POST', '/offers', {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`,
      product: {
        id: pv, supplierId, version: 1, name: nom, productCode: `RP-${pv}`.slice(0, 20), facts: {},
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
}, 60_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await livre?.dispose();
  await media?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test, media at http://media.test
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = MEDIA_WRITE;
  appels.length = 0;
  // NOT A FAKE: every call is ROUTED to the real Worker its host names.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    appels.push({ method: init?.method ?? 'GET', path: u.pathname });
    if (u.host === 'offer.test') return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
    if (u.host === 'media.test') return media.dispatchFetch(`http://media${u.pathname}${u.search}`, init as never);
    throw new Error(`the Commandes tab called a host it has no business calling: ${u.host}`);
  }) as unknown as typeof globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = previous;
});

async function retirer(screen: Screen, nom: string): Promise<void> {
  await attendre(screen, () => screen.canPress('Terminées'), 'the board');
  await screen.press('Terminées');
  await attendre(screen, () => screen.shows(nom), `the delivered order « ${nom} » under « Terminées »`);
  await screen.press(nom);
  await screen.press('Retirer cette commande');
  await screen.press('Oui, retirer');
  await attendre(screen, () => appels.some((a) => a.path === '/fulfillment/order/retirer'), 'the retire call');
  await laisser(screen);
}

describe('« Retirer cette commande » — the « prêt » photograph leaves with the order', () => {
  it('with his photo key: the order leaves the book, and the photograph is no longer readable (it is in the bin)', async () => {
    const ref = await photoStockee();
    await livreeAvecPhoto('ord-rp-1', 'pv-rp-panier', ref);
    expect(await lisible(ref), 'precondition: the photograph is readable').toBe(true);
    const appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: REVOKE });

    const screen = await mountEcran(<SCommandesReel />);
    await retirer(screen, 'Panier tressé');

    expect(await carnet(), 'ASK THE BOOK: the order left').not.toContain('ord-rp-1');
    expect(await lisible(ref), 'ASK THE BUCKET: the « prêt » photograph is still readable by anyone with its address').toBe(false);
    expect(await enCorbeille(ref), 'ASK THE BUCKET: it went to the bin, like every other photograph taken down').toBe(true);
    expect(appareil.has(RESTANTES), 'nothing left for the device to remember').toBe(false);
    screen.unmount();
  }, 30_000);

  it('with no photo key on this device: the order leaves, and the device keeps the photograph to destroy later', async () => {
    const ref = await photoStockee();
    await livreeAvecPhoto('ord-rp-2', 'pv-rp-bazin', ref);
    const appareil = storage({ [OPS_SLOT]: OPS });

    const screen = await mountEcran(<SCommandesReel />);
    await retirer(screen, 'Bazin brodé');

    expect(await carnet(), 'ASK THE BOOK: the order left').not.toContain('ord-rp-2');
    expect(
      JSON.parse(appareil.get(RESTANTES) ?? '[]'),
      'the device does not know this photograph — once the order is gone, nothing can reach it again',
    ).toEqual([ref]);
    expect(await lisible(ref), 'nothing could destroy it yet: it waits on the device list').toBe(true);
    screen.unmount();
  }, 30_000);

  it('« Retirer les commandes finies » takes each « prêt » photograph with its order, the same way', async () => {
    const r1 = await photoStockee();
    const r2 = await photoStockee();
    await livreeAvecPhoto('ord-rp-3', 'pv-rp-panier', r1);
    await livreeAvecPhoto('ord-rp-4', 'pv-rp-bazin', r2);
    const appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: REVOKE });
    // The device list of the test above is not this one's to finish.
    expect(appareil.has(RESTANTES)).toBe(false);

    const screen = await mountEcran(<SCommandesReel />);
    await attendre(screen, () => screen.canPress('Terminées'), 'the board');
    await screen.press('Terminées');
    await attendre(screen, () => screen.canPress('Retirer les commandes finies'), 'the sweep control');
    await screen.press('Retirer les commandes finies');
    await screen.press('Oui, tout retirer');
    await attendre(
      screen,
      () => appels.filter((a) => a.path === '/fulfillment/order/retirer').length === 2 && appels.filter((a) => a.path === '/media/revoke').length === 2,
      'both retires and both photograph erases',
    );
    await laisser(screen);

    const livreApres = await carnet();
    expect(livreApres, 'ASK THE BOOK: both orders left').not.toContain('ord-rp-3');
    expect(livreApres).not.toContain('ord-rp-4');
    for (const ref of [r1, r2]) {
      expect(await lisible(ref), 'ASK THE BUCKET: a swept « prêt » photograph is still readable by anyone with its address').toBe(false);
      expect(await enCorbeille(ref), 'ASK THE BUCKET: it went to the bin').toBe(true);
    }
    expect(appareil.has(RESTANTES), 'nothing left for the device to remember').toBe(false);
    screen.unmount();
  }, 30_000);
});
