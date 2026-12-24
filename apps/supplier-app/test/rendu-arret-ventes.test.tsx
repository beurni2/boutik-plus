import React, { useState } from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { SOperations } from '../src/operations/screen';
import { RAYONS } from '../src/v2/categorie-details';
import { bureauParametres, onglet } from './parametres-nav';

/**
 * ═══ RENDU-RÉEL — ARRET-CATEGORIE-1: he stops the sale of one product category ═══
 *
 * Paramètres › « Arrêter les ventes ». The page says what is stopped, and since
 * when. He picks a category on the shelves he knows from the product form; one
 * question names it and says what goes on; his yes sends exactly
 * `{category, stopped}` on his key, and the page then says what the book
 * answered, never what it hoped. The way back is on the stopped category itself.
 *
 * The four questions, on his own taps: the tree survives every one · the act is
 * there, pressable, and reaches the door · an answer that never comes says so
 * and leaves a way to try again · he reaches the next step.
 *
 * CONTRACT-CERTIFIED to the order service (`services/offer-service`,
 * `test/arret-categorie.e2e.test.ts` proves it on real workerd): GET answers
 * `{ok, categories: [{category, since}]}`, POST `{category, stopped}` alone
 * answers the same list, his key only, 503 when the list cannot be read.
 * Appearance is NOT claimed here.
 */

const OPS = 'cle-ops-arret';
const OPS_SLOT = 'boutik.operateur.cle';
const PORTE = '/offers/categories-arretees';
const LE_24 = '2026-12-24T15:42:00.000Z';

const AUCUNE = 'Pour le moment, aucune catégorie n’est arrêtée.';
const DEPUIS = 'Vente arrêtée depuis le 24 déc. 2026';
const CHOISIR = 'Arrêter une catégorie';
const LAQUELLE = 'Quelle catégorie arrêter ?';
const OUI_ARRETER = 'Arrêter la vente';
const REMETTRE = 'Remettre en vente';
const OUI_REMETTRE = 'Oui, remettre en vente';
const LECTURE_ECHEC = 'On ne sait pas ce qui est arrêté : pas de réponse claire. Réessayez.';
const INCERTAIN = 'Pas de réponse claire : le changement est peut-être passé. Voici la liste lue à l’instant.';

type Arret = { category: string; since: string };

