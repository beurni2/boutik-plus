import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { SOperations, type ZoneConsole } from '../src/operations/screen';
import { cheminDe, destinationDe, groupesConsole } from '../src/v2/cadre';
import { livreFondsSubstitut } from './livre-fonds-substitut';
import { bureauParametres, onglet } from './parametres-nav';
import { pageFournisseur } from './fournisseurs-nav';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 4c, « Paramètres » (pack F-79 to F-82) ═══
 *
 * His keys, one by one: whether this device keeps each, where it is typed
 * when it does not, « Vérifier cet accès » (the read that service already
 * answers, on that key alone), and the act that forgets it alone. Then the
 * services' last word, with its time and nothing else. (F-80 « Aider une
 * cliente » is walked in `rendu-clientes`, F-81's switch in
 * `rendu-limite-provisoire`; here only what is new around them.)
 *
 * The four questions, on his own taps: the tree survives every one · each
 * act is present, pressable, and reaches the right door with the right key ·
 * a read that gets no answer says so and can be asked again · he reaches the
 * next step (the answer, the door his key is typed at, the other room armed).
 *
 * ⚠ Every Shop+ and Séra answer is a form their own suites recorded (the
 * harness fails a walk whose stand-in says anything else). The fund is the
 * certified stand-in of its book. Bound: nothing here says how the desk looks.
 */

const OPS = 'cle-ops-p';
const CLE_C = 'cle-c-p';
const CLE_C2 = 'cle-c-p-neuve';
const SERA = 'cle-sera-p';
const FONDS = 'cle-fonds-p';
const PHOTOS = 'cle-photos-p';
const SLOTS = {
  ops: 'boutik.operateur.cle',
  c: 'boutik.livraisons.cle',
  sera: 'boutik.coursiers.cle',
  fonds: 'boutik.fonds.cle',
  photos: 'boutik.photos.cle',
} as const;
const TOUTES = { [SLOTS.ops]: OPS, [SLOTS.c]: CLE_C, [SLOTS.sera]: SERA, [SLOTS.fonds]: FONDS, [SLOTS.photos]: PHOTOS };

const VERIFIER = 'Vérifier cet accès';
const OUBLIER = 'Oublier la clé sur cet appareil';
const PAS_LU = 'Pas encore vérifié ici';
const ABSENTE = 'Pas sur cet appareil';
const GARDEE = 'Gardée sur cet appareil';
const SANS_LECTURE = 'Pas de vérification possible : le service des photos n’a qu’une porte, et elle efface.';
const C_REFUSEE = "Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.";
const OPS_REFUSEE = "Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau.";
const ACCEPTEE = /^A répondu à \d{1,2} h \d{2} : clé acceptée\.$/;
const REFUSEE = /^A répondu à \d{1,2} h \d{2} : clé refusée\.$/;
const RIEN = /^Pas de réponse claire à \d{1,2} h \d{2}\. Réessayez\.$/;

const PLANCHE_VIDE = { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} };
const AWA = {
  accessCodePending: false, accessCodeRevelable: false, accountId: 'rs-0001', createdAt: '2026-12-01T08:00:00.000Z',
  email: 'rs-0001@exemple.bf', name: 'Awa', phone: '+22670112233', state: 'active',
};
const MARIAM = 'Mariam Ouédraogo';

type Porte = 'ops' | 'c' | 'sera' | 'registre';
interface Etat {
  /** The key each service accepts today (a key rotated on the service side). */
  accepte: Record<Porte, string>;
  /** Services that answer nothing useful (an outage of their own). */
  panne: Set<Porte>;
}

