import React, { useCallback, useRef, useState } from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { admettre, avecLigneDAvant } from './admettre';
import { deuxServices, type DeuxServices } from './deux-services';
import { armerManipulateur, armerManipulateurMesure, journalManipulateur, jpegDeTaille, octetsBornes } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import { S26StudioReal, type CaptureSet } from '../src/v2/studio-real';
import { initialState, reduce, type A, type S } from '../src/v2/machine';
import { resolveOperationsService } from '../src/operations/service';
import { SUPPLIER_ID } from '../src/supply/service';
import { bytesToBase64 } from '../src/studio/normalization';
import { decideVideoChoisie, videoEchecKey } from '../src/supply/video';
import { resolveMediaService } from '../src/supply/media';
import { SOperations } from '../src/operations/screen';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { formatF } from '../src/v2/money';
import { t } from '../src/i18n';

/**
 * ═══ THE SEAM — LISTER-VRAI-1 (AUDIT-B+2 F-15): « PUBLIER » PRESSED FOR REAL ═══
 *
 * Before this, no test mounted the wizard's real wrapper and pressed its
 * primary action against the real product service. Changing ONE prop
 * (`d={dd}` → `d={d}` in `lister-real.tsx`) sent « Publier » to the machine's
 * demo branch — nothing written, a toast saying the product is live — and the
 * whole board stayed green (the audit measured it).
 *
 * This walk closes that. The host is AppV2's own routing for the two listing
 * views in miniature (the REAL `reduce`, the REAL `SListerReal` on view 'add',
 * the REAL `S26StudioReal` on view 'studio', the shell-held captures and
 * listing session exactly as AppV2 holds them). He fills every step by the
 * words on the screen, photographs through the real Studio, ticks his
 * confirmation and presses « Publier ». Every call goes to the BUILT offer and
 * media Workers in miniflare, and the outcome is asked of the LEDGER — the
 * offer Worker's own inventory and the media Worker's own storage — never
 * taken from the screen or the answer the app got.
 *
 * Only native boundaries are doubled (camera permission, picker, image
 * library, file read). No app code is stubbed.
 *
 * ⚠ IT FAILS, NEVER SKIPS, when miniflare or a bundle is missing: `pretest`
 * builds both bundles, and the first test says which one is absent.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const MEDIA_BUNDLE = fileURLToPath(new URL('../../../services/media-service/dist/worker/worker.mjs', import.meta.url));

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

const OPS = 'seam-ops-secret-lister-kkkkkkkkk';
const OPS_SLOT = 'boutik.operateur.cle';
const REVOKE = 'seam-media-revoke-lister-kkkkkkk';

/**
 * A baseline JPEG the app's real strip accepts AND the media Worker stores:
 * 256 × 256 sits inside both of its bounds — a photograph (200…2048) and a
 * vignette (32…320) — because the image-library double hands back the same
 * bytes for both.
 */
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

let deux!: DeuxServices;
let offre!: DeuxServices;
let media!: DeuxServices['media'];
const dirs: string[] = [];
const previous = globalThis.fetch;
/** Every call the app made, in order — what went on the wire, not what it meant to send. */
const appels: { method: string; path: string; body: Record<string, unknown> | null }[] = [];

