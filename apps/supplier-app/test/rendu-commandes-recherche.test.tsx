import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — COMMANDE-RETROUVEE-1: A BUYER CALLS, HE FINDS HER ORDER ═══
 *
 * On her phone she reads « Réf. A7F877 »: the last six letters or digits of
 * the order's number, in capitals (Shop+'s one short reference). His console
 * showed the long number with exactly that end cut off, and had no way to
 * look for it. Now « Commandes » has one search field: her reference, her
 * phone number, the supplier, the product or the quartier.
 *
 * The four questions, for this slice:
 *   · did the tree survive — every search, « Effacer », the row's press, « Retour »;
 *   · is the primary act present, pressable and wired — the order found opens
 *     THAT order's page;
 *   · does what acts by itself leave a way out — nothing found says so, and
 *     says what to do next: his words again, her reference, or the Shop+ key;
 *   · can he reach the next step — back from the page the search still stands,
 *     and « Effacer » gives him back the tab he was on.
 *
 * An order she has not paid yet, or whose payment failed, is not in his book:
 * Shop+'s own rows (his key C) find it, and say why it is not there.
 *
 * Only `globalThis.fetch` and the browser storage are faked; every Shop+
 * answer is checked against the forms Shop+ recorded. Nothing here claims how
 * the list LOOKS.
 */

const OPS = 'boutik.operateur.cle';
const CLE_C = 'boutik.livraisons.cle';
const FONDS = 'boutik.fonds.cle';
const CHAMP = 'Rechercher une commande';
const RIEN = 'Aucune commande trouvée. Vérifiez ce que vous avez tapé.';
const SANS_NUMERO = 'Une commande terminée ne garde pas le numéro de la cliente. Tapez plutôt sa référence.';
const PAS_TOUT_LU = 'Pas trouvée, mais une partie n’a pas pu être lue.';
const RELIRE = 'Touchez « Actualiser la liste ».';
const SANS_CLE = 'Pas trouvée dans votre carnet. Pour chercher aussi chez Shop+, entrez la clé Shop+.';
const NUMERO_SANS_CLE = 'Sans la clé Shop+, le numéro des clientes n’est pas cherché.';
const PORTE = 'Collez la clé Shop+';
const ATTENDRE = 'Retrait en cours : attendez la fin pour chercher.';
const PAS_CONFIRME = 'Le paiement n’est pas encore confirmé. Dès qu’il l’est, la commande arrive dans votre carnet.';

const PAYE = '2026-12-20T07:00:00.000Z';
const BASE = {
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', sellerBasePrice: 9_000,
  supplierResolved: true, registeredAt: '2026-12-20T07:00:01.000Z', paidAt: PAYE,
};
/** Hers: « Réf. A7F877 » on her phone. */
const SA_COMMANDE = {
  ...BASE, orderId: 'ord-quote-8ef5bb44-41fd-4f73-b751-92db27a7f877', productVersionId: 'pv-1', productName: 'Bazin brodé',
  supplierId: 'F-0001', zoneTo: 'Patte d’Oie, Ouagadougou',
};
const UN_SAC = {
  ...BASE, orderId: 'ord-quote-11111111-2222-4333-8444-5555550000c1', productVersionId: 'pv-2', productName: 'Sac en cuir',
  supplierId: 'F-0002', zoneTo: 'Tampouy, Ouagadougou',
  fulfillment: { acceptedAt: '2026-12-20T07:10:00.000Z', readyAt: '2026-12-20T07:30:00.000Z' },
};
/** Delivered: Shop+ no longer hands out her number (`contactMasque`). */
const LIVREE = {
  ...BASE, orderId: 'ord-quote-99999999-2222-4333-8444-666666d00e42', productVersionId: 'pv-3', productName: 'Pagne tissé',
  supplierId: 'F-0001', zoneTo: 'Gounghin, Ouagadougou',
  fulfillment: {
    acceptedAt: '2026-12-18T07:10:00.000Z', readyAt: '2026-12-18T07:40:00.000Z',
    handedOverAt: '2026-12-18T08:00:00.000Z', deliveredAt: '2026-12-18T09:00:00.000Z',
  },
};
const CARNET = [SA_COMMANDE, UN_SAC, LIVREE];
const CARTES = [
  { supplierId: 'F-0001', name: 'Chez Aminata', phone: '70 11 22 33' },
  { supplierId: 'F-0002', name: 'Awa Couture', phone: '+226 76 44 55 66' },
];

