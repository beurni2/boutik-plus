import { describe, expect, it } from 'vitest';
import type { Screen } from './rendu';
import { pageCourse, pageCoursier } from './livraisons-nav';
import { retenir } from './retenir';
import { SERA, aFixer, attend, attendre, bloque, confiee, envoyes, fixee, laisser, ouvrirLivraisons as ouvrir, preparerBureau, uneMinute } from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — a question holds for what he was asked, never for what the minute brought ═══
 *
 * « Livraisons » reads Séra again each minute, under whatever he has open. A
 * question left on screen then changed its subject without a word: « Non,
 * reprendre la course », asked about Awa, took the course back from Issa, who
 * had been given it since; a question about one article retired a whole
 * package; an end of shift allowed for one parcel went out for two.
 *
 * The minute that changes what a question is about closes it and says so; one
 * that changes something else leaves it alone. Then he asks again, about what
 * is there, and gets where he was going. His own desk, left open
 * (`bureau-ouvert.tsx`); the doors' answers are judged against Séra's.
 * Bound: nothing here claims how anything LOOKS.
 */

const RETIRER = '/ops/order/retirer';
const REPRENDRE = '/ops/assignment/take-back';
const COURSE_CHANGEE = 'Cette course avait déjà changé. Voici le tableau à jour.';
const A_CHANGE = 'La page a changé pendant la question. Regardez à nouveau avant de confirmer.';
const COURSE_PARTIE = "Cette course n'est plus sur le tableau.";
const PRIS = 'Le coursier a-t-il déjà pris le colis chez le vendeur ?';
const ESSAI = "Retirer les courses d'essai";

preparerBureau();

