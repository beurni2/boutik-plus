import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SOperations, type ZoneConsole } from '../src/operations/screen';
import { bureauRevendeuses, ongletVentes, pageRevendeuse } from './revendeuses-nav';
import { bureauParametres, onglet } from './parametres-nav';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 4b, « Revendeuses » (pack F-43 to F-47) ═══
 *
 * The desk he lands on: two tabs, the accounts as a list, her own page with
 * the acts of her state, the sales board whose lines open her page. (Phase 4c:
 * « Aider une cliente », once its third tab, is a tab of Paramètres; the one-
 * code-at-a-time law is walked here ACROSS the two rooms.) The four
 * questions, on his own taps: the tree survives every one · each act is
 * present, pressable and reaches the door with her id on key C · an act that
 * cannot be taken back quietly asks first, and its « Annuler » sends nothing ·
 * he reaches the next step (the code, her new state, her page, back to the tab).
 *
 * ⚠ Every Shop+ answer below is a form Shop+'s own suite recorded (the
 * harness fails a walk whose stand-in says anything else). « Rouvrir l'accès »
 * and « Voir le code » have no recorded form, so they are walked against the
 * real Shop+ Worker in `rendu-revendeuses-r2.e2e.test.tsx`.
 *
 * Bound: it says nothing about how the desk looks.
 */

const OPS = 'cle-ops';
const CLE_C = 'cle-c-r2';
const CODE_CLIENTE = 'SPR-ABCD-EFGH-IJKL-MNOP';

const compte = (accountId: string, name: string, state: string, pending = false) => ({
  accessCodePending: pending,
  accessCodeRevelable: pending,
  accountId,
  createdAt: '2026-12-01T08:00:00.000Z',
  email: `${accountId}@exemple.bf`,
  name,
  phone: '+22670112233',
  state,
});
const AWA = compte('rs-0001', 'Awa', 'active');
const FATI = compte('rs-0002', 'Fati', 'pending_access', true);
const MARIAM = compte('rs-0003', 'Mariam', 'paused');
const SALIF = compte('rs-0004', 'Salif', 'pending_access');

interface Etat {
  comptes: Record<string, unknown>[];
  comptesEnPanne: boolean;
  pauseRefusee: boolean;
  /** The pause door unreachable (an outage of the platform's own). */
  pauseEnPanne: boolean;
  /** The ids the board has a line for (an account may have left the roster). */
  suivi: Record<string, unknown>[];
}

function livre(etat: Etat): Route[] {
  const cle = (h: Record<string, string>): boolean => h['authorization'] === `Bearer ${CLE_C}`;
  return [
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
    (path, _b, _s, h) => {
      if (path !== '/reseller/accounts') return null;
      if (!cle(h)) return { status: 401, json: { error: 'unauthorized' } };
      // an outage of the platform's own (500 and more) is the network's
      if (etat.comptesEnPanne) return { status: 503, json: {} };
      return { status: 200, json: { ok: true, accounts: etat.comptes } };
    },
    (path, _b, _s, h) => {
      if (path !== '/reseller/suivi') return null;
      if (!cle(h)) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { ok: true, total: etat.suivi.length, lignes: etat.suivi } };
    },
    (path, body, _s, h) => {
      if (path !== '/reseller/accounts/access-code') return null;
      if (!cle(h)) return { status: 401, json: { error: 'unauthorized' } };
      const id = String(body?.['accountId'] ?? '');
      const c = etat.comptes.find((r) => r['accountId'] === id);
      if (c === undefined) return { status: 404, json: { ok: false, reason: 'not_found' } };
      if (c['state'] !== 'pending_access') return { status: 409, json: { ok: false, reason: 'not_pending' } };
      etat.comptes = etat.comptes.map((r) => (r === c ? { ...r, accessCodePending: true, accessCodeRevelable: true } : r));
      return { status: 200, json: { ok: true, accountId: id, code: `SPA-${id.toUpperCase()}-0001` } };
    },
    (path, body, _s, h) => {
      if (path !== '/reseller/accounts/pause') return null;
      if (!cle(h)) return { status: 401, json: { error: 'unauthorized' } };
      const id = String(body?.['accountId'] ?? '');
      if (etat.pauseEnPanne) return { status: 503, json: {} };
      // The book says no (the only refusal Shop+ recorded); the stand-in moves
      // her as the book had already moved her, so the re-read corrects the page.
      if (etat.pauseRefusee) {
        etat.comptes = etat.comptes.map((r) => (r['accountId'] === id ? { ...r, state: 'paused' } : r));
        return { status: 409, json: { ok: false, reason: 'wrong_state', state: 'pending_access' } };
      }
      etat.comptes = etat.comptes.map((r) => (r['accountId'] === id ? { ...r, state: 'paused' } : r));
      return { status: 200, json: { ok: true, accountId: id, state: 'paused' } };
    },
    // A forgotten password: Shop+ has not recorded that door's answers, so it
    // is only ever out of order here (walked for real in the e2e beside this).
    (path) => (path === '/reseller/accounts/recovery-code' ? { status: 503, json: {} } : null),
    // A buyer's way back (COMPTE-CLIENTE-2), by the Worker's recorded answer.
    (path, _b, _s, h) => {
      if (path !== '/buyer/accounts/recovery-code') return null;
      if (!cle(h)) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { ok: true, code: CODE_CLIENTE, expiresAt: '2026-12-15T08:00:00.000Z' } };
    },
  ];
}

