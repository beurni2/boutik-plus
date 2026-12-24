import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen, type Wire } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { quandOuaga } from '../src/sos/view';
import { livreLeviers, rider, type LivreLeviers } from './leviers-sera-double';

/**
 * ═══ RENDU-RÉEL — « Fixer le passage » on the founder's riders desk ═══
 *
 * The buyer was absent or the place could not be found: the rider keeps the
 * parcel and Séra lists the course under « Prochain passage à fixer », with
 * why and since when on the Ouagadougou clock. The founder types a day and
 * two hours — Ouagadougou hours, whatever clock his phone is set to — and
 * « Fixer le passage » sends that window to Séra's door with his Séra key.
 * A day or an hour missing, or an end before the start, is said on the spot
 * and nothing is sent. Séra's answer is said with the window, then the board
 * read again shows the course on its second passage. A refusal is said in
 * its words, and a retry of the same window is the same act.
 *
 * The real desk is mounted and pressed; only `fetch` and the browser storage
 * are doubled, and every Séra answer is one of its recorded forms (canon
 * 3.39.0), judged by the harness. Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const MINUTE = 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TITRE = 'Prochain passage à fixer';
const INTRO = "La cliente était absente ou le lieu introuvable. Le coursier garde le colis. Fixez le prochain passage : il s'affiche sur son téléphone.";
const HEURES = 'Heures de Ouagadougou.';
const FIXER = 'Fixer le passage';
const FAIT_AIDE = 'Le coursier le voit sur son téléphone.';
const INCOMPLET = 'Choisissez le jour et les deux heures.';
const FIN_AVANT = "L'heure de fin doit venir après le début.";
const PAS_RECU = "Séra n'a pas encore reçu l'absence. Relisez dans un instant.";
const NON_ACCEPTEE = "Le coursier n'a pas encore accepté la course.";
const INJOIGNABLE = "Séra n'a pas répondu. Réessayez.";

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const AT = iso(-60 * MINUTE);
const deux = (n: number): string => String(n).padStart(2, '0');

/** Tomorrow on the Ouagadougou clock, as he types it and as the desk says it. */
function demain(): { saisie: string; start: string; end: string } {
  const d = new Date(Date.now() + 24 * 60 * MINUTE);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const j = d.getUTCDate();
  return {
    saisie: `${deux(j)}/${deux(m + 1)}`,
    start: new Date(Date.UTC(y, m, j, 10, 0)).toISOString(),
    end: new Date(Date.UTC(y, m, j, 12, 0)).toISOString(),
  };
}

/** The book, and the harness's own log of every call the desk made — a lost call included. */
function brancher(recordedAt: string): LivreLeviers & { readonly fils: Wire } {
  const livre = livreLeviers({
    cle: CLE,
    at: AT,
    riders: [rider('rider-awa', 'Awa', AT)],
    aPasser: [{ assignmentId: 'asg-a', orderId: 'ord-a', riderId: 'rider-awa', taskId: 'task-a', reasonCode: 'honest_absence', recordedAt }],
  });
  return { ...livre, fils: wire(livre.routes) };
}

async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<SZoneCoursiers />);
  await attendre(s, () => s.canPress(FIXER), 'the passage form on the desk');
  return s;
}

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

