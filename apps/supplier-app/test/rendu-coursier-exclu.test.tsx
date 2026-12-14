import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { ConfierCoursier } from '../src/commandes/confier';
import type { PaidOrderRow } from '../src/operations/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';

/**
 * ═══ RENDU-RÉEL — « NE PORTE JAMAIS POUR CE FOURNISSEUR », A RETIRED RIDER ID,
 * AND THE ASSIGN THAT SÉRA REFUSES FOR IT ═══
 *
 * Three roads on the founder's riders desk and his « Confier » card:
 *   · the list of riders who never carry for a given supplier — opened on its
 *     title (its code and its reads come only then), read from Séra, added to
 *     by tapping a rider's name and a supplier's chip (the active-code roster
 *     his ops key reads, each chip named by its card where one exists), taken
 *     from, each act said in plain words and the list re-read from Séra, never
 *     from the screen's memory; every state of that roster is said;
 *   · « Inscrire un coursier » with an id a removed rider already used — Séra
 *     refuses it by name, and the desk says so instead of going on to give a
 *     code;
 *   · a rider on that list chosen in « Confier » — Séra refuses the course by
 *     name, and the card says to choose another rider.
 *
 * The four questions: the tree survives every tap · each act is present,
 * pressable and CALLS Séra with exactly what he chose · a refusal or a failure
 * is said and leaves him the way back · he reaches the next step (the list as
 * Séra now holds it; another rider to choose).
 *
 * ⚠ THE SÉRA STAND-INS. The list door (`GET`/`POST /ops/riders/exclusions`),
 * the register door's `rider_id_retired` and the assign door's
 * `rider_excluded_for_supplier` follow Séra's batch 23 shapes; they are not
 * yet in the recorded answers, so the harness's after-check refuses them
 * until those answers are recorded from Séra. The doubles
 * refuse a malformed body as the reported door does — never kinder.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const CLE_SLOT = 'boutik.coursiers.cle';
const T = '2026-12-06T09:00:00.000Z';

const TITRE = 'Ne porte jamais pour ce fournisseur';
const SENS = 'Séra ne donne jamais à ce coursier une course de ce fournisseur.';
const VIDE = "Aucun pour l'instant.";
const ligne = (coursier: string, fournisseur: string) => `${coursier} ne porte jamais pour ${fournisseur}`;
const AJOUTE = "C'est noté. Séra ne lui donnera plus de course de ce fournisseur.";
const RETIRE = 'Retiré. Ce coursier peut de nouveau porter pour ce fournisseur.';
const ECHEC = "Ça n'a pas marché. Réessayez.";
// Cut word for word from « publier.pour_sans_cle_hint » and « publier.pour_echec_hint », their apostrophes included.
const SANS_LISTE = 'Pas de liste ici : votre clé n’est pas enregistrée sur cet appareil. Vous pouvez l’entrer dans Fournisseurs.';
const LISTE_ECHEC = 'On n’a pas pu lire la liste. Réessayez.';
const ROSTER_CHARGE = 'Un instant — on cherche vos fournisseurs…';
const ROSTER_VIDE = 'Vous êtes seul fournisseur pour l’instant. Créez le code personnel d’un fournisseur et il apparaîtra ici.';

const ID_RETIRE = 'Cet identifiant a déjà servi à un coursier retiré. Choisissez-en un autre.';
const EXCLU_ASSIGN = 'Ce coursier ne peut pas prendre les colis de ce fournisseur. Choisissez un autre coursier.';
const PLUS_LIBRE = 'Ce coursier n’est plus libre. Choisissez-en un autre.';

const rider = (riderId: string, displayName: string) => ({
  riderId,
  displayName,
  phoneAlias: `alias-${riderId}`,
  certified: true,
  privacyAck: { ackAt: T, noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: T, confirmedBy: 'server' },
  assignable: true,
});
const BOSS = rider('rider-boss', 'Boss');
const ISSA = rider('rider-issa', 'Issa');

const PLANCHE_VIDE = { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} };

/** The roster + codes join and an empty board — what the desk reads beside the list. */
function rosterSera(riders: readonly unknown[]): Route[] {
  return [
    (path, body) => (path === '/ops/riders' && body === null ? { status: 200, json: { ok: true, riders } as never } : null),
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } as never } : null),
    (path) => (path === '/ops/board' ? { status: 200, json: { ok: true, board: PLANCHE_VIDE } as never } : null),
  ];
}

