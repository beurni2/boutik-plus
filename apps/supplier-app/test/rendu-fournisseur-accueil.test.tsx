import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ RENDU-RÉEL — ACCUEIL, THE PAGE SHE OPENS ON (redesign R2, S-03/S-04) ═══
 *
 * Founder card 2026-12-13 « Accueil, as in the pack ». Accueil answers « which
 * parcel do I act on next? »: four counts and the next parcels, read from the
 * SAME list Commandes shows. Each parcel's « Ouvrir » must REACH that parcel's
 * own act on Commandes — a button that opens the wrong view is a dead control
 * with a label on it. Only `globalThis.fetch` is faked; no app code is stubbed.
 */

const CODE = 'FOURN-ACCUEIL-1';

const ligne = (orderId: string, productName: string, fulfillment?: Record<string, unknown>): Record<string, unknown> => ({
  orderId,
  productName,
  productVersionId: `pv-${orderId}`,
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-12-08T07:00:00.000Z',
  zoneTo: '',
  sellerBasePrice: 6_000,
  ...(fulfillment === undefined ? {} : { fulfillment }),
});

const LIVRE = '2026-12-09T10:00:00.000Z';

type Ecran = Awaited<ReturnType<typeof mountEcran>>;
/** The name each « Ouvrir » gives a screen reader, in screen order. */
const ouvrirDe = (screen: Ecran): string[] =>
  screen.tree.root
    .findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && String(n.props['accessibilityLabel'] ?? '').startsWith('Ouvrir : '))
    .map((n) => String(n.props['accessibilityLabel']));