const autour: Route[] = [
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

/** The list as the book keeps it. `perdre` loses the next N answers to an act
 *  (`apresEcriture`: the book had written it first). */
function carnet(o: { arretees?: Arret[]; perdre?: number; apresEcriture?: boolean; lecture?: () => { status: number; json: Record<string, unknown> } | null } = {}) {
  const etat = { arretees: o.arretees ?? ([] as Arret[]), cle: OPS, lecture: o.lecture ?? (() => null) };
  let perdre = o.perdre ?? 0;
  const route: Route = (path, body, _s, headers) => {
    if (path !== PORTE) return null;
    if (headers['authorization'] !== `Bearer ${etat.cle}`) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
    if (body === null) return etat.lecture() ?? { status: 200, json: { ok: true, categories: etat.arretees } };
    const { category, stopped } = body as { category?: unknown; stopped?: unknown };
    if (typeof category !== 'string' || category.trim() === '' || typeof stopped !== 'boolean' || Object.keys(body).length !== 2) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    const ecrire = (): void => {
      const deja = etat.arretees.some((a) => a.category === category);
      if (deja === stopped) return;
      etat.arretees = stopped ? [...etat.arretees, { category, since: LE_24 }] : etat.arretees.filter((a) => a.category !== category);
    };
    if (perdre > 0) {
      perdre -= 1;
      if (o.apresEcriture === true) ecrire();
      return { status: 503, json: { ok: false, reason: 'arrets_unavailable' } };
    }
    ecrire();
    return { status: 200, json: { ok: true, categories: etat.arretees } };
  };
  return { etat, route };
}

/** His desk under the console's frame, which holds the operator key. */
function Bureau() {
  const [cle, setCle] = useState<string | null>(OPS);
  return <SOperations zone="parametres" opsKey={cle} onKeySaved={setCle} onKeyCleared={() => setCle(null)} onVoirCommande={() => {}} />;
}
async function monter(): Promise<Screen> {
  const screen = await mountEcran(<Bureau />);
  await bureauParametres(screen);
  await onglet(screen, 'Arrêter les ventes');
  return screen;
}
/** Holds the n-th call of that kind on its way back: the answer is the book's as it was when asked. */
function tenir(methode: 'GET' | 'POST', laquelle: number): { parties: () => number; lacher: () => Promise<void> } {
  const dessous = globalThis.fetch;
  let parties = 0;
  let ouvrir: () => void = () => {};
  const tenue = new Promise<void>((r) => { ouvrir = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const reponse = dessous(url, init);
    if (new URL(url).pathname === PORTE && (init?.method ?? 'GET') === methode && (parties += 1) === laquelle) await tenue;
    return reponse;
  }) as typeof fetch;
  return { parties: () => parties, lacher: () => act(async () => { ouvrir(); }) };
}
/** A minute goes by while he looks at the page (only the minutes are held: `setInterval`). */
async function minute(s: Screen): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(60_000); });
  await s.settle();
}
const actes = (w: Wire) => w.calls.filter((c) => c.path === PORTE && c.method === 'POST');
const lus = (w: Wire) => w.calls.filter((c) => c.path === PORTE && c.method === 'GET').length;
const aLEcran = (s: Screen) => `on screen: ${JSON.stringify(s.texts())}`;

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Arrêter les ventes » — one product category, from his console', () => {
  it('nothing is stopped: the page says so; he picks a category, one question names it and what goes on; « Annuler » sends nothing; his yes stops it, on his key', async () => {
    const c = carnet();
    const w = wire([c.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(AUCUNE), aLEcran(screen)).toBe(true);
    expect(screen.shows('Les commandes déjà payées continuent.'), aLEcran(screen)).toBe(true);

    await screen.press(CHOISIR);
    expect(screen.shows(LAQUELLE), aLEcran(screen)).toBe(true);
    await screen.press('Siège auto');
    expect(screen.shows('Arrêter la vente de « Siège auto » ?'), aLEcran(screen)).toBe(true);
    expect(screen.shows('Personne ne pourra plus en acheter sur Shop+.'), aLEcran(screen)).toBe(true);
    expect(screen.shows('Une cliente déjà en train de payer peut finir.'), aLEcran(screen)).toBe(true);
    expect(actes(w), 'a question sent something').toHaveLength(0);

    await screen.press('Annuler');
    expect(screen.canPress(OUI_ARRETER)).toBe(false);
    expect(actes(w)).toHaveLength(0);

    // Back on the shelves: a wrong tap is corrected right there.
    expect(screen.shows(LAQUELLE), aLEcran(screen)).toBe(true);
    await screen.press('Siège auto');
    await screen.press(OUI_ARRETER);
    expect(actes(w)).toHaveLength(1);
    expect(actes(w)[0]!.body).toEqual({ category: 'Siège auto', stopped: true });
    expect(actes(w)[0]!.headers['authorization']).toBe(`Bearer ${OPS}`);
    expect(screen.shows('Siège auto'), aLEcran(screen)).toBe(true);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    expect(screen.shows(AUCUNE)).toBe(false);
    expect(screen.canPress(REMETTRE), aLEcran(screen)).toBe(true);
    // the next step is there: he can stop another one
    expect(screen.canPress(CHOISIR), aLEcran(screen)).toBe(true);
    screen.unmount();
  });

  it('the shelves are the product form\'s own, all of them, in order — and a stopped category is not offered twice', async () => {
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }] });
    wire([c.route, ...autour]);
    const screen = await monter();
    await screen.press(CHOISIR);
    const attendues = RAYONS.flatMap((r) => r.categories).filter((x) => x !== 'Vase');
    expect(attendues.length).toBeGreaterThan(20);
    const vus = screen.texts();
    expect(attendues.filter((x) => !vus.includes(x)), 'a category he cannot stop').toEqual([]);
    expect(vus.filter((x) => attendues.includes(x as never)), 'the shelves in another order').toEqual(attendues);
    for (const r of RAYONS) expect(vus, r.titre).toContain(r.titre);
    // « Vase » stands once: on its own line, already stopped.
    expect(vus.filter((x) => x === 'Vase')).toHaveLength(1);
    // He can leave the shelves without choosing.
    await screen.press('Annuler');
    expect(screen.shows(LAQUELLE)).toBe(false);
    expect(screen.canPress(CHOISIR)).toBe(true);
    screen.unmount();
  });

  it('« Remettre en vente » asks once, says what comes back, and sends exactly the way back', async () => {
    const c = carnet({ arretees: [{ category: 'Vase', since: '2026-12-20T08:00:00.000Z' }, { category: 'Sacs', since: LE_24 }] });
    const w = wire([c.route, ...autour]);
    const screen = await monter();
    // The last one stopped is on top: it is the one he has just touched.
    expect(screen.texts().filter((x) => x === 'Vase' || x === 'Sacs')).toEqual(['Sacs', 'Vase']);
    expect(screen.shows('Vente arrêtée depuis le 20 déc. 2026'), aLEcran(screen)).toBe(true);
    await screen.press(REMETTRE, 1);
    expect(screen.shows('Remettre « Vase » en vente sur Shop+ ?'), aLEcran(screen)).toBe(true);
    expect(screen.shows('Ceux cachés pour une autre raison le restent.'), aLEcran(screen)).toBe(true);
    expect(actes(w)).toHaveLength(0);
    await screen.press('Annuler');
    expect(actes(w)).toHaveLength(0);
    await screen.press(REMETTRE, 1);
    await screen.press(OUI_REMETTRE);
    expect(actes(w).map((a) => a.body)).toEqual([{ category: 'Vase', stopped: false }]);
    expect(screen.texts().filter((x) => x === 'Vase' || x === 'Sacs')).toEqual(['Sacs']);
    screen.unmount();
  });

  it('one question at a time: opening the shelves closes the way back he had opened, and the way back closes the shelves', async () => {
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }] });
    wire([c.route, ...autour]);
    const screen = await monter();
    await screen.press(REMETTRE);
    expect(screen.shows('Remettre « Vase » en vente sur Shop+ ?'), aLEcran(screen)).toBe(true);
    await screen.press(CHOISIR);
    expect(screen.shows('Remettre « Vase » en vente sur Shop+ ?'), 'two questions stand open').toBe(false);
    expect(screen.shows(LAQUELLE), aLEcran(screen)).toBe(true);
    await screen.press(REMETTRE);
    expect(screen.shows('Remettre « Vase » en vente sur Shop+ ?'), aLEcran(screen)).toBe(true);
    expect(screen.shows(LAQUELLE), 'the shelves stay open under the question').toBe(false);
    screen.unmount();
  });

  it('a second tap that was already on its way never answers the question, one way or the other', async () => {
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }] });
    const w = wire([c.route, ...autour]);
    const screen = await monter();
    await screen.press(CHOISIR);
    await screen.tapeAveugle('Siège auto');
    expect(screen.shows('Arrêter la vente de « Siège auto » ?'), aLEcran(screen)).toBe(true);
    await screen.tapeAveugle(OUI_ARRETER);
    expect(actes(w), 'the end of a double tap stopped a category').toHaveLength(0);
    // « Annuler » never waits.
    expect(screen.canPress('Annuler')).toBe(true);
    await screen.press('Annuler');
    await screen.tapeAveugle(REMETTRE);
    await screen.tapeAveugle(OUI_REMETTRE);
    expect(actes(w), 'the end of a double tap put a stopped category back on sale').toHaveLength(0);
    // once it has stood a moment, his yes counts
    await screen.press(OUI_REMETTRE);
    expect(actes(w)).toHaveLength(1);
    screen.unmount();
  });

  it('an answer that never comes: the page says the change may have passed, reads the list again and shows what it says', async () => {
    const pasPasse = carnet({ perdre: 1 });
    const w = wire([pasPasse.route, ...autour]);
    const screen = await monter();
    const avant = lus(w);
    await screen.press(CHOISIR);
    await screen.press('Siège auto');
    await screen.press(OUI_ARRETER);
    expect(lus(w), 'the list is read again').toBe(avant + 1);
    expect(screen.shows(INCERTAIN), aLEcran(screen)).toBe(true);
    expect(screen.shows(AUCUNE), 'a stop the book never made was claimed').toBe(true);
    // and he can do it again
    await screen.press(CHOISIR);
    await screen.press('Siège auto');
    await screen.press(OUI_ARRETER);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    expect(screen.shows(INCERTAIN), 'a doubt that is over is still said').toBe(false);
    screen.unmount();

    const passe = carnet({ perdre: 1, apresEcriture: true });
    wire([passe.route, ...autour]);
    const autre = await monter();
    await autre.press(CHOISIR);
    await autre.press('Siège auto');
    await autre.press(OUI_ARRETER);
    expect(passe.etat.arretees.map((a) => a.category), 'precondition: the book wrote it').toEqual(['Siège auto']);
    expect(autre.shows(INCERTAIN), aLEcran(autre)).toBe(true);
    expect(autre.shows(DEPUIS), 'the stop the book did make is not shown').toBe(true);
    expect(autre.shows(AUCUNE)).toBe(false);
    autre.unmount();
  });

  it('a list that cannot be read claims nothing — not « none stopped », no act offered — and « Réessayer » asks again', async () => {
    const illisibles: { nom: string; rend: { status: number; json: Record<string, unknown> } }[] = [
      { nom: 'the service cannot read it', rend: { status: 503, json: { ok: false, reason: 'arrets_unavailable' } } },
      { nom: 'an older service that does not know it', rend: { status: 404, json: { service: 'offer-service', status: 'not_found' } } },
      { nom: 'no list in the answer', rend: { status: 200, json: { ok: true } } },
      { nom: 'an empty list the service itself does not vouch for', rend: { status: 200, json: { ok: false, categories: [] } } },
      { nom: 'an empty list under a failure', rend: { status: 500, json: { ok: true, categories: [] } } },
      { nom: 'a line it cannot read whole', rend: { status: 200, json: { ok: true, categories: [{ category: 'Vase' }] } } },
      { nom: 'a line without its name', rend: { status: 200, json: { ok: true, categories: [{ category: '', since: LE_24 }] } } },
      { nom: 'a line whose moment is not one', rend: { status: 200, json: { ok: true, categories: [{ category: 'Vase', since: 'hier' }] } } },
    ];
    for (const { nom, rend } of illisibles) {
      let enPanne = true;
      const c = carnet({ lecture: () => (enPanne ? rend : null) });
      wire([c.route, ...autour]);
      const screen = await monter();
      expect(screen.shows(LECTURE_ECHEC), `${nom} — ${aLEcran(screen)}`).toBe(true);
      expect(screen.shows(AUCUNE), nom).toBe(false);
      expect(screen.shows('Vase'), nom).toBe(false);
      expect(screen.canPress(CHOISIR), nom).toBe(false);
      enPanne = false;
      await screen.press('Réessayer');
      expect(screen.shows(AUCUNE), `${nom} — ${aLEcran(screen)}`).toBe(true);
      expect(screen.canPress(CHOISIR), nom).toBe(true);
      screen.unmount();
    }
  });

  it('a console built without the service\'s address says so, and offers nothing it cannot do', async () => {
    delete process.env['EXPO_PUBLIC_OFFER_BASE'];
    const w = wire(autour);
    const screen = await monter();
    expect(screen.shows('Pas relié dans cette version.'), aLEcran(screen)).toBe(true);
    expect(screen.shows(AUCUNE)).toBe(false);
    expect(screen.canPress(CHOISIR)).toBe(false);
    expect(w.calls.filter((c) => c.path === PORTE)).toHaveLength(0);
    screen.unmount();
  });

  it('his key refused on the act: the board says so with its way back, and the page claims nothing', async () => {
    const c = carnet();
    wire([c.route, ...autour]);
    const screen = await monter();
    await screen.press(CHOISIR);
    await screen.press('Siège auto');
    c.etat.cle = 'une-autre-cle';
    await screen.press(OUI_ARRETER);
    expect(screen.shows("Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau."), aLEcran(screen)).toBe(true);
    expect(screen.canPress('Saisir la clé à nouveau')).toBe(true);
    expect(screen.shows(AUCUNE) || screen.shows(DEPUIS), aLEcran(screen)).toBe(false);
    expect(screen.canPress(CHOISIR)).toBe(false);
    screen.unmount();
  });
});

