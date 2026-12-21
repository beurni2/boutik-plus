import React, { useCallback, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { installerHistorique, retirerHistorique } from './doubles/historique';
import { useCouche } from '../src/ui/retour-web';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import { S26StudioReal, type CaptureSet } from '../src/v2/studio-real';
import { SProduitsReal } from '../src/v2/produits-real';
import { SAccueilReel } from '../src/accueil/screen';
import { Btn, Notice } from '../src/ui/r2/kit';
import { ETAPE, initialState, reduce, type A, type S } from '../src/v2/machine';
import { dateCourte } from '../src/supply/produits-view';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — AUDIT FIXES, LANE A1: his console's Vue d'ensemble,
 * Catalogue, the new-product form, its result and the Studio ═══
 *
 * One walk per fix, each written red before its fix. Only the native
 * boundaries are doubled (picker, image library, file read, camera
 * permission, browser history, the clock's date) and only `fetch` and
 * storage are faked; no app code is stubbed. The answers given are the
 * shapes the neighbouring walks already certify for the same doors
 * (rendu-lister-vrai, rendu-console, rendu-produits, rendu-stock,
 * rendu-carte-restee). Bound: nothing here claims how anything LOOKS — where
 * a walk asks which kind of button or notice the app chose, it asks for
 * structure, as rendu-lister-vrai's F-51 walk does.
 */

const OPS = 'cle-ops-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const MOI = 'supplier-founder-001';
const AUTRE = 'supplier-aicha-002';
const CLE_MEDIA = 'cle-media-upload';

/* ──────────────────────── the listing shell (from rendu-lister-vrai) ──────────────────────── */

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

/** The offer book's create door, as offer-core decides (see rendu-lister-vrai). */
function livre() {
  const creations: Record<string, unknown>[] = [];
  const route: Route = (path, body, _s, headers) => {
    if (path !== '/offers') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    if (body === null) return null;
    creations.push(body);
    const assets = body['assets'] as Record<string, unknown> | undefined;
    return {
      status: 200,
      json: { status: 'created', entry: { ...(assets !== undefined ? { assets } : {}) }, preview: { sellerNetFcfa: 11_000, sellerPlatformFeeFcfa: 0 } },
    };
  };
  return { creations, route };
}

function media() {
  let n = 0;
  const route: Route = (path, _b, _s, headers) => {
    if (path !== '/media' && path !== '/media/thumb') return null;
    if (headers['x-write-key'] !== CLE_MEDIA) return { status: 401, json: { error: 'unauthorized' } };
    if (path === '/media/thumb') return { status: 201, json: { status: 'stored', for: 'media/x', byteLength: JPEG.length } };
    n += 1;
    const ref = `media/0f8fad5b-d9cb-469f-a165-${String(n).padStart(12, '0')}`;
    return { status: 201, json: { ref, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length, thumbToken: `jeton-${n}` } };
  };
  return { route };
}

const roster: Route = (path, _b, _s, headers) =>
  path === '/fulfillment/supplier-codes'
    ? headers['authorization'] === `Bearer ${OPS}`
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : { status: 401, json: { error: 'unauthorized' } }
    : null;

const etat: { st: S | null } = { st: null };

/** AppV2's routing for the two listing views, over the REAL reduce (as rendu-lister-vrai). */
function Coquille({ depart }: { depart: (s: S) => S }) {
  const [st, setSt] = useState<S>(() => depart(reduce(reduce(initialState(), { t: 'BOOT_DONE' }).s, { t: 'OPEN_WIZ' }).s));
  etat.st = st;
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: true, suffixBytes: null, pourFournisseur: '', video: null, roles: null });
  const v = st.view;
  useCouche(v === null ? null : v.s === 'add' ? `add:${st.wiz.step}` : 'studio', () => d({ t: 'BACK' }));
  if (st.view?.s === 'studio') return <S26StudioReal d={d} onApproved={(set) => { captures.current = set; }} />;
  if (st.view?.s === 'add') return <SListerReal st={st} d={d} captures={captures} session={session} />;
  return null;
}

/** Name, code and figures typed; at « Vérification », photos said done. */
const auControle = (s: S): S => ({ ...s, wiz: { ...s.wiz, step: ETAPE.verification, name: 'Sac en raphia', code: 'SAC-RAPH-01', B: 12_000, C: 1_000, stock: 3, photos: true } });
const auxMedias = (s: S): S => ({ ...s, wiz: { ...s.wiz, step: ETAPE.medias, name: 'Sac en raphia', code: 'SAC-RAPH-01', B: 12_000, C: 1_000, stock: 3 } });