const ligne = (accountId: string, name: string, state: string, ventes: number) => ({
  accountId, incomplet: false, name, netFcfa: ventes * 1_500, state, ventes,
});

function etatDepart(): Etat {
  return {
    comptes: [AWA, FATI, MARIAM, SALIF],
    comptesEnPanne: false,
    pauseRefusee: false,
    pauseEnPanne: false,
    suivi: [ligne('rs-0003', 'Mariam', 'paused', 2), ligne('rs-0001', 'Awa', 'active', 1), ligne('rs-0002', 'Fati', 'pending_access', 0)],
  };
}

/** Holds one path's answers until released — the answer still comes from the routes. */
function tenir(chemin: string): () => void {
  const repondre = globalThis.fetch;
  let lacher: () => void = () => {};
  const tenue = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (new URL(url, 'http://x').pathname === chemin) await tenue;
    return repondre(url, init);
  }) as unknown as typeof globalThis.fetch;
  return lacher;
}

const ecran = (zone: ZoneConsole = 'revendeuses') => <SOperations zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />;

async function bureau(zone: ZoneConsole = 'revendeuses'): Promise<Screen> {
  const screen = await mountEcran(ecran(zone));
  if (zone === 'parametres') await bureauParametres(screen);
  else await bureauRevendeuses(screen);
  await screen.settle();
  return screen;
}

/** He walks to another room of the desk through the menu, as the console does it. */
async function vers(screen: Screen, zone: 'revendeuses' | 'parametres'): Promise<void> {
  await screen.rerender(ecran(zone));
  await screen.settle();
  if (zone === 'parametres') await bureauParametres(screen);
  else await bureauRevendeuses(screen);
}

/** Paramètres › « Aider une cliente »: her number, « Créer le code », his yes. */
async function codeCliente(screen: Screen): Promise<void> {
  await onglet(screen, 'Aider une cliente');
  await screen.type('70 12 34 56', 'Numéro de la cliente');
  await screen.press('Créer le code');
  await screen.press('Oui, créer le code');
  await screen.settle();
}