describe('the page left open says what the book says now', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); });

  it('a category stopped from his other device shows at the next minute, and leaves once it is back on sale', async () => {
    const c = carnet();
    wire([c.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(AUCUNE), aLEcran(screen)).toBe(true);
    c.etat.arretees = [{ category: 'Vase', since: LE_24 }];
    await minute(screen);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    expect(screen.shows(AUCUNE), 'the page still says that nothing is stopped').toBe(false);
    expect(screen.canPress(REMETTRE)).toBe(true);
    c.etat.arretees = [];
    await minute(screen);
    expect(screen.shows(AUCUNE), aLEcran(screen)).toBe(true);
    expect(screen.shows(DEPUIS), 'a stop that is over is still said').toBe(false);
    screen.unmount();
  });

  it('while the shelves or a question are open nothing moves under his finger; once closed, the minutes count again', async () => {
    const c = carnet();
    const w = wire([c.route, ...autour]);
    const screen = await monter();
    await screen.press(CHOISIR);
    const avant = lus(w);
    c.etat.arretees = [{ category: 'Vase', since: LE_24 }];
    await minute(screen);
    expect(lus(w), 'read again under the open shelves').toBe(avant);
    expect(screen.canPress('Vase') && screen.shows(LAQUELLE), aLEcran(screen)).toBe(true);
    await screen.press('Siège auto');
    await minute(screen);
    expect(lus(w), 'read again under the open question').toBe(avant);
    await screen.laisserPoser();
    expect(screen.canPress(OUI_ARRETER), aLEcran(screen)).toBe(true);
    await screen.press('Annuler');
    await screen.press('Annuler');
    await minute(screen);
    expect(lus(w)).toBe(avant + 1);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    // The way back asks its own question, on the stopped category itself.
    await screen.press(REMETTRE);
    c.etat.arretees = [];
    await minute(screen);
    expect(lus(w), 'read again under the way back').toBe(avant + 1);
    await screen.laisserPoser();
    expect(screen.canPress(OUI_REMETTRE), aLEcran(screen)).toBe(true);
    screen.unmount();
  });

  it('an answer that lands while he reads a question does not take it away', async () => {
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }] });
    wire([c.route, ...autour]);
    const lecture = tenir('GET', 2);
    const screen = await monter();
    c.etat.arretees = []; // put back on sale from his other device
    await minute(screen);
    expect(lecture.parties(), 'precondition: the minute\'s read has left').toBe(2);
    await screen.press(REMETTRE);
    await lecture.lacher();
    await screen.settle();
    await screen.laisserPoser();
    expect(screen.canPress(OUI_REMETTRE), aLEcran(screen)).toBe(true);
    await screen.press('Annuler');
    await minute(screen);
    expect(screen.shows(AUCUNE), aLEcran(screen)).toBe(true);
    screen.unmount();
  });

  it('while his act is on its way the minute asks nothing: only the answer to his act writes the page', async () => {
    const c = carnet();
    const w = wire([c.route, ...autour]);
    const envoi = tenir('POST', 1);
    const screen = await monter();
    await screen.press(CHOISIR);
    await screen.press('Siège auto');
    await screen.press(OUI_ARRETER);
    const avant = lus(w);
    await minute(screen);
    expect(lus(w), 'a read raced his act').toBe(avant);
    await envoi.lacher();
    await screen.settle();
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    screen.unmount();
  });

  it('a minute without an answer claims nothing any more; the next answer says it again, without a tap', async () => {
    let enPanne = false;
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }], lecture: () => (enPanne ? { status: 503, json: { ok: false, reason: 'arrets_unavailable' } } : null) });
    wire([c.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    enPanne = true;
    await minute(screen);
    expect(screen.shows(LECTURE_ECHEC), aLEcran(screen)).toBe(true);
    expect(screen.shows(DEPUIS) || screen.canPress(CHOISIR), aLEcran(screen)).toBe(false);
    enPanne = false;
    await minute(screen);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    expect(screen.shows(LECTURE_ECHEC)).toBe(false);
    screen.unmount();
  });

  it('the minute\'s read says nothing until it lands, and one that lands after his act never puts the old list back', async () => {
    const c = carnet();
    wire([c.route, ...autour]);
    const lecture = tenir('GET', 2);
    const screen = await monter();
    await minute(screen);
    expect(lecture.parties(), 'precondition: the minute\'s read has left').toBe(2);
    expect(screen.shows(AUCUNE) && screen.canPress(CHOISIR), aLEcran(screen)).toBe(true);
    await screen.press(CHOISIR);
    await screen.press('Siège auto');
    await screen.press(OUI_ARRETER);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    await lecture.lacher();
    await screen.settle();
    expect(screen.shows(DEPUIS), 'the older list was put back over his stop').toBe(true);
    expect(screen.shows(AUCUNE)).toBe(false);
    screen.unmount();
  });

  it('his key was changed in another window: the refusal says so, and the key he typed there opens the page again', async () => {
    const appareil = storage({ [OPS_SLOT]: OPS });
    const c = carnet({ arretees: [{ category: 'Vase', since: LE_24 }] });
    // The board behind the page reads its orders on the same key.
    const commandes: Route = (path, _b, _s, headers) =>
      path === '/fulfillment/orders' && headers['authorization'] !== `Bearer ${c.etat.cle}` ? { status: 401, json: { ok: false, reason: 'unauthorized' } } : null;
    const w = wire([c.route, commandes, ...autour]);
    const screen = await monter();
    c.etat.cle = 'cle-neuve';
    appareil.set(OPS_SLOT, 'cle-neuve');
    await minute(screen);
    expect(screen.shows("Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau."), aLEcran(screen)).toBe(true);
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(false);
    await screen.press('Saisir la clé à nouveau');
    await screen.settle();
    expect(w.calls.filter((x) => x.path === PORTE).at(-1)!.headers['authorization']).toBe('Bearer cle-neuve');
    expect(screen.shows(DEPUIS), aLEcran(screen)).toBe(true);
    screen.unmount();
  });
});
