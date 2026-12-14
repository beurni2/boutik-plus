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
 * The board's `colisSansCourse` field (`[{orderId, riderId, packageId,
 * asOf}]`, left out when empty) and the declare door are answered in the
 * forms Séra's suite recorded (canon 3.39.0), judged at Séra's base like every
 * other stand-in. Only `fetch` and the browser storage are doubled.
 *
 * The line names the two next steps Séra can give such a parcel — the Séra
 * base or another rider — for EVERY parcel held with no course, its order
 * cancelled or not: Séra cannot send a no-course parcel back to the seller in
 * this batch, so the desk never offers it.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://logistics.test';
const T = '2026-12-08T09:00:00.000Z';
const DECLARER = 'Déclarer ce colis perdu';
const SANS_COURSE = 'Colis sous sa garde, sans course. Donnez-lui une suite : la base Séra ou un autre coursier.';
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

type SansCourse = { orderId: string; riderId: string; packageId: string; asOf: string };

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

/** Séra's board and its declare door, on the harness's checked path: each answer is judged against Séra's recorded forms. */
function brancher(sansCourse: readonly SansCourse[] | undefined): { envois: Record<string, unknown>[] } {
  const envois: Record<string, unknown>[] = [];
  wire([
    (path) => (path === '/ops/board' ? { status: 200, json: planche(sansCourse) } : null),
    (path, body) => {
      if (path !== '/ops/colis/perdu') return null;
      envois.push(body ?? {});
      return { status: 200, json: { ok: true, status: 'declare' } };
    },
  ]);
  return { envois };
}

/** The label of every control on the desk, in order. */
function controles(s: Screen): string[] {
  const texte = (n: { children: readonly unknown[] }): string =>
    n.children.map((c) => (typeof c === 'string' ? c : texte(c as { children: readonly unknown[] }))).join('');
  return s.tree.root
    .findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function')
    .map((n) => texte(n))
    .filter((t) => t !== '');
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
    const b = brancher([{ orderId: 'ord-s', riderId: 'r-awa', packageId: 'pkg-s', asOf: T }]);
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
    brancher([{ orderId: 'ord-t', riderId: 'r-inconnu', packageId: 'pkg-t', asOf: T }]);
    const s = await ouvrir();
    expect(s.shows('Commande ord-t · chez r-inconnu'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(DECLARER)).toBe(true);
    s.unmount();
  });

  it('two parcels held with no course — one for an order since cancelled, one not: each gets the line, and no choice anywhere sends a parcel back to the seller', async () => {
    // The board says nothing of a cancellation (its recorded form has no such field): the line is the same for both.
    brancher([
      { orderId: 'ord-annulee', riderId: 'r-awa', packageId: 'pkg-a', asOf: T },
      { orderId: 'ord-encore', riderId: 'r-awa', packageId: 'pkg-b', asOf: T },
    ]);
    const s = await ouvrir();
    expect(s.shows('Commande ord-annulee · chez Awa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Commande ord-encore · chez Awa')).toBe(true);
    expect(s.texts().filter((t) => t === SANS_COURSE), 'the line, once per parcel').toHaveLength(2);
    expect(s.texts().filter((t) => /vendeur/i.test(t)), 'no word of a return to the seller').toEqual([]);
    expect(controles(s), 'the only choice on each parcel is to declare it lost').toEqual([DECLARER, DECLARER]);

    // Opened, the declaration offers nothing else either. BOUTIK-R2 phase 5b:
    // it is a page now, and its « Retour » goes back to the list — it sends no parcel anywhere.
    await s.press(DECLARER, 0);
    expect(controles(s)[0], 'the page’s own way back').toBe('Retour');
    expect(controles(s).slice(1).filter((c) => /vendeur|retour/i.test(c))).toEqual([]);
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
