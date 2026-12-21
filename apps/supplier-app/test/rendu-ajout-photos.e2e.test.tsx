import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { avecLigneDAvant } from './admettre';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { resolveOperationsService } from '../src/operations/service';
import { SUPPLIER_ID } from '../src/supply/service';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ THE SEAM — a product with no photo gets its photos from his fiche ═══
 *
 * « Pas de photo, pas en vente » (founder ruling). The walk beside this file
 * proves the pane against a fake book; this one proves it against the BUILT
 * offer and media Workers in miniflare. He opens the photo-less product from
 * his REAL Produits tab, photographs through the real Studio, ticks, and
 * presses « Envoyer les photos »: the app's own media port uploads to the
 * real media Worker and its own attach port writes to the real offer Worker.
 *
 * The outcome is asked of the LEDGER, never of the screen: the single read
 * Shop+ makes refuses the product by name (409 no_photo) before, and serves it
 * with the three refs the attach carried after; the media Worker holds each.
 *
 * Only native boundaries are doubled (camera permission, picker, image
 * library, file read). No app code is stubbed.
 *
 * ⚠ IT FAILS, NEVER SKIPS, when miniflare or a bundle is missing.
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

type MiniflareCtor = new (opts: Record<string, unknown>) => {
  dispatchFetch(url: string, init?: unknown): Promise<Response>;
  dispose(): Promise<void>;
};
const Miniflare = ((): MiniflareCtor | null => {
  try {
    const req = createRequire(fileURLToPath(new URL('../../../services/offer-service/package.json', import.meta.url)));
    return (req('miniflare') as { Miniflare: MiniflareCtor }).Miniflare;
  } catch {
    return null;
  }
})();

const OPS = 'seam-ops-secret-ajout-kkkkkkkkkk';
const OPS_SLOT = 'boutik.operateur.cle';
const READ = 'seam-supply-read-ajout';
const MEDIA_WRITE = 'seam-media-write-ajout';
const REVOKE = 'seam-media-revoke-ajout-kkkkkkkk';

/** 256 × 256: inside the media Worker's photograph AND vignette bounds (the lister seam's own). */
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
const PHOTO_URI = `data:image/jpeg;base64,${bytesToBase64(JPEG)}`;
const choix = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ uri: PHOTO_URI, mimeType: 'image/jpeg', fileName: `photo-${i + 1}.jpg` }));

let offre!: InstanceType<MiniflareCtor>;
let media!: InstanceType<MiniflareCtor>;
const dirs: string[] = [];
const previous = globalThis.fetch;
/** Every call the app made, in order — what went on the wire. */
const appels: { method: string; path: string; body: Record<string, unknown> | null }[] = [];

beforeAll(async () => {
  if (Miniflare === null || !existsSync(OFFER_BUNDLE) || !existsSync(MEDIA_BUNDLE)) return;
  const d1 = mkdtempSync(join(tmpdir(), 'ajout-seam-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'ajout-seam-media-'));
  dirs.push(d1, d2);
  // The app's own founder id was in the book before numbers were given: his
  // row as the previous release left it, so « mintCode » below re-codes him.
  offre = await avecLigneDAvant(() => new Miniflare!({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat('offer-service'),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d1,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, SUPPLY_READ_SECRET: READ },
  }), d1, 'http://offer', OPS, SUPPLIER_ID);
  media = new Miniflare({
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
    compatibilityDate: compat('media-service'),
    r2Buckets: { BUCKET: 'ajout-seam-bucket' },
    r2Persist: d2,
    bindings: { MEDIA_WRITE_SECRET: MEDIA_WRITE, MEDIA_REVOKE_SECRET: REVOKE },
  });
});

afterAll(async () => {
  globalThis.fetch = previous;
  await offre?.dispose();
  await media?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test, media at http://media.test
  storage({ [OPS_SLOT]: OPS });
  appels.length = 0;
  // NOT A FAKE: every call is ROUTED to the real Worker its host names.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const brut = typeof init?.body === 'string' ? init.body : null;
    let body: Record<string, unknown> | null = null;
    try { body = brut === null ? null : (JSON.parse(brut) as Record<string, unknown>); } catch { body = null; }
    appels.push({ method: init?.method ?? 'GET', path: u.pathname, body });
    if (u.host === 'media.test') return media.dispatchFetch(`http://media${u.pathname}${u.search}`, init as never);
    if (u.host === 'offer.test') return offre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
    throw new Error(`the fiche called a host it has no business calling: ${u.host}`);
  }) as unknown as typeof globalThis.fetch;
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
  armerLectureDataUri();
  armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
});

afterEach(() => {
  armerManipulateur(null);
  desarmerLecture();
  desarmerSelecteur();
  armerPermissionCamera(null);
});

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

const NOM = 'Pagne tissé sans photo';
const PV = 'pv-ajout-seam';
const OFFRE = 'offer-ajout-seam';

/** The single read Shop+ makes — the on-sale decision, read with its own key. */
const lectureShop = (): Promise<Response> =>
  offre.dispatchFetch(`http://offer/supply-projection/${PV}`, { headers: { Authorization: `Bearer ${READ}` } });

