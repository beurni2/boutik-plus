import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — « Annuler et rembourser » after « prêt », until the parcel is in a rider's hands ═══
 *
 * On his console, a parcel that is ready and not yet handed to a rider still
 * offers « Annuler et rembourser »: it asks first, sends `{orderId}` alone on
 * his key, and the order moves to Incidents as his act. A parcel already
 * handed over does not offer it. Two refusals the book may answer are said in
 * words with the way on: handed over meanwhile (« Le coursier ne revient pas »
 * first), and a rider's code being checked at the stall right now (try again
 * in a moment).
 *
 * On the supplier's page, an order cancelled after « prêt » says so and tells
 * him to keep the parcel; the rider's-code box is gone. A code he types after
 * the cancel is refused by the book, and his page reloads to the cancelled
 * card — never « Code confirmé ».
 *
 * CONTRACT-CERTIFIED to the book: the cancel and the stall check answer as
 * `apps/supplier-app/test/annuler-apres-pret.e2e.test.ts` proves them across
 * the real offer Worker and the real Séra (200 `annulee`; 409
 * `remis_au_coursier`; 409 `verification_en_cours`; the stall check after a
 * cancel 409 `refusee`), and `services/offer-service/test/annuler-colis-pret.e2e.test.ts`
 * proves 200 `annulee` for an article of a ready parcel of several (the rest
 * of the parcel goes on, and a rider's code for the cancelled article is
 * refused); the rows are `/fulfillment/orders` and `/fulfillment/mine` with
 * `refusPar: 'fondateur'` beside `refusedAt`, and `colis` on each article of a
 * parcel.
 * Appearance is NOT claimed here.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const ANNULER = 'Annuler et rembourser';
const OUI = 'Oui, annuler et rembourser';
const REMIS = 'Le fournisseur a déjà remis le colis à un coursier. Si ce coursier ne revient pas, appuyez d\'abord sur « Le coursier ne revient pas » dans Livraisons. Puis annulez ici.';
const EN_VERIFICATION = 'Un coursier vérifie ce colis en ce moment. Réessayez dans un instant.';
/** Shop+ is not read here: nothing is said of her money. */
const FAIT = 'Vous avez annulé cette commande.';
const DEJA_PRETE = 'Le colis est déjà prêt : il ne peut plus être annulé ici.';
// The founder's words for the question once the parcel is ready (batch 21, E).
const QUESTION_PRET = 'La cliente sera remboursée en entier. Le coursier ne prendra pas le colis : il reste chez le fournisseur. On ne peut pas revenir en arrière.';
const QUESTION_AVANT = 'La cliente sera remboursée en entier. Le fournisseur verra que vous avez annulé. On ne peut pas revenir en arrière.';
// The founder's words for an article of a ready parcel of several (batch 22, H).
const QUESTION_COLIS = 'Cet article sera remboursé en entier à la cliente. Le coursier ne le prendra pas : il reste chez le fournisseur. Le reste du colis part comme prévu. On ne peut pas revenir en arrière.';

const BASE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'F-0013',
  supplierResolved: true,
  registeredAt: '2026-12-07T07:00:01.000Z',
};
const commande = (orderId: string, productName: string, fulfillment: Record<string, unknown>) => ({
  ...BASE, orderId, productVersionId: `pv-${orderId}`, productName, paidAt: '2026-12-07T07:00:00.000Z', fulfillment,
});
const PRETE_F = { acceptedAt: '2026-12-07T07:10:00.000Z', readyAt: '2026-12-07T07:30:00.000Z' };
const PRETE = commande('ord-prete', 'Sac en cuir', PRETE_F);
const REMISE = commande('ord-remise', 'Pagne wax', { ...PRETE_F, handedOverAt: '2026-12-07T08:00:00.000Z' });
const ANNULEE_F = { ...PRETE_F, refusedAt: '2026-12-07T09:00:00.000Z', refusPar: 'fondateur' };

const livre = (orders: () => readonly unknown[]): Route => (path) =>
  path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders() as never } } : null;
const contacts: Route = (path) =>
  path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;
