import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — what « Renvoyer à Séra » says for each of Shop+'s answers
 *     (RESTAURATION-TRACE-3, the second walk) ═══
 *
 * Every answer below is one the pinned `@platform/recorded-answers` holds for
 * Shop+'s `POST /checkout/dispatch/:orderId/resend-sera`, recorded by Shop+'s
 * own suites (its renvoi-sera end-to-end test): the
 * walk harness refuses any other — a stand-in may only say what the real door
 * was recorded saying.
 *
 * The answers, as Shop+ gives them (worker/index.ts « RENVOYER À SÉRA » and
 * worker/order-do.ts `/entry/renvoi-sera`): 202 {ok,status:'queued'};
 * 409 {ok:false,reason:'already_pending'|'nothing_delivered'};
 * 409 {ok:false,reason:'delivery_ended',ending:'colis_perdu'};
 * 404 {ok:false,reason:'not_found'}; 401 {error:'unauthorized'}.
 * For each: the tree survives, the sentence is said, and the button is gone
 * or still his to press as the answer says. Nothing about appearance.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const PORTE = '/checkout/dispatch/ord-attente/resend-sera';

const ATTENTE = {
  orderId: 'ord-attente',
  productVersionId: 'pv-bazin',
  productName: 'Bazin riche',
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-12-01T08:00:00.000Z',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-01T08:00:01.000Z',
};
const ligne = {
  ok: true,
  exists: true,
  orderId: 'ord-attente',
  state: 'confirmed',
  createdAt: '2026-12-01T08:00:00.000Z',
  contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: 'pv',
  zoneTo: 'Gounghin',
  remboursement: null,
  aVerifier: null,
  refusParAcheteuse: false,
  colis: null,
  signalement: null,
};

const routes = (renvoi: { status: number; json: Record<string, unknown> }): Route[] => [
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ATTENTE] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
  (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
  (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: [ligne] } } : null),
  (path) => (path === PORTE ? renvoi : null),
];

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

async function appuyer(renvoi: { status: number; json: Record<string, unknown> }) {
  storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
  const fil = wire(routes(renvoi));
  const screen = await mountEcran(<SCommandesReel />);
  await screen.settle();
  await screen.press('Bazin riche');
  await screen.press('Renvoyer à Séra');
  await screen.settle();
  return { fil, screen };
}

describe('RESTAURATION-TRACE-3 — « Renvoyer à Séra » says what Shop+ answered', () => {
  it('202: it is noted, and the button is gone', async () => {
    const { fil, screen } = await appuyer({ status: 202, json: { ok: true, status: 'queued' } });
    expect(fil.calls.filter((c) => c.path === PORTE)).toHaveLength(1);
    expect(screen.shows("C'est noté : Shop+ renvoie cette commande à Séra."), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
  });

  it('409 already_pending: already on its way, nothing to redo, and the button is gone', async () => {
    const { screen } = await appuyer({ status: 409, json: { ok: false, reason: 'already_pending' } });
    expect(screen.shows('Cette commande est déjà en route vers Séra. Rien à refaire.')).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
  });

  it('409 nothing_delivered: nothing to send yet, the button stays, and a new press is a NEW ask (a new commandId)', async () => {
    const { fil, screen } = await appuyer({ status: 409, json: { ok: false, reason: 'nothing_delivered' } });
    expect(screen.shows("Rien à renvoyer pour l'instant : Shop+ n'a encore rien envoyé à Séra pour cette commande.")).toBe(true);
    expect(screen.canPress('Renvoyer à Séra')).toBe(true);
    await screen.press('Renvoyer à Séra');
    await screen.settle();
    const appels = fil.calls.filter((c) => c.path === PORTE);
    expect(appels).toHaveLength(2);
    expect(appels[1]!.body!['commandId']).not.toBe(appels[0]!.body!['commandId']);
  });

  it('409 delivery_ended colis_perdu: the order is over, nothing was sent, and the button is gone', async () => {
    const { screen } = await appuyer({ status: 409, json: { ok: false, reason: 'delivery_ended', ending: 'colis_perdu' } });
    expect(screen.shows("Cette commande est finie : le colis a été perdu. Rien n'a été envoyé.")).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
  });

  it('404 not_found: Shop+ does not know it, nothing was sent, and the button is gone', async () => {
    const { screen } = await appuyer({ status: 404, json: { ok: false, reason: 'not_found' } });
    expect(screen.shows("Shop+ ne trouve pas cette commande. Rien n'a été envoyé.")).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
  });

  it('401: on « À traiter » the key-C door takes the button\'s place, said as refused, and opens again', async () => {
    const { screen } = await appuyer({ status: 401, json: { error: 'unauthorized' } });
    expect(screen.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé."), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
    expect(screen.canPress('Ouvrir')).toBe(true);
  });

  it('401 on an Incidents card the supplier refused: the key-C door takes the button\'s place, said as refused, and opens again', async () => {
    const REFUSEE = { ...ATTENTE, orderId: 'ord-refusee', productName: 'Tissu', fulfillment: { refusedAt: '2026-12-01T09:00:00.000Z' } };
    storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    wire([
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [REFUSEE] } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
      (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
      (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: [{ ...ligne, orderId: 'ord-refusee' }] } } : null),
      (path) => (path === '/checkout/dispatch/ord-refusee/resend-sera' ? { status: 401, json: { error: 'unauthorized' } } : null),
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');
    await screen.press('Tissu');
    await screen.press('Renvoyer à Séra');
    await screen.settle();
    expect(screen.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé."), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows('Renvoyer à Séra')).toBe(false);
    expect(screen.canPress('Ouvrir')).toBe(true);
  });
});
