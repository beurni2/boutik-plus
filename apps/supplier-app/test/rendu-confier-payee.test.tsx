import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { ConfierCoursier } from '../src/commandes/confier';
import type { PaidOrderRow } from '../src/operations/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';

/**
 * ═══ RENDU-RÉEL — RETOUR-NOMMÉ-1: « Retirer la course » on « Confier », for
 * an order whose buyer paid, driven ═══
 *
 * A course the buyer paid for stays on Séra's board until its road ends: the
 * retire door refuses it by name, `commande_payee_en_cours`, and moves
 * nothing. This card says so in his words, never as a failed retire; it takes
 * the retire act away (Séra would refuse it again), tells him the way through
 * the Coursiers desk (« Retirer cette course », then « Reprendre » while the
 * rider does not have the parcel), and asks the board again, so
 * he sees who holds the course now.
 *
 * The road walked: the board was read before a rider took the course, so the
 * card offered « Créer la course »; Séra answered that the order already has
 * a course (the certified 409, as in rendu-confier.test.tsx); he chose
 * « Retirer la course »; Séra kept it. Read again, the board shows the course
 * confided to its rider, with the stall stop still ahead (the manifest's form
 * as the real Worker answered it in courses-reprendre.e2e.test.ts).
 *
 * The four questions: the tree survives every tap · the retire CALLS the door
 * once · the refusal is named and leaves a way out that exists · after it the
 * BOARD is asked again and the card says who has the course.
 */

const CLE_SLOT = 'boutik.coursiers.cle';
const T = '2026-08-13T09:00:00.000Z';
const PAYEE = "La cliente a payé. La course reste sur le tableau jusqu'à la fin de sa route.";
const SUITE = "Dans « Livraisons », touchez « Retirer cette course » : si le coursier n'a pas encore le colis, « Reprendre » vous sera proposé.";

const ROW: PaidOrderRow = {
  orderId: 'ord-payee-1',
  productVersionId: 'pv-1',
  productName: 'Pagne tissé',
  productPhotoRef: '',
  offerVersion: 'v1',
  paymentMode: 'FULL_PREPAY',
  paidAt: T,
  zoneTo: 'Ouagadougou',
  sellerBasePrice: 10000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: T,
};

const BUYER: LivraisonRow = {
  orderId: 'ord-payee-1',
  state: 'paid',
  createdAt: T,
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: 'pv-1',
  zoneTo: 'Ouagadougou',
};

/** The course as the board shows it once a rider took it, the stall stop still ahead. */
const AFFECTATION = {
  ackDeadline: T,
  assignedAt: T,
  assignmentId: 'asg-payee-1',
  correlationId: 'corr-asg-payee-1',
  dispatcherId: 'fondateur',
  lease: { riderId: 'rider-boss', taskId: 'task-payee-1', version: 1 },
  orderId: ROW.orderId,
  riderId: 'rider-boss',
  status: 'acknowledged',
  taskId: 'task-payee-1',
};
const arret = (kind: string) => ({ stopId: `${kind}-asg-payee-1`, kind, assignmentId: 'asg-payee-1', taskId: 'task-payee-1', orderId: ROW.orderId });
const MANIFESTE = {
  id: 'man-rider-boss',
  riderId: 'rider-boss',
  version: 1,
  orderedStops: ['ramassage-asg-payee-1', 'livraison-asg-payee-1'],
  custodyInventory: [],
  status: 'active',
  stops: [arret('ramassage'), arret('livraison')],
  currentStop: arret('ramassage'),
  custodyReadings: [{ orderId: ROW.orderId, reading: 'inconnue', asOf: null }],
};

/**
 * Séra's book for this road: the first board read is from before the rider
 * took the course; every read after it shows the course with him. The compose
 * door answers the certified 409 (the order has a course); the retire door
 * keeps a paid course and names it, as Séra's does.
 */
