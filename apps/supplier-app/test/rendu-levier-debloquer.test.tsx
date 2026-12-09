import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { quandOuaga } from '../src/sos/view';
import { livreLeviers, rider, type Bloque, type LivreLeviers } from './leviers-sera-double';

/**
 * ═══ RENDU-RÉEL — « Débloquer le code » on the founder's riders desk ═══
 *
 * After five refused tries Séra locks a code: the buyer's code at the door,
 * the pickup check at the stall, or the return handover at the seller's. The
 * founder's riders desk lists each one under « Codes bloqués »: what is
 * locked, which order, which rider, since when on the Ouagadougou clock, and
 * whom to call first. One press asks him (« Débloquer ce code ? »), « Annuler »
 * sends nothing, « Oui, débloquer » calls Séra's door with his Séra key — the
 * lock named on the wire for the stall and the return, never for the buyer's
 * code — and Séra's answer is said before the board is read again. A refusal
 * is said with what to do, and a retry is the same act (one command id).
 *
 * The real desk is mounted and pressed; only `fetch` and the browser storage
 * are doubled, and every Séra answer is one of its recorded forms (canon
 * 3.39.0), judged by the harness. Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const MINUTE = 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TITRE = 'Codes bloqués';
const LEVIER_CLIENTE = 'Débloquer le code';
const QUESTION_CLIENTE = 'Débloquer ce code ?';
const AIDE = 'Le coursier aura de nouveau cinq essais.';
const OUI = 'Oui, débloquer';
const ANNULER = 'Annuler';
const FAIT_CLIENTE = 'Code débloqué. Le coursier peut retaper le code.';
const REFUS_CLIENTE = "Le code n'a pas pu être débloqué.";
const REFUS_AIDE = 'Relisez le tableau, puis réessayez.';
const RELIRE = 'Relire';

const KINDS = [
  {
    verrou: 'pickup_check' as const,
    genre: 'Vérification au ramassage',
    intro: "Cinq essais ont été refusés au ramassage. Le coursier n'a pas pris le colis : le vendeur le garde.",
    avant: 'Appelez le vendeur et le coursier avant de débloquer.',
    levier: 'Débloquer la vérification',
    question: 'Débloquer cette vérification ?',
    fait: "Vérification débloquée. Le coursier peut l'envoyer encore.",
    refus: "La vérification n'a pas pu être débloquée.",
  },
  {
    verrou: 'return_handover' as const,
    genre: 'Retour chez le vendeur',
    intro: 'Cinq essais ont été refusés au retour. Le coursier garde le colis.',
    avant: 'Appelez le vendeur et le coursier avant de débloquer.',
    levier: 'Débloquer la remise',
    question: 'Débloquer cette remise ?',
    fait: 'Remise débloquée. Le coursier peut échanger encore les deux codes.',
    refus: "La remise n'a pas pu être débloquée.",
  },
];

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const AT = iso(-60 * MINUTE);

function brancher(bloques: readonly Bloque[]): LivreLeviers {
  const livre = livreLeviers({ cle: CLE, at: AT, riders: [rider('rider-awa', 'Awa', AT)], bloques });
  wire(livre.routes);
  return livre;
}

async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<SZoneCoursiers />);
  await attendre(s, () => s.shows(TITRE), 'the locked codes on the desk');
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

describe('« Débloquer le code » on the riders desk', () => {
  it('the buyer\'s code: what is locked and since when; asked first, « Annuler » sends nothing; « Oui, débloquer » unlocks it in Séra\'s book with his key, the answer is said and the board read again', async () => {
    const depuis = iso(-12 * MINUTE);
    const b = brancher([
      { assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis },
      { assignmentId: 'asg-r', riderId: 'rider-awa', orderIds: ['ord-r'], depuis, verrou: 'pickup_check' },
    ]);
    const s = await ouvrir();
    await attendre(s, () => s.canPress(LEVIER_CLIENTE), 'the unlock lever');
    // The desk reads the board when it opens, then waits: no read runs on its own.
    const auRepos = b.lectures();
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await s.settle();
    expect(b.lectures(), 'no board read without a reason').toBe(auRepos);
    expect(s.shows('Code de la cliente')).toBe(true);
    expect(s.shows("Cinq mauvais codes ont été tapés. Rien n'a été remis : le coursier garde le colis.")).toBe(true);
    expect(s.shows('Appelez la cliente et le coursier avant de débloquer.')).toBe(true);
    expect(s.shows('ord-c'), 'which order').toBe(true);
    expect(s.shows(`Bloqué depuis ${quandOuaga(depuis, new Date())}, heure de Ouagadougou.`), 'since when, on the Ouagadougou clock').toBe(true);

    await s.press(LEVIER_CLIENTE);
    expect(s.shows(QUESTION_CLIENTE), 'he is asked first').toBe(true);
    expect(s.shows(AIDE)).toBe(true);
    expect(b.appels, 'nothing is sent at the first press').toEqual([]);
    await s.press(ANNULER);
    expect(s.shows(QUESTION_CLIENTE), 'the question leaves').toBe(false);
    expect(b.appels, '« Annuler » sends nothing').toEqual([]);

    const lectures = b.lectures();
    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT_CLIENTE), 'Séra\'s answer said');
    expect(b.appels).toHaveLength(1);
    expect(b.appels[0]!.auth, 'his Séra key').toBe(`Bearer ${CLE}`);
    expect(Object.keys(b.appels[0]!.body).sort(), 'the buyer\'s code names no lock').toEqual(['command_id', 'orderId']);
    expect(b.appels[0]!.body['orderId']).toBe('ord-c');
    expect(String(b.appels[0]!.body['command_id'])).toMatch(UUID_V4);
    expect(b.bloques().map((x) => x.assignmentId), 'ASK THE BOOK: the buyer\'s code is unlocked, the other lock stays').toEqual(['asg-r']);
    await attendre(s, () => b.lectures() > lectures && !s.canPress(LEVIER_CLIENTE), 'the board read again');
    expect(s.canPress('Débloquer la vérification'), 'the desk is still usable').toBe(true);
    s.unmount();
  }, 20_000);

  KINDS.forEach((k) => {
    it(`${k.verrou}: its own words, its own refusal, and the lock is named on the wire`, async () => {
      const depuis = iso(-20 * MINUTE);
      const b = brancher([{ assignmentId: `asg-${k.verrou}`, riderId: 'rider-awa', orderIds: ['ord-v'], depuis, verrou: k.verrou }]);
      b.refuser('debloquer', 503, 'custody_unreachable');
      const s = await ouvrir();
      await attendre(s, () => s.canPress(k.levier), 'the unlock lever');
      expect(s.shows(k.genre)).toBe(true);
      expect(s.shows(k.intro)).toBe(true);
      expect(s.shows(k.avant)).toBe(true);
      await s.press(k.levier);
      expect(s.shows(k.question)).toBe(true);
      await s.press(OUI);
      await attendre(s, () => s.shows(k.refus), 'its own refusal said');
      expect(s.shows(REFUS_AIDE)).toBe(true);
      await s.press(k.levier);
      await s.press(OUI);
      await attendre(s, () => s.shows(k.fait), 'Séra\'s answer said');
      expect(b.appels.map((a) => ({ orderId: a.body['orderId'], lock: a.body['lock'] }))).toEqual([
        { orderId: 'ord-v', lock: k.verrou },
        { orderId: 'ord-v', lock: k.verrou },
      ]);
      expect(b.bloques(), 'ASK THE BOOK: unlocked').toEqual([]);
      s.unmount();
    }, 20_000);
  });

  it('a refusal is said with what to do; the desk stays usable and the retry is the same act', async () => {
    const b = brancher([{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: iso(-5 * MINUTE) }]);
    b.refuser('debloquer', 409, 'no_active_course');
    const s = await ouvrir();
    await attendre(s, () => s.canPress(LEVIER_CLIENTE), 'the unlock lever');
    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(REFUS_CLIENTE), 'the refusal said');
    expect(s.shows(REFUS_AIDE), 'and what to do').toBe(true);
    expect(s.shows(FAIT_CLIENTE)).toBe(false);
    expect(b.bloques(), 'ASK THE BOOK: still locked').toHaveLength(1);
    expect(s.canPress(LEVIER_CLIENTE), 'the way to try again').toBe(true);
    expect(s.canPress(RELIRE), 'and to read the board again').toBe(true);

    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT_CLIENTE), 'the retry landing');
    expect(b.appels.map((a) => a.body['command_id']), 'two presses, ONE act').toEqual([b.appels[0]!.body['command_id'], b.appels[0]!.body['command_id']]);
    expect(b.bloques(), 'ASK THE BOOK: unlocked').toEqual([]);
    s.unmount();
  }, 20_000);

  it('Séra\'s two custody answers — 409 custody_refused, 503 custody_non_relie — each read the lock\'s one sentence with what to do; nothing is unlocked, and the retry is the same act', async () => {
    const b = brancher([{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: iso(-5 * MINUTE) }]);
    b.refuser('debloquer', 409, 'custody_refused', 'refused');
    const s = await ouvrir();
    await attendre(s, () => s.canPress(LEVIER_CLIENTE), 'the unlock lever');
    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(REFUS_CLIENTE), 'the custody refusal said');
    expect(s.shows(REFUS_AIDE), 'and what to do').toBe(true);
    expect(b.bloques(), 'ASK THE BOOK: still locked').toHaveLength(1);
    expect(s.canPress(LEVIER_CLIENTE), 'the way to try again').toBe(true);

    b.refuser('debloquer', 503, 'custody_non_relie');
    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => b.appels.length === 2 && s.shows(REFUS_CLIENTE) && s.canPress(LEVIER_CLIENTE), 'custody not linked, said');
    expect(s.shows(REFUS_AIDE)).toBe(true);
    expect(s.shows(FAIT_CLIENTE)).toBe(false);
    expect(b.bloques(), 'ASK THE BOOK: still locked').toHaveLength(1);

    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT_CLIENTE), 'the retry landing');
    const ids = b.appels.map((a) => a.body['command_id']);
    expect(ids, 'three presses, ONE act').toEqual([ids[0], ids[0], ids[0]]);
    expect(b.bloques(), 'ASK THE BOOK: unlocked').toEqual([]);
    s.unmount();
  }, 20_000);

  it('a key Séra refuses sends him back to the key door, and the key leaves this device', async () => {
    const b = brancher([{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: iso(-5 * MINUTE) }]);
    const cles = storage({ 'boutik.coursiers.cle': CLE });
    b.refuser('debloquer', 401, 'unauthorized');
    const s = await ouvrir();
    await attendre(s, () => s.canPress(LEVIER_CLIENTE), 'the unlock lever');
    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.canPress('Ouvrir'), 'the key door');
    expect(s.shows('Votre clé Séra')).toBe(true);
    expect(cles.has('boutik.coursiers.cle'), 'the refused key is cleared').toBe(false);
    expect(b.bloques(), 'ASK THE BOOK: still locked').toHaveLength(1);
    s.unmount();
  }, 20_000);

  it('a « Relire » read that answers after the unlock\'s own read never puts the lock back nor takes « débloqué » away', async () => {
    const b = brancher([{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: iso(-5 * MINUTE) }]);
    // Once armed, the next board read is held: computed when asked (the lock still on it), given when let go.
    const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
    let armee = false;
    let tenues = 0;
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => {
      lacher = r;
    });
    (globalThis as { fetch: unknown }).fetch = async (i: string, n?: RequestInit) => {
      const reponse = inner(i, n);
      if (armee && tenues === 0 && new URL(i, 'http://x').pathname === '/ops/board') {
        tenues += 1;
        await tenue;
      }
      return reponse;
    };
    const s = await ouvrir();
    await attendre(s, () => s.canPress(LEVIER_CLIENTE), 'the unlock lever');
    const lectures = b.lectures();
    armee = true;
    await s.press(RELIRE, 0);
    expect(b.lectures(), 'read A left and waits').toBe(lectures + 1);

    await s.press(LEVIER_CLIENTE);
    await s.press(OUI);
    await attendre(s, () => s.shows(FAIT_CLIENTE), 'Séra\'s answer said');
    expect(b.bloques(), 'ASK THE BOOK: unlocked').toEqual([]);
    await attendre(s, () => b.lectures() === lectures + 2 && !s.canPress(LEVIER_CLIENTE), 'read B answered first');

    lacher();
    await s.settle();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    await s.settle();
    expect(s.canPress(LEVIER_CLIENTE), `the older read put the cleared lock back. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(FAIT_CLIENTE), 'the older read took « débloqué » away').toBe(true);
    s.unmount();
  }, 20_000);
});
