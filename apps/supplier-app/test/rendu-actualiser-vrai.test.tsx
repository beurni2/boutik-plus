import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';
import { installerDocument, retirerDocument } from './doubles/document';
import { mountEcran, wire, type Route, type Screen } from './rendu';
import { ongletRestrictions, pageCourse, pageCoursier } from './livraisons-nav';
import { retenir } from './retenir';
import { ACTUALISER, AWA, CLE_SERA, ISSA, PANNE, PAS_A_JOUR, REFUSES, SERA, SHOP, SIGNALEES, attend, attendre, bloque, boutik, bureau, couper, jamais, laisser, lues, onglets, preparerBureau, sera, shop, uneMinute, type Json } from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — ACTUALISER-VRAI-1: what his console says of its own refresh is true ═══
 *
 * « La page se met à jour toute seule, chaque minute. » stood over rooms that
 * never did, and « Actualiser la liste » did nothing for his suppliers. In
 * « Livraisons » the lists did come back each minute, but they went away first:
 * on a slow line he lost the rider he was about to call, and one lost request
 * took every blocked code off his desk.
 *
 * His own desk is mounted and left open (`bureau-ouvert.tsx`). The same minute
 * on the real Séra Workers is `rendu-actualiser-vrai.e2e.test.tsx`; what the
 * minute does to a question he has not answered yet, `rendu-question-tenue.test.tsx`.
 * Bound: nothing here claims how anything LOOKS.
 */

const AUTO = 'La page se met à jour toute seule, chaque minute.';
const UN_INSTANT = 'Un instant…';
const EN_LIGNE = 'En ligne — prêt pour une course.';
const PAS_EN_LIGNE = 'Pas en ligne. Il doit passer en ligne dans son application Séra.';
const RETIRER_QUESTION = 'Retirer ce coursier de la liste ? Son code ne marchera plus.';
const COURSE_PARTIE = "Cette course n'est plus sur le tableau.";
const DEJA_UN_CODE = "Attention : ce coursier a déjà un code. Le nouveau remplace l'ancien tout de suite.";
const PAS_INSCRIT = "Ce coursier n'est pas encore inscrit.";
const LISTE_ABSENTE = "La liste n'est pas arrivée.";
const COURSES_ABSENTES = 'Le tableau Séra ne répond pas. Réessayez.';
const TABLEAU_ABSENT = "Le tableau n'a pas répondu.";
const QUI_FOURNISSEUR = 'Pour quel fournisseur ?';
const FOURNISSEURS_ARRIVENT = 'Un instant — on cherche vos fournisseurs…';
const CODES_ABSENTS = 'Impossible de lire les codes. Réessayez.';
const TELEPHONE = 'Numéro de téléphone';
const VOTRE_CLE = 'Votre clé Séra';
const OUBLIER = 'Oublier la clé sur cet appareil';
const AUCUNE_VUE = "Aucune alerte vue pour l'instant.";

const ISSA_RENTRE: Json = { ...ISSA, shift: { status: 'off_shift' } };

/** What a field holds. */
const valeur = (s: Screen, label: string): unknown =>
  s.tree.root.findAll((n) => typeof n.props['onChangeText'] === 'function' && n.props['accessibilityLabel'] === label).map((n) => n.props['value'])[0];

preparerBureau();

describe('« La page se met à jour toute seule, chaque minute »', () => {
  ([
    ['fournisseurs', 'Fatou Sawadogo'],
    ['fonds', 'Fonds de protection'],
    ['parametres', 'Paramètres'],
    ['revendeuses', 'Revendeuses'],
  ] as const).forEach(([zone, marque]) => {
    it(`is not said over « ${marque} », whose lists change when he acts or asks`, async () => {
      process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
      wire([boutik().route, PANNE]);
      const s = await mountEcran(bureau(zone));
      await attendre(s, () => s.shows(marque), 'the room opened');
      await laisser(s);
      expect(s.shows(AUTO)).toBe(false);
      s.unmount();
    }, 20_000);
  });

  /** What the desk reads for its other rooms when it opens, whichever room he is in. */
  const AUTRES_SALLES = ['/reseller/accounts', '/reseller/suivi', '/fulfillment/supplier-codes', '/fulfillment/supplier-contacts'];
  ([
    ['incidents', [SIGNALEES, REFUSES, '/fulfillment/orders', '/fulfillment/retards', '/ops/alertes', '/ops/board']],
    ['coursiers', ['/fulfillment/orders', '/ops/board', '/ops/rider-codes', '/ops/riders', '/ops/riders/exclusions']],
  ] as const).forEach(([zone, sources]) => {
    it(`said over « ${zone === 'incidents' ? 'Incidents' : 'Livraisons'} », it is true of every list the room read`, async () => {
      process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
      const w = wire([sera().route, boutik().route, shop().route, PANNE]);
      const s = await mountEcran(bureau(zone));
      await attendre(s, () => s.shows(AUTO), 'the room opened, and said it');
      if (zone === 'coursiers') await ongletRestrictions(s);
      await attendre(s, () => sources.every((p) => lues(w, p) > 0), 'the room read everything it draws from');
      await laisser(s);
      const ouverture = [...new Set(w.calls.map((c) => c.path))].filter((p) => !AUTRES_SALLES.includes(p)).sort();
      expect(ouverture, 'what the room draws from').toEqual(sources);
      for (const minute of ['first', 'second']) {
        const avant = w.calls.length;
        await uneMinute(s);
        const relues = w.calls.slice(avant).map((c) => c.path);
        expect(sources.filter((p) => !relues.includes(p)), `read at the opening, not in the ${minute} minute`).toEqual([]);
      }
      s.unmount();
    }, 20_000);
  });
});