const envoyes = (w: { calls: { path: string; body: Record<string, unknown> | null }[] }, chemin: string) =>
  w.calls.filter((c) => c.path === chemin).map((c) => c.body);

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('F-43 — he lands on the accounts: two tabs, one row per account, no act on the list', () => {
  it('both choices are on screen at once, the list says who, her state, when and whether a code waits', async () => {
    wire(livre(etatDepart()));
    const screen = await bureau();
    for (const o of ['Comptes', 'Ventes']) expect(screen.canPress(o), o).toBe(true);
    expect(screen.canPress('Aider une cliente'), 'its door lives in Paramètres now').toBe(false);
    expect(screen.shows('Chaque compte, son état.')).toBe(true);
    for (const n of ['Awa', 'Fati', 'Mariam', 'Salif']) expect(screen.canPress(n), n).toBe(true);
    expect(screen.shows('Accès ouvert')).toBe(true);
    expect(screen.shows('Accès coupé')).toBe(true);
    expect(screen.shows('Attend son code')).toBe(true);
    expect(screen.shows('Inscrite le 1er déc. 2026')).toBe(true);
    expect(screen.shows('rs-0001 · +22670112233'), 'her number on her row, as the roster always said it').toBe(true);
    expect(screen.shows('Code déjà donné, pas encore utilisé'), 'Fati holds a code she has not typed').toBe(true);
    // The acts live on her page now: the list asks nothing of the door.
    for (const a of ["Couper l'accès", "Rouvrir l'accès", 'Donner son code', 'Donner un nouveau code', 'Voir le code']) {
      expect(screen.canPress(a), `${a} is on her page, not on the list`).toBe(false);
    }
    screen.unmount();
  });

  it('her row opens her page (her number, her state, her sales); « Retour » brings the list back on the same tab', async () => {
    wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Mariam');
    expect(screen.shows('rs-0003 · +22670112233'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Accès coupé')).toBe(true);
    expect(screen.shows('2 vente(s) · 3'), 'her line of the board, on her page').toBe(true);
    expect(screen.canPress('Comptes'), 'a page one step down shows no tabs').toBe(false);
    expect(screen.canPress('Awa'), 'the list has left').toBe(false);
    await screen.press('Retour');
    expect(screen.canPress('Awa')).toBe(true);
    expect(screen.canPress('Comptes')).toBe(true);
    screen.unmount();
  });

  it('an unreadable roster says so with « Réessayer », and pressing it reads again and shows the accounts', async () => {
    const etat = etatDepart();
    etat.comptesEnPanne = true;
    const w = wire(livre(etat));
    const screen = await bureau();
    expect(screen.shows('Comptes illisibles pour le moment.'), JSON.stringify(screen.texts())).toBe(true);
    const avant = envoyes(w, '/reseller/accounts').length;
    etat.comptesEnPanne = false;
    await screen.press('Réessayer');
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts').length).toBe(avant + 1);
    expect(screen.canPress('Awa')).toBe(true);
    screen.unmount();
  });
});

describe('« Actualiser la liste » reads what the page shows', () => {
  it('on « Revendeuses » it reads the accounts and the sales again; in another room, neither', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    const lus = () => [envoyes(w, '/reseller/accounts').length, envoyes(w, '/reseller/suivi').length];
    const [comptes, ventes] = lus() as [number, number];
    await screen.press('Actualiser la liste');
    await screen.settle();
    expect(lus()).toEqual([comptes + 1, ventes + 1]);
    await screen.rerender(ecran('fournisseurs'));
    await screen.settle();
    await screen.press('Actualiser la liste');
    await screen.settle();
    expect(lus(), 'the sales cost Shop+ a read for each seller').toEqual([comptes + 1, ventes + 1]);
    screen.unmount();
  });
});

describe('F-46 — « Couper l\'accès » asks once, says what it does, and her page follows the book', () => {
  it('the first tap only asks; « Annuler » sends nothing; « Oui » sends her id on key C; her page then offers « Rouvrir »', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    await screen.press("Couper l'accès");
    expect(screen.shows('Ses ventes passées et ses gains restent.')).toBe(true);
    expect(screen.shows("Couper l'accès ferme aussi sa boutique")).toBe(true);
    expect(envoyes(w, '/reseller/accounts/pause')).toEqual([]);
    await screen.press('Annuler');
    expect(screen.canPress("Oui, couper l'accès")).toBe(false);
    expect(envoyes(w, '/reseller/accounts/pause')).toEqual([]);
    await screen.press("Couper l'accès");
    await screen.press("Oui, couper l'accès");
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts/pause')).toEqual([{ accountId: 'rs-0001' }]);
    expect(w.calls.find((c) => c.path === '/reseller/accounts/pause')?.headers['authorization']).toBe(`Bearer ${CLE_C}`);
    expect(screen.shows('Accès coupé')).toBe(true);
    expect(screen.canPress("Rouvrir l'accès"), 'the next step is his: the way back').toBe(true);
    screen.unmount();
  });

  it('a question never outlives her state: the book refuses, he asks again while it is re-read, and the question folds', async () => {
    const etat = etatDepart();
    etat.pauseRefusee = true;
    const w = wire(livre(etat));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    const lacher = tenir('/reseller/accounts');
    await screen.press("Couper l'accès");
    await screen.press("Oui, couper l'accès");
    await screen.settle();
    // The refusal is said, and the act is free again while the roster is re-read.
    expect(screen.shows("Ça n'a pas abouti. Réessayez.")).toBe(true);
    await screen.press("Couper l'accès");
    expect(screen.canPress("Oui, couper l'accès")).toBe(true);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.canPress("Oui, couper l'accès"), 'she is already cut: a yes left over would send a cut the book refuses').toBe(false);
    expect(screen.canPress("Rouvrir l'accès")).toBe(true);
    expect(screen.shows("Ça n'a pas abouti. Réessayez."), 'no « Réessayez » under an act she no longer has').toBe(false);
    expect(envoyes(w, '/reseller/accounts/pause')).toEqual([{ accountId: 'rs-0001' }]);
    screen.unmount();
  });
});

