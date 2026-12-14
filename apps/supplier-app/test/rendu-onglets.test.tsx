import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { fenetre } from './doubles/react-native';

/**
 * ═══ RENDU-RÉEL — THE SUPPLIER PAGE'S DESTINATIONS, DRIVEN ═══
 *
 * FOUNDER, 2026-12-13 (redesign R2, his card « Accueil, as in the pack »):
 * four destinations — Accueil, Commandes, Produits, Historique — and the page
 * OPENS on Accueil. This replaces his 2026-08-15 ruling (row « Mes produits ·
 * Commandes · En route · Livré », opening on Mes produits): « En route » is now
 * a view inside Commandes, « Livré » is Historique.
 *
 * The doubles this mount needs (expo-image-manipulator, expo-file-system) are
 * described in vitest.config.ts; both THROW rather than fake.
 *
 * ⚠ ORDER IS NOT APPEARANCE. « which string the tree renders before which » is
 * the same kind of fact as « is this control pressable ». Where the bar sits
 * on the glass stays with his eyes.
 */

const CODE = 'FOURN-TEST-1';

/** The four destinations, in the order she reads them. */
const ORDRE = ['Accueil', 'Commandes', 'Produits', 'Historique'] as const;

const routes: Route[] = [
  (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
];

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
  wire(routes);
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/** The destinations the tree marks as the current one (a prop, not a pixel). */
const choisis = (screen: Awaited<ReturnType<typeof mountEcran>>): string[] =>
  screen.tree.root
    .findAll((n) => typeof n.type === 'string' && n.props['aria-selected'] === true && n.props['accessibilityRole'] === 'tab')
    .map((n) => n.findAll((c) => typeof c.children[0] === 'string').map((c) => c.children[0]).join(''));

describe('BOUTIK-R2 — the supplier page’s four destinations', () => {
  it('the bar reads « Accueil · Commandes · Produits · Historique », in that order', async () => {
    const screen = await mountEcran(<FournisseurApp />);
    for (const label of ORDRE) {
      expect(screen.canPress(label), `« ${label} » is not a pressable destination`).toBe(true);
    }
    const textes = screen.texts();
    const lus = [...ORDRE]
      .map((l) => ({ l, at: textes.findIndex((x) => x === l) }))
      .sort((a, b) => a.at - b.at)
      .map((x) => x.l);
    expect(lus, `the bar reads ${JSON.stringify(lus)}`).toEqual([...ORDRE]);
    screen.unmount();
  });

  it('every destination is pressable and reaches its OWN screen, and the bar stays', async () => {
    /**
     * The landing destination is pressed LAST: it is already on screen at
     * mount, so pressing it first would prove nothing about its onPress.
     */
    const screen = await mountEcran(<FournisseurApp />);
    const attendu: readonly (readonly [string, string])[] = [
      ['Commandes', "Aucune commande pour l'instant"],
      ['Produits', 'C’est l’équipe Boutik+ qui ajoute vos produits'],
      ['Historique', "Aucune livraison terminée pour l'instant"],
      ['Accueil', 'Vous êtes à jour. Aucun colis ne demande votre action.'],
    ];
    for (const [label, sien] of attendu) {
      await screen.press(label);
      await screen.settle();
      expect(screen.texts().length, `the tree died on « ${label} »`).toBeGreaterThan(0);
      expect(screen.shows(sien), `« ${label} » did not open its own screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(choisis(screen), `the bar does not say « ${label} » is the one open`).toContain(label);
      for (const autre of ORDRE) expect(screen.canPress(autre), `« ${autre} » left the bar on « ${label} »`).toBe(true);
    }
    screen.unmount();
  });

  it('Commandes holds its two views: « À traiter » and « En route », each its own sentence', async () => {
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    expect(choisis(screen)).toEqual(['À traiter', 'Commandes']);
    await screen.press('En route');
    expect(screen.shows('Aucun colis en route.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(choisis(screen)).toEqual(['En route', 'Commandes']);
    // The destination always opens on its first view again.
    await screen.press('Produits');
    await screen.press('Commandes');
    expect(choisis(screen)).toEqual(['À traiter', 'Commandes']);
    screen.unmount();
  });

  it('the page OPENS on Accueil, and only Accueil is marked as the one open', async () => {
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows('Vos prochaines actions'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows("Aucune commande pour l'instant"), 'two screens rendered at once').toBe(false);
    expect(choisis(screen)).toEqual(['Accueil']);
    screen.unmount();
  });

  it('Aide opens from the header, and its way back reaches Commandes on « À traiter », even after « En route »', async () => {
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    await screen.press('Aide');
    expect(screen.shows("Besoin d'aide ?")).toBe(true);
    await screen.press('Revenir à mes commandes');
    expect(screen.shows("Aucune commande pour l'instant"), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(choisis(screen), 'the way back promised « mes commandes », not the road').toEqual(['À traiter', 'Commandes']);
    screen.unmount();
  });
});

/**
 * THE SAME PAGE AT A LAPTOP'S WIDTH. From 768 px the destinations move to a
 * side menu and Aide / « Me déconnecter » to a top bar — a different branch of
 * the same screen, so it is driven too. The width is a number the screen
 * branches on, never a claim about how the menu looks.
 */
describe('BOUTIK-R2 — the same destinations on a wide screen (side menu)', () => {
  beforeEach(() => { fenetre.largeur = 1024; });
  afterEach(() => { fenetre.largeur = 360; });

  it('the side menu reads the four destinations in order, each reaches its own screen, and Aide and « Me déconnecter » stay at hand', async () => {
    const screen = await mountEcran(<FournisseurApp />);
    const textes = screen.texts();
    const lus = [...ORDRE]
      .map((l) => ({ l, at: textes.findIndex((x) => x === l) }))
      .sort((a, b) => a.at - b.at)
      .map((x) => x.l);
    expect(lus, `the side menu reads ${JSON.stringify(lus)}`).toEqual([...ORDRE]);
    expect(choisis(screen)).toEqual(['Accueil']);
    const attendu: readonly (readonly [string, string])[] = [
      ['Commandes', "Aucune commande pour l'instant"],
      ['Produits', 'C’est l’équipe Boutik+ qui ajoute vos produits'],
      ['Historique', "Aucune livraison terminée pour l'instant"],
      ['Accueil', 'Vous êtes à jour. Aucun colis ne demande votre action.'],
    ];
    for (const [label, sien] of attendu) {
      await screen.press(label);
      await screen.settle();
      expect(screen.shows(sien), `« ${label} » did not open its own screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(choisis(screen), `the side menu does not say « ${label} » is the one open`).toContain(label);
      for (const autre of [...ORDRE, 'Aide', 'Me déconnecter']) expect(screen.canPress(autre), `« ${autre} » left the screen on « ${label} »`).toBe(true);
    }
    await screen.press('Me déconnecter');
    await screen.press('Oui, me déconnecter'); // it asks first (pack S-30)
    await screen.settle();
    expect(screen.shows('Votre espace Boutik+'), `sign-out did not reach the door: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
