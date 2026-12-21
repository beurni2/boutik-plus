import React, { useCallback, useRef, useState } from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { avecLigneDAvant } from './admettre';
import { miniflareDuDepot } from './bundle-voisin';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import { S26StudioReal, type CaptureSet } from '../src/v2/studio-real';
import { initialState, reduce, type A, type S } from '../src/v2/machine';
import { resolveOperationsService } from '../src/operations/service';
import { SUPPLIER_ID } from '../src/supply/service';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ THE SEAM — « PUBLIER » WHEN THE ANSWER IS LOST ON THE WAY BACK ═══
 *
 * On a weak network the product service can do the work and the answer never
 * reach the phone. The founder sees « Réessayer » and presses it, or goes back,
 * changes the photographs and presses « Publier » again. Two things must hold:
 *
 *   · the same product is never put on sale twice — its identity outlives a
 *     trip to the Studio, exactly as it outlives a « Réessayer »;
 *   · no photograph is left readable that no product shows — every photograph
 *     the media Worker holds is one a live product points to.
 *
 * The wizard's real wrapper and the real Studio, hosted as AppV2 hosts them;
 * every call goes to the BUILT offer and media Workers in miniflare. The first
 * create is DELIVERED to the offer Worker and its answer dropped — the work is
 * done, the phone hears nothing. The outcome is asked of the offer Worker's
 * inventory and of the media Worker's bucket, never of the screen.
 *
 * Only native boundaries are doubled. No app code is stubbed.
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

const OPS = 'seam-ops-secret-reponse-perdue-k';
const OPS_SLOT = 'boutik.operateur.cle';
const PHOTOS_SLOT = 'boutik.photos.cle';
const RESTANTES = 'boutik.photos.restantes';
const MEDIA_WRITE = 'seam-media-write-reponse-perdue';
const REVOKE = 'seam-media-revoke-reponse-perdue';

/** A baseline JPEG the strip accepts and the media Worker stores (256 × 256). */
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

let offre!: Porte;
let media!: Porte;
const dirs: string[] = [];
const previous = globalThis.fetch;
const appels: { method: string; path: string }[] = [];
let appareil = new Map<string, string>();
/** Set by a walk: the next create reaches the Worker and its answer is lost. */
const perte = { armee: false, faite: 0 };

beforeAll(async () => {
  for (const b of [OFFER_BUNDLE, MEDIA_BUNDLE]) if (!existsSync(b)) throw new Error(`no bundle at ${b} — pretest builds it`);
  const d1 = mkdtempSync(join(tmpdir(), 'reponse-perdue-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'reponse-perdue-media-'));
  dirs.push(d1, d2);
  offre = await avecLigneDAvant(() => new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat('offer-service'),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d1,
    bindings: { FULFILLMENT_OPS_SECRET: OPS },
  }), d1, 'http://offer', OPS, SUPPLIER_ID);
  media = new Miniflare({
    modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
    compatibilityDate: compat('media-service'),
    r2Buckets: { BUCKET: 'reponse-perdue-bucket' },
    r2Persist: d2,
    bindings: { MEDIA_WRITE_SECRET: MEDIA_WRITE, MEDIA_REVOKE_SECRET: REVOKE },
  });
}, 60_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await offre?.dispose();
  await media?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv();
  appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: REVOKE });
  appels.length = 0;
  perte.armee = false;
  perte.faite = 0;
  // NOT A FAKE: every call is ROUTED to the real Worker its host names.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    appels.push({ method: init?.method ?? 'GET', path: u.pathname });
    if (u.host === 'media.test') return media.dispatchFetch(`http://media${u.pathname}${u.search}`, init as never);
    if (u.host === 'offer.test') {
      const res = await offre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
      if (perte.armee && init?.method === 'POST' && u.pathname === '/offers') {
        perte.armee = false;
        perte.faite += 1;
        await res.text(); // the Worker did the work; the phone never hears it
        throw new TypeError('Failed to fetch');
      }
      return res;
    }
    throw new Error(`the listing called a host it has no business calling: ${u.host}`);
  }) as unknown as typeof globalThis.fetch;
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
  armerLectureDataUri();
  armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
});

afterEach(() => {
  globalThis.fetch = previous;
  armerManipulateur(null);
  desarmerLecture();
  desarmerSelecteur();
  armerPermissionCamera(null);
});

/* ─────────────────────── the shell in miniature ─────────────────────── */

const etat: { st: S | null } = { st: null };

function Coquille() {
  const [st, setSt] = useState<S>(() => reduce(reduce(initialState(), { t: 'BOOT_DONE' }).s, { t: 'OPEN_WIZ' }).s);
  etat.st = st;
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: false, suffixBytes: null, pourFournisseur: '', video: null, roles: null });
  if (st.view?.s === 'studio') return <S26StudioReal d={d} onApproved={(set) => { captures.current = set; }} />;
  if (st.view?.s === 'add') return <SListerReal st={st} d={d} captures={captures} session={session} />;
  return null;
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function pressRetour(screen: Screen): Promise<void> {
  const back = screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['accessibilityLabel'] === 'Retour')[0];
  if (back === undefined) throw new Error('no control labelled « Retour »');
  const onPress = back.props['onPress'] as (() => void) | undefined;
  if (typeof onPress !== 'function') throw new Error('« Retour » is on screen but has NO onPress');
  await act(async () => { onPress(); });
  await screen.settle();
}

const PUBLIER = "Publier — c'est gratuit";
const CONFIRMATION = t('publier.photos_confirmation');

