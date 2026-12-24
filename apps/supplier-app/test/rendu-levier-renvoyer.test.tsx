import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { livreLeviers, rider, type LivreLeviers } from './leviers-sera-double';

/**
 * ═══ RENDU-RÉEL — « Renvoyer au vendeur » on the founder's riders desk ═══
 *
 * A course waiting for its next passage, or already on it, can instead go
 * back to the seller. One press asks him (« Renvoyer ce colis au vendeur ? »)
 * and says what it means for the money (no fee for the buyer); « Annuler »
 * sends nothing; « Oui, renvoyer » calls Séra's door with his Séra key, and
 * Séra's answer is said before the board is read again. A refusal is said in
 * its words, and a retry is the same act (one command id).
 *
 * The real desk is mounted and pressed; only `fetch` and the browser storage
 * are doubled, and every Séra answer is one of its recorded forms (canon
 * 3.39.0), judged by the harness. Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const MINUTE = 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RENVOYER = 'Renvoyer au vendeur';
const QUESTION = 'Renvoyer ce colis au vendeur ?';
const ARGENT = 'Le colis retourne au vendeur. Aucun frais pour la cliente. Le coursier le voit sur son téléphone.';
const OUI = 'Oui, renvoyer';
const ANNULER = 'Annuler';
const FAIT = 'Retour décidé. Le coursier ramène le colis au vendeur.';
const DEJA = 'Le colis est déjà en route vers le vendeur. Relisez le tableau.';
const GARDE_MUETTE = "Le service de garde n'a pas répondu. Réessayez.";
const NON_ACCEPTEE = "Le coursier n'a pas encore accepté la course.";
const REFUSE = 'Séra a refusé ce retour. Relisez le tableau.';

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const AT = iso(-60 * MINUTE);

function brancher(retourSeul = false): LivreLeviers {
  const livre = livreLeviers({
    cle: CLE,
    at: AT,
    riders: [rider('rider-awa', 'Awa', AT)],
    aPasser: [{
      assignmentId: 'asg-a', orderId: 'ord-a', riderId: 'rider-awa', taskId: 'task-a', reasonCode: 'unusable_location', recordedAt: iso(-30 * MINUTE),
      ...(retourSeul ? { retourSeul: true } : {}),
    }],
    enDeuxieme: [
      { assignmentId: 'asg-b', orderId: 'ord-b', riderId: 'rider-awa', taskId: 'task-b-p2', passage: 2, window: { start: iso(2 * 60 * MINUTE), end: iso(4 * 60 * MINUTE) } },
    ],
  });
  wire(livre.routes);
  return livre;
}

async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<SZoneCoursiers />);
  await attendre(s, () => s.shows('2e passage fixé · colis avec Awa'), 'both lists on the desk');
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

describe('« Renvoyer au vendeur » on the riders desk', () => {
  it('offered on both lists; asked first with what it means for the money, « Annuler » sends nothing; « Oui, renvoyer » decides the way home in Séra\'s book with his key, the answer is said and the board read again', async () => {
    const b = brancher();
    const s = await ouvrir();
    expect(s.shows('Lieu introuvable · colis avec Awa')).toBe(true);
    expect(s.texts().filter((t) => t === RENVOYER), 'one lever per course, on both lists').toHaveLength(2);

    await s.press(RENVOYER, 0);
    expect(s.shows(QUESTION), 'he is asked first').toBe(true);
    expect(s.shows(ARGENT), 'and told what it means for the money').toBe(true);
    expect(b.appels, 'nothing is sent at the first press').toEqual([]);
    await s.press(ANNULER);
    expect(s.shows(QUESTION), 'the question leaves').toBe(false);
    expect(b.appels, '« Annuler » sends nothing').toEqual([]);

    const lectures = b.lectures();
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT), 'Séra\'s answer said');
    expect(b.appels).toHaveLength(1);
    expect(b.appels[0]!.auth, 'his Séra key').toBe(`Bearer ${CLE}`);
    expect(b.appels[0]!.body).toEqual({ command_id: b.appels[0]!.body['command_id'], orderId: 'ord-a' });
    expect(String(b.appels[0]!.body['command_id'])).toMatch(UUID_V4);
    expect(b.renvoyes(), 'ASK THE BOOK: its way home decided').toEqual(['ord-a']);
    await attendre(s, () => b.lectures() > lectures && !s.shows('Lieu introuvable · colis avec Awa'), 'the board read again');

    // The course on its second passage goes home the same way.
    await s.press(RENVOYER);
    await s.press(OUI);
    await attendre(s, () => b.renvoyes().length === 2, 'the second course sent home');
    expect(b.appels[1]!.body['orderId']).toBe('ord-b');
    expect(b.renvoyes(), 'ASK THE BOOK').toEqual(['ord-a', 'ord-b']);
    s.unmount();
  }, 20_000);

  it('Séra\'s refusals are said in their words; the desk stays usable and the retry is the same act', async () => {
    const b = brancher();
    const s = await ouvrir();
    b.refuser('renvoyer', 409, 'retour_deja_ouvert');
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(DEJA), 'the refusal said');
    expect(b.renvoyes(), 'ASK THE BOOK: nothing decided').toEqual([]);
    expect(s.canPress(RENVOYER), 'the way to try again').toBe(true);

    b.refuser('renvoyer', 503, 'custody_unreachable');
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(GARDE_MUETTE), 'the custody outage said');
    expect(b.renvoyes()).toEqual([]);

    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT), 'the retry landing');
    const ids = b.appels.map((a) => a.body['command_id']);
    expect(ids, 'three presses on one course, ONE act').toEqual([ids[0], ids[0], ids[0]]);
    expect(b.renvoyes(), 'ASK THE BOOK').toEqual(['ord-a']);
    s.unmount();
  }, 20_000);

  it('Séra\'s two custody answers — 409 custody_refused, 503 custody_non_relie — are said in the desk\'s words, nothing is decided, and the retry is the same act', async () => {
    const b = brancher();
    const s = await ouvrir();
    b.refuser('renvoyer', 409, 'custody_refused', 'refused');
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(REFUSE), 'the custody refusal said');
    expect(b.renvoyes(), 'ASK THE BOOK: nothing decided').toEqual([]);
    expect(s.canPress(RENVOYER), 'the way to try again').toBe(true);

    b.refuser('renvoyer', 503, 'custody_non_relie');
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(GARDE_MUETTE), 'custody not linked, said');
    expect(s.shows(REFUSE), 'the earlier refusal is replaced, not stacked').toBe(false);
    expect(b.renvoyes()).toEqual([]);

    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT), 'the retry landing');
    const ids = b.appels.map((a) => a.body['command_id']);
    expect(ids, 'three presses on one course, ONE act').toEqual([ids[0], ids[0], ids[0]]);
    expect(b.renvoyes(), 'ASK THE BOOK').toEqual(['ord-a']);
    s.unmount();
  }, 20_000);

  it('a course offered but not yet accepted: after « oui », Séra\'s word is said, the button comes back, and the book is unchanged', async () => {
    const b = brancher();
    b.refuser('renvoyer', 409, 'course_non_acceptee');
    const s = await ouvrir();
    await s.press(RENVOYER, 0);
    expect(s.shows(QUESTION), 'he is asked first').toBe(true);
    await s.press(OUI);
    await attendre(s, () => s.shows(NON_ACCEPTEE), 'the refusal said');
    expect(b.appels, 'Séra was asked once').toHaveLength(1);
    expect(b.renvoyes(), 'ASK THE BOOK: no way home decided').toEqual([]);
    expect(b.aPasser().map((a) => a.orderId), 'ASK THE BOOK: still waiting').toEqual(['ord-a']);
    expect(b.enDeuxieme().map((d) => d.orderId), 'ASK THE BOOK: still on its passage').toEqual(['ord-b']);
    expect(s.canPress(RENVOYER), 'the way to try again').toBe(true);

    // The other row has the same button, so only the book can say whose came back.
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT), 'the retry landing');
    expect(b.appels[1]!.body['orderId'], 'the refused course got its button back').toBe('ord-a');
    expect(b.renvoyes(), 'ASK THE BOOK').toEqual(['ord-a']);
    s.unmount();
  }, 20_000);

  it('a course part of whose package already rides home offers only the way home, and says why', async () => {
    const b = brancher(true);
    const s = await ouvrir();
    expect(s.shows('Une partie du colis rentre déjà chez le vendeur. Renvoyez aussi le reste.')).toBe(true);
    expect(s.canPress('Fixer le passage'), 'no window to fix').toBe(false);
    await s.press(RENVOYER, 0);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT), 'Séra\'s answer said');
    expect(b.renvoyes(), 'ASK THE BOOK').toEqual(['ord-a']);
    s.unmount();
  }, 20_000);
});
