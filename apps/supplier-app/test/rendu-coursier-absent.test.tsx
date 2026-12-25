import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { ConfierCoursier } from '../src/commandes/confier';
import { livresEnAttente, noterLivre, oublierLivre } from '../src/coursiers/coursier-absent';
import type { PaidOrderRow } from '../src/operations/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';
import { ongletCourses, pageCourse, pageCoursier } from './livraisons-nav';
import { couper } from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — « Le coursier ne revient pas », driven ═══
 *
 * The first rider checked the parcel at the stall and never came back. Séra
 * keeps the course with him (the retire and the take-back both answer
 * `pickup_verified_not_sealed`) and Confier cannot give it to another rider
 * (the assign answers the same).
 * The founder's way out: « Le coursier ne revient pas », a confirm step that
 * says what it does, then TWO doors in order — Séra annuls the stall check
 * and takes the course back with a fresh pickup code, then his own order
 * book clears the handover the supplier's confirmed code wrote, so the
 * supplier's card takes the next rider's code. « C'est fait » is said only
 * after both answered; when the book half fails, only that half is retried.
 *
 * ⚠ The Séra stand-in answers only in the forms Séra's own suite recorded
 * (the harness fails the walk otherwise). The book's door is pinned on real
 * workerd by `services/offer-service/test/coursier-absent.e2e.test.ts`; its
 * outage here is a 503 that names no reason, the network's and not the
 * door's. No app code is stubbed. Appearance is NOT claimed here.
 *
 * The four questions: the tree survives every tap · the button is present,
 * pressable and CALLS Séra then the book, only after the confirm · each
 * refusal is said and leaves a way out · he reaches the next step: the
 * course off the rider, and in Confier the course given to another rider.
 */

