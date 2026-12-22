import React, { useCallback, useRef, useState } from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerPermissionCamera } from './doubles/expo-camera';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { useCouche } from '../src/ui/retour-web';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import { S26StudioReal, type CaptureSet } from '../src/v2/studio-real';
import { ETAPE, initialState, reduce, type A, type S } from '../src/v2/machine';
import { resolveMediaService } from '../src/supply/media';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ PHOTO-PORTE-2 — the upload key leaves both pages ═══
 *
 * Neither page carries the photo service's upload key any more. The supplier's
 * readiness photo goes to the order service's `/fulfillment/media` on HIS
 * code, the founder's product photos to `/offers/media…` on the operator key
 * he typed on this device — read at the moment of each upload. The order
 * service carries the bytes on to the photo service and answers what it
 * answered; a refused key or code is a 401, a photo service out of reach a 502.
 *
 * Walked on the real screens: only `fetch`, the browser storage, the photo
 * sheet, the image library and the file reader are stood in. The door answers
 * are the shapes the order service keeps (the coordinator's board, written for
 * the service lane); the real-service seam is driven at integration.
 */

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
const T = '2026-12-21T08:00:00.000Z';
const ref = (n: number): string => `media/0f8fad5b-d9cb-469f-a165-${String(n).padStart(12, '0')}`;
const photoRepondue = (n: number) => ({ ref: ref(n), contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length, thumbToken: `jeton-${n}` });

beforeEach(() => {
  wiredEnv();
  // A build that still holds the old upload key must not send it: set on purpose.
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = 'ancienne-cle-envoi-photos';
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
  armerLectureDataUri();
});

afterEach(() => {
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  armerPermissionCamera(null);
  delete process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

/* ─────────────────────────── the supplier's page ─────────────────────────── */

const CODE = 'FOURN-PORTE-2';
const CODE_SLOT = 'boutik.fournisseur.code';

/** His book, as the order service answers it; `photo` is the new door's answer. */
function livreFournisseur(photo: (headers: Record<string, string>, n: number) => { status: number; json: Record<string, unknown> }): Route[] {
  const commande = { orderId: 'ord-p2', productName: 'Bazin', productVersionId: 'pv-bazin', fulfillment: { acceptedAt: T } as { acceptedAt: string; readyAt?: string } };
  let envois = 0;
  return [
    (path) =>
      path === '/fulfillment/mine'
        ? { status: 200, json: { ok: true, orders: [{ ...commande, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000, fulfillment: { ...commande.fulfillment } }] } }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path) => (path === '/fulfillment/ready/challenge' ? { status: 200, json: { ok: true, challenge: 'srch-00000000-0000-4000-8000-000000000001', expiresAt: '2026-12-21T08:10:00.000Z' } } : null),
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/media') return null;
      envois += 1;
      return photo(headers, envois);
    },
    (path) => {
      if (path !== '/fulfillment/ready') return null;
      commande.fulfillment.readyAt = '2026-12-21T08:02:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: commande.fulfillment.readyAt } };
    },
  ];
}

/** The order service's photo door for suppliers: his code, or its one 401. */
const porteFournisseur = (headers: Record<string, string>, n: number) =>
  headers['authorization'] === `Bearer ${CODE}`
    ? { status: 201, json: photoRepondue(n) }
    : { status: 401, json: { ok: false, reason: 'unauthorized' } };

async function choisirEtEnvoyer(screen: Screen): Promise<void> {
  await screen.press('Commandes');
  await screen.press('Choisir la photo du colis');
  await screen.press(t('fournisseur.pret_envoyer'));
  await screen.settle();
}

