import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { livreLeviers, rider } from './leviers-sera-double';
import { ongletCourses, pageCourse, pageCoursier } from './livraisons-nav';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 3b: the riders desk in tabs and pages ═══
 *
 * Pack F-48 to F-61. The desk used to be one long page: the rescue levers, the
 * board's courses, every rider with all his buttons, the restrictions, the key.
 * Now four tabs (« À régler » first, his live rescue work), and each course and
 * each rider opens on its own page with « Retour ». This walk answers the four
 * questions for the new frame itself:
 *   · the tree survives each tab and each page;
 *   · each tab and each row is present, pressable and leads somewhere;
 *   · « Retirer le code » asks first, and leaving a page leaves nothing armed;
 *   · he reaches the next step: a new rider's own page after « C'est noté »,
 *     and back to the list (which says why) when the course or the rider left
 *     Séra's book while its page was open.
 *
 * Only `fetch` and the browser storage are doubled; every Séra answer is one
 * of its recorded forms, judged by the harness. No app code is stubbed.
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA = 'http://sera.test';
const CLE = 'cle-sera-test';
const T = '2026-09-30T09:00:00.000Z';
const LOC = { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' };
const WIN = { start: T, end: '2026-09-30T15:00:00.000Z' };

const CLE_PIED = 'Oublier la clé sur cet appareil';
const QUESTION_CODE = 'Retirer son code ? Il ne pourra plus entrer dans Séra.';
const OUI_CODE = 'Oui, retirer le code';
const COURSE_PARTIE = "Cette course n'est plus sur le tableau.";
const COURSIER_PARTI = "Ce coursier n'est plus dans la liste.";

/** The tabs as he hears them (« Courses, 1 »), and the one that is chosen. */
function onglets(s: Screen): { noms: string[]; choisi: string[] } {
  const portant = s.tree.root.findAll((n) => n.props['accessibilityRole'] === 'tab' && typeof n.props['onPress'] === 'function');
  const tabs = portant.filter((h) => !portant.some((o) => o !== h && h.findAll((x) => x === o).length > 0));
  return {
    noms: tabs.map((n) => String(n.props['accessibilityLabel'] ?? '')),
    choisi: tabs.filter((n) => n.props['aria-selected'] === true).map((n) => String(n.props['accessibilityLabel'] ?? '')),
  };
}

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

const AWA = rider('rider-awa', 'Awa', T);
const ISSA = rider('rider-issa', 'Issa', T);

/** The roster, its codes and a board, each read answering in turn (the last answer repeats). */
function desk(init: {
  riders: readonly (readonly unknown[])[];
  codes?: readonly (readonly unknown[])[];
  queued?: readonly (readonly Record<string, unknown>[])[];
}): Route[] {
  const suite = <X,>(l: readonly X[], i: number): X => l[Math.min(i, l.length - 1)]!;
  let r = 0;
  let c = 0;
  let b = 0;
  return [
    (path, body) => (path === '/ops/riders' && body === null ? { status: 200, json: { ok: true, riders: suite(init.riders, r++) } as never } : null),
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: suite(init.codes ?? [[]], c++) } as never } : null),
    (path) =>
      path === '/ops/board'
        ? {
            status: 200,
            json: {
              ok: true,
              board: { queued: suite(init.queued ?? [[]], b++), riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} },
            } as never,
          }
        : null,
  ];
}
const enFile = (orderId: string, taskId: string): Record<string, unknown> => ({ admittedAt: T, location: LOC, orderId, taskId, window: WIN });

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA;
  storage({ 'boutik.coursiers.cle': CLE });
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('BOUTIK-R2 phase 3b — the riders desk in four tabs', () => {
  it('opens on « À régler » with his live rescue work; each tab says how many it holds; the key stays at the foot of every list', async () => {
    const livre = livreLeviers({
      cle: CLE,
      at: T,
      riders: [AWA, ISSA],
      bloques: [{ assignmentId: 'asg-1', riderId: 'rider-awa', orderIds: ['ord-1'], depuis: T }],
      aPasser: [{ assignmentId: 'asg-a', orderId: 'ord-a', riderId: 'rider-awa', taskId: 'task-a', reasonCode: 'honest_absence', recordedAt: T }],
      enDeuxieme: [{ assignmentId: 'asg-b', orderId: 'ord-b', riderId: 'rider-issa', taskId: 'task-b-p2', passage: 2, window: WIN }],
    });
    wire(livre.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.shows('Codes bloqués') && onglets(s).noms[0] === 'À régler, 3', 'the desk read the board');
    expect(onglets(s).noms, 'a locked code, a passage to fix and a second passage: three things to settle').toEqual(['À régler, 3', 'Courses, 0', 'Coursiers, 2', 'Restrictions']);
    expect(onglets(s).choisi, 'his rescue work comes first').toEqual(['À régler, 3']);
    expect(s.canPress('Débloquer le code'), 'the lever is on the first tab, pressable').toBe(true);
    expect(s.canPress(CLE_PIED)).toBe(true);
    expect(s.shows('Aucune course sur le tableau.'), 'the board\'s courses wait on their own tab').toBe(false);

    await ongletCourses(s);
    expect(onglets(s).choisi).toEqual(['Courses, 0']);
    expect(s.shows('Codes bloqués'), 'one tab at a time').toBe(false);
    expect(s.shows('Aucune course sur le tableau.')).toBe(true);
    expect(s.canPress(CLE_PIED)).toBe(true);

    await s.press('Coursiers');
    expect(onglets(s).choisi).toEqual(['Coursiers, 2']);
    expect(s.canPress('Awa') && s.canPress('Issa'), 'one row per rider, each pressable').toBe(true);
    expect(s.canPress('Inscrire un coursier')).toBe(true);
    expect(s.canPress(CLE_PIED)).toBe(true);
    expect(s.shows('Aucune course sur le tableau.'), 'one tab at a time').toBe(false);

    await s.press('À régler');
    expect(onglets(s).choisi).toEqual(['À régler, 3']);
    expect(s.canPress('Débloquer le code')).toBe(true);
    s.unmount();
  });

  it('a course row opens its own page — no tabs, no key, « Retour » — and « Retour » brings him back to the same tab', async () => {
    wire(desk({ riders: [[AWA]], queued: [[enFile('ord-1', 'task-1')]] }));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => onglets(s).noms[1] === 'Courses, 1', 'the board was read');
    await pageCourse(s, 'ord-1');
    expect(onglets(s).noms, 'a page has no tabs').toEqual([]);
    expect(s.canPress(CLE_PIED), 'the key is not on a page').toBe(false);
    expect(s.shows('ord-1')).toBe(true);
    expect(s.canPress('Retirer cette course'), 'its act is on its page').toBe(true);
    expect(s.canPress('Retour')).toBe(true);

    await s.press('Retour');
    expect(onglets(s).choisi, 'back on the tab he came from').toEqual(['Courses, 1']);
    expect(s.canPress('ord-1')).toBe(true);
    expect(s.canPress(CLE_PIED)).toBe(true);
    s.unmount();
  });

  it('a question asked on a course page does not wait for him on his return', async () => {
    const w = wire(desk({ riders: [[AWA]], queued: [[enFile('ord-1', 'task-1')]] }));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Courses'), 'the desk opened');
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    expect(s.canPress('Oui, retirer')).toBe(true);
    await s.press('Retour');
    await s.press('ord-1');
    expect(s.canPress('Oui, retirer'), 'the question closed with the page').toBe(false);
    expect(s.canPress('Retirer cette course')).toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer')).toHaveLength(0);
    s.unmount();
  });

  it('the course leaves the board while its page is open: back to the list, which says so', async () => {
    let lectures = 0;
    const w = wire([
      (path, body) => {
        if (path !== '/ops/order/retirer') return null;
        lectures += 1;
        expect(body?.['orderId']).toBe('ord-1');
        return {
          status: 200,
          json: { ok: true, status: 'retire', removed: { tasks: 1, assignments: 0, leases: 0, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } },
        };
      },
      ...desk({ riders: [[AWA]], queued: [[enFile('ord-1', 'task-1')], []] }),
    ]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Courses'), 'the desk opened');
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    await s.press('Oui, retirer');
    await attendre(s, () => s.shows(COURSE_PARTIE), 'the page closed on the new board');
    expect(lectures, 'the door was called once').toBe(1);
    expect(w.calls.filter((c) => c.path === '/ops/board').length, 'the BOARD was asked again').toBeGreaterThan(1);
    expect(onglets(s).choisi).toEqual(['Courses, 0']);
    expect(s.shows('Aucune course sur le tableau.')).toBe(true);
    expect(s.canPress('Retour'), 'no page left open').toBe(false);
    await s.press('Coursiers');
    expect(s.shows(COURSE_PARTIE), 'said once, on the list it concerns').toBe(false);
    s.unmount();
  });

  it('a rescue question he asked does not wait on « À régler » while he looks at another tab', async () => {
    const livre = livreLeviers({ cle: CLE, at: T, riders: [AWA], bloques: [{ assignmentId: 'asg-1', riderId: 'rider-awa', orderIds: ['ord-1'], depuis: T }] });
    wire(livre.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Débloquer le code'), 'the lever on the first tab');
    await s.press('Débloquer le code');
    expect(s.shows('Débloquer ce code ?')).toBe(true);
    await s.press('Courses');
    await s.press('À régler');
    expect(s.shows('Débloquer ce code ?'), 'the question closed when he left the tab').toBe(false);
    expect(s.canPress('Débloquer le code')).toBe(true);
    expect(livre.appels, 'nothing was sent').toEqual([]);
    s.unmount();
  });

  it('the sweep\'s question belongs to the list: opening a course closes it, and nothing is retired', async () => {
    const w = wire(desk({ riders: [[AWA]], queued: [[enFile('ord-1', 'task-1')]] }));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Courses'), 'the desk opened');
    await ongletCourses(s);
    await s.press("Retirer les courses d'essai");
    expect(s.canPress('Oui, tout retirer')).toBe(true);
    await s.press('ord-1');
    await s.press('Retour');
    expect(s.canPress('Oui, tout retirer'), 'the question closed with the list he left').toBe(false);
    expect(s.canPress("Retirer les courses d'essai")).toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/order/retirer')).toHaveLength(0);
    s.unmount();
  });

  it('while the sweep runs, no course row opens: the list waits for the sweep to finish, then the board is read again', async () => {
    // Séra's board and its retire door as one book: a retired course leaves the board.
    const partis = new Set<string>();
    const reseau: Route[] = [
      (path, body) => {
        if (path !== '/ops/order/retirer') return null;
        partis.add(String(body?.['orderId']));
        return {
          status: 200,
          json: { ok: true, status: 'retire', removed: { tasks: 1, assignments: 0, leases: 0, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } },
        };
      },
      (path) =>
        path === '/ops/board'
          ? {
              status: 200,
              json: {
                ok: true,
                board: {
                  queued: [enFile('ord-1', 'task-1'), enFile('ord-2', 'task-2')].filter((q) => !partis.has(q['orderId'] as string)),
                  riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
                },
              } as never,
            }
          : null,
      ...desk({ riders: [[AWA]] }),
    ];
    wire(reseau);
    // The first retire is held at the network until the walk lets it through.
    const dessous = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (String(input).includes('/ops/order/retirer')) await feuVert;
      return dessous(input, init);
    };
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => onglets(s).noms[1] === 'Courses, 2', 'the board was read');
    await ongletCourses(s);
    await s.press("Retirer les courses d'essai");
    await s.press('Oui, tout retirer');
    expect(s.shows('ord-1') && s.shows('ord-2'), 'the rows stay in sight').toBe(true);
    expect(s.canPress('ord-1') || s.canPress('ord-2'), 'no row opens while the sweep runs').toBe(false);
    lacher();
    await attendre(s, () => s.shows('Aucune course sur le tableau.'), 'the sweep finished and the board was read again');
    expect([...partis].sort()).toEqual(['ord-1', 'ord-2']);
    s.unmount();
  });

  it('a sweep still running when he gives a rider a code is still running after « C\'est noté »: it cannot be started twice', async () => {
    const partis: string[] = [];
    wire([
      (path, body) => {
        if (path !== '/ops/order/retirer') return null;
        partis.push(String(body?.['orderId']));
        return {
          status: 200,
          json: { ok: true, status: 'retire', removed: { tasks: 1, assignments: 0, leases: 0, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } },
        };
      },
      (path, body) =>
        path === '/ops/rider-code/mint' && body?.['riderId'] === 'rider-awa' ? { status: 200, json: { code: '730214', mintedAt: T, ok: true, riderId: 'rider-awa' } } : null,
      (path) =>
        path === '/ops/board'
          ? {
              status: 200,
              json: {
                ok: true,
                board: {
                  queued: [enFile('ord-1', 'task-1'), enFile('ord-2', 'task-2')].filter((q) => !partis.includes(q['orderId'] as string)),
                  riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
                },
              } as never,
            }
          : null,
      ...desk({ riders: [[{ ...AWA, certified: true }]] }),
    ]);
    const dessous = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (String(input).includes('/ops/order/retirer')) await feuVert;
      return dessous(input, init);
    };
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => onglets(s).noms[1] === 'Courses, 2', 'the board was read');
    await ongletCourses(s);
    await s.press("Retirer les courses d'essai");
    await s.press('Oui, tout retirer');
    await pageCoursier(s, 'Awa');
    await s.press('Donner un code');
    await s.settle();
    expect(s.shows('730214'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press("C'est noté");
    await s.press('Retour');
    await s.press('Courses');
    expect(s.shows('Retrait 0 sur 2…'), `the sweep is still under way. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress("Retirer les courses d'essai"), 'it cannot be asked a second time while it runs').toBe(false);
    lacher();
    await attendre(s, () => s.shows('Aucune course sur le tableau.'), 'the sweep finished');
    expect(partis, 'each course retired once').toEqual(['ord-1', 'ord-2']);
    s.unmount();
  });
});

describe('BOUTIK-R2 phase 3b — each rider on his own page', () => {
  const revoque = (): Route => (path, body) =>
    path === '/ops/rider-code/revoke' && body?.['riderId'] === 'rider-awa' ? { status: 200, json: { ok: true, status: 'revoked' } } : null;
  const CODE_AWA = { riderId: 'rider-awa', mintedAt: T, revelable: true };

  it('« Retirer le code » asks first; « Annuler » and leaving the page send nothing; « Oui, retirer le code » calls Séra once and the roster is read again', async () => {
    // Séra's book: the code is there until its revoke door says yes, never on a count of reads.
    let retire = false;
    const w = wire([
      (...args) => {
        const r = revoque()(...args);
        if (r !== null) retire = true;
        return r;
      },
      (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: retire ? [] : [CODE_AWA] } as never } : null),
      ...desk({ riders: [[AWA]] }),
    ]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await pageCoursier(s, 'Awa');
    expect(onglets(s).noms, 'a page has no tabs').toEqual([]);
    expect(s.canPress(CLE_PIED)).toBe(false);
    expect(s.texts().some((x) => x.includes('Depuis le 30 sept. 2026')), 'the day as people say it').toBe(true);
    const revokes = () => w.calls.filter((c) => c.path === '/ops/rider-code/revoke');

    await s.press('Retirer le code');
    expect(s.shows(QUESTION_CODE)).toBe(true);
    expect(revokes(), 'the first tap only asks').toHaveLength(0);
    await s.press('Annuler');
    expect(s.shows(QUESTION_CODE)).toBe(false);
    expect(revokes()).toHaveLength(0);

    await s.press('Retirer le code');
    await s.press('Retour');
    await s.press('Awa');
    expect(s.shows(QUESTION_CODE), 'the question closed with the page').toBe(false);
    expect(revokes()).toHaveLength(0);

    const lus = w.calls.filter((c) => c.path === '/ops/rider-codes').length;
    await s.press('Retirer le code');
    await s.press(OUI_CODE);
    await s.settle();
    expect(revokes().map((c) => c.body)).toEqual([{ riderId: 'rider-awa' }]);
    expect(revokes()[0]!.headers['authorization']).toBe(`Bearer ${CLE}`);
    expect(w.calls.filter((c) => c.path === '/ops/rider-codes').length, 'the roster was read again').toBeGreaterThan(lus);
    expect(s.canPress('Retirer le code'), 'no code left to take back').toBe(false);
    expect(s.canPress('Donner un code'), 'the next step is on the same page').toBe(true);
    s.unmount();
  });

  it('a refusal said on one rider\'s page is not said on another\'s', async () => {
    const EN_COURSE = 'Ce coursier a encore une course ou un colis. Son code ne peut pas changer avant la fin.';
    wire([
      (path) => (path === '/ops/rider-code/revoke' ? { status: 409, json: { ok: false, reason: 'rider_carrying' } } : null),
      ...desk({ riders: [[AWA, ISSA]], codes: [[CODE_AWA, { riderId: 'rider-issa', mintedAt: T, revelable: true }]] }),
    ]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    await s.press(OUI_CODE);
    await s.settle();
    expect(s.shows(EN_COURSE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press('Retour');
    expect(s.shows(EN_COURSE), 'said where it happened, not on the list').toBe(false);
    await s.press('Issa');
    expect(s.shows(EN_COURSE), 'Issa carries nothing: Awa\'s refusal is not his').toBe(false);
    expect(s.shows("Ça n'a pas marché. Réessayez."), 'nor any failure of hers').toBe(false);
    s.unmount();
  });

  it('a code act closes the « Retirer le code » question: after « C\'est noté » it is not open again', async () => {
    wire([
      (path, body) =>
        path === '/ops/rider-code/mint' && body?.['riderId'] === 'rider-awa' ? { status: 200, json: { code: '615402', mintedAt: T, ok: true, riderId: 'rider-awa' } } : null,
      ...desk({ riders: [[AWA]], codes: [[CODE_AWA]] }),
    ]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    expect(s.shows(QUESTION_CODE)).toBe(true);
    await s.press('Donner un nouveau code');
    await s.settle();
    expect(s.shows('615402'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press("C'est noté");
    expect(s.shows(QUESTION_CODE), 'the question he left for another act is closed').toBe(false);
    expect(s.canPress('Retirer le code')).toBe(true);
    s.unmount();
  });

  it('while the roster is read again after an act, his page offers no act on a rider Séra has not just confirmed', async () => {
    let retire = false;
    const w = wire([
      (...args) => {
        const r = revoque()(...args);
        if (r !== null) retire = true;
        return r;
      },
      (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: retire ? [] : [CODE_AWA] } as never } : null),
      ...desk({ riders: [[AWA]] }),
    ]);
    const dessous = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (retire && String(input).includes('/ops/riders')) await feuVert;
      return dessous(input, init);
    };
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    await s.press(OUI_CODE);
    expect(w.calls.filter((c) => c.path === '/ops/rider-code/revoke')).toHaveLength(1);
    expect(s.canPress('Retirer le code'), 'not offered again while Séra is asked').toBe(false);
    expect(s.canPress('Retirer ce coursier')).toBe(false);
    lacher();
    await attendre(s, () => s.canPress('Donner un code'), 'the page shows Séra\'s new answer');
    expect(s.canPress('Retirer le code')).toBe(false);
    s.unmount();
  });

  it('the rider leaves Séra\'s list while his page is open: back to the list, which says so', async () => {
    wire([revoque(), ...desk({ riders: [[AWA], []], codes: [[CODE_AWA], []] })]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    await s.press(OUI_CODE);
    await attendre(s, () => s.shows(COURSIER_PARTI), 'the page closed on the new roster');
    expect(onglets(s).choisi).toEqual(['Coursiers, 0']);
    expect(s.canPress('Retour'), 'no page left open').toBe(false);
    expect(s.canPress('Inscrire un coursier')).toBe(true);
    s.unmount();
  });

  it('a new rider: his sign-up is its own page, his code is the whole desk, and « C\'est noté » lands on his own page, where certifying him is next', async () => {
    const ISSA_NEUF = { ...rider('rider-issa', 'Issa', T), certified: false };
    const w = wire([
      (path, body) =>
        path === '/ops/riders' && body !== null
          ? { status: 200, json: { ok: true, rider: { certified: false, displayName: 'Issa', phoneAlias: 'alias-issa', riderId: 'rider-issa' } } }
          : null,
      (path, body) =>
        path === '/ops/rider-code/mint' && body?.['riderId'] === 'rider-issa'
          ? { status: 200, json: { code: '482193', mintedAt: T, ok: true, riderId: 'rider-issa' } }
          : null,
      ...desk({ riders: [[], [ISSA_NEUF]], codes: [[], [{ riderId: 'rider-issa', mintedAt: T, revelable: true }]] }),
    ]);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Coursiers'), 'the desk opened');
    await s.press('Coursiers');
    await s.press('Inscrire un coursier');
    expect(onglets(s).noms, 'the sign-up is a page').toEqual([]);
    await s.type('rider-issa', 'Identifiant');
    await s.type('Issa', 'Nom du coursier');
    await s.type('alias-issa', 'Téléphone');
    await s.press('Inscrire et donner un code');
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/ops/riders' && c.method === 'POST').map((c) => c.body)).toEqual([{ riderId: 'rider-issa', displayName: 'Issa', phoneAlias: 'alias-issa' }]);
    expect(s.shows('482193'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Retour'), 'the code is the whole desk').toBe(false);
    expect(onglets(s).noms, 'no tabs beside it').toEqual([]);
    expect(s.canPress('Inscrire et donner un code') || s.canPress('Donner un code') || s.canPress(CLE_PIED), 'nothing else to press beside it').toBe(false);

    await s.press("C'est noté");
    expect(s.shows('482193')).toBe(false);
    expect(s.shows('Issa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Certifier ce coursier'), 'his next step, on his page').toBe(true);
    expect(s.canPress('Retour')).toBe(true);
    await s.press('Retour');
    expect(onglets(s).choisi).toEqual(['Coursiers, 1']);
    s.unmount();
  });
});