describe('his tab behind another one', () => {
  afterEach(retirerDocument);
  ([
    ['coursiers', 'Livraisons', (s) => onglets(s).includes('Courses, 1'), (s) => onglets(s).includes('Courses, 2')],
    ['incidents', 'Incidents', (s) => s.shows('Une commande à vérifier'), (s) => s.shows('2 commandes à vérifier')],
  ] as readonly ['coursiers' | 'incidents', string, (s: Screen) => boolean, (s: Screen) => boolean][]).forEach(([zone, nom, avant, apres]) => {
    it(`« ${nom} » asks nobody anything; back in front of him, it shows what changed without waiting for the minute`, async () => {
      process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
      const doc = installerDocument();
      const chezSera = sera();
      const chezShop = shop();
      chezShop.livre.signalees = ['ord-b1'];
      const w = wire([chezSera.route, boutik().route, chezShop.route, PANNE]);
      const s = await mountEcran(bureau(zone));
      await attendre(s, () => avant(s), 'the room opened');
      await laisser(s);
      await act(async () => { doc.cacher(); });
      const lus = w.calls.length;
      for (let i = 0; i < 3; i += 1) await uneMinute(s);
      expect(w.calls.slice(lus).map((c) => c.path), 'a hidden tab reads nothing').toEqual([]);
      chezSera.livre.enAttente.push(attend('ord-2'));
      chezShop.livre.signalees = ['ord-b1', 'ord-b2'];
      await act(async () => { doc.montrer(); });
      await attendre(s, () => apres(s), 'what changed meanwhile');
      s.unmount();
      expect(doc.abonnes, 'the room lets go of the page').toBe(0);
    }, 20_000);
  });
});

describe('« Actualiser la liste » on « Fournisseurs »', () => {
  it('reads his suppliers again: one admitted from his other device appears, and the list stays while it is read', async () => {
    const b = boutik();
    wire([b.route, PANNE]);
    const s = await mountEcran(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'his list');
    b.admis.push({ supplierId: 'moussa', nom: 'Moussa Traoré' });
    const route = retenir();
    await s.press(ACTUALISER);
    expect(route.enRoute('/fulfillment/supplier-codes'), 'asked at once').toBe(1);
    expect(s.canPress('Fatou Sawadogo'), 'nothing goes away meanwhile').toBe(true);
    route.finir();
    await attendre(s, () => s.canPress('Moussa Traoré'), 'the new supplier');
    s.unmount();
  }, 20_000);

  it('with no answer, it takes nothing away: his list, a supplier’s page and what he was typing on it stay, said to be old until an answer comes', async () => {
    const b = boutik();
    wire([b.route, PANNE]);
    const s = await mountEcran(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'his list');
    b.muettes.add('/fulfillment/supplier-codes');
    await s.press(ACTUALISER);
    await laisser(s);
    expect(s.canPress('Fatou Sawadogo')).toBe(true);
    expect(s.texts().filter((x) => x === PAS_A_JOUR), 'said once').toHaveLength(1);
    await s.press('Fatou Sawadogo');
    await s.type('70 11 22 33', TELEPHONE);
    await s.press(ACTUALISER);
    await laisser(s);
    expect(valeur(s, TELEPHONE), 'what he typed').toBe('70 11 22 33');
    expect(s.shows(PAS_A_JOUR)).toBe(true);
    b.muettes.clear();
    await s.press(ACTUALISER);
    await attendre(s, () => !s.shows(PAS_A_JOUR), 'an answer');
    expect(valeur(s, TELEPHONE)).toBe('70 11 22 33');
    s.unmount();
  }, 20_000);

  it('after he cut a supplier’s access, a list that does not come never shows it open again', async () => {
    const b = boutik();
    wire([b.route, PANNE]);
    const s = await mountEcran(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'his list');
    await s.press('Fatou Sawadogo');
    expect(s.shows('Accès actif')).toBe(true);
    await s.press("Couper l'accès");
    await attendre(s, () => s.canPress("Oui, couper l'accès"), 'the question');
    const route = retenir();
    await s.press("Oui, couper l'accès");
    await route.relacher('/fulfillment/supplier-code/revoke');
    await attendre(s, () => route.enRoute('/fulfillment/supplier-codes') === 1, 'his list, read after the cut');
    await s.press(ACTUALISER);
    b.muettes.add('/fulfillment/supplier-codes');
    route.finir();
    await laisser(s);
    expect(s.shows('Accès actif'), 'the list from before the cut').toBe(false);
    b.muettes.clear();
    await s.press('Réessayer', 0);
    await attendre(s, () => s.shows('Accès coupé'), 'then what the book holds');
    s.unmount();
  }, 20_000);

  it('when his orders gave no answer either, « Réessayer » at the top reads the whole room again', async () => {
    const b = boutik();
    b.muettes.add('/fulfillment/orders').add('/fulfillment/supplier-codes');
    wire([b.route, PANNE]);
    const s = await mountEcran(bureau('fournisseurs'));
    await attendre(s, () => s.shows(CODES_ABSENTS), 'the failed readings');
    b.muettes.clear();
    await s.press('Réessayer', 0);
    await attendre(s, () => s.canPress('Fatou Sawadogo') && s.canPress(ACTUALISER), 'his list, and the page');
    s.unmount();
  }, 20_000);
});