beforeAll(async () => {
  if (Miniflare === null || !existsSync(OFFER_BUNDLE) || !existsSync(MEDIA_BUNDLE)) return;
  const d1 = mkdtempSync(join(tmpdir(), 'lister-seam-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'lister-seam-media-'));
  dirs.push(d1, d2);
  // The app's own founder id was in the book before numbers were given: his
  // row as the previous release left it, so « mintCode » below re-codes him.
  deux = await avecLigneDAvant(() => deuxServices({
    durableObjectsPersist: d1,
    r2Persist: d2,
    offre: { bindings: { FULFILLMENT_OPS_SECRET: OPS } },
    media: { r2Buckets: { BUCKET: 'lister-seam-bucket' }, bindings: { MEDIA_REVOKE_SECRET: REVOKE } },
  }), d1, 'http://offer', OPS, SUPPLIER_ID);
  offre = deux;
  media = deux.media;
});

afterAll(async () => {
  globalThis.fetch = previous;
  await deux?.dispose();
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
    throw new Error(`the listing called a host it has no business calling: ${u.host}`);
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

/* ─────────────────────── the shell in miniature ─────────────────────── */

const etat: { st: S | null } = { st: null };
/** The clip the shell already holds when the wizard mounts — what AppV2's
 *  session carries after a pick. The pick gesture itself is browser-only
 *  (`pick-video.web.ts`) and is not walked here; under vitest `pickVideo`
 *  resolves to the phone half. */
const semence: { video: ListingSession['video'] } = { video: null };

function Coquille() {
  const [st, setSt] = useState<S>(() => reduce(reduce(initialState(), { t: 'BOOT_DONE' }).s, { t: 'OPEN_WIZ' }).s);
  etat.st = st;
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: false, suffixBytes: null, pourFournisseur: '', video: semence.video, roles: null });
  if (st.view?.s === 'studio') return <S26StudioReal d={d} onApproved={(set) => { captures.current = set; }} />;
  if (st.view?.s === 'add') return <SListerReal st={st} d={d} captures={captures} session={session} />;
  return null;
}

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** The LEDGER: what the offer Worker itself holds, read with his key. */
async function inventaire(): Promise<{ offerId: string; supplierId: string; name: string; assetRefs: string[]; basePrice: number; resellerCommission: number; available: number }[]> {
  const res = await offre.dispatchFetch('http://offer/offers/inventaire', { headers: { Authorization: `Bearer ${OPS}` } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: never[] }).items;
}

const NOM = 'Sac en raphia tressé';
const PUBLIER = "Publier — c'est gratuit";
const CONFIRMATION = t('publier.photos_confirmation');

describe('F-15 — « Publier » on the real wizard reaches the real product service, and the LEDGER holds what he typed', () => {
  it('the seam is RUNNABLE — miniflare resolved and both bundles are built', () => {
    expect(Miniflare, 'miniflare must resolve from services/offer-service').not.toBeNull();
    expect(existsSync(OFFER_BUNDLE), `run pnpm --filter @boutik/offer-service bundle:worker — missing ${OFFER_BUNDLE}`).toBe(true);
    expect(existsSync(MEDIA_BUNDLE), `run pnpm --filter @boutik/media-service bundle:worker — missing ${MEDIA_BUNDLE}`).toBe(true);
  });

  it('every step by its words → Studio → confirm → « Publier »: one POST /offers carrying his name, the offer Worker holds it with its photographs, the media Worker holds each, and no demo toast', async () => {
    // His own access, given back on the real door, so the listing can be for him.
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    appels.length = 0;

    const screen = await mountEcran(<Coquille />);
    // « Informations » opens on the first rayon's first category; he types his name
    await screen.type(NOM, t('publier.champ_nom'));
    await screen.press('Continuer');
    await screen.type('12000', t('publier.champ_prix'));
    await screen.type('1000', t('publier.ligne_commission'));
    await screen.type('3', t('publier.ligne_stock')); // AUDIT A1 (F-09): the quantity opens empty
    await attendre(screen, () => screen.canPress('Continuer'), '« Continuer » after his figures');
    await screen.press('Continuer');

    await screen.press(t('publier.ouvrir_studio'));
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await attendre(screen, () => screen.canPress(t('studio.continuer')), 'the Studio taking his three photos');
    await screen.press(t('studio.continuer'));
    await attendre(screen, () => etat.st?.view?.s === 'add', 'the Studio handing his photos back');
    await screen.press('Continuer');

    expect(screen.canPress(PUBLIER), '« Publier » before he confirmed').toBe(false);
    await screen.press(CONFIRMATION);
    expect(screen.canPress(PUBLIER), 'the primary action is not pressable').toBe(true);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C’est publié »');

    // What went on the wire: ONE create, carrying the name he typed and his figures.
    const creations = appels.filter((a) => a.method === 'POST' && a.path === '/offers');
    expect(creations, '« Publier » sent no create — it reached something else').toHaveLength(1);
    const corps = creations[0]!.body as { product?: { name?: string; supplierId?: string }; draft?: { basePrice?: number; resellerCommission?: number }; available?: number; assets?: unknown };
    expect(corps.product?.name).toBe(NOM);
    expect(corps.product?.supplierId).toBe(SUPPLIER_ID);
    expect(corps.draft?.basePrice).toBe(12_000);
    expect(corps.draft?.resellerCommission).toBe(1_000);
    // AUDIT A1 (F-09): the quantity HE typed — no default he never counted.
    expect(corps.available, 'the quantity he typed').toBe(3);
    expect(corps.assets, 'the create carried no photographs').toBeDefined();

    // The LEDGER, not the screen: the offer Worker holds it, for him, with photographs.
    const ligne = (await inventaire()).find((r) => r.name === NOM);
    expect(ligne, 'the offer Worker holds no such product').toBeDefined();
    expect(ligne!.supplierId).toBe(SUPPLIER_ID);
    expect(ligne!.basePrice).toBe(12_000);
    expect(ligne!.resellerCommission).toBe(1_000);
    expect(ligne!.available, 'the ledger holds the quantity he typed').toBe(3);
    expect(ligne!.assetRefs.length, 'the product went live without its photographs').toBeGreaterThanOrEqual(3);
    // …and every photograph it names is really stored by the media Worker.
    for (const ref of ligne!.assetRefs.filter((r) => !r.startsWith('private/'))) {
      expect((await media.dispatchFetch(`http://media/${ref}`)).status, `${ref} is not stored`).toBe(200);
    }

    // The demo branch never ran: no demo toast, no demo product.
    expect(etat.st?.toasts ?? [], 'a demo toast').toEqual([]);
    expect(Object.keys(etat.st?.products ?? {}).filter((k) => k.startsWith('np')), 'the demo publish ran').toEqual([]);
    expect(screen.texts().join(' ')).not.toMatch(/modération/i);
    screen.unmount();

    // RECOIT-PAR-VENTE-1 — the supplier's own page, on its own code, reads that
    // product back from the same Worker: his price, the commission, what is left.
    if (!code.ok) throw new Error('asserted above');
    storage({ 'boutik.fournisseur.code': code.code });
    appels.length = 0;
    const sien = await mountEcran(<FournisseurApp />);
    await attendre(sien, () => sien.canPress('Produits'), 'his page opening on his code');
    await sien.press('Produits');
    await attendre(sien, () => sien.shows(NOM), 'his product on his own list');
    const textes = sien.texts();
    const prix = textes.indexOf(t('fournisseur.produit_prix'));
    expect(textes.slice(prix, prix + 6), `on his card: ${JSON.stringify(textes)}`).toEqual([
      t('fournisseur.produit_prix'), formatF(12_000),
      t('fournisseur.produit_commission'), `−${formatF(1_000)}`,
      t('fournisseur.produit_recoit'), formatF(11_000),
    ]);
    expect(appels.filter((a) => a.path === '/offers/mine').length, 'read from the real service').toBeGreaterThan(0);
    sien.unmount();
  }, 30_000);

  /** The complement the audit named: the one prop that routes the tap. */
  it('the wizard is handed the INTERCEPTING dispatcher', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/v2/lister-real.tsx', import.meta.url)), 'utf8');
    expect(src.match(/<S20Wizard\b[^>]*?\bd=\{dd\}/gs), '« Publier » would reach the demo branch').toHaveLength(1);
    expect(src).not.toMatch(/<S20Wizard\b[^>]*?\bd=\{d\}/s);
  });
});

/* ───────────── a clip that still says where it was filmed ───────────── */

const enc = (x: string): Uint8Array => new Uint8Array([...x].map((c) => c.charCodeAt(0) & 255));
const u32 = (v: number): Uint8Array => new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const coller = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, q) => n + q.length, 0));
  let at = 0;
  for (const q of parts) { out.set(q, at); at += q.length; }
  return out;
};
const boite = (type: string, ...payload: Uint8Array[]): Uint8Array => {
  const corps = coller(...payload);
  return coller(u32(8 + corps.length), enc(type), corps);
};
const horloge = (type: 'mvhd' | 'mdhd', secondes: number): Uint8Array => {
  const q = new Uint8Array(100);
  q.set(u32(1_000), 12);
  q.set(u32(secondes * 1_000), 16);
  return boite(type, q);
};
const LIEU = '+12.3714-001.5197/';
/** 4 s, the Android writer's layout: the place in `moov/udta/©xyz`. */
const CLIP_LOCALISE = coller(
  boite('ftyp', enc('isom'), new Uint8Array(4), enc('isommp41')),
  boite('mdat', new Uint8Array(64)),
  boite(
    'moov',
    horloge('mvhd', 4),
    boite('udta', boite('\u00a9xyz', new Uint8Array([0, LIEU.length, 0x15, 0xc7]), enc(LIEU))),
    boite('trak', boite('mdia', horloge('mdhd', 4))),
  ),
);
const SECONDES_MESUREES = 4; // what the browser's own decoder reads off this clip

