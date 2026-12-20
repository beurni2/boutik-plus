import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { fenetre } from './doubles/react-native';
import { ouvrir } from './console-nav';
import { SGainsReel, type VueFinances } from '../src/gains/screen';
import { SCommandesReel } from '../src/commandes/screen';
import { AppV2 } from '../src/v2/AppV2';
import { formatF } from '../src/v2/money';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 5a: FINANCES (F-62…F-64), driven ═══
 *
 * His paid sales as rows (F-62), each sale on its own page part by part
 * (F-63), the refunds Shop+ is carrying (F-64) — and the way out from either
 * to the order itself in Commandes. Both reads ride ONE key C: the sales from
 * `/checkout/gains`, the refunds from Shop+'s own order rows
 * (`/checkout/dispatch`). Only `globalThis.fetch` and `localStorage` are
 * doubled; every answer is held to the recorded forms of the real doors.
 *
 * The four questions: the tree survives every tap · the row, « Retour » and
 * « Voir la commande » are pressable AND land somewhere · a failed read leaves
 * « Réessayer », and the retry recovers · Commandes really opens the order.
 *
 * WHAT IT MAY NEVER CLAIM: appearance — the harness bound (test/rendu.tsx).
 */

const CLE_C_SLOT = 'boutik.livraisons.cle';
const OPS_SLOT = 'boutik.operateur.cle';

const SPLIT = {
  sellerBasePrice: 10_000, sellerFundedCommission: 1_000, resellerMarkup: 1_500, deliveryFee: 1_000,
  productSubtotal: 11_500, buyerTotal: 12_500, sellerPlatformFee: 0, sellerNet: 9_000,
  resellerPlatformFee: 0, resellerNet: 2_500,
};
const gain = (orderId: string, jour: string, livree = false) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: `2026-12-0${jour}T08:00:00.000Z`,
  productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', split: SPLIT, livree, obligations: [],
});
/** One of Shop+'s order rows, as `/checkout/dispatch` answers it — in the
 *  real door's recorded forms: a refund that is done leaves the order
 *  « refunded » with its contact held back; a blocked one always carries its
 *  « à vérifier » alert (stuck_remboursement). */
type Remb = { etat: 'en_cours' | 'fait' | 'rien' } | { etat: 'bloque'; raison: 'sans_confirmation' } | null;
const ligneShop = (orderId: string, jour: string, remboursement: Remb) => {
  const fait = remboursement?.etat === 'fait';
  return {
    ok: true, exists: true, orderId, state: fait ? 'refunded' : 'confirmed', createdAt: `2026-12-0${jour}T08:00:00.000Z`,
    contact: fait ? null : { phone: '70123456', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
    ...(fait ? { contactMasque: true } : {}),
    productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', remboursement,
    aVerifier: remboursement?.etat === 'bloque'
      ? { coupees: 0, elements: [{ classe: 'stuck_remboursement', le: `2026-12-0${jour}T09:00:00.000Z` }] }
      : null,
    refusParAcheteuse: false, colis: null, signalement: null,
  };
};

const gains = (rows: () => unknown[]): Route =>
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: rows() as never } } : null);
const dispatch = (rows: () => unknown[]): Route =>
  (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: rows() as never } } : null);

const BLOQUE = 'Le service de paiement n\'a pas encore confirmé ce remboursement. Appelez le service de paiement avec ce numéro de commande.';

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  storage({ [CLE_C_SLOT]: 'cle-c-test' });
  fenetre.largeur = 360;
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  fenetre.largeur = 360;
});

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Holds every request to one path until released — the network a slow phone
 *  lives on. Wraps the wired fetch; nothing of the app is touched. */
function retenir(chemin: string): { lacher: () => void } {
  const reel = globalThis.fetch;
  let lacher: () => void = () => undefined;
  const porte = new Promise<void>((r) => { lacher = r; });
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (new URL(input, 'http://x').pathname === chemin) await porte;
    return reel(input, init);
  };
  return { lacher: () => lacher() };
}

