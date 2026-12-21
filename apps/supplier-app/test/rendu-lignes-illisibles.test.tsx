import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { SGainsReel } from '../src/gains/screen';
import { SZoneIncidents } from '../src/incidents/zone';
import { SZoneFonds } from '../src/fonds/zone';
import { SAccueilReel } from '../src/accueil/screen';
import { livreFondsSubstitut, reclamation } from './livre-fonds-substitut';

/**
 * ═══ RENDU-RÉEL — LIGNES-ILLISIBLES: a line that could not be read is counted and said ═══
 *
 * A line the console could not read — an order of his book, a sale, a row of
 * Shop+'s — used to vanish without a word: the list looked whole, and a list
 * whose only lines were unreadable said it was empty. Now each read counts
 * what it set aside, and every screen that shows one of these lists says how
 * many lines are missing from it; a list that looks empty never says it is
 * empty while lines are missing, and Home calls its figures incomplete.
 *
 * Only `fetch` and the browser storage are doubled. The Shop+ rows keep the
 * forms Shop+'s own suite recorded: the unreadable ones carry a date that is
 * not a date, which the real door's field types allow and this console's
 * strict reading refuses. Shop+'s doors are matched by the end of their path
 * (…/gains, …/dispatch, …/dlq); every answer is still checked against Shop+'s
 * recordings on its full path. Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'cle-ops';
const CLE_C = 'cle-c';
const UNE = "Une ligne n'a pas pu être lue : elle n'est pas dans cette liste.";
const DEUX = "2 lignes n'ont pas pu être lues : elles ne sont pas dans cette liste.";
const PARTIELLE = 'Une partie des informations n’a pas pu être lue. Chaque commande est rangée d’après votre carnet.';

const T = '2026-11-02T07:00:00.000Z';
const commande = (orderId: string, productName: string) => ({
  orderId, productVersionId: `pv-${orderId}`, productName, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Gounghin', sellerBasePrice: 10_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
});
/** A record the book never wrote whole: no price, no supplier, no dates. */
const CASSEE = { orderId: 'ord-cassee', productName: 'Ligne cassée' };

const carnet = (orders: readonly unknown[]): Route[] => [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders as never } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

const SPLIT = {
  sellerBasePrice: 10_000, sellerFundedCommission: 1_000, resellerMarkup: 1_500, deliveryFee: 1_000,
  productSubtotal: 11_500, buyerTotal: 12_500, sellerPlatformFee: 0, sellerNet: 9_000,
  resellerPlatformFee: 0, resellerNet: 2_500,
};
const gain = (orderId: string, createdAt = '2026-12-02T08:00:00.000Z') => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt,
  productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', split: SPLIT, livree: false, obligations: [],
});
const ligneShop = (orderId: string, remboursement: unknown = null, createdAt = '2026-12-02T08:00:00.000Z') => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt,
  contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: 'pv', zoneTo: 'Gounghin', remboursement, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
});
const PAS_UNE_DATE = 'pas une date';

const gains = (rows: readonly unknown[]): Route => (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: rows as never } } : null);
const dispatch = (rows: readonly unknown[]): Route => (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: rows as never } } : null);
const dlqVide: Route = (p, _b, s) => (p.endsWith('/dlq') && s.toString() === 'compte=1' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null);

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
});

describe('LIGNES-ILLISIBLES — Commandes says how many lines of his book could not be read', () => {
  it('one unreadable order among two: the sentence stands above the list, and the two read orders are there', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(carnet([commande('ord-1', 'Bazin riche'), CASSEE, commande('ord-2', 'Pagne tissé')]));
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    const tx = s.texts();
    expect(tx, `On screen: ${JSON.stringify(tx)}`).toContain(UNE);
    expect(tx.indexOf(UNE), 'above the list').toBeLessThan(tx.indexOf('ord-1'));
    expect(s.shows('ord-2')).toBe(true);
    expect(s.shows('Ligne cassée')).toBe(false);
    s.unmount();
  });

  it('a book whose only lines are unreadable never says it is empty', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(carnet([CASSEE, { ...CASSEE, orderId: 'ord-cassee-2' }]));
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(s.shows(DEUX), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows("Aucune commande pour l'instant. Chaque vente payée arrive ici."), 'never « empty » over two missing lines').toBe(false);
    s.unmount();
  });

  it('a Shop+ row it could not read makes the page say part of the information is missing', async () => {
    storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C });
    wire([...carnet([commande('ord-1', 'Bazin riche')]), gains([]), dispatch([ligneShop('ord-1'), ligneShop('ord-x', null, PAS_UNE_DATE)]), dlqVide]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(s.shows(PARTIELLE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });
});

