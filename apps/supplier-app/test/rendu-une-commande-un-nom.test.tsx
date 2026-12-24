import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Linking } from './doubles/react-native';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { carteAvecLieu, confierArrive } from './confier-nav';
import { ouvrir, ouvrirAlerte } from './console-nav';
import { ongletCourses, pageCourse } from './livraisons-nav';
import { livreLeviers, rider, type LivreLeviers } from './leviers-sera-double';
import { livreHistorique, ouverte, vue } from './alertes-historique-double';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { SAccueilReel } from '../src/accueil/screen';
import { SCommandesReel } from '../src/commandes/screen';
import { SGainsReel } from '../src/gains/screen';
import { SZoneIncidents } from '../src/incidents/zone';
import { AppV2 } from '../src/v2/AppV2';

/**
 * ═══ RENDU-RÉEL — SUIVI-VRAI-1: ONE ORDER, ONE NAME, AND THE WAY TO IT ═══
 *
 * « Commandes » and the buyer's phone say « Réf. A7F877 ». « Livraisons »,
 * « Finances » and « Incidents » said the same order by its long number, a
 * rider by his technical one, and told him « Appelez le coursier avant de
 * débloquer » with no number and no way to the order. Now every room says the
 * short name first with the long number under it, the rider by his name, and
 * where he must act on an order there is « Voir la commande » and, when a
 * rider has it, « Appeler ». The long number is cut only on a row that opens a
 * page holding it whole. Another rider stands first in every roster here.
 *
 * ⚠ CONTRACT-CERTIFIED: every answer at Séra's and Shop+'s bases is in a form
 * their own suites recorded (`rendu.tsx` refuses any other).
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const SHOP_BASE = 'http://shop.test';
const CLE = 'cle-sera-test';
const T = '2026-12-24T08:00:00.000Z';
const TEL = '+226 70 11 22 33';
const COMPOSE = 'tel:+22670112233';

/** Three orders as their real numbers are made, each with its short name. */
const O1 = 'ord-quote-8ef5bb44-41fd-4f73-b751-92db27a7f877';
const O2 = 'ord-quote-1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const O3 = 'ord-quote-77aa88bb-99cc-4dd0-8ee1-ff2233445566';
const O4 = 'ord-quote-5566aabb-ccdd-4eef-8a11-22334455abcd';
const REF1 = 'Réf. A7F877';
const REF2 = 'Réf. 3D4E5F';
const REF3 = 'Réf. 445566';
const REF4 = 'Réf. 55ABCD';
const VOIR = 'Voir la commande';

const issa = { ...rider('r-1', 'Issa', T), phoneAlias: TEL };
const moussa = { ...rider('r-9', 'Moussa', T), phoneAlias: '+226 76 99 88 77' };
const LIEU = { zone: 'Zogona', landmark: "À l'échangeur, portail vert", directions: '', maskedRelay: '' };
const FENETRE = { start: '2026-12-24T09:00:00.000Z', end: '2026-12-24T15:00:00.000Z' };
const affectation = (orderId: string, n: string, status: string, riderId = 'r-1') => ({
  ackDeadline: '2026-12-24T08:05:00.000Z', assignedAt: T, assignmentId: `asg-${n}`, correlationId: `corr-${n}`, dispatcherId: 'fondateur',
  lease: { riderId, taskId: `t-${n}`, version: 1 }, orderId, riderId, status, taskId: `t-${n}`,
});
const enFile = (orderId: string, n: string) => ({ taskId: `t-${n}`, orderId, admittedAt: T, window: FENETRE, location: LIEU });

/** Séra's board: Issa took the first course, was offered the second; nobody has the third. */
const tableau: Route[] = [
  (p) => (p === '/ops/riders' ? { status: 200, json: { ok: true, riders: [moussa, issa] } } : null),
  (p) => (p === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (p) => (p === '/ops/board'
    ? { status: 200, json: { ok: true, board: {
      queued: [enFile(O3, '3')],
      riders: [moussa, issa],
      assignments: [affectation(O1, '1', 'acknowledged'), affectation(O2, '2', 'active_unacknowledged')],
      aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
    } } }
    : null),
];

/**
 * The fake network: a Séra or Shop+ door this walk does not stage is a network
 * fault (`Failed to fetch`), which every port here has a named answer for — the
 * harness refuses a 404 those apps never give.
 */
function cabler(routes: readonly Route[], servis: readonly string[]): void {
  wire(routes);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(input);
    if ((u.origin === SERA_BASE || u.origin === SHOP_BASE) && !servis.some((fin) => u.pathname.endsWith(fin))) throw new TypeError('Failed to fetch');
    return viaWire(input, init);
  };
}
const SERA_SERVI = ['/ops/riders', '/ops/rider-codes', '/ops/board', '/ops/alertes'];
const SHOP_SERVI = ['/gains', '/dispatch', '/dlq'];