/** The tabs the tree marks as the current ones (a prop, not a pixel). */
const choisis = (screen: Ecran): string[] =>
  screen.tree.root
    .findAll((n) => typeof n.type === 'string' && n.props['aria-selected'] === true && n.props['accessibilityRole'] === 'tab')
    .map((n) => n.findAll((c) => typeof c.children[0] === 'string').map((c) => c.children[0]).join(''));

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('Accueil — her counts, her next parcels, and each one reaches its act', () => {
  it('counts each stage once; the delivered one is not « next »; « Ouvrir » on a parcel to accept reaches « Accepter la commande »', async () => {
    wire([
      (path) => (path === '/fulfillment/mine'
        ? { status: 200, json: { ok: true, orders: [
          ligne('a1', 'Bazin riche'),
          ligne('p1', 'Pagne wax', { acceptedAt: LIVRE }),
          ligne('p2', 'Beurre de karité', { acceptedAt: LIVRE }),
          ligne('r1', 'Sac en cuir', { acceptedAt: LIVRE, readyAt: LIVRE }),
          ligne('r2', 'Chapeau tressé', { acceptedAt: LIVRE, readyAt: LIVRE }),
          ligne('r3', 'Savon noir', { acceptedAt: LIVRE, readyAt: LIVRE }),
          ligne('b1', 'Sandales', { acceptedAt: LIVRE, readyAt: LIVRE, refuseePorteAt: LIVRE }),
          ligne('l1', 'Panier', { acceptedAt: LIVRE, readyAt: LIVRE, handedOverAt: LIVRE, deliveredAt: LIVRE }),
        ] } }
        : null),
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    const textes = screen.texts();
    const compte = (label: string): string => textes[textes.indexOf(label) + 1] ?? '';
    // Distinct counts per stage (1, 2, 3, 1), so a tile that counts the wrong
    // stage cannot pass by coincidence.
    expect(compte('À accepter'), `on screen: ${JSON.stringify(textes)}`).toBe('1');
    expect(compte('À préparer')).toBe('2');
    expect(compte('À remettre')).toBe('3');
    expect(compte('Retours')).toBe('1');
    for (const nom of ['Bazin riche', 'Pagne wax', 'Beurre de karité', 'Sac en cuir', 'Chapeau tressé', 'Savon noir', 'Sandales']) expect(screen.shows(nom), `« ${nom} » is not among her next parcels`).toBe(true);
    expect(screen.shows('Panier'), 'a delivered order is not work').toBe(false);
    expect(screen.shows('En retour'), 'the parcel coming back says so').toBe(true);

    // Each « Ouvrir » tells a screen reader WHICH parcel it opens, and the
    // rows run work first, stage by stage as Commandes orders them, then the
    // returns. (Inside one stage these rows share a paid time, so only the
    // grouping is pinned.)
    const ouvrir = ouvrirDe(screen);
    const groupe = (de: number, a: number): string[] => ouvrir.slice(de, a).sort();
    expect(ouvrir, `rows: ${JSON.stringify(ouvrir)}`).toHaveLength(7);
    expect(groupe(0, 1)).toEqual(['Ouvrir : Bazin riche']);
    expect(groupe(1, 3)).toEqual(['Ouvrir : Beurre de karité', 'Ouvrir : Pagne wax']);
    expect(groupe(3, 6)).toEqual(['Ouvrir : Chapeau tressé', 'Ouvrir : Sac en cuir', 'Ouvrir : Savon noir']);
    expect(groupe(6, 7)).toEqual(['Ouvrir : Sandales']);
    // « Ouvrir » on the parcel to accept lands on « À traiter », where that
    // parcel and its act are. (It opens the list it sits in; it does not
    // scroll to the card.)
    await screen.press('Ouvrir', ouvrir.indexOf('Ouvrir : Bazin riche'));
    expect(choisis(screen), 'it did not open Commandes on « À traiter »').toEqual(['À traiter', 'Commandes']);
    expect(screen.shows('Bazin riche')).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande'), `it did not reach the act. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('« Ouvrir » on a parcel coming back reaches the return-code check, on the « En route » view', async () => {
    wire([
      (path) => (path === '/fulfillment/mine'
        ? { status: 200, json: { ok: true, orders: [ligne('b1', 'Sandales', { acceptedAt: LIVRE, readyAt: LIVRE, refuseePorteAt: LIVRE })] } }
        : null),
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    expect(ouvrirDe(screen)).toEqual(['Ouvrir : Sandales']);
    await screen.press('Ouvrir');
    expect(choisis(screen), 'a parcel coming back opens on « En route »').toEqual(['En route', 'Commandes']);
    await screen.laisserPoser();
    expect(screen.canPress('Vérifier le code de retour'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('nothing to do: she is told she is up to date, and « Voir mes commandes » takes her there', async () => {
    wire([
      (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [ligne('l1', 'Panier', { handedOverAt: LIVRE, deliveredAt: LIVRE })] } } : null),
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows('Vous êtes à jour.')).toBe(true);
    await screen.press('Voir mes commandes');
    expect(screen.shows('Rien à préparer pour le moment.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a parcel still moving that a fresh read no longer carries is not kept as work: her counts follow the new read', async () => {
    // The first page of her list carries every order still moving, so a
    // remembered « coming back » parcel missing from it is out of date.
    let premier = true;
    wire([
      (path) => (path === '/fulfillment/mine'
        ? { status: 200, json: { ok: true, orders: premier ? [ligne('b1', 'Sandales', { acceptedAt: LIVRE, readyAt: LIVRE, refuseePorteAt: LIVRE })] : [] } }
        : null),
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows('Sandales'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    premier = false;
    // Away to Produits (which keeps no orders) and back: Accueil reads again.
    await screen.press('Produits');
    await screen.press('Accueil');
    await screen.settle();
    expect(screen.shows('Vous êtes à jour.'), `an out-of-date parcel stayed as work: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Sandales')).toBe(false);
    screen.unmount();
  });

  it('a read that never lands: the honest sentence and a « Réessayer » that reads again and shows her counts', async () => {
    let panne = true;
    const fil = wire([
      (path) => (path === '/fulfillment/mine'
        ? (panne ? { status: 503, json: { ok: false } } : { status: 200, json: { ok: true, orders: [ligne('a1', 'Bazin riche')] } })
        : null),
      (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows('Impossible de joindre le service.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    panne = false;
    const avant = fil.calls.filter((c) => c.path === '/fulfillment/mine').length;
    await screen.press('Réessayer');
    expect(fil.calls.filter((c) => c.path === '/fulfillment/mine').length).toBe(avant + 1);
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });
});