type Exclusion = { riderId: string; supplierId: string; at: string };

/**
 * Séra's list as ONE book, in the reported shapes: `GET` answers what it holds
 * now; `POST {riderId, supplierId, exclu}` adds (`exclu`) or takes away
 * (`retire`), a repeat answering `duplicate: true`; a body it cannot read, or a
 * supplier that is not a canon reference, answers 400 `malformed`; adding for a
 * rider the roster does not hold answers 404 `unknown_rider`. `panne` makes the
 * next writes fail on the network's side (503, no reason).
 */
function livreExclusions(init: readonly Exclusion[], connus: readonly string[]) {
  const etat = { lignes: [...init], lectures: 0, panne: 0 };
  const route: Route = (path, body) => {
    if (path !== '/ops/riders/exclusions') return null;
    if (body === null) {
      etat.lectures += 1;
      return { status: 200, json: { ok: true, exclusions: etat.lignes } as never };
    }
    const { riderId, supplierId, exclu } = body as { riderId?: unknown; supplierId?: unknown; exclu?: unknown };
    if (
      typeof riderId !== 'string' || riderId === '' ||
      typeof supplierId !== 'string' || !/^[A-Za-z0-9-]{1,256}$/.test(supplierId) ||
      typeof exclu !== 'boolean' || Object.keys(body).length !== 3
    ) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    if (etat.panne > 0) {
      etat.panne -= 1;
      return { status: 503, json: {} };
    }
    const deja = etat.lignes.find((l) => l.riderId === riderId && l.supplierId === supplierId);
    if (exclu) {
      if (!connus.includes(riderId)) return { status: 404, json: { ok: false, reason: 'unknown_rider' } };
      if (deja !== undefined) return { status: 200, json: { ok: true, status: 'exclu', riderId, supplierId, at: deja.at, duplicate: true } };
      etat.lignes.push({ riderId, supplierId, at: T });
      return { status: 200, json: { ok: true, status: 'exclu', riderId, supplierId, at: T, duplicate: false } };
    }
    etat.lignes = etat.lignes.filter((l) => l !== deja);
    return { status: 200, json: { ok: true, status: 'retire', riderId, supplierId, duplicate: deja === undefined } };
  };
  return { etat, route };
}

/** Every pressable whose own words are exactly `label` — « Retirer » alone, never « Retirer ce coursier ». */
const exact = (screen: Screen, label: string) =>
  screen.tree.root.findAll(
    (n) =>
      typeof n.type === 'string' &&
      typeof n.props['onPress'] === 'function' &&
      n.findAllByType('Text' as never).map((x) => [x.props['children']].flat().join('')).join('').trim() === label,
  );
