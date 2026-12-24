import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { ongletCourses, pageCourse } from './livraisons-nav';
import { SZoneCoursiers } from '../src/coursiers/zone';

/**
 * ═══ RENDU-RÉEL — RETOUR-NOMMÉ-1: a paid course on « Courses sur le tableau
 * Séra », driven ═══
 *
 * A course the buyer has paid for stays on Séra's board until its road ends:
 * the retire door refuses it by name, `commande_payee_en_cours`, and moves
 * nothing. The desk says so in his words and never calls it a failure. While
 * the parcel is still at the stall (the board's manifest shows the course's
 * « ramassage » stop), it offers « Reprendre »: Séra's take-back door, which
 * gives the course back to be confided to another rider. The take-back acts
 * only on his answer that custody never began, so the desk asks the custody
 * question first, and only « Non, reprendre la course » sends that answer.
 *
 * COURSE-REPRISE-1 — Séra's yes is half of it. When the supplier had already
 * confirmed the rider's code, his order book holds the parcel as handed over:
 * the order stays « En route » and its supplier has no box for the next
 * rider's code. So his book lets go of that handover too, and « Course
 * reprise » is said only after both; when his book does not answer, only that
 * half is offered again. A stall check without a seal refuses the retire
 * itself, by name (the real door asks it before the payment): the way out is
 * offered there, never « Réessayez ».
 *
 * ⚠ The stand-ins answer only in the forms Séra's own suite records (the
 * harness fails the walk otherwise), and refuse exactly as the real doors do
 * (Séra's take-back and retire doors in logistics-do.ts; the
 * board's manifest copied from what the real Worker answered in
 * courses-reprendre.e2e.test.ts): a take-back without `custodyNotBegun: true`
 * is 428, never a kinder 200; after a stall check it is 409
 * `pickup_verified_not_sealed`; with custody out of reach it is 503
 * `custody_unverifiable`; a course that already moved on is 409 `not_active`,
 * one Séra no longer knows is 404 `unknown_assignment`. His book's door
 * answers as `services/offer-service/test/coursier-absent.e2e.test.ts` proves
 * it on real workerd.
 *
 * The four questions: the tree survives every tap · « Reprendre » is present,
 * pressable and CALLS the take-back door with his answer, only after the
 * question · each refusal is named and leaves a way out · after the act the
 * BOARD is asked again and no longer carries the course.
 */

