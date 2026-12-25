import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { avecLimite } from '../src/ui/limite-erreur';
import { SCommandesReel } from '../src/commandes/screen';
import { carteAvecLieu, confierArrive } from './confier-nav';

/**
 * ═══ RENDU-RÉEL — CONFIER-PLUS-TARD: « Confier » COMES AFTER THE CONSOLE OPENS, AND COSTS ONLY ITSELF ═══
 *
 * To keep the console's first load under its signed limit, an order's
 * « Confier » part (create the course, choose the rider) now comes in the
 * riders desk's file, fetched when his order's page asks for it. On a page
 * opened with no network after a release, that file may not come. The walk:
 *   · the file does not arrive: his order's page stays (the page's own
 *     boundary never takes it over); the place of « Confier » says the part
 *     did not open, with « Recharger la page » and « Réessayer »; the rest of
 *     the page is still his (« Annuler et rembourser », « Retour »);
 *   · « Réessayer », with the file back, loads the real part: « Créer la
 *     course » is pressable, the course reaches Séra's door, and he reaches
 *     the rider choice.
 *
 * ═══ BOUNDS OF THE ONE IMPORT DOUBLE (as in rendu-sections-plus-tard) ═══
 * · It ONLY makes the load fail: its factory throws the error a browser gives
 *   when a lazily loaded file cannot be fetched; it never returns a module, so
 *   no app code is replaced by a stand-in.
 * · It is set in this walk only, and removed before the « Réessayer » tap,
 *   which loads the real file.
 * · Everything else is the harness's usual boundary: `fetch`, the browser
 *   storage, and the page's own reload (`location.reload`), recorded, never run.
 * · APPEARANCE: nothing.
 */

const ZONE = '../src/coursiers/zone';
const PANNE = (): never => {
  throw new TypeError('Failed to fetch dynamically imported module');
};
const ABSENTE = "Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.";
const RECHARGER = 'Recharger la page';
const REESSAYER = 'Réessayer';
const CREER = 'Créer la course';

const PRET = {
  orderId: 'p1', productVersionId: 'pv-p1', productName: 'Sac en cuir', productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T07:00:00.000Z', zoneTo: 'Ouagadougou', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-01T07:00:01.000Z',
  fulfillment: { acceptedAt: '2026-12-01T07:10:00.000Z', readyAt: '2026-12-01T07:40:00.000Z' },
};
const LIGNE_SHOP = {
  ok: true, exists: true, orderId: 'p1', state: 'confirmed', createdAt: '2026-12-01T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: 'pv-p1', zoneTo: 'Ouagadougou', remboursement: null, aVerifier: null,
  refusParAcheteuse: false, colis: null, signalement: null,
};
/** Séra's recorded forms, as rendu-commandes-colis writes them. */
const LIBRE = {
  riderId: 'r-1', displayName: 'Issa', phoneAlias: 'alias-issa', certified: true, assignable: true,
  privacyAck: { ackAt: '2026-09-23T07:00:00.000Z', noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: '2026-09-23T07:00:05.000Z', confirmedBy: 'server' },
};
const FENETRE = { start: '2026-09-23T09:00:00.000Z', end: '2026-09-23T17:00:00.000Z' };
const LIEU = { zone: 'Ouagadougou', landmark: "À l'échangeur, portail vert", directions: 'Après le rond-point', maskedRelay: '' };
const admise = { v: false };

const routes: Route[] = [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PRET] } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [carteAvecLieu('sup-1')] } } : null),
  // The supplier never sent a ready photo: the course goes without one, at once.
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
  (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: [] } } : null),
  (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
  (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: [LIGNE_SHOP] } } : null),
  (p) =>
    p === '/ops/board'
      ? {
          status: 200,
          json: {
            ok: true,
            board: {
              queued: admise.v ? [{ taskId: 't-p1', orderId: 'p1', admittedAt: '2026-09-23T09:00:00.000Z', window: FENETRE, location: LIEU }] : [],
              riders: [LIBRE],
              assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
            },
          },
        }
      : null,
  (p, body) => {
    if (p !== '/ops/task') return null;
    if (typeof body?.['command_id'] !== 'string' || body?.['orderId'] !== 'p1') return { status: 400, json: { ok: false, reason: 'malformed' } };
    admise.v = true;
    return { status: 200, json: { ok: true, admitted: true, duplicate: false, taskId: 't-p1' } };
  },
];

describe('CONFIER-PLUS-TARD — « Confier » on an order\'s page comes after the console opens', () => {
  const lieuAvant = (globalThis as { location?: unknown }).location;
  let rechargements = 0;

  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage({ 'boutik.operateur.cle': 'cle-ops', 'boutik.livraisons.cle': 'cle-c', 'boutik.coursiers.cle': 'cle-sera' });
    rechargements = 0;
    admise.v = false;
    (globalThis as { location?: unknown }).location = { reload: () => { rechargements += 1; } };
  });
  afterEach(() => {
    vi.doUnmock(ZONE);
    (globalThis as { location?: unknown }).location = lieuAvant;
    delete (globalThis as { fetch?: unknown }).fetch;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  it('its file does not arrive: the page stays and says so, « Recharger la page » reloads, and « Réessayer » loads it — the course reaches Séra and he reaches the rider choice', async () => {
    vi.doMock(ZONE, PANNE);
    const w = wire(routes);
    const Page = avecLimite(SCommandesReel);
    const s = await mountEcran(<Page />);
    await s.settle();
    await s.press('Prêt à livrer');
    await s.press('Sac en cuir · Ouagadougou');
    await confierArrive(s);

    // The part did not come: said where it would have been, and nothing else is lost.
    expect(s.shows(ABSENTE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(RECHARGER)).toBe(true);
    expect(s.canPress(REESSAYER)).toBe(true);
    expect(s.shows(CREER), 'no « Créer la course » from a file that never came').toBe(false);
    expect(s.canPress('Annuler et rembourser'), 'the rest of his order page is still his').toBe(true);
    expect(s.canPress('Retour')).toBe(true);
    expect(w.calls.some((c) => c.path === '/ops/task'), 'nothing was sent').toBe(false);

    await s.press(RECHARGER);
    expect(rechargements, '« Recharger la page » reloads the page').toBe(1);

    // The network is back: « Réessayer » asks for the real file.
    vi.doUnmock(ZONE);
    await s.press(REESSAYER);
    await confierArrive(s);
    expect(s.shows(ABSENTE)).toBe(false);
    expect(s.canPress(CREER), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await s.settle();
    const envoyes = w.calls.filter((c) => c.path === '/ops/task' && c.method === 'POST');
    expect(envoyes, 'the course reached Séra once').toHaveLength(1);
    expect(envoyes[0]!.body?.['orderId']).toBe('p1');
    expect(s.shows('Choisissez un coursier libre'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Confier à Issa')).toBe(true);
    s.unmount();
  }, 20_000);
});
