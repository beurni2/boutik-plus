import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — WITH NO NETWORK, HER ORDER LIST STAYS, AND SAYS SO ═══
 *
 * Awa has her list open at the stall when the data drops. Her list is read
 * once for her three order tabs and kept above them, so changing tab never
 * throws away what she last saw. When a read fails because the phone has no
 * network (the browser's own word, `navigator.onLine === false`, at the moment
 * a request could not even leave), the page says it is her network
 * (`fournisseur.hors_ligne_liste` over the last list, `fournisseur.hors_ligne_vide`
 * when none was ever read) — never that the service cannot be reached. When
 * the network is there and the service does not answer, today's words stay.
 *
 * Only `fetch`, the browser storage and the browser's network flag are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'BF-QZHG-XAUP-B7QL-UCRK';
const commande = (orderId: string): Record<string, unknown> => ({
  orderId, productName: 'Bazin', productVersionId: 'pv-1', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-09-20T07:00:00.000Z', sellerBasePrice: 10_000,
});
const routes: Route[] = [
  (p) => (p === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [commande('ord-a')] } } : null),
  (p) => (p === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
];

let enLigne = true;
/** No network: the phone says it is offline, and a browser fetch rejects. */
const couper = (): void => {
  enLigne = false;
  (globalThis as { fetch: unknown }).fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
};

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
  enLigne = true;
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => enLigne });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis.navigator as { onLine?: boolean }).onLine;
});

describe('her order list with no network', () => {
  it('a tab change keeps the last list, and the page names her network, not the service', async () => {
    wire(routes);
    const s = await mountEcran(<FournisseurApp />);
    await s.press('Commandes');
    await s.settle();
    expect(s.shows('Bazin')).toBe(true);
    couper();
    await s.press('Commandes');
    await s.press('En route');
    await s.settle();
    await s.press('Commandes');
    await s.settle();
    expect(s.shows('Bazin'), `the list she had was thrown away. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(t('fournisseur.echec')), 'the service was blamed for her network').toBe(false);
    expect(s.shows(t('fournisseur.hors_ligne_liste'))).toBe(true);
    s.unmount();
  });

  it('opened with no network at all: the page names her network, not the service', async () => {
    couper();
    const s = await mountEcran(<FournisseurApp />);
    await s.press('Commandes');
    await s.settle();
    expect(s.shows(t('fournisseur.echec')), `On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(t('fournisseur.hors_ligne_vide'))).toBe(true);
    s.unmount();
  });

  it('control — the network is there and the service does not answer: today\'s words stay', async () => {
    const s = await (async () => {
      wire([(p) => (p === '/offers/mine' ? { status: 200, json: { items: [] } } : null), (p) => (p === '/fulfillment/mine' ? { status: 503, json: { ok: false } } : null)]);
      return mountEcran(<FournisseurApp />);
    })();
    await s.press('Commandes');
    await s.settle();
    expect(s.shows(t('fournisseur.echec')), JSON.stringify(s.texts())).toBe(true);
    s.unmount();
  });
});
