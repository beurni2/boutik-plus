import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { fenetre } from './doubles/react-native';
import { ouvrir } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';

/**
 * ═══ RENDU-RÉEL — the console's frame, driven (BOUTIK-R2 phase 2) ═══
 *
 * AppV2 is the only app root (AUDIT-B+2 F-60). Its chrome is now the frame of
 * the founder's design pack R2: on a phone a header with « Menu », on a tablet
 * a rail, on a laptop a side menu in three groups (Commerce · Réseau ·
 * Gestion). This walk mounts the REAL shell, waits out its boot timer, and
 * moves through it the way his thumb or his mouse does.
 *
 * The four questions: the tree survives the boot and every destination · the
 * menu and each of its destinations are present, pressable and wired (the
 * page changes, the destination is STATED as the open one) · a page that needs
 * his key says where it goes and offers the way · he reaches the next page —
 * including the operator's rooms, which a fresh device does not show until he
 * is sent to the key.
 *
 * Bound: nothing here claims how anything LOOKS (the side menu's width, the
 * green marker, the rail's size are the token checks' and his eyes').
 */

const OPS = 'cle-ops';
const OPS_SLOT = 'boutik.operateur.cle';
const CLE = "Entrer votre clé d'opérateur";

beforeEach(() => {
  wiredEnv();
  storage({});
  fenetre.largeur = 360;
});
afterEach(() => {
  fenetre.largeur = 360;
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

/** The shell boots on a real ¾ s timer (§4.3 boot 750) before the menu shows. */
async function demarrer(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

/** A section that loads its own file after the page opens (colis perdu, the
 *  fund): wait for it on real time, as rendu-sections-plus-tard does. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Behind the open phone menu: hidden from the screen reader and from his thumb. */
const cache = (n: ReactTestInstance): boolean => {
  for (let c: ReactTestInstance | null = n; c !== null; c = c.parent) {
    if (c.props['aria-hidden'] === true || c.props['pointerEvents'] === 'none') return true;
  }
  return false;
};

/** The destinations the page states as open — a selected tab, not a colour. */
const ouverts = (screen: Screen): string[] =>
  screen.tree.root
    .findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['aria-selected'] === true && !cache(n))
    .map((n) => {
      expect(n.props['accessibilityRole'], 'a selected state on a non-tab is not announced').toBe('tab');
      return n.findAll((c) => typeof c.children[0] === 'string').map((c) => c.children[0]).join('');
    });

describe('BOUTIK-R2 phase 2 — on a phone: « Menu », then the destination', () => {
  it('boot → Vue d\'ensemble with its primary action; each destination reaches its own page and back', async () => {
    const w = wire([]);
    const screen = await demarrer();
    expect(screen.canPress('Vendre un nouveau produit'), 'the overview and its one primary action').toBe(true);
    expect(screen.canPress('Menu'), 'the phone has its menu').toBe(true);
    expect(screen.canPress('Catalogue'), 'the destinations wait behind « Menu »').toBe(false);

    await screen.press('Menu');
    for (const d of ["Vue d'ensemble", 'Commandes', 'Catalogue', 'Finances']) {
      expect(screen.canPress(d), `the menu carries « ${d} »`).toBe(true);
    }
    for (const groupe of ['Commerce', 'Gestion']) expect(screen.shows(groupe), `the group « ${groupe} » is named`).toBe(true);
    for (const d of ['Fournisseurs', 'Revendeuses', 'Livraisons', 'Incidents']) {
      expect(screen.canPress(d), `a fresh device shows no operator room « ${d} »`).toBe(false);
    }
    expect(screen.shows('Réseau'), 'no empty « Réseau » group either').toBe(false);
    expect(ouverts(screen), 'the open destination is STATED').toEqual(["Vue d'ensemble"]);
    expect(screen.canPress('Vendre un nouveau produit'), 'the page behind the open menu is out of reach').toBe(false);
    await screen.press('Fermer le menu');
    expect(screen.canPress('Vendre un nouveau produit'), '« Fermer le menu » gives the page back').toBe(true);

    await ouvrir(screen, 'Catalogue');
    expect(screen.canPress(CLE), 'Catalogue says where his key goes, and offers the way').toBe(true);
    await ouvrir(screen, 'Commandes');
    expect(screen.shows('Votre clé d’opérateur'), 'Commandes opens on its key door').toBe(true);
    await ouvrir(screen, 'Finances');
    expect(screen.shows('Cet écran n’est pas relié au service pour cette version.'), 'this build has no Shop+ address: Finances says so').toBe(true);
    expect(screen.canPress('Remboursements'), 'the refunds are one choice away').toBe(true);
    expect(screen.canPress('Fonds'), 'the fund is the operator\'s: not offered on a fresh device').toBe(false);
    await ouvrir(screen, "Vue d'ensemble");
    expect(screen.canPress('Vendre un nouveau produit'), 'back on the overview, the tree intact').toBe(true);
    expect(w.calls, 'no key on this device: nothing is asked of any service').toEqual([]);
    screen.unmount();
  });

  it('the header names the page he is on, and moves with his tap', async () => {
    wire([]);
    const screen = await demarrer();
    expect(screen.shows("Vue d'ensemble"), 'the header names the overview').toBe(true);
    await ouvrir(screen, 'Finances');
    await screen.press('Menu');
    expect(ouverts(screen)).toEqual(['Finances']);
    await screen.press('Fermer le menu');
    expect(screen.texts().filter((x) => x === 'Finances').length, '« Finances » named by the header and the page').toBeGreaterThanOrEqual(2);
    screen.unmount();
  });

  it('« Entrer votre clé d\'opérateur » reaches the key door, and the operator rooms stay in the menu', async () => {
    wire([]);
    const screen = await demarrer();
    await ouvrir(screen, 'Catalogue');
    await screen.press(CLE);
    expect(screen.canPress('Ouvrir avec cette clé'), 'he stands at the key door').toBe(true);
    await screen.press('Menu');
    for (const d of ['Fournisseurs', 'Revendeuses', 'Livraisons', 'Incidents', 'Paramètres']) {
      expect(screen.canPress(d), `the operator room « ${d} » is in the menu now`).toBe(true);
    }
    expect(ouverts(screen), 'the key door stands in Fournisseurs').toEqual(['Fournisseurs']);
    await screen.press("Vue d'ensemble", 0);
    await screen.press('Menu');
    expect(screen.canPress('Incidents'), 'and they do not vanish when he leaves').toBe(true);
    // He looked at another room, then a page sends him to his key again: it
    // lands in Fournisseurs, where the key is typed — not in the last room.
    await screen.press('Revendeuses', 0);
    await ouvrir(screen, 'Catalogue');
    await screen.press(CLE);
    await screen.press('Menu');
    expect(ouverts(screen), 'the key button opens Fournisseurs again').toEqual(['Fournisseurs']);
    screen.unmount();
  });

  it('the phone menu left open does not come back over the page when the window widens, then narrows', async () => {
    wire([]);
    const screen = await demarrer();
    await screen.press('Menu');
    fenetre.largeur = 1280;
    await screen.rerender(<AppV2 />);
    fenetre.largeur = 360;
    await screen.rerender(<AppV2 />);
    expect(screen.canPress('Fermer le menu'), 'the menu is closed').toBe(false);
    expect(screen.canPress('Vendre un nouveau produit'), 'the page is in reach').toBe(true);
    screen.unmount();
  });

  it('« Vendre un nouveau produit » opens the new product with no menu, says his key comes first, and lets him leave', async () => {
    wire([]);
    const screen = await demarrer();
    await screen.press('Vendre un nouveau produit');
    expect(screen.shows('Nouveau produit')).toBe(true);
    expect(screen.canPress(CLE), 'the way to his key is offered').toBe(true);
    expect(screen.canPress('Menu'), 'the product form owns the screen: no menu').toBe(false);
    await screen.press('Terminer');
    expect(screen.canPress('Menu'), 'leaving the form brings the menu back').toBe(true);
    screen.unmount();
  });
});

describe('BOUTIK-R2 phase 2 — his key on this device: the operator rooms', () => {
  beforeEach(() => {
    storage({ [OPS_SLOT]: OPS });
  });

  it('each room opens under its own name, and the desk keeps what he typed when he changes rooms', async () => {
    wire([]);
    const screen = await demarrer();
    const pages: [string, string][] = [
      ['Fournisseurs', 'Fournisseurs'],
      ['Revendeuses', 'Clé Shop+'],
      ['Livraisons', 'Livraisons'],
      ['Incidents', 'Colis perdu en route'],
    ];
    for (const [d, ici] of pages) {
      await ouvrir(screen, d);
      await attendre(screen, () => screen.shows(ici), `« ${d} » reached and itself`);
      // Only a room whose own lists come back by the minute says so; « Livraisons » has none before his Séra key.
      expect(screen.shows('La page se met à jour toute seule, chaque minute.'), `« ${d} »: what it says of its own refresh`).toBe(d === 'Incidents');
      // The header and the page's own title both name the room he chose.
      expect(screen.texts().filter((x) => x === d).length, `« ${d} » named by the header and the page`).toBeGreaterThanOrEqual(2);
      await screen.press('Menu');
      expect(ouverts(screen), `the menu states « ${d} » as open`).toEqual([d]);
      await screen.press('Fermer le menu');
    }
    // Revendeuses holds its own key field; what he types there is the desk's
    // state, and a room change hides pixels, never facts.
    await ouvrir(screen, 'Revendeuses');
    await screen.type('cle-c-a-moitie', 'Collez la clé Shop+');
    await ouvrir(screen, 'Livraisons');
    await ouvrir(screen, 'Revendeuses');
    const champ = () => screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['value'] === 'cle-c-a-moitie');
    expect(champ().length, 'the half-typed key survived the room change').toBe(1);
    // From a room of the desk, Finances opens « Fonds » — itself a room of the
    // desk — so the desk is never put away under him.
    await ouvrir(screen, 'Finances');
    await attendre(screen, () => ouverts(screen).includes('Fonds'), 'Finances opened on « Fonds » from a room of the desk');
    await ouvrir(screen, 'Revendeuses');
    expect(champ().length, 'the half-typed key survived a visit to Finances').toBe(1);
    // The browser widened past the laptop breakpoint: the side menu replaces
    // « Menu », and the work is the SAME work — never mounted again.
    fenetre.largeur = 1280;
    await screen.rerender(<AppV2 />);
    expect(screen.canPress('Menu'), 'the laptop frame took over').toBe(false);
    expect(champ().length, 'the half-typed key survived the wider frame').toBe(1);
    screen.unmount();
  });

  it('Finances: « Ventes payées », « Remboursements » and « Fonds », the open one stated; each reaches its record', async () => {
    // The fund's address is set, so its room opens on its own door.
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://protection.test';
    wire([]);
    const screen = await demarrer();
    await ouvrir(screen, 'Finances');
    expect(screen.shows('Cet écran n’est pas relié au service pour cette version.')).toBe(true);
    expect(ouverts(screen), 'the sales are stated as the open record').toEqual(['Ventes payées']);
    await screen.press('Remboursements');
    expect(ouverts(screen)).toEqual(['Remboursements']);
    expect(screen.shows('Cet écran n’est pas relié au service pour cette version.'), 'the refunds say the same').toBe(true);
    await screen.press('Fonds');
    await attendre(screen, () => screen.shows('Clé du fonds'), "the fund's door");
    expect(ouverts(screen)).toEqual(['Fonds']);
    await screen.press('Menu');
    expect(ouverts(screen), 'the menu still says Finances').toEqual(['Finances']);
    await screen.press('Fermer le menu');
    await screen.press('Ventes payées');
    expect(ouverts(screen)).toEqual(['Ventes payées']);
    expect(screen.shows('Cet écran n’est pas relié au service pour cette version.')).toBe(true);
    screen.unmount();
  });
});

describe('BOUTIK-R2 phase 2 — wider screens: the destinations are always in view', () => {
  it('a laptop (1 280 px): the side menu, no « Menu », the open one stated and moving with his click', async () => {
    fenetre.largeur = 1280;
    wire([]);
    const screen = await demarrer();
    expect(screen.canPress('Menu'), 'no phone menu on a laptop').toBe(false);
    expect(ouverts(screen)).toEqual(["Vue d'ensemble"]);
    for (const groupe of ['Commerce', 'Gestion']) expect(screen.shows(groupe)).toBe(true);
    await screen.press('Catalogue', 0);
    expect(screen.canPress(CLE)).toBe(true);
    expect(ouverts(screen)).toEqual(['Catalogue']);
    await screen.press('Finances', 0);
    expect(screen.shows('Cet écran n’est pas relié au service pour cette version.')).toBe(true);
    // The side menu states the destination; the choice at the top states the record.
    expect(ouverts(screen)).toEqual(['Finances', 'Ventes payées']);
    screen.unmount();
  });

  it('a tablet (900 px): the rail carries every destination, each still with its word', async () => {
    fenetre.largeur = 900;
    storage({ [OPS_SLOT]: OPS });
    wire([]);
    const screen = await demarrer();
    expect(screen.canPress('Menu')).toBe(false);
    for (const d of ["Vue d'ensemble", 'Commandes', 'Catalogue', 'Fournisseurs', 'Revendeuses', 'Livraisons', 'Finances', 'Incidents', 'Paramètres']) {
      expect(screen.canPress(d), `the rail carries « ${d} »`).toBe(true);
    }
    await screen.press('Incidents', 0);
    await attendre(screen, () => screen.shows('Colis perdu en route'), 'Incidents reached');
    expect(ouverts(screen)).toEqual(['Incidents']);
    // BOUTIK-R2 phase 4c — the last room of Gestion, loaded when he opens it.
    await screen.press('Paramètres', 0);
    await attendre(screen, () => screen.shows('Accès et sécurité'), 'Paramètres reached');
    expect(ouverts(screen)).toEqual(['Paramètres', 'Accès et sécurité']);
    screen.unmount();
  });
});
