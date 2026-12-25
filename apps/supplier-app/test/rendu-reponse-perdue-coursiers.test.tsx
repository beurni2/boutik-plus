import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageCourse, pageCoursier } from './livraisons-nav';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { livreLeviers, rider } from './leviers-sera-double';
import { retenir as routeLente } from './retenir';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE on the riders desk: an answer that never
 * came is never called a failure ═══
 *
 * Five of his acts reach Séra and can lose their answer on the way back — no
 * answer at all, or a 5xx that names nothing: « Retirer cette course »,
 * « Reprendre », « Le coursier ne revient pas », « Débloquer le code » and
 * « Retirer ce coursier ». The act may have happened. « Ça n'a pas marché.
 * Réessayez. » then sends him to do again what is already done.
 *
 * So a lost answer is said as one (« La console relit… »), Séra's board — or
 * the roster — is READ AGAIN, and the desk says what that read found: done,
 * with the new state on screen; unchanged, with the button back; or that the
 * read failed too. A refusal BY NAME keeps its own sentence: those walks live
 * beside each act.
 *
 * Every Séra answer here is a recorded form, judged by the harness; an outage
 * (a 5xx that names no reason) is the network's, as the harness allows. A
 * door that « throws » is the network failing, which is what a real `fetch`
 * does with no answer. No app code is stubbed. Appearance is NOT claimed here.
 */