const CLE_SLOT = 'boutik.coursiers.cle';
const CLE_CARNET_SLOT = 'boutik.operateur.cle';
const CARNET = '/fulfillment/order/coursier-absent';
const T = '2026-09-30T09:00:00.000Z';
const LOC = { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' };
const WIN = { start: T, end: '2026-09-30T15:00:00.000Z' };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PAYEE = "La cliente a payé. La course reste sur le tableau jusqu'à la fin de sa route.";
const POINTEUR = 'Pour la donner à un autre coursier, touchez « Reprendre ».';
const QUESTION = 'Le coursier a-t-il déjà pris le colis chez le vendeur ?';
const NON = 'Non, reprendre la course';
const OUI = "Oui, il l'a pris";
const VERIFIE = 'Le coursier a déjà vérifié le colis : la course continue avec lui.';
const ECHEC_REPRISE = "La course n'a pas été reprise. Réessayez.";
const CHANGEE = 'Cette course avait déjà changé. Voici le tableau à jour.';
const ENCOURS = 'Reprise en cours…';
const RESTE = "Il reste une étape : noter dans votre carnet que le colis n'est pas parti.";
const ABSENT = 'Le coursier ne revient pas';
const CHEZ_LUI = 'Le coursier a déjà pris le colis chez le vendeur, la course reste donc avec lui.';
const ECHEC_RETRAIT = "Cette course n'a pas été retirée. Réessayez.";
/** His book's own refusals, by name. */
const REFUS_NOMME = {
  unknown_order: "Séra a repris la course. Le carnet Boutik+ ne connaît pas cette commande : il n'avait rien à effacer.",
  commande_finie: "Séra a repris la course. Dans le carnet, cette commande est déjà terminée : il n'avait rien à effacer.",
  past_stall: "Séra a repris la course. Dans le carnet, le colis a déjà quitté le fournisseur : rien n'y est effacé.",
} as const;

function file(orderId: string, taskId: string): Record<string, unknown> {
  return { admittedAt: T, location: LOC, orderId, taskId, window: WIN };
}
function affectation(orderId: string, taskId: string, assignmentId: string, riderId = 'rider-boss'): Record<string, unknown> {
  return {
    ackDeadline: T,
    assignedAt: T,
    assignmentId,
    correlationId: `corr-${assignmentId}`,
    dispatcherId: 'fondateur',
    lease: { riderId, taskId, version: 1 },
    orderId,
    riderId,
    status: 'acknowledged',
    taskId,
  };
}

/**
 * One rider's manifest as Séra derives it: a course whose parcel nobody holds
 * yet has its « ramassage » stop then its « livraison » stop; a course whose
 * parcel the rider holds has only « livraison ».
 */
function manifeste(riderId: string, courses: Record<string, unknown>[], tenus: ReadonlySet<string>): Record<string, unknown> {
  const stops = courses.flatMap((a) => {
    const arret = (kind: string) => ({ stopId: `${kind}-${String(a['assignmentId'])}`, kind, assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'] });
    return tenus.has(a['orderId'] as string) ? [arret('livraison')] : [arret('ramassage'), arret('livraison')];
  });
  return {
    id: `man-${riderId}`,
    riderId,
    version: 1 + courses.filter((a) => tenus.has(a['orderId'] as string)).length,
    orderedStops: stops.map((s) => s.stopId),
    custodyInventory: courses.filter((a) => tenus.has(a['orderId'] as string)).map((a) => `pkg-${String(a['orderId'])}`),
    status: 'active',
    stops,
    currentStop: stops[0] ?? null,
    custodyReadings: courses.map((a) =>
      tenus.has(a['orderId'] as string)
        ? { orderId: a['orderId'], reading: 'coursier', asOf: T }
        : { orderId: a['orderId'], reading: 'inconnue', asOf: null },
    ),
  };
}

/**
 * Séra's board, its retire door and its take-back door as ONE book, refusing
 * like the real ones. `payees`: the orders whose buyer paid, which the retire
 * door keeps. `reprise`: how custody answers the take-back's check, or how
 * the course had already moved on between the board read and his tap — its
 * rider gave it back (`not_active`, the order waits for a rider again) or it
 * is gone from Séra's book (`unknown_assignment`). `retrait`: the orders whose
 * parcel its rider checked without sealing (`verifie`) or already holds
 * (`scelle`), which the retire door names before it looks at the payment.
 * `carnet`: how his order book answers, in turn (`panne`: an outage).
 */
function livre(init: {
  queued?: Record<string, unknown>[];
  assignments: Record<string, unknown>[];
  colisEnCourse?: Record<string, { orderIds: string[] }>;
  payees: readonly string[];
  tenus?: readonly string[];
  reprise?: 'ok' | 'verifie' | 'muet' | 'rendue' | 'inconnue';
  retrait?: Readonly<Record<string, 'verifie' | 'scelle'>>;
  carnet?: readonly ('ok' | 'panne' | keyof typeof REFUS_NOMME)[];
}): { routes: Route[] } {
  const reponsesCarnet = [...(init.carnet ?? [])];
  const etat = {
    queued: [...(init.queued ?? [])],
    assignments: [...init.assignments],
    colisEnCourse: { ...(init.colisEnCourse ?? {}) } as Record<string, { orderIds: string[] }>,
  };
  const payees = new Set(init.payees);
  const tenus = new Set(init.tenus ?? []);
  const enCourse = (orderId: string): { assignmentId: string; orderIds: string[] } | null => {
    for (const a of etat.assignments) {
      const id = a['assignmentId'] as string;
      const bag = etat.colisEnCourse[id];
      if (a['orderId'] === orderId || bag?.orderIds.includes(orderId)) return { assignmentId: id, orderIds: bag?.orderIds ?? [orderId] };
    }
    return null;
  };
  const manifestes = (): Record<string, unknown> => {
    const parCoursier = new Map<string, Record<string, unknown>[]>();
    for (const a of etat.assignments) parCoursier.set(a['riderId'] as string, [...(parCoursier.get(a['riderId'] as string) ?? []), a]);
    return Object.fromEntries([...parCoursier].map(([riderId, courses]) => [riderId, manifeste(riderId, courses, tenus)]));
  };
  return {
    routes: [
      (path) => (path === '/ops/riders' ? { status: 200, json: { ok: true, riders: [] } as never } : null),
      (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } as never } : null),
      (path) =>
        path === '/ops/board'
          ? {
              status: 200,
              json: {
                ok: true,
                board: {
                  queued: etat.queued,
                  riders: [],
                  assignments: etat.assignments,
                  aReprogrammer: [],
                  enDeuxiemePassage: [],
                  manifestes: manifestes(),
                  finDeService: {},
                  colisEnCourse: Object.fromEntries(
                    Object.entries(etat.colisEnCourse).map(([k, v]) => [k, { orderIds: v.orderIds, packageId: `col-${k}`, reglement: {} }]),
                  ),
                },
              } as never,
            }
          : null,
      (path, body) => {
        if (path !== '/ops/order/retirer') return null;
        if (typeof body?.['command_id'] !== 'string' || typeof body?.['orderId'] !== 'string') {
          return { status: 400, json: { ok: false, reason: 'malformed' } };
        }
        if (body['colisEntier'] !== undefined && typeof body['colisEntier'] !== 'boolean') {
          return { status: 400, json: { ok: false, reason: 'malformed' } };
        }
        const orderId = body['orderId'] as string;
        const course = enCourse(orderId);
        if (course !== null && course.orderIds.length > 1 && body['colisEntier'] !== true) {
          return { status: 409, json: { ok: false, reason: 'colis_en_course', orderIds: course.orderIds } };
        }
        const partent = new Set(course !== null && body['colisEntier'] === true ? course.orderIds : [orderId]);
        const etal = init.retrait?.[orderId];
        if (etal !== undefined) return { status: 409, json: { ok: false, reason: etal === 'verifie' ? 'pickup_verified_not_sealed' : 'custody_begun', orderIds: [orderId] } };
        // The buyer paid and the road has not ended: Séra keeps it, writes nothing, and names the orders.
        const gardees = [...partent].filter((id) => payees.has(id));
        if (gardees.length > 0) return { status: 409, json: { ok: false, reason: 'commande_payee_en_cours', orderIds: gardees } };
        const avant = etat.queued.length + etat.assignments.length;
        etat.queued = etat.queued.filter((q) => !partent.has(q['orderId'] as string));
        etat.assignments = etat.assignments.filter((a) => !partent.has(a['orderId'] as string));
        if (course !== null) delete etat.colisEnCourse[course.assignmentId];
        if (etat.queued.length + etat.assignments.length === avant) return { status: 200, json: { ok: true, status: 'inconnu' } };
        return {
          status: 200,
          json: { ok: true, status: 'retire', removed: { tasks: 1, assignments: 1, leases: 1, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } },
        };
      },
      (path, body) => {
        if (path !== '/ops/assignment/take-back') return null;
        if (body?.['custodyNotBegun'] !== true) return { status: 428, json: { ok: false, reason: 'custody_bound_not_asserted' } };
        const a = etat.assignments.find((x) => x['assignmentId'] === body['assignmentId']);
        if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_assignment' } };
        if (init.reprise === 'rendue' || init.reprise === 'inconnue') {
          etat.assignments = etat.assignments.filter((x) => x !== a);
          if (init.reprise === 'inconnue') return { status: 404, json: { ok: false, reason: 'unknown_assignment' } };
          etat.queued.push(file(a['orderId'] as string, a['taskId'] as string));
          return { status: 409, json: { ok: false, reason: 'not_active' } };
        }
        const ordres = etat.colisEnCourse[a['assignmentId'] as string]?.orderIds ?? [a['orderId'] as string];
        if (init.reprise === 'verifie') return { status: 409, json: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: ordres } };
        if (init.reprise === 'muet') return { status: 503, json: { ok: false, reason: 'custody_unverifiable' } };
        // Taken back: the course leaves the board; its order goes back to « Prêt à livrer » on his Commandes tab.
        etat.assignments = etat.assignments.filter((x) => x !== a);
        delete etat.colisEnCourse[a['assignmentId'] as string];
        return {
          status: 200,
          json: {
            ok: true,
            duplicate: false,
            leaseReleased: true,
            assignment: {
              assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'], riderId: a['riderId'],
              status: 'taken_back_by_dispatch', takenBackAt: T, takenBackBy: 'fondateur',
            },
          },
        };
      },
      (path, body) => {
        if (path !== CARNET) return null;
        if (typeof body?.['orderId'] !== 'string' || Object.keys(body).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
        const r = reponsesCarnet.shift() ?? 'ok';
        if (r === 'ok') return { status: 200, json: { ok: true, orderIds: [body['orderId']] } };
        if (r === 'panne') return { status: 503, json: {} };
        return { status: r === 'unknown_order' ? 404 : 409, json: { ok: false, reason: r } };
      },
    ],
  };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ [CLE_SLOT]: 'cle-ops-test', [CLE_CARNET_SLOT]: 'cle-carnet-test' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('RETOUR-NOMMÉ-1 — a paid course on the riders desk: Séra keeps it on the board, and « Reprendre » gives it back to be confided again', () => {
  it('the retire of a paid course is refused by name: the row stays, the desk says why and offers « Reprendre »; the custody question comes before anything is sent; « Non, reprendre la course » takes it back and the board, asked again, no longer carries it', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'] });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    const reprises = () => w.calls.filter((c) => c.path === '/ops/assignment/take-back');

    expect(screen.shows('ord-paye')).toBe(true);
    expect(screen.canPress('Reprendre'), 'nothing to take back before Séra kept the course').toBe(false);
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer').map((c) => c.body?.['orderId'])).toEqual(['ord-paye']);

    expect(screen.shows(PAYEE), 'Séra’s refusal must be said in his words').toBe(true);
    expect(screen.shows("Cette course n'a pas été retirée"), 'a course Séra keeps is not a failed retire').toBe(false);
    expect(screen.shows('ord-paye'), 'the row stays: the course is still on the board').toBe(true);
    expect(screen.shows(POINTEUR)).toBe(true);
    expect(screen.canPress('Reprendre'), 'the way out is on this row').toBe(true);
    expect(reprises().length).toBe(0);

    await screen.press('Reprendre');
    expect(reprises().length, 'the first tap asks; it sends nothing').toBe(0);
    expect(screen.shows(QUESTION), 'the custody question comes before the act').toBe(true);
    expect(screen.canPress(NON)).toBe(true);
    expect(screen.canPress(OUI)).toBe(true);

    const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
    await screen.press(NON);
    const sent = reprises();
    expect(sent.length, 'his answer reached the take-back door once').toBe(1);
    expect(sent[0]!.body).toEqual({ command_id: expect.stringMatching(UUID_V4), assignmentId: 'asg-p', custodyNotBegun: true });
    expect(sent[0]!.headers['authorization']).toBe('Bearer cle-ops-test');
    const carnet = w.calls.filter((c) => c.path === CARNET);
    expect(carnet.map((c) => c.body), 'then his book lets go of the handover').toEqual([{ orderId: 'ord-paye' }]);
    expect(carnet[0]!.headers['authorization'], 'on his console key, never the Séra key').toBe('Bearer cle-carnet-test');
    expect(w.calls.findIndex((c) => c.path === '/ops/assignment/take-back')).toBeLessThan(w.calls.findIndex((c) => c.path === CARNET));
    expect(w.calls.filter((c) => c.path === '/ops/board').length, 'the BOARD is asked again').toBeGreaterThan(lectures);
    expect(screen.shows('Course reprise : ord-paye.'), 'he is told the course came back').toBe(true);
    expect(screen.shows('« Prêt à livrer »'), 'and where to give it to another rider').toBe(true);
    expect(screen.shows('Aucune course sur le tableau.'), 'the board no longer carries it').toBe(true);
    expect(screen.shows(ECHEC_REPRISE)).toBe(false);
    screen.unmount();
  });

  it('« Oui, il l\'a pris » sends nothing and folds the question: the course stays with its rider, the row says only that the buyer paid, with no pointer and no « Reprendre »', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'] });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(OUI);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, '« he has it » is never sent as « custody never began »').toBe(0);
    expect(w.calls.filter((c) => c.path === CARNET).length, 'and his book keeps the handover').toBe(0);
    expect(screen.shows(QUESTION)).toBe(false);
    expect(screen.canPress(NON)).toBe(false);
    expect(screen.shows('ord-paye')).toBe(true);
    expect(screen.shows(PAYEE), 'the paid line stays').toBe(true);
    expect(screen.shows(POINTEUR), 'no pointer to an act he just said cannot apply').toBe(false);
    expect(screen.canPress('Reprendre'), 'and no « Reprendre » to tap again').toBe(false);
    screen.unmount();
  });

  it('the rider already carries the parcel: the refusal is said, and no « Reprendre » is offered, because nothing could take the course back', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], tenus: ['ord-paye'] });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(screen.shows(PAYEE)).toBe(true);
    expect(screen.canPress('Reprendre')).toBe(false);
    expect(screen.shows('touchez « Reprendre »'), 'no pointer to an act that is not there').toBe(false);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length).toBe(0);
    screen.unmount();
  });

  it('Séra refuses the take-back because the rider already checked the parcel at the stall: said by name, the course continues with him', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], reprise: 'verifie' });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length).toBe(1);
    expect(screen.shows(VERIFIE), 'the refusal must be named').toBe(true);
    expect(w.calls.filter((c) => c.path === CARNET).length, 'nothing was taken back: his book keeps the handover').toBe(0);
    expect(screen.shows('Course reprise')).toBe(false);
    expect(screen.shows(ECHEC_REPRISE), 'a named refusal is not a network failure').toBe(false);
    expect(screen.shows('ord-paye'), 'the course is still on the board').toBe(true);
    screen.unmount();
  });

  it('custody cannot be asked: « La course n\'a pas été reprise. Réessayez. » and « Reprendre » stays offered to try again', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], reprise: 'muet' });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length).toBe(1);
    expect(screen.shows(ECHEC_REPRISE)).toBe(true);
    expect(w.calls.filter((c) => c.path === CARNET).length, 'nothing was taken back: his book keeps the handover').toBe(0);
    expect(screen.shows('Course reprise')).toBe(false);
    expect(screen.canPress('Reprendre'), 'the way out: try again').toBe(true);
    screen.unmount();
  });

  it('the course had already moved on when he tapped (409 not_active, 404 unknown_assignment): the board is asked again and the card says so in one line, never a silent vanish and never « Réessayez »', async () => {
    for (const [reprise, enAttente] of [['rendue', true], ['inconnue', false]] as const) {
      const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], reprise });
      const w = wire(routes);
      const screen = await mountEcran(<SZoneCoursiers />);
      await screen.settle();
      await pageCourse(screen, 'ord-paye');
      await screen.press('Retirer cette course');
      await screen.press('Oui, retirer');
      await screen.press('Reprendre');
      const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
      await screen.press(NON);
      expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, reprise).toBe(1);
      expect(w.calls.filter((c) => c.path === '/ops/board').length, `${reprise}: the BOARD is asked again`).toBeGreaterThan(lectures);
      expect(screen.shows(CHANGEE), `${reprise}: the change is said`).toBe(true);
      expect(w.calls.filter((c) => c.path === CARNET).length, `${reprise}: not his act: his book is not touched`).toBe(0);
      expect(screen.shows('Course reprise'), reprise).toBe(false);
      expect(screen.shows(ECHEC_REPRISE), `${reprise}: nothing to try again`).toBe(false);
      expect(screen.shows(PAYEE), `${reprise}: the old refusal is over`).toBe(false);
      expect(screen.canPress('Reprendre'), reprise).toBe(false);
      // Where the course is now is what the board says: back in the queue, or gone.
      expect(screen.shows("En attente d'un coursier"), reprise).toBe(enAttente);
      expect(screen.shows('Aucune course sur le tableau.'), reprise).toBe(!enAttente);
      screen.unmount();
    }
  });

  it('a paid package a rider carries: « Retirer tout le colis » is refused by name like one course; the question names every article of the package, and « Reprendre » takes back the whole course, named in full', async () => {
    const { routes } = livre({
      assignments: [affectation('ord-c-a', 'task-c', 'asg-c')],
      colisEnCourse: { 'asg-c': { orderIds: ['ord-c-a', 'ord-c-b'] } },
      payees: ['ord-c-a', 'ord-c-b'],
    });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-c-a');
    await screen.press('Retirer tout le colis');
    await screen.press('Oui, retirer');
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer').map((c) => c.body?.['colisEntier'])).toEqual([true]);
    expect(screen.shows(PAYEE)).toBe(true);
    expect(screen.shows("Cette course n'a pas été retirée")).toBe(false);
    await screen.press('Reprendre');
    expect(screen.shows(QUESTION)).toBe(true);
    const lignes = screen.texts();
    const articles = lignes.indexOf('Articles du colis : Réf. ORDCA · Réf. ORDCB');
    expect(articles, 'the articles of the package are named').toBeGreaterThanOrEqual(0);
    expect(articles, 'above the custody question').toBeLessThan(lignes.indexOf(QUESTION));
    await screen.press(NON);
    const sent = w.calls.filter((c) => c.path === '/ops/assignment/take-back');
    expect(sent.map((c) => c.body?.['assignmentId'])).toEqual(['asg-c']);
    expect(w.calls.filter((c) => c.path === CARNET).map((c) => c.body), 'his book is asked once: it knows the parcel').toEqual([{ orderId: 'ord-c-a' }]);
    expect(screen.shows('Course reprise : ord-c-a · ord-c-b.'), 'every order of the package came back').toBe(true);
    expect(screen.shows('Aucune course sur le tableau.')).toBe(true);
    screen.unmount();
  });

  it('while the take-back is out, neither answer can be tapped again: « Reprise en cours… » stands in their place under the question, until Séra answers', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'] });
    const w = wire(routes);
    // Séra's answer is held at the network until the walk lets it through:
    // only `fetch` is wrapped, the answer itself is still the book's.
    const reseau = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    let parties = 0;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input, 'http://boutik.test').pathname === '/ops/assignment/take-back') {
        parties += 1;
        await feuVert;
      }
      return reseau(input, init);
    };
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    expect(parties, 'the call is out').toBe(1);
    expect(screen.shows(ENCOURS), 'he sees it is under way').toBe(true);
    expect(screen.shows(QUESTION), 'the question stays').toBe(true);
    expect(screen.shows(NON), '« Non » cannot be sent twice').toBe(false);
    expect(screen.shows(OUI), '« Oui » cannot contradict a call already sent').toBe(false);
    expect(screen.shows('Course reprise')).toBe(false);
    // He leaves the page while it is out: the sweep waits for Séra's answer,
    // said by a button he cannot press, and the question is still on the wire.
    await screen.press('Retour');
    expect(screen.canPress("Retirer les courses d'essai"), 'the sweep waits for the take-back on the wire').toBe(false);
    await screen.press('ord-paye');
    expect(screen.shows(ENCOURS), 'the take-back on the wire keeps its line').toBe(true);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.shows('Course reprise : ord-paye.'), 'Séra answered and he is told').toBe(true);
    expect(screen.shows(ENCOURS)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'once, and only once').toBe(1);
    screen.unmount();
  });

  it('two riders who never came: he takes the first course back, then the second one, and each is named', async () => {
    const { routes } = livre({ assignments: [affectation('ord-un', 'task-1', 'asg-1', 'rider-un'), affectation('ord-deux', 'task-2', 'asg-2', 'rider-deux')], payees: ['ord-un', 'ord-deux'] });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ongletCourses(screen);
    for (const o of ['ord-un', 'ord-deux']) {
      await screen.press(o);
      await screen.press('Retirer cette course');
      await screen.press('Oui, retirer');
      await screen.press('Reprendre');
      await screen.press(NON);
      await screen.settle();
      expect(screen.shows(`Course reprise : ${o}.`), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    }
    expect(w.calls.filter((c) => c.path === CARNET).map((c) => c.body)).toEqual([{ orderId: 'ord-un' }, { orderId: 'ord-deux' }]);
    expect(screen.shows('Aucune course sur le tableau.')).toBe(true);
    screen.unmount();
  });

  it('Séra gave the course back and his book has not answered yet: « Reprise en cours… » stays, neither answer can be tapped, and « Course reprise » waits for his book', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'] });
    const w = wire(routes);
    const reseau = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    let parties = 0;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input, 'http://boutik.test').pathname === CARNET) {
        parties += 1;
        await feuVert;
      }
      return reseau(input, init);
    };
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'Séra answered').toBe(1);
    expect(parties, 'his book is being asked').toBe(1);
    expect(screen.shows(ENCOURS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(NON)).toBe(false);
    expect(screen.shows(OUI)).toBe(false);
    expect(screen.shows('Course reprise'), 'not in « Prêt à livrer » before his book let go').toBe(false);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.shows('Course reprise : ord-paye.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ENCOURS)).toBe(false);
    screen.unmount();
  });

  it('Séra gave the course back and his book did not answer: never « Course reprise » yet; the list says what is left to do for that order, « Réessayer » asks his book alone, then the course is said taken back and nothing waits any more', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], carnet: ['panne', 'panne', 'ok'] });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    await screen.settle();
    expect(screen.shows('Course reprise'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.shows('Aucune course sur le tableau.'), 'Séra took it back: the board says so').toBe(true);
    expect(screen.shows(RESTE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('ord-paye'), 'for which order').toBe(true);
    expect(screen.canPress('Réessayer')).toBe(true);

    await screen.press('Réessayer');
    await screen.settle();
    expect(screen.shows(RESTE), 'still no answer: it waits').toBe(true);
    await screen.press('Réessayer');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'Séra is never asked twice').toBe(1);
    expect(w.calls.filter((c) => c.path === CARNET).map((c) => c.body)).toEqual([{ orderId: 'ord-paye' }, { orderId: 'ord-paye' }, { orderId: 'ord-paye' }]);
    expect(screen.shows('Course reprise : ord-paye.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RESTE)).toBe(false);
    screen.unmount();

    const retour = await mountEcran(<SZoneCoursiers />);
    await retour.settle();
    await ongletCourses(retour);
    await retour.settle();
    expect(retour.shows(RESTE), `On screen: ${JSON.stringify(retour.texts())}`).toBe(false);
    expect(retour.canPress('Réessayer')).toBe(false);
    retour.unmount();
  });

  it('Séra gave the course back and his book refuses by name: that name is said, never « Course reprise » in « Prêt à livrer », and nothing waits', async () => {
    for (const nom of ['past_stall', 'commande_finie', 'unknown_order'] as const) {
      const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], carnet: [nom] });
      wire(routes);
      const screen = await mountEcran(<SZoneCoursiers />);
      await screen.settle();
      await pageCourse(screen, 'ord-paye');
      await screen.press('Retirer cette course');
      await screen.press('Oui, retirer');
      await screen.press('Reprendre');
      await screen.press(NON);
      await screen.settle();
      expect(screen.shows(REFUS_NOMME[nom]), `${nom}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows('Commandes concernées : ord-paye'), nom).toBe(true);
      expect(screen.shows('Course reprise'), nom).toBe(false);
      expect(screen.shows(RESTE), nom).toBe(false);
      screen.unmount();
    }
  });

  it('the rider checked the parcel at the stall before the founder tapped « Retirer »: Séra names it at once; the page says so with the way out, never « Réessayez », even when the board shows no stall stop', async () => {
    for (const tenus of [[], ['ord-paye']] as const) {
      const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], tenus, retrait: { 'ord-paye': 'verifie' } });
      const w = wire(routes);
      const screen = await mountEcran(<SZoneCoursiers />);
      await screen.settle();
      await pageCourse(screen, 'ord-paye');
      const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
      await screen.press('Retirer cette course');
      await screen.press('Oui, retirer');
      expect(screen.shows(VERIFIE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(ECHEC_RETRAIT), 'trying again would never work').toBe(false);
      expect(screen.shows(PAYEE), 'Séra did not speak of the payment').toBe(false);
      expect(screen.canPress(ABSENT), 'the way out').toBe(true);
      expect(screen.canPress('Reprendre'), 'Séra would refuse it').toBe(false);
      expect(w.calls.filter((c) => c.path === '/ops/board').length, 'the BOARD is asked again').toBeGreaterThan(lectures);
      screen.unmount();
    }
  });

  it('a course no rider has any more, its parcel checked at the stall: the line speaks of a rider, never of « lui », and the way out is there', async () => {
    const { routes } = livre({ queued: [file('ord-attente', 'task-a')], assignments: [], payees: ['ord-attente'], retrait: { 'ord-attente': 'verifie' } });
    wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-attente');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(screen.shows('Un coursier a déjà vérifié ce colis chez le fournisseur.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(VERIFIE), 'the course continues with nobody').toBe(false);
    expect(screen.canPress(ABSENT)).toBe(true);
    screen.unmount();
  });

  it('the rider took the parcel while the founder was tapping « Retirer »: the page says the course stays with him and what to do instead, never « Réessayez »', async () => {
    const { routes } = livre({ assignments: [affectation('ord-paye', 'task-p', 'asg-p')], payees: ['ord-paye'], retrait: { 'ord-paye': 'scelle' } });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(screen.shows(CHEZ_LUI), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC_RETRAIT)).toBe(false);
    expect(screen.canPress('Reprendre')).toBe(false);
    expect(screen.canPress(ABSENT)).toBe(false);
    expect(w.calls.filter((c) => c.path === CARNET).length).toBe(0);
    screen.unmount();
  });

  it('one question at a time: while the custody question is open its page has no retire lever; leaving the page closes the question and sends nothing; the sweep under the list is his again', async () => {
    const { routes } = livre({
      queued: [file('ord-attente', 'task-a')],
      assignments: [affectation('ord-paye', 'task-p', 'asg-p')],
      payees: ['ord-paye'],
    });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    // BOUTIK-R2 phase 3b (pack F-51/F-52): each course on its own page, one question on it at a time.
    await pageCourse(screen, 'ord-paye');
    expect(screen.canPress('Retirer cette course'), 'the page has its retire lever').toBe(true);
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer').map((c) => c.body?.['orderId'])).toEqual(['ord-paye']);
    await screen.press('Reprendre');
    expect(screen.shows(QUESTION)).toBe(true);
    expect(screen.canPress('Retirer cette course'), 'no retire lever while its question is open').toBe(false);

    await screen.press('Retour');
    expect(screen.shows(QUESTION), 'leaving the page closes its question').toBe(false);
    await screen.press("Retirer les courses d'essai");
    expect(screen.canPress('Oui, tout retirer'), 'no question waits: the sweep is his').toBe(true);
    await screen.press('Annuler');
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer').length, 'the sweep asked first, and retired nothing').toBe(1);

    await screen.press('ord-paye');
    expect(screen.shows(QUESTION), 'the question did not wait on the page for his return').toBe(false);
    expect(screen.shows(PAYEE), 'what Séra said about the course stays said').toBe(true);
    expect(screen.canPress('Reprendre'), 'and the way to take it back is still his').toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'nothing was taken back').toBe(0);
    screen.unmount();
  });

  it('what Séra said about one course stays with it: the next course\'s page opens without that sentence', async () => {
    const { routes } = livre({
      queued: [file('ord-attente', 'task-a')],
      assignments: [affectation('ord-paye', 'task-p', 'asg-p')],
      payees: ['ord-paye'],
    });
    wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCourse(screen, 'ord-paye');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    await screen.press('Reprendre');
    await screen.press(NON);
    await screen.settle();
    expect(screen.shows('Course reprise : ord-paye.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Retour'), 'the course left the board: back on the list, with his act\'s sentence').toBe(false);
    await screen.press('ord-attente');
    expect(screen.canPress('Retirer cette course'), 'on the next course\'s page').toBe(true);
    expect(screen.shows('Course reprise'), 'another course\'s sentence is not on this page').toBe(false);
    screen.unmount();
  });

  it('the sweep: the unpaid courses are retired, the paid one is kept and named, never counted as a failure', async () => {
    const { routes } = livre({
      queued: [file('ord-attente', 'task-a')],
      assignments: [affectation('ord-porte', 'task-b', 'asg-b', 'rider-awa'), affectation('ord-paye', 'task-p', 'asg-p')],
      payees: ['ord-paye'],
    });
    const w = wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ongletCourses(screen);
    await screen.press("Retirer les courses d'essai");
    await screen.press('Oui, tout retirer');
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer').map((c) => c.body?.['orderId']).sort()).toEqual(['ord-attente', 'ord-paye', 'ord-porte']);
    expect(screen.shows('2 courses retirées.'), 'the two retired courses are counted').toBe(true);
    expect(screen.shows("n'ont pas pu l'être"), 'a course Séra keeps is not a failure').toBe(false);
    expect(screen.shows('Gardées : ord-paye.'), 'the kept course is named').toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length).toBe(0);
    screen.unmount();
  });

  it('the sweep over a course whose parcel was checked at the stall: it is counted with those that could not leave, and its page then has nothing of the sweep on it', async () => {
    const { routes } = livre({
      queued: [file('ord-attente', 'task-a')],
      assignments: [affectation('ord-paye', 'task-p', 'asg-p')],
      payees: ['ord-paye'],
      retrait: { 'ord-paye': 'verifie' },
    });
    wire(routes);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ongletCourses(screen);
    await screen.press("Retirer les courses d'essai");
    await screen.press('Oui, tout retirer');
    expect(screen.shows("1 retirées, 1 n'ont pas pu l'être."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('ord-paye');
    expect(screen.shows(VERIFIE), 'he asked nothing about this course alone').toBe(false);
    expect(screen.canPress('Retirer cette course')).toBe(true);
    screen.unmount();
  });
});