const CLE_SERA = 'cle-sera-test';
const CLE_OPS = 'cle-ops-test';
const T = '2026-12-06T09:00:00.000Z';
const LOC = { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' };
const WIN = { start: T, end: '2026-12-06T15:00:00.000Z' };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VERIFIE = 'Le coursier a déjà vérifié le colis : la course continue avec lui.';
const POINTEUR = "S'il ne revient pas, vous pouvez annuler sa vérification.";
const BOUTON = 'Le coursier ne revient pas';
const CONFIRMER = "Faites-le seulement si le colis est encore chez le fournisseur. Sa vérification est annulée, et le prochain coursier reçoit un nouveau code d'enlèvement.";
const FAIT = "C'est fait : sa vérification est annulée. La course revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.";
const RIEN = "Rien n'a été vérifié chez le fournisseur. Utilisez « Reprendre ».";
const ECHEC = "Ça n'a pas marché. Réessayez.";
const ECHEC_RETRAIT = "Cette course n'a pas été retirée. Réessayez.";
/** The book's half still to do, under words that fit both acts it can follow. */
const RESTE = "Il reste une étape : noter dans votre carnet que le colis n'est pas parti.";
/** What is said once that half is done from the desk: where the course is now. */
const REPRISE = 'Course reprise : ord-paye. Elle revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.';
const EN_COURSE = 'Ce coursier a encore une course ou un colis. Son code ne peut pas changer avant la fin.';
const LEAD = 'Un coursier a déjà vérifié ce colis chez le fournisseur.';
const PLUS_LIBRE = 'Ce coursier n’est plus libre. Choisissez-en un autre.';
const CHANGEE = 'Cette course avait déjà changé. Voici le tableau à jour.';
/** the orders Séra handed back, named after « C'est fait ». */
const CONCERNEES = 'Commandes concernées : ord-paye';
/** his book's own refusal, by its name. */
// Séra already took the course back when the book answers: never « rien n'a changé ».
const REFUS_NOMME = {
  unknown_order: "Séra a repris la course. Le carnet Boutik+ ne connaît pas cette commande : il n'avait rien à effacer.",
  commande_finie: "Séra a repris la course. Dans le carnet, cette commande est déjà terminée : il n'avait rien à effacer.",
  past_stall: "Séra a repris la course. Dans le carnet, le colis a déjà quitté le fournisseur : rien n'y est effacé.",
} as const;

type Absent = 'annule' | 'rien' | 'scelle' | 'muet' | 'cle';

function file(orderId: string, taskId: string): Record<string, unknown> {
  return { admittedAt: T, location: LOC, orderId, taskId, window: WIN };
}
function affectation(orderId: string, taskId: string, assignmentId: string, riderId = 'rider-absent'): Record<string, unknown> {
  return {
    ackDeadline: T, assignedAt: T, assignmentId, correlationId: `corr-${assignmentId}`, dispatcherId: 'fondateur',
    lease: { riderId, taskId, version: 1 }, orderId, riderId, status: 'acknowledged', taskId,
  };
}
const RIDER_LIBRE = {
  assignable: true,
  certified: true,
  displayName: 'Awa',
  phoneAlias: 'alias-awa',
  privacyAck: { ackAt: T, noticeVersion: 'privacy-notice.v1' },
  riderId: 'rider-awa',
  shift: { confirmedBy: 'server', startedAt: T, status: 'on_shift' },
};

/**
 * Séra's board and its doors as ONE book, answering in recorded forms. The
 * course `ord-paye` is paid and its rider checked the parcel at the stall:
 * the retire, the take-back and the assign all answer
 * `pickup_verified_not_sealed`, the retire too because the real door asks
 * about the stall check before the payment. `absent`: how its « coursier absent » door
 * answers, in turn; `annule` takes the course off the rider, and the same
 * command id again is Séra's duplicate.
 */
function sera(init: { absent: Absent[]; confiee: boolean }): { routes: Route[] } {
  const etat = {
    assignments: init.confiee ? [affectation('ord-paye', 'task-p', 'asg-p')] : [],
    queued: init.confiee ? [] : [file('ord-paye', 'task-p')],
    verifie: true,
  };
  const annules = new Set<string>();
  const reponses = [...init.absent];
  const stops = (a: Record<string, unknown>) =>
    ['ramassage', 'livraison'].map((kind) => ({ stopId: `${kind}-${String(a['assignmentId'])}`, kind, assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'] }));
  const manifestes = () =>
    Object.fromEntries(
      etat.assignments.map((a) => {
        const s = stops(a);
        return [a['riderId'] as string, {
          id: `man-${String(a['riderId'])}`, riderId: a['riderId'], version: 1, orderedStops: s.map((x) => x.stopId), custodyInventory: [], status: 'active',
          stops: s, currentStop: s[0], custodyReadings: [{ orderId: a['orderId'], reading: 'inconnue', asOf: null }],
        }];
      }),
    );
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
                  queued: etat.queued, riders: init.confiee ? [] : [RIDER_LIBRE], assignments: etat.assignments, aReprogrammer: [], enDeuxiemePassage: [],
                  manifestes: manifestes(), finDeService: {}, colisEnCourse: {},
                },
              } as never,
            }
          : null,
      (path, body) => {
        if (path !== '/ops/order/retirer') return null;
        if (typeof body?.['command_id'] !== 'string' || typeof body?.['orderId'] !== 'string') return { status: 400, json: { ok: false, reason: 'malformed' } };
        // The real door's order: the stall check first, the payment after.
        return { status: 409, json: { ok: false, reason: etat.verifie ? 'pickup_verified_not_sealed' : 'commande_payee_en_cours', orderIds: [body['orderId'] as string] } };
      },
      (path, body) => {
        if (path !== '/ops/assignment/take-back') return null;
        if (body?.['custodyNotBegun'] !== true) return { status: 428, json: { ok: false, reason: 'custody_bound_not_asserted' } };
        const a = etat.assignments.find((x) => x['assignmentId'] === body['assignmentId']);
        if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_assignment' } };
        if (etat.verifie) return { status: 409, json: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: [a['orderId'] as string] } };
        // Nothing checked at the stall any more: « Reprendre » takes it back, as its own walk records.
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
      },
      (path, body) => {
        if (path !== '/ops/assign') return null;
        if (typeof body?.['command_id'] !== 'string' || typeof body?.['taskId'] !== 'string' || typeof body?.['riderId'] !== 'string') {
          return { status: 400, json: { ok: false, reason: 'malformed' } };
        }
        if (etat.verifie) return { status: 409, json: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: ['ord-paye'] } };
        const assignment = affectation('ord-paye', body['taskId'] as string, 'asg-2', body['riderId'] as string);
        etat.queued = [];
        etat.assignments = [assignment];
        return {
          status: 200,
          json: {
            ok: true, duplicate: false,
            assignment: { ...assignment, status: 'active_unacknowledged' },
            lease: { correlationId: 'corr-asg-2', eligibilityCheckedAt: T, expiresAt: T, grantedAt: T, riderId: body['riderId'], status: 'active', taskId: body['taskId'], version: 1 },
          },
        };
      },
      (path, body) => {
        if (path !== '/ops/course/coursier-absent') return null;
        if (typeof body?.['command_id'] !== 'string' || body['command_id'] === '' || typeof body?.['orderId'] !== 'string' || body['orderId'] === '') {
          return { status: 400, json: { ok: false, reason: 'malformed' } };
        }
        if (annules.has(body['command_id'] as string)) return { status: 200, json: { ok: true, status: 'annule', orderIds: ['ord-paye'], duplicate: true } };
        const r = reponses.shift() ?? 'annule';
        if (r === 'cle') return { status: 401, json: { error: 'unauthorized' } };
        if (r === 'rien') {
          // Nothing is checked at the stall now: the assign and the take-back go through.
          etat.verifie = false;
          return { status: 409, json: { ok: false, reason: 'pickup_not_verified' } };
        }
        if (r === 'scelle') return { status: 409, json: { ok: false, reason: 'custody_begun', orderIds: ['ord-paye'] } };
        if (r === 'muet') return { status: 503, json: { ok: false, reason: 'custody_unreachable' } };
        annules.add(body['command_id'] as string);
        etat.verifie = false;
        // Taken back like « Reprendre »: off the rider, back to be confided again.
        etat.assignments = [];
        return { status: 200, json: { ok: true, status: 'annule', orderIds: ['ord-paye'] } };
      },
    ],
  };
}