describe('« Livraisons » left open', () => {
  const ouvrir = async (...autres: Route[]) => {
    const { livre, route } = sera();
    const w = wire([...autres, route, boutik().route, PANNE]);
    const s = await mountEcran(bureau('coursiers'));
    await attendre(s, () => onglets(s).join(' | ') === 'À régler, 1 | Courses, 1 | Coursiers, 2 | Restrictions', 'the room read Séra');
    return { livre, w, s };
  };

  it('each minute, from ONE board of Séra, every tab says what changed; nothing he was reading goes away while Séra answers, whatever his own order service does', async () => {
    const { livre, w, s } = await ouvrir();
    await s.press('Coursiers');
    const boards = lues(w, '/ops/board');
    livre.bloques.push(bloque('ord-c'));
    livre.enAttente.push(attend('ord-2'), attend('ord-3'));
    livre.riders = [AWA, ISSA_RENTRE];
    const route = retenir();
    await uneMinute(s);
    expect(route.enRoute('/ops/board'), 'one board for the three tabs').toBe(1);
    expect(s.shows(UN_INSTANT), 'nothing goes blank').toBe(false);
    expect(s.canPress('Awa') && s.canPress('Issa')).toBe(true);
    expect(onglets(s)).toEqual(['À régler, 1', 'Courses, 1', 'Coursiers, 2', 'Restrictions']);
    expect(route.enRoute('/fulfillment/orders'), 'his order service has not answered').toBe(1);
    await uneMinute(s);
    expect([route.enRoute('/ops/board'), route.enRoute('/ops/riders')], 'Séra is not asked twice for one answer').toEqual([1, 1]);
    await route.relacher('/ops/board');
    await route.relacher('/ops/riders');
    await route.relacher('/ops/rider-codes');
    await attendre(s, () => s.shows(PAS_EN_LIGNE), 'Issa ended his day');
    expect(onglets(s)).toEqual(['À régler, 2', 'Courses, 3', 'Coursiers, 2', 'Restrictions']);
    expect(lues(w, '/ops/board') - boards).toBe(1);
    route.finir();
    await s.press('Courses');
    expect(s.canPress('ord-3')).toBe(true);
    await s.press('À régler');
    expect(s.shows('ord-c')).toBe(true);
    s.unmount();
  }, 20_000);

  it('a rider’s page keeps the question he was asked while Séra answers, and says what changed', async () => {
    const { livre, s } = await ouvrir();
    await pageCoursier(s, 'Issa');
    await s.press('Retirer ce coursier');
    expect(s.shows(EN_LIGNE)).toBe(true);
    livre.riders = [AWA, ISSA_RENTRE];
    const route = retenir({ base: SERA });
    await uneMinute(s);
    expect(s.shows(RETIRER_QUESTION) && s.canPress('Oui, le retirer'), 'the page is still there, question open').toBe(true);
    expect(s.shows('Issa')).toBe(true);
    route.finir();
    await attendre(s, () => s.shows(PAS_EN_LIGNE), 'his page followed');
    expect(s.canPress('Oui, le retirer')).toBe(true);
    s.unmount();
  }, 20_000);

  ([
    ['« À régler »', async () => {}, 'Débloquer le code'],
    ['« Courses »', (s) => s.press('Courses'), 'ord-1'],
    ['a course’s page', (s) => pageCourse(s, 'ord-1'), 'Retirer cette course'],
    ['« Coursiers »', (s) => s.press('Coursiers'), 'Awa'],
    ['a rider’s page', (s) => pageCoursier(s, 'Awa'), 'Retirer ce coursier'],
    ['« Restrictions »', ongletRestrictions, 'Retirer'],
  ] as readonly [string, (s: Screen) => Promise<void>, string][]).forEach(([lieu, aller, acte]) => {
    it(`a minute Séra did not answer takes nothing away from ${lieu}, and says so until one is answered`, async () => {
      const { s } = await ouvrir();
      await aller(s);
      await attendre(s, () => s.canPress(acte), 'what he is reading');
      const reparer = couper(SERA);
      await uneMinute(s);
      expect(s.canPress(acte), `« ${acte} » is still his. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect(s.texts().filter((x) => x === PAS_A_JOUR), 'said once').toHaveLength(1);
      reparer();
      await uneMinute(s);
      expect(s.canPress(acte)).toBe(true);
      expect(s.shows(PAS_A_JOUR)).toBe(false);
      s.unmount();
    }, 20_000);
  });

  ([
    ['the list of riders', '/ops/riders', false],
    ['its board, where their courses are', '/ops/board', true],
  ] as const).forEach(([quoi, porte, coursesAussi]) => {
    it(`when Séra gives everything but ${quoi}, « Coursiers » and a rider’s page say theirs is old`, async () => {
      const { livre, s } = await ouvrir();
      await s.press('Coursiers');
      livre.muettes.add(porte);
      await uneMinute(s);
      expect(s.canPress('Awa')).toBe(true);
      expect(s.texts().filter((x) => x === PAS_A_JOUR), 'said once').toHaveLength(1);
      await s.press('Awa');
      expect(s.canPress('Retirer ce coursier')).toBe(true);
      expect(s.texts().filter((x) => x === PAS_A_JOUR), 'on the page too').toHaveLength(1);
      await s.press('Retour');
      await s.press('Courses');
      expect(s.shows(PAS_A_JOUR), 'the courses are the board’s').toBe(coursesAussi);
      livre.muettes.clear();
      await uneMinute(s);
      await s.press('Coursiers');
      expect(s.canPress('Awa')).toBe(true);
      expect(s.shows(PAS_A_JOUR)).toBe(false);
      s.unmount();
    }, 20_000);
  });

  it('the minute never takes the place of a list of riders he waits for', async () => {
    const { s } = await ouvrir();
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    const route = retenir({ base: SERA });
    await s.press('Oui, retirer le code');
    await route.relacher('/ops/rider-code/revoke');
    await attendre(s, () => route.enRoute('/ops/riders') === 1, 'the list read after his act');
    await uneMinute(s);
    expect([route.enRoute('/ops/board'), route.enRoute('/ops/riders')], 'the minute passed; his own list, and no other').toEqual([1, 1]);
    route.finir();
    await attendre(s, () => s.shows('Pas de code'), 'the code gone');
    s.unmount();
  }, 20_000);

  it('« Relire » on « À régler » takes nothing away either', async () => {
    const { livre, s } = await ouvrir();
    const reparer = couper(SERA);
    await s.press('Relire');
    await laisser(s);
    expect(s.canPress('Débloquer le code')).toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(true);
    reparer();
    livre.bloques.push(bloque('ord-c'));
    await s.press('Relire');
    await attendre(s, () => s.shows('ord-c'), 'read again');
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('after an act of his, a list Séra does not give is never the list from before it', async () => {
    const { s } = await ouvrir();
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    const course = retenir({ auRetour: true, base: SERA });
    await s.press('Oui, retirer');
    await attendre(s, () => course.enRoute('/ops/order/retirer') === 1, 'Séra did it');
    course.finir();
    let reparer = couper(SERA);
    await attendre(s, () => s.shows(COURSES_ABSENTES), 'the board after his act did not come');
    expect(s.canPress('Retirer cette course'), 'nothing offers the act again').toBe(false);
    reparer();
    await uneMinute(s);
    expect(s.shows(COURSE_PARTIE), 'then the board says it has left').toBe(true);

    await s.press('À régler');
    await s.press('Débloquer le code');
    const code = retenir({ auRetour: true, base: SERA });
    await s.press('Oui, débloquer');
    await attendre(s, () => code.enRoute('/ops/remise/debloquer') === 1, 'Séra did it');
    code.finir();
    reparer = couper(SERA);
    await attendre(s, () => s.shows(TABLEAU_ABSENT), 'the board after his act did not come');
    expect(s.canPress('Débloquer le code')).toBe(false);
    reparer();
    s.unmount();
  }, 20_000);

  ([
    ['taking a course off', '/ops/order/retirer', '/ops/board', 'Retirer cette course', 'Oui, retirer', (s: Screen) => pageCourse(s, 'ord-1')],
    ['unlocking a code', '/ops/remise/debloquer', '/ops/board', 'Débloquer le code', 'Oui, débloquer', async () => {}],
    ['taking a restriction away', '/ops/riders/exclusions', '/ops/riders/exclusions', 'Retirer', null, ongletRestrictions],
  ] as const).forEach(([quoi, porte, liste, acte, oui, aller]) => {
    it(`after ${quoi}, the minute falls on the reading that follows and gets no answer: nothing offers that act again`, async () => {
      const { livre, s } = await ouvrir();
      await aller(s);
      await attendre(s, () => s.canPress(acte), 'his act is there');
      if (oui !== null) await s.press(acte);
      const route = retenir({ base: SERA });
      await s.press(oui ?? acte);
      await route.relacher(porte);
      await attendre(s, () => route.enRoute(liste) === 1, 'the list, read after his act');
      await uneMinute(s);
      livre.muettes.add(liste);
      route.finir();
      await laisser(s);
      expect(s.canPress(acte), 'the list from before his act').toBe(false);
      livre.muettes.clear();
      await uneMinute(s);
      await laisser(s);
      expect(s.canPress(acte), 'Séra holds it no more').toBe(false);
      s.unmount();
    }, 20_000);
  });

  it('a first reading Séra did not answer comes right by itself', async () => {
    const { route } = sera();
    wire([route, boutik().route, PANNE]);
    const reparer = couper(SERA);
    const s = await mountEcran(bureau('coursiers'));
    await attendre(s, () => s.shows(TABLEAU_ABSENT), 'the failed reading');
    expect(s.shows(PAS_A_JOUR), 'there is no list to call old').toBe(false);
    reparer();
    await uneMinute(s);
    expect(onglets(s)).toEqual(['À régler, 1', 'Courses, 1', 'Coursiers, 2', 'Restrictions']);
    s.unmount();
  }, 20_000);

  it('« Actualiser la liste » asks Séra at once, on every tab, and keeps what he reads meanwhile', async () => {
    const { livre, s } = await ouvrir();
    await ongletRestrictions(s);
    await attendre(s, () => s.shows('Issa ne porte jamais pour Fatou Sawadogo'), 'the restrictions');
    livre.exclusions.push(jamais('moussa'));
    livre.riders = [AWA, ISSA_RENTRE];
    livre.enAttente.push(attend('ord-2'));
    const route = retenir({ base: SERA });
    await s.press(ACTUALISER);
    expect(['/ops/board', '/ops/riders', '/ops/riders/exclusions'].map(route.enRoute), 'asked at once').toEqual([1, 1, 1]);
    expect(s.shows('Issa ne porte jamais pour Fatou Sawadogo')).toBe(true);
    expect(onglets(s)).toEqual(['À régler, 1', 'Courses, 1', 'Coursiers, 2', 'Restrictions']);
    route.finir();
    await attendre(s, () => s.shows('Issa ne porte jamais pour moussa'), 'the restriction added elsewhere');
    expect(onglets(s)).toEqual(['À régler, 1', 'Courses, 2', 'Coursiers, 2', 'Restrictions']);
    s.unmount();
  }, 20_000);

  it('what he chose on « Restrictions » stays chosen through the minute', async () => {
    const { livre, s } = await ouvrir();
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Awa') && s.canPress('Fatou Sawadogo'), 'the choices');
    await s.press('Awa');
    await s.press('Fatou Sawadogo');
    expect(s.canPress('Ajouter')).toBe(true);
    livre.exclusions.push(jamais('moussa'));
    const route = retenir({ base: SERA });
    await uneMinute(s);
    expect(s.canPress('Ajouter'), 'his choice, and its button').toBe(true);
    route.finir();
    await attendre(s, () => s.shows('Issa ne porte jamais pour moussa'), 'the list followed');
    expect(s.canPress('Ajouter')).toBe(true);
    s.unmount();
  }, 20_000);

  it('the suppliers he can choose there follow too; when his own book gives none, the choices stay and are said to be old', async () => {
    const b = boutik();
    const { route } = sera();
    wire([route, b.route, PANNE]);
    b.muettes.add('/fulfillment/supplier-codes');
    const s = await mountEcran(bureau('coursiers'));
    await attendre(s, () => s.canPress('Restrictions'), 'the room');
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Réessayer'), 'the first reading failed');
    b.muettes.clear();
    const lente = retenir();
    await s.press('Réessayer');
    expect(s.shows(FOURNISSEURS_ARRIVENT), 'he asked: they are said to be on their way').toBe(true);
    lente.finir();
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'the choices');
    b.admis.push({ supplierId: 'moussa', nom: 'Moussa Traoré' });
    await uneMinute(s);
    expect(s.canPress('Moussa Traoré'), 'admitted from his other device').toBe(true);
    b.muettes.add('/fulfillment/supplier-codes');
    await uneMinute(s);
    expect(s.canPress('Fatou Sawadogo') && s.canPress('Moussa Traoré')).toBe(true);
    expect(s.texts().filter((x) => x === PAS_A_JOUR)).toHaveLength(1);
    expect(s.texts().indexOf(PAS_A_JOUR), 'over the choices, not over the list Séra gave').toBeGreaterThan(s.texts().indexOf(QUI_FOURNISSEUR));
    b.muettes.clear();
    await uneMinute(s);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a restriction he has just taken away never comes back with an older list', async () => {
    const { s } = await ouvrir();
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Retirer'), 'the restriction');
    const route = retenir({ auRetour: true, base: SERA });
    await uneMinute(s);
    await s.press('Retirer');
    await attendre(s, () => route.enRoute('/ops/riders/exclusions') === 2, 'his act, answered');
    await route.relacher('/ops/riders/exclusions', 'dernier');
    await attendre(s, () => route.enRoute('/ops/riders/exclusions') === 2, 'the list read after it');
    await route.relacher('/ops/riders/exclusions', 'dernier');
    await attendre(s, () => !s.canPress('Retirer'), 'gone');
    route.finir();
    await laisser(s);
    expect(s.canPress('Retirer'), 'the older list changed nothing').toBe(false);
    s.unmount();
  }, 20_000);

  it('a board already old when it lands never puts back a course he has just taken off', async () => {
    const { s } = await ouvrir();
    await pageCourse(s, 'ord-1');
    await s.press('Retirer cette course');
    const route = retenir({ auRetour: true, base: SERA });
    await uneMinute(s);
    await s.press('Oui, retirer');
    await route.relacher('/ops/order/retirer');
    await attendre(s, () => route.enRoute('/ops/board') === 2, 'the board read after his act');
    await route.relacher('/ops/board', 'dernier');
    await attendre(s, () => s.shows(COURSE_PARTIE), 'the course gone, and said');
    route.finir();
    await laisser(s);
    await s.press('Courses');
    expect(s.canPress('ord-1'), 'the older board changed nothing').toBe(false);
    expect(onglets(s)).toContain('Courses, 0');
    s.unmount();
  }, 20_000);

  it('a list of riders already old when it lands never gives back the code he has just taken away', async () => {
    const { s } = await ouvrir();
    await pageCoursier(s, 'Awa');
    await s.press('Retirer le code');
    const route = retenir({ auRetour: true, base: SERA });
    await uneMinute(s);
    await route.relacher('/ops/riders');
    await attendre(s, () => route.enRoute('/ops/rider-codes') === 1, 'the old codes, on their way');
    await s.press('Oui, retirer le code');
    await route.relacher('/ops/rider-code/revoke');
    await route.relacher('/ops/riders');
    await attendre(s, () => route.enRoute('/ops/rider-codes') === 2, 'the codes read after his act');
    await route.relacher('/ops/rider-codes', 'dernier');
    await attendre(s, () => s.shows('Pas de code'), 'the code gone');
    route.finir();
    await laisser(s);
    expect(s.shows('Pas de code'), 'the older list changed nothing').toBe(true);
    expect(s.shows('Code actif')).toBe(false);
    s.unmount();
  }, 20_000);

  it('while a one-time code is on screen, neither the minute nor « Actualiser la liste » reads anything: a key refused meanwhile never takes the code away', async () => {
    const { livre, w, s } = await ouvrir();
    await pageCoursier(s, 'Awa');
    const route = retenir({ base: SERA });
    await s.press('Donner un nouveau code');
    await s.press('Retour');
    expect(s.shows(AUTO), 'the list, while Séra makes the code').toBe(true);
    route.finir();
    await attendre(s, () => s.shows('SERA-NEUF-1'), 'the code');
    await laisser(s);
    expect(s.shows(AUTO), 'the code alone: nothing is refreshed, and nothing says so').toBe(false);
    livre.cle = 'cle-changee';
    const avant = w.calls.filter((c) => c.path.startsWith('/ops/')).length;
    await uneMinute(s);
    await s.press(ACTUALISER);
    await laisser(s);
    expect(s.shows('SERA-NEUF-1')).toBe(true);
    expect(w.calls.filter((c) => c.path.startsWith('/ops/'))).toHaveLength(avant);
    await s.press("C'est noté");
    await uneMinute(s);
    expect(s.shows(VOTRE_CLE) && s.canPress('Ouvrir'), 'then the refused key is said, at its door').toBe(true);
    s.unmount();
  }, 20_000);

  it('signing up a rider: « a déjà un code » stays true through the minute, and nothing is claimed of a list never read', async () => {
    const { s } = await ouvrir();
    await s.press('Coursiers');
    await s.press('Inscrire un coursier');
    await s.type('rider-awa', 'Identifiant');
    expect(s.shows(DEJA_UN_CODE)).toBe(true);
    const route = retenir({ base: SERA });
    await uneMinute(s);
    expect(s.shows(DEJA_UN_CODE), 'while Séra answers').toBe(true);
    route.finir();
    await laisser(s);
    const reparer = couper(SERA);
    await uneMinute(s);
    expect(s.shows(DEJA_UN_CODE), 'when Séra does not').toBe(true);
    s.unmount();
    reparer();

    couper(SERA);
    const sans = await mountEcran(bureau('coursiers'));
    await attendre(sans, () => sans.shows(TABLEAU_ABSENT), 'the failed reading');
    await sans.press('Coursiers');
    await sans.press('Inscrire un coursier');
    await sans.type('rider-awa', 'Identifiant');
    expect(sans.shows(PAS_INSCRIT), 'nobody read the list').toBe(false);
    expect(sans.shows(LISTE_ABSENTE), 'and that is said').toBe(true);
    sans.unmount();
  }, 20_000);

  it('a key he changed from another tab: the minute meets the refusal, takes the new key up and reads with it', async () => {
    const { livre, w, s } = await ouvrir();
    livre.cle = 'cle-neuve';
    localStorage.setItem('boutik.coursiers.cle', 'cle-neuve');
    livre.enAttente.push(attend('ord-2'));
    await uneMinute(s);
    await attendre(s, () => onglets(s).includes('Courses, 2'), 'read with the new key');
    await laisser(s);
    expect(s.shows(VOTRE_CLE) && s.canPress('Ouvrir'), 'never at the door').toBe(false);
    expect(localStorage.getItem('boutik.coursiers.cle'), 'the old key’s refusal never forgets the new one').toBe('cle-neuve');
    const avant = lues(w, '/ops/board');
    await uneMinute(s);
    expect(lues(w, '/ops/board') - avant, 'and the next minute reads once').toBe(1);
    s.unmount();
  }, 20_000);

  it('at the key’s door, and once he is in another room, Séra is asked nothing', async () => {
    const { w, s } = await ouvrir();
    const chezSera = (): number => w.calls.filter((c) => c.path.startsWith('/ops/')).length;
    await s.press(OUBLIER, 0);
    expect(s.canPress('Ouvrir')).toBe(true);
    expect(s.shows(AUTO), 'a closed door refreshes nothing').toBe(false);
    let avant = chezSera();
    await uneMinute(s);
    await s.press(ACTUALISER);
    await laisser(s);
    expect(chezSera(), 'never with the key he forgot').toBe(avant);

    await s.type(CLE_SERA, 'Collez la clé');
    await s.press('Ouvrir');
    await attendre(s, () => onglets(s).includes('Coursiers, 2'), 'open again');
    await s.rerender(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'the other room');
    avant = chezSera();
    await uneMinute(s);
    await s.press(ACTUALISER);
    await laisser(s);
    expect(chezSera()).toBe(avant);
    s.unmount();
  }, 20_000);
});

it('« Alertes déjà vues » is read when he opens it: the page says nothing of a refresh over it', async () => {
  wire([sera().route, boutik().route, PANNE]);
  const s = await mountEcran(bureau('incidents'));
  await attendre(s, () => s.canPress('Voir les alertes déjà vues'), 'the room');
  expect(s.shows(AUTO)).toBe(true);
  await s.press('Voir les alertes déjà vues');
  await attendre(s, () => s.shows(AUCUNE_VUE), 'the page read its book');
  expect(s.shows(AUTO)).toBe(false);
  s.unmount();
}, 20_000);

describe('« À vérifier », in « Incidents » left open', () => {
  const UNE = 'Une commande à vérifier';
  const DEUX = '2 commandes à vérifier';
  const VIDE = 'Shop+ ne signale rien à vérifier.';
  const LECTURE = 'Lecture chez Shop+…';
  const ECHEC = 'Shop+ n’a pas répondu. Réessayez.';
  const REFUSEE = 'Shop+ a refusé la clé. Tapez-la à nouveau dans Revendeuses.';
  const SANS_CLE = 'Pour voir ce que Shop+ signale, tapez d’abord la clé Shop+ dans Revendeuses.';
  const VOIR = 'Voir les éléments à vérifier';

  const ouvrir = async (signalees: string[]) => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
    const { livre, route } = shop();
    livre.signalees = signalees;
    const w = wire([sera().route, boutik().route, route, PANNE]);
    const s = await mountEcran(bureau('incidents'));
    await attendre(s, () => s.shows(signalees.length === 0 ? VIDE : UNE), 'what Shop+ flags');
    return { livre, w, s };
  };

  it('an order Shop+ flags shows within the minute, and what stood there stays while Shop+ answers', async () => {
    const { livre, s } = await ouvrir([]);
    livre.signalees = ['ord-b1'];
    const route = retenir({ base: SHOP });
    await uneMinute(s);
    expect(s.shows(LECTURE), 'he asked for nothing: nothing blinks').toBe(false);
    expect(s.shows(VIDE)).toBe(true);
    route.finir();
    await attendre(s, () => s.shows(UNE), 'the flagged order');
    expect(s.canPress(VOIR)).toBe(true);
    s.unmount();
  }, 20_000);

  it('its page follows too; a minute Shop+ did not answer takes nothing away and says so; « Réessayer » asks again', async () => {
    const { livre, s } = await ouvrir(['ord-b1']);
    await s.press(VOIR);
    livre.signalees = ['ord-b1', 'ord-b2'];
    await uneMinute(s);
    expect(s.shows('ord-b1') && s.shows('ord-b2'), 'the page itself').toBe(true);
    const reparer = couper(SHOP);
    await uneMinute(s);
    expect(s.shows('ord-b1') && s.shows('ord-b2')).toBe(true);
    expect(s.shows(ECHEC)).toBe(true);
    reparer();
    await s.press('Réessayer');
    await attendre(s, () => !s.shows(ECHEC) && s.shows('ord-b2'), 'read again');
    await s.press('Retour');
    expect(s.shows(DEUX)).toBe(true);
    s.unmount();
  }, 20_000);

  it('a key Shop+ refuses: what it had shown goes, his page says why, and « Retour » is there', async () => {
    const { livre, s } = await ouvrir(['ord-b1']);
    await s.press(VOIR);
    livre.cle = 'cle-changee';
    await uneMinute(s);
    expect(s.shows(REFUSEE)).toBe(true);
    expect(s.shows('ord-b1'), 'nothing stays from a key refused').toBe(false);
    await uneMinute(s);
    expect(s.shows(REFUSEE), 'the reason still stands when he comes back to it').toBe(true);
    await s.press('Retour');
    expect(s.shows(REFUSEE)).toBe(true);
    s.unmount();
  }, 20_000);

  it('a key he forgot from another tab: what it had shown goes at the next minute', async () => {
    const { s } = await ouvrir(['ord-b1']);
    await s.press(VOIR);
    localStorage.removeItem('boutik.livraisons.cle');
    await uneMinute(s);
    expect(s.shows('ord-b1')).toBe(false);
    expect(s.shows(SANS_CLE)).toBe(true);
    s.unmount();
  }, 20_000);

  it('« nothing to check » is never said while Shop+ gives no answer', async () => {
    const { s } = await ouvrir([]);
    couper(SHOP);
    await uneMinute(s);
    expect(s.shows(ECHEC)).toBe(true);
    expect(s.shows(VIDE)).toBe(false);
    s.unmount();
  }, 20_000);

  it('an answer already old when it lands never writes over the one he asked for', async () => {
    const { livre, s } = await ouvrir(['ord-b1']);
    const route = retenir({ auRetour: true, base: SHOP });
    await uneMinute(s);
    livre.signalees = ['ord-b1', 'ord-b2'];
    await s.press('Réessayer');
    await attendre(s, () => route.enRoute(SIGNALEES) === 2, 'the minute’s answer, and his');
    await route.relacher(SIGNALEES, 'dernier');
    await route.relacher(REFUSES);
    await attendre(s, () => s.shows(DEUX), 'his');
    route.finir();
    await laisser(s);
    expect(s.shows(DEUX), 'the older answer changed nothing').toBe(true);
    expect(s.shows(UNE)).toBe(false);
    s.unmount();
  }, 20_000);

  it('the minute never takes the place of a reading he waits for', async () => {
    const { w, s } = await ouvrir(['ord-b1']);
    const avant = lues(w, SIGNALEES);
    const reparer = couper(SHOP);
    await uneMinute(s);
    reparer();
    const route = retenir({ auRetour: true, base: SHOP });
    await s.press('Réessayer');
    expect(s.shows(LECTURE)).toBe(true);
    await uneMinute(s);
    expect(lues(w, SIGNALEES) - avant, 'his own, and no other').toBe(1);
    route.finir();
    await attendre(s, () => s.shows(UNE) && !s.shows(LECTURE), 'his answer');
    s.unmount();
  }, 20_000);
});
