import { beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, wire, type Route, type Screen } from './rendu';
import { retenir } from './retenir';
import { livreFondsSubstitut, reclamation, type ReclamationStockee } from './livre-fonds-substitut';
import { poserActe } from '../src/colis-perdu/acte';
import {
  ACTUALISER, CLE_C, PANNE, PAS_A_JOUR, REFUSES, SERA, SHOP, SIGNALEES, T, attendre, boutik, bureau, confiee, couper, envoyes, fois, laisser, perdreLaReponse, preparerBureau, sera, shop, uneMinute,
} from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — answers that cross, or never come: his other rooms ═══
 *
 * « Fournisseurs », « Incidents », « Revendeuses » and « Fonds », under the
 * rule « Livraisons » keeps (`rendu-lectures-croisees.test.tsx`): an answer
 * asked before his act never puts back what he has just changed, a list that
 * does not come leaves him the one he was reading, said to be old, and « on ne
 * sait pas » is never said over a list read since.
 *
 * His own desk, left open (`bureau-ouvert.tsx`). Shop+'s accounts answer in
 * the forms it recorded, judged by the harness; the fund's book is the
 * stand-in certified against the real one (`livre-fonds-substitut.ts`).
 * Bound: nothing here claims how anything LOOKS.
 */

const PASSE = "Pas de réponse, mais c'est bien passé.";
const INCONNU = "Pas de réponse, et la console n'a pas pu relire.";

preparerBureau();