function livres(etat: Etat): Route[] {
  const porte = (p: Porte, chemin: string, json: Record<string, unknown>): Route => (path, body, _s, h) => {
    if (path !== chemin || body !== null) return null;
    if (h['authorization'] !== `Bearer ${etat.accepte[p]}`) return { status: 401, json: { error: 'unauthorized' } };
    if (etat.panne.has(p)) return { status: 503, json: {} };
    return { status: 200, json };
  };
  const fonds = livreFondsSubstitut({ cle: FONDS, claims: [], mode: 'pages' }).route;
  return [
    // Boutik+ — his switch (the read « Vérifier » asks) and the board's reads.
    porte('ops', '/fulfillment/limite-provisoire', { ok: true, actif: false }),
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [{ supplierId: 'F-0012', name: MARIAM, phone: '70 11 22 33' }] } } : null),
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [{ supplierId: 'F-0012', mintedAt: '2026-12-01T08:00:00.000Z', revokedAt: '2026-12-10T08:00:00.000Z', revelable: true, commandesOuvertes: 0 }] } }
        : null,
    // Shop+ — the accounts book (the read « Vérifier » asks) and the board.
    porte('c', '/reseller/accounts', { ok: true, accounts: [AWA] }),
    porte('c', '/reseller/suivi', { ok: true, total: 0, lignes: [] }),
    (path, _b, _s, h) => {
      if (path !== '/buyer/accounts/recovery-code') return null;
      if (h['authorization'] !== `Bearer ${etat.accepte.c}`) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { ok: true, code: 'SPR-ABCD-EFGH-IJKL-MNOP', expiresAt: '2026-12-15T08:00:00.000Z' } };
    },
    // Séra — the riders list (two reads joined), the SOS strip, the lost parcels.
    porte('sera', '/ops/riders', { ok: true, riders: [] }),
    porte('sera', '/ops/rider-codes', { ok: true, codes: [] }),
    porte('sera', '/ops/alertes', { ok: true, alertes: [] }),
    porte('sera', '/ops/board', { ok: true, board: PLANCHE_VIDE }),
    // The fund — its register, as the certified stand-in reads it.
    (path, body, search, h) => {
      if (path !== '/fund' && path !== '/claims') return null;
      if (h['authorization'] !== `Bearer ${etat.accepte.registre}`) return { status: 401, json: { error: 'unauthorized' } };
      if (etat.panne.has('registre')) return { status: 503, json: {} };
      return fonds(path, body, search, h);
    },
  ];
}

const etatDepart = (): Etat => ({ accepte: { ops: OPS, c: CLE_C, sera: SERA, registre: FONDS }, panne: new Set() });

let cleOpsOubliee = 0;
const ecran = (zone: ZoneConsole = 'parametres') => (
  <SOperations zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => { cleOpsOubliee += 1; }} onIncidents={() => {}} onVoirCommande={() => {}} />
);

async function bureau(): Promise<Screen> {
  const screen = await mountEcran(ecran());
  await bureauParametres(screen);
  await screen.settle();
  return screen;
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

/** Holds one path's answers for ONE key only — another key's request passes. */
function tenirCle(chemin: string, cle: string): () => void {
  const repondre = globalThis.fetch;
  let lacher: () => void = () => {};
  const tenue = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (new URL(url, 'http://x').pathname === chemin && h['Authorization'] === `Bearer ${cle}`) await tenue;
    return repondre(url, init);
  }) as unknown as typeof globalThis.fetch;
  return lacher;
}

const lus = (w: Wire, chemin: string) => w.calls.filter((c) => c.path === chemin && c.method === 'GET');
const lignes = (screen: Screen, motif: RegExp) => screen.texts().filter((x) => motif.test(x));
const fois = (screen: Screen, texte: string) => screen.texts().filter((x) => x === texte).length;

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
  cleOpsOubliee = 0;
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the menu — « Paramètres » is his, last in Gestion', () => {
  it('an operator finds it after « Incidents »; a supplier never sees it; it opens the operator desk on its own room', () => {
    const gestion = (op: boolean) => groupesConsole(op).find((g) => g.liens.some((l) => l.cle === 'finances'))?.liens.map((l) => l.cle);
    expect(gestion(true)).toEqual(['finances', 'incidents', 'parametres']);
    expect(gestion(false)).toEqual(['finances']);
    expect(cheminDe('parametres')).toEqual({ tab: 'operations', zone: 'parametres' });
    expect(destinationDe('operations', 'parametres')).toBe('parametres');
  });
});

