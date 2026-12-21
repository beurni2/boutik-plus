import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { SProduitsReal } from '../src/v2/produits-real';
import { SOffreFiche } from '../src/v2/screens1';
import { initialState } from '../src/v2/machine';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — a product with no photo gets its photos from his fiche ═══
 *
 * « Pas de photo, pas en vente » (founder ruling): the console says a product
 * with no photo comes back on sale once a photo is added, so the fiche must
 * let him add one — Studio, « Vos photos » with the role chips, his tick,
 * « Envoyer les photos » — and the product must come back with its photos.
 *
 * Only native boundaries are doubled (camera, picker, image library, file
 * read) and only `fetch` and storage are faked. The fake book answers the way
 * offer-core decides (attach one-shot, idempotent on its command id), and the
 * inventory row after an attach carries the refs and no hidden reason — what
 * `services/offer-service/test/sans-photo.e2e.test.ts` proves on real workerd.
 * Appearance is NOT claimed here.
 */

const OPS_KEY = 'cle-ops';
const OPS_SLOT = 'boutik.operateur.cle';
const MOI = 'supplier-founder-001';

/** A minimal baseline JPEG the app's REAL strip and EXIF check accept (the lister walk's own). */
const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);
const PHOTO_URI = `data:image/jpeg;base64,${bytesToBase64(JPEG)}`;
const choix = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ uri: PHOTO_URI, mimeType: 'image/jpeg', fileName: `photo-${i + 1}.jpg` }));

const rangee = (offerId: string, name: string, over: Record<string, unknown> = {}) => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: [] as string[],
  supplierId: MOI,
  ...over,
});

interface Livre {
  readonly route: Route;
  /** The assets the book holds per offer — what the attach really wrote. */
  readonly photos: Map<string, Record<string, unknown>>;
  /** Every attach command id the book saw, in order. */
  readonly attaches: string[];
}

/** The offer book: the inventory, and the attach as offer-core decides it. */
function livre(): Livre {
  const photos = new Map<string, Record<string, unknown>>();
  const attachIds = new Map<string, string>();
  const attaches: string[] = [];
  const refsDe = (a: Record<string, unknown>): string[] => {
    const role = (k: string) => String((a[k] as { ref: string }).ref);
    const details = (a['detail'] as { ref: string }[] | undefined) ?? [];
    return [role('heroSquare'), role('heroVertical'), role('proof'), ...details.map((d) => d.ref)];
  };
  const rows = () => [
    rangee('vivant', 'Bazin riche', { assetRefs: ['media/h1', 'media/hv1', 'media/p1'] }),
    photos.has('sans')
      ? rangee('sans', 'Pagne sans photo', { assetRefs: refsDe(photos.get('sans')!) })
      : rangee('sans', 'Pagne sans photo', { hiddenReason: 'no_photo' }),
  ];
  const route: Route = (path, body, _s, headers) => {
    if (path === '/offers/inventaire') {
      if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { asOf: '2026-09-17T09:00:00.000Z', items: rows() as never } };
    }
    if (path !== '/offers/assets') return null;
    if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
    if (body === null) return null;
    const offerId = String(body['offerId']);
    const commandId = String(body['commandId']);
    attaches.push(commandId);
    if (!rows().some((r) => r.offerId === offerId)) return { status: 200, json: { status: 'not_found' } };
    if (attachIds.get(offerId) === commandId) return { status: 200, json: { status: 'idempotent', entry: { assets: photos.get(offerId) } } };
    if (photos.has(offerId)) return { status: 200, json: { status: 'refused', reason: 'assets_already_present' } };
    photos.set(offerId, body['assets'] as Record<string, unknown>);
    attachIds.set(offerId, commandId);
    return { status: 200, json: { status: 'attached', entry: { assets: body['assets'] } } };
  };
  return { route, photos, attaches };
}

/** The order service's photo and vignette doors (PHOTO-PORTE-2: on his
 *  operator key, the media service's answers passed on). `rater` = upload
 *  numbers (1-based) answered 503. */
function media(rater: ReadonlySet<number> = new Set()) {
  let n = 0;
  const route: Route = (path, _b, _s, headers) => {
    if (path !== '/offers/media' && path !== '/offers/media/thumb') return null;
    if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
    if (path === '/offers/media/thumb') return { status: 201, json: { status: 'stored', for: 'media/x', byteLength: JPEG.length } };
    n += 1;
    if (rater.has(n)) return { status: 503, json: { error: 'unavailable' } };
    const ref = `media/0f8fad5b-d9cb-469f-a165-${String(n).padStart(12, '0')}`;
    return { status: 201, json: { ref, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length, thumbToken: `jeton-${n}` } };
  };
  return { route, envois: () => n };
}