const CLE = 'cle-sera-test';
const CLE_OPS = 'cle-ops-test';
const T = '2026-12-06T09:00:00.000Z';
const LOC = { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' };
const WIN = { start: T, end: '2026-12-06T15:00:00.000Z' };

const RELECTURE = "Pas de réponse. La console relit pour voir si c'est passé…";
const PASSE = "Pas de réponse, mais c'est bien passé.";
const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
const INCONNU = "Pas de réponse, et la console n'a pas pu relire. On ne sait pas si c'est passé : attendez la prochaine lecture avant de réessayer.";

const VIDE = 'Aucune course sur le tableau.';
const PAYEE = "La cliente a payé. La course reste sur le tableau jusqu'à la fin de sa route.";
const ECHEC_RETRAIT = "Cette course n'a pas été retirée. Réessayez.";
const ECHEC_REPRISE = "La course n'a pas été reprise. Réessayez.";
const ECHEC = "Ça n'a pas marché. Réessayez.";
const VERIFIE = 'Le coursier a déjà vérifié le colis : la course continue avec lui.';
const BOUTON = 'Le coursier ne revient pas';
const FAIT_ABSENT = "C'est fait : sa vérification est annulée. La course revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.";
const NON = 'Non, reprendre la course';
const RESTE = "Il reste une étape : noter dans votre carnet que le colis n'est pas parti.";

/**
 * How one door answers the next press:
 *   · `fait_perdu`     — it acts, and the answer is lost (a 502 naming nothing).
 *   · `pas_de_reponse` — nothing reaches it: `fetch` fails, nothing is written.
 */
type Perte = 'fait_perdu' | 'pas_de_reponse';

/** The answer for this press, after the door's own act ran (or not). */
function repondre(perte: Perte | undefined, agir: () => { status: number; json: Record<string, unknown> }) {
  if (perte === 'pas_de_reponse') throw new TypeError('Failed to fetch');
  const reponse = agir();
  return perte === 'fait_perdu' ? { status: 502, json: {} } : reponse;
}

function file(orderId: string): Record<string, unknown> {
  return { admittedAt: T, location: LOC, orderId, taskId: `task-${orderId}`, window: WIN };
}
function affectation(orderId: string, assignmentId: string): Record<string, unknown> {
  const taskId = `task-${orderId}`;
  return {
    ackDeadline: T, assignedAt: T, assignmentId, correlationId: `corr-${assignmentId}`, dispatcherId: 'fondateur',
    lease: { riderId: 'rider-boss', taskId, version: 1 }, orderId, riderId: 'rider-boss', status: 'acknowledged', taskId,
  };
}

/**
 * Séra's board and its course doors as ONE book, in recorded forms. A course
 * on a rider still has its « ramassage » stop (nobody holds the parcel), so
 * « Reprendre » is his to press. `payees`: the retire keeps them by name.
 * `verifie`: the rider checked the parcel at the stall, so the retire and the
 * take-back refuse by name (the real retire asks it before the payment) and
 * « Le coursier ne revient pas » is the way out. His order book (the handover
 * the supplier's code wrote) answers yes.
 */
function sera(init: { queued?: string[]; confiee?: { orderId: string; assignmentId: string }; payees?: string[]; verifie?: boolean }) {
  const etat = {
    queued: (init.queued ?? []).map(file),
    assignments: init.confiee === undefined ? [] : [affectation(init.confiee.orderId, init.confiee.assignmentId)],
    verifie: init.verifie === true,
    retrait: [] as Perte[],
    reprise: [] as Perte[],
    absent: [] as Perte[],
    /** The board read failing — the read again after a lost answer. */
    tableauEnPanne: false,
    /** The next take-back is refused by name: custody cannot be asked. */
    repriseMuette: false,
    /** His book's half answers nothing, once. */
    carnetEnPanne: false,
    carnet: [] as string[],
  };
  const payees = new Set(init.payees ?? []);
  const annules = new Set<string>();
  const manifestes = () =>
    Object.fromEntries(
      etat.assignments.map((a) => {
        const stops = ['ramassage', 'livraison'].map((kind) => ({ stopId: `${kind}-${String(a['assignmentId'])}`, kind, assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'] }));
        return [a['riderId'] as string, {
          id: `man-${String(a['riderId'])}`, riderId: a['riderId'], version: 1, orderedStops: stops.map((s) => s.stopId), custodyInventory: [], status: 'active',
          stops, currentStop: stops[0], custodyReadings: [{ orderId: a['orderId'], reading: 'inconnue', asOf: null }],
        }];
      }),
    );
  const routes: Route[] = [
    (path) => (path === '/ops/riders' ? { status: 200, json: { ok: true, riders: [] } as never } : null),
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } as never } : null),
    (path) => {
      if (path !== '/ops/board') return null;
      if (etat.tableauEnPanne) return { status: 503, json: {} };
      return {
        status: 200,
        json: {
          ok: true,
          board: { queued: etat.queued, riders: [], assignments: etat.assignments, aReprogrammer: [], enDeuxiemePassage: [], manifestes: manifestes(), finDeService: {}, colisEnCourse: {} },
        } as never,
      };
    },
    (path, body) => {
      if (path !== '/ops/order/retirer') return null;
      const orderId = body?.['orderId'];
      if (typeof body?.['command_id'] !== 'string' || typeof orderId !== 'string') return { status: 400, json: { ok: false, reason: 'malformed' } };
      return repondre(etat.retrait.shift(), () => {
        if (etat.verifie) return { status: 409, json: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: [orderId] } };
        if (payees.has(orderId)) return { status: 409, json: { ok: false, reason: 'commande_payee_en_cours', orderIds: [orderId] } };
        etat.queued = etat.queued.filter((q) => q['orderId'] !== orderId);
        etat.assignments = etat.assignments.filter((a) => a['orderId'] !== orderId);
        return {
          status: 200,
          json: { ok: true, status: 'retire', removed: { tasks: 1, assignments: 0, leases: 0, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } },
        };
      });
    },
    (path, body) => {
      if (path !== '/ops/assignment/take-back') return null;
      if (body?.['custodyNotBegun'] !== true) return { status: 428, json: { ok: false, reason: 'custody_bound_not_asserted' } };
      const assignmentId = body['assignmentId'];
      if (etat.repriseMuette) {
        etat.repriseMuette = false;
        return { status: 503, json: { ok: false, reason: 'custody_unverifiable' } };
      }
      return repondre(etat.reprise.shift(), () => {
        const a = etat.assignments.find((x) => x['assignmentId'] === assignmentId);
        if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_assignment' } };
        if (etat.verifie) return { status: 409, json: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: [a['orderId'] as string] } };
        etat.assignments = etat.assignments.filter((x) => x !== a);
        return {
          status: 200,
          json: {
            ok: true, duplicate: false, leaseReleased: true,
            assignment: {
              assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'], riderId: a['riderId'],
              status: 'taken_back_by_dispatch', takenBackAt: T, takenBackBy: 'fondateur',
            },
          },
        };
      });
    },
    (path, body) => {
      if (path !== '/ops/course/coursier-absent') return null;
      const id = body?.['command_id'];
      const orderId = body?.['orderId'];
      if (typeof id !== 'string' || id === '' || typeof orderId !== 'string' || orderId === '') return { status: 400, json: { ok: false, reason: 'malformed' } };
      // As the real door: the same command again is its duplicate.
      if (annules.has(id)) return { status: 200, json: { ok: true, status: 'annule', orderIds: [orderId], duplicate: true } };
      return repondre(etat.absent.shift(), () => {
        // As the real door: nothing checked any more, nothing to annul — a SECOND act says so.
        if (!etat.verifie) return { status: 409, json: { ok: false, reason: 'pickup_not_verified' } };
        annules.add(id);
        etat.verifie = false;
        // Taken back like « Reprendre »: off the rider, back to be confided again.
        etat.assignments = etat.assignments.filter((a) => a['orderId'] !== orderId);
        return { status: 200, json: { ok: true, status: 'annule', orderIds: [orderId] } };
      });
    },
    (path, body) => {
      if (path !== '/fulfillment/order/coursier-absent') return null;
      if (etat.carnetEnPanne) {
        etat.carnetEnPanne = false;
        return { status: 503, json: {} };
      }
      const orderId = String(body?.['orderId'] ?? '');
      etat.carnet.push(orderId);
      return { status: 200, json: { ok: true, orderIds: [orderId] } };
    },
  ];
  return { routes, etat, payees };
}

