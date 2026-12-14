import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { pageFournisseur } from './fournisseurs-nav';
import { miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { SOperations } from '../src/operations/screen';
import { resolveOperationsService } from '../src/operations/service';

/**
 * ═══ RENDU-RÉEL + THE SEAM — AN ERASE OVER SEVERAL PAGES KEEPS EACH PAGE'S PHOTOGRAPHS AS IT GOES ═══
 *
 * « Supprimer définitivement » erases a supplier's catalogue a page at a time
 * (eight products per page). Each page that answers has ALREADY removed its
 * products, so the photographs it names can no longer be found by anyone but
 * this console. They must be on the device's list of photographs still to
 * destroy the moment that page answers — before any of them is destroyed and
 * before the next page is asked — or a page closed between two pages loses
 * them for good.
 *
 * The walk: nine products, three real photographs each, stored by the BUILT
 * media Worker. The founder starts the erase; the first page answers, and the
 * page closes while the second page is on its way. What the device holds at
 * that moment is all that survives. He opens Opérations again on exactly that
 * device, presses « Réessayer d'effacer les photos », and the media Worker's
 * own bucket is asked whether any of those photographs can still be read.
 *
 * Every call goes to the BUILT offer and media Workers in miniflare; only
 * `fetch` routing and the browser storage are doubled (rendu.tsx). No app code
 * is stubbed.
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

const OPS = 'seam-ops-secret-effacer-pages-kk';
const FULFILL = 'seam-fulfillment-write-effacer-pages';
const PROGRESS = 'seam-progress-write-effacer-pages';
const MEDIA_WRITE = 'seam-media-write-effacer-pages';
const REVOKE = 'seam-media-revoke-effacer-pages-';
const OPS_SLOT = 'boutik.operateur.cle';
const PHOTOS_SLOT = 'boutik.photos.cle';
const RESTANTES = 'boutik.photos.restantes';
const T0 = '2026-12-08T08:00:00.000Z';
/** One more than a page holds, so the erase needs a second page. */
const PRODUITS = 9;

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
let supplierId = '';
const dirs: string[] = [];
const previous = globalThis.fetch;
const toutes: string[] = [];

async function offre(path: string, body: unknown): Promise<{ status: number; text: string }> {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

/** The test's own hand: a photograph really stored by the media Worker. */
async function photoStockee(): Promise<string> {
  const res = await media.dispatchFetch('http://media/media', { method: 'POST', headers: { 'X-Write-Key': MEDIA_WRITE }, body: JPEG });
  const text = await res.text();
  expect(res.status, text).toBe(201);
  return (JSON.parse(text) as { ref: string }).ref;
}
const photo = (r: string) => ({ ref: r, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' });

/** THE BUCKET: is this photograph still readable at its address? */
const lisible = async (ref: string): Promise<boolean> => (await media.dispatchFetch(`http://media/${ref}`)).status === 200;
type Seau = { head(k: string): Promise<unknown> };
const enCorbeille = async (ref: string): Promise<boolean> => {
  const seau = await (media as unknown as { getR2Bucket(n: string): Promise<Seau> }).getR2Bucket('BUCKET');
  return (await seau.head(`corbeille/${ref}`)) !== null;
};

/** NOT A FAKE: every call is ROUTED to the real Worker its host names. */
const routee = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url));
  if (u.host === 'offer.test') return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
  if (u.host === 'media.test') return media.dispatchFetch(`http://media${u.pathname}${u.search}`, init as never);
  throw new Error(`the console called a host it has no business calling: ${u.host}`);
}) as unknown as typeof globalThis.fetch;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