/** One row of Shop+'s founder list, in the form Shop+ serves it. */
const ligne = (orderId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: PAYE,
  contact: { phone: '78 90 12 34', quartier: 'Patte d’Oie', repere: 'Face à la pharmacie' },
  productVersionId: 'pv-1', zoneTo: 'Patte d’Oie, Ouagadougou',
  remboursement: null, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
  ...over,
});
const LIGNES = [
  ligne(SA_COMMANDE.orderId),
  ligne(UN_SAC.orderId, { contact: { phone: '+22665432109', quartier: 'Tampouy', repere: 'Près du marché' } }),
  ligne(LIVREE.orderId, { contact: null, contactMasque: true }),
];
/** Two more of Shop+'s orders: neither is paid, so neither is in his book. */
const PAS_PAYEE = ligne('ord-quote-77777777-2222-4333-8444-888888b2c3d4', {
  state: 'payment_pending', contact: { phone: '61 20 30 40', quartier: 'Karpala', repere: 'Portail vert' }, zoneTo: 'Karpala, Ouagadougou',
});
const ECHOUEE = ligne('ord-quote-77777777-2222-4333-8444-888888e5f6a7', {
  state: 'payment_failed', contact: { phone: '61 20 30 40', quartier: 'Karpala', repere: 'Portail vert' }, zoneTo: 'Karpala, Ouagadougou',
});

const boutik = (orders: readonly unknown[] = CARNET): Route[] => [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders as never } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: CARTES } } : null),
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
];
const shop = (rows: readonly unknown[] = LIGNES): Route[] => [
  (p) => (p === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
  (p) => (p === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
  (p) => (p === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: rows as never } } : null),
];

/** The orders on his list, each named by its own number. */
const numeros = (s: Screen): string[] => s.texts().filter((x) => /^ord-/.test(x));
const surEcran = (s: Screen): string => `On screen: ${JSON.stringify(s.texts())}`;

async function commandes(routes: readonly Route[] = [...boutik(), ...shop()], cles: Record<string, string> = { [CLE_C]: 'cle-c' }): Promise<Screen> {
  storage({ [OPS]: 'cle-ops', ...cles });
  wire(routes);
  const s = await mountEcran(<SCommandesReel />);
  await s.settle();
  await s.settle();
  return s;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
});