const PUBLIER = "Publier — c'est gratuit";
const CONFIRMATION = t('publier.photos_confirmation');

async function pressRetour(screen: Screen): Promise<void> {
  const back = screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['accessibilityLabel'] === 'Retour')[0];
  if (back === undefined) throw new Error('no « Retour »');
  await act(async () => { (back.props['onPress'] as () => void)(); });
  await screen.settle();
}

/** The kit notices on screen of one tone, by their words — structure, not colour. */
const notices = (screen: Screen, tone: string): string[] =>
  screen.tree.root.findAllByType(Notice as never)
    .filter((n) => n.props['tone'] === tone)
    .map((n) => {
      const c = n.props['children'] as unknown;
      return Array.isArray(c) ? c.join('') : String(c);
    });

/** The kind the app chose for the kit button with this label (no kind = primary). */
const genre = (screen: Screen, label: string): string | undefined => {
  const b = screen.tree.root.findAllByType(Btn as never).find((n) => n.props['label'] === label);
  return b === undefined ? undefined : String(b.props['kind'] ?? 'primary');
};

/** The figure (or state) printed right after a label — a string the app computed, no pixels. */
const apres = (textes: string[], label: string): string | undefined => {
  const i = textes.indexOf(label);
  return i < 0 ? undefined : textes[i + 1];
};

/** Every value of a recorded request body, as strings, deep. */
const valeurs = (v: unknown): unknown[] =>
  v === null || typeof v !== 'object' ? [v] : Object.values(v as Record<string, unknown>).flatMap(valeurs);

function armerPhotos(): void {
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = CLE_MEDIA;
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
  armerLectureDataUri();
  armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
}

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
  etat.st = null;
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'];
  armerManipulateur(null);
  desarmerLecture();
  desarmerSelecteur();
  armerPermissionCamera(null);
  vi.useRealTimers();
});

/* ───────────────────────────── 1 · the publish result ───────────────────────────── */

describe('1 · F-14 — the result says what the server holds: no photo, not on sale', () => {
  it('published WITHOUT photos: « pas en vente » is a warning, and nothing says « en ligne »', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={auControle} />);
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await screen.settle();
    expect(screen.shows(t('publier.sans_photo')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(notices(screen, 'warning'), 'not on sale must be a warning, never a quiet line').toContain(t('publier.sans_photo'));
    expect(screen.texts().filter((x) => x.includes('en ligne')), 'a product with no photo is not « en ligne »').toEqual([]);
    screen.unmount();
  });

  it('published WITH photos: « C’est enregistré », and no warning', async () => {
    armerPhotos();
    wire([roster, livre().route, media().route]);
    const screen = await mountEcran(<Coquille depart={auxMedias} />);
    await screen.press('Ouvrir Boutik+ Studio');
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    await screen.press(t('studio.continuer'));
    await screen.settle();
    await screen.press('Continuer');
    await screen.press(CONFIRMATION);
    await screen.press(PUBLIER);
    await screen.settle();
    expect(screen.shows(t('publier.publie')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(notices(screen, 'warning')).toEqual([]);
    screen.unmount();
  });
});

/* ─────────────────────── 2 · 3 · 4 · Vue d'ensemble ─────────────────────── */

const T = '2026-09-28T08:00:00.000Z';
const vente = (orderId: string, productName: string, fulfillment?: Record<string, string>) => ({
  orderId, productVersionId: `pv-${orderId}`, productName, productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
  paidAt: T, zoneTo: 'Gounghin', sellerBasePrice: 25_000, supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
  ...(fulfillment !== undefined ? { fulfillment } : {}),
});
const LIVRE_VENTES = [
  vente('ord-attente', 'Bazin riche'),
  vente('ord-remboursee', 'Pagne remboursé'),
  vente('ord-refusee', 'Chapeau refusé', { refusedAt: T }),
];
const carnet = (orders: readonly unknown[]): Route => (path) =>
  path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders as never } } : null;
const offresVides: Route = (path) => (path === '/offers/inventaire' ? { status: 200, json: { items: [], asOf: T } } : null);
/** Shop+'s dispatch rows — the certified key set (rendu-console). */
const ligneShop = (orderId: string, remboursement: unknown) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: T,
  contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: 'pv', zoneTo: 'Gounghin', remboursement, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
});
const dispatch: Route = (path) =>
  path === '/checkout/dispatch'
    ? { status: 200, json: { ok: true, orders: LIVRE_VENTES.map((o) => ligneShop(o.orderId, o.orderId === 'ord-remboursee' ? { etat: 'en_cours' } : null)) as never } }
    : null;