async function saisir(s: Screen, jour: string, debut: string, fin: string): Promise<void> {
  await s.type(jour, 'Jour');
  await s.type(debut, 'De');
  await s.type(fin, 'À');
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

describe('« Fixer le passage » on the riders desk', () => {
  it('why and since when; the window he types goes to Séra in Ouagadougou time with his key; the answer is said with the window, and the board then shows the second passage', async () => {
    const recordedAt = iso(-30 * MINUTE);
    const b = brancher(recordedAt);
    const s = await ouvrir();
    expect(s.shows(TITRE)).toBe(true);
    expect(s.shows(INTRO)).toBe(true);
    expect(s.shows('ord-a'), 'which order').toBe(true);
    expect(s.shows('Cliente absente · colis avec Awa'), 'why, and who holds the parcel').toBe(true);
    expect(s.shows(`Depuis ${quandOuaga(recordedAt, new Date())}, heure de Ouagadougou.`), 'since when, on the Ouagadougou clock').toBe(true);
    expect(s.shows(HEURES), 'the hours are Ouagadougou hours').toBe(true);

    const d = demain();
    await saisir(s, d.saisie, '10:00', '12:00');
    const lectures = b.lectures();
    await s.press(FIXER);
    const [jj, mm] = d.saisie.split('/');
    await attendre(s, () => s.shows(`C'est fixé pour le ${jj}/${mm}, de 10 h 00 à 12 h 00, heure de Ouagadougou.`), 'Séra\'s answer said with the window');
    expect(s.shows(FAIT_AIDE)).toBe(true);
    expect(b.appels).toHaveLength(1);
    expect(b.appels[0]!.auth, 'his Séra key').toBe(`Bearer ${CLE}`);
    expect(b.appels[0]!.body).toEqual({ command_id: b.appels[0]!.body['command_id'], orderId: 'ord-a', fenetre: { start: d.start, end: d.end } });
    expect(String(b.appels[0]!.body['command_id'])).toMatch(UUID_V4);
    expect(b.enDeuxieme().map((x) => ({ orderId: x.orderId, window: x.window })), 'ASK THE BOOK: the second passage, with his window').toEqual([
      { orderId: 'ord-a', window: { start: d.start, end: d.end } },
    ]);
    await attendre(s, () => b.lectures() > lectures && s.shows('2e passage fixé · colis avec Awa'), 'the board read again');
    expect(s.canPress(FIXER), 'nothing left to fix').toBe(false);
    expect(s.canPress('Renvoyer au vendeur'), 'the desk is still usable').toBe(true);
    s.unmount();
  }, 20_000);

  it('a day or an hour missing, or an end before the start, is said here and nothing is sent', async () => {
    const b = brancher(iso(-30 * MINUTE));
    const s = await ouvrir();
    await s.press(FIXER);
    expect(s.shows(INCOMPLET)).toBe(true);
    const d = demain();
    await saisir(s, d.saisie, '12:00', '10:00');
    await s.press(FIXER);
    expect(s.shows(FIN_AVANT)).toBe(true);
    expect(b.appels, 'nothing was sent').toEqual([]);
    expect(b.aPasser(), 'ASK THE BOOK: still waiting').toHaveLength(1);
    expect(s.canPress(FIXER)).toBe(true);
    s.unmount();
  }, 20_000);

  it('Séra\'s refusal is said in its words; the desk stays usable and the same window again is the same act', async () => {
    const b = brancher(iso(-30 * MINUTE));
    b.refuser('reprogrammer', 409, 'order_not_rescheduled');
    const s = await ouvrir();
    const d = demain();
    await saisir(s, d.saisie, '10:00', '12:00');
    await s.press(FIXER);
    await attendre(s, () => s.shows(PAS_RECU), 'the refusal said');
    expect(b.aPasser(), 'ASK THE BOOK: still waiting').toHaveLength(1);
    expect(s.canPress(FIXER), 'the way to try again').toBe(true);

    await s.press(FIXER);
    await attendre(s, () => s.shows(FAIT_AIDE), 'the retry landing');
    expect(b.appels.map((a) => a.body['command_id']), 'two presses, ONE act').toEqual([b.appels[0]!.body['command_id'], b.appels[0]!.body['command_id']]);
    expect(b.enDeuxieme(), 'ASK THE BOOK: fixed').toHaveLength(1);
    s.unmount();
  }, 20_000);

  it('a course offered but not yet accepted: Séra\'s word is said, the button comes back, and the book is unchanged', async () => {
    const b = brancher(iso(-30 * MINUTE));
    b.refuser('reprogrammer', 409, 'course_non_acceptee');
    const s = await ouvrir();
    const d = demain();
    await saisir(s, d.saisie, '10:00', '12:00');
    await s.press(FIXER);
    await attendre(s, () => s.shows(NON_ACCEPTEE), 'the refusal said');
    expect(b.appels, 'Séra was asked once').toHaveLength(1);
    expect(b.aPasser().map((a) => a.orderId), 'ASK THE BOOK: still waiting').toEqual(['ord-a']);
    expect(b.enDeuxieme(), 'ASK THE BOOK: nothing fixed').toEqual([]);
    expect(s.canPress(FIXER), 'the way to try again').toBe(true);
    s.unmount();
  }, 20_000);

  it('a call that never gets an answer is said, nothing is written, and the same window again is the same act, landing once', async () => {
    const b = brancher(iso(-30 * MINUTE));
    b.couper('reprogrammer');
    const s = await ouvrir();
    const d = demain();
    await saisir(s, d.saisie, '10:00', '12:00');
    await s.press(FIXER);
    await attendre(s, () => s.shows(INJOIGNABLE), 'the lost call said');
    const perdus = b.fils.calls.filter((c) => c.path === '/ops/reprogrammer');
    expect(perdus, 'the desk did send it').toHaveLength(1);
    expect(b.appels, 'ASK THE BOOK: Séra never saw it').toEqual([]);
    expect(b.aPasser(), 'ASK THE BOOK: still waiting').toHaveLength(1);
    expect(b.enDeuxieme(), 'ASK THE BOOK: nothing fixed').toEqual([]);
    expect(s.canPress(FIXER), 'the way to try again').toBe(true);

    await s.press(FIXER);
    await attendre(s, () => s.shows(FAIT_AIDE), 'the retry landing');
    expect(b.appels, 'it lands once').toHaveLength(1);
    expect(b.appels[0]!.body['command_id'], 'the same window again is the same act').toBe(perdus[0]!.body?.['command_id']);
    expect(b.enDeuxieme().map((x) => ({ orderId: x.orderId, window: x.window })), 'ASK THE BOOK: one fix, with his window').toEqual([
      { orderId: 'ord-a', window: { start: d.start, end: d.end } },
    ]);
    s.unmount();
  }, 20_000);
});