describe('the supplier page sends its photo through the order service, on his own code', () => {
  beforeEach(() => {
    armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
  });

  it('« Envoyer la preuve »: the photo goes to /fulfillment/media with HIS code — no upload key rides — and the card says « Prêt, preuve reçue »', async () => {
    storage({ [CODE_SLOT]: CODE });
    const w = wire(livreFournisseur(porteFournisseur));
    const screen = await mountEcran(<FournisseurApp />);
    await choisirEtEnvoyer(screen);

    const envoi = w.calls.find((c) => c.path === '/fulfillment/media');
    expect(envoi, `the photo never left. Calls: ${JSON.stringify(w.calls.map((c) => c.path))}`).toBeDefined();
    expect(envoi!.method).toBe('POST');
    expect(envoi!.headers['authorization']).toBe(`Bearer ${CODE}`);
    expect(envoi!.headers['x-write-key'], 'the photo service key must never ride the page again').toBeUndefined();
    expect(w.calls.some((c) => c.path === '/media'), 'nothing goes to the photo service directly').toBe(false);
    const pret = w.calls.find((c) => c.path === '/fulfillment/ready');
    expect((pret?.body?.['photoRef'] as { ref?: string } | undefined)?.ref, '« prêt » names the photo the door answered').toBe(ref(1));
    expect(screen.shows('Prêt, preuve reçue'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('his code refused at the photo door (401): the page takes him to its refused-code road, and from there to his code door', async () => {
    storage({ [CODE_SLOT]: CODE });
    const w = wire(livreFournisseur(() => ({ status: 401, json: { ok: false, reason: 'unauthorized' } })));
    const screen = await mountEcran(<FournisseurApp />);
    await choisirEtEnvoyer(screen);

    expect(w.calls.some((c) => c.path === '/fulfillment/media'), 'the photo was never offered to the door').toBe(true);
    expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('fournisseur.pret_photo_echec')), 'a refused code is not « the photo could not leave »').toBe(false);
    expect(w.calls.some((c) => c.path === '/fulfillment/ready'), 'no « prêt » without a photo').toBe(false);
    await screen.press(t('fournisseur.code_ressaisir'));
    expect(screen.shows(t('fournisseur.porte_titre')), 'his code door').toBe(true);
    screen.unmount();
  });

  it('the photo service out of reach (502): « La photo n’a pas pu partir. Réessayez. », the photo stays in his hand, and the next tap sends it', async () => {
    storage({ [CODE_SLOT]: CODE });
    const w = wire(livreFournisseur((headers, n) => (n === 1 ? { status: 502, json: { error: 'media_indisponible' } } : porteFournisseur(headers, n))));
    const screen = await mountEcran(<FournisseurApp />);
    await choisirEtEnvoyer(screen);

    expect(screen.shows(t('fournisseur.pret_photo_echec')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.pret_envoyer')), 'the photo is kept for the retry').toBe(true);
    await screen.press(t('fournisseur.pret_envoyer'));
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/fulfillment/media')).toHaveLength(2);
    expect(screen.shows('Prêt, preuve reçue'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a parcel of two: ONE photo through /fulfillment/media on his code; refused there → the refused-code road, no « prêt » sent', async () => {
    storage({ [CODE_SLOT]: CODE });
    const colis = { packageId: 'col-2', orderIds: ['ord-a', 'ord-b'] };
    const routes: Route[] = [
      (path) =>
        path === '/fulfillment/mine'
          ? {
              status: 200,
              json: {
                ok: true,
                orders: colis.orderIds.map((orderId) => ({
                  orderId, productName: orderId, productVersionId: `pv-${orderId}`, offerVersion: 'ov-1',
                  paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000, colis, fulfillment: { acceptedAt: T },
                })),
              },
            }
          : null,
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
      (path) => (path === '/fulfillment/ready/challenge' ? { status: 200, json: { ok: true, challenge: 'srch-00000000-0000-4000-8000-000000000002', expiresAt: '2026-12-21T08:10:00.000Z' } } : null),
      (path) => (path === '/fulfillment/media' ? { status: 401, json: { ok: false, reason: 'unauthorized' } } : null),
    ];
    const w = wire(routes);
    const screen = await mountEcran(<FournisseurApp />);
    await choisirEtEnvoyer(screen);

    const envois = w.calls.filter((c) => c.path === '/fulfillment/media');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.headers['authorization']).toBe(`Bearer ${CODE}`);
    expect(envois[0]!.headers['x-write-key']).toBeUndefined();
    expect(w.calls.some((c) => c.path === '/fulfillment/ready')).toBe(false);
    expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ─────────────────────────── the founder's console ─────────────────────────── */

const OPS = 'cle-ops-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const MOI = 'supplier-founder-001';

/** The order book on his key: create and attach, as the offer book decides them. */
function livreOffres(): { route: Route; produits: () => number } {
  const entrees = new Map<string, string>();
  const route: Route = (path, body, _s, headers) => {
    if (path !== '/offers' && path !== '/offers/assets') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    if (body === null) return null;
    const offerId = String(body['offerId']);
    if (path === '/offers') {
      if (entrees.has(offerId)) return { status: 200, json: { status: 'idempotent', entry: {} } };
      entrees.set(offerId, String(body['commandId']));
      return { status: 200, json: { status: 'created', entry: body['assets'] !== undefined ? { assets: body['assets'] } : {}, preview: { sellerNetFcfa: 11_000, sellerPlatformFeeFcfa: 0 } } };
    }
    return { status: 200, json: { status: 'attached', entry: { assets: body['assets'] } } };
  };
  return { route, produits: () => entrees.size };
}

/** The order service's photo doors for the founder: his operator key or 401. */
function portesPhotos(): Route {
  let n = 0;
  return (path, _b, search, headers) => {
    if (path !== '/offers/media' && path !== '/offers/media/thumb' && path !== '/offers/media/video') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    if (path === '/offers/media/thumb') return { status: 201, json: { status: 'stored', for: String(search.get('for')), byteLength: JPEG.length } };
    n += 1;
    return { status: 201, json: photoRepondue(n) };
  };
}

const roster: Route = (path, _b, _s, headers) =>
  path === '/fulfillment/supplier-codes'
    ? headers['authorization'] === `Bearer ${OPS}`
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : { status: 401, json: { error: 'unauthorized' } }
    : null;

/** AppV2's routing for the listing views, in miniature, over the REAL reduce. */
function Coquille() {
  const [st, setSt] = useState<S>(() => {
    const s = reduce(reduce(initialState(), { t: 'BOOT_DONE' }).s, { t: 'OPEN_WIZ' }).s;
    return { ...s, wiz: { ...s.wiz, step: ETAPE.medias, name: 'Sac en raphia', code: 'SAC-RAPH-01', B: 12_000, C: 1_000, stock: 3 } };
  });
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: true, suffixBytes: null, pourFournisseur: '', video: null, roles: null });
  const v = st.view;
  useCouche(v === null ? null : v.s === 'add' ? `add:${st.wiz.step}` : 'studio', () => d({ t: 'BACK' }));
  if (st.view?.s === 'studio') return <S26StudioReal d={d} onApproved={(set) => { captures.current = set; }} />;
  if (st.view?.s === 'add') return <SListerReal st={st} d={d} captures={captures} session={session} />;
  return null;
}

const PHOTO_URI = `data:image/jpeg;base64,${bytesToBase64(JPEG)}`;
const PUBLIER = "Publier — c'est gratuit";
const CONFIRMATION = 'Aucun prix, aucun numéro, aucune enseigne sur les photos';

async function publierAvecPhotos(screen: Screen): Promise<void> {
  armerSelecteur(Array.from({ length: 3 }, (_, i) => ({ uri: PHOTO_URI, mimeType: 'image/jpeg', fileName: `photo-${i + 1}.jpg` })));
  await screen.press('Ouvrir Boutik+ Studio');
  await screen.press(t('studio.depuis_telephone'));
  await screen.settle();
  await screen.press(t('studio.continuer'));
  await screen.settle();
  await screen.press('Continuer');
  await screen.press(CONFIRMATION);
  await screen.press(PUBLIER);
  await screen.settle();
}

const envoisPhotos = (w: Wire) => w.calls.filter((c) => c.path === '/offers/media');

describe('the founder\'s photos go through the order service, on the operator key he typed', () => {
  beforeEach(() => {
    armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
    armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
  });

  it('« Publier » with photos: every photo goes to /offers/media on HIS key, each vignette to /offers/media/thumb with its token, no upload key anywhere', async () => {
    storage({ [OPS_SLOT]: OPS });
    const book = livreOffres();
    const w = wire([roster, book.route, portesPhotos()]);
    const screen = await mountEcran(<Coquille />);
    await publierAvecPhotos(screen);

    const photos = envoisPhotos(w);
    expect(photos.length, `no photo left. Calls: ${JSON.stringify(w.calls.map((c) => c.path))}`).toBeGreaterThanOrEqual(3);
    for (const c of photos) {
      expect(c.method).toBe('POST');
      expect(c.headers['authorization']).toBe(`Bearer ${OPS}`);
    }
    const vignettes = w.calls.filter((c) => c.path === '/offers/media/thumb');
    expect(vignettes.length, 'each photo gets its vignette').toBe(photos.length);
    expect(vignettes.every((c) => c.headers['authorization'] === `Bearer ${OPS}` && /^jeton-\d+$/.test(c.headers['x-thumb-token'] ?? ''))).toBe(true);
    expect(w.calls.some((c) => c.headers['x-write-key'] !== undefined), 'the upload key rode a call').toBe(false);
    expect(w.calls.some((c) => c.path === '/media' || c.path === '/media/thumb'), 'nothing goes to the photo service directly').toBe(false);
    const cree = w.calls.find((c) => c.path === '/offers' && c.method === 'POST');
    expect(cree?.body?.['assets'], 'the product carries the photos the door named').toBeDefined();
    expect(screen.shows("C'est enregistré. Retrouvez-le dans Catalogue : vous y verrez s'il est en vente."), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a refused key: the photos and the product are refused (401) → the key road on the pane; the right key sends the SAME photos again, on the key read at that moment', async () => {
    const store = storage({ [OPS_SLOT]: 'une-ancienne-cle' });
    const book = livreOffres();
    const w = wire([roster, book.route, portesPhotos()]);
    const screen = await mountEcran(<Coquille />);
    await publierAvecPhotos(screen);

    expect(envoisPhotos(w).length, 'the photos were offered to the door').toBeGreaterThan(0);
    expect(envoisPhotos(w).every((c) => c.headers['authorization'] === 'Bearer une-ancienne-cle')).toBe(true);
    expect(screen.shows(t('publier.cle_refusee')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(book.produits(), 'nothing is published on a refused key').toBe(0);

    // CLE-SECRETE-1 — the box he types his key into keeps it exactly as typed,
    // and the browser never offers it back: props the app hands it, no looks.
    const boite = screen.tree.root.findAll(
      (n) => (n.type as unknown) === 'TextInput' && n.props['accessibilityLabel'] === t('operations.cle_libelle'),
    );
    expect(boite, 'no key box on the pane').toHaveLength(1);
    expect(boite[0]!.props).toMatchObject({ autoCapitalize: 'none', autoCorrect: false, spellCheck: false, autoComplete: 'off' });

    const avant = w.calls.length;
    await screen.type(OPS, t('operations.cle_libelle'));
    await screen.press(t('publier.cle_enregistrer_publier'));
    await screen.settle();
    const apres = w.calls.slice(avant).filter((c) => c.path === '/offers/media');
    expect(apres.length, 'the photos go again').toBeGreaterThan(0);
    expect(apres.every((c) => c.headers['authorization'] === `Bearer ${OPS}`), 'the key he just typed, read at the upload').toBe(true);
    expect(store.get(OPS_SLOT)).toBe(OPS);
    expect(book.produits()).toBe(1);
    expect(screen.shows("C'est enregistré. Retrouvez-le dans Catalogue : vous y verrez s'il est en vente."), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('no key on this device: the wizard says a key is needed first, and no photo starts', async () => {
    storage({});
    const w = wire([roster, livreOffres().route, portesPhotos()]);
    const screen = await mountEcran(<Coquille />);
    // The key is asked for before anything can start, as for the product itself.
    expect(screen.shows(t('publier.sans_cle')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.some((c) => c.path.startsWith('/offers')), 'nothing leaves without a key').toBe(false);
    screen.unmount();
  });
});

/* ─────────────────────────── the console's photo port ─────────────────────────── */

describe('the console\'s photo port: the key read at each upload, the door\'s answers typed', () => {
  const okPhoto = (n: number): Route => (path) => (path === '/offers/media' ? { status: 201, json: photoRepondue(n) } : null);

  it('the key is read at the moment of each upload: a key changed between two photos is the one the second carries', async () => {
    const store = storage({ [OPS_SLOT]: 'cle-1' });
    const w = wire([okPhoto(1)]);
    const port = resolveMediaService();
    expect(port, 'the port exists with the two bases and no upload key').not.toBeNull();
    expect((await port!.uploadImage(JPEG)).ok).toBe(true);
    store.set(OPS_SLOT, 'cle-2');
    expect((await port!.uploadImage(JPEG)).ok).toBe(true);
    expect(w.calls.map((c) => c.headers['authorization'])).toEqual(['Bearer cle-1', 'Bearer cle-2']);
    expect(w.calls.map((c) => c.path)).toEqual(['/offers/media', '/offers/media']);
  });

  it('no key stored: no upload starts', async () => {
    storage({});
    const w = wire([okPhoto(1)]);
    const res = await resolveMediaService()!.uploadImage(JPEG);
    expect(res.ok).toBe(false);
    expect(w.calls, 'nothing left the device').toHaveLength(0);
  });

  it('a refused key (401) is the wire\'s typed refusal, read as the publish flow reads it; the photo service out of reach (502) is a failure like the network\'s', async () => {
    storage({ [OPS_SLOT]: OPS });
    wire([(path) => (path === '/offers/media' ? { status: 401, json: { error: 'unauthorized' } } : null)]);
    const refuse = await resolveMediaService()!.uploadImage(JPEG);
    expect(refuse).toMatchObject({ ok: false, cause: 'http' });
    expect(refuse.ok ? '' : refuse.reason).toMatch(/^HTTP 401\b/);

    wire([(path) => (path === '/offers/media' ? { status: 502, json: { error: 'media_indisponible' } } : null)]);
    expect(await resolveMediaService()!.uploadImage(JPEG)).toMatchObject({ ok: false, cause: 'network' });
  });

  it('the clip and the vignette take their own doors on the same key; the delete stays on the photo service with the photo key', async () => {
    storage({ [OPS_SLOT]: OPS, 'boutik.photos.cle': 'cle-photos' });
    const w = wire([
      (path) => (path === '/offers/media/video' ? { status: 201, json: { ref: ref(9), contentType: 'video/mp4', durationSeconds: 4.2 } } : null),
      (path, _b, search) => (path === '/offers/media/thumb' ? { status: 201, json: { status: 'stored', for: String(search.get('for')), byteLength: 10 } } : null),
      (path, body) => (path === '/media/revoke' ? { status: 200, json: { status: 'revoked', ref: String(body?.['ref']) } } : null),
    ]);
    const port = resolveMediaService()!;
    expect((await port.uploadVideo(new Uint8Array([1, 2, 3]))).ok).toBe(true);
    expect((await port.uploadThumb(ref(1), 'jeton-1', JPEG)).ok).toBe(true);
    expect((await port.revokeImage(ref(1))).ok).toBe(true);
    const [video, vignette, retrait] = w.calls;
    expect(video).toMatchObject({ path: '/offers/media/video', method: 'POST' });
    expect(video!.headers['authorization']).toBe(`Bearer ${OPS}`);
    expect(vignette!.path).toBe('/offers/media/thumb');
    expect(vignette!.headers).toMatchObject({ authorization: `Bearer ${OPS}`, 'x-thumb-token': 'jeton-1' });
    expect(retrait!.path).toBe('/media/revoke');
    expect(retrait!.headers['x-write-key'], 'the delete keeps the photo key he typed').toBe('cle-photos');
    expect(retrait!.headers['authorization']).toBeUndefined();
  });

  it('nothing under src reads the old upload key', () => {
    const lus: string[] = [];
    const parcourir = (dir: string): void => {
      for (const nom of readdirSync(dir)) {
        const p = join(dir, nom);
        if (statSync(p).isDirectory()) parcourir(p);
        else if (/\.(ts|tsx)$/.test(nom) && readFileSync(p, 'utf8').includes('EXPO_PUBLIC_MEDIA_WRITE_KEY')) lus.push(p);
      }
    };
    parcourir(join(import.meta.dirname, '..', 'src'));
    expect(lus).toEqual([]);
  });
});