/** ASK THE MEDIA WORKER'S BUCKET: how many clips it holds. */
async function clipsStockes(): Promise<number> {
  const seau = await deux.seau();
  const { objects } = await seau.list({ include: ['httpMetadata'] });
  return objects.filter((o) => o.httpMetadata?.contentType === 'video/mp4').length;
}

/** His path to the final check, by the words on the screen (as the walk above). */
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
  armerSelecteur(choix(3));
  await screen.press(t('studio.depuis_telephone'));
  await attendre(screen, () => screen.canPress(t('studio.continuer')), 'the Studio taking his three photos');
  await screen.press(t('studio.continuer'));
  await attendre(screen, () => etat.st?.view?.s === 'add', 'the Studio handing his photos back');
}

describe('a clip that still says where it was filmed — refused by the real media Worker, said plainly on his screen', () => {
  afterEach(() => { semence.video = null; });

  it('the console\u2019s OWN media port gets the named refusal, and it maps to its own sentence; the bucket holds no clip', async () => {
    const avant = await clipsStockes();
    const port = resolveMediaService();
    expect(port, 'the media port is configured').not.toBeNull();
    const up = await port!.uploadVideo(CLIP_LOCALISE);
    expect(appels.filter((a) => a.method === 'POST' && a.path === '/offers/media/video'), 'the port really called the door').toHaveLength(1);
    expect(up.ok).toBe(false);
    if (up.ok) throw new Error('the refusal was asserted above');
    expect(up.cause).toBe('http');
    expect(up.reason).toContain('"location_present"');
    expect(videoEchecKey(up.reason)).toBe('publier.video_lieu');
    expect(await clipsStockes(), 'ASK THE BUCKET: no clip was stored').toBe(avant);
  }, 30_000);

  it('he publishes with a located clip: the product goes out WITHOUT it, he reads why, and he can leave', async () => {
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    const choisi = decideVideoChoisie(SECONDES_MESUREES, CLIP_LOCALISE.length);
    expect(choisi.ok, 'the clip passes the device judgement, as after a real pick').toBe(true);
    if (!choisi.ok) throw new Error('asserted above');
    semence.video = { bytes: CLIP_LOCALISE, durationSec: choisi.durationSec };
    const avant = await clipsStockes();
    appels.length = 0;

    const nom = 'Panier tressé filmé chez lui';
    const screen = await mountEcran(<Coquille />);
    await jusquAuControle(screen, nom);
    expect(screen.shows(t('publier.video_prete')), 'the shell-held clip is on his screen').toBe(true);
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C\u2019est publié »');

    expect(appels.filter((a) => a.method === 'POST' && a.path === '/offers/media/video'), 'the clip went to the door').toHaveLength(1);
    expect(screen.shows(t('publier.video_lieu')), 'he reads why the clip did not ride').toBe(true);
    expect(screen.shows(t('publier.video_echec_envoi')), 'never the generic « n\u2019est pas partie »').toBe(false);
    const ligne = (await inventaire()).find((r) => r.name === nom) as { videoRef?: string; assetRefs: string[] } | undefined;
    expect(ligne, 'ASK THE LEDGER: the product is published').toBeDefined();
    expect(ligne!.assetRefs.length, 'its photographs rode').toBeGreaterThanOrEqual(3);
    expect(ligne!.videoRef, 'ASK THE LEDGER: no clip is attached').toBeUndefined();
    expect(await clipsStockes(), 'ASK THE BUCKET: no clip was stored').toBe(avant);
    expect(screen.canPress(t('publier.retour')), 'the way out is there and pressable').toBe(true);
    screen.unmount();
  }, 30_000);

  it('he removes the located clip before publishing: nothing goes to the clip door and no refusal is said', async () => {
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    const choisi = decideVideoChoisie(SECONDES_MESUREES, CLIP_LOCALISE.length);
    if (!choisi.ok) throw new Error('the fixture must pass the device judgement');
    semence.video = { bytes: CLIP_LOCALISE, durationSec: choisi.durationSec };
    appels.length = 0;

    const nom = 'Panier tressé sans la vidéo';
    const screen = await mountEcran(<Coquille />);
    await jusquAuControle(screen, nom);
    await screen.press(t('publier.video_retirer'));
    expect(screen.canPress(t('publier.video_ajouter')), 'he can pick another').toBe(true);
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C\u2019est publié »');

    expect(appels.filter((a) => a.path === '/offers/media/video'), 'no clip was sent').toHaveLength(0);
    expect(screen.shows(t('publier.video_lieu'))).toBe(false);
    expect((await inventaire()).some((r) => r.name === nom), 'ASK THE LEDGER: the product is published').toBe(true);
    screen.unmount();
  }, 30_000);
});