/** Hold every request to one path from now on, until `lacher` — only the network is doubled. */
function retenir(chemin: string): () => void {
  const reseau = globalThis.fetch;
  let lacher!: () => void;
  const tenu = new Promise<void>((r) => {
    lacher = r;
  });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (new URL(input, 'http://boutik.test').pathname === chemin) await tenu;
    return reseau(input, init);
  }) as typeof fetch;
  return lacher;
}

const appels = (w: { calls: { path: string }[] }, chemin: string): number => w.calls.filter((c) => c.path === chemin).length;

async function monter(): Promise<Screen> {
  const screen = await mountEcran(<SZoneCoursiers />);
  await screen.settle();
  return screen;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ 'boutik.coursiers.cle': CLE, 'boutik.operateur.cle': CLE_OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('REPONSE-PERDUE — « Retirer cette course »', () => {
  it('lost, and Séra DID retire it: « la console relit » while the board is read again, then « c’est bien passé » and the course has left the board', async () => {
    const s = sera({ queued: ['ord-r1'] });
    s.etat.retrait.push('fait_perdu');
    const w = wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-r1');
    await screen.press('Retirer cette course');
    const lacher = retenir('/ops/board');
    await screen.press('Oui, retirer');

    expect(screen.shows(RELECTURE), `the read again is said while it runs. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC_RETRAIT), 'a lost answer is never called a failure').toBe(false);
    expect(screen.canPress('Oui, retirer'), 'no second send while the console reads').toBe(false);
    expect(screen.canPress('Retirer cette course'), 'no second send while the console reads').toBe(false);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(VIDE), 'the board read again no longer has it').toBe(true);
    expect(screen.shows(ECHEC_RETRAIT)).toBe(false);
    expect(appels(w, '/ops/order/retirer'), 'one press, one send').toBe(1);
    screen.unmount();
  });

  it('lost, and nothing reached Séra: « rien n’a changé », the course is still there and « Retirer cette course » is his again — and the retry retires it', async () => {
    const s = sera({ queued: ['ord-r2'] });
    s.etat.retrait.push('pas_de_reponse');
    const w = wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-r2');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC_RETRAIT)).toBe(false);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows('ord-r2'), 'the course is still on its page').toBe(true);
    expect(screen.canPress('Retirer cette course'), 'the button is there again').toBe(true);

    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(appels(w, '/ops/order/retirer')).toBe(2);
    expect(s.etat.queued, 'the retry retired it').toEqual([]);
    expect(screen.shows(VIDE)).toBe(true);
    expect(screen.shows(RIEN), 'the answered retire leaves no lost-answer line behind').toBe(false);
    screen.unmount();
  });

  it('lost and unchanged, then the retry is refused by name: the question closes the lost line, and the refusal says its own sentence', async () => {
    const s = sera({ queued: ['ord-r4'] });
    s.etat.retrait.push('pas_de_reponse');
    wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-r4');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Retirer cette course');
    expect(screen.shows(RIEN), 'his next tap starts afresh: the lost line goes with the question').toBe(false);
    s.payees.add('ord-r4');
    await screen.press('Oui, retirer');
    expect(screen.shows(PAYEE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RIEN), 'a refusal by name is never told as the earlier lost answer').toBe(false);
    screen.unmount();
  });

  it('a lost line never outlives the next act on its course: after the sweep, its page no longer says the earlier lost answer', async () => {
    const s = sera({ queued: ['ord-s1', 'ord-s2'] });
    s.etat.retrait.push('pas_de_reponse');
    wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-s1');
    await screen.press('Retirer cette course');
    await screen.press('Oui, retirer');
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Retour');
    s.payees.add('ord-s1');
    await screen.press("Retirer les courses d'essai");
    await screen.press('Oui, tout retirer');
    await screen.settle();
    expect(screen.shows('Gardées : ord-s1.'), `the sweep kept it by name. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('ord-s1');
    expect(screen.shows(RIEN), 'the sweep was the next act on it: the lost line is gone').toBe(false);
    screen.unmount();
  });

  it('lost, and the board cannot be read again: « on ne sait pas », nothing is claimed, and the button is still his', async () => {
    const s = sera({ queued: ['ord-r3'] });
    s.etat.retrait.push('fait_perdu');
    wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-r3');
    await screen.press('Retirer cette course');
    s.etat.tableauEnPanne = true;
    await screen.press('Oui, retirer');

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows(RIEN)).toBe(false);
    expect(screen.shows(ECHEC_RETRAIT)).toBe(false);
    expect(screen.canPress('Retirer cette course')).toBe(true);
    screen.unmount();
  });
});

/** The course's page, its retire kept by Séra (paid), then « Reprendre »: the custody question is open. */
async function jusquaReprise(screen: Screen, orderId: string): Promise<void> {
  await pageCourse(screen, orderId);
  await screen.press('Retirer cette course');
  await screen.press('Oui, retirer');
  await screen.press('Reprendre');
  expect(screen.canPress(NON), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

describe('REPONSE-PERDUE — « Reprendre »', () => {
  it('lost, and Séra DID take it back: « la console relit », then « c’est bien passé », the course named as taken back, and the board no longer carries it', async () => {
    const s = sera({ confiee: { orderId: 'ord-p1', assignmentId: 'asg-p1' }, payees: ['ord-p1'] });
    s.etat.reprise.push('fait_perdu');
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-p1');
    const lacher = retenir('/ops/board');
    await screen.press(NON);

    expect(screen.shows(RELECTURE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC_REPRISE)).toBe(false);
    expect(screen.canPress(NON), 'no second send while the console reads').toBe(false);
    expect(s.etat.carnet, 'his book waits for the board’s word').toEqual([]);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Course reprise : ord-p1.'), 'what was done is named').toBe(true);
    expect(s.etat.carnet, 'then his book’s half, once').toEqual(['ord-p1']);
    expect(screen.shows(VIDE), 'the board read again no longer carries it').toBe(true);
    expect(screen.shows(ECHEC_REPRISE)).toBe(false);
    expect(appels(w, '/ops/assignment/take-back')).toBe(1);
    screen.unmount();
  });

  it('lost, Séra DID take it back, and then his book does not answer: what is left is said, never « c’est bien passé », and « Réessayer » asks his book alone', async () => {
    const s = sera({ confiee: { orderId: 'ord-p5', assignmentId: 'asg-p5' }, payees: ['ord-p5'] });
    s.etat.reprise.push('fait_perdu');
    s.etat.carnetEnPanne = true;
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-p5');
    await screen.press(NON);
    await screen.settle();

    expect(screen.shows(RESTE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE), 'one half is not done').toBe(false);
    expect(screen.shows('Course reprise')).toBe(false);
    expect(screen.shows(VIDE), 'the board read again no longer carries it').toBe(true);
    await screen.press('Réessayer');
    await screen.settle();
    expect(s.etat.carnet).toEqual(['ord-p5']);
    expect(screen.shows('Course reprise : ord-p5.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(appels(w, '/ops/assignment/take-back'), 'Séra is not asked again').toBe(1);
    screen.unmount();
  });

  it('lost, and nothing reached Séra: « rien n’a changé », « Reprendre » is his again — and the retry takes it back', async () => {
    const s = sera({ confiee: { orderId: 'ord-p2', assignmentId: 'asg-p2' }, payees: ['ord-p2'] });
    s.etat.reprise.push('pas_de_reponse');
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-p2');
    await screen.press(NON);

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC_REPRISE)).toBe(false);
    expect(screen.shows(PASSE)).toBe(false);
    expect(s.etat.carnet, 'nothing was taken back: his book keeps the handover').toEqual([]);
    expect(screen.canPress('Reprendre'), 'the button is there again').toBe(true);

    await screen.press('Reprendre');
    await screen.press(NON);
    expect(s.etat.carnet).toEqual(['ord-p2']);
    expect(appels(w, '/ops/assignment/take-back')).toBe(2);
    expect(s.etat.assignments, 'the retry took it back').toEqual([]);
    expect(screen.shows('Course reprise : ord-p2.')).toBe(true);
    screen.unmount();
  });

  it('lost, and the board cannot be read again: « on ne sait pas », and « Reprendre » stays his', async () => {
    const s = sera({ confiee: { orderId: 'ord-p3', assignmentId: 'asg-p3' }, payees: ['ord-p3'] });
    s.etat.reprise.push('fait_perdu');
    wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-p3');
    s.etat.tableauEnPanne = true;
    await screen.press(NON);

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows(ECHEC_REPRISE)).toBe(false);
    expect(s.etat.carnet, 'nobody knows: his book is not cleared on a guess').toEqual([]);
    expect(screen.canPress('Reprendre')).toBe(true);
    screen.unmount();
  });
});

/**
 * ACTUALISER-VRAI-1 — the desk left open reads Séra again each minute, so its
 * board can land just after, or just before, the one read for a lost answer.
 * The newest board asked is the one he sees.
 */
describe('REPONSE-PERDUE — the minute falls around the board read again', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  type RouteLente = ReturnType<typeof routeLente>;
  const minute = async (screen: Screen): Promise<void> => {
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await screen.settle();
  };
  const tableaux = async (screen: Screen, route: RouteLente, n: number): Promise<void> => {
    for (let i = 0; i < 80 && route.enRoute('/ops/board') < n; i += 1) await screen.settle();
    expect(route.enRoute('/ops/board'), 'the boards on their way').toBe(n);
  };
  const arrive = async (screen: Screen, route: RouteLente, lequel: 'premier' | 'dernier'): Promise<void> => {
    await route.relacher('/ops/board', lequel);
    await screen.settle();
  };

  it('« Retirer cette course »: a board asked before his act never brings the course back; one asked after it is not undone by the one read for the lost answer', async () => {
    const s = sera({ queued: ['ord-m1', 'ord-m2'] });
    wire(s.routes);
    const screen = await monter();
    await pageCourse(screen, 'ord-m1');
    await screen.press('Retirer cette course');
    s.etat.retrait.push('fait_perdu');
    let route = routeLente({ auRetour: true });
    await minute(screen);
    await screen.press('Oui, retirer');
    await route.relacher('/ops/order/retirer');
    await tableaux(screen, route, 2);
    await arrive(screen, route, 'dernier');
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('ord-m1')).toBe(false);
    await arrive(screen, route, 'premier');
    expect(screen.canPress('ord-m1'), 'the older board').toBe(false);
    route.finir();

    await screen.press('ord-m2');
    await screen.press('Retirer cette course');
    s.etat.retrait.push('fait_perdu');
    route = routeLente({ auRetour: true });
    await screen.press('Oui, retirer');
    await route.relacher('/ops/order/retirer');
    await tableaux(screen, route, 1);
    s.etat.queued.push(file('ord-m3'));
    await minute(screen);
    await tableaux(screen, route, 2);
    await arrive(screen, route, 'dernier');
    expect(screen.canPress('ord-m3'), 'the course that came meanwhile').toBe(true);
    await arrive(screen, route, 'premier');
    expect(screen.shows(PASSE)).toBe(true);
    expect(screen.canPress('ord-m3'), 'the board read for the lost answer is the older one').toBe(true);
    screen.unmount();
  });

  it('« Reprendre »: the same, when nothing had reached Séra', async () => {
    const s = sera({ confiee: { orderId: 'ord-m4', assignmentId: 'asg-m4' }, payees: ['ord-m4'] });
    wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-m4');
    s.etat.reprise.push('pas_de_reponse');
    let route = routeLente({ auRetour: true });
    await minute(screen);
    s.etat.queued.push(file('ord-m5'));
    await screen.press(NON);
    await tableaux(screen, route, 2);
    await arrive(screen, route, 'dernier');
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await arrive(screen, route, 'premier');
    route.finir();
    await screen.press('Retour');
    expect(screen.canPress('ord-m5'), 'the older board takes nothing back').toBe(true);

    await jusquaReprise(screen, 'ord-m4');
    s.etat.reprise.push('pas_de_reponse');
    route = routeLente({ auRetour: true });
    await screen.press(NON);
    await tableaux(screen, route, 1);
    s.etat.queued.push(file('ord-m6'));
    await minute(screen);
    await tableaux(screen, route, 2);
    await arrive(screen, route, 'dernier');
    await arrive(screen, route, 'premier');
    expect(screen.shows(RIEN)).toBe(true);
    await screen.press('Retour');
    expect(screen.canPress('ord-m6'), 'the board read for the lost answer is the older one').toBe(true);
    screen.unmount();
  });
});

