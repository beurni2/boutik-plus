import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv } from './rendu';
import { SColisPerdu } from '../src/colis-perdu/section';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — « COLIS PERDU EN ROUTE »: A CUSTODY NOT READ YET KEEPS ITS COURSE ═══
 *
 * Séra's board names, per rider, where custody places each article. When one
 * article of a course has no reading (or the rider's manifest is missing), the
 * desk used to drop the whole course — and with no other course, say nobody
 * held a parcel. Now the course stays, each article not read is named, the
 * console's own « read again » line is under it, and nothing is declared on
 * the parcel until the reading comes (the minute's re-read asks again).
 *
 * The board here is a recorded form: an article with no reading row is the
 * real door's answer with a row fewer. Only `fetch` and the browser storage
 * are doubled. Bound: nothing here claims how anything LOOKS.
 */

const T = '2026-12-08T09:00:00.000Z';
const GARDE_PAS_LUE = (ref: string): string => `Commande ${ref} · garde pas encore lue`;
const RELISEZ = "La garde n'a pas pu être lue pour ce coursier. Relisez dans un instant.";

const rider = {
  riderId: 'r-awa',
  displayName: 'Awa',
  phoneAlias: '70 00 00 00',
  certified: true,
  assignable: false,
  shift: { status: 'on_shift', startedAt: T, confirmedBy: 'founder' },
  privacyAck: { ackAt: T, noticeVersion: 'v1' },
};

const assignment = {
  assignmentId: 'asg-ord-a',
  taskId: 'task-ord-a',
  orderId: 'ord-a',
  riderId: 'r-awa',
  status: 'acknowledged',
  assignedAt: T,
  ackDeadline: T,
  correlationId: 'corr-ord-a',
  dispatcherId: 'founder',
  lease: { riderId: 'r-awa', taskId: 'task-ord-a', version: 1 },
};

/** Awa's manifest with one reading row per article read; an article not read has no row. */
const manifeste = (lectures: Record<string, 'coursier'>) => ({
  id: 'man-r-awa',
  riderId: 'r-awa',
  version: 2,
  orderedStops: ['livraison-asg-ord-a'],
  custodyInventory: ['pkg-a'],
  status: 'active',
  stops: [{ stopId: 'livraison-asg-ord-a', kind: 'livraison', assignmentId: 'asg-ord-a', taskId: 'task-ord-a', orderId: 'ord-a' }],
  currentStop: null,
  custodyReadings: Object.entries(lectures).map(([orderId, reading]) => ({ orderId, reading, asOf: T })),
});

/** One course carrying a parcel of two orders; `null` = Awa's manifest missing from the board. */
const planche = (lectures: Record<string, 'coursier'> | null) => ({
  ok: true,
  board: {
    queued: [],
    riders: [rider],
    assignments: [assignment],
    aReprogrammer: [],
    enDeuxiemePassage: [],
    manifestes: lectures === null ? {} : { 'r-awa': manifeste(lectures) },
    finDeService: {},
    colisEnCourse: {
      'asg-ord-a': { orderIds: ['ord-a', 'ord-b'], packageId: 'pkg-a', reglement: { 'ord-a': 'paye', 'ord-b': 'paye' } },
    },
  },
});

const ouvrir = async (lectures: Record<string, 'coursier'> | null) => {
  wire([(path) => (path === '/ops/board' ? { status: 200, json: planche(lectures) as never } : null)]);
  const s = await mountEcran(<SColisPerdu />);
  await s.settle();
  return s;
};

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ 'boutik.coursiers.cle': 'cle-sera-test' });
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('« Colis perdu en route » with a custody not read yet', () => {
  it('one article of the parcel not read: the course stays, that article is named, and nothing is declared yet', async () => {
    const s = await ouvrir({ 'ord-a': 'coursier' });
    expect(s.shows(t('perdu.vide')), `said nobody holds a parcel. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(GARDE_PAS_LUE('ord-b')), JSON.stringify(s.texts())).toBe(true);
    expect(s.shows(RELISEZ)).toBe(true);
    expect(s.canPress(t('perdu.choisir')), 'a declaration was offered over a custody not read').toBe(false);
    s.unmount();
  });

  it('the rider\'s manifest missing: the course stays, each article named', async () => {
    const s = await ouvrir(null);
    expect(s.shows(t('perdu.vide')), `said nobody holds a parcel. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(GARDE_PAS_LUE('ord-a'))).toBe(true);
    expect(s.shows(GARDE_PAS_LUE('ord-b'))).toBe(true);
    expect(s.shows(RELISEZ)).toBe(true);
    expect(s.texts().filter((x) => x.includes('chez Awa')), 'an article not read was said to be with him').toEqual([]);
    s.unmount();
  });

  it('one article not read, the other with the rider: the heading never says the unread one is with him, and the held one is named', async () => {
    const s = await ouvrir({ 'ord-b': 'coursier' });
    expect(s.texts().filter((x) => x.startsWith('Commande ord-a · chez')), `the unread order was said to be with him. On screen: ${JSON.stringify(s.texts())}`).toEqual([]);
    expect(s.shows('Commande ord-b · encore chez le coursier'), 'the held article not named').toBe(true);
    expect(s.shows(GARDE_PAS_LUE('ord-a'))).toBe(true);
    expect(s.canPress(t('perdu.choisir')), 'a declaration was offered over a custody not read').toBe(false);
    s.unmount();
  });

  it('control — both articles read with the rider: the declaration is there, no « not read » line', async () => {
    const s = await ouvrir({ 'ord-a': 'coursier', 'ord-b': 'coursier' });
    expect(s.canPress(t('perdu.choisir')), JSON.stringify(s.texts())).toBe(true);
    expect(s.shows(RELISEZ)).toBe(false);
    expect(s.shows('garde pas encore lue')).toBe(false);
    s.unmount();
  });
});
