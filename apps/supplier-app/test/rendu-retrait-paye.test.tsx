import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { routeFinie } from '../src/commandes/view';
import { resolveOperationsService, type PaidOrderRow } from '../src/operations/service';
import { RETRAIT_IDLE, retraitDemande, retraitSettled } from '../src/operations/view';

/**
 * ═══ RETRAIT-PAYE-1 — the sweep when the BOOK keeps an order the screen offered ═══
 *
 * The screen offers only rows whose road its own marks say has ended, and the
 * book still judges each call. A returned order whose unit is not back on sale
 * yet looks finished here and is kept there, `409 route_en_cours`. The real
 * Worker delivers that put-back at once, so the window cannot be held on
 * workerd (`services/offer-service/test/retrait-paye.test.ts` holds it on the
 * real objects); this walk stands the book in.
 *
 * ⚠ CONTRACT-CERTIFIED to the real Worker: `409 {ok:false,reason:'route_en_cours'}`
 * is the exact body `services/offer-service/test/retrait-paye.e2e.test.ts`
 * records (R1), `200 {ok:true,status:'retire',orderId}` the one
 * `purge-essai.e2e.test.ts` records, and the rows are `/fulfillment/orders` as
 * `annuler-rembourser.e2e.test.ts` proves them (`returnedAt`, `refusedAt`).
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';

const commande = (orderId: string, productName: string, fulfillment?: Record<string, unknown>) => ({
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-01T07:00:01.000Z',
  orderId,
  productVersionId: `pv-${orderId}`,
  productName,
  paidAt: '2026-12-01T07:00:00.000Z',
  ...(fulfillment !== undefined ? { fulfillment } : {}),
});
const REVENUE = commande('ord-revenue', 'Robe brodée', {
  acceptedAt: '2026-12-01T07:10:00.000Z', readyAt: '2026-12-01T07:30:00.000Z',
  handedOverAt: '2026-12-01T08:00:00.000Z', returnedAt: '2026-12-01T11:00:00.000Z',
});
const REFUSEE = commande('ord-refusee', 'Tissu', { refusedAt: '2026-12-01T08:00:00.000Z' });
const ATTENTE = commande('ord-attente', 'Bazin riche', { acceptedAt: '2026-12-01T07:10:00.000Z' });

const contacts: Route = (path) =>
  path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null;

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('R4b — the book keeps an order the sweep offered', () => {
  it('kept by the book is counted in « Gardées », never as retired and never as a failure', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const partis = new Set<string>();
    const fil = wire([
      (path, body) =>
        path === '/fulfillment/order/retirer'
          ? body?.['orderId'] === 'ord-revenue'
            ? { status: 409, json: { ok: false, reason: 'route_en_cours' } }
            : (partis.add(String(body?.['orderId'])), { status: 200, json: { ok: true, status: 'retire', orderId: String(body?.['orderId']) } })
          : null,
      (path) =>
        path === '/fulfillment/orders'
          ? { status: 200, json: { ok: true, orders: [REVENUE, REFUSEE].filter((o) => !partis.has(o.orderId)) as never } }
          : null,
      contacts,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');
    await screen.press('Retirer les commandes finies');
    expect(screen.texts()).toContain(
      'Retirer les 2 commandes finies de cet écran ? Elles partent de votre écran et de celui du fournisseur. Vos produits restent en place. Le tableau Séra se vide à part.',
    );
    await screen.press('Oui, tout retirer');
    await screen.settle();

    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/retirer').map((c) => String(c.body?.['orderId'])).sort()).toEqual(['ord-refusee', 'ord-revenue']);
    expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain('1 commande retirée.');
    expect(screen.texts()).toContain('Gardées : 1. Ces commandes sont payées et pas encore finies.');
    expect(screen.shows("n'ont pas pu l'être"), 'a kept order counted as a failure').toBe(false);
    expect(screen.shows('Robe brodée'), 'the kept order left his screen').toBe(true);
    expect(screen.shows('Tissu')).toBe(false);
    screen.unmount();
  });

  it('a segment with no finished order offers no sweep at all; the card keeps its own control', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    const fil = wire([
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ATTENTE] as never } } : null),
      contacts,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.canPress('Retirer les commandes finies'), 'a sweep offered where nothing can leave').toBe(false);
    await screen.press('Bazin riche');
    expect(screen.canPress('Retirer cette commande'), 'the card did not open').toBe(true);
    expect(fil.calls.some((c) => c.path === '/fulfillment/order/retirer')).toBe(false);
    screen.unmount();
  });
});

describe('the book\'s new answer, read and kept by the console', () => {
  it('the port reads 409 route_en_cours by name; any other 409 stays « we do not know »', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const port = resolveOperationsService()!;
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, reason: 'route_en_cours' }), { status: 409 }));
    expect(await port.retirerCommande('k', 'ord-1')).toEqual({ ok: false, reason: 'route_en_cours' });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, reason: 'autre' }), { status: 409 }));
    expect(await port.retirerCommande('k', 'ord-1')).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('kept is keyed to its own order, is not a failure, re-reads nothing, and a new question clears it', () => {
    const s = retraitSettled('ord-1', { ok: false, reason: 'route_en_cours' });
    expect(s.then, 'the row stays: nothing to re-read').toBe('none');
    expect(s.ui.routeEnCours).toBe('ord-1');
    expect(s.ui.echec, 'a kept order is not a failure').toBeNull();
    expect(retraitDemande(s.ui, 'ord-1')?.routeEnCours).toBeNull();
    expect(RETRAIT_IDLE.routeEnCours).toBeNull();
  });

  it('« finished » is the book\'s own marks only', () => {
    const avec = (fulfillment?: Record<string, string>) => commande('ord-x', 'X', fulfillment) as unknown as PaidOrderRow;
    for (const f of ['deliveredAt', 'returnedAt', 'pickupRefusedAt', 'refusedAt']) {
      expect(routeFinie(avec({ [f]: '2026-12-01T09:00:00.000Z' })), f).toBe(true);
    }
    expect(routeFinie(avec())).toBe(false);
    expect(routeFinie(avec({ acceptedAt: 'x', readyAt: 'x', handedOverAt: 'x' }))).toBe(false);
  });
});