describe('F-45 — her code: given in one tap when none waits, a new one asks first, and the code stays above every page', () => {
  it('« Donner son code » (no code waiting) mints at once; the code shows above her page; every act waits for « C\'est noté »', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Salif');
    expect(screen.canPress('Donner un nouveau code'), 'nothing to replace').toBe(false);
    await screen.press('Donner son code');
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([{ accountId: 'rs-0004' }]);
    expect(screen.shows('SPA-RS-0004-0001')).toBe(true);
    expect(screen.shows("Code d'accès pour Salif · rs-0004")).toBe(true);
    expect(screen.shows("Notez d'abord le code"), 'the acts wait, in words').toBe(true);
    expect(screen.canPress('Donner un nouveau code')).toBe(false);
    expect(screen.canPress('Retour'), 'the way back never freezes').toBe(true);
    // The code stays above whichever page is open.
    await screen.press('Retour');
    await ongletVentes(screen);
    expect(screen.shows('SPA-RS-0004-0001')).toBe(true);
    await screen.press("C'est noté");
    expect(screen.shows('SPA-RS-0004-0001')).toBe(false);
    screen.unmount();
  });

  it('after « C\'est noté » her page says at once that a code waits, while the roster is still being read again', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Salif');
    // The roster's read after the code is held: the moment the daily check once fell into.
    const lacher = tenir('/reseller/accounts');
    await screen.press('Donner son code');
    await screen.settle();
    expect(screen.shows('SPA-RS-0004-0001')).toBe(true);
    await screen.press("C'est noté");
    expect(screen.canPress('Donner son code'), 'a tap here would make a second code without asking, and kill the first').toBe(false);
    expect(screen.canPress('Voir le code')).toBe(true);
    expect(screen.canPress('Donner un nouveau code')).toBe(true);
    expect(screen.shows('Code déjà donné, pas encore utilisé')).toBe(true);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.canPress('Voir le code'), 'the book, read again, says the same').toBe(true);
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([{ accountId: 'rs-0004' }]);
    screen.unmount();
  });

  it('a code already waiting: « Donner un nouveau code » asks; « Annuler » sends nothing; « Oui » mints for HER', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Fati');
    expect(screen.canPress('Donner son code')).toBe(false);
    expect(screen.canPress('Voir le code')).toBe(true);
    await screen.press('Donner un nouveau code');
    expect(screen.shows("l'ancien ne marchera plus")).toBe(true);
    await screen.press('Annuler');
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([]);
    await screen.press('Donner un nouveau code');
    await screen.press('Oui, un nouveau code');
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([{ accountId: 'rs-0002' }]);
    expect(screen.shows('SPA-RS-0002-0001')).toBe(true);
    screen.unmount();
  });

  it('her code used while « Donner un nouveau code » is asked on her open page: the question folds, nothing is sent', async () => {
    const etat = etatDepart();
    const w = wire(livre(etat));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Fati');
    // She types her code in her own app: the book has her in, his screen does not know yet.
    etat.comptes = etat.comptes.map((r) => (r['accountId'] === 'rs-0002' ? { ...r, state: 'active', accessCodePending: false, accessCodeRevelable: false } : r));
    await screen.press('Donner un nouveau code');
    const lacher = tenir('/reseller/accounts');
    await screen.press('Oui, un nouveau code');
    await screen.settle();
    // The book refused (she is no longer waiting); while it is re-read he asks again.
    await screen.press('Donner un nouveau code');
    expect(screen.canPress('Oui, un nouveau code')).toBe(true);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.canPress('Oui, un nouveau code'), 'a yes left over would kill the code she just used').toBe(false);
    expect(screen.canPress("Couper l'accès"), 'her page says what her book says: she is in').toBe(true);
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([{ accountId: 'rs-0002' }]);
    screen.unmount();
  });

  it('walking to another room and back keeps the live code and her page — the room hides pixels, never facts', async () => {
    wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Salif');
    await screen.press('Donner son code');
    await screen.settle();
    expect(screen.shows('SPA-RS-0004-0001')).toBe(true);
    await screen.rerender(ecran('fournisseurs'));
    await screen.settle();
    expect(screen.shows('SPA-RS-0004-0001'), 'another room').toBe(false);
    await screen.rerender(ecran('revendeuses'));
    for (let i = 0; i < 50 && !screen.shows('SPA-RS-0004-0001'); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
      await screen.settle();
    }
    expect(screen.shows('SPA-RS-0004-0001'), 'back: the code he has not noted is still there').toBe(true);
    expect(screen.shows('rs-0004 · +22670112233') && screen.canPress('Retour') && !screen.canPress('Comptes'), 'and so is her page').toBe(true);
    screen.unmount();
  });
});