const gains: Route = (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null);
const planche: Route = (path) =>
  path === '/ops/board'
    ? { status: 200, json: { ok: true, board: { queued: [], riders: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {}, assignments: [] } } }
    : null;

/** Hold one path's answer until `lacher` — only the network is doubled. */
function retenir(chemin: string): () => void {
  const reseau = globalThis.fetch;
  let lacher!: () => void;
  const tenu = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (new URL(input, 'http://boutik.test').pathname === chemin) await tenu;
    return reseau(input, init);
  }) as typeof fetch;
  return lacher;
}

describe('ACCUEIL — Séra and Shop+ still being read', () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage({ [OPS_SLOT]: 'cle-ops', 'boutik.livraisons.cle': 'cle-c', 'boutik.coursiers.cle': 'cle-sera' });
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  it('2 · F-03 — while the road facts are read, no definite « Incidents 0 »; the page says the figures may change; once they land, the count', async () => {
    wire([carnet(LIVRE_VENTES), offresVides, dispatch, gains, planche]);
    const lacher = retenir('/checkout/dispatch');
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    const pendant = screen.texts();
    expect(screen.shows('Bazin riche'), 'the book shows first').toBe(true);
    expect(screen.shows(t('accueil.chiffres_en_lecture')), `on screen: ${JSON.stringify(pendant)}`).toBe(true);
    expect(apres(pendant, t('commandes.seg_incidents')), 'a definite incident count before the facts landed').toBeUndefined();

    lacher();
    await screen.settle();
    await screen.settle();
    const ensuite = screen.texts();
    expect(apres(ensuite, t('commandes.seg_incidents')), `on screen: ${JSON.stringify(ensuite)}`).toBe('2');
    expect(screen.shows(t('accueil.chiffres_en_lecture'))).toBe(false);
    screen.unmount();
  });

  it('3 · F-03 — « État des lectures »: each source with the time its answer arrived and its state', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 10, 42, 5));
    wire([carnet(LIVRE_VENTES), offresVides, dispatch, gains, planche]);
    const lacher = retenir('/checkout/dispatch');
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    const heure = t('sos.heure').replace('{h}', '10').replace('{mm}', '42');
    const complete = t('accueil.lecture_complete').replace('{heure}', heure);
    let textes = screen.texts();
    expect(screen.shows(t('accueil.lectures_titre')), `on screen: ${JSON.stringify(textes)}`).toBe(true);
    expect(apres(textes, t('accueil.source_commandes'))).toBe(complete);
    expect(apres(textes, t('accueil.source_produits'))).toBe(complete);
    expect(apres(textes, t('accueil.source_livraisons')), 'Shop+ is still answering').toBe(t('accueil.lecture_en_cours'));

    vi.setSystemTime(new Date(2026, 11, 15, 10, 43, 0));
    lacher();
    await screen.settle();
    await screen.settle();
    textes = screen.texts();
    // No fund key on this device: the facts landed short of a source.
    expect(apres(textes, t('accueil.source_livraisons'))).toBe(
      t('accueil.lecture_incomplete').replace('{heure}', t('sos.heure').replace('{h}', '10').replace('{mm}', '43')),
    );
    expect(apres(textes, t('accueil.source_commandes')), 'the book answered at 10 h 42 and keeps that time').toBe(complete);
    screen.unmount();
  });

  it('3 · a failed product read is « pas arrivée », never a time', async () => {
    wire([carnet(LIVRE_VENTES), (path) => (path === '/offers' ? { status: 503, json: { error: 'unavailable' } } : null), dispatch, gains, planche]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    expect(apres(screen.texts(), t('accueil.source_produits')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(t('accueil.lecture_pas_arrivee'));
    screen.unmount();
  });

  it('3 · no Séra, Shop+ or fund key here: nothing of the road arrived — « pas arrivée », never « incomplète » at a time', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    wire([carnet(LIVRE_VENTES), offresVides]);
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await screen.settle();
    await screen.settle();
    const textes = screen.texts();
    expect(apres(textes, t('accueil.source_livraisons')), `on screen: ${JSON.stringify(textes)}`).toBe(t('accueil.lecture_pas_arrivee'));
    expect(screen.shows(t('accueil.chiffres_partiels')), 'the counts still say they are short').toBe(true);
    screen.unmount();
  });
});