describe('she reads him her reference', () => {
  it('« Réf. A7F877 » as she reads it, from another tab: her order alone → its page → « Retour » keeps the search → « Effacer » gives his tab back', async () => {
    const s = await commandes();
    // He is looking at the parcels ready to go; her order is not there.
    await s.press('Prêt à livrer');
    expect(numeros(s), surEcran(s)).toEqual([UN_SAC.orderId]);

    await s.type('Réf. A7F877', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([SA_COMMANDE.orderId]);
    expect(s.shows('Une commande trouvée')).toBe(true);
    // The row carries the very words she reads, whole.
    expect(s.texts()).toContain('Réf. A7F877');
    // The search looks in the whole book: no tab is offered over it, no sweep under it.
    expect(s.canPress('Prêt à livrer'), 'a tab over a search that ignores it').toBe(false);

    await s.press('Bazin brodé');
    await s.settle();
    expect(s.canPress('Retour'), surEcran(s)).toBe(true);
    expect(s.texts()).toContain('Réf. A7F877');
    expect(s.shows('Chez Aminata')).toBe(true);

    await s.press('Retour');
    await s.settle();
    expect(numeros(s), 'back on what he had found').toEqual([SA_COMMANDE.orderId]);

    await s.press('Effacer');
    expect(numeros(s), 'the tab he was on').toEqual([UN_SAC.orderId]);
    expect(s.canPress('Effacer'), 'nothing left to clear').toBe(false);
    s.unmount();
  });

  it('however he types it: small letters, spaces, « ref: », « # », its first letters, the long number pasted whole, or her screen’s own words with the marks a phone adds', async () => {
    const s = await commandes();
    for (const tape of [
      'a7f877', ' A7 F8 77 ', 'ref: a7f877', 'référence A7F877', '#A7F877', 'A7F8', SA_COMMANDE.orderId, 'ORD-QUOTE-8EF5BB44-41FD-4F73-B751-92DB27A7F877',
      'Numéro de commande\u00a0: A7F877', '\u202aRéf.\u00a0A7F877\u202c', '\u200bA7F877\ufeff',
    ]) {
      await s.type(tape, CHAMP);
      expect(numeros(s), `« ${tape} ». ${surEcran(s)}`).toEqual([SA_COMMANDE.orderId]);
    }
    s.unmount();
  });

  it('every order in the list says its reference, so he can read it to her too', async () => {
    const s = await commandes();
    for (const ref of ['Réf. A7F877', 'Réf. 0000C1', 'Réf. D00E42']) expect(s.texts(), ref).toContain(ref);
    s.unmount();
  });
});

describe('she only has her phone, or he only has a name', () => {
  it('her number however it is typed, whole or in part: her order, whichever way Shop+ stores it', async () => {
    const s = await commandes();
    for (const tape of [
      '78901234', '78 90 12 34', '+226 78 90 12 34', '0022678901234', '22678901234', '78.90.12.34', '1234', '+226 78 90',
      '(+226) 78 90 12 34', '\u202a+226 78 90 12 34\u202c', '78\u201190\u201112\u201134', '78–90–12–34',
    ]) {
      await s.type(tape, CHAMP);
      expect(numeros(s), `« ${tape} ». ${surEcran(s)}`).toEqual([SA_COMMANDE.orderId]);
    }
    await s.type('65 43 21 09', CHAMP);
    expect(numeros(s), 'stored as +22665432109').toEqual([UN_SAC.orderId]);
    s.unmount();
  });

  it('the supplier by name, number or phone; the product without its accents; the quartier; two words of two kinds', async () => {
    const s = await commandes();
    const attendu: [string, string[]][] = [
      ['aminata', [SA_COMMANDE.orderId, LIVREE.orderId]],
      ['F-0002', [UN_SAC.orderId]],
      ['76 44 55 66', [UN_SAC.orderId]],
      ['BAZIN BRODE', [SA_COMMANDE.orderId]],
      ['pagne tisse', [LIVREE.orderId]],
      ['tampouy', [UN_SAC.orderId]],
      // The quartier is stored with a curly apostrophe; a keyboard gives the straight one, or he leaves it out.
      ['patte d’oie', [SA_COMMANDE.orderId]],
      ["patte d'oie", [SA_COMMANDE.orderId]],
      ['patte doie', [SA_COMMANDE.orderId]],
      ['bazin - aminata', [SA_COMMANDE.orderId]],
      ['aminata pagne', [LIVREE.orderId]],
      ['gounghin chez aminata', [LIVREE.orderId]],
    ];
    for (const [tape, ids] of attendu) {
      await s.type(tape, CHAMP);
      expect(numeros(s).sort(), `« ${tape} ». ${surEcran(s)}`).toEqual([...ids].sort());
      expect(s.shows(ids.length === 1 ? 'Une commande trouvée' : `${ids.length} commandes trouvées`), tape).toBe(true);
    }
    s.unmount();
  });

  it('a finished order no longer carries her number: said, with what finds it instead', async () => {
    const s = await commandes();
    await s.type('71 00 00 99', CHAMP);
    expect(numeros(s)).toEqual([]);
    expect(s.texts(), surEcran(s)).toContain(RIEN);
    expect(s.texts()).toContain(SANS_NUMERO);
    // Said beside what IS found too: a second, older order of hers may be missing from it.
    await s.type('78901234', CHAMP);
    expect(numeros(s)).toEqual([SA_COMMANDE.orderId]);
    expect(s.texts()).toContain(SANS_NUMERO);
    // Her reference does find it.
    await s.type('D00E42', CHAMP);
    expect(numeros(s)).toEqual([LIVREE.orderId]);
    expect(s.shows(SANS_NUMERO), 'a reference is not a number').toBe(false);
    s.unmount();
  });

  it('a reference made only of digits is still a reference: never « type her reference instead »', async () => {
    const chiffree = { ...SA_COMMANDE, orderId: 'ord-quote-8ef5bb44-41fd-4f73-b751-92db27407812' };
    const s = await commandes([...boutik([chiffree, UN_SAC]), ...shop()]);
    await s.type('407812', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([chiffree.orderId]);
    expect(s.shows(SANS_NUMERO), surEcran(s)).toBe(false);
    s.unmount();
  });
});

describe('nothing found, or not in his book', () => {
  it('nothing found: said, with nothing to act on by mistake, and « Effacer » brings the book back', async () => {
    const s = await commandes();
    await s.type('zzzz', CHAMP);
    expect(numeros(s)).toEqual([]);
    expect(s.texts(), surEcran(s)).toContain(RIEN);
    expect(s.shows(RELIRE), 'everything was read').toBe(false);
    expect(s.shows(PORTE), 'the key is there already').toBe(false);
    await s.press('Effacer');
    expect(numeros(s)).toHaveLength(3);
    // Spaces alone are not a search.
    await s.type('   ', CHAMP);
    expect(numeros(s)).toHaveLength(3);
    expect(s.shows(RIEN)).toBe(false);
    s.unmount();
  });

  it('the sweep that removes finished orders never works on a search’s rows', async () => {
    const s = await commandes();
    expect(s.canPress('Retirer les commandes finies'), 'the delivered order can be swept from the list').toBe(true);
    await s.type('D00E42', CHAMP);
    expect(numeros(s)).toEqual([LIVREE.orderId]);
    expect(s.canPress('Retirer les commandes finies')).toBe(false);
    s.unmount();
  });

  it('not paid yet, or the payment failed: found by her reference or her number, and why it is not in his book', async () => {
    const s = await commandes([...boutik(), ...shop([...LIGNES, PAS_PAYEE, ECHOUEE])]);
    // Out of a search his list is what it was: neither is there.
    expect(numeros(s)).toHaveLength(3);

    await s.type('B2C3D4', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([PAS_PAYEE['orderId']]);
    expect(s.texts()).toContain('Réf. B2C3D4');
    // Not « unpaid »: the money may have left her phone while the payment service has said nothing yet.
    expect(s.shows(PAS_CONFIRME), surEcran(s)).toBe(true);
    expect(s.shows('Commandée le 20/12 à 7 h 00.'), surEcran(s)).toBe(true);
    expect(s.canPress(String(PAS_PAYEE['orderId'])), 'a press that would do nothing').toBe(false);

    await s.type('61203040', CHAMP);
    expect(numeros(s), 'both of her tries').toEqual([PAS_PAYEE['orderId'], ECHOUEE['orderId']]);
    expect(s.shows('2 commandes trouvées')).toBe(true);
    expect(s.shows('Le paiement n’a pas été confirmé.')).toBe(true);
    // Shop+ hands him her contact to find her order, never to read here.
    expect(s.shows('61 20 30 40')).toBe(false);
    expect(s.shows('Portail vert')).toBe(false);

    // A quartier is not her order's name: an unpaid order never floods a search by place.
    await s.type('Karpala', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([]);
    s.unmount();
  });

  it('one Shop+ flags that his book does not hold: found too by the words printed on its card, which still opens', async () => {
    const FLAGUEE: Record<string, unknown> = { ...PAS_PAYEE, aVerifier: { elements: [{ classe: 'stuck_paiement', le: PAYE }], coupees: 0 } };
    const s = await commandes([...boutik(), ...shop([...LIGNES, FLAGUEE, ECHOUEE])]);
    expect(numeros(s), 'on his list before he types').toContain(FLAGUEE['orderId']);
    for (const tape of ['Karpala', 'pv-1 karpala']) {
      await s.type(tape, CHAMP);
      expect(numeros(s), `« ${tape} »: the flagged one, never the other. ${surEcran(s)}`).toEqual([FLAGUEE['orderId']]);
    }
    await s.press(String(FLAGUEE['orderId']));
    expect(s.shows("Le service de paiement n'a pas répondu à temps pour le paiement de la cliente."), surEcran(s)).toBe(true);
    s.unmount();
  });

  it('confirmed at Shop+ and gone from his book (he removed it): found, and said as it is', async () => {
    const s = await commandes([...boutik([UN_SAC]), ...shop()]);
    await s.type('A7F877', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([SA_COMMANDE.orderId]);
    // « Confirmée », never « payée »: with payment at the door only the delivery is paid by then.
    expect(s.shows('Confirmée chez Shop+. Elle n’apparaît pas dans votre carnet.'), surEcran(s)).toBe(true);
    s.unmount();
  });

  it('no Shop+ key on this device: « not in your book », never « no order », with the key’s door, and the key finds her order', async () => {
    const s = await commandes([...boutik(), ...shop([...LIGNES, PAS_PAYEE])], {});
    await s.type('B2C3D4', CHAMP);
    expect(numeros(s)).toEqual([]);
    expect(s.texts(), surEcran(s)).toContain(SANS_CLE);
    expect(s.shows(RIEN), 'said as a fact, with half of it never looked at').toBe(false);
    expect(s.texts()).toContain('Pour voir le contact de la cliente, entrez une fois la clé Shop+.');
    await s.type('cle-c', PORTE);
    await s.press('Ouvrir');
    await s.settle();
    await s.settle();
    expect(numeros(s), surEcran(s)).toEqual([PAS_PAYEE['orderId']]);
    expect(s.shows(PORTE), 'the door is closed once the key is in').toBe(false);
    s.unmount();
  });

  it('Shop+ refuses the key this device held: the same sentence, and the door says it was refused', async () => {
    const s = await commandes([
      (p) => (p === '/checkout/dispatch' ? { status: 401, json: { error: 'unauthorized' } } : null),
      ...boutik(), ...shop(),
    ]);
    await s.type('78901234', CHAMP);
    expect(s.texts(), surEcran(s)).toContain(SANS_CLE);
    expect(s.shows(RIEN)).toBe(false);
    expect(s.canPress('Ouvrir'), surEcran(s)).toBe(true);
    s.unmount();
  });

  it('no Shop+ key, and a number that finds a supplier: what was found is shown, and that buyers’ numbers were not looked at', async () => {
    const s = await commandes([...boutik(), ...shop()], {});
    await s.type('76 44 55 66', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([UN_SAC.orderId]);
    expect(s.texts(), surEcran(s)).toContain(NUMERO_SANS_CLE);
    // Something is found: no form to fill comes between him and it.
    expect(s.shows(PORTE)).toBe(false);
    // His reference search needs no key.
    await s.type('0000C1', CHAMP);
    expect(numeros(s)).toEqual([UN_SAC.orderId]);
    expect(s.shows(NUMERO_SANS_CLE), 'he typed no number').toBe(false);
    s.unmount();
    const avecCle = await commandes();
    await avecCle.type('76 44 55 66', CHAMP);
    expect(avecCle.shows(NUMERO_SANS_CLE), 'the key is there').toBe(false);
    avecCle.unmount();
  });

  it('Shop+ does not answer: her number is not « check what you typed », and once Shop+ is back « Actualiser la liste » finds her order', async () => {
    let enPanne = true;
    const s = await commandes([
      (p) => (enPanne && p === '/checkout/dispatch' ? { status: 503, json: { error: 'unavailable' } } : null),
      ...boutik(), ...shop(),
    ]);
    await s.type('78 90 12 34', CHAMP);
    expect(numeros(s)).toEqual([]);
    expect(s.texts(), surEcran(s)).toContain(PAS_TOUT_LU);
    expect(s.texts()).toContain(RELIRE);
    expect(s.shows(RIEN), 'his typing blamed for a reading that failed').toBe(false);
    enPanne = false;
    await s.press('Actualiser la liste');
    await s.settle();
    await s.settle();
    expect(numeros(s), `what he typed still stands. ${surEcran(s)}`).toEqual([SA_COMMANDE.orderId]);
    s.unmount();
  });

  it('his book stops answering: the older one stays on screen, and a new order looked for in it is never « no order »', async () => {
    let enPanne = false;
    const NOUVELLE = { ...SA_COMMANDE, orderId: 'ord-quote-22222222-2222-4333-8444-777777c0ffee' };
    let carnet: unknown[] = CARNET;
    const s = await commandes([
      (p) => (p === '/fulfillment/orders' ? (enPanne ? { status: 503, json: { error: 'unavailable' } } : { status: 200, json: { ok: true, orders: carnet as never } }) : null),
      ...boutik(), ...shop(),
    ]);
    enPanne = true;
    carnet = [NOUVELLE, ...CARNET];
    await s.press('Actualiser la liste');
    await s.settle();
    await s.settle();
    expect(numeros(s), 'the book he had stays').toHaveLength(3);
    await s.type('C0FFEE', CHAMP);
    expect(numeros(s)).toEqual([]);
    expect(s.texts(), surEcran(s)).toContain(PAS_TOUT_LU);
    expect(s.texts()).toContain(RELIRE);
    expect(s.shows(RIEN), 'an older book passed for the whole one').toBe(false);
    enPanne = false;
    await s.press('Actualiser la liste');
    await s.settle();
    await s.settle();
    expect(numeros(s), surEcran(s)).toEqual([NOUVELLE.orderId]);
    await s.type('zzzz', CHAMP);
    expect(s.texts(), 'read whole again: his typing is what to check').toContain(RIEN);
    s.unmount();
  });

  it('Shop+’s lines still on their way: « Lecture des commandes… », never « nothing found », and her order appears when they land', async () => {
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => { lacher = r; });
    storage({ [OPS]: 'cle-ops', [CLE_C]: 'cle-c' });
    wire([...boutik(), ...shop()]);
    const reseau = globalThis.fetch;
    globalThis.fetch = (async (i: string, n?: RequestInit) => {
      if (new URL(i).pathname === '/checkout/dispatch') await tenue;
      return reseau(i, n);
    }) as typeof fetch;
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    await s.type('78 90 12 34', CHAMP);
    expect(s.texts(), surEcran(s)).toContain('Lecture des commandes…');
    expect(s.shows(RIEN)).toBe(false);
    expect(s.shows(SANS_NUMERO), 'said before anything was read').toBe(false);
    lacher();
    await s.settle();
    await s.settle();
    expect(numeros(s), surEcran(s)).toEqual([SA_COMMANDE.orderId]);
    s.unmount();
  });

  it('the suppliers’ names, a line of his book or some of Shop+’s lines not read: nothing found says so too, and offers to read again only what can answer', async () => {
    const illisible = { orderId: 'ord-abimee' };
    const cas: [string, boolean, Route[]][] = [
      ['the names', true, [(p) => (p === '/fulfillment/supplier-contacts' ? { status: 503, json: { error: 'unavailable' } } : null), ...boutik(), ...shop()]],
      ['a line of the book', false, [...boutik([...CARNET, illisible]), ...shop()]],
      ['a book longer than what one reading holds', false, [
        (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [], next: 'encore' } } : null),
        ...boutik(), ...shop(),
      ]],
      // a contact with no number in it: the console drops the whole line, and counts it
      ['a line of Shop+', false, [...boutik(), ...shop([...LIGNES, ligne('ord-abimee', { contact: { phone: '', quartier: 'Tampouy', repere: 'Près du marché' } })])]],
    ];
    for (const [quoi, relire, routes] of cas) {
      const s = await commandes(routes);
      await s.type('zongo', CHAMP);
      expect(s.texts(), `${quoi}. ${surEcran(s)}`).toContain(PAS_TOUT_LU);
      expect(s.shows(RIEN), quoi).toBe(false);
      expect(s.shows(RELIRE), `${quoi}: a tap that ${relire ? 'may find it, not offered' : 'changes nothing, offered'}`).toBe(relire);
      s.unmount();
    }
  });

  it('while « Oui, tout retirer » works, the field is closed and says so: its progress and its closing sentence stay on screen', async () => {
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => { lacher = r; });
    let partie = false;
    const s = await commandes([
      (p) => (partie && p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [SA_COMMANDE, UN_SAC] as never } } : null),
      (p) => (p === '/fulfillment/order/retirer' ? ((partie = true), { status: 200, json: { ok: true, status: 'retire', orderId: LIVREE.orderId } }) : null),
      ...boutik(), ...shop(),
    ]);
    const reseau = globalThis.fetch;
    globalThis.fetch = (async (i: string, n?: RequestInit) => {
      const reponse = reseau(i, n);
      if (new URL(i).pathname === '/fulfillment/order/retirer') await tenue;
      return reponse;
    }) as typeof fetch;
    await s.press('Retirer les commandes finies');
    await s.press('Oui, tout retirer');
    await s.settle();
    expect(s.shows('Retrait 0 sur 1…'), surEcran(s)).toBe(true);
    expect(s.shows(ATTENDRE), surEcran(s)).toBe(true);
    await expect(s.type('A7F877', CHAMP), 'a field that swallows what he types').rejects.toThrow(/closed to typing/);
    expect(s.shows('Retrait 0 sur 1…'), `typing took the sweep's progress away. ${surEcran(s)}`).toBe(true);
    expect(numeros(s), 'the list it works on stays whole').toHaveLength(3);
    lacher();
    await s.settle();
    await s.settle();
    expect(s.shows('1 commande retirée.'), surEcran(s)).toBe(true);
    // The sweep is over: the field answers again.
    expect(s.shows(ATTENDRE)).toBe(false);
    await s.type('A7F877', CHAMP);
    expect(numeros(s)).toEqual([SA_COMMANDE.orderId]);
    s.unmount();
  });

  it('the incidents cannot be read: a delivered order he looks for is found all the same, beside that notice', async () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
    const s = await commandes(
      [...boutik(), ...shop(), (p) => (p === '/claims' ? { status: 503, json: { error: 'unavailable' } } : null)],
      { [CLE_C]: 'cle-c', [FONDS]: 'cle-fonds' },
    );
    expect(numeros(s), 'the list holds it back while its incidents are unknown').not.toContain(LIVREE.orderId);
    await s.press('Prêt à livrer');
    const pasLus = "Les incidents n'ont pas pu être lus.";
    expect(s.shows(pasLus), 'that tab has nothing to do with them').toBe(false);
    await s.type('D00E42', CHAMP);
    expect(numeros(s), surEcran(s)).toEqual([LIVREE.orderId]);
    expect(s.shows(pasLus), surEcran(s)).toBe(true);
    // It is the book's own order, which opens — not a Shop+ line said to be missing from the book.
    expect(s.shows('Elle n’apparaît pas dans votre carnet')).toBe(false);
    await s.press('Pagne tissé');
    await s.settle();
    expect(s.canPress('Retour'), surEcran(s)).toBe(true);
    s.unmount();
  });
});