describe('F-79 — « Accès et sécurité »: five keys, each on its own', () => {
  it('opens on his keys in the pack order, each said kept or not, no key ever on screen, nothing asked until he asks', async () => {
    storage(TOUTES);
    const w = wire(livres(etatDepart()));
    const screen = await bureau();
    const t = screen.texts();
    const ordre = ["Votre clé d'opérateur", 'Clé Shop+', 'Votre clé Séra', 'Clé du fonds', 'Clé des photos'].map((n) => t.indexOf(n));
    expect(ordre.every((i) => i >= 0), JSON.stringify(t)).toBe(true);
    expect([...ordre].sort((a, b) => a - b), 'the pack order').toEqual(ordre);
    expect(fois(screen, GARDEE)).toBe(5);
    for (const cle of [OPS, CLE_C, SERA, FONDS, PHOTOS]) {
      expect(t.some((x) => x.includes(cle)), `${cle} is never drawn`).toBe(false);
    }
    expect(fois(screen, PAS_LU), 'four keys can be checked; none was').toBe(4);
    expect(screen.shows(SANS_LECTURE), 'the photo key says why it cannot be checked').toBe(true);
    expect(fois(screen, VERIFIER) + 0).toBe(4);
    // Opening the room asks nothing new: no riders list, no fund register, no switch.
    expect(lus(w, '/ops/riders')).toEqual([]);
    expect(lus(w, '/fund')).toEqual([]);
    expect(lus(w, '/claims')).toEqual([]);
    expect(lus(w, '/fulfillment/limite-provisoire')).toEqual([]);
    screen.unmount();
  });

  it('« Vérifier cet accès » asks that service alone, on that key alone, and says its answer with the time it came', async () => {
    storage(TOUTES);
    const w = wire(livres(etatDepart()));
    const screen = await bureau();
    // Séra, the third key.
    await screen.press(VERIFIER, 2);
    await screen.settle();
    expect(lus(w, '/ops/riders').map((c) => c.headers['authorization'])).toEqual([`Bearer ${SERA}`]);
    expect(lus(w, '/ops/rider-codes')).toHaveLength(1);
    expect(lus(w, '/fund'), 'one key asked, not every key').toEqual([]);
    expect(lignes(screen, ACCEPTEE), JSON.stringify(screen.texts())).toHaveLength(1);
    expect(fois(screen, PAS_LU)).toBe(3);
    // Boutik+ (his switch), then Shop+ (the accounts book), then the fund.
    const comptesAvant = lus(w, '/reseller/accounts').length;
    await screen.press(VERIFIER, 0);
    await screen.settle();
    expect(lus(w, '/fulfillment/limite-provisoire').map((c) => c.headers['authorization'])).toEqual([`Bearer ${OPS}`]);
    await screen.press(VERIFIER, 1);
    await screen.settle();
    expect(lus(w, '/reseller/accounts').slice(comptesAvant).map((c) => c.headers['authorization'])).toEqual([`Bearer ${CLE_C}`]);
    await screen.press(VERIFIER, 3);
    await screen.settle();
    expect(lus(w, '/fund').map((c) => c.headers['authorization'])).toEqual([`Bearer ${FONDS}`]);
    expect(lignes(screen, ACCEPTEE)).toHaveLength(4);
    expect(screen.shows('Awa'), 'a check says the key, never what came back').toBe(false);
    screen.unmount();
  });

  it('while a check is on its way it says so and cannot be sent twice; then its answer replaces it', async () => {
    storage(TOUTES);
    const w = wire(livres(etatDepart()));
    const screen = await bureau();
    const lacher = tenir('/fund');
    await screen.press(VERIFIER, 3);
    await screen.settle();
    expect(screen.shows('Un instant…')).toBe(true);
    expect(fois(screen, VERIFIER), 'the fund row offers no second check').toBe(3);
    lacher();
    await screen.settle();
    expect(lus(w, '/fund')).toHaveLength(1);
    expect(lignes(screen, ACCEPTEE)).toHaveLength(1);
    expect(fois(screen, VERIFIER)).toBe(4);
    screen.unmount();
  });

  it('a Séra or fund key refused is said, forgotten as their own rooms forget it, and the row says where to type it again', async () => {
    const store = storage(TOUTES);
    const etat = etatDepart();
    wire(livres(etat));
    const screen = await bureau();
    // Turned on the service side after the desk opened.
    etat.accepte.sera = 'une-autre-cle';
    etat.accepte.registre = 'une-autre-cle';
    await screen.press(VERIFIER, 2);
    await screen.settle();
    expect(lignes(screen, REFUSEE), JSON.stringify(screen.texts())).toHaveLength(1);
    expect(store.has(SLOTS.sera), 'the law of every Séra read here').toBe(false);
    expect(screen.shows('Tapez-la dans Livraisons.')).toBe(true);
    await screen.press(VERIFIER, 2); // the fund, now the third key with a check
    await screen.settle();
    expect(lignes(screen, REFUSEE)).toHaveLength(2);
    expect(store.has(SLOTS.fonds)).toBe(false);
    expect(screen.shows('Tapez-la dans Finances, onglet Fonds.')).toBe(true);
    expect([SLOTS.ops, SLOTS.c, SLOTS.photos].every((k) => store.has(k)), 'no other key is touched').toBe(true);
    screen.unmount();
  });

  it('a key another part of the console forgot is never said « Gardée » here: the next drawing reads the device', async () => {
    const store = storage(TOUTES);
    wire(livres(etatDepart()));
    const screen = await bureau();
    expect(fois(screen, GARDEE)).toBe(5);
    store.delete(SLOTS.sera); // as the SOS strip does on its own refusal
    await screen.rerender(ecran('parametres'));
    await screen.settle();
    expect(fois(screen, GARDEE)).toBe(4);
    expect(screen.shows('Tapez-la dans Livraisons.')).toBe(true);
    screen.unmount();
  });

  it('no answer is said with its time, and the same button asks again', async () => {
    storage(TOUTES);
    const etat = etatDepart();
    etat.panne.add('registre');
    const w = wire(livres(etat));
    const screen = await bureau();
    await screen.press(VERIFIER, 3);
    await screen.settle();
    expect(lignes(screen, RIEN), JSON.stringify(screen.texts())).toHaveLength(1);
    etat.panne.delete('registre');
    await screen.press(VERIFIER, 3);
    await screen.settle();
    expect(lus(w, '/fund')).toHaveLength(2);
    expect(lignes(screen, RIEN)).toHaveLength(0);
    expect(lignes(screen, ACCEPTEE)).toHaveLength(1);
    screen.unmount();
  });

  it('a Séra outage is never read as « clé acceptée »', async () => {
    storage(TOUTES);
    const etat = etatDepart();
    etat.panne.add('sera');
    wire(livres(etat));
    const screen = await bureau();
    await screen.press(VERIFIER, 2);
    await screen.settle();
    expect(lignes(screen, ACCEPTEE), JSON.stringify(screen.texts())).toHaveLength(0);
    expect(lignes(screen, RIEN)).toHaveLength(1);
    screen.unmount();
  });

  it('key C refused by a check is said here and on the Revendeuses desk, with the way to type it again', async () => {
    storage(TOUTES);
    const etat = etatDepart();
    wire(livres(etat));
    const screen = await bureau();
    etat.accepte.c = 'une-autre-cle'; // turned on the Shop+ side after the desk opened
    await screen.press(VERIFIER, 1);
    await screen.settle();
    expect(screen.shows(C_REFUSEE), JSON.stringify(screen.texts())).toBe(true);
    await screen.rerender(ecran('revendeuses'));
    await screen.settle();
    expect(screen.shows(C_REFUSEE)).toBe(true);
    expect(screen.canPress('Ressaisir la clé')).toBe(true);
    screen.unmount();
  });

  it('a check belongs to its key: an old key\'s refusal arriving late never blames the new one, nor erases its answer', async () => {
    const store = storage(TOUTES);
    const etat = etatDepart();
    const w = wire(livres(etat));
    const screen = await bureau();
    etat.accepte.c = CLE_C2; // the old key no longer opens Shop+
    const lacher = tenirCle('/reseller/accounts', CLE_C);
    await screen.press(VERIFIER, 1); // the old key's check, held on the way
    await screen.settle();
    await screen.press(OUBLIER, 1);
    await screen.settle();
    expect(store.has(SLOTS.c)).toBe(false);
    // He types the new key at the Shop+ door « Aider une cliente » shows.
    await onglet(screen, 'Aider une cliente');
    await screen.type(CLE_C2, 'Collez la clé Shop+');
    await screen.press('Ouvrir avec la clé Shop+');
    await screen.settle();
    expect(store.get(SLOTS.c)).toBe(CLE_C2);
    // He checks the new key at once; its answer comes back first.
    await onglet(screen, 'Accès et sécurité');
    expect(fois(screen, PAS_LU), 'nothing heard yet on the new key').toBe(4);
    await screen.press(VERIFIER, 1);
    await screen.settle();
    expect(lignes(screen, ACCEPTEE)).toHaveLength(1);
    lacher();
    await screen.settle();
    const cles = lus(w, '/reseller/accounts').map((c) => c.headers['authorization']);
    expect(cles, 'the old check did answer (refused)').toContain(`Bearer ${CLE_C}`);
    expect(cles).toContain(`Bearer ${CLE_C2}`);
    expect(screen.shows(C_REFUSEE), 'the new key is not blamed for the old one').toBe(false);
    expect(lignes(screen, REFUSEE), 'the old verdict is not said of the new key').toHaveLength(0);
    expect(lignes(screen, ACCEPTEE), 'the late old answer does not erase the new one').toHaveLength(1);
    await onglet(screen, 'Aider une cliente');
    expect(screen.canPress('Créer le code'), 'the new key opens the buyer help').toBe(true);
    screen.unmount();
  });

  it('each key is forgotten ALONE, and a forgotten one says where it is typed', async () => {
    const store = storage(TOUTES);
    wire(livres(etatDepart()));
    const screen = await bureau();
    await screen.press(OUBLIER, 2); // Séra
    await screen.settle();
    expect(store.has(SLOTS.sera)).toBe(false);
    expect([SLOTS.ops, SLOTS.c, SLOTS.fonds, SLOTS.photos].every((s) => store.has(s)), 'the others are kept').toBe(true);
    expect(screen.shows('Tapez-la dans Livraisons.')).toBe(true);
    await screen.press(OUBLIER, 2); // the fund, now third with a button
    await screen.settle();
    expect(store.has(SLOTS.fonds)).toBe(false);
    expect(screen.shows('Tapez-la dans Finances, onglet Fonds.')).toBe(true);
    await screen.press(OUBLIER, 2); // the photos
    await screen.settle();
    expect(store.has(SLOTS.photos)).toBe(false);
    expect(screen.canPress('Enregistrer la clé'), 'the photo key is typed right here').toBe(true);
    await screen.press(OUBLIER, 1); // key C
    await screen.settle();
    expect(store.has(SLOTS.c)).toBe(false);
    expect(screen.shows('Tapez-la dans Revendeuses.')).toBe(true);
    expect(store.get(SLOTS.ops)).toBe(OPS);
    expect(cleOpsOubliee).toBe(0);
    await screen.press(OUBLIER, 0); // his operator key, last
    expect(store.has(SLOTS.ops)).toBe(false);
    expect(cleOpsOubliee, 'the console is told, and sends him to the key door').toBe(1);
    screen.unmount();
  });

  it('key C cannot be forgotten while a buyer\'s code is on screen: it says why, then « C\'est noté » frees it', async () => {
    const store = storage(TOUTES);
    wire(livres(etatDepart()));
    const screen = await bureau();
    await onglet(screen, 'Aider une cliente');
    await screen.type('70 12 34 56', 'Numéro de la cliente');
    await screen.press('Créer le code');
    await screen.press('Oui, créer le code');
    await screen.settle();
    expect(screen.shows('SPR-ABCD-EFGH-IJKL-MNOP')).toBe(true);
    await onglet(screen, 'Accès et sécurité');
    expect(screen.shows('SPR-ABCD-EFGH-IJKL-MNOP'), 'the code stays above every tab').toBe(true);
    expect(screen.shows("Notez d'abord le code")).toBe(true);
    expect(fois(screen, OUBLIER), 'four keys can be forgotten; key C waits').toBe(4);
    expect(fois(screen, VERIFIER), 'a check forgets nothing, so it never waits').toBe(4);
    await screen.press('C’est fait');
    await screen.settle();
    expect(fois(screen, OUBLIER)).toBe(5);
    await screen.press(OUBLIER, 1);
    expect(store.has(SLOTS.c)).toBe(false);
    screen.unmount();
  });

  it('a refused key C with a buyer\'s code on screen: « Ressaisir la clé » waits and says why, on both desks, and the code stays in view', async () => {
    const store = storage(TOUTES);
    const etat = etatDepart();
    wire(livres(etat));
    const screen = await bureau();
    await onglet(screen, 'Aider une cliente');
    await screen.type('70 12 34 56', 'Numéro de la cliente');
    await screen.press('Créer le code');
    await screen.press('Oui, créer le code');
    await screen.settle();
    etat.accepte.c = 'une-autre-cle'; // turned on the Shop+ side while the code is up
    await onglet(screen, 'État des services');
    await screen.press('Actualiser les lectures');
    await screen.settle();
    await onglet(screen, 'Aider une cliente');
    expect(screen.shows(C_REFUSEE), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.canPress('Ressaisir la clé'), 'forgetting the key now would hide the code').toBe(false);
    expect(screen.shows("Notez d'abord le code")).toBe(true);
    await screen.rerender(ecran('revendeuses'));
    await screen.settle();
    expect(screen.shows(C_REFUSEE)).toBe(true);
    expect(screen.shows('SPR-ABCD-EFGH-IJKL-MNOP'), 'the refused desk still shows the code').toBe(true);
    expect(screen.canPress('Ressaisir la clé')).toBe(false);
    await screen.press('C’est fait');
    await screen.settle();
    await screen.press('Ressaisir la clé');
    expect(store.has(SLOTS.c)).toBe(false);
    screen.unmount();
  });

  it('his operator key\'s row says where it goes; a key this build cannot use says so, and no room to type it in; no « Actualiser la liste » here', async () => {
    const { [SLOTS.fonds]: _sans, ...sansFonds } = TOUTES;
    storage(sansFonds);
    delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
    wire(livres(etatDepart()));
    const screen = await bureau();
    expect(screen.shows("Elle est envoyée seulement à Boutik+, à chaque échange.")).toBe(true);
    expect(screen.shows('Tapez-la dans Finances, onglet Fonds.'), 'no fund room in this build to type it in').toBe(false);
    expect(fois(screen, 'Pas relié dans cette version.')).toBe(1);
    expect(screen.canPress('Actualiser la liste')).toBe(false);
    screen.unmount();
  });

  it('the photo key typed here arms the erase in Fournisseurs at once — no reload, no other step', async () => {
    const { [SLOTS.photos]: _sans, ...sansPhotos } = TOUTES;
    const store = storage(sansPhotos);
    wire(livres(etatDepart()));
    const screen = await bureau();
    expect(screen.shows(ABSENTE)).toBe(true);
    await screen.rerender(ecran('fournisseurs'));
    await screen.settle();
    await pageFournisseur(screen, MARIAM);
    expect(screen.canPress('Supprimer définitivement')).toBe(false);
    expect(screen.shows("Pour supprimer, enregistrez d'abord la clé des photos dans Paramètres.")).toBe(true);
    await screen.rerender(ecran('parametres'));
    await bureauParametres(screen);
    await screen.type(PHOTOS, 'Clé des photos');
    await screen.press('Enregistrer la clé');
    await screen.settle();
    expect(store.get(SLOTS.photos)).toBe(PHOTOS);
    expect(screen.texts().some((x) => x.includes(PHOTOS)), 'typed, then never drawn').toBe(false);
    await screen.rerender(ecran('fournisseurs'));
    await screen.settle();
    await pageFournisseur(screen, MARIAM);
    expect(screen.canPress('Supprimer définitivement'), JSON.stringify(screen.texts())).toBe(true);
    screen.unmount();
  });
});