describe('4 · F-04 — « Vendre un nouveau produit » leads only after a complete, empty read', () => {
  const NOUVEAU = t('accueil.card_nouveau');

  it('while the order book is being read it is secondary; once it answers empty, it is the one primary', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    wire([carnet([]), offresVides]);
    const lacher = retenir('/fulfillment/orders');
    const screen = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    expect(screen.shows(t('commandes.chargement'))).toBe(true);
    expect(genre(screen, NOUVEAU), 'loading is not « nothing to do »').toBe('secondary');
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.shows(t('commandes.vide_a_traiter'))).toBe(true);
    expect(genre(screen, NOUVEAU)).toBe('primary');
    screen.unmount();
  });

  it('a failed order read and no key leave it secondary — still pressable', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    wire([(path) => (path === '/fulfillment/orders' ? { status: 503, json: { error: 'unavailable' } } : null), offresVides]);
    const echec = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    expect(echec.shows(t('commandes.echec'))).toBe(true);
    expect(genre(echec, NOUVEAU)).toBe('secondary');
    echec.unmount();

    storage({});
    wire([]);
    const sansCle = await mountEcran(<SAccueilReel d={() => {}} opsKey={null} />);
    expect(genre(sansCle, NOUVEAU)).toBe('secondary');
    expect(sansCle.canPress(NOUVEAU)).toBe(true);
    sansCle.unmount();
  });
});

/* ─────────────────────── 5 · 6 · 7 · 8 · the form ─────────────────────── */