describe('F-47 — the sales board: exact counts in the board\'s order, each line opens her page', () => {
  it('lines in the board\'s order with their counts; a line opens her page; « Retour » comes back to « Ventes »', async () => {
    wire(livre(etatDepart()));
    const screen = await bureau();
    await ongletVentes(screen);
    const tx = screen.texts();
    const i = (n: string): number => tx.indexOf(n);
    expect(i('Mariam') < i('Awa') && i('Awa') < i('Fati'), JSON.stringify(tx)).toBe(true);
    expect(screen.shows('2 vente(s) · 3')).toBe(true);
    expect(screen.shows('Ventes confirmées et gains nets, par revendeuse.')).toBe(true);
    await pageRevendeuse(screen, 'Awa');
    expect(screen.shows('rs-0001 · +22670112233')).toBe(true);
    expect(screen.canPress("Couper l'accès")).toBe(true);
    await screen.press('Retour');
    expect(screen.shows('Ventes confirmées et gains nets, par revendeuse.'), 'back on the tab she was opened from').toBe(true);
    screen.unmount();
  });

  it('a board line whose account left the roster opens a page that says so, with « Retour »', async () => {
    const etat = etatDepart();
    etat.comptes = [AWA, FATI, SALIF];
    wire(livre(etat));
    const screen = await bureau();
    await ongletVentes(screen);
    await pageRevendeuse(screen, 'Mariam');
    expect(screen.shows("Ce compte n'est plus sur la liste."), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.canPress("Rouvrir l'accès")).toBe(false);
    await screen.press('Retour');
    expect(screen.canPress('Mariam')).toBe(true);
    screen.unmount();
  });
});