async function presserExact(screen: Screen, label: string): Promise<void> {
  const ici = exact(screen, label);
  if (ici.length !== 1) throw new Error(`${ici.length} controls are exactly « ${label} ». On screen: ${JSON.stringify(screen.texts())}`);
  await act(async () => { (ici[0]!.props['onPress'] as () => void)(); });
  await screen.settle();
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ [CLE_SLOT]: 'cle-ops-test', 'boutik.operateur.cle': 'cle-ops-boutik' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/**
 * His supplier roster on the offer service, read with his ops key: the active
 * codes (a cut one never offered) and his contact cards. `codes: null` makes
 * the codes read fail as an unreachable service does.
 */
function fournisseurs(codes: readonly string[] | null, cartes: readonly { supplierId: string; name: string }[] = []) {
  const etat = { codes, lectures: 0 };
  const routes: Route[] = [
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/supplier-codes') return null;
      etat.lectures += 1;
      if (headers['authorization'] !== 'Bearer cle-ops-boutik') return { status: 401, json: { error: 'unauthorized' } };
      if (etat.codes === null) return { status: 503, json: {} };
      return {
        status: 200,
        json: {
          ok: true,
          codes: [
            ...etat.codes.map((supplierId) => ({ supplierId, mintedAt: T, revelable: true })),
            { supplierId: 'F-0099', mintedAt: T, revelable: true, revokedAt: T },
          ],
        } as never,
      };
    },
    (path) =>
      path === '/fulfillment/supplier-contacts'
        ? { status: 200, json: { ok: true, contacts: cartes.map((c) => ({ ...c, phone: '00 00 00 00' })) } as never }
        : null,
  ];
  return { etat, routes };
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Opens « Restrictions » (BOUTIK-R2 phase 3b, pack F-57), and waits for its code to come and Séra's list to be read. */
async function ouvrir(screen: Screen, livre: { etat: { lectures: number } }): Promise<void> {
  await screen.press('Restrictions');
  await attendre(screen, () => livre.etat.lectures > 0 && !screen.shows('Un instant…'), 'the list read from Séra');
}

describe('« Ne porte jamais pour ce fournisseur » on the riders desk', () => {
  it('says what it is, reads nothing until he opens it, and an empty list then says so', async () => {
    const livre = livreExclusions([], ['rider-boss']);
    const roster = fournisseurs(['F-0002']);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    expect(screen.canPress('Restrictions'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(livre.etat.lectures + roster.etat.lectures, 'read before he opened it').toBe(0);
    await ouvrir(screen, livre);
    expect(screen.shows(TITRE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(SENS)).toBe(true);
    expect(screen.shows(VIDE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(livre.etat.lectures, 'the list was never asked of Séra').toBe(1);
    screen.unmount();
  });

  it('each pair Séra holds is one line, by the rider\'s name and the supplier\'s card (his number when there is no card)', async () => {
    const livre = livreExclusions(
      [{ riderId: 'rider-boss', supplierId: 'F-0002', at: T }, { riderId: 'rider-issa', supplierId: 'F-0003', at: T }],
      ['rider-boss', 'rider-issa'],
    );
    const roster = fournisseurs(['F-0002', 'F-0003'], [{ supplierId: 'F-0002', name: 'Awa Test' }]);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS, ISSA])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.shows(ligne('Boss', 'Awa Test')), 'the card\'s name on the line');
    expect(screen.shows(ligne('Issa', 'F-0003')), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(VIDE)).toBe(false);
    expect(exact(screen, 'Retirer'), 'each line has its « Retirer »').toHaveLength(2);
    screen.unmount();
  });

  it('« Ajouter » comes once a rider and a supplier are tapped, sends exactly those two, says it is noted, and the line comes from Séra\'s list', async () => {
    const livre = livreExclusions([], ['rider-boss', 'rider-issa']);
    const roster = fournisseurs(['F-0002', 'F-0003']);
    const w = wire([livre.route, ...roster.routes, ...rosterSera([BOSS, ISSA])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.canPress('F-0003'), 'the supplier chips');
    expect(screen.canPress('F-0099'), 'a cut supplier offered as a chip').toBe(false);

    await screen.press('Issa');
    expect(screen.canPress('Ajouter'), '« Ajouter » before a supplier is chosen').toBe(false);
    await screen.press('F-0003');
    // BOUTIK-R2 phase 3b — another tab and back: what he chose is still chosen, and nothing is read again.
    await screen.press('Coursiers');
    expect(screen.shows(TITRE), 'one tab at a time').toBe(false);
    expect(screen.shows('F-0003') || screen.canPress('Ajouter'), 'nothing of it is drawn on another tab').toBe(false);
    await screen.press('Restrictions');
    expect(screen.canPress('Ajouter'), 'his two choices waited for him').toBe(true);
    expect(livre.etat.lectures, 'the list is not read again for a tab').toBe(1);
    await screen.press('Ajouter');
    await screen.settle();

    const envois = w.calls.filter((c) => c.path === '/ops/riders/exclusions' && c.method === 'POST');
    expect(envois.map((c) => c.body)).toEqual([{ riderId: 'rider-issa', supplierId: 'F-0003', exclu: true }]);
    expect(screen.shows(AJOUTE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(livre.etat.lectures, 'the list was not re-read from Séra after the add').toBe(2);
    expect(screen.shows(ligne('Issa', 'F-0003'))).toBe(true);
    screen.unmount();
  });

  it('« Retirer » on a line takes exactly that pair away, says so, and the line leaves because Séra no longer holds it', async () => {
    const livre = livreExclusions(
      [{ riderId: 'rider-boss', supplierId: 'F-0002', at: T }],
      ['rider-boss'],
    );
    const roster = fournisseurs(['F-0002']);
    const w = wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);

    await presserExact(screen, 'Retirer');
    const envois = w.calls.filter((c) => c.path === '/ops/riders/exclusions' && c.method === 'POST');
    expect(envois.map((c) => c.body)).toEqual([{ riderId: 'rider-boss', supplierId: 'F-0002', exclu: false }]);
    expect(screen.shows(RETIRE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(livre.etat.lectures).toBe(2);
    expect(screen.shows(ligne('Boss', 'F-0002'))).toBe(false);
    expect(screen.shows(VIDE)).toBe(true);
    screen.unmount();
  });

  it('an add that does not get through says so, keeps what he chose, and « Ajouter » is still his', async () => {
    const livre = livreExclusions([], ['rider-boss']);
    livre.etat.panne = 1;
    const roster = fournisseurs(['F-0002']);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.canPress('F-0002'), 'the supplier chips');

    await screen.press('Boss');
    await screen.press('F-0002');
    await screen.press('Ajouter');
    await screen.settle();

    expect(screen.shows(ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(AJOUTE)).toBe(false);
    expect(screen.canPress('Ajouter'), 'what he chose was lost').toBe(true);

    await screen.press('Ajouter');
    await screen.settle();
    expect(screen.shows(AJOUTE)).toBe(true);
    expect(screen.shows(ligne('Boss', 'F-0002'))).toBe(true);
    screen.unmount();
  });
});

describe('the supplier roster under « Ajouter », in each of its states', () => {
  it('no ops key on this device: said so, nothing asked of the offer service, and no « Ajouter »', async () => {
    storage({ [CLE_SLOT]: 'cle-ops-test' });
    const livre = livreExclusions([], ['rider-boss']);
    const roster = fournisseurs(['F-0002']);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.shows(SANS_LISTE), 'the no-key line');
    expect(roster.etat.lectures, 'the roster was asked without his key').toBe(0);
    await screen.press('Boss');
    expect(screen.canPress('Ajouter')).toBe(false);
    screen.unmount();
  });

  it('a roster that does not come: said so, « Réessayer » reads it again, and the chips come', async () => {
    const livre = livreExclusions([], ['rider-boss']);
    const roster = fournisseurs(null);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.shows(LISTE_ECHEC), 'the failed-roster line');
    expect(screen.canPress('Ajouter')).toBe(false);

    roster.etat.codes = ['F-0002'];
    const lectures = roster.etat.lectures;
    await presserExact(screen, 'Réessayer');
    await attendre(screen, () => screen.canPress('F-0002'), 'the chips after « Réessayer »');
    expect(roster.etat.lectures).toBe(lectures + 1);
    expect(screen.shows(LISTE_ECHEC)).toBe(false);
    screen.unmount();
  });

  it('a roster with no active supplier: the empty line, and no « Ajouter »', async () => {
    const livre = livreExclusions([], ['rider-boss']);
    const roster = fournisseurs([]);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.shows(ROSTER_VIDE), 'the empty-roster line');
    await screen.press('Boss');
    expect(screen.canPress('Ajouter')).toBe(false);
    screen.unmount();
  });

  it('while the roster is on its way: the loading line, then the chips', async () => {
    const livre = livreExclusions([], ['rider-boss']);
    const roster = fournisseurs(['F-0002']);
    wire([livre.route, ...roster.routes, ...rosterSera([BOSS])]);
    const viaWire = (globalThis as { fetch: (u: string, i?: RequestInit) => Promise<Response> }).fetch;
    let lacher: () => void = () => {};
    const porte = new Promise<void>((r) => { lacher = r; });
    (globalThis as { fetch: unknown }).fetch = async (u: string, i?: RequestInit): Promise<Response> => {
      if (new URL(u, 'http://x').pathname === '/fulfillment/supplier-codes') await porte;
      return viaWire(u, i);
    };
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await ouvrir(screen, livre);
    await attendre(screen, () => screen.shows(ROSTER_CHARGE), 'the loading line');
    expect(screen.canPress('Ajouter')).toBe(false);
    lacher();
    await attendre(screen, () => screen.canPress('F-0002'), 'the chips');
    expect(screen.shows(ROSTER_CHARGE)).toBe(false);
    screen.unmount();
  });
});


describe('« Inscrire un coursier » with the id of a removed rider', () => {
  it('Séra refuses the id by name: the desk says to choose another, gives NO code, and keeps what he typed', async () => {
    const inscrire: Route = (path, body) =>
      path === '/ops/riders' && body !== null ? { status: 409, json: { ok: false, reason: 'rider_id_retired' } } : null;
    const w = wire([inscrire, livreExclusions([], []).route, ...rosterSera([])]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    // BOUTIK-R2 phase 3b (pack F-55): the sign-up has its own page, from the riders' tab.
    await screen.press('Coursiers');
    await screen.press('Inscrire un coursier');

    await screen.type('rider-ancien', 'Identifiant');
    await screen.type('Moussa', 'Nom du coursier');
    await screen.type('alias-moussa', 'Téléphone');
    await screen.press('Inscrire et donner un code');
    await screen.settle();

    expect(w.calls.filter((c) => c.path === '/ops/riders' && c.method === 'POST')).toHaveLength(1);
    expect(
      w.calls.filter((c) => c.path === '/ops/rider-code/mint'),
      'a code was asked for an id Séra refused',
    ).toHaveLength(0);
    expect(screen.shows(ID_RETIRE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC), 'the generic line over a named refusal').toBe(false);
    const valeurs = screen.tree.root.findAllByType('TextInput' as never).map((i) => i.props['value']);
    expect(valeurs, 'what he typed was cleared').toEqual(expect.arrayContaining(['rider-ancien', 'Moussa', 'alias-moussa']));
    screen.unmount();
  });
});

describe('« Confier » to a rider who never carries for this supplier', () => {
  const ROW: PaidOrderRow = {
    orderId: 'ord-exclu', productVersionId: 'pv-1', productName: 'Pagne tissé', productPhotoRef: '', offerVersion: 'v1',
    paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Ouagadougou', sellerBasePrice: 10000, supplierId: 'F-0002', supplierResolved: true, registeredAt: T,
  };
  const BUYER: LivraisonRow = {
    orderId: 'ord-exclu', state: 'paid', createdAt: T, contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur" }, productVersionId: 'pv-1', zoneTo: 'Ouagadougou',
  };
  const LOC = { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' };
  const WIN = { start: T, end: '2026-12-06T15:00:00.000Z' };

  it('Séra refuses the course by name: the card says to choose another rider, never « plus libre », and the other rider is still his to choose', async () => {
    const planche: Route = (path) =>
      path === '/ops/board'
        ? {
            status: 200,
            json: {
              ok: true,
              board: { ...PLANCHE_VIDE, queued: [{ admittedAt: T, location: LOC, orderId: 'ord-exclu', taskId: 'task-exclu', window: WIN }], riders: [BOSS, ISSA] },
            } as never,
          }
        : null;
    const assign: Route = (path, body) => {
      if (path !== '/ops/assign') return null;
      if (typeof body?.['command_id'] !== 'string' || typeof body?.['taskId'] !== 'string' || typeof body?.['riderId'] !== 'string') {
        return { status: 400, json: { ok: false, reason: 'malformed' } };
      }
      return body['riderId'] === 'rider-boss'
        ? { status: 409, json: { ok: false, reason: 'rider_excluded_for_supplier', orderIds: ['ord-exclu'] } }
        : null;
    };
    const w = wire([assign, planche]);
    const screen = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await screen.settle();

    await screen.press('Confier à Boss');
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/ops/assign').map((c) => c.body?.['riderId'])).toEqual(['rider-boss']);
    expect(screen.shows(EXCLU_ASSIGN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PLUS_LIBRE), 'the rider is free; this supplier is what he never carries for').toBe(false);
    expect(screen.canPress('Confier à Issa'), 'the other rider must still be his to choose').toBe(true);
    screen.unmount();
  });
});
