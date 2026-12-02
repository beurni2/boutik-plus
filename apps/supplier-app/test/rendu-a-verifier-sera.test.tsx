import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — « À VÉRIFIER » NAMES THE TWO MESSAGES SÉRA HAS NOT RECEIVED ═══
 *
 * Shop+ watches two messages it owes Séra once an order is confirmed: the one
 * that tells Séra the order is paid and its course may be planned
 * (`stuck_financement_sera`), and the buyer's delivery code for Séra's
 * custody (`stuck_code_sera`). Either still not delivered 15 minutes after
 * the confirmation reaches the founder's Commandes tab as its own alert class,
 * and each must read as what it is — never as « another alert ». This walk
 * mounts the real tab, opens the order, and answers:
 *   · did the tree survive the tap — the card opens and the tab stands;
 *   · present AND wired — the key-C rows are read with his key C;
 *   · the alert is said in his words, by its class, with how long ago.
 *
 * SOURCE OF THE ROW: the shape relayed across lanes on 2026-12-02 — Shop+'s
 * two new classes, shape ruled and not yet built: `aVerifier.elements[]` items
 * `{ classe, le }`, `le` the instant the order was confirmed, in Shop+'s one
 * ISO format. CONSTRUCTED, NOT CAPTURED: Shop+'s recording
 * (`fixtures/a-verifier-lignes.json`) does not raise these classes yet. Each
 * row is the recorded row of a confirmed order with ONLY its alert's class
 * changed; the harness checks every page against Shop+'s recorded forms like
 * any other. Shop+'s own Worker test of these classes will be the seam.
 *
 * Only `globalThis.fetch` is faked. Bound: nothing here claims how anything LOOKS.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const AUTRE = 'Une autre alerte à vérifier.';
const FINANCEMENT = "Séra n'a pas encore reçu le message « commande payée ». La course attend ce message. Shop+ le renvoie tout seul.";
const CODE = "Séra n'a pas encore reçu le code de livraison de la cliente. La livraison attend ce code. Shop+ le renvoie tout seul.";

const capture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/a-verifier-lignes.json'), 'utf8'),
) as { roles: Record<string, string>; pages: string[] };
const PAGE = JSON.parse(capture.pages[0]!) as { ok: true; orders: Record<string, unknown>[] };
/** A confirmed order with one alert raised after its confirmation. */
const ID = capture.roles['fournisseur_jamais_prevenu']!;
const capturee = (): Record<string, unknown> => structuredClone(PAGE.orders.find((r) => r['orderId'] === ID)!);
type Element = { classe: string; le: string };

/** The recorded row with its alerts' classes set to `classes`, each with the recorded `le`; nothing else changed. */
function avecClasses(...classes: string[]): { row: Record<string, unknown>; le: string } {
  const row = capturee();
  expect(row['state'], 'the recorded row is a confirmed order').toBe('confirmed');
  const av = row['aVerifier'] as { elements: Element[]; coupees: number };
  expect(av.elements, 'the recording carries exactly one alert on this order').toHaveLength(1);
  const le = av.elements[0]!.le;
  expect(le, "Shop+'s one ISO format").toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  av.elements = classes.map((classe) => ({ classe, le }));
  return { row, le };
}

/** His book holds one clean order: the flagged row is listed above the segments. */
const PROPRE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-01T13:00:01.000Z',
  paidAt: '2026-12-01T13:00:00.000Z',
  orderId: capture.roles['propre']!,
  productVersionId: 'pv-bazin',
  productName: 'Bazin riche',
};

const routes = (row: Record<string, unknown>): Route[] => [
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PROPRE] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
  (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: [row] } } : null),
  (path, _b, search) =>
    path === '/checkout/dlq' && search.toString() === 'compte=1' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null,
];

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

/** The real tab, his two keys on this device, the dispatch row given; opened on that order. */
async function ouvrir(row: Record<string, unknown>, le: string) {
  // Twenty minutes after the confirmation: past the 15 minutes Shop+ waits.
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(le) + 20 * 60_000);
  storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
  const fil = wire(routes(row));
  const screen = await mountEcran(<SCommandesReel />);
  await screen.settle();
  const lecture = fil.calls.filter((c) => c.path === '/checkout/dispatch');
  expect(lecture.length, 'the key-C rows were never read').toBeGreaterThan(0);
  expect(lecture[0]!.headers['authorization']).toBe('Bearer cle-c');
  expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(ID);
  expect(screen.texts().filter((t) => t === 'À vérifier')).toHaveLength(1);
  await screen.press(ID);
  return screen;
}

describe('« À vérifier » — the two messages Séra has not received are said by their class', () => {
  const cas: [string, string][] = [
    ['stuck_financement_sera', FINANCEMENT],
    ['stuck_code_sera', CODE],
  ];
  for (const [classe, phrase] of cas) {
    it(`${classe}: opening the order says which message, since when, never « another alert »`, async () => {
      const { row, le } = avecClasses(classe);
      const screen = await ouvrir(row, le);
      expect(screen.shows(`${phrase} · il y a 20 min`), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(AUTRE), 'a class Shop+ names is never « another alert »').toBe(false);
      // The tree survived the tap: the book is still there.
      expect(screen.shows('Bazin riche')).toBe(true);
      screen.unmount();
    });
  }

  it('both late on one order: each said once, in its own words', async () => {
    const { row, le } = avecClasses('stuck_financement_sera', 'stuck_code_sera');
    const screen = await ouvrir(row, le);
    expect(screen.texts().filter((t) => t.includes(FINANCEMENT)), `On screen: ${JSON.stringify(screen.texts())}`).toHaveLength(1);
    expect(screen.texts().filter((t) => t.includes(CODE))).toHaveLength(1);
    expect(screen.shows(AUTRE), 'neither is « another alert »').toBe(false);
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });
});