/* ───────────── photos légères: what uploads fits its budget ───────────── */

/**
 * PERF-BUDGETS « Image sizes » on the real publish: both hero crops ≤ 80 KB,
 * the proof and the detail ≤ 150 KB, every vignette ≤ 15 KB — asked of the
 * media Worker's own read route, never of the screen. The image library is
 * doubled in MEASURED mode at `densite` 2 (a photograph twice as busy as the
 * measured frame), so every first save at 0.8 is over its budget.
 */
describe('photos légères — every photograph « Publier » sends fits its budget, and the preview is what shipped', () => {
  /** A gallery master: a tiny JPEG whose own SOF says 4000×3000, as a 12 MP phone photo. */
  const MAITRE = `data:image/jpeg;base64,${bytesToBase64(jpegDeTaille(4000, 3000, 400))}`;
  const HERO = 80 * 1024;
  const PLEINE = 150 * 1024;
  const VIGNETTE = 15 * 1024;

  it('hero crops ≤ 80 KB · proof and detail ≤ 150 KB · each vignette ≤ 15 KB and stored · the proof that shipped is the one he saw', async () => {
    expect(octetsBornes(1280, 1280, 0.8, 2), 'precondition: the hero’s first save is over budget').toBeGreaterThan(HERO);
    expect(octetsBornes(1280, 960, 0.8, 2), 'precondition: the proof’s first save is over budget').toBeGreaterThan(PLEINE);
    expect(octetsBornes(320, 320, 0.8, 2), 'precondition: a vignette’s first save is over budget').toBeGreaterThan(VIGNETTE);
    const code = await resolveOperationsService()!.mintCode(OPS, SUPPLIER_ID);
    expect(code.ok, JSON.stringify(code)).toBe(true);
    armerManipulateurMesure({ source: { width: 4000, height: 3000 }, densite: 2 });
    appels.length = 0;

    const nom = 'Sac en raphia, photos légères';
    const screen = await mountEcran(<Coquille />);
    // « Informations » opens on the first rayon's first category; he types his name
    await screen.type(nom, t('publier.champ_nom'));
    await screen.press('Continuer');
    await screen.type('12000', t('publier.champ_prix'));
    await screen.type('1000', t('publier.ligne_commission'));
    await screen.type('3', t('publier.ligne_stock')); // AUDIT A1 (F-09): the quantity opens empty
    await attendre(screen, () => screen.canPress('Continuer'), '« Continuer » after his figures');
    await screen.press('Continuer');
    await screen.press(t('publier.ouvrir_studio'));
    armerSelecteur(Array.from({ length: 3 }, (_, i) => ({ uri: MAITRE, mimeType: 'image/jpeg', fileName: `sac-${i + 1}.jpg` })));
    await screen.press(t('studio.depuis_telephone'));
    await attendre(screen, () => screen.canPress(t('studio.continuer')), 'the Studio taking his three photos');
    await screen.press(t('studio.continuer'));
    await attendre(screen, () => etat.st?.view?.s === 'add', 'the Studio handing his photos back');
    await screen.press('Continuer');
    // What his last check shows: the photographs he is about to send.
    const vues = new Set(screen.images().filter((u) => u.startsWith('data:image/jpeg;base64,')).map((u) => u.slice(u.indexOf(',') + 1)));
    expect(vues.size, 'the last check shows his photographs').toBeGreaterThan(0);
    // His first photograph is held at the media door. Both hero crops render
    // before it goes, so by then their extra saves have run — and what he sees
    // while they run is the send's one honest line, with nothing to press.
    const sauvegardes = (): number => journalManipulateur().filter((e) => e[0] === 'saveAsync').length;
    let lacher!: () => void;
    const porte = new Promise<void>((r) => { lacher = r; });
    let tenue = false;
    const routee = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (!tenue && init?.method === 'POST' && new URL(String(url)).pathname === '/offers/media') {
        tenue = true;
        await porte;
      }
      return routee(url, init);
    }) as typeof globalThis.fetch;
    await screen.press(CONFIRMATION);
    const avantPublier = sauvegardes();
    await screen.press(PUBLIER);
    await attendre(screen, () => tenue, 'his first photograph reaching the media door');
    // 15 for the square (it ships at 720 px, q0.6) and 12 for the 4:5 (900 px, q0.5).
    expect(sauvegardes() - avantPublier, 'both hero crops saved again, under the pending line').toBe(27);
    expect(screen.shows(t('publier.envoi')), 'while they run: « Envoi en cours… »').toBe(true);
    expect(screen.canPress(PUBLIER), 'no live-looking « Publier » under it').toBe(false);
    lacher();
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C’est publié »');

    const ligne = (await inventaire()).find((r) => r.name === nom);
    expect(ligne, 'ASK THE LEDGER: the product is published').toBeDefined();
    const refs = ligne!.assetRefs.filter((r) => !r.startsWith('private/'));
    expect(refs, 'heroSquare · heroVertical · proof · detail').toHaveLength(4);
    const lire = async (url: string): Promise<Uint8Array> => {
      const res = await media.dispatchFetch(url);
      expect(res.status, url).toBe(200);
      return new Uint8Array(await res.arrayBuffer());
    };
    const budgets = [HERO, HERO, PLEINE, PLEINE];
    for (const [i, ref] of refs.entries()) {
      const photo = await lire(`http://media/${ref}`);
      expect(photo.byteLength, `ASK THE MEDIA WORKER: ${['heroSquare', 'heroVertical', 'proof', 'detail'][i]} as stored`).toBeLessThanOrEqual(budgets[i]!);
      const petite = await lire(`http://media/${ref}?v=thumb`);
      expect(petite.byteLength, `the vignette of ${ref}`).toBeLessThanOrEqual(VIGNETTE);
      expect(petite.byteLength, 'a stored vignette, not the photograph served in its place').not.toBe(photo.byteLength);
    }
    const preuve = Buffer.from(await lire(`http://media/${refs[2]}`)).toString('base64');
    expect(vues.has(preuve), 'the proof that shipped is the photograph his last check showed').toBe(true);
    const qualites = journalManipulateur().filter((e) => e[0] === 'saveAsync').map((e) => (e[1] as { compress: number }).compress);
    expect(qualites[0]).toBe(0.8);
    expect(qualites.some((q) => q < 0.8), 'a save over budget was saved again').toBe(true);
    screen.unmount();
  }, 60_000);
});

