import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — « À VÉRIFIER » NAMES THE PAYMENT CHECKS SHOP+ RAISES ═══
 *
 * Shop+ watches a door payment the provider never confirmed, a charge that
 * timed out on an order noted as failed, and an order noted as refunded whose
 * owed refund the provider never confirmed. Each reaches the founder's
 * Commandes tab as its own alert class, and each must read as what it is —
 * never as « another alert ». This walk mounts the real tab, opens the order,
 * and answers:
 *   · did the tree survive the tap — the card opens and the tab stands;
 *   · present AND wired — the key-C rows are read with his key C;
 *   · the alert is said in his words, by its class.
 *
 * CAPTURED: Shop+'s own seam (`a-verifier.e2e.test.ts`) records
 * `stuck_paiement_echoue` on the order whose charge timed out and was noted as
 * failed; that row is read here exactly as recorded.
 *
 * CONSTRUCTED, NOT CAPTURED: the seam does not raise `stuck_paiement_porte` or
 * `refunded_order_leg_unrefunded` in the rows it records. Each of those rows is
 * a row of that recording with ONLY its alert's class changed — and, for
 * `refunded_order_leg_unrefunded`, its state set to `refunded` (the only state
 * Shop+ raises it on) with its refund shown done, a refunded row form Shop+'s
 * recording holds. The harness checks every page against Shop+'s recorded
 * forms like any other.
 *
 * Only `globalThis.fetch` is faked. Bound: nothing here claims how anything LOOKS.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const AUTRE = 'Une autre alerte à vérifier.';

const capture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/a-verifier-lignes.json'), 'utf8'),
) as { roles: Record<string, string>; pages: string[] };
const R = capture.roles as Record<'propre' | 'fournisseur_jamais_prevenu' | 'paiement_en_attente' | 'montant_faux_apres_echec', string>;
const PAGE = JSON.parse(capture.pages[0]!) as { ok: true; orders: Record<string, unknown>[] };
const capturee = (id: string): Record<string, unknown> => structuredClone(PAGE.orders.find((r) => r['orderId'] === id)!);

/** The captured row with its one alert's class set to `classe` (and the fields given), nothing else changed. */
function avecClasse(id: string, classe: string, champs: Record<string, unknown> = {}): Record<string, unknown> {
  const row = { ...capturee(id), ...champs };
  const av = row['aVerifier'] as { elements: { classe: string }[]; coupees: number };
  expect(av.elements, `${id} carries exactly one alert in the recording`).toHaveLength(1);
  av.elements[0]!.classe = classe;
  return row;
}

/** His book holds only the clean order: the flagged row is listed above the segments. */
const PROPRE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-11-26T09:00:01.000Z',
  paidAt: '2026-11-26T09:00:00.000Z',
  orderId: R.propre,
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
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-26T11:45:00.000Z'));
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

describe('« À vérifier » — the payment checks Shop+ raises are said by their class', () => {
  const cas: [string, string, string, Record<string, unknown>?][] = [
    [
      'stuck_paiement_porte',
      'fournisseur_jamais_prevenu',
      "Le paiement à la porte a été demandé. Le service de paiement ne l'a pas confirmé à temps. Regardez si la cliente a payé.",
    ],
    [
      'refunded_order_leg_unrefunded',
      'fournisseur_jamais_prevenu',
      "La commande est notée comme remboursée. Mais le service de paiement n'a pas confirmé qu'il a rendu à la cliente tout l'argent dû.",
      // A refunded order with no bag: Shop+'s recorded form holds her contact back.
      { state: 'refunded', remboursement: { etat: 'fait' }, contact: null },
    ],
  ];
  for (const [classe, role, phrase, champs] of cas) {
    it(`${classe}: opening the order says it in his words, never « another alert »`, async () => {
      storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
      const id = R[role as keyof typeof R];
      const fil = wire(routes(avecClasse(id, classe, champs)));
      const screen = await mountEcran(<SCommandesReel />);
      await screen.settle();

      const lecture = fil.calls.filter((c) => c.path === '/checkout/dispatch');
      expect(lecture.length, 'the key-C rows were never read').toBeGreaterThan(0);
      expect(lecture[0]!.headers['authorization']).toBe('Bearer cle-c');
      expect(screen.texts(), `On screen: ${JSON.stringify(screen.texts())}`).toContain(id);
      expect(screen.texts().filter((t) => t === 'À vérifier')).toHaveLength(1);

      await screen.press(id);
      expect(screen.shows(phrase), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(AUTRE), 'a class Shop+ names is never « another alert »').toBe(false);
      // The tree survived the tap: the book is still there.
      expect(screen.shows('Bazin riche')).toBe(true);
      screen.unmount();
    });
  }

  it('stuck_paiement_echoue: the recorded row of a charge noted as failed after a timeout says it in his words, beside its other alert', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    const id = R.montant_faux_apres_echec;
    const row = capturee(id);
    expect(
      (row['aVerifier'] as { elements: { classe: string }[] }).elements.map((e) => e.classe),
      'the recording carries the class this walk reads',
    ).toEqual(['genuine_webhook_after_local_failure', 'stuck_paiement_echoue']);
    const fil = wire(routes(row));
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();

    const lecture = fil.calls.filter((c) => c.path === '/checkout/dispatch');
    expect(lecture.length, 'the key-C rows were never read').toBeGreaterThan(0);
    expect(lecture[0]!.headers['authorization']).toBe('Bearer cle-c');
    expect(screen.texts().filter((t) => t === 'À vérifier')).toHaveLength(1);

    await screen.press(id);
    expect(screen.shows(
      "Le service de paiement n'a pas répondu à temps et le paiement est noté comme échoué. Regardez s'il a quand même pris l'argent de la cliente.",
    ), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(
      'Le service de paiement dit que la cliente a payé. Mais la commande était déjà notée comme non payée.',
    ), 'its other alert is still said').toBe(true);
    expect(screen.shows(AUTRE), 'a class Shop+ names is never « another alert »').toBe(false);
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });
});