describe('LIGNES-ILLISIBLES — Finances says how many sales and Shop+ rows could not be read', () => {
  beforeEach(() => {
    storage({ 'boutik.livraisons.cle': CLE_C });
  });

  it('« Ventes »: one unreadable sale among two — the sentence, then the sale that was read', async () => {
    wire([gains([gain('ord-lue'), gain('ord-x', PAS_UNE_DATE)]), dispatch([])]);
    const s = await mountEcran(<SGainsReel vue="ventes" onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows('ord-lue'), 'the sale that was read');
    expect(s.shows(UNE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.texts().indexOf(UNE)).toBeLessThan(s.texts().indexOf('ord-lue'));
    s.unmount();
  });

  it('« Ventes »: only unreadable sales — never « pas encore de vente »', async () => {
    wire([gains([gain('ord-x', PAS_UNE_DATE), gain('ord-y', PAS_UNE_DATE)]), dispatch([])]);
    const s = await mountEcran(<SGainsReel vue="ventes" onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows(DEUX), 'the two missing sales said');
    expect(s.shows('Pas encore de vente payée. Chaque vente payée arrive ici.')).toBe(false);
    s.unmount();
  });

  it('« Remboursements »: only an unreadable Shop+ row — never « aucun remboursement »', async () => {
    wire([gains([]), dispatch([ligneShop('ord-x', { etat: 'en_cours' }, PAS_UNE_DATE)])]);
    const s = await mountEcran(<SGainsReel vue="remboursements" onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows(UNE), 'the missing row said');
    expect(s.shows('Aucun remboursement chez Shop+ pour l’instant.')).toBe(false);
    s.unmount();
  });
});

describe('LIGNES-ILLISIBLES — Incidents « À vérifier » never says « rien » over a row it could not read', () => {
  it('one unreadable Shop+ row: the sentence, no « rien à vérifier », no count', async () => {
    storage({ 'boutik.livraisons.cle': CLE_C });
    wire([dispatch([ligneShop('ord-lue'), ligneShop('ord-x', null, PAS_UNE_DATE)]), dlqVide]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows(UNE), 'the missing row said');
    expect(s.shows('Shop+ ne signale rien à vérifier.')).toBe(false);
    s.unmount();
  });
});

describe('LIGNES-ILLISIBLES — the fund room says a row was not read beside a refund it could not find', () => {
  it('a seller claim whose Shop+ row is the unreadable one: not in the list read, and one line could not be read', async () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
    storage({ 'boutik.fonds.cle': 'cle-fonds', 'boutik.livraisons.cle': CLE_C });
    const livre = livreFondsSubstitut({
      cle: 'cle-fonds',
      claims: [reclamation({ orderId: 'ord-x', faute: 'seller', etat: 'opened', ouverteLe: '2026-11-10T01:00:00.000Z' })],
      mode: 'pages',
    });
    wire([livre.route, dispatch([ligneShop('ord-autre'), ligneShop('ord-x', null, PAS_UNE_DATE)])]);
    const s = await mountEcran(<SZoneFonds />);
    await attendre(s, () => s.shows('ord-x'), 'the claim');
    await s.press('ord-x');
    const INTROUVABLE = "Cette commande n'est pas dans la liste lue chez Shop+. Son remboursement ne peut donc pas être lu ici.";
    await attendre(s, () => s.shows(INTROUVABLE), 'its refund card');
    const tx = s.texts();
    expect(tx[tx.indexOf(INTROUVABLE) + 1], `On screen: ${JSON.stringify(tx)}`).toBe(UNE);
    s.unmount();
  });
});

describe('LIGNES-ILLISIBLES — Home calls its figures incomplete when a line could not be read', () => {
  const offresVides: Route = (p) => (p === '/offers/inventaire' ? { status: 200, json: { items: [], asOf: T } } : null);
  const planche: Route = (p) =>
    p === '/ops/board'
      ? { status: 200, json: { ok: true, board: { queued: [], riders: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {}, assignments: [] } } }
      : null;
  const aucuneReclamation: Route = (p) => (p === '/claims' ? { status: 200, json: { claims: [], nextBefore: null } } : null);
  const PARTIELS = 'Chiffres incomplets : une clé manque ici, ou une lecture a échoué. Le détail est dans Commandes.';
  const apres = (tx: readonly string[], label: string): string | undefined => tx[tx.indexOf(label) + 1];

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
    storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C, 'boutik.coursiers.cle': 'cle-sera', 'boutik.fonds.cle': 'cle-fonds' });
  });

  async function accueil(routes: Route[]): Promise<Screen> {
    wire(routes);
    const s = await mountEcran(<SAccueilReel d={() => {}} opsKey={OPS} />);
    await attendre(s, () => !s.shows('Séra et Shop+ sont encore en lecture : ces chiffres peuvent changer.'), 'the road facts landed');
    return s;
  }

  it('every read whole: no « incomplets » line (the fixture really is complete)', async () => {
    const s = await accueil([...carnet([commande('ord-1', 'Bazin riche')]), offresVides, gains([]), dispatch([ligneShop('ord-1')]), planche, aucuneReclamation]);
    expect(s.shows(PARTIELS), `On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(apres(s.texts(), 'Livraisons et ventes (Séra, Shop+)')).toMatch(/complète$/);
    s.unmount();
  });

  it('an unreadable order: the figures are called incomplete, the book read is « incomplète », and the queue never says « rien à traiter »', async () => {
    const s = await accueil([...carnet([CASSEE]), offresVides, gains([]), dispatch([]), planche, aucuneReclamation]);
    const tx = s.texts();
    expect(s.shows(PARTIELS), `On screen: ${JSON.stringify(tx)}`).toBe(true);
    expect(apres(tx, 'Commandes')).toMatch(/incomplète$/);
    expect(s.shows("Rien à traiter pour l'instant. Chaque vente payée arrive ici.")).toBe(false);
    s.unmount();
  });

  it('an unreadable sale from Shop+: the figures are called incomplete', async () => {
    const s = await accueil([...carnet([commande('ord-1', 'Bazin riche')]), offresVides, gains([gain('ord-x', PAS_UNE_DATE)]), dispatch([ligneShop('ord-1')]), planche, aucuneReclamation]);
    expect(s.shows(PARTIELS), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(apres(s.texts(), 'Livraisons et ventes (Séra, Shop+)')).toMatch(/incomplète$/);
    s.unmount();
  });
});