describe('F-81 — « Limite provisoire »: while it reads, and when his key is refused', () => {
  it('says « Un instant… » while the book is read, offers nothing to turn, then the book\'s answer', async () => {
    storage(TOUTES);
    wire(livres(etatDepart()));
    const screen = await bureau();
    const lacher = tenir('/fulfillment/limite-provisoire');
    await onglet(screen, 'Limite provisoire');
    expect(screen.shows('Un instant…')).toBe(true);
    expect(screen.canPress('Activer') || screen.canPress('Désactiver')).toBe(false);
    lacher();
    await screen.settle();
    expect(screen.shows('Une commande à la fois pour les fournisseurs pas encore vérifiés : désactivé.')).toBe(true);
    expect(screen.canPress('Activer')).toBe(true);
    screen.unmount();
  });

  it('a refused operator key is said by the board with its way back, and the card claims nothing under it', async () => {
    storage(TOUTES);
    const etat = etatDepart();
    wire(livres(etat));
    const screen = await bureau();
    etat.accepte.ops = 'une-autre-cle';
    await onglet(screen, 'Limite provisoire');
    await screen.settle();
    expect(screen.shows(OPS_REFUSEE), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.canPress('Saisir la clé à nouveau')).toBe(true);
    expect(screen.shows('Un instant…'), 'no card waiting forever under the refusal').toBe(false);
    expect(screen.canPress('Activer')).toBe(false);
    await screen.press('Saisir la clé à nouveau');
    expect(cleOpsOubliee).toBe(1);
    screen.unmount();
  });

  it('a refused operator key met by « Vérifier cet accès » is escalated the same way', async () => {
    storage(TOUTES);
    const etat = etatDepart();
    wire(livres(etat));
    const screen = await bureau();
    etat.accepte.ops = 'une-autre-cle';
    await screen.press(VERIFIER, 0);
    await screen.settle();
    expect(lignes(screen, REFUSEE)).toHaveLength(1);
    expect(screen.shows(OPS_REFUSEE)).toBe(true);
    expect(screen.canPress('Saisir la clé à nouveau')).toBe(true);
    screen.unmount();
  });
});

