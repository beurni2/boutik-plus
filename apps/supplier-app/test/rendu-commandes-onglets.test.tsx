import React from 'react';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { installerHistorique, retirerHistorique } from './doubles/historique';
import { SCommandesReel } from '../src/commandes/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 PHASE 3a: THE COMMANDES TABS AND EACH ORDER'S PAGE ═══
 *
 * The pack's Commandes (F-20 to F-27) on his console: « Tous » first, then
 * « À accepter » and « En préparation » (two views of the orders still with
 * the supplier, split by whether she accepted), « Prêt à livrer », « En
 * route », « Terminées », « Incidents »; a row opens the order on its own
 * page. The four questions, for this slice:
 *   · did the tree survive — every tab press, the row's press, « Retour »,
 *     the phone's Back;
 *   · is the primary act present, pressable and wired — the row opens THAT
 *     order's page, the tab shows THAT stage's orders;
 *   · does an act that fires by itself leave a way out — the minute's re-read
 *     moves the page with its order, and closes it when the order is gone;
 *   · can he reach the next step — « Retour » and Back land on the tab he
 *     left, never on « Tous ».
 *
 * Only `globalThis.fetch` is faked (the book's own shape) and the browser
 * history (the shared double). Nothing here claims how a tab or a row LOOKS:
 * a selected tab is asked through `aria-selected`, which is what a screen
 * reader hears, never its colour.
 */

const OPS = 'boutik.operateur.cle';
const REFRESH_EVERY_MS = 60_000;

const BASE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-14T07:00:01.000Z',
  paidAt: '2026-12-14T07:00:00.000Z',
};
const commande = (orderId: string, productName: string, fulfillment?: Record<string, unknown>) => ({
  ...BASE,
  orderId,
  productVersionId: `pv-${orderId}`,
  productName,
  ...(fulfillment !== undefined ? { fulfillment } : {}),
});
const ACCEPTEE_F = { acceptedAt: '2026-12-14T07:10:00.000Z' };
const PRETE_F = { ...ACCEPTEE_F, readyAt: '2026-12-14T07:30:00.000Z' };
/** Paid, not accepted yet. */
const NOUVELLE = commande('ord-nouvelle', 'Bazin riche');
/** Accepted, being prepared. */
const ACCEPTEE = commande('ord-acceptee', 'Sac en cuir', ACCEPTEE_F);
/** Ready at the stall. */
const PRETE = commande('ord-prete', 'Pagne wax', PRETE_F);

const livre = (orders: () => readonly unknown[]): Route =>
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: orders() as never } } : null);
const contacts: Route = (path) =>
  path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;
const preuve: Route = (path) =>
  path === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null;

const brut = (n: ReactTestInstance): string => n.children.map((c) => (typeof c === 'string' ? c : brut(c))).join('');
/** The tab bar as a screen reader hears it: each tab's words, and the one selected. */
const onglets = (s: Screen): { tous: string[]; choisi: string[]; noms: string[] } => {
  const portant = s.tree.root.findAll((n) => n.props['accessibilityRole'] === 'tab' && typeof n.props['onPress'] === 'function');
  // One tab is one control: the innermost node carrying it, never also its wrapper.
  const tabs = portant.filter((h) => !portant.some((o) => o !== h && h.findAll((x) => x === o).length > 0));
  return {
    tous: tabs.map(brut),
    choisi: tabs.filter((n) => n.props['aria-selected'] === true).map(brut),
    noms: tabs.map((n) => String(n.props['accessibilityLabel'] ?? '')),
  };
};

async function minute(s: Screen): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(REFRESH_EVERY_MS);
  });
  await s.settle();
}