type Nomme = 'unknown_order' | 'commande_finie' | 'past_stall';

/** His order book's door: `ok` clears, `panne` is an outage (no answer the door would give), a name is the door's own refusal. */
function carnet(reponses: ('ok' | 'panne' | Nomme)[]): Route {
  const suite = [...reponses];
  return (path, body) => {
    if (path !== '/fulfillment/order/coursier-absent') return null;
    if (typeof body?.['orderId'] !== 'string' || Object.keys(body).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
    const r = suite.shift() ?? 'ok';
    if (r === 'ok') return { status: 200, json: { ok: true, orderIds: [body['orderId'] as string] } };
    if (r === 'panne') return { status: 503, json: {} };
    return { status: r === 'unknown_order' ? 404 : 409, json: { ok: false, reason: r } };
  };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ 'boutik.coursiers.cle': CLE_SERA, 'boutik.operateur.cle': CLE_OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/** The desk's road to the « déjà vérifié » state: the course's page, and the retire refused by the stall check. */
async function jusquaVerifie(screen: Screen): Promise<void> {
  await pageCourse(screen, 'ord-paye');
  await screen.press('Retirer cette course');
  await screen.press('Oui, retirer');
  expect(screen.shows(VERIFIE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Séra says yes, his book does not answer; he leaves the desk and comes back. */
async function retourApresPanne(): Promise<Screen> {
  const screen = await mountEcran(<SZoneCoursiers />);
  await screen.settle();
  await jusquaVerifie(screen);
  await screen.press(BOUTON);
  await screen.press(BOUTON);
  await screen.settle();
  expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
  screen.unmount();
  const retour = await mountEcran(<SZoneCoursiers />);
  await retour.settle();
  await ongletCourses(retour);
  await retour.settle();
  return retour;
}

/** The desk opened afresh: nothing of « le coursier ne revient pas » waits on it. */
async function plusRienEnAttente(): Promise<void> {
  const encore = await mountEcran(<SZoneCoursiers />);
  await encore.settle();
  await ongletCourses(encore);
  await encore.settle();
  expect(encore.shows(ECHEC), `On screen: ${JSON.stringify(encore.texts())}`).toBe(false);
  expect(encore.shows(RESTE)).toBe(false);
  expect(encore.shows(BOUTON)).toBe(false);
  expect(encore.canPress('Réessayer')).toBe(false);
  encore.unmount();
}

describe('« Le coursier ne revient pas » on the riders desk', () => {
  it('the line and the button stand under « déjà vérifié »; the first tap only asks; the confirm calls Séra then his book, says it is done, and the board no longer has the course on a rider', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    const seraAbs = () => w.calls.filter((c) => c.path === '/ops/course/coursier-absent');
    const livre = () => w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent');

    expect(screen.shows(ECHEC_RETRAIT), 'a refusal with a name and a way out is never « Réessayez »').toBe(false);
    expect(screen.shows('La cliente a payé'), 'Séra spoke of the stall check, not of the payment').toBe(false);
    expect(screen.canPress('Reprendre'), 'an act Séra would refuse is not offered').toBe(false);
    expect(screen.shows(POINTEUR)).toBe(true);
    await screen.press(BOUTON);
    expect(seraAbs().length, 'the first tap asks; it sends nothing').toBe(0);
    expect(screen.shows(CONFIRMER)).toBe(true);
    expect(screen.canPress('Annuler')).toBe(true);

    const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
    await screen.press(BOUTON);
    await screen.settle();
    expect(seraAbs().map((c) => c.body), 'Séra is asked once, with the order and a fresh command id').toEqual([{ command_id: expect.stringMatching(UUID_V4), orderId: 'ord-paye' }]);
    expect(seraAbs()[0]!.headers['authorization']).toBe(`Bearer ${CLE_SERA}`);
    expect(livre().map((c) => c.body), 'then his book, with the order alone').toEqual([{ orderId: 'ord-paye' }]);
    expect(livre()[0]!.headers['authorization'], 'his console key, never the Séra key').toBe(`Bearer ${CLE_OPS}`);
    expect(w.calls.findIndex((c) => c.path === '/ops/course/coursier-absent')).toBeLessThan(w.calls.findIndex((c) => c.path === '/fulfillment/order/coursier-absent'));
    expect(screen.shows(FAIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(CONCERNEES), 'the orders Séra handed back are named').toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/board').length, 'the BOARD is asked again').toBeGreaterThan(lectures);
    expect(screen.shows('Aucune course sur le tableau.'), 'the course is off the rider').toBe(true);
    expect(screen.shows("Cette course n'est plus sur le tableau."), 'his own act already said what happened').toBe(false);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('« Annuler » at the confirm step sends nothing and brings the button back', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press('Annuler');
    expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent' || c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    expect(screen.shows(CONFIRMER)).toBe(false);
    expect(screen.canPress(BOUTON)).toBe(true);
    screen.unmount();
  });

  it('nothing was checked at the supplier: the line says so, his book is not asked, and « Reprendre » is there to use', async () => {
    const { routes } = sera({ absent: ['rien'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    expect(screen.shows(FAIT)).toBe(false);
    expect(screen.canPress('Reprendre'), 'the act the line points to').toBe(true);
    await screen.press('Reprendre');
    await screen.press('Non, reprendre la course');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'the take-back was asked').toBe(1);
    expect(screen.shows(REPRISE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').map((c) => c.body), 'the take-back has its own half in his book').toEqual([{ orderId: 'ord-paye' }]);
    expect(screen.shows('Aucune course sur le tableau.'), 'the course is off the rider').toBe(true);
    screen.unmount();
  });

  it('nothing was checked at the supplier, and « Reprendre » never reaches Séra: the page says so, and the act stays his until it goes through', async () => {
    const { routes } = sera({ absent: ['rien'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    const reparer = couper('http://logistics.test/ops/assignment/take-back');
    await screen.press('Reprendre');
    await screen.press('Non, reprendre la course');
    await screen.settle();
    expect(screen.shows("Pas de réponse, et rien n'a changé. Vous pouvez réessayer."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    reparer();
    await screen.press('Reprendre');
    await screen.press('Non, reprendre la course');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assignment/take-back').length, 'the retry, the first to reach Séra').toBe(1);
    expect(screen.shows(REPRISE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('the parcel was sealed meanwhile: « déjà vérifié » stays, the button goes, and his book is not asked', async () => {
    const { routes } = sera({ absent: ['scelle'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(VERIFIE)).toBe(true);
    expect(screen.canPress(BOUTON)).toBe(false);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    screen.unmount();
  });

  it('Séra cannot reach custody: « Ça n\'a pas marché. Réessayez. », the button stays, and the retry carries the SAME command id until Séra answers for sure', async () => {
    const { routes } = sera({ absent: ['muet', 'annule'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(FAIT)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    const ids = w.calls.filter((c) => c.path === '/ops/course/coursier-absent').map((c) => c.body?.['command_id']);
    expect(ids.length).toBe(2);
    expect(ids[1], 'one command id per confirm until a definite answer').toBe(ids[0]);
    expect(screen.shows(FAIT)).toBe(true);
    screen.unmount();
  });

  it('Séra\'s answer is lost and he leaves the course for another tab: back on its page the act says it did not go through, and the retry carries the SAME command id', async () => {
    const { routes } = sera({ absent: ['muet', 'annule'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // He goes elsewhere on the desk, then back to the course: its page was closed in between.
    await screen.press('Retour');
    await screen.press('Coursiers');
    await pageCourse(screen, 'ord-paye');
    expect(screen.shows(VERIFIE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC), 'the unanswered act is still said').toBe(true);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    const ids = w.calls.filter((c) => c.path === '/ops/course/coursier-absent').map((c) => c.body?.['command_id']);
    expect(ids.length).toBe(2);
    expect(ids[1], 'one command id until Séra answers for sure, whatever screen he left').toBe(ids[0]);
    expect(screen.shows(FAIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('Séra said yes but his book did not answer: no « C\'est fait », and « Réessayer » asks his book alone, then it is done', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: true });
    const w = wire([...routes, carnet(['panne', 'ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(FAIT), 'never « C\'est fait » before both answered').toBe(false);
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Réessayer');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent').length, 'Séra is not asked twice').toBe(1);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(2);
    expect(screen.shows(FAIT)).toBe(true);
    screen.unmount();
  });

  it('Séra said yes, his book did not answer, and he left the desk: back on it, the order waits with what is left to do, and « Réessayer » asks his book alone until it is done', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: true });
    const w = wire([...routes, carnet(['panne', 'panne', 'ok'])]);
    const retour = await retourApresPanne();
    const seraAbs = () => w.calls.filter((c) => c.path === '/ops/course/coursier-absent');
    const livre = () => w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent');

    expect(retour.shows('Aucune course sur le tableau.'), 'Séra took the course back: its row is gone').toBe(true);
    expect(retour.shows(RESTE), `On screen: ${JSON.stringify(retour.texts())}`).toBe(true);
    expect(retour.canPress(BOUTON), 'the act at Séra is never offered again').toBe(false);
    expect(retour.shows('ord-paye')).toBe(true);
    expect(retour.shows(ECHEC)).toBe(true);
    expect(retour.canPress('Réessayer')).toBe(true);

    await retour.press('Réessayer');
    await retour.settle();
    expect(retour.shows(ECHEC), 'his book still did not answer: it waits').toBe(true);
    expect(retour.canPress('Réessayer')).toBe(true);
    await retour.press('Réessayer');
    await retour.settle();
    expect(seraAbs().length, 'Séra is never asked again').toBe(1);
    expect(livre().map((c) => c.body)).toEqual([{ orderId: 'ord-paye' }, { orderId: 'ord-paye' }, { orderId: 'ord-paye' }]);
    expect(livre()[2]!.headers['authorization'], 'his console key').toBe(`Bearer ${CLE_OPS}`);
    expect(retour.shows(REPRISE), `the course is named and he is told where it is. On screen: ${JSON.stringify(retour.texts())}`).toBe(true);
    expect(retour.shows(RESTE), 'nothing is left to do').toBe(false);
    expect(retour.shows(ECHEC)).toBe(false);
    retour.unmount();
    await plusRienEnAttente();
  });

  it('his book\'s half finished from the list, and the course given to Awa since: its page says nothing of the first rider\'s check', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: true });
    wire([...routes, carnet(['panne', 'ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    await screen.press('Retour');
    /** The whole desk read again, from « À régler ». */
    const relire = async (): Promise<void> => {
      await screen.press('À régler');
      await screen.press('Relire');
      await screen.settle();
      await ongletCourses(screen);
    };
    await relire();
    await screen.press('Réessayer');
    await screen.settle();
    expect(screen.shows(REPRISE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // From his other device, on Séra's own door.
    await globalThis.fetch('http://logistics.test/ops/assign', { method: 'POST', body: JSON.stringify({ command_id: 'cmd-autre-appareil', taskId: 'task-p', riderId: 'rider-awa' }) });
    await relire();
    await pageCourse(screen, 'ord-paye');
    expect(screen.canPress('Retirer cette course'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(VERIFIE), 'Awa has checked nothing').toBe(false);
    screen.unmount();
  });

  it('back on the desk, his book answers that the order has moved on: it leaves the desk, which says WHY by the book\'s own name and reads the board again', async () => {
    for (const nom of ['past_stall', 'commande_finie', 'unknown_order'] as const) {
      storage({ 'boutik.coursiers.cle': CLE_SERA, 'boutik.operateur.cle': CLE_OPS });
      const { routes } = sera({ absent: ['annule'], confiee: true });
      const w = wire([...routes, carnet(['panne', nom])]);
      const retour = await retourApresPanne();
      expect(retour.canPress('Réessayer'), nom).toBe(true);
      const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
      await retour.press('Réessayer');
      await retour.settle();
      expect(retour.shows(REFUS_NOMME[nom]), `${nom}. On screen: ${JSON.stringify(retour.texts())}`).toBe(true);
      expect(retour.shows(CHANGEE), `${nom}: never the vague sentence`).toBe(false);
      expect(retour.shows(ECHEC), nom).toBe(false);
      expect(retour.shows(REPRISE), nom).toBe(false);
      expect(w.calls.filter((c) => c.path === '/ops/board').length, `${nom}: the BOARD is asked again`).toBeGreaterThan(lectures);
      expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent').length, nom).toBe(1);
      retour.unmount();
      await plusRienEnAttente();
    }
  });

  it('Séra said yes and his book refuses at once by name: the desk says that name, never « C\'est fait », and it stays after the board is read again', async () => {
    for (const nom of ['past_stall', 'commande_finie', 'unknown_order'] as const) {
      storage({ 'boutik.coursiers.cle': CLE_SERA, 'boutik.operateur.cle': CLE_OPS });
      const { routes } = sera({ absent: ['annule'], confiee: true });
      const w = wire([...routes, carnet([nom])]);
      const screen = await mountEcran(<SZoneCoursiers />);
      await screen.settle();
      await jusquaVerifie(screen);
      const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
      await screen.press(BOUTON);
      await screen.press(BOUTON);
      await screen.settle();
      expect(w.calls.filter((c) => c.path === '/ops/board').length, `${nom}: the BOARD is asked again`).toBeGreaterThan(lectures);
      expect(screen.shows(REFUS_NOMME[nom]), `${nom}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(CONCERNEES), `${nom}: the orders Séra handed back are named here too`).toBe(true);
      expect(screen.shows("Rien n'a changé"), `${nom}: Séra did change something`).toBe(false);
      expect(screen.shows(FAIT), nom).toBe(false);
      expect(screen.shows(CHANGEE), `${nom}: never the vague sentence`).toBe(false);
      screen.unmount();
      await plusRienEnAttente();
    }
  });

  it('Séra refuses the key: the desk goes back to the key door, and his book is not asked', async () => {
    const { routes } = sera({ absent: ['cle'], confiee: true });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await jusquaVerifie(screen);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(VERIFIE)).toBe(false);
    expect(screen.shows(FAIT)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    screen.unmount();
  });
});

describe('the « Livraisons » desk: a code change while the rider carries', () => {
  const roster = (reponse: { status: number; json: Record<string, unknown> }, porte: string): Route[] => [
    (path) => (path === '/ops/riders' ? { status: 200, json: { ok: true, riders: [{ ...RIDER_LIBRE, assignable: false }] } as never } : null),
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [{ riderId: 'rider-awa', mintedAt: T, revelable: true }] } as never } : null),
    (path) => (path === '/ops/board' ? { status: 200, json: { ok: true, board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } as never } : null),
    (path) => (path === porte ? reponse : null),
  ];

  it('« Retirer le code » refused rider_carrying: the desk says why, never « Ça n\'a pas marché »', async () => {
    const w = wire(roster({ status: 409, json: { ok: false, reason: 'rider_carrying' } }, '/ops/rider-code/revoke'));
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCoursier(screen, 'Awa');
    await screen.press('Retirer le code');
    expect(w.calls.filter((c) => c.path === '/ops/rider-code/revoke').length, 'the first tap only asks').toBe(0);
    await screen.press('Oui, retirer le code');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/rider-code/revoke').length).toBe(1);
    expect(screen.shows(EN_COURSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('a new code refused rider_carrying says the same; an outage still says « Ça n\'a pas marché »', async () => {
    wire(roster({ status: 409, json: { ok: false, reason: 'rider_carrying' } }, '/ops/rider-code/mint'));
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await pageCoursier(screen, 'Awa');
    await screen.press('Donner un nouveau code');
    await screen.settle();
    expect(screen.shows(EN_COURSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();

    wire(roster({ status: 503, json: { ok: false, reason: 'custody_unverifiable' } }, '/ops/rider-code/mint'));
    const encore = await mountEcran(<SZoneCoursiers />);
    await encore.settle();
    await pageCoursier(encore, 'Awa');
    await encore.press('Donner un nouveau code');
    await encore.settle();
    expect(encore.shows(ECHEC)).toBe(true);
    expect(encore.shows(EN_COURSE)).toBe(false);
    encore.unmount();
  });
});

describe('Confier: the course was checked at the supplier and not sealed', () => {
  const ROW: PaidOrderRow = {
    orderId: 'ord-paye', productVersionId: 'pv-1', productName: 'Pagne tissé', productPhotoRef: '', offerVersion: 'v1',
    paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Ouagadougou', sellerBasePrice: 10000, supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
  };
  const BUYER: LivraisonRow = {
    orderId: 'ord-paye', state: 'paid', createdAt: T, contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur" }, productVersionId: 'pv-1', zoneTo: 'Ouagadougou',
  };

  it('the refused assign says who checked it, the line and the button; confirm, done; then the course is given to the free rider', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: false });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows(LEAD), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(POINTEUR)).toBe(true);
    expect(screen.shows(PLUS_LIBRE), 'the rider is free; the course is what is held').toBe(false);
    expect(screen.shows(VERIFIE), 'no « continue avec lui » here').toBe(false);

    await screen.press(BOUTON);
    expect(screen.shows(CONFIRMER)).toBe(true);
    await screen.press(BOUTON);
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent').map((c) => c.body)).toEqual([{ command_id: expect.stringMatching(UUID_V4), orderId: 'ord-paye' }]);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').map((c) => c.body)).toEqual([{ orderId: 'ord-paye' }]);
    expect(screen.shows(FAIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(CONCERNEES), 'the orders Séra handed back are named').toBe(true);

    await screen.press('Confier à Awa');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assign').length).toBe(2);
    expect(screen.shows('Course confiée à Awa'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('Séra finds nothing checked any more: the lead goes, no line points to a control this card lacks, his book is not asked, and the course can be given', async () => {
    const { routes } = sera({ absent: ['rien'], confiee: false });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows(LEAD)).toBe(true);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(LEAD), `On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.shows(RIEN), '« Reprendre » is not on this card').toBe(false);
    expect(screen.shows(FAIT)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length).toBe(0);
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows('Course confiée à Awa'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('Séra refuses the key while he had typed the right one in another room: the act is offered again, and goes through with it', async () => {
    const { routes } = sera({ absent: ['cle', 'annule'], confiee: false });
    const w = wire([...routes, carnet(['ok'])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    await screen.press(BOUTON);
    (globalThis as unknown as { localStorage: Storage }).localStorage.setItem('boutik.coursiers.cle', 'cle-sera-neuve');
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.canPress(BOUTON), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').length, 'nothing was cancelled yet').toBe(0);
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent').map((c) => c.headers['authorization'])).toEqual([`Bearer ${CLE_SERA}`, 'Bearer cle-sera-neuve']);
    expect(screen.shows(FAIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('Séra said yes, his book did not answer, and he gives the course to another rider: his book\'s half goes first, so the next rider\'s code finds its box and nothing is left waiting; another order\'s half stays where it waits', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: false });
    const w = wire([...routes, carnet(['panne', 'ok', 'ok'])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    noterLivre('ord-autre');
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows('Course confiée à Awa'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const chemins = w.calls.map((c) => c.path);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').map((c) => c.body), 'his book was asked again, for this parcel alone').toEqual([{ orderId: 'ord-paye' }, { orderId: 'ord-paye' }]);
    expect(chemins.lastIndexOf('/fulfillment/order/coursier-absent'), 'before the course left with Awa').toBeLessThan(chemins.lastIndexOf('/ops/assign'));
    expect(chemins.filter((p) => p === '/ops/course/coursier-absent').length, 'Séra is never asked again').toBe(1);
    screen.unmount();
    expect(livresEnAttente(), 'the other order still waits, on the riders desk').toEqual(['ord-autre']);
    oublierLivre('ord-autre');
    await plusRienEnAttente();
  });

  it('Séra said yes, his book did not answer twice, and he gave the course to another rider: the riders desk keeps the order waiting, and « Réessayer » there finishes it in his book alone', async () => {
    const { routes } = sera({ absent: ['annule'], confiee: false });
    const w = wire([...routes, carnet(['panne', 'panne', 'ok'])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    await screen.press(BOUTON);
    await screen.press(BOUTON);
    await screen.settle();
    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows('Course confiée à Awa'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();

    const bureau = await mountEcran(<SZoneCoursiers />);
    await bureau.settle();
    await ongletCourses(bureau);
    await bureau.settle();
    expect(bureau.shows(RESTE), `On screen: ${JSON.stringify(bureau.texts())}`).toBe(true);
    expect(bureau.canPress(BOUTON)).toBe(false);
    expect(bureau.shows(ECHEC)).toBe(true);
    await bureau.press('Réessayer');
    await bureau.settle();
    expect(w.calls.filter((c) => c.path === '/ops/course/coursier-absent').length, 'Séra is never asked again').toBe(1);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/coursier-absent').map((c) => c.body)).toEqual([{ orderId: 'ord-paye' }, { orderId: 'ord-paye' }, { orderId: 'ord-paye' }]);
    expect(bureau.shows(REPRISE), `On screen: ${JSON.stringify(bureau.texts())}`).toBe(true);
    bureau.unmount();
    await plusRienEnAttente();
  });

  it('Séra said yes and his book refuses by name: Confier says that name, never « C\'est fait », and it stays after the board is read again', async () => {
    for (const nom of ['past_stall', 'commande_finie', 'unknown_order'] as const) {
      storage({ 'boutik.coursiers.cle': CLE_SERA, 'boutik.operateur.cle': CLE_OPS });
      const { routes } = sera({ absent: ['annule'], confiee: false });
      const w = wire([...routes, carnet([nom])]);
      const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
      await screen.settle();
      await screen.press('Confier à Awa');
      await screen.settle();
      const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
      await screen.press(BOUTON);
      await screen.press(BOUTON);
      await screen.settle();
      expect(w.calls.filter((c) => c.path === '/ops/board').length, `${nom}: the BOARD is asked again`).toBeGreaterThan(lectures);
      expect(screen.shows(REFUS_NOMME[nom]), `${nom}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(CONCERNEES), `${nom}: the orders Séra handed back are named here too`).toBe(true);
      expect(screen.shows("Rien n'a changé"), `${nom}: Séra did change something`).toBe(false);
      expect(screen.shows(FAIT), nom).toBe(false);
      expect(screen.canPress('Confier à Awa'), `${nom}: the card is still usable`).toBe(true);
      screen.unmount();
    }
  });

  it('every other refused assign keeps « Ce coursier n\'est plus libre »', async () => {
    const { routes } = sera({ absent: [], confiee: false });
    const autre: Route = (path) => (path === '/ops/assign' ? { status: 409, json: { ok: false, reason: 'rider_already_has_active_assignment' } } : null);
    wire([autre, ...routes, carnet([])]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();
    await screen.press('Confier à Awa');
    await screen.settle();
    expect(screen.shows(PLUS_LIBRE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(LEAD)).toBe(false);
    expect(screen.canPress(BOUTON)).toBe(false);
    screen.unmount();
  });
});