describe('what the list was saying before he typed', () => {
  it('« incidents » asks for the fund key on its own tab, never over what a search found', async () => {
    const s = await commandes();
    await s.press('Incidents');
    const LIGNE = 'Pour voir les incidents ici, ouvrez une fois Fonds, dans Finances, avec votre clé du fonds.';
    expect(s.shows(LIGNE), surEcran(s)).toBe(true);
    await s.type('A7F877', CHAMP);
    expect(numeros(s)).toEqual([SA_COMMANDE.orderId]);
    expect(s.shows(LIGNE), surEcran(s)).toBe(false);
    s.unmount();
  });

  it('a removal whose answer was lost: « it went through » and « it left the list » are said once, and typing clears both', async () => {
    let carnet: unknown[] = CARNET;
    const s = await commandes([
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: carnet as never } } : null),
      (p) => (p === '/fulfillment/order/retirer' ? ((carnet = [SA_COMMANDE, UN_SAC]), { status: 503, json: { error: 'unavailable' } }) : null),
      ...boutik(), ...shop(),
    ]);
    await s.press('Pagne tissé');
    await s.press('Retirer cette commande');
    await s.press('Oui, retirer');
    await s.settle();
    await s.settle();
    const PASSE = "Pas de réponse, mais c'est bien passé.";
    const PARTIE = 'Cette commande a quitté la liste.';
    expect(s.shows(PASSE) && s.shows(PARTIE), surEcran(s)).toBe(true);
    await s.type('A7F877', CHAMP);
    expect(numeros(s)).toEqual([SA_COMMANDE.orderId]);
    expect(s.shows(PASSE), 'an old answer over a new search').toBe(false);
    expect(s.shows(PARTIE)).toBe(false);
    s.unmount();
  });
});

