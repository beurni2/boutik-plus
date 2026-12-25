import { describe, expect, it } from 'vitest';
import { storage, type Screen, type Wire } from './rendu';
import { ongletRestrictions, pageCourse, pageCoursier } from './livraisons-nav';
import { retenir } from './retenir';
import {
  ACTUALISER, AWA, CLE_SERA, ISSA, OPS, PAS_A_JOUR, SERA, T, attend, attendre, bloque, confiee, couper, envoyes, fois, laisser, ouvrirLivraisons as ouvrir, perdreLaReponse, preparerBureau, uneMinute, type Json,
} from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — answers that cross, or never come, on a slow line ═══
 *
 * « Livraisons » reads Séra when he opens it, each minute, on « Actualiser la
 * liste » and after each act of his. On a slow line those answers cross, and
 * some never come. Whatever their order, the screen keeps what it last knew to
 * be true and says when it is old. It never offers an act already done, never
 * says « rien n'a changé » of a course that changed; and an act nobody could
 * speak for is told at the next reading, as he was promised.
 *
 * His own desk, left open (`bureau-ouvert.tsx`); the doors' answers are judged
 * against Séra's. The other rooms are `rendu-lectures-croisees-bureau.test.tsx`.
 * Bound: nothing here claims how anything LOOKS.
 */

const TABLEAU = '/ops/board';
const COURSIERS = '/ops/riders';
const CODES = '/ops/rider-codes';
const RETIRER = '/ops/order/retirer';
const REPRENDRE = '/ops/assignment/take-back';
const DEBLOQUER = '/ops/remise/debloquer';
/** His own book lets go of the supplier's handover, once a course is taken back. */
const REMISE_EFFACEE = '/fulfillment/order/coursier-absent';

const PASSE = "Pas de réponse, mais c'est bien passé.";
const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
const INCONNU = "Pas de réponse, et la console n'a pas pu relire.";
const COURSE_CHANGEE = 'Cette course avait déjà changé. Voici le tableau à jour.';
const PARTIELLE = "Cette liste n'est peut-être pas complète.";
const PAS_INSCRIT = "Ce coursier n'est pas encore inscrit.";
const DEJA_UN_CODE = "Attention : ce coursier a déjà un code. Le nouveau remplace l'ancien tout de suite.";

type Livre = Awaited<ReturnType<typeof ouvrir>>['livre'];

preparerBureau();

/** His acts on Séra's lists: how he gets to each, and what the desk says once it is done. */
const ACTES = {
  retirer: {
    quoi: 'a course taken off', porte: RETIRER, liste: TABLEAU, oui: 'Oui, retirer',
    avant: (l: Livre) => { l.enAttente = [attend('ord-1'), attend('ord-2')]; },
    demander: async (s: Screen) => { await pageCourse(s, 'ord-1'); await s.press('Retirer cette course'); },
    fait: "Cette course n'est plus sur le tableau.", passe: PASSE,
    offerte: (s: Screen) => s.canPress('ord-1') || s.canPress('Retirer cette course'),
    lesAutres: async (s: Screen) => s.canPress('ord-2'),
  },
  reprendre: {
    quoi: 'a course taken back', porte: REPRENDRE, liste: TABLEAU, oui: 'Non, reprendre la course',
    avant: (l: Livre) => {
      l.enAttente = [];
      l.confiees = [confiee('ord-7', 'rider-awa', 'asg-awa'), confiee('ord-8', 'rider-issa', 'asg-issa')];
      l.payees.add('ord-7');
    },
    demander: async (s: Screen) => {
      await pageCourse(s, 'ord-7');
      await s.press('Retirer cette course');
      await s.press('Oui, retirer');
      await attendre(s, () => s.canPress('Reprendre'), 'Séra kept the course: its buyer paid');
      await s.press('Reprendre');
    },
    fait: 'Course reprise : ', passe: `${PASSE} Course reprise : `,
    offerte: (s: Screen) => s.canPress('Reprendre') || s.canPress('Non, reprendre la course'),
    lesAutres: async (s: Screen) => s.canPress('ord-8'),
  },
  debloquer: {
    quoi: 'a code unlocked', porte: DEBLOQUER, liste: TABLEAU, oui: 'Oui, débloquer',
    avant: (l: Livre) => { l.bloques = [bloque('ord-b'), bloque('ord-c')]; },
    demander: (s: Screen) => s.press('Débloquer le code', 0),
    fait: 'Code débloqué.', passe: `${PASSE} Code débloqué.`,
    // One of the two locks is left, and so is one button.
    offerte: (s: Screen) => fois(s, 'Débloquer le code') !== 1,
    lesAutres: async (s: Screen) => s.shows('ord-c'),
  },
};
const LES_TROIS = Object.values(ACTES);