describe('« Fournisseurs »', () => {
  const CODES = '/fulfillment/supplier-codes';
  const CARTES = '/fulfillment/supplier-contacts';
  const SES_LISTES = 'http://offer.test/fulfillment/supplier-c';
  const MOUSSA = { supplierId: 'moussa', nom: 'Moussa Traoré' };
  const ouvrir = async () => {
    const b = boutik();
    wire([b.route, PANNE]);
    const s = await mountEcran(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'his list');
    return { b, s };
  };

  it('the answer to his cut is lost, and the list read after it does not come; the one he asked for himself has: it says what became of it', async () => {
    const { b, s } = await ouvrir();
    await s.press('Fatou Sawadogo');
    await s.press("Couper l'accès");
    await attendre(s, () => s.canPress("Oui, couper l'accès"), 'the question');
    perdreLaReponse('/fulfillment/supplier-code/revoke');
    const route = retenir({ base: SES_LISTES });
    await s.press("Oui, couper l'accès");
    await route.relacher('/fulfillment/supplier-code/revoke');
    await attendre(s, () => route.enRoute(CODES) === 1, 'his list, read after the cut');
    await s.press(ACTUALISER);
    await route.relacher(CODES, 'dernier');
    await route.relacher(CARTES, 'dernier');
    await attendre(s, () => s.shows('Accès coupé'), 'the list he asked for');
    b.muettes.add(CODES);
    route.finir();
    await attendre(s, () => s.shows(PASSE) || s.shows(INCONNU), 'what became of his cut');
    expect(s.shows(INCONNU), 'the list he sees says it').toBe(false);
    expect(s.shows('Accès coupé')).toBe(true);
    s.unmount();
  }, 20_000);

  it('an older list, landing last, changes nothing', async () => {
    const { b, s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: SES_LISTES });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute(CODES) === 1 && lente.enRoute(CARTES) === 1, 'the first answer, on its way');
    lente.laisserPasser();
    b.admis.push(MOUSSA);
    await s.press(ACTUALISER);
    await attendre(s, () => s.canPress('Moussa Traoré'), 'the newer list');
    lente.finir();
    await laisser(s);
    expect(s.canPress('Moussa Traoré')).toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('an older read that gives nothing says nothing of the list, while a newer one is on its way', async () => {
    const { b, s } = await ouvrir();
    const route = retenir({ base: SES_LISTES });
    await s.press(ACTUALISER);
    await attendre(s, () => route.enRoute(CODES) === 1, 'the first');
    await s.press(ACTUALISER);
    await attendre(s, () => route.enRoute(CODES) === 2, 'and the newer one');
    b.muettes.add(CODES);
    await route.relacher(CODES);
    await route.relacher(CARTES);
    await laisser(s);
    expect(s.shows(PAS_A_JOUR), 'the newer one is still to come').toBe(false);
    b.muettes.clear();
    b.admis.push(MOUSSA);
    route.finir();
    await attendre(s, () => s.canPress('Moussa Traoré'), 'the newer list');
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('the newest gives nothing: an older answer, newer than what he sees, is shown when it lands', async () => {
    const { b, s } = await ouvrir();
    b.admis.push(MOUSSA);
    const lente = retenir({ auRetour: true, base: SES_LISTES });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute(CODES) === 1 && lente.enRoute(CARTES) === 1, 'the first answer, on its way');
    lente.laisserPasser();
    b.muettes.add(CODES);
    await s.press(ACTUALISER);
    await attendre(s, () => s.shows(PAS_A_JOUR), 'the newest, without an answer');
    lente.finir();
    await attendre(s, () => s.canPress('Moussa Traoré'), 'the answer that did come');
    s.unmount();
  }, 20_000);
});

describe('« À vérifier », in « Incidents »: the payment messages Shop+ refused', () => {
  const DEUX = '2 messages de paiement refusés à lire';
  const PAS_RELU = "Ce nombre n'a pas pu être relu. Il a peut-être changé depuis.";
  const JAMAIS_LU = "Le nombre de messages de paiement refusés n'a pas pu être lu.";
  const ouvrir = async (refuses: number, muette = false) => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
    const { livre, route } = shop();
    livre.signalees = ['ord-b1'];
    livre.refuses = refuses;
    if (muette) livre.muettes.add(REFUSES);
    wire([sera().route, boutik().route, route, PANNE]);
    const s = await mountEcran(bureau('incidents'));
    await attendre(s, () => s.shows('Une commande à vérifier'), 'what Shop+ flags');
    return { livre, s };
  };

  it('a minute that brings his orders without that count keeps the last one, and says it was not read again', async () => {
    const { livre, s } = await ouvrir(2);
    expect(s.shows(DEUX)).toBe(true);
    livre.muettes.add(REFUSES);
    livre.signalees = ['ord-b1', 'ord-b2'];
    await uneMinute(s);
    expect(s.shows('2 commandes à vérifier'), 'the orders did come').toBe(true);
    expect(s.shows(DEUX), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(fois(s, PAS_RELU), 'said once').toBe(1);
    expect(s.shows(JAMAIS_LU), 'it was read').toBe(false);
    await uneMinute(s);
    expect(s.shows(DEUX) && s.shows(PAS_RELU), 'and the minute after').toBe(true);
    livre.muettes.clear();
    livre.refuses = 3;
    await uneMinute(s);
    expect(s.shows('3 messages de paiement refusés à lire')).toBe(true);
    expect(s.shows(PAS_RELU)).toBe(false);
    s.unmount();
  }, 20_000);

  ([['never read', true], ['read at nothing, then not read again', false]] as const).forEach(([quoi, muette]) => {
    it(`${quoi}: no number is made up, and it is said that it was not read`, async () => {
      const { livre, s } = await ouvrir(0, muette);
      livre.muettes.add(REFUSES);
      await uneMinute(s);
      expect(s.shows(JAMAIS_LU)).toBe(true);
      expect(s.texts().filter((x) => /paiement refusés? à lire/.test(x) || x === PAS_RELU)).toEqual([]);
      s.unmount();
    }, 20_000);
  });
});

describe('« Colis perdu en route », in « Incidents »', () => {
  const DECLARER = 'Déclarer ce colis perdu';
  const VIDE = "Aucun coursier n'a de colis en main en ce moment.";
  const PAS_LUES = "Les courses n'ont pas pu être lues chez Séra. Réessayez.";
  const SANS_CLE = "Pour déclarer un colis perdu, tapez d'abord la clé Séra dans « Livraisons ».";
  const PERDU = '/ops/colis/perdu';
  beforeEach(() => poserActe(null));

  const ouvrir = async () => {
    const { livre, route } = sera();
    livre.confiees = [confiee('ord-7', 'rider-awa', 'asg-awa')];
    livre.partis.add('ord-7');
    livre.tient = { 'rider-awa': ['ord-7'] };
    const w = wire([route, boutik().route, PANNE]);
    const s = await mountEcran(bureau('incidents'));
    await attendre(s, () => s.canPress(DECLARER), 'the parcel in her hands');
    return { livre, w, s };
  };
  const declarer = async (s: Screen): Promise<void> => {
    await s.press(DECLARER);
    await s.type('12000', 'Commande ORD7 · montant en FCFA');
    await s.press('Continuer');
    await s.press('Oui, déclarer perdu');
  };

  it('a minute Séra did not answer takes no parcel away from him, and says the list is old', async () => {
    const { livre, s } = await ouvrir();
    const reparer = couper(SERA);
    await uneMinute(s);
    expect(s.canPress(DECLARER), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(fois(s, PAS_A_JOUR), 'said once').toBe(1);
    expect(s.shows(PAS_LUES)).toBe(false);
    reparer();
    livre.confiees = [];
    livre.tient = {};
    await uneMinute(s);
    expect(s.shows(VIDE), 'then what Séra says').toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a first list Séra did not give is a failed one: there is nothing to call old', async () => {
    const { route } = sera();
    wire([route, boutik().route, PANNE]);
    couper(SERA);
    const s = await mountEcran(bureau('incidents'));
    await attendre(s, () => s.shows(PAS_LUES), 'the failed reading');
    await uneMinute(s);
    expect(s.shows(PAS_LUES)).toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('declared: neither a board asked before it, landing last, nor one that does not come ever offers that parcel again', async () => {
    const { livre, w, s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: `${SERA}/ops/board` });
    await uneMinute(s);
    expect(lente.enRoute('/ops/board'), 'the minute’s boards, on their way').toBeGreaterThan(0);
    lente.laisserPasser();
    await declarer(s);
    await attendre(s, () => s.shows('Séra a déclaré le colis perdu.'), 'Séra’s answer');
    livre.muettes.add('/ops/board');
    await s.press('Fermer');
    await attendre(s, () => s.shows(PAS_LUES), 'the list after it did not come');
    lente.finir();
    await laisser(s);
    expect(s.canPress(DECLARER), 'the board from before').toBe(false);
    expect(s.shows(PAS_A_JOUR), 'nor that list, said to be old').toBe(false);
    livre.muettes.clear();
    await uneMinute(s);
    expect(s.shows(VIDE)).toBe(true);
    expect(envoyes(w, PERDU)).toHaveLength(1);
    s.unmount();
  }, 20_000);

  it('declared, and the board asked before it lands while he reads Séra’s answer: once he closes it, that parcel is never offered while the new list is on its way', async () => {
    const { s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: `${SERA}/ops/board` });
    await uneMinute(s);
    await declarer(s);
    await attendre(s, () => s.shows('Séra a déclaré le colis perdu.'), 'Séra’s answer');
    while (lente.enRoute('/ops/board') > 0) await lente.relacher('/ops/board');
    await laisser(s);
    await s.press('Fermer');
    await attendre(s, () => lente.enRoute('/ops/board') === 1, 'the list after it');
    expect(s.canPress(DECLARER), 'the board from before').toBe(false);
    lente.finir();
    await attendre(s, () => s.shows(VIDE), 'then what Séra says');
    s.unmount();
  }, 20_000);

  it('a key Séra refuses: an answer asked before it, landing last, does not bring the list back', async () => {
    const { livre, s } = await ouvrir();
    livre.muettes.add('/ops/board');
    await uneMinute(s);
    livre.muettes.clear();
    const lente = retenir({ auRetour: true, base: `${SERA}/ops/board` });
    await s.press('Réessayer');
    await attendre(s, () => lente.enRoute('/ops/board') === 1, 'an answer to the old key, on its way');
    lente.laisserPasser();
    livre.cle = 'cle-changee';
    await s.press('Réessayer');
    await attendre(s, () => s.shows(SANS_CLE), 'the key refused');
    lente.finir();
    await laisser(s);
    expect(s.shows(SANS_CLE)).toBe(true);
    expect(s.canPress(DECLARER)).toBe(false);
    s.unmount();
  }, 20_000);

  it('its answer lost, and he closes the page: a list that does not come is said failed, never the one from before', async () => {
    const { livre, s } = await ouvrir();
    perdreLaReponse(PERDU);
    await declarer(s);
    await attendre(s, () => s.shows("Séra n'a pas répondu."), 'nobody knows');
    livre.muettes.add('/ops/board');
    await s.press('Fermer');
    await attendre(s, () => s.shows(PAS_LUES), 'the failed reading');
    expect(s.canPress(DECLARER)).toBe(false);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('« Revendeuses »', () => {
  const COMPTES = '/reseller/accounts';
  const VENTES = '/reseller/suivi';
  const COUPER = "Couper l'accès";
  const ILLISIBLES = 'Comptes illisibles pour le moment.';
  const PAS_ABOUTI = "Ça n'a pas abouti. Réessayez.";
  const SUIVI_ILLISIBLE = 'Suivi illisible pour le moment.';
  const PARTIE_DE_LA_LISTE = "Ce compte n'est plus sur la liste.";

  /** Shop+'s accounts and their sales. `muettes`: the doors that give no answer. */
  const ouvrir = async () => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
    const livre = { inscrite: true, tel: '+22670112233', etat: 'active', ventes: 2, muettes: new Set<string>() };
    const route: Route = (path, body, _s, headers) => {
      if (!path.startsWith('/reseller/')) return null;
      if (livre.muettes.has(path)) return { status: 503, json: {} };
      if (headers['authorization'] !== `Bearer ${CLE_C}`) return { status: 401, json: { error: 'unauthorized' } };
      if (path === COMPTES) {
        const awa = { accessCodePending: false, accessCodeRevelable: false, accountId: 'rs-0001', createdAt: T, email: 'awa@exemple.test', name: 'Awa', phone: livre.tel, state: livre.etat };
        return { status: 200, json: { ok: true, accounts: (livre.inscrite ? [awa] : []) as never } };
      }
      if (path === VENTES) {
        return { status: 200, json: { ok: true, total: 1, lignes: [{ accountId: 'rs-0001', incomplet: false, name: 'Awa', netFcfa: 3_000, state: livre.etat, ventes: livre.ventes }] as never } };
      }
      if (path !== `${COMPTES}/pause`) return null;
      livre.etat = 'paused';
      return { status: 200, json: { ok: true, accountId: body?.['accountId'], state: 'paused' } };
    };
    const w = wire([route, boutik().route, PANNE]);
    const s = await mountEcran(bureau('revendeuses'));
    await attendre(s, () => s.canPress('Awa'), 'the accounts');
    return { livre, w, s };
  };
  const couperAcces = async (s: Screen): Promise<void> => {
    await s.press(COUPER);
    await s.press("Oui, couper l'accès");
  };

  it('« Actualiser la liste » without an answer takes nothing away, on her page and on both tabs, and says each list is old', async () => {
    const { livre, s } = await ouvrir();
    livre.muettes.add(COMPTES).add(VENTES);
    await s.press('Awa');
    await s.press(ACTUALISER);
    await laisser(s);
    expect(s.canPress(COUPER), `her page. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('2 ventes'), 'and her sales').toBe(true);
    expect(fois(s, PAS_A_JOUR), 'said once').toBe(1);
    await s.press('Retour');
    expect(s.canPress('Awa')).toBe(true);
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    await s.press('Ventes');
    expect(s.shows('2 ventes')).toBe(true);
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    livre.muettes.clear();
    livre.ventes = 4;
    await s.press(ACTUALISER);
    await attendre(s, () => s.shows('4 ventes'), 'an answer');
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    await s.press('Comptes');
    expect(s.canPress('Awa')).toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  ([
    ['the sales alone', VENTES, 0, 1],
    ['the accounts alone', COMPTES, 1, 0],
  ] as const).forEach(([quoi, muette, surComptes, surVentes]) => {
    it(`${quoi} not read again: said where they are drawn, and on her page, which draws both`, async () => {
      const { livre, s } = await ouvrir();
      livre.muettes.add(muette);
      await s.press(ACTUALISER);
      await laisser(s);
      expect(fois(s, PAS_A_JOUR), 'over « Comptes »').toBe(surComptes);
      await s.press('Awa');
      expect(fois(s, PAS_A_JOUR), 'on her page').toBe(1);
      await s.press('Retour');
      await s.press('Ventes');
      expect(fois(s, PAS_A_JOUR), 'over « Ventes »').toBe(surVentes);
      s.unmount();
    }, 20_000);
  });

  it('her access cut, then a list he asks for himself without an answer: the one read after his act is shown, said to be old', async () => {
    const { livre, s } = await ouvrir();
    await s.press('Awa');
    const route = retenir({ base: `${SHOP}${COMPTES}` });
    await couperAcces(s);
    await route.relacher(`${COMPTES}/pause`);
    await attendre(s, () => route.enRoute(COMPTES) === 1, 'the accounts, read after his act');
    await s.press(ACTUALISER);
    await attendre(s, () => route.enRoute(COMPTES) === 2, 'and his own');
    await route.relacher(COMPTES);
    await attendre(s, () => s.shows('Accès coupé'), 'what the book holds');
    livre.muettes.add(COMPTES);
    route.finir();
    await laisser(s);
    expect(s.shows('Accès coupé') && s.canPress("Rouvrir l'accès"), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    s.unmount();
  }, 20_000);

  it('her access cut: neither a list asked before it, landing last, nor one that does not come ever shows it open again', async () => {
    const { livre, s } = await ouvrir();
    await s.press('Awa');
    const lente = retenir({ auRetour: true, base: `${SHOP}${COMPTES}` });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute(COMPTES) === 1, 'the list from before, on its way');
    lente.laisserPasser();
    livre.muettes.add(COMPTES);
    await couperAcces(s);
    await attendre(s, () => s.shows(ILLISIBLES), 'the list after his act did not come');
    lente.finir();
    await laisser(s);
    expect(s.shows('Accès ouvert') || s.canPress(COUPER), 'the list from before').toBe(false);
    expect(s.shows(PAS_A_JOUR), 'nor that list, said to be old').toBe(false);
    livre.muettes.clear();
    await s.press('Réessayer');
    await attendre(s, () => s.shows('Accès coupé'), 'then what the book holds');
    s.unmount();
  }, 20_000);

  it('her access cut: neither the sales asked before it, landing last, nor ones that do not come ever show her line as it was', async () => {
    const { livre, s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: `${SHOP}${VENTES}` });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute(VENTES) === 1, 'the sales from before, on their way');
    lente.laisserPasser();
    livre.muettes.add(VENTES);
    await s.press('Awa');
    await couperAcces(s);
    await attendre(s, () => s.shows(SUIVI_ILLISIBLE), 'the sales after his act did not come');
    lente.finir();
    await laisser(s);
    await s.press('Retour');
    await s.press('Ventes');
    expect(s.shows('2 ventes'), 'her line from before').toBe(false);
    livre.muettes.clear();
    await s.press('Réessayer');
    await attendre(s, () => s.shows('Accès coupé'), 'then her line as it is');
    s.unmount();
  }, 20_000);

  ([['an older answer', false], ['an older silence', true]] as const).forEach(([quoi, muette]) => {
    it(`${quoi} about the sales, landing last, changes nothing`, async () => {
      const { livre, s } = await ouvrir();
      await s.press('Ventes');
      const lente = retenir({ auRetour: true, base: `${SHOP}${VENTES}` });
      if (muette) livre.muettes.add(VENTES);
      await s.press(ACTUALISER);
      await attendre(s, () => lente.enRoute(VENTES) === 1, 'the first answer, on its way');
      lente.laisserPasser();
      livre.muettes.clear();
      livre.ventes = 4;
      await s.press(ACTUALISER);
      await attendre(s, () => s.shows('4 ventes'), 'the newer sales');
      lente.finir();
      await laisser(s);
      expect(s.shows('4 ventes')).toBe(true);
      expect(s.shows(PAS_A_JOUR)).toBe(false);
      s.unmount();
    }, 20_000);
  });

  ([['Comptes', COMPTES, 'rs-0001'], ['Ventes', VENTES, '2 ventes']] as const).forEach(([onglet, porte, lu]) => {
    it(`the key forgotten while « ${onglet} » is on its way: what it read never shows under the next key`, async () => {
      const { s } = await ouvrir();
      const lente = retenir({ auRetour: true, base: `${SHOP}${porte}` });
      await s.press(ACTUALISER);
      await attendre(s, () => lente.enRoute(porte) === 1, 'read with that key');
      // The room's own key; the console's stands at the foot of the page.
      await s.press('Oublier la clé sur cet appareil', 0);
      await lente.relacher(porte);
      await laisser(s);
      await s.type(CLE_C, 'Collez la clé Shop+');
      await s.press('Ouvrir avec la clé Shop+');
      await attendre(s, () => lente.enRoute(porte) === 1, 'asked with the next one');
      if (onglet === 'Ventes') await s.press(onglet);
      expect(s.shows(lu)).toBe(false);
      lente.finir();
      await attendre(s, () => s.shows(lu), 'then what it reads');
      s.unmount();
    }, 20_000);
  });

  it('her account has left the list, and the next list does not come: her page says both', async () => {
    const { livre, s } = await ouvrir();
    await s.press('Awa');
    livre.inscrite = false;
    await s.press(ACTUALISER);
    await attendre(s, () => s.shows(PARTIE_DE_LA_LISTE), 'she is not on it');
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    livre.muettes.add(COMPTES);
    await s.press(ACTUALISER);
    await laisser(s);
    expect(s.shows(PARTIE_DE_LA_LISTE)).toBe(true);
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    s.unmount();
  }, 20_000);

  it('« Créer un code », and a list he asks for himself lands first: the question comes, over the number of that newer list', async () => {
    const { livre, s } = await ouvrir();
    await s.press('Awa');
    const lente = retenir({ auRetour: true, base: `${SHOP}${COMPTES}` });
    await s.press('Créer un code');
    await attendre(s, () => lente.enRoute(COMPTES) === 1, 'her row, on its way');
    lente.laisserPasser();
    livre.tel = '+22676000000';
    await s.press(ACTUALISER);
    await attendre(s, () => s.shows('+22676000000'), 'the list he asked for');
    lente.finir();
    await attendre(s, () => s.shows('Appelez-la au +22676000000'), 'the question');
    expect(s.shows(PAS_ABOUTI)).toBe(false);
    s.unmount();
  }, 20_000);

  it('« Créer un code » without an answer, while a list he asked for himself is still on its way: nothing is asked over the old number', async () => {
    const { livre, s } = await ouvrir();
    await s.press('Awa');
    const route = retenir({ base: `${SHOP}${COMPTES}` });
    await s.press('Créer un code');
    await attendre(s, () => route.enRoute(COMPTES) === 1, 'her row');
    await s.press(ACTUALISER);
    await attendre(s, () => route.enRoute(COMPTES) === 2, 'and his list');
    livre.muettes.add(COMPTES);
    await route.relacher(COMPTES);
    await attendre(s, () => s.shows(PAS_ABOUTI) || s.canPress('Oui, créer le code'), 'her row did not come');
    expect(s.canPress('Oui, créer le code')).toBe(false);
    livre.muettes.clear();
    route.finir();
    await laisser(s);
    expect(s.canPress('Créer un code'), 'his to press again').toBe(true);
    s.unmount();
  }, 20_000);

  it('« Créer un code » when her row cannot be read again: her page stays, said to be old, and nothing is asked over an old number', async () => {
    const { livre, w, s } = await ouvrir();
    await s.press('Awa');
    livre.muettes.add(COMPTES);
    await s.press('Créer un code');
    await laisser(s);
    expect(s.canPress('Créer un code'), `her page. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Oui, créer le code')).toBe(false);
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    expect(fois(s, PAS_ABOUTI), 'under what he pressed').toBe(1);
    livre.muettes.clear();
    await s.press('Créer un code');
    await attendre(s, () => s.shows('Appelez-la au +22670112233'), 'the question, over her number of today');
    expect(s.shows(PAS_A_JOUR) || s.shows(PAS_ABOUTI)).toBe(false);
    expect(envoyes(w, `${COMPTES}/recovery-code`)).toHaveLength(0);
    s.unmount();
  }, 20_000);
});

describe('« Fonds »', () => {
  const CLE_FONDS = 'cle-fonds';
  const LIVRE = 'http://fonds.test';
  const RECLAMATIONS = '/claims';
  const EXAMEN = '/claims/ord-cliente/advance';
  const PASSER = 'Passer en examen';
  const NE_REPOND_PAS = 'Le registre ne répond pas';
  const PAS_A_PAS = 'Une réclamation avance pas à pas, jamais en arrière.';
  const OUVERTE = { orderId: 'ord-cliente', faute: 'buyer', etat: 'opened', ouverteLe: T } as const;
  const EN_EXAMEN = reclamation({ ...OUVERTE, etat: 'under_review', examineeLe: T });

  /** The fund's book, one open claim in it: « Passer en examen » is the one act these walks make. */
  const ouvrir = async (fermees: readonly ReclamationStockee[] = []) => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = LIVRE;
    const livre = { cle: CLE_FONDS, claims: [reclamation(OUVERTE), ...fermees], muet: false };
    const route: Route = (path, body, search, headers) => {
      if (path !== '/fund' && !path.startsWith(RECLAMATIONS)) return null;
      if (livre.muet) return { status: 503, json: {} };
      if (body === null) return livreFondsSubstitut({ cle: livre.cle, claims: livre.claims, mode: 'pages' }).repondre(path, search.toString(), headers['authorization']);
      if (path !== EXAMEN) return null;
      if (livre.claims[0] === EN_EXAMEN) return { status: 409, json: { error: 'not_forward', from: 'under_review', to: 'under_review' } };
      livre.claims = [EN_EXAMEN, ...fermees];
      return { status: 200, json: { ok: true, state: 'under_review' } };
    };
    const w = wire([route, boutik().route, PANNE]);
    const s = await mountEcran(bureau('fonds'));
    await attendre(s, () => s.shows('ord-cliente'), 'the claims');
    return { livre, w, s };
  };
  const saPage = (s: Screen): Promise<void> => s.press('ord-cliente');
  /** Where the claim stands, as its row or its page says it. */
  const etat = (s: Screen): string | undefined => s.texts().find((x) => x === 'Ouverte' || x === 'En examen');

  it('« Actualiser la liste » without an answer takes no claim away, on the list and on its page, and says it is old until an answer comes', async () => {
    const { livre, s } = await ouvrir();
    livre.muet = true;
    await s.press(ACTUALISER);
    await laisser(s);
    expect(s.shows('ord-cliente'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(fois(s, PAS_A_JOUR), 'said once').toBe(1);
    expect(s.shows(NE_REPOND_PAS)).toBe(false);
    await saPage(s);
    expect(s.canPress(PASSER)).toBe(true);
    expect(fois(s, PAS_A_JOUR), 'on its page too').toBe(1);
    await s.press('Retour');
    livre.muet = false;
    await s.press(ACTUALISER);
    await attendre(s, () => !s.shows(PAS_A_JOUR), 'an answer');
    expect(s.shows('ord-cliente')).toBe(true);
    s.unmount();
  }, 20_000);

  it('a first reading that gave nothing is a failed one, and so is « Réessayer » after it', async () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = LIVRE;
    wire([boutik().route, PANNE]);
    const s = await mountEcran(bureau('fonds'));
    await attendre(s, () => s.shows(NE_REPOND_PAS), 'the failed reading');
    await s.press('Réessayer');
    await laisser(s);
    expect(s.shows(NE_REPOND_PAS)).toBe(true);
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a claim he has just moved on: neither the book asked before it, landing last, nor one that does not come ever shows it from before', async () => {
    const { livre, s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: LIVRE });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute(RECLAMATIONS) === 1 && lente.enRoute('/fund') === 1, 'the book from before, on its way');
    lente.laisserPasser();
    await saPage(s);
    const muet = retenir({ auRetour: true, base: `${LIVRE}${EXAMEN}` });
    await s.press(PASSER);
    await attendre(s, () => muet.enRoute(EXAMEN) === 1, 'the book did it');
    livre.muet = true;
    muet.finir();
    await attendre(s, () => s.shows(NE_REPOND_PAS), 'the book after his act did not come');
    livre.muet = false;
    lente.finir();
    await laisser(s);
    expect(etat(s) === 'Ouverte' || s.canPress(PASSER), 'the book from before').toBe(false);
    expect(s.shows(PAS_A_JOUR), 'nor that book, said to be old').toBe(false);
    await s.press('Réessayer');
    await attendre(s, () => etat(s) === 'En examen', 'then what the book holds');
    s.unmount();
  }, 20_000);

  it('a key the book refuses: its door opens, and the book from before is not left there as an old one', async () => {
    const { livre, s } = await ouvrir();
    livre.cle = 'cle-changee';
    await s.press(ACTUALISER);
    await attendre(s, () => s.canPress('Ouvrir le registre') || s.shows(PAS_A_JOUR), 'its answer');
    expect(s.canPress('Ouvrir le registre'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('ord-cliente')).toBe(false);
    s.unmount();
  }, 20_000);

  it('what the book refused him by name stays said when a book asked before his act lands', async () => {
    const { livre, s } = await ouvrir();
    const lente = retenir({ auRetour: true, base: `${LIVRE}/fund` });
    await s.press(ACTUALISER);
    await attendre(s, () => lente.enRoute('/fund') === 1, 'the book, on its way');
    await saPage(s);
    livre.claims = [EN_EXAMEN];
    await s.press(PASSER);
    await attendre(s, () => s.shows(PAS_A_PAS), 'moved on already, from another screen');
    lente.finir();
    await laisser(s);
    expect(s.shows(PAS_A_PAS), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  }, 20_000);

  it('a page of older claims, added to a book that is old: it is still said to be old', async () => {
    const fermees = Array.from({ length: 21 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return reclamation({ orderId: `ord-f${n}`, faute: 'buyer', etat: 'closed_no_payout', ouverteLe: T, fermeeLe: `2026-12-25T08:${n}:00.000Z` });
    });
    const { livre, s } = await ouvrir(fermees);
    expect(s.shows('ord-f01'), 'behind « plus anciennes »').toBe(false);
    livre.muet = true;
    await s.press(ACTUALISER);
    await laisser(s);
    livre.muet = false;
    await s.press('Voir les réclamations plus anciennes');
    await attendre(s, () => s.shows('ord-f01'), 'the older page');
    expect(fois(s, PAS_A_JOUR)).toBe(1);
    s.unmount();
  }, 20_000);

  it('« on ne sait pas », said on the list because he had left the claim’s page: the next book that comes takes it away', async () => {
    const { livre, w, s } = await ouvrir();
    await saPage(s);
    perdreLaReponse(EXAMEN);
    const route = retenir({ base: LIVRE });
    await s.press(PASSER);
    await s.press('Retour');
    await route.relacher(EXAMEN);
    await attendre(s, () => route.enRoute(RECLAMATIONS) === 1, 'the book, read again');
    livre.muet = true;
    route.finir();
    await attendre(s, () => s.shows(INCONNU), 'nobody knows');
    livre.muet = false;
    await s.press(ACTUALISER);
    await attendre(s, () => etat(s) === 'En examen', 'the book');
    expect(s.shows(INCONNU), 'it has been read since').toBe(false);
    expect(envoyes(w, EXAMEN)).toHaveLength(1);
    s.unmount();
  }, 20_000);

  it('the answer lost, and the book read after it does not come; the one he asked for himself has: it says what became of his act', async () => {
    const { livre, s } = await ouvrir();
    await saPage(s);
    perdreLaReponse(EXAMEN);
    const route = retenir({ base: LIVRE });
    await s.press(PASSER);
    await s.press('Retour');
    await route.relacher(EXAMEN);
    await attendre(s, () => route.enRoute(RECLAMATIONS) === 1, 'the book, read again');
    await s.press(ACTUALISER);
    await attendre(s, () => route.enRoute(RECLAMATIONS) === 2, 'and his own');
    await route.relacher('/fund', 'dernier');
    await route.relacher(RECLAMATIONS, 'dernier');
    // The book reads its closed claims once the open ones have come.
    await attendre(s, () => route.enRoute(RECLAMATIONS) === 2, 'its closed claims');
    await route.relacher(RECLAMATIONS, 'dernier');
    await attendre(s, () => etat(s) === 'En examen', 'the book he asked for');
    livre.muet = true;
    route.finir();
    await attendre(s, () => s.shows(PASSE) || s.shows(INCONNU), 'what became of his act');
    expect(s.shows(INCONNU), 'the book he sees says it').toBe(false);
    expect(etat(s) === 'En examen').toBe(true);
    s.unmount();
  }, 20_000);
});