/** Mounts Finances on one view, with a way to switch it and a record of « Voir la commande ». */
async function finances(vue: VueFinances = 'ventes') {
  const demandes: string[] = [];
  let changer: (v: VueFinances) => void = () => undefined;
  function Hote() {
    const [v, setV] = React.useState<VueFinances>(vue);
    changer = setV;
    return <SGainsReel vue={v} onVoirCommande={(id) => demandes.push(id)} />;
  }
  const screen = await mountEcran(<Hote />);
  await screen.settle();
  return {
    screen,
    demandes,
    vers: async (v: VueFinances) => {
      await act(async () => changer(v));
      await screen.settle();
    },
  };
}

describe('F-62 / F-63 — a paid sale, then its own page', () => {
  it('the row says paid and delivered; its page shows each part and where it stands; « Voir la commande » asks for THAT order; Retour comes back', async () => {
    wire([
      gains(() => [gain('ord-livree', '3', true), gain('ord-route', '2')]),
      dispatch(() => [ligneShop('ord-route', '2', null), ligneShop('ord-livree', '3', null)]),
    ]);
    const { screen, demandes } = await finances();
    await attendre(screen, () => screen.shows('ord-livree'), 'the sales list arrived');

    // F-62 — each row: paid (always: Shop+ serves only confirmed sales), delivered only when Séra said so
    expect(screen.texts().filter((x) => x === 'Paiement confirmé')).toHaveLength(2);
    expect(screen.texts().filter((x) => x === 'Livrée par Séra')).toHaveLength(1);
    expect(screen.texts().filter((x) => x === formatF(12_500))).toHaveLength(2);
    expect(screen.texts().filter((x) => x.startsWith('ord-')), 'newest sale first').toEqual(['ord-livree', 'ord-route']);

    // F-63 — the row opens its own page
    await screen.press('ord-route');
    expect(screen.shows('Détail financier'), `the sale's page did not open: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Commande du 2 déc. 2026'), 'the day as people say it').toBe(true);
    expect(screen.shows('Le service de paiement a confirmé tout le paiement.')).toBe(true);
    for (const [ligne, montant] of [
      ['La cliente a payé', formatF(12_500)],
      ['Sous-total des produits', formatF(11_500)],
      ['Part du fournisseur', formatF(9_000)],
      ['Part de la revendeuse', formatF(2_500)],
      ['Livraison', formatF(1_000)],
    ] as const) {
      const tx = screen.texts();
      const i = tx.indexOf(ligne);
      expect(i, `${ligne} missing: ${JSON.stringify(tx)}`).toBeGreaterThanOrEqual(0);
      expect(tx[i + 1], `${ligne} carries the wrong figure`).toBe(montant);
    }
    // the pack's reading order: paid, sub-total, supplier, reseller, (fees), delivery
    const ordre = ['La cliente a payé', 'Sous-total des produits', 'Part du fournisseur', 'Part de la revendeuse', 'Livraison'].map((l) => screen.texts().indexOf(l));
    expect([...ordre].sort((x, y) => x - y)).toEqual(ordre);
    // today's rate is zero: no fee line names a charge that does not exist
    expect(screen.shows('Frais côté fournisseur')).toBe(false);
    expect(screen.shows('Frais côté revendeuse')).toBe(false);
    // where it stands
    expect(screen.shows('Pas encore livrée.')).toBe(true);
    // the list is gone while the page is open: one thing at a time
    expect(screen.shows('ord-livree')).toBe(false);

    await screen.press('Voir la commande');
    expect(demandes).toEqual(['ord-route']);

    await screen.press('Retour');
    expect(screen.shows('ord-livree'), 'Retour did not return to the list').toBe(true);
    expect(screen.shows('Détail financier')).toBe(false);

    // the delivered sale's page says so with the badge, not « pas encore »
    await screen.press('ord-livree');
    expect(screen.shows('Pas encore livrée.')).toBe(false);
    expect(screen.texts().filter((x) => x === 'Livrée par Séra')).toHaveLength(1);
    screen.unmount();
  });

  it('switching to the refunds closes the sale’s page — coming back finds the list, not a stale page', async () => {
    wire([gains(() => [gain('ord-a', '3')]), dispatch(() => [])]);
    const { screen, vers } = await finances();
    await attendre(screen, () => screen.shows('ord-a'), 'the sales list arrived');
    await screen.press('ord-a');
    expect(screen.shows('Détail financier')).toBe(true);
    await vers('remboursements');
    expect(screen.shows('Détail financier')).toBe(false);
    expect(screen.shows('Aucun remboursement chez Shop+ pour l’instant.')).toBe(true);
    await vers('ventes');
    expect(screen.shows('Détail financier')).toBe(false);
    expect(screen.canPress('ord-a')).toBe(true);
    screen.unmount();
  });
});

describe('review fixes — the rider line, the two reads, the key, a page that loses its sale', () => {
  const T = '2026-12-03T09:00:00.000Z';
  const planche = {
    ok: true,
    board: {
      queued: [],
      riders: [{ riderId: 'r-awa', displayName: 'Awa', phoneAlias: '70 00 00 00', certified: true, assignable: false,
        shift: { status: 'on_shift', startedAt: T, confirmedBy: 'founder' }, privacyAck: { ackAt: T, noticeVersion: 'v1' } }],
      assignments: [{ assignmentId: 'asg-ord-route', taskId: 'task-ord-route', orderId: 'ord-route', riderId: 'r-awa', status: 'acknowledged',
        assignedAt: T, ackDeadline: T, correlationId: 'corr-ord-route', dispatcherId: 'founder', lease: { riderId: 'r-awa', taskId: 'task-ord-route', version: 1 } }],
      aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
    },
  };

  it('a sale on its way names its rider as its rider — never « Livrée par » before Séra delivered it', async () => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage({ [CLE_C_SLOT]: 'cle-c-test', 'boutik.coursiers.cle': 'cle-sera' });
    wire([
      gains(() => [gain('ord-route', '3')]),
      dispatch(() => []),
      (path) => (path === '/ops/board' ? { status: 200, json: planche as never } : null),
    ]);
    try {
      const { screen } = await finances();
      await attendre(screen, () => screen.canPress('ord-route'), 'the sale listed');
      await screen.press('ord-route');
      expect(screen.shows('Coursier : Awa'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows('Livrée par Awa')).toBe(false);
      expect(screen.shows('Pas encore livrée.')).toBe(true);
      screen.unmount();
    } finally {
      delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    }
  });

  it('the sales never wait for Shop+’s order rows: listed while that read is still on its way', async () => {
    wire([gains(() => [gain('ord-a', '3')]), dispatch(() => [ligneShop('ord-b', '2', { etat: 'en_cours' })])]);
    const lent = retenir('/checkout/dispatch');
    const { screen, vers } = await finances();
    await attendre(screen, () => screen.canPress('ord-a'), 'the sales listed before the order rows answered');
    await vers('remboursements');
    expect(screen.shows('Lecture des commandes…'), 'the refunds say they are still being read').toBe(true);
    lent.lacher();
    await attendre(screen, () => screen.shows('Remboursement en cours'), 'the refunds once Shop+ answered');
    screen.unmount();
  });

  it('a refused key is forgotten only if it is still the one stored: a key saved meanwhile stays', async () => {
    wire([
      (path) => (path === '/checkout/gains' ? { status: 401, json: { error: 'unauthorized' } } : null),
      dispatch(() => []),
    ]);
    const lent = retenir('/checkout/gains');
    const { screen } = await finances();
    // another room saves a new key C while the old one is being refused
    localStorage.setItem(CLE_C_SLOT, 'cle-c-nouvelle');
    lent.lacher();
    await attendre(screen, () => screen.canPress('Ouvrir'), 'the door after the refusal');
    expect(localStorage.getItem(CLE_C_SLOT), 'the new key survived').toBe('cle-c-nouvelle');
    screen.unmount();
  });

  it('a sale opened while « Actualiser la liste » was on its way: a read without it closes its page', async () => {
    let encore = true;
    wire([gains(() => (encore ? [gain('ord-a', '3')] : [])), dispatch(() => [])]);
    const { screen } = await finances();
    await attendre(screen, () => screen.canPress('ord-a'), 'the sale listed');
    const lent = retenir('/checkout/gains');
    encore = false;
    await screen.press('Actualiser la liste');
    await screen.press('ord-a');
    expect(screen.shows('Détail financier')).toBe(true);
    lent.lacher();
    await attendre(screen, () => screen.shows('Pas encore de vente payée.'), 'the new read, without the sale');
    expect(screen.shows('Détail financier'), 'no page stays open on a sale that left').toBe(false);
    // …and none comes back by itself when the sale returns on a later read
    encore = true;
    await screen.press('Actualiser la liste');
    await attendre(screen, () => screen.canPress('ord-a'), 'the sale back on the list');
    expect(screen.shows('Détail financier'), 'the old page did not stay armed').toBe(false);
    screen.unmount();
  });

  it('a sale open when the key is refused: the door, and after the right key the list — not the old page', async () => {
    let refuser = false;
    wire([
      (path) =>
        path === '/checkout/gains'
          ? refuser ? { status: 401, json: { error: 'unauthorized' } } : { status: 200, json: { ok: true, gains: [gain('ord-a', '3')] as never } }
          : null,
      dispatch(() => []),
    ]);
    const { screen } = await finances();
    await attendre(screen, () => screen.canPress('ord-a'), 'the sale listed');
    const lent = retenir('/checkout/gains');
    refuser = true;
    await screen.press('Actualiser la liste');
    await screen.press('ord-a');
    lent.lacher();
    await attendre(screen, () => screen.canPress('Ouvrir'), 'the door');
    refuser = false;
    await screen.type('cle-c-test', 'Collez la clé Shop+');
    await screen.press('Ouvrir');
    await attendre(screen, () => screen.canPress('ord-a'), 'the list again');
    expect(screen.shows('Détail financier')).toBe(false);
    screen.unmount();
  });
});

describe('F-64 — the refunds Shop+ is carrying', () => {
  it('blocked first, then running, then done; « nothing to refund » is not a refund; a row opens its order', async () => {
    wire([
      gains(() => []),
      dispatch(() => [
        ligneShop('ord-fait', '5', { etat: 'fait' }),
        ligneShop('ord-rien', '6', { etat: 'rien' }),
        ligneShop('ord-cours', '3', { etat: 'en_cours' }),
        ligneShop('ord-bloque', '1', { etat: 'bloque', raison: 'sans_confirmation' }),
        ligneShop('ord-sans', '4', null),
      ]),
    ]);
    const { screen, demandes } = await finances('remboursements');
    await attendre(screen, () => screen.shows('ord-fait'), 'the refunds arrived');

    const ids = screen.texts().filter((x) => x.startsWith('ord-'));
    expect(ids, 'the order of the refunds').toEqual(['ord-bloque', 'ord-cours', 'ord-fait']);
    expect(screen.shows('Remboursement bloqué')).toBe(true);
    expect(screen.shows(BLOQUE)).toBe(true);
    expect(screen.shows('Remboursement en cours')).toBe(true);
    expect(screen.shows('Rien à rembourser')).toBe(false);
    // read only: nobody marks a refund by hand here
    expect(screen.shows('Le service de paiement confirme chaque remboursement')).toBe(true);

    await screen.press('ord-cours');
    expect(demandes).toEqual(['ord-cours']);
    screen.unmount();
  });

  it('a Shop+ read that fails leaves the sales whole; the refunds offer « Réessayer », and the retry recovers', async () => {
    let shopEnPanne = true;
    wire([
      gains(() => [gain('ord-a', '3')]),
      (path) =>
        path === '/checkout/dispatch'
          ? shopEnPanne
            ? { status: 503, json: { ok: false } }
            : { status: 200, json: { ok: true, orders: [ligneShop('ord-a', '3', { etat: 'en_cours' })] } }
          : null,
    ]);
    const { screen, vers } = await finances();
    await attendre(screen, () => screen.shows('ord-a'), 'the sales still arrive');
    expect(screen.shows('La liste n’est pas arrivée.'), 'the money list must not fail with the refunds').toBe(false);
    await screen.press('ord-a');
    expect(screen.shows('Détail financier'), 'a sale opens whatever Shop+ said about its refunds').toBe(true);
    await screen.press('Retour');

    await vers('remboursements');
    expect(screen.shows('La liste n’est pas arrivée.')).toBe(true);
    shopEnPanne = false;
    await screen.press('Réessayer');
    await attendre(screen, () => screen.shows('Remboursement en cours'), 'the retry brought the refunds');
    screen.unmount();
  });

  it('a Shop+ read its page cap cut short is said as partial — never « aucun remboursement »', async () => {
    wire([
      gains(() => []),
      (path, _b, search) =>
        path === '/checkout/dispatch'
          ? { status: 200, json: { ok: true, orders: [], next: `p${Number(search.get('cursor')?.slice(1) ?? '0') + 1}` } }
          : null,
    ]);
    const { screen } = await finances('remboursements');
    await attendre(screen, () => screen.shows('Lecture partielle'), 'the partial read is declared');
    expect(screen.shows('Aucun remboursement chez Shop+')).toBe(false);
    screen.unmount();
  });

  it('a refused key C sends him to the door and forgets the key this device held', async () => {
    wire([
      (path) => (path === '/checkout/gains' ? { status: 401, json: { error: 'unauthorized' } } : null),
      (path) => (path === '/checkout/dispatch' ? { status: 401, json: { error: 'unauthorized' } } : null),
    ]);
    const { screen } = await finances();
    await attendre(screen, () => screen.shows('Entrez la clé Shop+ pour voir les ventes payées et les remboursements.'), 'the door shows');
    expect(localStorage.getItem(CLE_C_SLOT)).toBeNull();
    expect(screen.canPress('Ouvrir')).toBe(true);
    screen.unmount();
  });
});

describe('« Voir la commande » lands on the order in Commandes', () => {
  const BASE = {
    productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-03T08:00:01.000Z', paidAt: '2026-12-03T08:00:00.000Z',
  };
  const commande = (orderId: string, productName: string) => ({ ...BASE, orderId, productVersionId: `pv-${orderId}`, productName });
  const livre: Route = (path) =>
    path === '/fulfillment/orders'
      ? { status: 200, json: { ok: true, orders: [commande('ord-a', 'Bazin riche'), commande('ord-b', 'Pagne wax')] as never } }
      : null;
  const contacts: Route = (path) =>
    path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;
  const preuve: Route = (path) =>
    path === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null;
  const dlq: Route = (path) =>
    path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null;

  it('Commandes opens the asked order on its own page, and Retour leaves it for the list', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    wire([livre, contacts, preuve]);
    const screen = await mountEcran(<SCommandesReel ouvrir="ord-b" />);
    await screen.settle();
    await attendre(screen, () => screen.canPress('Retour'), 'the asked order opened on its page');
    expect(screen.shows('Pagne wax')).toBe(true);
    expect(screen.shows('Bazin riche'), 'only the asked order: the list is behind the page').toBe(false);
    await screen.press('Retour');
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });

  it('an asked order the book does not hold: said as not in his list — never « a quitté la liste »', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    wire([livre, contacts, preuve]);
    const screen = await mountEcran(<SCommandesReel ouvrir="ord-ailleurs" />);
    await attendre(screen, () => screen.shows('Cette commande n’est pas dans la liste de vos commandes.'), 'the sentence for an order not in the book');
    expect(screen.shows('Cette commande a quitté la liste.')).toBe(false);
    expect(screen.shows('Bazin riche'), 'the list is there').toBe(true);
    screen.unmount();
  });

  it('through the whole console: Finances → a sale → « Voir la commande » → that order in Commandes', async () => {
    storage({ [OPS_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c-test' });
    wire([livre, contacts, preuve, dlq, gains(() => [gain('ord-b', '3')]), dispatch(() => [ligneShop('ord-b', '3', null)])]);
    const screen = await mountEcran(<AppV2 />);
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    await screen.settle();
    await ouvrir(screen, 'Finances');
    await attendre(screen, () => screen.canPress('ord-b'), 'the sale is listed in Finances');
    expect(screen.canPress('Remboursements'), 'the Finances segment offers the refunds').toBe(true);
    await screen.press('ord-b');
    await screen.press('Voir la commande');
    await attendre(screen, () => screen.shows('Pagne wax'), 'Commandes opened the order');
    expect(screen.shows('Bazin riche'), 'the page is the order, not the list').toBe(false);
    expect(screen.shows('Détail financier')).toBe(false);

    // Finances from the menu opens on the paid sales, even after a visit to the refunds.
    await ouvrir(screen, 'Finances');
    await screen.press('Remboursements');
    await attendre(screen, () => screen.shows('Le service de paiement confirme chaque remboursement'), 'the refunds view');
    await ouvrir(screen, 'Commandes');
    await ouvrir(screen, 'Finances');
    await attendre(screen, () => screen.canPress('ord-b'), 'Finances opened on the sales');
    screen.unmount();
  });
});