beforeEach(() => {
  wiredEnv();
  storage({ [OPS]: 'cle-ops' });
});
afterEach(() => {
  vi.useRealTimers();
  retirerHistorique();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the Commandes tabs (pack F-20 to F-26)', () => {
  it('lands on « Tous » with every order; « À accepter » and « En préparation » split the orders still with the supplier', async () => {
    wire([livre(() => [NOUVELLE, ACCEPTEE, PRETE]), contacts, preuve]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();

    // Seven tabs in the pack's order, each with its own count; « Tous » chosen.
    expect(onglets(s).tous).toEqual([
      'Tous3', 'À accepter1', 'En préparation1', 'Prêt à livrer1', 'En route0', 'Terminées0', 'Incidents0',
    ]);
    expect(onglets(s).choisi).toEqual(['Tous3']);
    // A screen reader hears the word and its count apart.
    expect(onglets(s).noms.slice(0, 2)).toEqual(['Tous, 3', 'À accepter, 1']);
    for (const nom of ['Bazin riche', 'Sac en cuir', 'Pagne wax']) expect(s.shows(nom), nom).toBe(true);

    await s.press('À accepter');
    expect(onglets(s).choisi).toEqual(['À accepter1']);
    expect(s.shows('Bazin riche')).toBe(true);
    expect(s.shows('Sac en cuir'), 'an accepted order still asks to be accepted').toBe(false);
    expect(s.shows('Pagne wax')).toBe(false);

    await s.press('En préparation');
    expect(onglets(s).choisi).toEqual(['En préparation1']);
    expect(s.shows('Sac en cuir')).toBe(true);
    expect(s.shows('Bazin riche'), 'an order not accepted told as being prepared').toBe(false);
    expect(s.shows('Pagne wax')).toBe(false);

    await s.press('Prêt à livrer');
    expect(s.shows('Pagne wax')).toBe(true);
    expect(s.shows('Sac en cuir')).toBe(false);
    s.unmount();
  });

  it('an empty tab says so in its own words, never a blank', async () => {
    wire([livre(() => [NOUVELLE]), contacts]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('En préparation');
    expect(s.texts()).toContain(t('commandes.vide_preparation'));
    await s.press('En route');
    expect(s.texts()).toContain(t('commandes.vide_en_route'));
    await s.press('À accepter');
    expect(s.shows('Bazin riche')).toBe(true);
    expect(s.shows(t('commandes.vide_a_accepter'))).toBe(false);
    s.unmount();
  });

  it('with no order at all, « Tous » says where the paid orders will come', async () => {
    wire([livre(() => []), contacts]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(s.texts()).toContain(t('commandes.vide_tous'));
    s.unmount();
  });
});

describe('each order on its own page (pack F-27)', () => {
  it('the row opens THAT order\'s page; « Retour » comes back to the tab he left, never to « Tous »', async () => {
    wire([livre(() => [NOUVELLE, ACCEPTEE, PRETE]), contacts, preuve]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('En préparation');
    await s.press('Sac en cuir');

    // The page: that order, its acts, no tab bar and no other order.
    expect(s.shows('ord-acceptee')).toBe(true);
    expect(s.canPress('Retirer cette commande')).toBe(true);
    expect(s.shows('Bazin riche'), 'the page holds one order').toBe(false);
    expect(onglets(s).tous, 'the tabs belong to the list').toEqual([]);

    await s.press('Retour');
    expect(onglets(s).choisi, 'back on the tab he left').toEqual(['En préparation1']);
    expect(s.canPress('Sac en cuir')).toBe(true);
    expect(s.shows('Bazin riche')).toBe(false);
    s.unmount();
  });

  it('the phone\'s Back closes the page onto the same tab, and never leaves the console', async () => {
    const nav = installerHistorique();
    wire([livre(() => [NOUVELLE, ACCEPTEE]), contacts]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('À accepter');
    await s.press('Bazin riche');
    await s.settle();
    expect(nav.entrees, 'the page is one layer').toBe(1);

    nav.retour();
    await s.settle();
    await s.settle();
    expect(onglets(s).choisi).toEqual(['À accepter1']);
    expect(s.canPress('Bazin riche')).toBe(true);
    expect(nav.entrees).toBe(0);
    expect(nav.sorties, 'Back left the console').toBe(0);

    // « Retour » takes its own entry back: his next Back is the browser's.
    await s.press('Bazin riche');
    await s.settle();
    expect(nav.entrees).toBe(1);
    await s.press('Retour');
    await s.settle();
    await s.settle();
    expect(nav.entrees, 'the page\'s entry was left behind').toBe(0);
    s.unmount();
  });

  it('the minute\'s re-read moves the page with its order, and closes it when the order leaves the book', async () => {
    const nav = installerHistorique();
    let book: unknown[] = [NOUVELLE, ACCEPTEE];
    wire([livre(() => book), contacts, preuve]);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Bazin riche');
    await s.settle();
    expect(s.shows('ord-nouvelle')).toBe(true);
    expect(s.shows('En attente')).toBe(true);
    expect(nav.entrees).toBe(1);

    // She accepted and made it ready while he looked: the page stays on it.
    book = [{ ...NOUVELLE, fulfillment: PRETE_F }, ACCEPTEE];
    await minute(s);
    expect(s.shows('ord-nouvelle'), `the page lost its order. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Prête'), 'the page did not follow its order').toBe(true);
    expect(s.canPress('Retour')).toBe(true);

    // It left the book: the page closes by itself onto the list, never a
    // blank, and the list says why he is back on it.
    book = [ACCEPTEE];
    await minute(s);
    expect(s.shows('ord-nouvelle'), 'a page for an order the book no longer holds').toBe(false);
    expect(onglets(s).choisi).toEqual(['Tous1']);
    expect(s.canPress('Sac en cuir')).toBe(true);
    expect(s.texts(), 'the page closed without a word').toContain(t('commandes.page_partie'));
    // …and its Back entry goes with it: his next Back is not swallowed by a page that is gone.
    await s.settle();
    await s.settle();
    expect(nav.entrees, 'a Back entry left for a page that closed').toBe(0);
    // The sentence is for that moment only: his next tab press clears it.
    await s.press('En préparation');
    expect(s.shows(t('commandes.page_partie'))).toBe(false);
    s.unmount();
  });

  it('the page shows the order\'s photo, and a row with no photo keeps the photo\'s place', async () => {
    process.env['EXPO_PUBLIC_MEDIA_BASE'] = 'http://media.test';
    wire([livre(() => [{ ...NOUVELLE, productPhotoRef: 'media/bazin.jpg' }, ACCEPTEE]), contacts]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(s.images()).toEqual(['http://media.test/media/bazin.jpg?v=thumb']);
    await s.press('Bazin riche');
    expect(s.shows('ord-nouvelle')).toBe(true);
    expect(s.images(), 'the page lost the photo the row had').toEqual(['http://media.test/media/bazin.jpg?v=thumb']);
    s.unmount();
  });
});

describe('the test-order sweep holds the rows shut while it runs (its closing sentence is never lost)', () => {
  it('no row opens while « Oui, tout retirer » works; they open again when it is done, and its sentence stays', async () => {
    const FINIE = commande('ord-finie', 'Chaussures', { ...PRETE_F, handedOverAt: '2026-12-14T08:00:00.000Z', deliveredAt: '2026-12-14T09:00:00.000Z' });
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => {
      lacher = r;
    });
    let partie = false;
    const w = wire([
      livre(() => (partie ? [NOUVELLE] : [NOUVELLE, FINIE])),
      contacts,
      preuve,
      (path) => (path === '/fulfillment/order/retirer' ? ((partie = true), { status: 200, json: { ok: true, status: 'retire', orderId: 'ord-finie' } }) : null),
    ]);
    const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
    (globalThis as { fetch: unknown }).fetch = async (i: string, n?: RequestInit) => {
      const reponse = inner(i, n);
      if (new URL(i, 'http://x').pathname === '/fulfillment/order/retirer') await tenue;
      return reponse;
    };
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press(t('operations.balayage_action'));
    await s.press(t('operations.balayage_oui'));
    await s.settle();
    expect(w.calls.some((c) => c.path === '/fulfillment/order/retirer'), 'the sweep never left').toBe(true);
    expect(s.canPress('Bazin riche'), 'a row opened under a running sweep').toBe(false);

    lacher();
    await s.settle();
    await s.settle();
    expect(s.canPress('Bazin riche'), 'the rows stayed shut after the sweep').toBe(true);
    expect(s.shows(t('operations.balayage_fini_une')), `the sweep's sentence was lost. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });
});