describe('5 · F-09 — the quantity starts empty and must be typed', () => {
  it('a new form has no number in the quantity; « Offre » waits for one; nothing null reaches the publish request', async () => {
    const book = livre();
    wire([roster, book.route]);
    const screen = await mountEcran(<Coquille depart={(s) => ({ ...s, wiz: { ...s.wiz, step: ETAPE.offre, name: 'Sac en raphia', code: 'SAC-RAPH-01' } })} />);
    await screen.type('12000', t('publier.champ_prix'));
    await screen.type('1000', t('publier.ligne_commission'));
    const stock = screen.tree.root.findAllByType('TextInput' as never).find((i) => i.props['accessibilityLabel'] === t('publier.ligne_stock'));
    expect(stock, 'the quantity is a box he types in').toBeDefined();
    expect(stock?.props['value'], 'the form opened on an invented quantity').toBe('');
    expect(etat.st?.wiz.stock).toBeNull();
    expect(screen.shows(t('publier.err_stock_vide'))).toBe(true);

    await screen.press('Continuer');
    expect(etat.st?.wiz.step, 'no quantity, no next section').toBe(ETAPE.offre);

    await screen.type('4', t('publier.ligne_stock'));
    expect(screen.shows(t('publier.err_stock_vide'))).toBe(false);
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.medias);
    expect(etat.st?.wiz.stock).toBe(4);
    screen.unmount();

    // The recap with that typed quantity, published: the recorded body.
    const screen2 = await mountEcran(<Coquille depart={(s) => ({ ...auControle(s), wiz: { ...auControle(s).wiz, stock: 4 } })} />);
    await screen2.press(CONFIRMATION);
    await screen2.press(PUBLIER);
    await screen2.settle();
    expect(book.creations).toHaveLength(1);
    const corps = book.creations[0]!;
    expect(JSON.stringify(corps)).toContain('"available":4');
    expect(valeurs(corps).filter((v) => v === null || v === 'null'), `a null in ${JSON.stringify(corps)}`).toEqual([]);
    screen2.unmount();
  });

  it('a quantity left empty is never sent as « null »: the reducer refuses to pass « Offre » without it', () => {
    let s = reduce(reduce(initialState(), { t: 'OPEN_WIZ' }).s, { t: 'WIZ_SET', patch: { name: 'Pagne' } }).s;
    s = reduce(s, { t: 'WIZ_NEXT' }).s;
    s = reduce(s, { t: 'WIZ_SET', patch: { B: 12_000, C: 1_000 } }).s;
    expect(s.wiz.stock).toBeNull();
    expect(reduce(s, { t: 'WIZ_NEXT' }).s.wiz.step).toBe(ETAPE.offre);
    expect(reduce(reduce(s, { t: 'WIZ_SET', patch: { stock: 2 } }).s, { t: 'WIZ_NEXT' }).s.wiz.step).toBe(ETAPE.medias);
  });

  it('a typed 0 is no quantity to sell: « Offre » holds and names it, as the old counter never went under 1', async () => {
    let s = reduce(reduce(initialState(), { t: 'OPEN_WIZ' }).s, { t: 'WIZ_SET', patch: { name: 'Pagne' } }).s;
    s = reduce(s, { t: 'WIZ_NEXT' }).s;
    s = reduce(s, { t: 'WIZ_SET', patch: { B: 12_000, C: 1_000, stock: 0 } }).s;
    expect(reduce(s, { t: 'WIZ_NEXT' }).s.wiz.step, 'zero units went on to « Médias »').toBe(ETAPE.offre);

    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(st) => ({ ...st, wiz: { ...st.wiz, step: ETAPE.offre, name: 'Sac en raphia', code: 'SAC-RAPH-01' } })} />);
    await screen.type('12000', t('publier.champ_prix'));
    await screen.type('1000', t('publier.ligne_commission'));
    await screen.type('0', t('publier.ligne_stock'));
    expect(screen.shows(t('publier.err_stock_vide'))).toBe(true);
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.offre);
    expect(screen.shows([t('publier.a_corriger'), t('publier.ligne_stock')].join('\n')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

describe('6 · F-17 — leaving the form after typing asks first; an untouched form leaves at once', () => {
  afterEach(() => retirerHistorique());

  it('« Retour » on a fresh form leaves at once', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    await pressRetour(screen);
    expect(etat.st?.view).toBeNull();
    screen.unmount();
  });

  it('« Retour » after he typed: the question; « Continuer la saisie » keeps everything; « Oui, quitter » leaves', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    await screen.type('Sac tressé', t('publier.champ_nom'));
    await pressRetour(screen);
    expect(etat.st?.view?.s, 'one tap must not throw his listing away').toBe('add');
    expect(screen.shows(t('publier.quitter_question')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(genre(screen, t('publier.quitter_oui')), 'losing his listing is the deliberate second tap').toBe('danger');
    expect(genre(screen, t('publier.quitter_non'))).toBe('quiet');
    expect(genre(screen, 'Continuer'), 'still the one primary action').toBe('primary');
    await screen.press(t('publier.quitter_non'));
    expect(screen.shows(t('publier.quitter_question'))).toBe(false);
    expect(etat.st?.wiz.name).toBe('Sac tressé');
    expect(etat.st?.view?.s).toBe('add');

    await pressRetour(screen);
    await screen.press(t('publier.quitter_oui'));
    expect(etat.st?.view, '« Oui, quitter » leaves').toBeNull();
    screen.unmount();
  });

  it('the phone’s Back asks the same way: first Back asks, Back again keeps him; « Oui, quitter » takes the history back in one step', async () => {
    const nav = installerHistorique();
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    await screen.type('Sac tressé', t('publier.champ_nom'));
    nav.retour();
    await screen.settle();
    await screen.settle();
    expect(etat.st?.view?.s, 'the phone’s Back threw his listing away').toBe('add');
    expect(screen.shows(t('publier.quitter_question')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    nav.retour();
    await screen.settle();
    await screen.settle();
    expect(screen.shows(t('publier.quitter_question')), 'Back on the question closes it').toBe(false);
    expect(etat.st?.view?.s).toBe('add');
    expect(etat.st?.wiz.name).toBe('Sac tressé');

    nav.retour();
    await screen.settle();
    await screen.settle();
    await screen.press(t('publier.quitter_oui'));
    await screen.settle();
    expect(etat.st?.view).toBeNull();
    expect(nav.sorties, 'the page was never left').toBe(0);
    expect(nav.entrees, 'every entry taken back').toBe(0);
    expect(nav.traverseesMultiples).toBe(0);
    screen.unmount();
  });

  it('the phone’s Back that steps him BACK onto the first section still asks there — the guard sits above the form’s own entry', async () => {
    const nav = installerHistorique();
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    await screen.type('Sac tressé', t('publier.champ_nom'));
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.offre);
    nav.retour();
    await screen.settle();
    await screen.settle();
    expect(etat.st?.wiz.step, 'Back steps the form, it does not leave').toBe(ETAPE.informations);
    nav.retour();
    await screen.settle();
    await screen.settle();
    expect(etat.st?.view?.s, 'the second Back threw his listing away').toBe('add');
    expect(screen.shows(t('publier.quitter_question')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(nav.sorties).toBe(0);
    screen.unmount();
  });
});

describe('7 · T04 — « Continuer » names what to fix, and keeps what he typed', () => {
  it('« Informations » without a name: pressable, stays, and names « Nom du produit »', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    expect(screen.canPress('Continuer'), 'a grey button tells him nothing').toBe(true);
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.informations);
    const resume = notices(screen, 'warning').find((x) => x.startsWith(t('publier.a_corriger')));
    expect(resume, `on screen: ${JSON.stringify(screen.texts())}`).toBeDefined();
    expect(resume).toContain(t('publier.champ_nom'));
    await screen.type('Sac tressé', t('publier.champ_nom'));
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.offre);
    expect(notices(screen, 'warning').some((x) => x.startsWith(t('publier.a_corriger'))), 'the summary followed him').toBe(false);
    screen.unmount();
  });

  it('« Offre » with only the price: stays, names the commission and the quantity (not the price), and the price stays typed', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => ({ ...s, wiz: { ...s.wiz, step: ETAPE.offre, name: 'Sac', code: 'SAC-1' } })} />);
    await screen.type('12000', t('publier.champ_prix'));
    await screen.press('Continuer');
    expect(etat.st?.wiz.step).toBe(ETAPE.offre);
    const resume = notices(screen, 'warning').find((x) => x.startsWith(t('publier.a_corriger'))) ?? '';
    expect(resume, `on screen: ${JSON.stringify(screen.texts())}`).toContain(t('publier.ligne_commission'));
    expect(resume).toContain(t('publier.ligne_stock'));
    expect(resume).not.toContain(t('publier.champ_prix'));
    expect(etat.st?.wiz.B, 'his price is kept').toBe(12_000);
    screen.unmount();
  });
});