describe('« Reprendre », asked about one rider', () => {
  /** Awa has the course, its buyer paid: Séra keeps it, and « Reprendre » is his way. */
  const demander = async () => {
    const o = await ouvrir((l) => { l.enAttente = []; l.confiees = [confiee('ord-7', 'rider-awa', 'asg-awa')]; l.payees.add('ord-7'); });
    await pageCourse(o.s, 'ord-7');
    await reprendre(o.s);
    return o;
  };
  const reprendre = async (s: Screen): Promise<void> => {
    await s.press('Retirer cette course');
    await s.press('Oui, retirer');
    await attendre(s, () => s.canPress('Reprendre'), 'Séra kept the course');
    await s.press('Reprendre');
    expect(s.shows(PRIS)).toBe(true);
  };

  ([['« Reprendre » again', (s: Screen) => s.press('Reprendre')], ['the whole road again', reprendre]] as const).forEach(([quoi, encore]) => {
    it(`the course went to Issa meanwhile: it is never taken back from Issa on that answer; asked again (${quoi}), it is`, async () => {
      const { livre, w, s } = await demander();
      expect(s.shows('Confiée à Awa')).toBe(true);
      livre.confiees = [confiee('ord-7', 'rider-issa', 'asg-issa')];
      await uneMinute(s);
      expect(s.shows('Confiée à Issa'), 'the page followed').toBe(true);
      expect(s.canPress('Non, reprendre la course'), 'the question about Awa').toBe(false);
      expect(s.shows(COURSE_CHANGEE)).toBe(true);
      expect(envoyes(w, REPRENDRE)).toHaveLength(0);
      await encore(s);
      expect(s.shows(COURSE_CHANGEE), 'said once: he has asked again').toBe(false);
      await s.press('Non, reprendre la course');
      await attendre(s, () => s.shows('Course reprise'), 'taken back');
      expect(envoyes(w, REPRENDRE).map((b) => b['assignmentId'])).toEqual(['asg-issa']);
      s.unmount();
    }, 20_000);
  });

  it('the rider left with the parcel meanwhile: the question closes, and the page is not left without an act', async () => {
    const { livre, w, s } = await demander();
    livre.partis.add('ord-7');
    await uneMinute(s);
    expect(s.shows(PRIS), 'he has it: nothing to ask').toBe(false);
    expect(s.shows(COURSE_CHANGEE)).toBe(true);
    expect(s.canPress('Retirer cette course')).toBe(true);
    await s.press('Retour');
    expect(s.canPress(ESSAI), 'no hidden question holds the list').toBe(true);
    expect(envoyes(w, REPRENDRE)).toHaveLength(0);
    s.unmount();
  }, 20_000);

  it('his yes is on its way: the minute that shows it done never says the course « avait déjà changé », and its end is said', async () => {
    const { livre, s } = await demander();
    const route = retenir({ auRetour: true, base: SERA });
    await s.press('Non, reprendre la course');
    await attendre(s, () => route.enRoute(REPRENDRE) === 1, 'Séra did it');
    await uneMinute(s);
    await route.relacher('/ops/board');
    await attendre(s, () => s.shows(COURSE_PARTIE), 'the minute brought the board');
    expect(livre.confiees).toHaveLength(0);
    expect(s.shows(COURSE_CHANGEE), 'it changed because of him').toBe(false);
    route.finir();
    await attendre(s, () => s.shows('Course reprise'), 'then its end');
    s.unmount();
  }, 20_000);

  it('his yes is on its way and the rider leaves with the parcel: nothing is said over it before Séra’s own answer', async () => {
    const { livre, s } = await demander();
    const route = retenir({ base: SERA });
    await s.press('Non, reprendre la course');
    await attendre(s, () => route.enRoute(REPRENDRE) === 1, 'sent');
    livre.partis.add('ord-7');
    await uneMinute(s);
    await route.relacher('/ops/board');
    await laisser(s);
    expect(s.shows('Reprise en cours…'), `where his act stands. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    route.finir();
    await attendre(s, () => s.shows('Le coursier a déjà pris le colis chez le vendeur'), 'Séra’s answer');
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('« Retirer cette course », asked about one course', () => {
  it('one article of a package that waits, given whole to a rider meanwhile: the package never leaves on that answer', async () => {
    const { livre, w, s } = await ouvrir((l) => { l.enAttente = [attend('ord-a', ['ord-a', 'ord-b'])]; });
    await pageCourse(s, 'ord-a');
    await s.press('Retirer cette course');
    expect(s.shows('Seul cet article est retiré.')).toBe(true);
    livre.enAttente = [];
    livre.confiees = [confiee('ord-a', 'rider-issa', 'asg-9')];
    livre.colis = { 'asg-9': ['ord-a', 'ord-b'] };
    await uneMinute(s);
    expect(s.canPress('Oui, retirer')).toBe(false);
    expect(s.shows(COURSE_CHANGEE)).toBe(true);
    expect(envoyes(w, RETIRER)).toHaveLength(0);
    await s.press('Retirer tout le colis');
    expect(s.shows(COURSE_CHANGEE), 'said once: he has asked again').toBe(false);
    expect(s.shows('ses 2 articles partent ensemble')).toBe(true);
    await s.press('Oui, retirer');
    await attendre(s, () => s.shows(COURSE_PARTIE), 'the whole package, on that second question');
    expect(envoyes(w, RETIRER).map((b) => b['colisEntier'])).toEqual([true]);
    s.unmount();
  }, 20_000);

  it('the course left the board meanwhile: the list says so, once', async () => {
    const { livre, w, s } = await ouvrir((l) => { l.enAttente = [attend('ord-1'), attend('ord-2')]; });
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    livre.enAttente = [attend('ord-2')];
    await uneMinute(s);
    expect(s.shows(COURSE_PARTIE)).toBe(true);
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    livre.enAttente = [attend('ord-1'), attend('ord-2')];
    await uneMinute(s);
    await s.press('ord-1');
    expect(s.canPress('Oui, retirer'), 'back on the board, it is not asked by itself').toBe(false);
    expect(envoyes(w, RETIRER)).toHaveLength(0);
    s.unmount();
  }, 20_000);

  it('only another course changed: the question stays, and his yes goes', async () => {
    const { livre, w, s } = await ouvrir((l) => { l.enAttente = [attend('ord-1'), attend('ord-2')]; });
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    livre.enAttente = [attend('ord-1')];
    livre.confiees = [confiee('ord-2', 'rider-issa', 'asg-2')];
    await uneMinute(s);
    expect(s.canPress('Oui, retirer')).toBe(true);
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    await s.press('Oui, retirer');
    await attendre(s, () => s.shows(COURSE_PARTIE), 'gone');
    expect(envoyes(w, RETIRER).map((b) => b['orderId'])).toEqual(['ord-1']);
    s.unmount();
  }, 20_000);
});

describe(`« ${ESSAI} », asked about the courses he saw`, () => {
  const demander = async (avant: Parameters<typeof ouvrir>[0]) => {
    const o = await ouvrir(avant);
    await o.s.press('Courses');
    await o.s.press(ESSAI);
    expect(o.s.canPress('Oui, tout retirer')).toBe(true);
    return o;
  };

  it('a course that came since is not in the question: neither counted in its words nor taken off by his yes', async () => {
    const { livre, w, s } = await demander((l) => { l.enAttente = [attend('ord-1')]; });
    livre.confiees = [confiee('ord-2', 'rider-issa', 'asg-2')];
    livre.enAttente = [attend('ord-1'), attend('ord-a', ['ord-a', 'ord-b'])];
    await uneMinute(s);
    expect(s.canPress('ord-2'), 'the list followed').toBe(true);
    expect(s.shows('Retirer les 1 courses du tableau ?')).toBe(true);
    expect(s.shows('Une de ces courses est déjà confiée à un coursier.'), 'said of a course the question does not name').toBe(false);
    expect(s.shows('Pour un colis qui attend')).toBe(false);
    await s.press('Oui, tout retirer');
    await attendre(s, () => s.shows('1 courses retirées.'), 'done');
    expect(envoyes(w, RETIRER).map((b) => b['orderId'])).toEqual(['ord-1']);
    s.unmount();
  }, 20_000);

  it('one of them was given to a rider, with its whole package: the question closes and says why; asked again, it tells him', async () => {
    const { livre, w, s } = await demander((l) => { l.enAttente = [attend('ord-1'), attend('ord-a', ['ord-a', 'ord-b'])]; });
    livre.enAttente = [attend('ord-1')];
    livre.confiees = [confiee('ord-a', 'rider-awa', 'asg-a')];
    livre.colis = { 'asg-a': ['ord-a', 'ord-b'] };
    await uneMinute(s);
    expect(s.canPress('Oui, tout retirer')).toBe(false);
    expect(s.shows(A_CHANGE)).toBe(true);
    expect(envoyes(w, RETIRER)).toHaveLength(0);
    await s.press(ESSAI);
    expect(s.shows(A_CHANGE), 'said once: he has asked again').toBe(false);
    expect(s.shows('Une de ces courses est déjà confiée à un coursier.')).toBe(true);
    await s.press('Oui, tout retirer');
    await attendre(s, () => s.shows('Aucune course sur le tableau.'), 'done');
    expect(envoyes(w, RETIRER).map((b) => [b['orderId'], b['colisEntier'] === true])).toEqual([['ord-1', false], ['ord-a', true]]);
    s.unmount();
  }, 20_000);

  it('that the page has changed is said until he looks at a course: back on the list, it is over', async () => {
    const { livre, s } = await demander((l) => { l.enAttente = [attend('ord-1'), attend('ord-2')]; });
    livre.enAttente = [attend('ord-1')];
    await uneMinute(s);
    expect(s.shows(A_CHANGE)).toBe(true);
    await s.press('ord-1');
    await s.press('Retour');
    expect(s.shows(A_CHANGE)).toBe(false);
    expect(s.canPress(ESSAI)).toBe(true);
    s.unmount();
  }, 20_000);

  it('they left the board: the question never comes back over courses it did not name', async () => {
    const { livre, w, s } = await demander((l) => { l.enAttente = [attend('ord-1')]; });
    livre.enAttente = [];
    await uneMinute(s);
    expect(s.canPress('Oui, tout retirer')).toBe(false);
    livre.enAttente = [attend('ord-2')];
    await uneMinute(s);
    expect(s.canPress('ord-2')).toBe(true);
    expect(s.canPress('Oui, tout retirer')).toBe(false);
    expect(envoyes(w, RETIRER)).toHaveLength(0);
    s.unmount();
  }, 20_000);
});

describe('the rescue acts', () => {
  const FIN = 'Autoriser la fin de service avec le colis';
  const BASE = 'Le colis revient à la base Séra';

  it('an end of shift asked over one parcel never goes out for two; asked again, it names both', async () => {
    const { livre, w, s } = await ouvrir((l) => { l.tient = { 'rider-awa': ['pkg-7'] }; });
    await pageCoursier(s, 'Awa');
    await s.press(FIN);
    expect(s.shows("Colis qu'il garde : pkg-7")).toBe(true);
    livre.tient = { 'rider-awa': ['pkg-7', 'pkg-8'] };
    await uneMinute(s);
    expect(s.canPress(BASE)).toBe(false);
    expect(s.shows(A_CHANGE)).toBe(true);
    expect(envoyes(w, '/ops/shift/exception')).toHaveLength(0);
    await s.press(FIN);
    expect(s.shows(A_CHANGE), 'said once: he has asked again').toBe(false);
    expect(s.shows("Colis qu'il garde : pkg-7 · pkg-8")).toBe(true);
    await s.press(BASE);
    await attendre(s, () => s.shows('Fin de service autorisée.'), 'allowed');
    expect(envoyes(w, '/ops/shift/exception').map((b) => b['nextOwner'])).toEqual([{ kind: 'return_to_hub_task', ref: 'pkg-7,pkg-8' }]);
    s.unmount();
  }, 20_000);

  it('« Renvoyer au vendeur », asked while the passage was to fix: once it is fixed, that question is over', async () => {
    const { livre, w, s } = await ouvrir((l) => { l.aFixer = [aFixer('ord-9')]; });
    await s.press('Renvoyer au vendeur');
    expect(s.canPress('Oui, renvoyer')).toBe(true);
    livre.aFixer = [];
    livre.fixees = [fixee('ord-9')];
    await uneMinute(s);
    expect(s.shows('2e passage fixé'), 'fixed from another screen').toBe(true);
    expect(s.canPress('Oui, renvoyer')).toBe(false);
    expect(s.shows(A_CHANGE)).toBe(true);
    expect(envoyes(w, '/ops/retour/decider')).toHaveLength(0);
    await s.press('Renvoyer au vendeur');
    expect(s.canPress('Oui, renvoyer'), 'asked again').toBe(true);
    s.unmount();
  }, 20_000);

  it('« Débloquer ce code ? » is about that lock: one unlocked, then locked again, is asked again', async () => {
    const { livre, w, s } = await ouvrir(() => {});
    await s.press('Débloquer le code');
    expect(s.canPress('Oui, débloquer')).toBe(true);
    await uneMinute(s);
    expect(s.canPress('Oui, débloquer'), 'nothing changed: the question stays').toBe(true);
    livre.bloques = [];
    await uneMinute(s);
    expect(s.shows('Aucun code bloqué.')).toBe(true);
    livre.bloques = [bloque('ord-b', '2026-12-25T09:20:00.000Z')];
    await uneMinute(s);
    expect(s.canPress('Débloquer le code')).toBe(true);
    expect(s.canPress('Oui, débloquer'), 'nothing armed waits for a new lock').toBe(false);
    expect(s.shows(A_CHANGE), 'nothing is said of a question about another lock').toBe(false);
    expect(envoyes(w, '/ops/remise/debloquer')).toHaveLength(0);
    s.unmount();
  }, 20_000);

  it('his yes is on its way: the board that shows it done does not call his question changed', async () => {
    const { s } = await ouvrir((l) => { l.tient = { 'rider-awa': ['pkg-7'] }; });
    await pageCoursier(s, 'Awa');
    await s.press(FIN);
    const route = retenir({ auRetour: true, base: SERA });
    await s.press(BASE);
    await attendre(s, () => route.enRoute('/ops/shift/exception') === 1, 'Séra did it');
    await uneMinute(s);
    await route.relacher('/ops/board');
    await laisser(s);
    expect(s.shows(A_CHANGE)).toBe(false);
    route.finir();
    await attendre(s, () => s.shows('Fin de service autorisée.'), 'then its end');
    s.unmount();
  }, 20_000);
});

it('« Retirer son code ? », asked about one code, never takes away a newer one', async () => {
  const { livre, w, s } = await ouvrir(() => {});
  await pageCoursier(s, 'Awa');
  await s.press('Retirer le code');
  expect(s.canPress('Oui, retirer le code')).toBe(true);
  livre.codes = [{ mintedAt: '2026-12-25T09:29:00.000Z', revelable: true, riderId: 'rider-awa' }];
  await uneMinute(s);
  expect(s.canPress('Oui, retirer le code')).toBe(false);
  expect(s.shows(A_CHANGE)).toBe(true);
  expect(envoyes(w, '/ops/rider-code/revoke')).toHaveLength(0);
  await s.press('Retirer le code');
  expect(s.shows(A_CHANGE), 'said once: he has asked again').toBe(false);
  await s.press('Oui, retirer le code');
  await attendre(s, () => s.shows('Pas de code'), 'the one he sees');
  s.unmount();
}, 20_000);