beforeAll(async () => {
  for (const b of [OFFER_BUNDLE, MEDIA_BUNDLE]) if (!existsSync(b)) throw new Error(`no bundle at ${b} — pretest builds it`);
  const d1 = mkdtempSync(join(tmpdir(), 'effacer-pages-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'effacer-pages-media-'));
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
    r2Buckets: { BUCKET: 'effacer-pages-bucket' },
    r2Persist: d2,
    bindings: { MEDIA_WRITE_SECRET: MEDIA_WRITE, MEDIA_REVOKE_SECRET: REVOKE },
  });
  supplierId = (await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo')).supplierId;
  for (let i = 0; i < PRODUITS; i += 1) {
    const pv = `pv-ep-${String(i).padStart(3, '0')}`;
    const offerId = `offer-ep-${String(i).padStart(3, '0')}`;
    const s = await offre('/offers', {
      commandId: `seed-${offerId}`, offerId,
      product: {
        id: pv, supplierId, version: 1, name: `Pagne ${i + 1}`, productCode: `EP-${i}`, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 3,
      asOf: T0,
    });
    expect(s.status, s.text).toBe(200);
    const [carre, vertical, preuve] = [await photoStockee(), await photoStockee(), await photoStockee()];
    toutes.push(carre, vertical, preuve);
    const a = await offre('/offers/assets', {
      commandId: `assets-${offerId}`, offerId,
      assets: {
        masterRef: photo('private/master/x'), heroSquare: photo(carre), heroVertical: photo(vertical), proof: photo(preuve),
        detail: [], hashes: ['a'.repeat(64)], processingVersion: 'premium-frame.v1',
      },
    });
    expect(a.status, a.text).toBe(200);
  }
  // He was cut off first, the way the console does it: the erase refuses a live supplier.
  wiredEnv();
  globalThis.fetch = routee;
  const coupe = await resolveOperationsService()!.revokeCode(OPS, supplierId);
  globalThis.fetch = previous;
  expect(coupe).toMatchObject({ ok: true, status: 'revoked' });
}, 120_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await livre?.dispose();
  await media?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test, media at http://media.test
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = MEDIA_WRITE;
});
afterEach(() => {
  globalThis.fetch = previous;
});

describe('« Supprimer définitivement » over two pages — each page\'s photographs are on the device before the next page is asked', () => {
  it('the page closes between erase page 1 and page 2: the device holds page 1\'s photographs, and « Réessayer » destroys every one of them', async () => {
    for (const ref of toutes) expect(await lisible(ref), 'precondition: every photograph is readable').toBe(true);
    const appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: REVOKE });

    // Erase page 1 is answered by the real Worker; erase page 2 never answers
    // until the test lets it go.
    const page1: string[] = [];
    let pagesEffacer = 0;
    let revocations = 0;
    const tenue: { lacher: ((e: Error) => void) | null } = { lacher: null };
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.pathname === '/media/revoke') revocations += 1;
      if (u.pathname === '/fulfillment/supplier/effacer' && String(init?.body ?? '').includes('"etape":"effacer"')) {
        pagesEffacer += 1;
        if (pagesEffacer === 2) {
          await new Promise<never>((_, refuser) => {
            tenue.lacher = refuser;
            init?.signal?.addEventListener('abort', () => refuser(new Error('aborted')));
          });
        }
        const res = await routee(url, init);
        if (pagesEffacer === 1) {
          const corps = (await res.clone().json()) as { fini?: unknown; refs?: unknown };
          expect(corps.fini, 'precondition: the erase needs a second page').toBe(false);
          page1.push(...(corps.refs as string[]));
        }
        return res;
      }
      return routee(url, init);
    }) as unknown as typeof globalThis.fetch;

    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    // Phase 4a — his row, then his own page, where the erase is.
    await attendre(screen, () => screen.canPress('Awa Ouédraogo'), 'his cut row');
    await pageFournisseur(screen, 'Awa Ouédraogo');
    await attendre(screen, () => screen.canPress('Supprimer définitivement'), 'the erase control on his page');
    await screen.press('Supprimer définitivement');
    await screen.press('Oui, tout effacer');
    await attendre(screen, () => pagesEffacer === 2, 'erase page 2 being asked');
    // The erase is on its way: his page says so, and nothing else can start on him.
    expect(screen.shows('En cours…'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Redonner un code')).toBe(false);
    expect(screen.canPress('Supprimer définitivement')).toBe(false);

    // He closes the page now. What the device holds is all that survives.
    screen.unmount();
    const ferme = Object.fromEntries(appareil);
    // The abandoned page's work may not reach anything any more, and must end
    // before the next page opens, so nothing it does can be credited to « Réessayer ».
    globalThis.fetch = (async () => { throw new Error('page fermée'); }) as unknown as typeof globalThis.fetch;
    tenue.lacher?.(new Error('page fermée'));
    for (let i = 0; i < 10; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });

    expect(page1, 'precondition: page 1 named eight products\' photographs').toHaveLength(24);
    expect(revocations, 'nothing was destroyed before page 2 was asked').toBe(0);
    expect(
      [...JSON.parse(ferme[RESTANTES] ?? '[]')].sort(),
      'the device did not keep page 1\'s photographs — their products are gone, and nothing can reach them again',
    ).toEqual([...page1].sort());
    for (const ref of page1) expect(await lisible(ref), 'precondition: page 1\'s photographs still wait to be destroyed').toBe(true);

    // He opens Opérations again, on the device as it was left.
    const reouvert = storage(ferme);
    globalThis.fetch = routee;
    const retour = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await attendre(retour, () => retour.canPress("Réessayer d'effacer les photos"), 'the way to finish');
    expect(retour.shows("24 photos ou vidéos n'ont pas pu être effacées")).toBe(true);
    await retour.press("Réessayer d'effacer les photos");
    await attendre(retour, () => !reouvert.has(RESTANTES), 'the device list emptying');
    await retour.settle();

    for (const ref of page1) {
      expect(await lisible(ref), 'ASK THE BUCKET: a photograph of an erased product is still readable by anyone with its address').toBe(false);
      expect(await enCorbeille(ref), 'ASK THE BUCKET: it went to the bin, like every other photograph taken down').toBe(true);
    }
    expect(retour.shows("n'ont pas pu être effacées")).toBe(false);
    retour.unmount();
  }, 60_000);
});