const ecran = (s: Screen): string => `On screen: ${JSON.stringify(s.texts())}`;
async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 120 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. ${ecran(s)}`).toBe(true);
}
/** These words, right after the short name: the long number stays readable under it. */
const suiteDe = (s: Screen, ref: string): string | undefined => {
  const i = s.texts().indexOf(ref);
  return i < 0 ? undefined : s.texts()[i + 1];
};
/** Where this number stands, may the screen stop it at the end of a line? Asked of the app's own setting. */
const coupes = (s: Screen, orderId: string): boolean[] =>
  s.tree.root.findAll((n) => n.type === ('Text' as never) && n.props['children'] === orderId).map((n) => n.props['numberOfLines'] === 1);

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;
  storage({ 'boutik.coursiers.cle': CLE, 'boutik.livraisons.cle': 'cle-c' });
  Linking.opened.length = 0;
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

/* ── Livraisons ── */

describe('« Livraisons » → « Courses »', () => {
  it('each course by its short name, the long number under it, and its rider by his name: offered, taken, or waiting', async () => {
    wire(tableau);
    const s = await mountEcran(<SZoneCoursiers />);
    await s.settle();
    await ongletCourses(s);
    expect([suiteDe(s, REF1), suiteDe(s, REF2), suiteDe(s, REF3)], ecran(s)).toEqual([O1, O2, O3]);
    expect(coupes(s, O1), 'its page holds the number whole').toEqual([true]);
    expect(s.shows('Confiée à Issa'), ecran(s)).toBe(true);
    expect(s.shows('Proposée à Issa'), 'not answered yet: offered, never « confiée »').toBe(true);
    expect(s.shows("En attente d'un coursier")).toBe(true);
    expect(s.shows('à r-1'), 'never his technical number').toBe(false);
    s.unmount();
  });

  it('a course’s page: the same name, « Appeler » its rider and « Voir la commande », which asks for THAT order', async () => {
    wire(tableau);
    const demandes: string[] = [];
    const s = await mountEcran(<SZoneCoursiers onVoirCommande={(id) => demandes.push(id)} />);
    await s.settle();
    await pageCourse(s, O1);
    expect(suiteDe(s, REF1), ecran(s)).toBeDefined();
    expect(coupes(s, O1), 'the long number is there to read out, whole').toEqual([false]);
    expect(s.shows('Confiée à Issa')).toBe(true);
    await s.press('Appeler Issa');
    expect(Linking.opened).toEqual([COMPOSE]);
    await s.press(VOIR);
    expect(demandes).toEqual([O1]);
    s.unmount();
  });

  it('a course nobody has: « Voir la commande », and no call to a rider there is not', async () => {
    wire(tableau);
    const demandes: string[] = [];
    const s = await mountEcran(<SZoneCoursiers onVoirCommande={(id) => demandes.push(id)} />);
    await s.settle();
    await pageCourse(s, O3);
    expect(s.canPress('Appeler Issa')).toBe(false);
    await s.press(VOIR);
    expect(demandes).toEqual([O3]);
    s.unmount();
  });
});

describe('« Livraisons » → « À régler »', () => {
  const regler = async (init: Partial<Parameters<typeof livreLeviers>[0]>): Promise<{ s: Screen; livre: LivreLeviers; demandes: string[] }> => {
    const livre = livreLeviers({ cle: CLE, at: T, riders: [moussa, issa], ...init });
    wire(livre.routes);
    const demandes: string[] = [];
    const s = await mountEcran(<SZoneCoursiers onVoirCommande={(id) => demandes.push(id)} />);
    await attendre(s, () => s.shows('Codes bloqués') && livre.lectures() > 0, 'the desk read Séra');
    return { s, livre, demandes };
  };

  it('a locked code says « Appelez la cliente et le coursier »: the rider’s number is there, and the way to the order that holds hers', async () => {
    const { s, livre, demandes } = await regler({ bloques: [{ assignmentId: 'asg-1', riderId: 'r-1', orderIds: [O1], depuis: T }] });
    await attendre(s, () => s.shows('Appelez la cliente et le coursier avant de débloquer.'), 'the locked code');
    expect(suiteDe(s, REF1), ecran(s)).toBe(O1);
    expect(coupes(s, O1), 'read out from here: whole').toEqual([false]);
    await s.press('Appeler Issa');
    expect(Linking.opened).toEqual([COMPOSE]);
    await s.press(VOIR);
    expect(demandes).toEqual([O1]);
    expect(livre.appels, 'neither one unlocks anything').toEqual([]);
    s.unmount();
  });

  it('a locked parcel of two orders names both', async () => {
    const { s, demandes } = await regler({ bloques: [{ assignmentId: 'asg-1', riderId: 'r-1', orderIds: [O1, O2], depuis: T, verrou: 'pickup_check' }] });
    await attendre(s, () => s.shows('Vérification au ramassage'), 'the locked check');
    expect([suiteDe(s, REF1), suiteDe(s, REF2)], ecran(s)).toEqual([O1, O2]);
    await s.press(VOIR);
    expect(demandes, 'the way opens the first of them; the second is named right here').toEqual([O1]);
    s.unmount();
  });

  it('a passage to fix, and a second passage: the same name, call and way', async () => {
    const { s, demandes } = await regler({
      aPasser: [{ assignmentId: 'asg-1', orderId: O1, riderId: 'r-1', taskId: 't-1', reasonCode: 'honest_absence', recordedAt: T }],
      enDeuxieme: [{ assignmentId: 'asg-2', orderId: O2, riderId: 'r-1', taskId: 't-2', passage: 2, window: FENETRE }],
    });
    await attendre(s, () => s.canPress('Fixer le passage'), 'the passage to fix');
    expect([suiteDe(s, REF1), suiteDe(s, REF2)], ecran(s)).toEqual([O1, O2]);
    await s.press(VOIR, 0);
    await s.press(VOIR, 1);
    expect(demandes).toEqual([O1, O2]);
    await s.press('Appeler Issa', 0);
    await s.press('Appeler Issa', 1);
    expect(Linking.opened).toEqual([COMPOSE, COMPOSE]);
    s.unmount();
  });
});

/* ── Finances ── */

const SPLIT = {
  sellerBasePrice: 10_000, sellerFundedCommission: 1_000, resellerMarkup: 1_500, deliveryFee: 1_000,
  productSubtotal: 11_500, buyerTotal: 12_500, sellerPlatformFee: 0, sellerNet: 9_000, resellerPlatformFee: 0, resellerNet: 2_500,
};
const ligneShop = (orderId: string, extra: Record<string, unknown> = {}) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-02T08:00:00.000Z',
  contact: { phone: '70123456', quartier: 'Zogona', repere: 'Face à la pharmacie' },
  productVersionId: 'pv-7c1e90aa', zoneTo: 'Zogona', remboursement: null, aVerifier: null,
  refusParAcheteuse: false, colis: null, signalement: null, ...extra,
});
const BLOQUE = { remboursement: { etat: 'bloque', raison: 'sans_confirmation' }, aVerifier: { coupees: 0, elements: [{ classe: 'stuck_remboursement', le: '2026-12-02T09:00:00.000Z' }] } };
const vendue = (orderId: string) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-02T08:00:00.000Z', productVersionId: 'pv-7c1e90aa', zoneTo: 'Zogona', split: SPLIT, livree: false, obligations: [],
});
const shop = (rows: readonly Record<string, unknown>[], ventes: readonly string[] = [O1]): Route[] => [
  (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: ventes.map(vendue) } as never } : null),
  (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: rows } as never } : null),
  (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
];

describe('« Finances »', () => {
  it('a sale, its page and a refund: the order by its short name, the long number under it', async () => {
    wire([...tableau, ...shop([ligneShop(O2, BLOQUE)])]);
    let s = await mountEcran(<SGainsReel vue="ventes" onVoirCommande={() => undefined} />);
    await attendre(s, () => s.shows(O1), 'the sales');
    expect(suiteDe(s, REF1), ecran(s)).toBe(O1);
    await s.press(O1);
    expect(s.shows('Détail financier')).toBe(true);
    expect(s.shows(`${REF1} · Commande du 2 déc. 2026`), ecran(s)).toBe(true);
    expect(s.shows(O1), 'the long number too').toBe(true);
    s.unmount();

    s = await mountEcran(<SGainsReel vue="remboursements" onVoirCommande={() => undefined} />);
    await attendre(s, () => s.shows(O2), 'the refunds');
    expect(suiteDe(s, REF2), ecran(s)).toBe(O2);
    s.unmount();
  });

  it('a sale’s page names its rider only once that rider said yes: one only asked is not its rider', async () => {
    wire([...tableau, ...shop([], [O1, O2, O3])]);
    const cas: readonly [string, string, string][] = [
      [O1, 'he accepted', 'Coursier : Issa'],
      [O2, 'he was asked, and has not answered', 'Coursier pas encore connu ici.'],
      [O3, 'no rider has it', 'Coursier pas encore connu ici.'],
    ];
    for (const [orderId, quoi, phrase] of cas) {
      const s = await mountEcran(<SGainsReel vue="ventes" onVoirCommande={() => undefined} />);
      await attendre(s, () => s.shows(orderId), 'the sales');
      await s.press(orderId);
      await attendre(s, () => s.shows(phrase), `${quoi}: « ${phrase} »`);
      if (orderId !== O1) expect(s.shows('Issa'), `${quoi} — ${ecran(s)}`).toBe(false);
      s.unmount();
    }
  });
});

/* ── Vue d'ensemble ── */

describe('« Vue d’ensemble »', () => {
  it('a sale to treat carries the same name under its product; one recorded without a product name is called by it, never by its long number', async () => {
    storage({ 'boutik.operateur.cle': 'cle-ops', 'boutik.coursiers.cle': CLE, 'boutik.livraisons.cle': 'cle-c' });
    const vente = (orderId: string, productName: string) => ({
      orderId, productVersionId: 'pv-7c1e90aa', productName, productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: '2026-12-24T07:00:00.000Z', zoneTo: 'Zogona', sellerBasePrice: 9_000, supplierId: 'sup-1', supplierResolved: true,
      registeredAt: '2026-12-24T07:00:01.000Z', fulfillment: {},
    });
    cabler([
      ...tableau, ...shop([]),
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [vente(O4, 'Pagne wax'), vente(O3, '')] } as never } : null),
      (p) => (p === '/offers/inventaire' ? { status: 200, json: { items: [], asOf: T } as never } : null),
    ], [...SERA_SERVI, ...SHOP_SERVI]);
    const s = await mountEcran(<SAccueilReel d={() => {}} opsKey="cle-ops" />);
    await attendre(s, () => s.shows('Pagne wax'), 'the sales to treat');
    expect(suiteDe(s, 'Pagne wax'), ecran(s)).toBe(REF4);
    expect(s.texts().filter((x) => x === REF3), 'said once: it is the title').toHaveLength(1);
    for (const long of [O4, O3, 'pv-7c1e90aa']) expect(s.shows(long), ecran(s)).toBe(false);
    s.unmount();
  });
});

/* ── Commandes ── */

describe('« Commandes »: an order his book does not hold, and a bag', () => {
  it('found by a search and in no book: the short name first, the long number whole under it', async () => {
    storage({ 'boutik.operateur.cle': 'cle-ops', 'boutik.livraisons.cle': 'cle-c' });
    wire([
      ...shop([ligneShop(O2, { state: 'payment_failed' })], []),
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
      (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.type('3D4E5F', 'Rechercher une commande');
    await attendre(s, () => s.shows(REF2), 'the order found');
    expect(suiteDe(s, REF2), ecran(s)).toBe(O2);
    expect(coupes(s, O2)).toEqual([false]);
    s.unmount();
  });
});

/* ── Incidents ── */

describe('« Incidents »', () => {
  const CODE = ouverte('drop_code_locked', O1, T);
  const COLIS = { ...ouverte('ready_package_no_task', O2, T), packageId: 'pkg-2', orderIds: [O2, O3] };

  it('an alert: « Commande A7F877 » in the list and on its page, the long number under it, and « Voir la commande »', async () => {
    const h = livreHistorique(CLE, [CODE, COLIS]);
    cabler([h.route, ...shop([])], ['/ops/alertes', ...SHOP_SERVI]);
    const demandes: string[] = [];
    const s = await mountEcran(<SZoneIncidents onVoirCommande={(id) => demandes.push(id)} />);
    await attendre(s, () => s.shows('Code de la cliente bloqué'), 'the alerts');
    expect(s.shows('Commande A7F877'), ecran(s)).toBe(true);
    expect(s.shows('Colis de 2 commandes · commande 3D4E5F'), ecran(s)).toBe(true);
    await ouvrirAlerte(s, 'Code de la cliente bloqué');
    expect(s.shows('Commande A7F877'), ecran(s)).toBe(true);
    expect(s.shows(O1), 'the long number, to read out').toBe(true);
    await s.press(VOIR);
    expect(demandes).toEqual([O1]);
    s.unmount();
  }, 20_000);

  it('an alert already seen says the same name, on its row and its page', async () => {
    const h = livreHistorique(CLE, [vue('drop_code_locked', O1, T, '2026-12-24T09:00:00.000Z')]);
    cabler([h.route, ...shop([])], ['/ops/alertes', ...SHOP_SERVI]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => undefined} />);
    await attendre(s, () => s.canPress('Voir les alertes déjà vues'), 'the way to the history');
    await s.press('Voir les alertes déjà vues');
    await attendre(s, () => s.shows('Commande A7F877'), 'the seen alert by its short name');
    await s.press('Code de la cliente bloqué');
    expect(s.shows('Commande A7F877'), ecran(s)).toBe(true);
    expect(s.shows(O1), ecran(s)).toBe(true);
    s.unmount();
  }, 20_000);

  it('what Shop+ flags, and a message in retard: the same name, the long number under it', async () => {
    storage({ 'boutik.livraisons.cle': 'cle-c', 'boutik.operateur.cle': 'cle-ops' });
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    wire([
      ...shop([ligneShop(O1, BLOQUE)]),
      (p) => (p === '/fulfillment/retards'
        ? { status: 200, json: { retards: [{ orderId: O2, to: 'shop-plus', fact: 'accepted', since: T, retrying: true }], total: 1 } as never }
        : null),
    ]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => undefined} />);
    await attendre(s, () => s.shows(O2) && s.canPress('Voir les éléments à vérifier'), 'both lists');
    expect(suiteDe(s, REF2), ecran(s)).toBe(O2);
    expect(coupes(s, O2)).toEqual([false]);
    await s.press('Voir les éléments à vérifier');
    await attendre(s, () => s.shows(O1), 'the flagged order');
    expect(suiteDe(s, REF1), ecran(s)).toBe(O1);
    expect(coupes(s, O1), 'he reads it out to the payment company').toEqual([false]);
    s.unmount();
  }, 20_000);
});

/* ── Through his whole console ── */

describe('through the whole console', () => {
  it('Livraisons → the course → « Voir la commande »: Commandes opens on that order, by the same name', async () => {
    (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
    storage({ 'boutik.coursiers.cle': CLE, 'boutik.livraisons.cle': 'cle-c', 'boutik.operateur.cle': 'cle-ops' });
    const commande = (orderId: string, productName: string) => ({
      orderId, productVersionId: 'pv-7c1e90aa', productName, productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: '2026-12-24T07:00:00.000Z', zoneTo: 'Zogona', sellerBasePrice: 9_000, supplierId: 'sup-1', supplierResolved: true,
      registeredAt: '2026-12-24T07:00:01.000Z', fulfillment: { acceptedAt: '2026-12-24T07:10:00.000Z', readyAt: '2026-12-24T07:40:00.000Z' },
    });
    cabler([
      ...tableau,
      ...shop([ligneShop(O1), ligneShop(O2)]),
      (p) => (p === '/ops/alertes' ? { status: 200, json: { ok: true, alertes: [] } } : null),
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [commande(O1, 'Pagne wax'), commande(O2, 'Bazin riche')] } as never } : null),
      (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [{ ...carteAvecLieu('sup-1'), name: 'Awa Tissus' }] } } : null),
      (p) => (p === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
      (p) => (p === '/fulfillment/retards' ? { status: 200, json: { retards: [], total: 0 } } : null),
      (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
    ], [...SERA_SERVI, ...SHOP_SERVI]);
    const s = await mountEcran(<AppV2 />);
    // The shell boots on a real ¾ s timer before the Dock shows.
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    await s.settle();
    await ouvrir(s, 'Livraisons');
    await attendre(s, () => s.canPress('Courses'), 'the riders desk');
    await pageCourse(s, O1);
    await s.press(VOIR);
    await attendre(s, () => s.shows('Pagne wax'), 'Commandes opened the order');
    await confierArrive(s);
    expect(s.shows(REF1), ecran(s)).toBe(true);
    expect(s.shows('Bazin riche'), 'the page is the order, not the list').toBe(false);
    expect(s.canPress('Retour')).toBe(true);
    s.unmount();
  }, 30_000);
});