describe('F-82 — « État des services »: each service\'s last word, nothing guessed', () => {
  it('before any read: « Pas encore lu », a missing key says where it is typed, Médias says why, an unwired fund says so', async () => {
    const { [SLOTS.sera]: _sans, ...sansSera } = TOUTES;
    storage(sansSera);
    delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
    wire(livres(etatDepart()));
    const screen = await bureau();
    await onglet(screen, 'État des services');
    const t = screen.texts();
    const ordre = ['Boutik+', 'Shop+', 'Séra', 'Médias', 'Fonds'].map((n) => t.lastIndexOf(n));
    expect(ordre.every((i) => i >= 0), JSON.stringify(t)).toBe(true);
    expect([...ordre].sort((a, b) => a - b), 'the pack order').toEqual(ordre);
    expect(fois(screen, PAS_LU), 'Boutik+ and Shop+, not read yet').toBe(2);
    expect(screen.shows(`Votre clé Séra · ${ABSENTE}`)).toBe(true);
    expect(screen.shows('Tapez-la dans Livraisons.')).toBe(true);
    expect(screen.shows(SANS_LECTURE)).toBe(true);
    expect(screen.shows('Pas relié dans cette version.')).toBe(true);
    screen.unmount();
  });

  it('« Actualiser les lectures » asks each service once on its own key and says each answer, never what came back', async () => {
    storage(TOUTES);
    const w = wire(livres(etatDepart()));
    const screen = await bureau();
    await onglet(screen, 'État des services');
    const comptesAvant = lus(w, '/reseller/accounts').length;
    await screen.press('Actualiser les lectures');
    await screen.settle();
    expect(lus(w, '/fulfillment/limite-provisoire').map((c) => c.headers['authorization'])).toEqual([`Bearer ${OPS}`]);
    expect(lus(w, '/reseller/accounts').slice(comptesAvant).map((c) => c.headers['authorization'])).toEqual([`Bearer ${CLE_C}`]);
    expect(lus(w, '/ops/riders').map((c) => c.headers['authorization'])).toEqual([`Bearer ${SERA}`]);
    expect(lus(w, '/fund').map((c) => c.headers['authorization'])).toEqual([`Bearer ${FONDS}`]);
    expect(lignes(screen, ACCEPTEE), JSON.stringify(screen.texts())).toHaveLength(4);
    expect(screen.shows('Awa')).toBe(false);
    screen.unmount();
  });

  it('a second press while a read is still on its way does not ask that service again', async () => {
    storage(TOUTES);
    const w = wire(livres(etatDepart()));
    const screen = await bureau();
    await onglet(screen, 'État des services');
    const lacher = tenir('/ops/riders');
    await screen.press('Actualiser les lectures');
    await screen.settle();
    await screen.press('Actualiser les lectures');
    await screen.settle();
    lacher();
    await screen.settle();
    expect(lus(w, '/ops/riders'), 'Séra was asked once').toHaveLength(1);
    expect(lignes(screen, ACCEPTEE)).toHaveLength(4);
    screen.unmount();
  });

  it('the last reads and the open tab survive a walk to another room and back', async () => {
    storage(TOUTES);
    wire(livres(etatDepart()));
    const screen = await bureau();
    await onglet(screen, 'État des services');
    await screen.press('Actualiser les lectures');
    await screen.settle();
    expect(lignes(screen, ACCEPTEE)).toHaveLength(4);
    await screen.rerender(ecran('fournisseurs'));
    await screen.settle();
    expect(screen.canPress('Actualiser les lectures')).toBe(false);
    await screen.rerender(ecran('parametres'));
    await bureauParametres(screen);
    expect(screen.canPress('Actualiser les lectures'), 'the same tab').toBe(true);
    expect(lignes(screen, ACCEPTEE), 'the same answers').toHaveLength(4);
    screen.unmount();
  });
});