describe('REPONSE-PERDUE — « Reprendre », then a refusal by name', () => {
  it('lost and unchanged, then the retry is refused by name: « La course n’a pas été reprise », never the earlier lost line', async () => {
    const s = sera({ confiee: { orderId: 'ord-p4', assignmentId: 'asg-p4' }, payees: ['ord-p4'] });
    s.etat.reprise.push('pas_de_reponse');
    wire(s.routes);
    const screen = await monter();
    await jusquaReprise(screen, 'ord-p4');
    await screen.press(NON);
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    s.etat.repriseMuette = true;
    await screen.press('Reprendre');
    await screen.press(NON);
    expect(screen.shows(ECHEC_REPRISE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RIEN), 'a refusal by name is never told as the earlier lost answer').toBe(false);
    screen.unmount();
  });
});

/** The course's page down to « déjà vérifié »: the retire refused by the stall check, then the first tap of the way out. */
async function jusquaVerifie(screen: Screen, orderId: string): Promise<void> {
  await pageCourse(screen, orderId);
  await screen.press('Retirer cette course');
  await screen.press('Oui, retirer');
  expect(screen.shows(VERIFIE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
  await screen.press(BOUTON);
}

describe('REPONSE-PERDUE — « Le coursier ne revient pas »', () => {
  it('lost, and Séra DID annul the check: « la console relit », then his book’s half, then « c’est bien passé » with what was done, and the course is off the rider', async () => {
    const s = sera({ confiee: { orderId: 'ord-a1', assignmentId: 'asg-a1' }, payees: ['ord-a1'], verifie: true });
    s.etat.absent.push('fait_perdu');
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaVerifie(screen, 'ord-a1');
    const lacher = retenir('/ops/board');
    await screen.press(BOUTON);

    expect(screen.shows(RELECTURE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC), 'a lost answer is never called a failure').toBe(false);
    expect(screen.canPress(BOUTON), 'no second send while the console reads').toBe(false);
    expect(s.etat.carnet, 'his book waits for the board’s word').toEqual([]);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(FAIT_ABSENT), 'what was done is said').toBe(true);
    expect(s.etat.carnet, 'then his book’s half, once').toEqual(['ord-a1']);
    expect(screen.shows(VIDE), 'the course is off the rider').toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(appels(w, '/ops/course/coursier-absent')).toBe(1);
    screen.unmount();
  });

  it('lost, Séra DID annul, and then his book does not answer: its half is owed, and « Réessayer » asks his book alone', async () => {
    const s = sera({ confiee: { orderId: 'ord-a4', assignmentId: 'asg-a4' }, payees: ['ord-a4'], verifie: true });
    s.etat.absent.push('fait_perdu');
    s.etat.carnetEnPanne = true;
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaVerifie(screen, 'ord-a4');
    await screen.press(BOUTON);
    await screen.settle();

    expect(screen.shows(ECHEC), `his book's half failed and says so. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Réessayer'), 'the book half is offered again').toBe(true);
    expect(s.etat.carnet).toEqual([]);

    await screen.press('Réessayer');
    await screen.settle();
    expect(s.etat.carnet, 'his book alone, once').toEqual(['ord-a4']);
    expect(screen.shows(FAIT_ABSENT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(appels(w, '/ops/course/coursier-absent'), 'Séra is not asked again').toBe(1);
    screen.unmount();
  });

  it('lost, and nothing reached Séra: « rien n’a changé », the button is his again, his book is not touched — and the retry is the same act', async () => {
    const s = sera({ confiee: { orderId: 'ord-a2', assignmentId: 'asg-a2' }, payees: ['ord-a2'], verifie: true });
    s.etat.absent.push('pas_de_reponse');
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaVerifie(screen, 'ord-a2');
    await screen.press(BOUTON);

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(screen.shows(PASSE)).toBe(false);
    expect(s.etat.carnet, 'nothing was annulled: his book keeps the handover').toEqual([]);
    expect(screen.canPress(BOUTON), 'the button is there again').toBe(true);

    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/ops/course/coursier-absent');
    expect(envois).toHaveLength(2);
    expect(envois[1]?.body?.['command_id'], 'the retry carries the first press’s command').toBe(envois[0]?.body?.['command_id']);
    expect(screen.shows(FAIT_ABSENT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(s.etat.carnet).toEqual(['ord-a2']);
    screen.unmount();
  });

  it('lost, and the board cannot be read again: « on ne sait pas », his book is not touched, and the button stays his — its retry is Séra’s replay', async () => {
    const s = sera({ confiee: { orderId: 'ord-a3', assignmentId: 'asg-a3' }, payees: ['ord-a3'], verifie: true });
    s.etat.absent.push('fait_perdu');
    const w = wire(s.routes);
    const screen = await monter();
    await jusquaVerifie(screen, 'ord-a3');
    s.etat.tableauEnPanne = true;
    await screen.press(BOUTON);

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(s.etat.carnet, 'nobody knows: his book is not cleared on a guess').toEqual([]);
    expect(screen.canPress(BOUTON)).toBe(true);

    // Séra did annul it: the retry must be Séra's replay of the same act, never a second one.
    s.etat.tableauEnPanne = false;
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/ops/course/coursier-absent');
    expect(envois[1]?.body?.['command_id'], 'the retry carries the first press’s command').toBe(envois[0]?.body?.['command_id']);
    expect(screen.shows(FAIT_ABSENT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(s.etat.carnet).toEqual(['ord-a3']);
    screen.unmount();
  });
});

const MINUTE = 60_000;
const AT = new Date(Date.now() - 60 * MINUTE).toISOString();
const LEVIER = 'Débloquer le code';
const OUI_DEBLOQUER = 'Oui, débloquer';
const FAIT_REMISE = 'Code débloqué. Le coursier peut retaper le code.';
const REFUS_REMISE = "Le code n'a pas pu être débloqué.";
const REFUS_AIDE = 'Relisez le tableau, puis réessayez.';

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

/** The levers book, with the unlock's answer lost once after it acted, and Séra's board failing on demand. */
function leviers() {
  const livre = livreLeviers({ cle: CLE, at: AT, riders: [rider('rider-awa', 'Awa', AT)], bloques: [{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: AT }] });
  const etat = { faitPerdu: false, tableauEnPanne: false };
  const perte: Route = (path, body, search, headers) => {
    if (path === '/ops/board' && etat.tableauEnPanne) return { status: 503, json: {} };
    if (path !== '/ops/remise/debloquer' || !etat.faitPerdu) return null;
    etat.faitPerdu = false;
    // The book acts as the real door does…
    for (const r of livre.routes) if (r(path, body, search, headers) !== null) break;
    // …and its answer never reaches the phone.
    return { status: 502, json: {} };
  };
  return { livre, etat, w: wire([perte, ...livre.routes]) };
}

async function ouvrirLeviers(): Promise<Screen> {
  const s = await mountEcran(<SZoneCoursiers />);
  await attendre(s, () => s.canPress(LEVIER), 'the unlock lever');
  return s;
}

describe('REPONSE-PERDUE — « Débloquer le code »', () => {
  it('lost, and Séra DID unlock it: « la console relit », then « c’est bien passé » with what was done, and the lock has left the list', async () => {
    const { livre, etat, w } = leviers();
    etat.faitPerdu = true;
    const s = await ouvrirLeviers();
    await s.press(LEVIER);
    const lacher = retenir('/ops/board');
    await s.press(OUI_DEBLOQUER);

    expect(s.shows(RELECTURE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(REFUS_REMISE), 'a lost answer is never called a refusal').toBe(false);

    lacher();
    await attendre(s, () => s.shows(PASSE), 'the board’s word said');
    expect(s.shows(`ord-c — ${PASSE} ${FAIT_REMISE}`), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(livre.bloques(), 'ASK THE BOOK: unlocked').toEqual([]);
    expect(s.canPress(LEVIER), 'the lock has left the list').toBe(false);
    expect(s.shows(REFUS_REMISE)).toBe(false);
    expect(appels(w, '/ops/remise/debloquer')).toBe(1);
    s.unmount();
  }, 20_000);

  it('lost, and nothing reached Séra: « rien n’a changé », the lever is his again — and the retry is the same act', async () => {
    const { livre, w } = leviers();
    livre.couper('debloquer');
    const s = await ouvrirLeviers();
    await s.press(LEVIER);
    await s.press(OUI_DEBLOQUER);
    await attendre(s, () => s.shows(RIEN), 'the board’s word said');

    expect(s.shows(REFUS_REMISE)).toBe(false);
    expect(s.shows(REFUS_AIDE), 'no instruction meant for a refusal').toBe(false);
    expect(s.shows(PASSE)).toBe(false);
    expect(s.canPress(LEVIER), 'the lever is there again').toBe(true);

    await s.press(LEVIER);
    await s.press(OUI_DEBLOQUER);
    await attendre(s, () => s.shows(FAIT_REMISE), 'the retry answered');
    const envois = w.calls.filter((c) => c.path === '/ops/remise/debloquer');
    expect(envois).toHaveLength(2);
    expect(envois[1]?.body?.['command_id'], 'the retry carries the first press’s command').toBe(envois[0]?.body?.['command_id']);
    expect(livre.bloques()).toEqual([]);
    s.unmount();
  }, 20_000);

  it('lost, and the board cannot be read again: « on ne sait pas », and the lever stays his — its retry is Séra’s replay', async () => {
    const { livre, etat, w } = leviers();
    etat.faitPerdu = true;
    const s = await ouvrirLeviers();
    await s.press(LEVIER);
    etat.tableauEnPanne = true;
    await s.press(OUI_DEBLOQUER);
    await attendre(s, () => s.shows(INCONNU), 'the board’s word said');

    expect(s.shows(PASSE)).toBe(false);
    expect(s.shows(REFUS_REMISE)).toBe(false);
    expect(s.shows(REFUS_AIDE)).toBe(false);
    expect(s.canPress(LEVIER), 'the lever stays').toBe(true);

    etat.tableauEnPanne = false;
    await s.press(LEVIER);
    await s.press(OUI_DEBLOQUER);
    await attendre(s, () => s.shows(FAIT_REMISE), 'the replay answered');
    const envois = w.calls.filter((c) => c.path === '/ops/remise/debloquer');
    expect(envois[1]?.body?.['command_id'], 'the same act, never a second one').toBe(envois[0]?.body?.['command_id']);
    expect(livre.bloques()).toEqual([]);
    s.unmount();
  }, 20_000);
});

const BOSS = {
  riderId: 'rider-boss',
  displayName: 'Boss',
  phoneAlias: 'alias-boss',
  certified: true,
  privacyAck: { ackAt: '2026-09-27T07:00:00.000Z', noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: '2026-09-27T07:00:05.000Z', confirmedBy: 'server' },
  assignable: true,
};
const RETRAIT_ECHEC = "Le retrait n'a pas marché. Réessayez dans un moment.";

/** The roster and its removal door as one book, refusing like the real door without the custody bound. */
function roster() {
  const etat = { riders: [BOSS] as Record<string, unknown>[], retrait: [] as Perte[], listeEnPanne: false, refus: null as string | null };
  const routes: Route[] = [
    (path) => {
      if (path !== '/ops/riders') return null;
      if (etat.listeEnPanne) return { status: 503, json: {} };
      return { status: 200, json: { ok: true, riders: etat.riders } as never };
    },
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } as never } : null),
    (path) =>
      path === '/ops/board'
        ? { status: 200, json: { ok: true, board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } as never }
        : null,
    (path, body) => {
      if (path !== '/ops/riders/remove') return null;
      if (body?.['custodyNotBegun'] !== true) return { status: 428, json: { ok: false, reason: 'custody_bound_not_asserted' } };
      const riderId = body['riderId'];
      if (etat.refus !== null) {
        const reason = etat.refus;
        etat.refus = null;
        return { status: 409, json: { ok: false, reason } };
      }
      return repondre(etat.retrait.shift(), () => {
        etat.riders = etat.riders.filter((r) => r['riderId'] !== riderId);
        return { status: 200, json: { ok: true, status: 'removed', codeRevoked: true } };
      });
    },
  ];
  return { routes, etat };
}

describe('REPONSE-PERDUE — « Retirer ce coursier »', () => {
  it('lost, and Séra DID remove him: « la console relit » while the roster is read again, then « c’est bien passé » and he has left the roster', async () => {
    const r = roster();
    r.etat.retrait.push('fait_perdu');
    const w = wire(r.routes);
    const screen = await monter();
    await pageCoursier(screen, 'Boss');
    await screen.press('Retirer ce coursier');
    const lacher = retenir('/ops/riders');
    await screen.press('Oui, le retirer');

    expect(screen.shows(RELECTURE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RETRAIT_ECHEC)).toBe(false);
    expect(screen.canPress('Oui, le retirer'), 'no second send while the console reads').toBe(false);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Boss'), 'he has left the roster').toBe(false);
    expect(screen.shows(RETRAIT_ECHEC)).toBe(false);
    expect(appels(w, '/ops/riders/remove')).toBe(1);
    screen.unmount();
  });

  it('lost, and nothing reached Séra: « rien n’a changé », he is still there and « Retirer ce coursier » is his again — and the retry removes him', async () => {
    const r = roster();
    r.etat.retrait.push('pas_de_reponse');
    const w = wire(r.routes);
    const screen = await monter();
    await pageCoursier(screen, 'Boss');
    await screen.press('Retirer ce coursier');
    await screen.press('Oui, le retirer');
    await screen.settle();

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RETRAIT_ECHEC)).toBe(false);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows('Boss')).toBe(true);
    expect(screen.canPress('Retirer ce coursier'), 'the button is there again').toBe(true);

    await screen.press('Retirer ce coursier');
    await screen.press('Oui, le retirer');
    await screen.settle();
    expect(appels(w, '/ops/riders/remove')).toBe(2);
    expect(r.etat.riders, 'the retry removed him').toEqual([]);
    expect(screen.shows('Boss')).toBe(false);
    screen.unmount();
  });

  it('lost and unchanged, then the retry is refused by name: the refusal says its own sentence, never the earlier lost line', async () => {
    const r = roster();
    r.etat.retrait.push('pas_de_reponse');
    wire(r.routes);
    const screen = await monter();
    await pageCoursier(screen, 'Boss');
    await screen.press('Retirer ce coursier');
    await screen.press('Oui, le retirer');
    await screen.settle();
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    r.etat.refus = 'rider_carrying';
    await screen.press('Retirer ce coursier');
    await screen.press('Oui, le retirer');
    await screen.settle();
    expect(screen.shows('Ce coursier a un colis. Terminez la course avant de le retirer.'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(RIEN), 'a refusal by name is never told as the earlier lost answer').toBe(false);
    screen.unmount();
  });

  it('lost, and the roster cannot be read again: « on ne sait pas », and the button stays his', async () => {
    const r = roster();
    r.etat.retrait.push('fait_perdu');
    wire(r.routes);
    const screen = await monter();
    await pageCoursier(screen, 'Boss');
    await screen.press('Retirer ce coursier');
    r.etat.listeEnPanne = true;
    await screen.press('Oui, le retirer');
    await screen.settle();

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows(RETRAIT_ECHEC)).toBe(false);
    expect(screen.canPress('Retirer ce coursier')).toBe(true);
    screen.unmount();
  });
});