function livreSera(): { routes: Route[] } {
  let lectures = 0;
  const tableau: Route = (path) => {
    if (path !== '/ops/board') return null;
    const avecCourse = lectures++ > 0;
    return {
      status: 200,
      json: {
        ok: true,
        board: {
          queued: [],
          riders: [],
          assignments: avecCourse ? [AFFECTATION] : [],
          aReprogrammer: [],
          enDeuxiemePassage: [],
          manifestes: avecCourse ? { 'rider-boss': MANIFESTE } : {},
          finDeService: {},
          colisEnCourse: {},
        },
      },
    };
  };
  // The compose door's own bounds (logistics-do.ts /ops/task, as in rendu-confier.test.tsx): a malformed body is 400.
  const compose: Route = (path, body) => {
    if (path !== '/ops/task') return null;
    const loc = body?.['location'] as Record<string, unknown> | undefined;
    const win = body?.['window'] as Record<string, unknown> | undefined;
    if (
      typeof body?.['command_id'] !== 'string' ||
      typeof body?.['orderId'] !== 'string' ||
      loc === undefined ||
      typeof loc['zone'] !== 'string' ||
      typeof loc['landmark'] !== 'string' ||
      typeof loc['directions'] !== 'string' ||
      typeof loc['maskedRelay'] !== 'string' ||
      win === undefined ||
      typeof win['start'] !== 'string' ||
      typeof win['end'] !== 'string'
    ) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    if (body['taskId'] !== undefined) return { status: 400, json: { ok: false, reason: 'task_id_is_not_yours_to_choose' } };
    return { status: 409, json: { ok: false, reason: 'order_already_has_task', taskId: 'task-payee-1', status: 'assigned' } };
  };
  const retirer: Route = (path, body) => {
    if (path !== '/ops/order/retirer') return null;
    if (typeof body?.['command_id'] !== 'string' || typeof body?.['orderId'] !== 'string') {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    return { status: 409, json: { ok: false, reason: 'commande_payee_en_cours', orderIds: [body['orderId'] as string] } };
  };
  return { routes: [tableau, compose, retirer] };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  // The map's tiles come through Shop+'s relay, at the base the dispatch read uses.
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  storage({ [CLE_SLOT]: 'cle-ops-test' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

describe('RETOUR-NOMMÉ-1 — « Retirer la course » on « Confier » for an order whose buyer paid', () => {
  it('Séra keeps the paid course: the card says why in his words, takes the retire away, says the way through « Livraisons » (« Retirer cette course », then « Reprendre » while the rider does not have the parcel), and the board, asked again, shows who has the course', async () => {
    const w = wire(livreSera().routes);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();

    await screen.press('Créer la course');
    expect(screen.canPress('Retirer la course')).toBe(true);
    await screen.press('Retirer la course');
    await screen.press('Oui, retirer');
    const retires = w.calls.filter((c) => c.path === '/ops/order/retirer');
    expect(retires.map((c) => c.body?.['orderId']), 'the retire reached the door once').toEqual([ROW.orderId]);

    expect(screen.shows(PAYEE), 'Séra’s refusal must be said in his words').toBe(true);
    expect(screen.shows(SUITE), 'and where the act that can help lives').toBe(true);
    expect(screen.shows("Cette course n'a pas été retirée"), 'a course Séra keeps is not a failed retire').toBe(false);
    expect(screen.shows('Séra a refusé. Réessayez')).toBe(false);
    expect(screen.canPress('Retirer la course'), 'Séra would refuse it again: the act is taken away').toBe(false);
    expect(w.calls.filter((c) => c.path === '/ops/board').length, 'the BOARD is asked again').toBeGreaterThanOrEqual(2);
    expect(screen.shows('Cette course est déjà lancée côté Séra : elle est confiée à rider-boss.'), 'he sees who has the course now').toBe(true);
    expect(screen.canPress('Créer la course'), 'no compose Séra would refuse').toBe(false);
    expect(screen.shows('Confier à un coursier'), 'the tree survives').toBe(true);
    screen.unmount();
  });
});