const autres: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/stock/attente') return null;
    if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
    return { status: 200, json: { enAttente: 0 } };
  },
  (path) =>
    path === '/fulfillment/supplier-codes'
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : null,
];

/** Lose the answer of the next attach — AFTER the book recorded it. */
function perdreReponseAttach(n: { restant: number }): void {
  const vrai = (globalThis as { fetch: (u: string, i?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (u: string, i?: RequestInit): Promise<Response> => {
    const r = await vrai(u, i);
    if (new URL(u, 'http://x').pathname === '/offers/assets' && n.restant > 0) {
      n.restant -= 1;
      throw new TypeError('Network request failed');
    }
    return r;
  };
}

const STUDIO = 'Ouvrir Boutik+ Studio';
const CONFIRMATION = 'Aucun prix, aucun numéro, aucune enseigne sur les photos';
const PAS_DE_PHOTO = 'Pas de photo : les revendeuses ne voient pas cette offre. Elle revient en ligne dès que vous ajoutez une photo.';

const monter = async (): Promise<Screen> => {
  const cache = { current: { rows: null, asOf: null } };
  return mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />);
};

/** From his list to the Studio of the photo-less product. */
async function versStudio(screen: Screen): Promise<void> {
  await screen.press('Pagne sans photo');
  expect(screen.shows('Sans photo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
  expect(screen.canPress(STUDIO), 'the no-photo fiche offers no way to add one').toBe(true);
  await screen.press(STUDIO);
  expect(screen.shows(t('studio.titre')), `the Studio did not open: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Studio: pick `n` photographs through the real funnel, then approve. */
async function photographier(screen: Screen, n: number): Promise<void> {
  armerSelecteur(choix(n));
  await screen.press(t('studio.depuis_telephone'));
  await screen.settle();
  await screen.press(t('studio.continuer'));
  await screen.settle();
}

async function pressRetour(screen: Screen): Promise<void> {
  const back = screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['accessibilityLabel'] === 'Retour')[0];
  if (back === undefined) throw new Error('no control labelled « Retour »');
  const onPress = back.props['onPress'] as (() => void) | undefined;
  if (typeof onPress !== 'function') throw new Error('« Retour » is on screen but has NO onPress');
  await act(async () => {
    onPress();
  });
  await screen.settle();
}

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS_KEY });
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
  armerLectureDataUri();
  armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  armerManipulateur(null);
  desarmerLecture();
  desarmerSelecteur();
  armerPermissionCamera(null);
});

describe('AJOUT-PHOTOS — a product with no photo gets its photos from its fiche, and comes back with them', () => {
  it('fiche → Studio → « Vos photos » → his tick → « Envoyer les photos » → joined, and the fiche shows the photos', async () => {
    const book = livre();
    const w = wire([book.route, media().route, ...autres]);
    const screen = await monter();
    expect(screen.shows(PAS_DE_PHOTO)).toBe(true);
    await versStudio(screen);
    await photographier(screen, 3);

    // the pane: his photos with their roles, his tick, and the send waiting for it
    expect(screen.shows(t('publier.vos_photos')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('publier.role_hero'))).toBe(true);
    expect(screen.shows(CONFIRMATION)).toBe(true);
    expect(screen.shows(t('publier.photos_action'))).toBe(true);
    expect(screen.canPress(t('publier.photos_action')), 'the send must wait for his tick').toBe(false);
    await screen.press(CONFIRMATION);
    expect(screen.canPress(t('publier.photos_action'))).toBe(true);

    const lecturesAvant = w.calls.filter((c) => c.path === '/offers/inventaire').length;
    await screen.press(t('publier.photos_action'));
    await screen.settle();
    expect(screen.shows(t('publier.photos_jointes')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    // the attach really reached the book, for THIS product, with its three roles
    expect(book.attaches).toHaveLength(1);
    const joint = book.photos.get('sans');
    expect(joint, 'the book holds no photos for the product').toBeDefined();
    for (const role of ['heroSquare', 'heroVertical', 'proof']) {
      expect(String((joint![role] as { ref: string }).ref)).toMatch(/^media\//);
    }
    expect(String((joint!['masterRef'] as { ref: string }).ref)).toMatch(/^private\/device\//);
    // and the list was read again
    expect(w.calls.filter((c) => c.path === '/offers/inventaire').length).toBeGreaterThan(lecturesAvant);

    // « Terminer » → the fiche, now with its photos and no Studio button
    await screen.press(t('publier.retour'));
    expect(screen.shows('Sans photo'), `still « Sans photo »: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.shows(PAS_DE_PHOTO)).toBe(false);
    expect(screen.shows(STUDIO)).toBe(false);
    expect(screen.shows('Héro'), `the photos are not on the fiche: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a photo that did not upload: said, and « Envoyer les photos » sends only what is missing, then joins them', async () => {
    const book = livre();
    const m = media(new Set([2])); // the second upload fails once
    wire([book.route, m.route, ...autres]);
    const screen = await monter();
    await versStudio(screen);
    await photographier(screen, 3);
    await screen.press(CONFIRMATION);
    await screen.press(t('publier.photos_action'));
    await screen.settle();
    expect(screen.shows(t('publier.photos_encore')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(book.attaches, 'an incomplete set must never be attached').toHaveLength(0);
    const envoisApresPremier = m.envois();
    expect(screen.canPress(t('publier.photos_action')), 'no way to try again').toBe(true);

    await screen.press(t('publier.photos_action'));
    await screen.settle();
    expect(m.envois() - envoisApresPremier, 'the retry re-sent photos that had already gone').toBe(1);
    expect(screen.shows(t('publier.photos_jointes')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(book.photos.has('sans')).toBe(true);
    screen.unmount();
  });

  it('the answer is lost: said plainly, and the retry is the SAME attach — joined once, never twice', async () => {
    const book = livre();
    wire([book.route, media().route, ...autres]);
    perdreReponseAttach({ restant: 1 });
    const screen = await monter();
    await versStudio(screen);
    await photographier(screen, 3);
    await screen.press(CONFIRMATION);
    await screen.press(t('publier.photos_action'));
    await screen.settle();
    expect(screen.shows(t('publier.photos_echec_reseau')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(book.photos.has('sans'), 'the book did record the first attach').toBe(true);

    await screen.press(t('publier.photos_action'));
    await screen.settle();
    expect(screen.shows(t('publier.photos_jointes')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(book.attaches).toHaveLength(2);
    expect(book.attaches[1], 'the retry carried a new command id — a second attach').toBe(book.attaches[0]);
    screen.unmount();
  });

  it('leaving the Studio brings him back to the fiche, with the button still there', async () => {
    wire([livre().route, media().route, ...autres]);
    const screen = await monter();
    await versStudio(screen);
    await pressRetour(screen);
    expect(screen.shows(PAS_DE_PHOTO), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(STUDIO)).toBe(true);
    screen.unmount();
  });

  it('a product WITH photos has no Studio button; with no upload service wired, neither does the photo-less one', async () => {
    wire([livre().route, media().route, ...autres]);
    const avec = await monter();
    await avec.press('Bazin riche');
    expect(avec.shows(STUDIO)).toBe(false);
    avec.unmount();

    // No media base wired: the photo service is not reachable from this build.
    delete process.env['EXPO_PUBLIC_MEDIA_BASE'];
    const sans = await monter();
    await sans.press('Pagne sans photo');
    expect(sans.shows('Sans photo')).toBe(true);
    expect(sans.shows(STUDIO), 'a button that could only fail').toBe(false);
    sans.unmount();
  });

  it('photographs he HAS that this build cannot show are not missing: no Studio there — a true absence still gets it, and it opens', async () => {
    let ouvert = 0;
    const ouvrir = () => {
      ouvert += 1;
    };
    const indisponible = rangee('loin', 'Sac en raphia', { assetRefs: ['media/h1', 'media/hv1', 'media/p1'] }) as never;
    const loin = await mountEcran(<SOffreFiche row={indisponible} mediaBase={null} onBack={() => {}} onAjouterPhotos={ouvrir} />);
    expect(loin.shows(t('produits.photo_non_configure')), `on screen: ${JSON.stringify(loin.texts())}`).toBe(true);
    expect(loin.shows('Sans photo')).toBe(false);
    expect(loin.shows(STUDIO), 'a second set of photos would be refused by the book').toBe(false);
    loin.unmount();

    const vide = rangee('vide', 'Pagne sans photo', { hiddenReason: 'no_photo' }) as never;
    const absent = await mountEcran(<SOffreFiche row={vide} mediaBase={null} onBack={() => {}} onAjouterPhotos={ouvrir} />);
    expect(absent.shows('Sans photo')).toBe(true);
    expect(absent.canPress(STUDIO), 'a product with no photo has no way to get one').toBe(true);
    await absent.press(STUDIO);
    expect(ouvert, 'the Studio button is wired to nothing').toBe(1);
    absent.unmount();
  });
});