async function photographier(screen: Screen): Promise<void> {
  armerSelecteur(choix(3));
  await screen.press(t('studio.depuis_telephone'));
  await attendre(screen, () => screen.canPress(t('studio.continuer')), 'the Studio taking his three photos');
  await screen.press(t('studio.continuer'));
  await attendre(screen, () => etat.st?.view?.s === 'add', 'the Studio handing his photos back');
}

/** His path to the final check, by the words on the screen. */
async function jusquAuControle(screen: Screen, nom: string): Promise<void> {
  // « Informations » opens on the first rayon's first category; he types his name
  await screen.type(nom, t('publier.champ_nom'));
  await screen.press('Continuer');
  await screen.type('12000', t('publier.champ_prix'));
  await screen.type('1000', t('publier.ligne_commission'));
  await screen.type('3', t('publier.ligne_stock')); // AUDIT A1 (F-09): the quantity opens empty
  await attendre(screen, () => screen.canPress('Continuer'), '« Continuer » after his figures');
  await screen.press('Continuer');
  await screen.press(t('publier.ouvrir_studio'));
  await photographier(screen);
  await screen.press('Continuer');
}

/** THE LEDGER: what the offer Worker itself holds. */
async function inventaire(): Promise<{ name: string; assetRefs: string[] }[]> {
  const res = await offre.dispatchFetch('http://offer/offers/inventaire', { headers: { Authorization: `Bearer ${OPS}` } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: { name: string; assetRefs: string[] }[] }).items;
}

type Seau = { list(o?: unknown): Promise<{ objects: { key: string; httpMetadata?: { contentType?: string } }[] }> };
/** THE BUCKET: every photograph anyone can read, that no live product shows and this device does not mean to destroy. */
async function photosLisibles(): Promise<string[]> {
  const seau = await (media as unknown as { getR2Bucket(n: string): Promise<Seau> }).getR2Bucket('BUCKET');
  const { objects } = await seau.list({ include: ['httpMetadata'] });
  return objects
    .filter((o) => /^media\/[^~/]+$/.test(o.key) && (o.httpMetadata?.contentType ?? '').startsWith('image/'))
    .map((o) => o.key);
}
/** Only the photographs this walk stored (`avant` = what the bucket held before it). */
async function photosSansProduit(avant: readonly string[]): Promise<string[]> {
  const montrees = new Set((await inventaire()).flatMap((r) => r.assetRefs));
  const aDetruire = new Set<string>(JSON.parse(appareil.get(RESTANTES) ?? '[]') as string[]);
  return (await photosLisibles()).filter((k) => !avant.includes(k) && !montrees.has(k) && !aDetruire.has(k));
}

describe('a lost answer to « Publier » — one product, and no photograph left behind', () => {
  // PHOTO-PORTE-2 — waits for the order service's photo door in this seam: the console's photos now go there, on his operator key.
  it.todo('the answer is lost, he presses « Réessayer »: one product on sale, and every photograph stored is one it shows', async () => {
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    const nom = 'Sac tressé, réponse perdue';
    const avant = await photosLisibles();
    const screen = await mountEcran(<Coquille />);
    await jusquAuControle(screen, nom);
    await screen.press(CONFIRMATION);
    perte.armee = true;
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.canPress(t('publier.reessayer')), '« Réessayer » after the lost answer');
    expect(perte.faite, 'the create reached the Worker and its answer was lost').toBe(1);
    const envois = (): number => appels.filter((a) => a.method === 'POST' && a.path === '/offers/media').length;
    const envoisAvant = envois();

    await screen.press(t('publier.reessayer'));
    await attendre(screen, () => screen.shows(t('publier.publie')) || screen.shows(t('publier.deja_enregistre')), 'the product said published');

    expect(envois(), 'the same photographs went up a second time: only what failed goes again').toBe(envoisAvant);
    expect((await inventaire()).filter((r) => r.name === nom), 'ASK THE LEDGER: one product').toHaveLength(1);
    expect(await photosSansProduit(avant), 'ASK THE BUCKET: photographs anyone can read that no product shows').toEqual([]);
    screen.unmount();
  }, 60_000);

  // PHOTO-PORTE-2 — waits for the order service's photo door in this seam: the console's photos now go there, on his operator key.
  it.todo('the answer is lost, he goes back, changes the photographs and publishes again: still ONE product, and no photograph left behind', async () => {
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    const nom = 'Pagne tissé, photos changées';
    const avant = await photosLisibles();
    const screen = await mountEcran(<Coquille />);
    await jusquAuControle(screen, nom);
    await screen.press(CONFIRMATION);
    perte.armee = true;
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.canPress(t('publier.reessayer')), '« Réessayer » after the lost answer');

    // Back to his form, back one step to the photographs, and a trip to the Studio.
    await pressRetour(screen);
    await pressRetour(screen);
    await attendre(screen, () => screen.canPress(t('publier.photos_changer')), '« Changer les photos »');
    await screen.press(t('publier.photos_changer'));
    await attendre(screen, () => etat.st?.view?.s === 'studio', 'the Studio');
    await photographier(screen);
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')) || screen.shows(t('publier.deja_enregistre')), 'the product said published');

    expect((await inventaire()).filter((r) => r.name === nom), 'ASK THE LEDGER: the same product is on sale twice').toHaveLength(1);
    expect(await photosSansProduit(avant), 'ASK THE BUCKET: photographs anyone can read that no product shows').toEqual([]);
    screen.unmount();
  }, 60_000);
});