describe('8 · T05 — a category that would wipe his answers asks first', () => {
  it('typed answers under Poussette → Couffin: asks; « Garder la catégorie » keeps both; « Oui, changer » applies', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => ({ ...s, wiz: { ...s.wiz, name: 'Poussette', code: 'POU-1' } })} />);
    await screen.press('Poussette');
    expect(screen.shows(t('publier.cat_question')), 'untouched defaults swap silently').toBe(false);
    await screen.type('Chicco', t('publier.champ_marque'));
    await screen.press('Couffin');
    expect(screen.shows(t('publier.cat_question')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(etat.st?.wiz.cat, 'changed before he answered').toBe('Poussette');
    expect(genre(screen, t('publier.cat_oui')), 'wiping his answers is the deliberate second tap').toBe('danger');
    expect(genre(screen, t('publier.cat_non'))).toBe('quiet');

    await screen.press(t('publier.cat_non'));
    expect(screen.shows(t('publier.cat_question'))).toBe(false);
    expect(etat.st?.wiz.cat).toBe('Poussette');
    expect(etat.st?.wiz.details[0]).toBe('Chicco');

    await screen.press('Couffin');
    await screen.press(t('publier.cat_oui'));
    expect(etat.st?.wiz.cat).toBe('Couffin');
    expect(etat.st?.wiz.details).toEqual(['', '']);
    screen.unmount();
  });

  it('Poussette → Chaise haute ask the same questions: his answers ride, no question', async () => {
    wire([roster, livre().route]);
    const screen = await mountEcran(<Coquille depart={(s) => s} />);
    await screen.press('Poussette');
    await screen.type('Chicco', t('publier.champ_marque'));
    await screen.press('Chaise haute');
    expect(screen.shows(t('publier.cat_question'))).toBe(false);
    expect(etat.st?.wiz.cat).toBe('Chaise haute');
    expect(etat.st?.wiz.details[0]).toBe('Chicco');
    screen.unmount();
  });
});

/* ───────────────────────────── 9 · the Studio ───────────────────────────── */

