import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SColisPerdu } from '../src/colis-perdu/section';
import { poserActe } from '../src/colis-perdu/acte';

/**
 * ═══ RENDU-RÉEL — « COLIS PERDU EN ROUTE »: A PARCEL A RIDER HOLDS WITH NO COURSE ═══
 *
 * Séra's board names, apart from its live courses, each parcel custody still
 * places with a rider while no live course carries it (`colisSansCourse`).
 * The desk lists each one under the rider's name, says what it is and what to
 * do, and lets the founder declare it lost through the same door: Séra
 * declares such a parcel for its one order, with its one amount.
 *
 * ⚠ TO RE-CERTIFY ON CANON 3.39.0: the board's `colisSansCourse` field
 * (`[{orderId, riderId, packageId|null, asOf}]`, left out when empty) has no
 * recorded answer yet, so the board and the declare door are answered here by
 * hand, in the form Séra gives them; the board's other fields are its
 * recorded forms. Only `fetch` and the browser storage are doubled.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://logistics.test';
const T = '2026-12-08T09:00:00.000Z';
const DECLARER = 'Déclarer ce colis perdu';
const SANS_COURSE = 'Colis sous sa garde, sans course. Donnez-lui une suite : un retour au vendeur ou un autre coursier.';
const DECLARE = "Séra a déclaré le colis perdu. L'acheteur sera remboursé en entier, et le coursier est libre.";
const VIDE = "Aucun coursier n'a de colis en main en ce moment.";

const rider = {
  riderId: 'r-awa',
  displayName: 'Awa',
  phoneAlias: '70 00 00 00',
  certified: true,
  assignable: false,
  shift: { status: 'on_shift', startedAt: T, confirmedBy: 'founder' },
  privacyAck: { ackAt: T, noticeVersion: 'v1' },
};

type SansCourse = { orderId: string; riderId: string; packageId: string | null; asOf: string };

const planche = (sansCourse: readonly SansCourse[] | undefined) => ({
  ok: true,
  board: {
    queued: [],
    riders: [rider],
    assignments: [],
    aReprogrammer: [],
    enDeuxiemePassage: [],
    manifestes: {},
    finDeService: {},
    colisEnCourse: {},
    ...(sansCourse !== undefined ? { colisSansCourse: sansCourse } : {}),
  },
});

/** Séra's board and its declare door, answered by hand; anything else goes to the recorded stand-in. */
function brancher(sansCourse: readonly SansCourse[] | undefined): { envois: Record<string, unknown>[] } {
  wire([]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const envois: Record<string, unknown>[] = [];
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(input).pathname;
    if (path === '/ops/board') return Response.json(planche(sansCourse));
    if (path === '/ops/colis/perdu') {
      envois.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ ok: true, status: 'declare' });
    }
    return viaWire(input, init);
  };
  return { envois };
}

async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<SColisPerdu />);
  await s.settle();
  return s;
}

async function attendre(s: Screen, fait: () => boolean): Promise<void> {
  for (let i = 0; i < 40 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
}

beforeEach(() => {
  // The open declaration outlives a mounted screen by design: each walk starts with none.
  poserActe(null);
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  storage({ 'boutik.coursiers.cle': 'cle-sera-test' });
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Colis perdu en route » lists a parcel a rider holds with no course', () => {
  it('the parcel is listed under the rider\'s name, with what it is and what to do, and « Déclarer ce colis perdu » is pressable', async () => {
    brancher([{ orderId: 'ord-s', riderId: 'r-awa', packageId: 'pkg-s', asOf: T }]);
    const s = await ouvrir();
    expect(s.shows('Commande ord-s · chez Awa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(SANS_COURSE)).toBe(true);
    expect(s.shows(VIDE), 'a parcel is held: never « nobody holds a parcel »').toBe(false);
    expect(s.canPress(DECLARER)).toBe(true);
    s.unmount();
  });

  it('declared through the same door, for its one order and its one amount; Séra\'s answer is said', async () => {
    const b = brancher([{ orderId: 'ord-s', riderId: 'r-awa', packageId: null, asOf: T }]);
    const s = await ouvrir();
    await s.press(DECLARER);
    await s.type('15 000', 'Commande ord-s');
    await s.press('Continuer');
    expect(b.envois, 'nothing is sent before « Oui »').toEqual([]);
    await s.press('Oui, déclarer perdu');
    await attendre(s, () => s.shows(DECLARE));
    expect(s.shows(DECLARE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(b.envois).toHaveLength(1);
    expect(b.envois[0]).toEqual({ command_id: b.envois[0]!['command_id'], orderId: 'ord-s', montants: [{ orderId: 'ord-s', amount: 15000 }] });
    expect(typeof b.envois[0]!['command_id'] === 'string' && b.envois[0]!['command_id'] !== '', 'a command id rides with it').toBe(true);
    s.unmount();
  });

  it('a rider the roster does not name: the row still shows, under the id Séra gave', async () => {
    brancher([{ orderId: 'ord-t', riderId: 'r-inconnu', packageId: null, asOf: T }]);
    const s = await ouvrir();
    expect(s.shows('Commande ord-t · chez r-inconnu'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(DECLARER)).toBe(true);
    s.unmount();
  });

  it('control — the field left out (nothing held without a course): nobody holds a parcel', async () => {
    brancher(undefined);
    const s = await ouvrir();
    expect(s.shows(VIDE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(SANS_COURSE)).toBe(false);
    expect(s.canPress(DECLARER)).toBe(false);
    s.unmount();
  });
});