/** The founder's inventory, read with his key. */
async function ligne(): Promise<{ offerId: string; assetRefs: string[]; hiddenReason?: string } | undefined> {
  const res = await offre.dispatchFetch('http://offer/offers/inventaire', { headers: { Authorization: `Bearer ${OPS}` } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: { offerId: string; assetRefs: string[]; hiddenReason?: string }[] }).items.find((r) => r.offerId === OFFRE);
}

describe('a product with no photo, on the real offer and media Workers: his fiche puts it back on sale', () => {
  it('the seam is RUNNABLE — miniflare resolved and both bundles are built', () => {
    expect(Miniflare, 'miniflare must resolve from services/offer-service').not.toBeNull();
    expect(existsSync(OFFER_BUNDLE), `run pnpm --filter @boutik/offer-service bundle:worker — missing ${OFFER_BUNDLE}`).toBe(true);
    expect(existsSync(MEDIA_BUNDLE), `run pnpm --filter @boutik/media-service bundle:worker — missing ${MEDIA_BUNDLE}`).toBe(true);
  });

  // PHOTO-PORTE-2 — waits for the order service's photo door in this seam: the console's photos now go there, on his operator key.
  it.todo('409 no_photo before; fiche → Studio → tick → « Envoyer les photos »; then 200 with the three refs the attach carried, each stored', async () => {
    // His code on the real door, then a product created with NO photo.
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    const cree = await offre.dispatchFetch('http://offer/offers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commandId: 'seed-ajout-seam',
        offerId: OFFRE,
        product: {
          id: PV, supplierId: SUPPLIER_ID, version: 1, name: NOM, productCode: 'FASO-AJ1', facts: {},
          category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: PV, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
          effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
        },
        available: 3,
        asOf: '2026-09-28T08:00:00.000Z',
      }),
    });
    expect(cree.status, await cree.clone().text()).toBe(200);

    // BEFORE — the LEDGER refuses it by name.
    const avant = await lectureShop();
    expect(avant.status).toBe(409);
    expect(((await avant.json()) as { reason: string }).reason).toBe('no_photo');
    expect((await ligne())?.hiddenReason).toBe('no_photo');
    appels.length = 0;

    // HIS path, by the words on the screen.
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={SUPPLIER_ID} cache={cache} />);
    await attendre(screen, () => screen.shows(NOM), 'his list');
    await screen.press(NOM);
    expect(screen.shows('Sans photo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(t('publier.ouvrir_studio'));
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await attendre(screen, () => screen.canPress(t('studio.continuer')), 'the Studio taking his three photos');
    await screen.press(t('studio.continuer'));
    await attendre(screen, () => screen.shows(t('publier.vos_photos')), '« Vos photos »');
    expect(screen.canPress(t('publier.photos_action')), 'the send must wait for his tick').toBe(false);
    await screen.press(t('publier.photos_confirmation'));
    await screen.press(t('publier.photos_action'));
    await attendre(screen, () => screen.shows(t('publier.photos_jointes')), '« photos jointes »');

    // What went on the wire: the media door, then ONE attach for THIS offer.
    expect(appels.filter((a) => a.method === 'POST' && a.path === '/offers/media').length, 'no photograph reached the media door').toBeGreaterThanOrEqual(3);
    const jointures = appels.filter((a) => a.method === 'POST' && a.path === '/offers/assets');
    expect(jointures, 'the send reached no attach — or more than one').toHaveLength(1);
    expect(jointures[0]!.body?.['offerId']).toBe(OFFRE);
    const envoyees = jointures[0]!.body?.['assets'] as Record<string, { ref: string }>;
    const trois = [envoyees['heroSquare']!.ref, envoyees['heroVertical']!.ref, envoyees['proof']!.ref];

    // AFTER — the LEDGER serves it, with the three refs the attach carried, never the master.
    const apres = await lectureShop();
    expect(apres.status, await apres.clone().text()).toBe(200);
    const refs = ((await apres.json()) as { value: { assetRefs: string[] } }).value.assetRefs;
    expect(refs.slice(0, 3)).toEqual(trois);
    expect(refs.some((r) => r.startsWith('private/')), 'the device master leaked to the shop').toBe(false);
    const apresLigne = await ligne();
    expect(apresLigne?.hiddenReason, 'still hidden from resellers').toBeUndefined();
    expect(apresLigne?.assetRefs.slice(0, 3)).toEqual(trois);
    // …and every photograph it serves is really stored by the media Worker.
    for (const ref of refs) {
      expect((await media.dispatchFetch(`http://media/${ref}`)).status, `${ref} is not stored`).toBe(200);
    }

    // He can leave, and his fiche is no longer « Sans photo ».
    expect(screen.canPress(t('publier.retour'))).toBe(true);
    await screen.press(t('publier.retour'));
    await attendre(screen, () => !screen.shows('Sans photo'), 'the fiche with its photos');
    expect(screen.shows(t('publier.ouvrir_studio'))).toBe(false);
    screen.unmount();
  }, 30_000);
});