describe('one code at a time — hers or a buyer\'s — and one act at a time', () => {
  it('a buyer\'s code on screen holds every act on her page; « C\'est fait » frees them', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau('parametres');
    await codeCliente(screen);
    expect(screen.shows(CODE_CLIENTE)).toBe(true);
    await vers(screen, 'revendeuses');
    expect(screen.shows(CODE_CLIENTE), 'the buyer\'s code rides above the other desk too').toBe(true);
    expect(screen.texts().filter((x) => x === 'Oublier la clé sur cet appareil').length, 'key C\'s foot hides while a code is on screen').toBe(1);
    await pageRevendeuse(screen, 'Salif');
    expect(screen.shows(CODE_CLIENTE), 'the buyer\'s code stays above her page').toBe(true);
    expect(screen.canPress('Donner son code'), 'no second code while one is on screen').toBe(false);
    expect(screen.shows("Notez d'abord le code")).toBe(true);
    expect(envoyes(w, '/reseller/accounts/access-code')).toEqual([]);
    await screen.press('Retour');
    await screen.press('C’est fait');
    await pageRevendeuse(screen, 'Salif');
    expect(screen.canPress('Donner son code')).toBe(true);
    screen.unmount();
  });

  it('her code on screen holds « Créer le code » for a buyer', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Salif');
    await screen.press('Donner son code');
    await screen.settle();
    expect(screen.shows('SPA-RS-0004-0001')).toBe(true);
    await screen.press('Retour');
    await vers(screen, 'parametres');
    expect(screen.shows('SPA-RS-0004-0001'), 'her code rides above Paramètres too').toBe(true);
    await onglet(screen, 'Aider une cliente');
    await screen.type('70 12 34 56', 'Numéro de la cliente');
    expect(screen.canPress('Créer le code'), 'no second code while one is on screen').toBe(false);
    expect(screen.shows("Notez d'abord le code")).toBe(true);
    expect(envoyes(w, '/buyer/accounts/recovery-code')).toEqual([]);
    await screen.press("C'est noté");
    expect(screen.canPress('Créer le code')).toBe(true);
    screen.unmount();
  });

  it('a buyer\'s code on screen holds a seller\'s forgotten password too', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau('parametres');
    await codeCliente(screen);
    expect(screen.shows('Notez-le avant de changer de page : il ne s’affiche qu’une fois.')).toBe(true);
    await vers(screen, 'revendeuses');
    await pageRevendeuse(screen, 'Awa');
    expect(screen.canPress('Créer un code'), 'no second code while one is on screen').toBe(false);
    await screen.press('C’est fait');
    expect(screen.canPress('Créer un code')).toBe(true);
    expect(envoyes(w, '/reseller/accounts/recovery-code')).toEqual([]);
    screen.unmount();
  });

  it('a forgotten password: a second tap already on its way is not his yes; one yes sends her id once; no answer says to try again, and is let go once he leaves', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    const ECHEC = 'Le code n’a pas pu s’afficher. Réessayez : un nouveau code remplace l’ancien.';
    await screen.tapeAveugle('Créer un code');
    await screen.tapeAveugle('Oui, créer le code');
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts/recovery-code'), 'the end of a double tap made a code').toEqual([]);
    expect(screen.canPress('Annuler')).toBe(true);
    // Another act's question takes this one's place: one question at a time.
    await screen.press("Couper l'accès");
    expect(screen.canPress('Oui, créer le code')).toBe(false);
    await screen.press('Annuler');
    const lacher = tenir('/reseller/accounts/recovery-code');
    await screen.press('Créer un code');
    await screen.press('Oui, créer le code');
    await screen.settle();
    expect(screen.shows('Un instant…')).toBe(true);
    expect(screen.canPress('Créer un code') || screen.canPress("Couper l'accès"), 'an act on its way holds the others').toBe(false);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts/recovery-code')).toEqual([{ accountId: 'rs-0001' }]);
    expect(screen.texts()).toContain(ECHEC);
    // Its own words under its own act: her access was not touched.
    expect(screen.shows("Ça n'a pas abouti. Réessayez.")).toBe(false);
    expect(screen.canPress('Créer un code')).toBe(true);
    await screen.press('Retour');
    await pageRevendeuse(screen, 'Awa');
    expect(screen.shows(ECHEC), 'an old failure does not come back with her page').toBe(false);
    screen.unmount();
  });

  it('« Créer un code » reads her row again first: every act waits for that answer, in words, and leaving her page lets the question go', async () => {
    const etat = etatDepart();
    const w = wire(livre(etat));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    const lus = envoyes(w, '/reseller/accounts').length;
    const lacher = tenir('/reseller/accounts');
    await screen.press('Créer un code');
    expect(screen.shows('Un instant…'), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.canPress('Créer un code') || screen.canPress("Couper l'accès"), 'an act offered before her row is read').toBe(false);
    expect(screen.shows('jamais à un autre numéro.'), 'the question asked over the number read before').toBe(false);
    await screen.press('Retour');
    lacher();
    await screen.settle();
    await screen.settle();
    expect(envoyes(w, '/reseller/accounts')).toHaveLength(lus + 1);
    await pageRevendeuse(screen, 'Awa');
    expect(screen.canPress('Créer un code'), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows('jamais à un autre numéro.'), 'a question he had walked away from').toBe(false);
    screen.unmount();
  });

  it('an act on its way holds every act on every page, in words, and the way back stays open', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    const lacher = tenir('/reseller/accounts/pause');
    await screen.press("Couper l'accès");
    await screen.press("Oui, couper l'accès");
    await screen.settle();
    expect(screen.shows('Un instant…')).toBe(true);
    expect(screen.canPress("Couper l'accès")).toBe(false);
    expect(screen.canPress('Retour')).toBe(true);
    await screen.press('Retour');
    await pageRevendeuse(screen, 'Salif');
    expect(screen.canPress('Donner son code'), 'another account waits too').toBe(false);
    expect(screen.shows('Un instant…')).toBe(true);
    await screen.press('Retour');
    await vers(screen, 'parametres');
    await onglet(screen, 'Aider une cliente');
    await screen.type('70 12 34 56', 'Numéro de la cliente');
    expect(screen.canPress('Créer le code'), 'a buyer\'s code waits too').toBe(false);
    expect(screen.shows('Un instant…')).toBe(true);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.canPress('Créer le code')).toBe(true);
    expect(envoyes(w, '/reseller/accounts/pause')).toEqual([{ accountId: 'rs-0001' }]);
    expect(envoyes(w, '/buyer/accounts/recovery-code')).toEqual([]);
    screen.unmount();
  });

  it('a failure is said on the page that asked, and is let go once he leaves it', async () => {
    const etat = etatDepart();
    etat.pauseEnPanne = true;
    wire(livre(etat));
    const screen = await bureau();
    await pageRevendeuse(screen, 'Awa');
    await screen.press("Couper l'accès");
    await screen.press("Oui, couper l'accès");
    await screen.settle();
    // REPONSE-PERDUE — a 503 is an answer lost, not a no: the roster is read
    // again, and it still shows her access open.
    const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
    expect(screen.shows(RIEN)).toBe(true);
    await screen.press('Retour');
    await pageRevendeuse(screen, 'Awa');
    expect(screen.shows(RIEN), 'an old failure does not come back with her page').toBe(false);
    expect(screen.canPress("Couper l'accès")).toBe(true);
    screen.unmount();
  });

  it('what he typed for a buyer and the buyer\'s code both survive another room', async () => {
    const w = wire(livre(etatDepart()));
    const screen = await bureau('parametres');
    await onglet(screen, 'Aider une cliente');
    await screen.type('70 12 34 56', 'Numéro de la cliente');
    const champ = () => screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['value'] === '70 12 34 56');
    const revenir = async (): Promise<void> => {
      await screen.rerender(ecran('fournisseurs'));
      await screen.settle();
      await vers(screen, 'parametres');
    };
    await revenir();
    expect(champ().length, 'her number is still typed, on the tab he left').toBe(1);
    await screen.press('Créer le code');
    await screen.press('Oui, créer le code');
    await screen.settle();
    expect(envoyes(w, '/buyer/accounts/recovery-code')).toEqual([{ phone: '70 12 34 56' }]);
    await revenir();
    expect(screen.shows(CODE_CLIENTE), 'the code he has not given yet is still there').toBe(true);
    screen.unmount();
  });
});

