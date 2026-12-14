import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — A CONTACT CARD LEFT WITH NO SUPPLIER CAN BE ERASED FROM THE CONSOLE ═══
 *
 * The founder keeps a card per supplier: a name and a phone. A card an older
 * release left without its supplier is listed on its own and can be erased from
 * the console. The book erases such a card on the same erase road
 * (`/fulfillment/supplier/effacer`: the read-only step, then the erase step),
 * with no catalogue and no photographs to take.
 *
 * This walk: the card is listed under its own heading, with what it means; one
 * tap only asks (the existing « Oui, tout effacer » / « Non, garder »); the
 * confirm erases exactly that card, says so, and the list is re-read from the
 * book; a failure keeps the card, says so, and the button is his again.
 *
 * The book's door is doubled from `services/offer-service/worker/index.ts`
 * (the card road) and pinned on real workerd by
 * `services/offer-service/test/carte-orpheline.e2e.test.ts`. Only `fetch` and
 * the browser storage are doubled; no app code is stubbed. Every name and
 * number here is a test value.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OPS = 'cle-ops-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const ADMIS = { supplierId: 'F-0001', name: 'Awa Test', phone: '00 00 00 01' };
const RESTEE = { supplierId: 'F-0042', name: 'Fournisseur Test Ancien', phone: '00 00 00 42' };

const TITRE = 'Cartes restées sans fournisseur';
const SENS = "Ce fournisseur n'est plus sur Boutik+. Sa carte garde encore son nom et son numéro.";
const EFFACER = 'Effacer cette carte';
const OUI = 'Oui, tout effacer';
const NON = 'Non, garder';
const FAIT = 'Carte effacée. Son nom et son numéro ne sont plus ici.';
const ECHEC = "La suppression n'a pas abouti. Réessayez.";
/** The supplier erase's warning names products and videos — a card has neither. */
const AVERT_PRODUITS = 'Ses produits et ses vidéos seront effacés';

/**
 * His book: one admitted supplier with his card, and one card left with no
 * supplier row. The erase door answers as the card road does; `rater` makes
 * the next erase step fail as the door's own failure does (502 registre_echoue).
 */
function livre() {
  const etat = { cartes: [ADMIS, RESTEE], lecturesCartes: 0, rater: 0 };
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [{ supplierId: ADMIS.supplierId, mintedAt: '2026-11-02T08:00:00.000Z', revelable: true }] } }
        : null,
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => {
      if (path !== '/fulfillment/supplier-contacts') return null;
      etat.lecturesCartes += 1;
      return { status: 200, json: { ok: true, contacts: etat.cartes } as never };
    },
    (path, body) => {
      if (path !== '/fulfillment/supplier/effacer') return null;
      const supplierId = body?.['supplierId'];
      const etape = body?.['etape'];
      if (typeof supplierId !== 'string' || supplierId === '' || (etape !== undefined && etape !== 'verifier' && etape !== 'effacer')) {
        return { status: 400, json: { ok: false, reason: 'malformed' } };
      }
      const carte = etat.cartes.find((c) => c.supplierId === supplierId);
      if (supplierId === ADMIS.supplierId) return { status: 409, json: { ok: false, reason: 'acces_actif' } };
      if (carte === undefined) return { status: 404, json: { ok: false, reason: 'inconnu' } };
      if (etape === 'verifier') return { status: 200, json: { ok: true, supplierId, verifie: true } };
      if (etat.rater > 0) {
        etat.rater -= 1;
        return { status: 502, json: { ok: false, reason: 'registre_echoue', supprimes: 0, refs: [] } };
      }
      etat.cartes = etat.cartes.filter((c) => c !== carte);
      return { status: 200, json: { ok: true, supplierId, supprimes: 0, refs: [], ...(etape === 'effacer' ? { fini: true } : {}) } };
    },
  ];
  return { etat, routes };
}

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

const monter = () => mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);

describe('a card left with no supplier, on Opérations', () => {
  it('is listed under its own heading with what it means — the admitted supplier\'s card is not', async () => {
    const b = livre();
    wire(b.routes);
    const screen = await monter();
    await screen.settle();
    expect(screen.shows(TITRE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(SENS)).toBe(true);
    expect(screen.shows(RESTEE.name)).toBe(true);
    expect(screen.canPress(EFFACER), 'the erase must be present and pressable').toBe(true);
    expect(screen.texts().filter((t) => t.includes(EFFACER)), 'one card, one button').toHaveLength(1);
    screen.unmount();
  });

  it('one tap only asks, with the existing confirm; « Non, garder » backs out and nothing was sent', async () => {
    const b = livre();
    const w = wire(b.routes);
    const screen = await monter();
    await screen.settle();
    await screen.press(EFFACER);
    expect(screen.canPress(OUI)).toBe(true);
    expect(screen.canPress(NON)).toBe(true);
    expect(screen.shows(AVERT_PRODUITS), 'a card has no products or videos to warn about').toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier/effacer'), 'one tap sent the erase').toHaveLength(0);
    await screen.press(NON);
    expect(screen.canPress(OUI)).toBe(false);
    expect(screen.shows(RESTEE.name)).toBe(true);
    screen.unmount();
  });

  it('« Oui, tout effacer » erases exactly that card, says so, and the card leaves because the book no longer holds it', async () => {
    const b = livre();
    const w = wire(b.routes);
    const screen = await monter();
    await screen.settle();
    const lectures = b.etat.lecturesCartes;
    await screen.press(EFFACER);
    await screen.press(OUI);
    await screen.settle();

    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier/effacer');
    expect(envois.length, 'the confirm never reached the book').toBeGreaterThan(0);
    expect(new Set(envois.map((c) => c.body?.['supplierId'])), 'the erase named another supplier').toEqual(new Set([RESTEE.supplierId]));
    expect(b.etat.cartes.map((c) => c.supplierId), 'ASK THE BOOK: the card is gone, the admitted one kept').toEqual([ADMIS.supplierId]);
    expect(screen.shows(FAIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(b.etat.lecturesCartes, 'the cards were not re-read from the book').toBeGreaterThan(lectures);
    expect(screen.shows(RESTEE.name)).toBe(false);
    expect(screen.canPress(EFFACER)).toBe(false);
    screen.unmount();
  });

  it('an erase that fails keeps the card, says so, and the button is his again', async () => {
    const b = livre();
    b.etat.rater = 1;
    wire(b.routes);
    const screen = await monter();
    await screen.settle();
    await screen.press(EFFACER);
    await screen.press(OUI);
    await screen.settle();

    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(FAIT)).toBe(false);
    expect(screen.shows(RESTEE.name)).toBe(true);
    expect(screen.canPress(EFFACER)).toBe(true);

    await screen.press(EFFACER);
    await screen.press(OUI);
    await screen.settle();
    expect(screen.shows(FAIT)).toBe(true);
    expect(b.etat.cartes.map((c) => c.supplierId)).toEqual([ADMIS.supplierId]);
    screen.unmount();
  });
});