describe('9 · F-10 — a failed photo costs only itself', () => {
  it('two photos kept, the third cannot be proven clean: one plain sentence, and « Réessayer » keeps the two', async () => {
    armerPhotos();
    const actes: A[] = [];
    const screen = await mountEcran(<S26StudioReal d={(a) => actes.push(a)} onApproved={() => {}} />);
    const compteur = (n: number): string => t('studio.compteur').replace('{n}', String(n)).replace('{max}', '4');
    armerSelecteur(choix(2));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(screen.shows(compteur(2))).toBe(true);

    armerManipulateur({ base64: '', width: 1280, height: 1280 });
    armerSelecteur(choix(1));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(notices(screen, 'warning'), 'the developer’s reason is not his to read').toEqual([t('studio.echec')]);

    await screen.press(t('publier.reessayer'));
    expect(screen.shows(compteur(2)), `the kept photos were thrown away. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ─────────────────────────── 10 · 11 · 12 · Catalogue ─────────────────────────── */

const rangee = (offerId: string, name: string, supplierId: string, over: Record<string, unknown> = {}) => ({
  offerId, productVersionId: `pv-${offerId}`, name, category: 'fashion_bags_fabrics', basePrice: 10_000,
  resellerCommission: 1_000, available: 5, assetRefs: [] as string[], supplierId, ...over,
});

function catalogue(rangees: ReturnType<typeof rangee>[], contacts: readonly { supplierId: string; name: string; phone: string }[] = []) {
  const prolonges: Record<string, unknown>[] = [];
  const routes: Route[] = [
    (path, _b, _s, headers) => {
      if (path !== '/offers/inventaire') return null;
      if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { asOf: T, items: rangees.map((r) => ({ ...r })) as never } };
    },
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [MOI, AUTRE].map((supplierId) => ({ supplierId, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true })) } }
        : null,
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: contacts as never } } : null),
    (path, _b, search) => (path === '/offers/stock/attente' ? (rangees.some((r) => r.offerId === search.get('offerId')) ? { status: 200, json: { enAttente: 0 } } : { status: 404, json: { error: 'not_found' } }) : null),
    (path, body, _s, headers) => {
      if (path !== '/offers/prolonger') return null;
      if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
      prolonges.push(body ?? {});
      const r = rangees.find((x) => x.offerId === body?.['offerId']);
      if (r === undefined) return { status: 404, json: { error: 'not_found' } };
      const fin = new Date(Math.max(Date.now(), Date.parse(String((r as Record<string, unknown>)['expiry'] ?? '1970-01-01T00:00:00.000Z'))) + 365 * 24 * 3600 * 1000).toISOString();
      (r as Record<string, unknown>)['expiry'] = fin;
      return { status: 200, json: { status: 'prolonge', expiry: fin, version: 2 } };
    },
  ];
  return { routes, prolonges };
}

const monterCatalogue = () =>
  mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />);

describe('10 · F-06/F-07 — the supplier buttons say who, and an empty supplier is not an empty catalogue', () => {
  it('a supplier he named on his card shows by NAME; chosen with no product, « Aucun produit pour ce fournisseur » and one tap back to all', async () => {
    const c = catalogue([rangee('o-1', 'Bazin du fondateur', MOI)], [{ supplierId: AUTRE, name: 'Aïcha Ouédraogo', phone: '' }]);
    wire(c.routes);
    const screen = await monterCatalogue();
    await screen.settle();
    expect(screen.canPress('Aïcha Ouédraogo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(AUTRE), 'the raw id where he gave a name').toBe(false);

    await screen.press('Aïcha Ouédraogo');
    expect(screen.shows(t('produits.vide_fournisseur')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('produits.vide')), 'one supplier with nothing is not an empty catalogue').toBe(false);
    expect(genre(screen, t('produits.voir_tous'))).toBe('quiet');
    await screen.press(t('produits.voir_tous'));
    expect(screen.shows('Bazin du fondateur')).toBe(true);
    screen.unmount();
  });

  it('a supplier with no card keeps his id, as before', async () => {
    const c = catalogue([rangee('o-1', 'Bazin du fondateur', MOI)]);
    wire(c.routes);
    const screen = await monterCatalogue();
    await screen.settle();
    expect(screen.canPress(AUTRE)).toBe(true);
    screen.unmount();
  });
});

describe('11 · F-07 — search by name, with the supplier button, and a clear no-match', () => {
  const LIVRE = [
    rangee('o-1', 'Bazin brodé', MOI),
    rangee('o-2', 'Pagne tissé', MOI),
    rangee('o-3', 'Sac en raphia', AUTRE),
  ];

  it('accents and capitals ignored; « Effacer » brings all back; no match is said as no match', async () => {
    wire(catalogue(LIVRE).routes);
    const screen = await monterCatalogue();
    await screen.settle();
    await screen.type('BRODE', t('produits.recherche'));
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(screen.shows('Pagne tissé')).toBe(false);
    expect(screen.shows('Sac en raphia')).toBe(false);

    await screen.type('zzz', t('produits.recherche'));
    expect(screen.shows(t('produits.recherche_vide'))).toBe(true);
    expect(screen.shows(t('produits.vide'))).toBe(false);

    await screen.press(t('produits.recherche_effacer'));
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(screen.shows('Sac en raphia')).toBe(true);
    const champ = screen.tree.root.findAllByType('TextInput' as never).find((i) => i.props['accessibilityLabel'] === t('produits.recherche'));
    expect(champ?.props['value']).toBe('');
    expect(screen.canPress(t('produits.recherche_effacer')), 'nothing to clear').toBe(false);
    screen.unmount();
  });

  it('combined with the supplier button; kept while he opens a product and comes back', async () => {
    wire(catalogue(LIVRE).routes);
    const screen = await monterCatalogue();
    await screen.settle();
    await screen.type('a', t('produits.recherche'));
    await screen.press(t('produits.filtre_vous'));
    expect(screen.shows('Bazin brodé')).toBe(true);
    expect(screen.shows('Pagne tissé')).toBe(true);
    expect(screen.shows('Sac en raphia'), 'another supplier’s product under « Vous »').toBe(false);

    await screen.type('pagne', t('produits.recherche'));
    await screen.press('Pagne tissé');
    await screen.press(t('nav.retour'));
    const champ = screen.tree.root.findAllByType('TextInput' as never).find((i) => i.props['accessibilityLabel'] === t('produits.recherche'));
    expect(champ?.props['value'], 'his search was lost on the way back').toBe('pagne');
    expect(screen.shows('Bazin brodé')).toBe(false);
    screen.unmount();
  });
});

describe('12 · F-17 — « Prolonger d’un an » asks first', () => {
  const FIN = '2027-03-01T00:00:00.000Z';

  it('the question names the current end; « Garder la date » sends nothing; two quick « Oui » send once', async () => {
    const c = catalogue([rangee('o-1', 'Pagne tissé', MOI, { effective: '2026-03-01T00:00:00.000Z', expiry: FIN })]);
    const w = wire(c.routes);
    const screen = await monterCatalogue();
    await screen.press('Pagne tissé');
    await screen.press(t('produits.prolonger'));
    expect(screen.shows(t('produits.prolonger_question')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('produits.prolonger_actuelle').replace('{date}', dateCourte(FIN)))).toBe(true);
    // The new end, by the service's own rule: a year after the current end while it is still ahead.
    const UN_AN = 365 * 24 * 60 * 60 * 1000;
    expect(screen.shows(t('produits.prolonger_nouvelle').replace('{date}', dateCourte(new Date(Date.parse(FIN) + UN_AN).toISOString()))), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((x) => x.path === '/offers/prolonger'), 'sent before he answered').toHaveLength(0);

    await screen.press(t('produits.prolonger_non'));
    expect(screen.shows(t('produits.prolonger_question'))).toBe(false);
    expect(w.calls.filter((x) => x.path === '/offers/prolonger')).toHaveLength(0);

    await screen.press(t('produits.prolonger'));
    const oui = screen.tree.root.findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['accessibilityLabel'] === t('produits.prolonger_oui'));
    expect(oui).toHaveLength(1);
    await act(async () => {
      (oui[0]!.props['onPress'] as () => void)();
      (oui[0]!.props['onPress'] as () => void)();
    });
    await screen.settle();
    expect(c.prolonges, 'a double tap must not add two years').toHaveLength(1);
    expect(c.prolonges[0]).toMatchObject({ offerId: 'o-1' });
    screen.unmount();
  });

  it('a row with no end date: the question alone, no date line', async () => {
    const c = catalogue([rangee('o-1', 'Pagne tissé', MOI)]);
    wire(c.routes);
    const screen = await monterCatalogue();
    await screen.press('Pagne tissé');
    await screen.press(t('produits.prolonger'));
    expect(screen.shows(t('produits.prolonger_question'))).toBe(true);
    expect(screen.shows(t('produits.prolonger_actuelle').split('{date}')[0]!)).toBe(false);
    expect(screen.shows(t('produits.prolonger_nouvelle').split('{date}')[0]!)).toBe(false);
    screen.unmount();
  });

  it('an end already passed: the new end is a year from today, as the service counts it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));
    try {
      const c = catalogue([rangee('o-1', 'Pagne tissé', MOI, { effective: '2025-11-01T00:00:00.000Z', expiry: '2026-11-01T00:00:00.000Z' })]);
      wire(c.routes);
      const screen = await monterCatalogue();
      await screen.press('Pagne tissé');
      await screen.press(t('produits.prolonger'));
      expect(screen.shows(t('produits.prolonger_nouvelle').replace('{date}', dateCourte('2027-12-15T10:00:00.000Z'))), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(t('produits.prolonger_actuelle').split('{date}')[0]!), 'a passed end said as « Aujourd’hui, elle va jusqu’au »').toBe(false);
      screen.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