describe('a long book', () => {
  it('120 orders of one supplier: 50 drawn, « Voir la suite » draws the rest, and a new search starts at 50 again', async () => {
    const n3 = (i: number): string => String(i).padStart(3, '0');
    const cent = Array.from({ length: 120 }, (_, i) => ({ ...SA_COMMANDE, orderId: `ord-${n3(i + 1)}`, productVersionId: `pv-${n3(i + 1)}` }));
    const s = await commandes([...boutik(cent), ...shop([])]);
    await s.type('aminata', CHAMP);
    expect(s.shows('120 commandes trouvées')).toBe(true);
    expect(numeros(s)).toHaveLength(50);
    await s.press('Voir la suite');
    expect(numeros(s)).toHaveLength(100);
    await s.type('bazin', CHAMP);
    expect(numeros(s), 'a new search').toHaveLength(50);
    s.unmount();
  });

  it('he opened the 80th: back, it is still drawn; a new search starts at 50 again, not at the one he had opened', async () => {
    const n3 = (i: number): string => String(i).padStart(3, '0');
    const cent = Array.from({ length: 120 }, (_, i) => ({ ...SA_COMMANDE, orderId: `ord-${n3(i + 1)}`, productVersionId: `pv-${n3(i + 1)}` }));
    const s = await commandes([...boutik(cent), ...shop([])]);
    await s.type('aminata', CHAMP);
    await s.press('Voir la suite');
    const quatreVingtieme = numeros(s)[79]!;
    await s.press(quatreVingtieme);
    await s.press('Retour');
    await s.settle();
    expect(numeros(s), 'what he had opened').toContain(quatreVingtieme);
    await s.type('bazin', CHAMP);
    expect(numeros(s)).toHaveLength(50);
    s.unmount();
  });

  it('60 unpaid tries from one number, none in his book: 50 drawn, and « Voir la suite » draws the rest', async () => {
    const essais = Array.from({ length: 60 }, (_, i) => ({ ...PAS_PAYEE, orderId: `ord-quote-essai-${String(i + 1).padStart(3, '0')}` }));
    const s = await commandes([...boutik(), ...shop([...LIGNES, ...essais])]);
    await s.type('61 20 30 40', CHAMP);
    expect(s.shows('60 commandes trouvées'), surEcran(s)).toBe(true);
    expect(numeros(s)).toHaveLength(50);
    await s.press('Voir la suite');
    expect(numeros(s)).toHaveLength(60);
    expect(s.canPress('Voir la suite'), 'nothing left to draw').toBe(false);
    s.unmount();
  });
});