describe('his act, and two boards on their way', () => {
  LES_TROIS.forEach((acte) => {
    ([[false, ''], [true, ', its answer lost']] as const).forEach(([perdue, dit]) => {
      it(`${acte.quoi}${dit}: the first board shows it done, the second never comes: the rest of the list stays, said to be old`, async () => {
        const { livre, s } = await ouvrir(acte.avant);
        await acte.demander(s);
        if (perdue) perdreLaReponse(acte.porte);
        const route = retenir({ base: `${SERA}${TABLEAU}` });
        await s.press(acte.oui);
        await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
        await laisser(s);
        expect(s.canPress(acte.oui), 'his yes, given once, is asked no more').toBe(false);
        await uneMinute(s);
        expect(route.enRoute(TABLEAU), 'and the minute’s').toBe(2);
        await route.relacher(TABLEAU);
        await attendre(s, () => s.shows(perdue ? acte.passe : acte.fait), 'his act is told');
        livre.muettes.add(TABLEAU);
        route.finir();
        await laisser(s);
        expect(acte.offerte(s), 'it is done').toBe(false);
        expect(await acte.lesAutres(s), `the rest stays. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
        expect(fois(s, PAS_A_JOUR), 'said once').toBe(1);
        s.unmount();
      }, 20_000);

      it(`${acte.quoi}${dit}, and neither board comes: the list from before never offers it again`, async () => {
        const { livre, s } = await ouvrir(acte.avant);
        await acte.demander(s);
        if (perdue) perdreLaReponse(acte.porte);
        const route = retenir({ base: `${SERA}${TABLEAU}` });
        await s.press(acte.oui);
        await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
        await uneMinute(s);
        livre.muettes.add(TABLEAU);
        route.finir();
        await laisser(s);
        expect(['Retirer cette course', 'Reprendre', 'Débloquer le code'].filter((b) => s.canPress(b))).toEqual([]);
        s.unmount();
      }, 20_000);
    });

    it(`${acte.quoi}, its answer lost: the minute’s board lands first and shows it done, the one read after his act never comes: it is told all the same`, async () => {
      const { livre, w, s } = await ouvrir(acte.avant);
      await acte.demander(s);
      perdreLaReponse(acte.porte);
      const route = retenir({ base: `${SERA}${TABLEAU}` });
      await s.press(acte.oui);
      await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
      await uneMinute(s);
      await route.relacher(TABLEAU, 'dernier');
      await laisser(s);
      livre.muettes.add(TABLEAU);
      route.finir();
      await attendre(s, () => s.shows(acte.passe), 'his act is told');
      await laisser(s);
      expect(s.shows(INCONNU)).toBe(false);
      expect(acte.offerte(s), 'it is done').toBe(false);
      expect(envoyes(w, REMISE_EFFACEE), 'told once').toHaveLength(acte.porte === REPRENDRE ? 1 : 0);
      s.unmount();
    }, 20_000);

    it(`${acte.quoi}, its answer lost, and what answers for the board is not Séra: nobody knows, never « c’est bien passé »`, async () => {
      const { s } = await ouvrir(acte.avant);
      await acte.demander(s);
      perdreLaReponse(acte.porte);
      const vite = globalThis.fetch;
      globalThis.fetch = async (url, init) => (String(url) === `${SERA}${TABLEAU}` ? new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }) : vite(url, init));
      await s.press(acte.oui);
      await attendre(s, () => s.shows(INCONNU), 'nobody knows');
      expect(s.shows(PASSE)).toBe(false);
      s.unmount();
    }, 20_000);

    it(`${acte.quoi}, its answer lost, and Séra refuses the key at the reading after: the desk is at its door`, async () => {
      const { livre, s } = await ouvrir(acte.avant);
      await acte.demander(s);
      perdreLaReponse(acte.porte);
      const route = retenir({ base: `${SERA}${TABLEAU}` });
      await s.press(acte.oui);
      await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
      livre.cle = 'cle-neuve';
      route.finir();
      await attendre(s, () => s.canPress('Ouvrir'), 'at its door');
      expect(localStorage.getItem('boutik.coursiers.cle')).toBe(null);
      s.unmount();
    }, 20_000);
  });

  it('a board Séra could not read whole, right after he unlocked a code: that lock never comes back from the list before', async () => {
    const { livre, s } = await ouvrir();
    livre.partiel = true;
    await s.press('Débloquer le code');
    await s.press('Oui, débloquer');
    await attendre(s, () => s.shows('Code débloqué.'), 'unlocked');
    await uneMinute(s);
    expect(s.shows(PARTIELLE)).toBe(true);
    expect(s.canPress('Débloquer le code')).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('his act on a rider, and the lists on their way', () => {
  it('a code taken away: the list asked before it never offers it again', async () => {
    const { s } = await ouvrir();
    await pageCoursier(s, 'Awa');
    const route = retenir({ auRetour: true, base: `${SERA}${CODES}` });
    await uneMinute(s);
    expect(route.enRoute(CODES), 'the minute’s, answered before his act').toBe(1);
    await s.press('Retirer le code');
    await s.press('Oui, retirer le code');
    await attendre(s, () => route.enRoute(CODES) === 2, 'the list read after it');
    await route.relacher(CODES);
    await laisser(s);
    expect(s.canPress('Retirer le code')).toBe(false);
    route.finir();
    await attendre(s, () => s.shows('Pas de code'), 'her page since');
    s.unmount();
  }, 20_000);

  it('a rider taken off, its answer lost, and neither list comes: the one from before never offers it again', async () => {
    const { livre, s } = await ouvrir();
    await pageCoursier(s, 'Issa');
    await s.press('Retirer ce coursier');
    perdreLaReponse('/ops/riders/remove');
    livre.muettes.add(COURSIERS);
    await s.press('Oui, le retirer');
    await attendre(s, () => s.shows(INCONNU), 'nobody knows');
    await uneMinute(s);
    expect(s.canPress('Retirer ce coursier')).toBe(false);
    expect(s.canPress('Réessayer'), 'the way on').toBe(true);
    s.unmount();
  }, 20_000);

  it('a removal that never reached Séra, then done from his other device: the rider has left, and nobody says it was this act', async () => {
    const { livre, s } = await ouvrir();
    await pageCoursier(s, 'Issa');
    await s.press('Retirer ce coursier');
    couper(`${SERA}/ops/riders/remove`);
    await s.press('Oui, le retirer');
    await attendre(s, () => s.shows(RIEN), 'nothing changed');
    livre.riders = [AWA];
    await uneMinute(s);
    expect(s.shows("Ce coursier n'est plus dans la liste.")).toBe(true);
    expect(s.shows(PASSE)).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('an older answer, landing last', () => {
  /** A list as it was, then as it is; each names what stands on it. */
  const ONGLETS = [
    { onglet: 'À régler', porte: TABLEAU, avant: (l: Livre) => { l.bloques = [bloque('ord-b')]; }, apres: (l: Livre) => { l.bloques = [bloque('ord-c')]; }, vieux: 'ord-b', neuf: 'ord-c' },
    { onglet: 'Courses', porte: TABLEAU, avant: (l: Livre) => { l.enAttente = [attend('ord-1')]; }, apres: (l: Livre) => { l.enAttente = [attend('ord-2')]; }, vieux: 'ord-1', neuf: 'ord-2' },
    { onglet: 'Coursiers', porte: COURSIERS, avant: (l: Livre) => { l.riders = [ISSA]; }, apres: (l: Livre) => { l.riders = [AWA]; }, vieux: 'Issa', neuf: 'Awa' },
  ];
  ONGLETS.forEach(({ onglet, porte, avant, apres, vieux, neuf }) => {
    ([['list', false], ['silence', true]] as const).forEach(([quoi, muette]) => {
      it(`« ${onglet} »: the older ${quoi} changes nothing`, async () => {
        const { livre, s } = await ouvrir(avant);
        await s.press(onglet);
        const lente = retenir({ auRetour: true, base: `${SERA}${porte}` });
        if (muette) livre.muettes.add(porte);
        await uneMinute(s);
        expect(lente.enRoute(porte), 'the minute’s answer, still on its way').toBeGreaterThan(0);
        lente.laisserPasser();
        livre.muettes.clear();
        apres(livre);
        await s.press(ACTUALISER);
        await attendre(s, () => s.shows(neuf), 'the newer list');
        lente.finir();
        await laisser(s);
        expect(s.shows(neuf)).toBe(true);
        expect(s.shows(vieux)).toBe(false);
        expect(s.shows(PAS_A_JOUR), 'the list he sees is the last one read').toBe(false);
        s.unmount();
      }, 20_000);
    });
  });
});

describe('« attendez la prochaine lecture »: the next reading says what became of his act', () => {
  const PERDUS = [
    { ...ACTES.retirer, avant: (l: Livre) => { l.enAttente = [attend('ord-1')]; }, encore: 'Retirer cette course' },
    { ...ACTES.reprendre, encore: 'Reprendre' },
    { ...ACTES.debloquer, avant: () => {}, passe: 'Aucun code bloqué.', encore: 'Débloquer le code' },
    { quoi: 'a rider taken off his list', porte: '/ops/riders/remove', liste: COURSIERS, oui: 'Oui, le retirer', avant: () => {},
      demander: async (s: Screen) => { await pageCoursier(s, 'Issa'); await s.press('Retirer ce coursier'); }, passe: PASSE, encore: 'Retirer ce coursier' },
  ];
  PERDUS.forEach((acte) => {
    it(`${acte.quoi}: Séra did it, and nobody could say so: the next minute does`, async () => {
      const { livre, w, s } = await ouvrir(acte.avant);
      await acte.demander(s);
      perdreLaReponse(acte.porte);
      livre.muettes.add(acte.liste);
      await s.press(acte.oui);
      await attendre(s, () => s.shows(INCONNU), 'nobody knows');
      livre.muettes.clear();
      await uneMinute(s);
      await attendre(s, () => s.shows(acte.passe), 'the next reading tells');
      expect(s.shows(INCONNU)).toBe(false);
      if (acte.porte === RETIRER) expect(s.shows(ACTES.retirer.fait), 'one sentence for one act').toBe(false);
      expect(s.canPress(acte.encore), 'done, it is offered no more').toBe(false);
      await uneMinute(s);
      expect(envoyes(w, acte.porte), 'and it was sent once').toHaveLength(1);
      expect(envoyes(w, REMISE_EFFACEE), 'a course taken back lets go of the handover, once').toHaveLength(acte.porte === REPRENDRE ? 1 : 0);
      s.unmount();
    }, 20_000);

    it(`${acte.quoi}: it never reached Séra: the next minute says nothing changed, and it is his to try again`, async () => {
      const { w, s } = await ouvrir(acte.avant);
      await acte.demander(s);
      const reparer = couper(SERA);
      await s.press(acte.oui);
      await attendre(s, () => s.shows(INCONNU), 'nobody knows');
      reparer();
      await uneMinute(s);
      expect(s.shows(RIEN), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect(s.shows(INCONNU)).toBe(false);
      expect(s.canPress(acte.encore)).toBe(true);
      expect(envoyes(w, acte.porte)).toHaveLength(0);
      s.unmount();
    }, 20_000);
  });

  ([ACTES.retirer, ACTES.reprendre] as const).forEach((acte) => {
    ([['read again at once', false], ['told by the next minute', true]] as const).forEach(([quand, parLaMinute]) => {
      it(`${acte.quoi}: it never reached Séra, and the course is with Issa since: ${quand}, it is « déjà changé », never « rien n'a changé »`, async () => {
        const { livre, s } = await ouvrir(acte.avant);
        await acte.demander(s);
        const orderId = acte === ACTES.retirer ? 'ord-1' : 'ord-7';
        livre.enAttente = [];
        livre.confiees = [confiee(orderId, 'rider-issa', 'asg-neuve')];
        const reparer = couper(parLaMinute ? SERA : `${SERA}${acte.porte}`);
        await s.press(acte.oui);
        if (parLaMinute) {
          await attendre(s, () => s.shows(INCONNU), 'nobody knows');
          reparer();
          await uneMinute(s);
        }
        await attendre(s, () => s.shows('Confiée à Issa') || s.shows(RIEN), 'the board since');
        expect(s.shows(RIEN), 'something did change').toBe(false);
        expect(s.shows(COURSE_CHANGEE)).toBe(true);
        expect(s.canPress('Retirer cette course'), 'the page is his again').toBe(true);
        s.unmount();
      }, 20_000);
    });
  });

  ([['read again at once', false], ['told by the next minute', true]] as const).forEach(([quand, parLaMinute]) => {
    it(`a course taken off, ${quand} while he looks at another one: nothing is said on that page, and the list says it`, async () => {
      const { livre, s } = await ouvrir(ACTES.retirer.avant);
      await ACTES.retirer.demander(s);
      perdreLaReponse(RETIRER);
      const route = retenir({ base: `${SERA}${TABLEAU}` });
      if (parLaMinute) livre.muettes.add(TABLEAU);
      await s.press('Oui, retirer');
      await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
      if (parLaMinute) {
        route.finir();
        await attendre(s, () => s.shows(INCONNU), 'nobody knows');
      }
      await s.press('Retour');
      await s.press('ord-2');
      livre.muettes.clear();
      if (parLaMinute) {
        await s.press('Retirer cette course');
        await uneMinute(s);
        expect(s.canPress('Oui, retirer'), 'what he asks of this one stays his').toBe(true);
        await s.press('Annuler');
      }
      route.finir();
      await laisser(s);
      expect(s.canPress('Retirer cette course'), 'the other course is his to read').toBe(true);
      expect([PASSE, ACTES.retirer.fait, COURSE_CHANGEE, INCONNU].filter((x) => s.shows(x)), 'none of it is about this one').toEqual([]);
      await s.press('Retour');
      expect(s.shows(PASSE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect(s.canPress('ord-1')).toBe(false);
      s.unmount();
    }, 20_000);
  });

  it('a course taken off which never reached Séra, and which has lost its rider since: « déjà changé », never « c’est bien passé »', async () => {
    const { livre, s } = await ouvrir((l) => { l.enAttente = []; l.confiees = [confiee('ord-1', 'rider-awa', 'asg-awa')]; });
    await ACTES.retirer.demander(s);
    couper(`${SERA}${RETIRER}`);
    livre.confiees = [];
    livre.enAttente = [attend('ord-1')];
    await s.press('Oui, retirer');
    await attendre(s, () => s.shows(COURSE_CHANGEE), 'the board since');
    expect(s.shows(PASSE)).toBe(false);
    expect(s.canPress('Retirer cette course'), 'the page is his again').toBe(true);
    s.unmount();
  }, 20_000);

  const DEPUIS = [
    { acte: ACTES.retirer, quoi: 'the course given to Issa since', change: (l: Livre) => { l.enAttente = [attend('ord-2')]; l.confiees = [confiee('ord-1', 'rider-issa', 'asg-neuve')]; }, voit: 'Confiée à Issa' },
    { acte: ACTES.reprendre, quoi: 'the course taken back from his other device since', change: (l: Livre) => { l.confiees = [confiee('ord-8', 'rider-issa', 'asg-issa')]; }, voit: "Cette course n'est plus sur le tableau." },
  ];
  DEPUIS.forEach(({ acte, quoi, change, voit }) => {
    it(`${acte.quoi}: « rien n’a changé » is said while nothing has; ${quoi}, it is over, and nobody says this act did it`, async () => {
      const { livre, w, s } = await ouvrir(acte.avant);
      await acte.demander(s);
      couper(`${SERA}${acte.porte}`);
      await s.press(acte.oui);
      await attendre(s, () => s.shows(RIEN), 'nothing changed');
      await uneMinute(s);
      expect(s.shows(RIEN), 'and nothing has').toBe(true);
      change(livre);
      await uneMinute(s);
      expect(s.shows(voit), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect([RIEN, PASSE, COURSE_CHANGEE].filter((x) => s.shows(x))).toEqual([]);
      expect(envoyes(w, REMISE_EFFACEE)).toHaveLength(0);
      s.unmount();
    }, 20_000);
  });

  it('a course taken back, whose order waits again by the time the board is read: taken back, never « déjà changé »', async () => {
    const { livre, s } = await ouvrir(ACTES.reprendre.avant);
    await ACTES.reprendre.demander(s);
    perdreLaReponse(REPRENDRE);
    const route = retenir({ base: `${SERA}${TABLEAU}` });
    await s.press('Non, reprendre la course');
    await attendre(s, () => route.enRoute(TABLEAU) === 1, 'the board read after his act');
    livre.enAttente = [attend('ord-7')];
    route.finir();
    await attendre(s, () => s.shows(`${PASSE} Course reprise : ord-7.`), 'told');
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    if (s.canPress('Retour')) await s.press('Retour');
    await s.press('ord-7');
    expect(s.canPress('Retirer cette course')).toBe(true);
    expect(s.shows('La cliente a payé.'), 'that was said of the course he took back').toBe(false);
    s.unmount();
  }, 20_000);

  it('a course taken back, of an order his book does not know: it went through, never « déjà changé »', async () => {
    const { b, s } = await ouvrir(ACTES.reprendre.avant);
    await ACTES.reprendre.demander(s);
    perdreLaReponse(REPRENDRE);
    b.refuse.set(REMISE_EFFACEE, [404, 'unknown_order']);
    await s.press('Non, reprendre la course');
    await attendre(s, () => s.shows(`${PASSE} Séra a repris la course. Le carnet Boutik+ ne connaît pas cette commande`), 'told');
    expect(s.shows(COURSE_CHANGEE)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a course taken back, nobody could say so, and he is on another one, asked about its take-back: the next board tells, his book lets go at once, and that question stays his', async () => {
    const { livre, w, s } = await ouvrir((l) => { ACTES.reprendre.avant(l); l.payees.add('ord-8'); });
    await ACTES.reprendre.demander(s);
    perdreLaReponse(REPRENDRE);
    livre.muettes.add(TABLEAU);
    await s.press('Non, reprendre la course');
    await attendre(s, () => s.shows(INCONNU), 'nobody knows');
    livre.muettes.clear();
    const route = retenir({ base: `${SERA}${TABLEAU}` });
    await s.press('Retour');
    await s.press('ord-8');
    await s.press('Retirer cette course');
    await s.press('Oui, retirer');
    await attendre(s, () => s.canPress('Reprendre'), 'Séra kept that one too');
    await s.press('Reprendre');
    expect(envoyes(w, REMISE_EFFACEE), 'nobody knows yet').toHaveLength(0);
    route.finir();
    await attendre(s, () => s.shows(`${PASSE} Course reprise : ord-7.`), 'told, by its name');
    expect(envoyes(w, REMISE_EFFACEE)).toEqual([{ orderId: 'ord-7' }]);
    expect(s.canPress('Non, reprendre la course'), 'the question about this one').toBe(true);
    await s.press("Oui, il l'a pris");
    expect(s.shows('La cliente a payé.'), 'and what Séra said of it').toBe(true);
    await uneMinute(s);
    expect(envoyes(w, REMISE_EFFACEE), 'once').toHaveLength(1);
    s.unmount();
  }, 20_000);

  (['commande_finie', 'past_stall'] as const).forEach((raison) => {
    it(`a course whose take-back never reached Séra, and which left the board by itself (his book: ${raison}): nobody says he took it back`, async () => {
      const { livre, b, s } = await ouvrir(ACTES.reprendre.avant);
      await ACTES.reprendre.demander(s);
      couper(`${SERA}${REPRENDRE}`);
      livre.confiees = [confiee('ord-8', 'rider-issa', 'asg-issa')];
      b.refuse.set(REMISE_EFFACEE, [409, raison]);
      await s.press('Non, reprendre la course');
      await attendre(s, () => s.canPress('ord-8'), 'the list since');
      expect(s.shows(`${COURSE_CHANGEE} Commandes concernées : ord-7`), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect([PASSE, 'Course reprise', 'Séra a repris la course'].filter((x) => s.shows(x))).toEqual([]);
      s.unmount();
    }, 20_000);
  });

  it('a code unlocked that way, then locked again: his new « oui » is a new act, not the replay of the first', async () => {
    const { livre, w, s } = await ouvrir();
    await s.press('Débloquer le code');
    perdreLaReponse(DEBLOQUER);
    livre.muettes.add(TABLEAU);
    await s.press('Oui, débloquer');
    await attendre(s, () => s.shows(INCONNU), 'nobody knows');
    livre.bloques = [bloque('ord-b', '2026-12-25T09:29:00.000Z')];
    livre.muettes.clear();
    await uneMinute(s);
    await s.press('Débloquer le code');
    await s.press('Oui, débloquer');
    await attendre(s, () => s.shows('Code débloqué.'), 'the new lock');
    const commandes = envoyes(w, DEBLOQUER).map((b) => b['command_id']);
    expect(commandes).toHaveLength(2);
    expect(new Set(commandes).size, 'Séra would answer the first command again, and unlock nothing').toBe(2);
    s.unmount();
  }, 20_000);
});

it('a board Séra could not read whole takes away no lock it says nothing of: his question stays, and his yes goes', async () => {
  const { livre, w, s } = await ouvrir();
  await s.press('Débloquer le code');
  livre.bloques = [];
  livre.partiel = true;
  await uneMinute(s);
  expect(s.shows(PARTIELLE)).toBe(true);
  expect(s.canPress('Oui, débloquer')).toBe(true);
  livre.bloques = [bloque('ord-b')];
  await s.press('Oui, débloquer');
  await attendre(s, () => s.shows('Code débloqué.'), 'unlocked');
  expect(envoyes(w, DEBLOQUER)).toHaveLength(1);
  s.unmount();
}, 20_000);

it('signing up a rider his other device has signed up since, over a list that could not be read again: never « pas encore inscrit »', async () => {
  const PAUL: Json = { ...ISSA, riderId: 'rider-paul', displayName: 'Paul' };
  const { livre, s } = await ouvrir();
  await s.press('Coursiers');
  livre.riders = [AWA, ISSA, PAUL];
  livre.codes = [...livre.codes, { mintedAt: T, revelable: true, riderId: 'rider-paul' }];
  livre.muettes.add(COURSIERS).add('/ops/rider-codes');
  await uneMinute(s);
  await s.press('Inscrire un coursier');
  await s.type('rider-paul', 'Identifiant');
  expect(s.shows(PAS_INSCRIT), 'nobody knows that').toBe(false);
  expect(s.shows(PAS_A_JOUR)).toBe(true);
  await s.type('rider-awa', 'Identifiant');
  expect(s.shows(DEJA_UN_CODE), 'the old list knew her code').toBe(true);
  await s.type('rider-paul', 'Identifiant');
  livre.muettes.clear();
  await uneMinute(s);
  expect(s.shows(DEJA_UN_CODE), 'said before he replaces it').toBe(true);
  s.unmount();
}, 20_000);

describe('his Séra key, and the minute', () => {
  const GARDEE = 'boutik.coursiers.cle';
  /** How many times Séra was asked anything. */
  const chezSera = (w: Wire): number => w.calls.filter((c) => c.path.startsWith('/ops/')).length;

  it('forgotten from another tab: the next minute closes the desk, and asks Séra nothing with it', async () => {
    const { w, s } = await ouvrir();
    const avant = chezSera(w);
    localStorage.removeItem(GARDEE);
    await uneMinute(s);
    expect(chezSera(w) - avant).toBe(0);
    expect(s.canPress('Ouvrir'), 'at its door').toBe(true);
    s.unmount();
  }, 20_000);

  it('typed in a private window, which keeps nothing: the desk stays open, minute after minute; forgotten, nothing reads with it again', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    const { w, s } = await ouvrir(() => {}, async (porte) => {
      await porte.type(CLE_SERA, 'Collez la clé');
      await porte.press('Ouvrir');
    });
    const avant = chezSera(w);
    await uneMinute(s);
    await uneMinute(s);
    expect(s.canPress('Ouvrir'), 'nobody closed it').toBe(false);
    expect(chezSera(w), 'and it reads').toBeGreaterThan(avant);
    await s.press('Oublier la clé sur cet appareil', 0);
    expect(s.canPress('Ouvrir'), 'at its door').toBe(true);
    const ferme = chezSera(w);
    await s.press(ACTUALISER);
    await uneMinute(s);
    expect(chezSera(w) - ferme).toBe(0);
    s.unmount();
  }, 20_000);

  it('forgotten from another tab while Séra makes a rider’s new code: the code is shown when it lands, and the desk closes after', async () => {
    const { s } = await ouvrir();
    await pageCoursier(s, 'Awa');
    const route = retenir({ auRetour: true, base: `${SERA}/ops/rider-code/mint` });
    await s.press('Donner un nouveau code');
    await attendre(s, () => route.enRoute('/ops/rider-code/mint') === 1, 'Séra made it');
    localStorage.removeItem(GARDEE);
    await uneMinute(s);
    route.finir();
    await attendre(s, () => s.shows('SERA-NEUF-1'), 'the code he has to tell her');
    await s.press("C'est noté");
    await uneMinute(s);
    expect(s.canPress('Ouvrir'), 'at its door').toBe(true);
    s.unmount();
  }, 20_000);

  it('changed at Séra and in another tab while the minute’s answers were on their way: the desk reads with the new one, and keeps it', async () => {
    const { livre, s } = await ouvrir();
    livre.cle = 'cle-neuve';
    livre.enAttente = [attend('ord-neuve')];
    const route = retenir({ auRetour: true, base: SERA });
    await uneMinute(s);
    expect(route.enRoute(TABLEAU), 'the board, refused with the old one').toBe(1);
    localStorage.setItem(GARDEE, 'cle-neuve');
    route.finir();
    await laisser(s);
    expect(localStorage.getItem(GARDEE)).toBe('cle-neuve');
    await s.press('Courses');
    expect(s.canPress('ord-neuve'), `read with the new key. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  }, 20_000);
});

describe('« Restrictions »', () => {
  it('« Ajouter » is there for a rider and a supplier still on the lists, and sends the two he sees', async () => {
    const { livre, b, w, s } = await ouvrir();
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Awa') && s.canPress('Fatou Sawadogo'), 'the choices');
    await s.press('Awa');
    await s.press('Fatou Sawadogo');
    expect(s.canPress('Ajouter')).toBe(true);
    livre.riders = [ISSA];
    await uneMinute(s);
    expect(s.canPress('Awa'), 'taken off his list from another device').toBe(false);
    expect(s.canPress('Ajouter')).toBe(false);
    await s.press('Issa');
    expect(s.canPress('Ajouter')).toBe(true);
    b.admis.splice(0, 1, { supplierId: 'moussa', nom: 'Moussa Traoré' });
    await uneMinute(s);
    expect(s.canPress('Fatou Sawadogo')).toBe(false);
    expect(s.canPress('Ajouter')).toBe(false);
    await s.press('Moussa Traoré');
    await s.press('Ajouter');
    await attendre(s, () => s.shows('Issa ne porte jamais pour Moussa Traoré'), 'added');
    expect(envoyes(w, '/ops/riders/exclusions')).toEqual([{ riderId: 'rider-issa', supplierId: 'moussa', exclu: true }]);
    s.unmount();
  }, 20_000);

  it('his console key forgotten from another tab: the suppliers read with it, landing after, never come back', async () => {
    const { s } = await ouvrir();
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'the choices');
    const lente = retenir({ auRetour: true, base: 'http://offer.test/fulfillment/supplier-c' });
    await uneMinute(s);
    expect(lente.enRoute('/fulfillment/supplier-codes'), 'the minute’s answer, still on its way').toBeGreaterThan(0);
    localStorage.removeItem('boutik.operateur.cle');
    await uneMinute(s);
    const SANS_CLE = 'Pas de liste ici : votre clé n’est pas enregistrée sur cet appareil.';
    expect(s.shows(SANS_CLE)).toBe(true);
    lente.finir();
    await laisser(s);
    expect(s.shows(SANS_CLE)).toBe(true);
    expect(s.canPress('Fatou Sawadogo')).toBe(false);
    s.unmount();
  }, 20_000);

  ([['list of his suppliers', false], ['failure to read them', true]] as const).forEach(([quoi, echec]) => {
    it(`an older ${quoi}, landing last, changes nothing`, async () => {
      const { b, s } = await ouvrir();
      await ongletRestrictions(s);
      await attendre(s, () => s.canPress('Fatou Sawadogo'), 'the choices');
      const lente = retenir({ auRetour: true, base: 'http://offer.test/fulfillment/supplier-c' });
      if (echec) b.muettes.add('/fulfillment/supplier-codes');
      await uneMinute(s);
      expect(lente.enRoute('/fulfillment/supplier-codes'), 'the minute’s answer, still on its way').toBeGreaterThan(0);
      lente.laisserPasser();
      b.muettes.clear();
      b.admis.push({ supplierId: 'moussa', nom: 'Moussa Traoré' });
      await s.press(ACTUALISER);
      await attendre(s, () => s.canPress('Moussa Traoré'), 'the newer list');
      lente.finir();
      await laisser(s);
      expect(s.canPress('Moussa Traoré')).toBe(true);
      expect(s.shows(PAS_A_JOUR), 'the list he sees is the last one read').toBe(false);
      s.unmount();
    }, 20_000);
  });
});