describe('key C — its own door, and a refused key silences the desk', () => {
  it('a refused key says so and « Ressaisir la clé » brings the door back; a good key opens the accounts and the sales board', async () => {
    storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': 'une-vieille-cle' });
    wire(livre(etatDepart()));
    const screen = await bureau();
    expect(screen.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.")).toBe(true);
    expect(screen.canPress('Awa'), 'nothing behind a refused key').toBe(false);
    await screen.press('Ressaisir la clé');
    await screen.type(CLE_C);
    await screen.press('Ouvrir avec la clé Shop+');
    await screen.settle();
    expect(screen.canPress('Awa'), JSON.stringify(screen.texts())).toBe(true);
    // The good key reads the sales board too: « Ventes » is not left on the
    // refused key's answer.
    await ongletVentes(screen);
    expect(screen.shows('2 vente(s) · 3'), JSON.stringify(screen.texts())).toBe(true);
    // « Oublier la clé » takes it off this device: the door comes back EMPTY,
    // never showing the key he typed.
    // Key C's own foot comes first; the operator key's is at the console's foot.
    await screen.press('Oublier la clé sur cet appareil', 0);
    expect(screen.canPress('Ouvrir avec la clé Shop+')).toBe(true);
    const tape = screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['value'] === CLE_C);
    expect(tape.length, 'the forgotten key is not left in the field').toBe(0);
    // Typed again: until Shop+ answers for THIS key, nothing the forgotten
    // key read is shown, and no act on it is offered.
    const lacher = tenir('/reseller/accounts');
    await screen.type(CLE_C, 'Collez la clé Shop+');
    await screen.press('Ouvrir avec la clé Shop+');
    await screen.settle();
    expect(screen.canPress('Awa'), 'no roster before Shop+ answers for the new key').toBe(false);
    lacher();
    await screen.settle();
    await screen.settle();
    expect(screen.canPress('Awa')).toBe(true);
    screen.unmount();
  });
});