const preuve: Route = (path) =>
  path === '/fulfillment/order-evidence'
    ? { status: 200, json: { ok: true, photoRef: { ref: 'media/p', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' }, readyAt: PRETE_F.readyAt, qty: 1, variant: '' } }
    : null;
const annulation = (reponse: () => { status: number; json: Record<string, unknown> }): Route => (path) =>
  path === '/fulfillment/order/annuler' ? reponse() : null;

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('his console: a ready parcel not yet in a rider\'s hands can still be cancelled', () => {
  it('offered on the ready card; asks first; sends {orderId} alone on his key; the order moves to Incidents as his act', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    let annulee = false;
    const fil = wire([
      (path, body, _s, headers) =>
        path === '/fulfillment/order/annuler'
          ? headers['authorization'] === 'Bearer cle-ops' && JSON.stringify(body) === JSON.stringify({ orderId: 'ord-prete' })
            ? ((annulee = true), { status: 200, json: { ok: true, status: 'annulee', refusedAt: ANNULEE_F.refusedAt } })
            : { status: 400, json: { ok: false, reason: 'malformed' } }
          : null,
      livre(() => [annulee ? { ...PRETE, fulfillment: ANNULEE_F } : PRETE]),
      contacts,
      preuve,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    expect(screen.canPress(ANNULER), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(ANNULER);
    expect(fil.calls.some((c) => c.path === '/fulfillment/order/annuler'), 'one press refunded').toBe(false);
    expect(screen.texts(), 'the question says the parcel stays with the supplier').toContain(QUESTION_PRET);
    expect(screen.texts(), 'never the question for an order not yet ready').not.toContain(QUESTION_AVANT);
    expect(screen.canPress('Garder la commande')).toBe(true);
    await screen.press(OUI);
    await screen.settle();
    const posts = fil.calls.filter((c) => c.path === '/fulfillment/order/annuler');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ orderId: 'ord-prete' });
    // its own page says it at once (BOUTIK-R2 phase 3a), then the list
    expect(screen.texts()).toContain(FAIT);
    await screen.press('Retour');
    await screen.press('Incidents');
    expect(screen.shows('Sac en cuir'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts()).toContain(FAIT);
    screen.unmount();
  });

  it('never offered once the parcel is in a rider\'s hands', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    wire([livre(() => [REMISE]), contacts, preuve]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    // On « Tous » the row's own « En route » chip sits inside its row: the
    // tab is the first control carrying the words.
    await screen.press('En route', 0);
    await screen.press('Pagne wax');
    expect(screen.shows('Pagne wax'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(ANNULER)).toBe(false);
    screen.unmount();
  });

  it('an article of a ready parcel of several: its own question, {orderId} alone, it moves to Incidents as his act, and the rest of the parcel stays ready', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const COLIS = { packageId: 'col-1', orderIds: ['ord-prete', 'ord-prete-2'] };
    let annulee = false;
    const fil = wire([
      (path, body, _s, headers) =>
        path === '/fulfillment/order/annuler'
          ? headers['authorization'] === 'Bearer cle-ops' && JSON.stringify(body) === JSON.stringify({ orderId: 'ord-prete' })
            ? ((annulee = true), { status: 200, json: { ok: true, status: 'annulee', refusedAt: ANNULEE_F.refusedAt } })
            : { status: 400, json: { ok: false, reason: 'malformed' } }
          : null,
      livre(() => [
        { ...PRETE, colis: COLIS, ...(annulee ? { fulfillment: ANNULEE_F } : {}) },
        { ...commande('ord-prete-2', 'Pagne wax', PRETE_F), colis: COLIS },
      ]),
      contacts,
      preuve,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    expect(screen.canPress(ANNULER), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(ANNULER);
    expect(fil.calls.some((c) => c.path === '/fulfillment/order/annuler'), 'one press refunded').toBe(false);
    expect(screen.texts(), 'the question says the article stays and the rest of the parcel goes').toContain(QUESTION_COLIS);
    expect(screen.texts(), 'never the question for a parcel of one').not.toContain(QUESTION_PRET);
    await screen.press(OUI);
    await screen.settle();
    const posts = fil.calls.filter((c) => c.path === '/fulfillment/order/annuler');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ orderId: 'ord-prete' });
    expect(screen.texts(), 'the old « déjà prêt » refusal').not.toContain(DEJA_PRETE);
    expect(screen.texts()).toContain(FAIT);
    await screen.press('Retour');
    await screen.press('Incidents');
    expect(screen.shows('Sac en cuir'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts()).toContain(FAIT);
    await screen.press('Prêt à livrer');
    expect(screen.shows('Pagne wax'), `the rest of the parcel left « Prêt à livrer »: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a parcel of two whose other article no longer travels: the question for a parcel of one; while it still travels: the question for a parcel of several', async () => {
    const COLIS = { packageId: 'col-2', orderIds: ['ord-prete', 'ord-prete-2'] };
    const arretes: readonly [string, Record<string, unknown>][] = [
      ['cancelled by him', ANNULEE_F],
      ['refused by its supplier', { acceptedAt: PRETE_F.acceptedAt, refusedAt: '2026-12-07T07:20:00.000Z' }],
      ['refused by the rider at pickup', { ...PRETE_F, pickupRefusedAt: '2026-12-07T08:00:00.000Z' }],
      ['back home', { ...PRETE_F, handedOverAt: '2026-12-07T08:00:00.000Z', returnedAt: '2026-12-07T10:00:00.000Z' }],
    ];
    const cas: readonly [string, Record<string, unknown>, string, string][] = [
      ...arretes.map(([quoi, f]) => [quoi, f, QUESTION_PRET, QUESTION_COLIS] as [string, Record<string, unknown>, string, string]),
      ['still going', PRETE_F, QUESTION_COLIS, QUESTION_PRET],
    ];
    for (const [quoi, autre, attendue, jamais] of cas) {
      storage({ [OPS_KEY_SLOT]: 'cle-ops' });
      wire([
        livre(() => [{ ...PRETE, colis: COLIS }, { ...commande('ord-prete-2', 'Pagne wax', autre), colis: COLIS }]),
        contacts,
        preuve,
      ]);
      const screen = await mountEcran(<SCommandesReel />);
      await screen.settle();
      await screen.press('Prêt à livrer');
      await screen.press('Sac en cuir');
      expect(screen.canPress(ANNULER), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      await screen.press(ANNULER);
      expect(screen.texts(), `the other article ${quoi}: the question that is true`).toContain(attendue);
      expect(screen.texts(), `the other article ${quoi}: never the other question`).not.toContain(jamais);
      screen.unmount();
      delete (globalThis as { fetch?: unknown }).fetch;
    }
  });

  it('handed over while he looked: said in words, with « Le coursier ne revient pas » as the way through; nothing claimed', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    wire([annulation(() => ({ status: 409, json: { ok: false, reason: 'remis_au_coursier' } })), livre(() => [PRETE]), contacts, preuve]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    await screen.press(ANNULER);
    await screen.press(OUI);
    await screen.settle();
    expect(screen.shows(REMIS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('« Le coursier ne revient pas »')).toBe(true);
    expect(screen.shows('Vous avez annulé'), 'a cancel claimed that the book refused').toBe(false);
    screen.unmount();
  });

  // RAMASSAGE-INCERTAIN-1 — the book answers « remis » because it has just written the handover:
  // the order is read again at once, not at the minute's read, and the sentence stays said.
  it('handed over while he looked: his page reads the order again — it travels now — the sentence stays, and no second cancel is sent', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    let remise = false;
    const fil = wire([
      annulation(() => ((remise = true), { status: 409, json: { ok: false, reason: 'remis_au_coursier' } })),
      livre(() => [remise ? { ...PRETE, fulfillment: { ...PRETE_F, handedOverAt: '2026-12-07T08:00:00.000Z' } } : PRETE]),
      contacts,
      preuve,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    expect(screen.texts()).toContain('Prête');
    await screen.press(ANNULER);
    await screen.press(OUI);
    for (let i = 0; i < 20 && !screen.texts().includes('En route'); i += 1) await screen.settle();
    expect(screen.texts(), `the order was not read again. On screen: ${JSON.stringify(screen.texts())}`).toContain('En route');
    expect(screen.texts()).not.toContain('Prête');
    expect(screen.shows(REMIS), 'the sentence left with the button').toBe(true);
    expect(screen.canPress(ANNULER)).toBe(false);
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/annuler')).toHaveLength(1);
    screen.unmount();
  });

  it('a rider\'s code being checked at the stall right now: said in words, and the button presses again', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const fil = wire([annulation(() => ({ status: 409, json: { ok: false, reason: 'verification_en_cours' } })), livre(() => [PRETE]), contacts, preuve]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Prêt à livrer');
    await screen.press('Sac en cuir');
    await screen.press(ANNULER);
    await screen.press(OUI);
    await screen.settle();
    expect(screen.shows(EN_VERIFICATION), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Vous avez annulé')).toBe(false);
    expect(screen.canPress(ANNULER), 'no way left to try again').toBe(true);
    await screen.press(ANNULER);
    await screen.press(OUI);
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/annuler')).toHaveLength(2);
    screen.unmount();
  });
});

describe('his page: the supplier whose ready order was cancelled', () => {
  const CODE = 'FOURN-APRES-PRET-1';
  const ligne = (fulfillment: Record<string, unknown>) => ({
    orderId: 'ord-prete',
    productName: 'Sac en cuir',
    productVersionId: 'pv-ord-prete',
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    paidAt: '2026-12-07T07:00:00.000Z',
    zoneTo: '',
    sellerBasePrice: 9_000,
    fulfillment,
  });
  const mine = (orders: () => unknown[]): Route[] => [
    (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: orders() as never } } : null),
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
  ];
  const LIGNE_PRETE_ANNULEE = 'Boutik+ a annulé cette commande. Le client sera remboursé. Le colis reste chez vous : ne le donnez à aucun coursier.';
  // The founder's words for one article of a ready parcel of several (batch 22, E).
  const ARTICLE_PRET_ANNULE = 'Annulé par Boutik+. Le client sera remboursé. Sortez cet article du colis et gardez-le chez vous.';
  const ARTICLE_ANNULE = 'Annulé par Boutik+. Le client sera remboursé.';

  it('the card says Boutik+ cancelled it and to keep the parcel; it no longer asks for a rider\'s code', async () => {
    wiredEnv();
    storage({ 'boutik.fournisseur.code': CODE });
    wire(mine(() => [ligne(ANNULEE_F)]));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    await screen.press('Historique');
    await screen.settle();
    expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(LIGNE_PRETE_ANNULEE);
    expect(screen.shows('Ne la préparez pas'), 'he is told not to prepare a parcel he already prepared').toBe(false);
    expect(screen.canPress('Vérifier le code')).toBe(false);
    screen.unmount();
  });

  it('one article of his ready parcel cancelled: that article says to take it out of the parcel and keep it; the parcel still goes', async () => {
    wiredEnv();
    storage({ 'boutik.fournisseur.code': CODE });
    const COLIS = { packageId: 'col-1', orderIds: ['ord-prete', 'ord-prete-2'] };
    wire(mine(() => [
      { ...ligne(ANNULEE_F), colis: COLIS },
      { ...ligne(PRETE_F), orderId: 'ord-prete-2', productName: 'Pagne wax', productVersionId: 'pv-ord-prete-2', colis: COLIS },
    ]));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    expect(screen.shows('Pagne wax'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(ARTICLE_PRET_ANNULE);
    expect(screen.texts(), 'the line for an article cancelled before it was ready').not.toContain(ARTICLE_ANNULE);
    expect(screen.texts(), 'the whole parcel is not cancelled').not.toContain(LIGNE_PRETE_ANNULEE);
    screen.unmount();
  });

  it('a rider\'s code typed after the cancel: the book refuses it, his page reloads to the cancelled card — never « Code confirmé »', async () => {
    wiredEnv();
    storage({ 'boutik.fournisseur.code': CODE });
    let annulee = false;
    const fil = wire([
      (path) => {
        if (path !== '/fulfillment/ramassage/verify') return null;
        annulee = true;
        return { status: 409, json: { ok: false, reason: 'refusee' } };
      },
      ...mine(() => [ligne(annulee ? ANNULEE_F : PRETE_F)]),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    expect(screen.shows('Sac en cuir'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.type('K7P-2QX', 'Code du coursier');
    await screen.press('Vérifier le code');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/ramassage/verify')).toHaveLength(1);
    expect(screen.shows('Code confirmé'), 'a cancelled order\'s parcel was released to a rider').toBe(false);
    expect(fil.calls.filter((c) => c.path === '/fulfillment/mine').length, 'his page never re-read the book').toBeGreaterThan(1);
    await screen.press('Historique');
    await screen.settle();
    expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(LIGNE_PRETE_ANNULEE);
    screen.unmount();
  });
});