/* ───────────── « Pour quel fournisseur » on a book that starts empty ───────────── */

/**
 * LISTER-POUR-VOUS — founder report (2026-12-22): « i can not list produits
 * for myself (vous) », and « put supplier name instead of F-0001 ».
 *
 * Every walk above gives him his row first. This one is the book as a fresh
 * start leaves it: it never held his own number, and nothing on his console
 * creates it. He lists for himself, then for a supplier he picks by name.
 */
describe('« Pour quel fournisseur » — a book that never held his own number', () => {
  const AWA = 'Awa Ouédraogo';
  let vide!: DeuxServices;
  const avant = { offre: undefined as unknown as typeof offre, media: undefined as unknown as typeof media };

  beforeAll(async () => {
    const d1 = mkdtempSync(join(tmpdir(), 'lister-vide-offre-'));
    const d2 = mkdtempSync(join(tmpdir(), 'lister-vide-media-'));
    dirs.push(d1, d2);
    vide = deuxServices({
      durableObjectsPersist: d1,
      r2Persist: d2,
      offre: { bindings: { FULFILLMENT_OPS_SECRET: OPS } },
      media: { r2Buckets: { BUCKET: 'lister-vide-bucket' }, bindings: { MEDIA_REVOKE_SECRET: REVOKE } },
    });
    avant.offre = offre;
    avant.media = media;
    offre = vide;
    media = vide.media;
    expect((await admettre(offre, 'http://offer', OPS, AWA)).supplierId, 'the number the book gave her').toBe('F-0001');
  }, 60_000);
  afterAll(async () => {
    offre = avant.offre;
    media = avant.media;
    await vide?.dispose();
  });

  /** THE BOOK: his own row, as his key reads it. */
  async function saLigne(): Promise<{ supplierId: string; revokedAt?: string }[]> {
    const res = await offre.dispatchFetch('http://offer/fulfillment/supplier-codes', { headers: { Authorization: `Bearer ${OPS}` } });
    expect(res.status).toBe(200);
    return ((await res.json()) as { codes: { supplierId: string; revokedAt?: string }[] }).codes.filter((c) => c.supplierId === SUPPLIER_ID);
  }
  const sansNumero = (screen: Screen): void =>
    expect(screen.texts().filter((x) => /F-0001|supplier-founder/.test(x)), 'a number where he needs a name').toEqual([]);

  it('« Vous »: his product goes out, and his own page is in Fournisseurs with the code that opens it', async () => {
    expect(await saLigne(), 'precondition: the book does not hold his number').toEqual([]);
    const nom = 'Pagne tissé pour moi';
    const screen = await mountEcran(<Coquille />);
    await attendre(screen, () => screen.canPress(AWA), 'the list of suppliers, by name');
    sansNumero(screen);
    expect(screen.shows('Votre code personnel sera créé avec ce produit. Vous le trouverez dans Fournisseurs.')).toBe(true);

    await jusquAuControle(screen, nom);
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C’est publié »');
    screen.unmount();

    const ligne = (await inventaire()).find((r) => r.name === nom);
    expect(ligne?.supplierId, 'ASK THE LEDGER: the product is his').toBe(SUPPLIER_ID);
    expect((await saLigne()).map((l) => l.revokedAt), 'ASK THE BOOK: his number is open').toEqual([undefined]);

    // What the hint promised: his row under « Vous », and his code behind it.
    const fournisseurs = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(fournisseurs, () => fournisseurs.canPress('Vous'), 'his own row');
    await fournisseurs.press('Vous');
    await fournisseurs.press('Voir le code');
    await attendre(fournisseurs, () => fournisseurs.shows('Votre code'), 'his code on the screen');
    const code = fournisseurs.texts().find((x) => /^[A-Z0-9][A-Z0-9-]{9,}$/.test(x));
    expect(code, `no code on screen: ${JSON.stringify(fournisseurs.texts())}`).toBeDefined();
    const page = await offre.dispatchFetch('http://offer/offers/mine', { headers: { Authorization: `Bearer ${code}` } });
    expect(page.status, 'ASK THE DOOR: his code opens his supplier page').toBe(200);
    expect(((await page.json()) as { items: { name?: string }[] }).items.map((i) => i.name)).toEqual([nom]);
    fournisseurs.unmount();
  }, 60_000);

  /** The Studio takes the form down; on his way back it reads the list again, and the network lets him down. */
  function reseauPerdu(): () => number {
    const routee = globalThis.fetch;
    let perdues = 0;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (/^\/fulfillment\/supplier-(codes|contacts)$/.test(new URL(String(url)).pathname)) { perdues += 1; throw new TypeError('Failed to fetch'); }
      return routee(url, init);
    }) as typeof globalThis.fetch;
    return () => perdues;
  }

  it('a supplier picked by name: the last check says her name, and the ledger holds her number', async () => {
    const nom = 'Panier de Awa';
    const screen = await mountEcran(<Coquille />);
    await attendre(screen, () => screen.canPress(AWA), 'the list of suppliers, by name');
    await screen.press(AWA);
    const perdues = reseauPerdu();
    await jusquAuControle(screen, nom);
    await screen.press('Continuer');
    expect(perdues(), 'the list and the names were read again, and lost').toBe(2);
    expect(screen.shows(AWA), 'the last check names who it is for').toBe(true);
    sansNumero(screen);
    // « Modifier »: the list he chose from is still there, by name.
    await screen.press('Modifier', 0);
    expect(screen.canPress(AWA), 'the choice, by name, and no box with a number in it').toBe(true);
    sansNumero(screen);
    while (!screen.canPress(CONFIRMATION)) await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C’est publié »');
    expect((await inventaire()).find((r) => r.name === nom)?.supplierId, 'ASK THE LEDGER: the product is hers').toBe('F-0001');
    screen.unmount();
  }, 60_000);

  it('two suppliers with the same name: the last check still says which one, and the ledger agrees', async () => {
    const MOUSSA = 'Moussa Traoré';
    expect((await admettre(offre, 'http://offer', OPS, MOUSSA)).supplierId).toBe('F-0002');
    expect((await admettre(offre, 'http://offer', OPS, MOUSSA)).supplierId).toBe('F-0003');
    const nom = 'Tabouret de Moussa';
    const screen = await mountEcran(<Coquille />);
    await attendre(screen, () => screen.canPress(`${MOUSSA} · F-0002`), 'both of them, told apart');
    await screen.press(`${MOUSSA} · F-0003`);
    reseauPerdu();
    await jusquAuControle(screen, nom);
    await screen.press('Continuer');
    expect(screen.shows(`${MOUSSA} · F-0003`), 'the last check says which Moussa').toBe(true);
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(t('publier.publie')), '« C’est publié »');
    expect((await inventaire()).find((r) => r.name === nom)?.supplierId, 'ASK THE LEDGER').toBe('F-0003');
    screen.unmount();
  }, 60_000);

  it('his own access cut: he is told before he fills anything, « Publier » says the same, and nothing is written', async () => {
    const coupe = await offre.dispatchFetch('http://offer/fulfillment/supplier-code/revoke', {
      method: 'POST', headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ supplierId: SUPPLIER_ID }),
    });
    expect(coupe.status).toBe(200);
    const COUPE = 'Votre accès est coupé. Redonnez-vous un code dans Fournisseurs, puis publiez.';
    const nom = 'Pagne après la coupure';
    const screen = await mountEcran(<Coquille />);
    await attendre(screen, () => screen.canPress(AWA), 'the list of suppliers, by name');
    expect(screen.shows(COUPE), 'said under « Vous »').toBe(true);
    // For her, his own cut says nothing.
    await screen.press(AWA);
    expect(screen.shows(COUPE)).toBe(false);
    await screen.press('Vous');
    expect(screen.shows(COUPE)).toBe(true);

    await jusquAuControle(screen, nom);
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await attendre(screen, () => screen.shows(COUPE), 'the refusal in his words');
    sansNumero(screen);
    expect(screen.texts().join(' '), 'the service’s raw answer under his sentence').not.toMatch(/HTTP 400|unknown_supplier/);
    expect(screen.canPress(t('publier.reessayer')), 'a way out').toBe(true);
    expect((await inventaire()).some((r) => r.name === nom), 'ASK THE LEDGER: nothing was written').toBe(false);
    expect((await saLigne()).map((l) => typeof l.revokedAt), 'ASK THE BOOK: still cut').toEqual(['string']);

    // The way back it names, in the room it names.
    screen.unmount();
    const fournisseurs = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(fournisseurs, () => fournisseurs.canPress('Vous'), 'his own row');
    await fournisseurs.press('Vous');
    await fournisseurs.press('Redonner un code');
    await attendre(fournisseurs, () => fournisseurs.shows('Votre code'), 'his new code');
    expect((await saLigne()).map((l) => l.revokedAt), 'ASK THE BOOK: open again').toEqual([undefined]);
    fournisseurs.unmount();
  }, 60_000);
});
