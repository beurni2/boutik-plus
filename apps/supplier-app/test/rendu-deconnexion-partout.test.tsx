import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { installerOnglets, retirerOnglets } from './doubles/deconnexion-partout';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — DECONNEXION-PARTOUT: she signs out in one tab, the other follows ═══
 *
 * Her page may be open in two tabs of the same browser. When she signs out in
 * one — or another supplier signs in there with his own code — the other tab
 * must not go on showing her orders as if nothing happened. The browser tells
 * it (a `storage` event); it drops what it was showing, exactly as her own
 * sign-out does, and its code door says why she is there.
 *
 * Only `fetch`, the browser storage and the window's `storage` event are
 * doubled. Bound: nothing here claims how anything LOOKS.
 */

const AWA = 'FOURN-AWA-PARTOUT';
const ISSA = 'FOURN-ISSA-PARTOUT';
const CLE = 'boutik.fournisseur.code';

const commande = (orderId: string, productName: string): Record<string, unknown> => ({
  orderId,
  productName,
  productVersionId: `pv-${orderId}`,
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-12-20T07:00:00.000Z',
  sellerBasePrice: 6_000,
});
const COMMANDES: Record<string, Record<string, unknown>[]> = {
  [AWA]: [commande('ord-awa', 'Pagne de Awa')],
  [ISSA]: [commande('ord-issa', 'Sac de Issa')],
};
/** Each code reads its own orders; an unknown code is refused, as the real door does. */
const lectures: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/mine' && path !== '/fulfillment/mine') return null;
    const rangees = COMMANDES[(headers['authorization'] ?? '').replace(/^Bearer /, '')];
    if (rangees === undefined) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
    return path === '/offers/mine' ? { status: 200, json: { items: [] } } : { status: 200, json: { ok: true, orders: rangees } };
  },
];

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  retirerOnglets();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('DECONNEXION-PARTOUT — a sign-out in another tab reaches this one', () => {
  it('she signs out in the other tab: this one drops her orders and its door says she left in another tab', async () => {
    const appareil = storage({ [CLE]: AWA });
    const onglets = installerOnglets();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    expect(screen.shows('Pagne de Awa'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    appareil.delete(CLE);
    onglets.autreOnglet(CLE);
    await screen.settle();

    expect(screen.shows(t('fournisseur.deconnecte_ailleurs')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('fournisseur.porte_titre')), 'not at the code door').toBe(true);
    expect(screen.shows('Pagne de Awa'), 'her orders are still on screen').toBe(false);
    screen.unmount();
    expect(onglets.ecouteurs, 'the page left its ear on the window').toBe(0);
  });

  it('another supplier signs in there with his code: this tab leaves her orders, his code stays kept, and her code brings her back', async () => {
    const appareil = storage({ [CLE]: AWA });
    const onglets = installerOnglets();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    expect(screen.shows('Pagne de Awa')).toBe(true);

    appareil.set(CLE, ISSA);
    onglets.autreOnglet(CLE);
    await screen.settle();

    expect(screen.shows(t('fournisseur.deconnecte_ailleurs')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Pagne de Awa'), 'her orders are still on screen').toBe(false);
    expect(screen.shows('Sac de Issa'), 'his orders came up in her tab').toBe(false);
    expect(appareil.get(CLE), 'this tab wiped the code the other tab kept').toBe(ISSA);

    // her code at the door brings her back, and the sentence leaves with the door
    await screen.type(AWA, t('fournisseur.code_libelle'));
    await screen.press(t('fournisseur.code_ouvrir'));
    await screen.press('Commandes');
    expect(screen.shows('Pagne de Awa'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('fournisseur.deconnecte_ailleurs'))).toBe(false);
    screen.unmount();
  });

  it('her « Me déconnecter ? » question was open: it does not come back over her next visit', async () => {
    const appareil = storage({ [CLE]: AWA });
    const onglets = installerOnglets();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press(t('fournisseur.deconnexion'));
    expect(screen.shows(t('fournisseur.deconnexion_titre'))).toBe(true);

    appareil.delete(CLE);
    onglets.autreOnglet(CLE);
    await screen.settle();
    expect(screen.shows(t('fournisseur.deconnecte_ailleurs')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.type(AWA, t('fournisseur.code_libelle'));
    await screen.press(t('fournisseur.code_ouvrir'));
    expect(screen.shows(t('fournisseur.deconnexion_titre')), 'the old question came back over her page').toBe(false);
    screen.unmount();
  });

  it('the whole storage cleared in the other tab (no key named) is a sign-out too', async () => {
    const appareil = storage({ [CLE]: AWA });
    const onglets = installerOnglets();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    appareil.clear();
    onglets.autreOnglet(null);
    await screen.settle();
    expect(screen.shows(t('fournisseur.deconnecte_ailleurs')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('another tab changing something else, or keeping her same code again, changes nothing here', async () => {
    const appareil = storage({ [CLE]: AWA });
    const onglets = installerOnglets();
    wire(lectures);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    appareil.set('boutik.autre', 'x');
    onglets.autreOnglet('boutik.autre');
    appareil.set(CLE, AWA);
    onglets.autreOnglet(CLE);
    await screen.settle();
    expect(screen.shows('Pagne de Awa'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('fournisseur.deconnecte_ailleurs'))).toBe(false);
    screen.unmount();
  });
});
