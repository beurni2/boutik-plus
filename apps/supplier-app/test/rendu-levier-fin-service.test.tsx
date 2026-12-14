import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { livreLeviers, rider, type LivreLeviers } from './leviers-sera-double';

/**
 * ═══ RENDU-RÉEL — « Autoriser la fin de service avec le colis » on the
 * founder's riders desk ═══
 *
 * A rider who still carries a parcel cannot go off duty on his own. On his
 * card — and only on the card of a rider Séra says carries one — the founder
 * can allow it, naming where the parcel goes next: back to Séra's base, or to
 * another rider he names. One press asks him; « Annuler » sends nothing; a
 * hand-over to nobody is refused on the spot and nothing is sent. Séra's
 * answer is said, and the board read again shows the allowance waiting for
 * the rider. A refusal is said in its words, the question stays open, and a
 * retry is the same act (one command id).
 *
 * The real desk is mounted and pressed; only `fetch` and the browser storage
 * are doubled, and every Séra answer is one of its recorded forms (canon
 * 3.39.0), judged by the harness. Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const MINUTE = 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const LEVIER = 'Autoriser la fin de service avec le colis';
const QUESTION = 'Autoriser ce coursier à finir son service avec le colis ?';
const AIDE = "Le colis reste sous sa garde jusqu'à la remise. Dites où il va ensuite.";
const BASE = 'Le colis revient à la base Séra';
const AUTRE = 'Un autre coursier reprend le colis';
const QUI = 'Quel coursier reprend le colis ?';
const MANQUANT = 'Dites quel coursier reprend le colis.';
const ANNULER = 'Annuler';
const FAIT = 'Fin de service autorisée. Le coursier peut passer hors ligne avec le colis.';
const EN_ATTENTE = 'Autorisation donnée, en attente du coursier.';
const PAS_DE_COLIS = 'Ce coursier ne porte aucun colis.';
const GARDE = "La garde n'a pas pu être vérifiée. Réessayez dans un instant.";

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const AT = iso(-60 * MINUTE);

function brancher(): LivreLeviers {
  const livre = livreLeviers({
    cle: CLE,
    at: AT,
    riders: [rider('rider-awa', 'Awa', AT), rider('rider-issa', 'Issa', AT)],
    // Issa is on shift with nothing in hand: Séra's manifest for him holds no parcel.
    inventaires: { 'rider-awa': ['pkg-f'], 'rider-issa': [] },
  });
  wire(livre.routes);
  return livre;
}

/**
 * BOUTIK-R2 phase 3b (pack F-61): the lever lives on the rider's own page.
 * Awa carries a parcel and her page offers it; Issa's, with nothing in hand,
 * does not. The walk ends on Awa's page.
 */
async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<SZoneCoursiers />);
  await s.settle();
  await s.press('Coursiers');
  await attendre(s, () => s.shows('Issa') && s.canPress('Awa'), 'the riders on the desk');
  await s.press('Awa');
  await attendre(s, () => s.canPress(LEVIER), 'the lever on the carrying rider\'s page');
  await s.press('Retour');
  await s.press('Issa');
  expect(s.shows(LEVIER), 'a rider with nothing in hand is offered the lever').toBe(false);
  await s.press('Retour');
  await s.press('Awa');
  return s;
}

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  storage({ 'boutik.coursiers.cle': CLE });
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Autoriser la fin de service avec le colis » on the riders desk', () => {
  it('only the rider who carries a parcel offers it; asked first, « Annuler » sends nothing; « Le colis revient à la base Séra » allows it in Séra\'s book with his key; the answer is said, then his card says it waits for him', async () => {
    const b = brancher();
    const s = await ouvrir();
    expect(s.texts().filter((t) => t === LEVIER), 'one lever, the carrying rider\'s').toHaveLength(1);

    await s.press(LEVIER);
    expect(s.shows(QUESTION), 'he is asked first').toBe(true);
    expect(s.shows(AIDE)).toBe(true);
    expect(s.shows("Colis qu'il garde : pkg-f"), 'pack F-61: the question names what he holds').toBe(true);
    expect(s.canPress(BASE)).toBe(true);
    expect(s.canPress(AUTRE)).toBe(true);
    expect(b.appels, 'nothing is sent at the first press').toEqual([]);
    await s.press(ANNULER);
    expect(s.shows(QUESTION), 'the question leaves').toBe(false);
    expect(b.appels, '« Annuler » sends nothing').toEqual([]);

    const lectures = b.lectures();
    await s.press(LEVIER);
    await s.press(BASE);
    await attendre(s, () => s.shows(FAIT), 'Séra\'s answer said');
    expect(b.appels).toHaveLength(1);
    expect(b.appels[0]!.auth, 'his Séra key').toBe(`Bearer ${CLE}`);
    expect(b.appels[0]!.body).toEqual({
      command_id: b.appels[0]!.body['command_id'], riderId: 'rider-awa', nextOwner: { kind: 'return_to_hub_task', ref: 'pkg-f' },
    });
    expect(String(b.appels[0]!.body['command_id'])).toMatch(UUID_V4);
    expect(Object.keys(b.finsAutorisees()), 'ASK THE BOOK: allowed for that rider').toEqual(['rider-awa']);
    await attendre(s, () => b.lectures() > lectures && s.shows(`${EN_ATTENTE} · ${BASE}`), 'the board read again');
    expect(s.canPress(LEVIER), 'allowed once: the lever leaves').toBe(false);
    expect(s.canPress('Retirer ce coursier'), 'the desk is still usable').toBe(true);
    s.unmount();
  }, 20_000);

  it('another rider takes it: nobody named is said here and nothing is sent; the rider he names rides on the wire', async () => {
    const b = brancher();
    const s = await ouvrir();
    await s.press(LEVIER);
    await s.press(AUTRE);
    expect(s.shows(MANQUANT)).toBe(true);
    expect(b.appels, 'a hand-over to nobody is never sent').toEqual([]);
    await s.type('rider-issa', QUI);
    await s.press(AUTRE);
    await attendre(s, () => s.shows(FAIT), 'Séra\'s answer said');
    expect(b.appels.map((a) => a.body['nextOwner'])).toEqual([{ kind: 'reassignment', ref: 'rider-issa' }]);
    expect(b.finsAutorisees()['rider-awa']?.['nextOwner'], 'ASK THE BOOK').toEqual({ kind: 'reassignment', ref: 'rider-issa' });
    s.unmount();
  }, 20_000);

  it('Séra\'s refusals are said in their words; the question stays open and the retry is the same act', async () => {
    const b = brancher();
    const s = await ouvrir();
    b.refuser('fin', 409, 'rider_not_carrying');
    await s.press(LEVIER);
    await s.press(BASE);
    await attendre(s, () => s.shows(PAS_DE_COLIS), 'the refusal said');
    expect(s.canPress(BASE), 'the way to try again').toBe(true);

    b.refuser('fin', 503, 'custody_unverifiable');
    await s.press(BASE);
    await attendre(s, () => s.shows(GARDE), 'the custody refusal said');
    expect(b.finsAutorisees(), 'ASK THE BOOK: nothing allowed yet').toEqual({});

    await s.press(BASE);
    await attendre(s, () => s.shows(FAIT), 'the retry landing');
    const ids = b.appels.map((a) => a.body['command_id']);
    expect(ids, 'three presses, ONE act').toEqual([ids[0], ids[0], ids[0]]);
    expect(Object.keys(b.finsAutorisees()), 'ASK THE BOOK').toEqual(['rider-awa']);
    s.unmount();
  }, 20_000);
});
