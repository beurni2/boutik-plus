import React from 'react';
import { Linking } from 'react-native';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { ouvrir } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { SZoneIncidents } from '../src/incidents/zone';
import { LigneAlertesOuvertes } from '../src/alertes/ligne';
import { ALERTES_RELECTURE_MS } from '../src/alertes/service';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — ECRAN-ARRETE-1: the suppliers' pages that stopped, on his console ═══
 *
 * His founder's story: a supplier whose page shows « L'écran s'est arrêté »
 * may give up without a word, and their orders wait. Now one line above every
 * page says it, and « Incidents » names who to call, how many times it
 * happened, and what to give whoever repairs Boutik+. « J'ai vu » takes away
 * the stop he read, never one that came after it.
 *
 * The book's read is his alerts' own (`GET /fulfillment/retards`), which
 * `services/offer-service/test/ecran-arrete.e2e.test.ts` proves; both apps and
 * the real service together are `rendu-ecran-arrete.e2e.test.tsx`. Only
 * `fetch` and the browser's storage are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const CLE = 'cle-ops';
const LECTURE = '/fulfillment/retards';
const VU = '/fulfillment/ecran-arrete/vu';

const TITRE = t('incidents.ecrans_titre');
const LIGNE_UN = t('incidents.ligne_ecran_un');
const ligneN = (n: number): string => t('incidents.ligne_ecrans_n').replace('{n}', String(n));
const JAI_VU = t('alertes.vu');
const ENCORE = t('incidents.ecran_encore');
const RATE = t('coursiers.acte_echoue');
const SANS_NUMERO = t('incidents.ecran_sans_numero');
const ECHEC = t('incidents.retards_echec');
const VOIR_INCIDENTS = t('incidents.voir');

/** 24 December, 14 h 05 in Ouagadougou; the walks stand on the 25th. */
const HIER = '2026-12-24T14:05:00.000Z';
const MAINTENANT = new Date('2026-12-25T09:30:00.000Z');
const AWA = { supplierId: 'F-0001', nom: 'Awa Traoré', telephone: '70 11 22 33', fois: 1, dernier: HIER, erreur: 'TypeError', ou: ['index-1a2b3c4d:12:3456', 'index-1a2b3c4d:98:7'] };
const ISSA = { supplierId: 'F-0002', nom: 'Issa Sawadogo', telephone: '', fois: 3, dernier: '2026-12-25T08:00:00.000Z', erreur: 'Error', ou: [] };

type Reponse = { status: number; json: Record<string, unknown> };
const lu = (ecrans?: readonly object[], retards: readonly object[] = []): Reponse => ({
  status: 200, json: { retards: retards as never, total: retards.length, ...(ecrans === undefined ? {} : { ecrans: ecrans as never }) },
});
const PANNE: Reponse = { status: 503, json: { error: 'indisponible' } };
const REFUSEE: Reponse = { status: 401, json: { error: 'unauthorized' } };

/** The book: what his alerts read answers, and what « J'ai vu » does to it. Both on his key only. */
function livre(premiere: Reponse) {
  let courante = premiere;
  let surVu: () => Reponse = () => { throw new Error('« J’ai vu » was not expected here'); };
  const route: Route = (p, _b, _s, h) => {
    if (p !== LECTURE && p !== VU) return null;
    if (h['authorization'] !== `Bearer ${CLE}`) return REFUSEE;
    return p === LECTURE ? courante : surVu();
  };
  return {
    route,
    poser: (r: Reponse): void => { courante = r; },
    /** What the door answers, and what the book holds after it. */
    auVu: (reponse: Reponse | 'coupee', apres: Reponse = courante): void => {
      surVu = () => {
        courante = apres;
        if (reponse === 'coupee') throw new TypeError('Failed to fetch');
        return reponse;
      };
    },
  };
}
const OUI: Reponse = { status: 200, json: { ok: true } };
const vus = (w: Wire): unknown[] => w.calls.filter((c) => c.path === VU).map((c) => c.body);
const lectures = (w: Wire): number => w.calls.filter((c) => c.path === LECTURE).length;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}
/**
 * From here each call waits on the road until the walk lets it go on: before
 * the book has it, or once the book has answered it (`auRetour`).
 */
function retenir(auRetour = false) {
  const vite = globalThis.fetch;
  const retenus: { url: string; passer: () => void }[] = [];
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    const reponse = auRetour ? await vite(url, init) : null;
    await new Promise<void>((r) => { retenus.push({ url, passer: r }); });
    return reponse ?? vite(url, init);
  };
  const de = (porte: string): typeof retenus => retenus.filter((r) => r.url.endsWith(porte));
  const enRoute = (porte: string): number => de(porte).length;
  const relacher = async (porte: string, lequel: 'premier' | 'dernier' = 'premier'): Promise<void> => {
    for (let i = 0; i < 80 && enRoute(porte) === 0; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    const appel = de(porte).at(lequel === 'premier' ? 0 : -1);
    if (appel === undefined) throw new Error(`${porte} was never called`);
    retenus.splice(retenus.indexOf(appel), 1);
    appel.passer();
  };
  return { relacher, enRoute };
}
/** One minute goes by on his console. */
const uneMinute = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); }); };
const chambre = async (): Promise<Screen> => mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: MAINTENANT });
  wiredEnv();
  storage({ [OPS_SLOT]: CLE });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('ECRAN-ARRETE-1 — from the line above every page to « J’ai vu »', () => {
  it('through his console: the line, the way there, who to call and what to pass on; « J’ai vu » takes it away, and the line with it', async () => {
    const appels: string[] = [];
    vi.spyOn(Linking, 'openURL').mockImplementation(async (url: string) => { appels.push(url); });
    const book = livre(lu([AWA]));
    book.auVu(OUI, lu([]));
    const w = wire([book.route]);
    const s = await mountEcran(<AppV2 />);
    // The shell boots on a real ¾ s timer before the menu shows.
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    await attendre(s, () => s.shows(LIGNE_UN), 'the line on the overview');
    await ouvrir(s, 'Commandes');
    await attendre(s, () => s.shows(LIGNE_UN), 'the line on Commandes');

    await s.press(VOIR_INCIDENTS);
    await attendre(s, () => s.shows(TITRE), 'the pages in Incidents');
    expect(s.shows(t('incidents.ecrans_sous'))).toBe(true);
    expect(s.shows('Awa Traoré')).toBe(true);
    expect(s.shows('Arrêtée le 24/12 à 14 h 05, heure de Ouagadougou.')).toBe(true);
    expect(s.shows(t('incidents.ecran_quoi').replace('{quoi}', 'TypeError · index-1a2b3c4d:12:3456 · index-1a2b3c4d:98:7'))).toBe(true);
    expect(s.shows(SANS_NUMERO)).toBe(false);
    await s.press('Appeler Awa Traoré');
    expect(appels).toEqual(['tel:70112233']);
    expect(vus(w), 'the call takes nothing away').toEqual([]);

    await s.press(JAI_VU);
    await attendre(s, () => !s.shows(TITRE), 'the page taken away');
    expect(vus(w)).toEqual([{ supplierId: 'F-0001', dernier: HIER }]);
    expect(s.shows('Awa Traoré')).toBe(false);
    expect(s.shows(t('incidents.retards_vide')), 'the rest of the room stays read').toBe(true);

    await ouvrir(s, 'Commandes');
    await laisser(s);
    expect(s.shows(LIGNE_UN) || s.canPress(VOIR_INCIDENTS), 'no line left above his pages').toBe(false);
    s.unmount();
  }, 30_000);

  it('several: in the book’s order, each its own « J’ai vu »; one that stopped more than once says how many times', async () => {
    const book = livre(lu([ISSA, AWA]));
    book.auVu(OUI, lu([ISSA]));
    const w = wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    expect(s.texts().indexOf('Issa Sawadogo')).toBeLessThan(s.texts().indexOf('Awa Traoré'));
    expect(s.shows('Arrêtée 3 fois, la dernière aujourd\'hui à 8 h 00, heure de Ouagadougou.')).toBe(true);
    expect(s.shows(t('incidents.ecran_quoi').replace('{quoi}', 'Error')), 'no place known: the name alone').toBe(true);

    await s.press(JAI_VU, 1);
    await attendre(s, () => !s.shows('Awa Traoré'), 'the second one taken away');
    expect(vus(w)).toEqual([{ supplierId: 'F-0001', dernier: HIER }]);
    expect(s.shows('Issa Sawadogo'), 'the other stays').toBe(true);
    s.unmount();
  }, 20_000);

  it('a supplier with no number to call, with no name, and himself', async () => {
    wire([livre(lu([ISSA, { ...AWA, supplierId: 'F-0009', nom: '', telephone: 'voir Issa' }, { ...AWA, supplierId: 'supplier-founder-001', nom: '', telephone: '' }])).route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    expect(s.texts().filter((x) => x === SANS_NUMERO), 'said for each').toHaveLength(3);
    expect(s.texts().some((x) => x.startsWith(t('commandes.appeler'))), 'and no button that would dial nothing').toBe(false);
    expect(s.shows('F-0009'), 'no card: the number the book gave').toBe(true);
    expect(s.shows(t('publier.pour_chips_vous')), 'his own page is « Vous »').toBe(true);
    expect(s.shows('supplier-founder-001')).toBe(false);
    s.unmount();
  }, 20_000);

  it('no page stopped: the room says nothing of it; a book of a release before says nothing either', async () => {
    for (const reponse of [lu([]), lu(undefined)]) {
      wire([livre(reponse).route]);
      const s = await chambre();
      await attendre(s, () => s.shows(t('incidents.retards_vide')), 'the read');
      expect(s.shows(TITRE) || s.canPress(JAI_VU)).toBe(false);
      s.unmount();
    }
  }, 20_000);
});

describe('« J’ai vu » says what became of it', () => {
  it('it stopped again since he read: the page stays with its new count, and says so; the next « J’ai vu » is for that one', async () => {
    const encore = { ...AWA, fois: 2, dernier: '2026-12-25T09:29:00.000Z' };
    const book = livre(lu([AWA]));
    book.auVu({ status: 409, json: { ok: false, reason: 'autre_arret' } }, lu([encore]));
    const w = wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    expect(s.shows(ENCORE)).toBe(false);
    await s.press(JAI_VU);
    await attendre(s, () => s.shows('Arrêtée 2 fois, la dernière aujourd\'hui à 9 h 29, heure de Ouagadougou.'), 'the new stop');
    expect(s.shows(ENCORE)).toBe(true);

    book.auVu(OUI, lu([]));
    await s.press(JAI_VU);
    await attendre(s, () => !s.shows(TITRE), 'taken away');
    expect(vus(w)).toEqual([{ supplierId: 'F-0001', dernier: HIER }, { supplierId: 'F-0001', dernier: encore.dernier }]);
    s.unmount();
  }, 20_000);

  it('the act failed — the book down, a refused key, no network: said, the page stays, and it can be pressed again', async () => {
    for (const panne of [PANNE, REFUSEE, 'coupee'] as const) {
      const book = livre(lu([AWA]));
      book.auVu(panne);
      const w = wire([book.route]);
      const s = await chambre();
      await attendre(s, () => s.shows(TITRE), 'the pages');
      await s.press(JAI_VU);
      await attendre(s, () => s.shows(RATE), `the failure said for ${JSON.stringify(panne)}`);
      expect(s.shows('Awa Traoré')).toBe(true);
      expect(lectures(w), 'nothing changed: nothing to read again').toBe(1);

      book.auVu(OUI, lu([]));
      await s.press(JAI_VU);
      await attendre(s, () => !s.shows(TITRE), 'taken away');
      s.unmount();
    }
  }, 30_000);

  it('while it leaves, and until the book is read again, it cannot be pressed twice; the rest of the room stays there, the other pages too', async () => {
    const book = livre(lu([ISSA, AWA]));
    book.auVu(OUI, lu([ISSA]));
    const w = wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    const { relacher } = retenir();
    await s.press(JAI_VU, 1);
    const enRoute = (): void => {
      expect(s.shows(t('sos.envoi'))).toBe(true);
      expect(s.canPress(t('sos.envoi'))).toBe(false);
      expect(s.shows('Awa Traoré')).toBe(true);
      expect(s.canPress(JAI_VU), 'the other page’s own act').toBe(true);
      expect(s.shows(t('incidents.retards_vide')), 'the messages, already read').toBe(true);
    };
    enRoute();
    await relacher(VU);
    await attendre(s, () => lectures(w) === 1 && vus(w).length === 1, 'taken by the book');
    await laisser(s);
    enRoute();
    await relacher(LECTURE);
    await attendre(s, () => !s.shows('Awa Traoré'), 'taken away');
    expect(vus(w)).toHaveLength(1);
    expect(s.shows('Issa Sawadogo')).toBe(true);
    s.unmount();
  }, 20_000);

  it('one that failed says so on its own card, never on another', async () => {
    const book = livre(lu([ISSA, AWA]));
    book.auVu(PANNE);
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    await s.press(JAI_VU, 1);
    await attendre(s, () => s.shows(RATE), 'the failure');
    expect(s.texts().filter((x) => x === RATE)).toHaveLength(1);
    expect(s.texts().indexOf(RATE), 'on the card pressed, the second').toBeGreaterThan(s.texts().indexOf('Awa Traoré'));
    s.unmount();
  }, 20_000);

  it('the read after « J’ai vu » fails: the room says it could not read, never « none »', async () => {
    const book = livre(lu([AWA]));
    book.auVu(OUI, PANNE);
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    await s.press(JAI_VU);
    await attendre(s, () => s.shows(ECHEC), 'the failed read');
    expect(s.shows('Awa Traoré'), 'the page he has seen does not come back').toBe(false);
    book.poser(lu([]));
    const { relacher } = retenir();
    await s.press('Réessayer');
    expect(s.shows(t('incidents.retards_lecture')), 'he asked: it says it reads').toBe(true);
    expect(s.shows(ECHEC)).toBe(false);
    await relacher(LECTURE);
    await attendre(s, () => s.shows(t('incidents.retards_vide')), 'read again');
    expect(s.shows(TITRE)).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('« Incidents » left open', () => {
  const MESSAGE = { orderId: 'ord-1', to: 'shop-plus', fact: 'accepted', since: HIER, retrying: true };

  it('reads again each minute, without a word and without a touch: a page that stops shows, and one seen from another device goes', async () => {
    const book = livre(lu([]));
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(t('incidents.retards_vide')), 'the first read');

    book.poser(lu([AWA]));
    const { relacher } = retenir();
    await uneMinute();
    expect(s.shows(t('incidents.retards_vide')), 'what was read stays meanwhile').toBe(true);
    expect(s.shows(t('incidents.retards_lecture'))).toBe(false);
    await relacher(LECTURE);
    await attendre(s, () => s.shows(TITRE), 'the page that stopped');
    expect(s.canPress('Appeler Awa Traoré') && s.canPress(JAI_VU)).toBe(true);

    book.poser(lu([]));
    await uneMinute();
    await relacher(LECTURE);
    await attendre(s, () => !s.shows(TITRE), 'seen elsewhere');
    s.unmount();
  }, 20_000);

  it('a minute’s read that fails: what he is reading stays, and the failure is said, until a read passes', async () => {
    const book = livre(lu([AWA], [MESSAGE]));
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    const lisible = (): boolean => s.shows('Awa Traoré') && s.shows('Réf. ORD1');

    book.poser(PANNE);
    await uneMinute();
    await attendre(s, () => s.shows(ECHEC), 'the failure said');
    expect(lisible()).toBe(true);
    const { relacher } = retenir();
    await s.press('Réessayer');
    expect(s.shows(t('incidents.retards_lecture')) && !s.shows(ECHEC), 'he asked: it says it reads').toBe(true);
    expect(lisible(), 'and takes nothing away').toBe(true);
    await relacher(LECTURE);
    await attendre(s, () => s.shows(ECHEC), 'failed again');
    expect(lisible()).toBe(true);

    book.poser(lu([AWA], [MESSAGE]));
    await uneMinute();
    await relacher(LECTURE);
    await attendre(s, () => !s.shows(ECHEC), 'read');
    expect(lisible()).toBe(true);
    s.unmount();
  }, 20_000);

  it('read as none, then a read that fails: it no longer says « none »; a first read that failed comes right by itself', async () => {
    const book = livre(lu([]));
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(t('incidents.retards_vide')), 'none');
    book.poser(PANNE);
    await uneMinute();
    await attendre(s, () => s.shows(ECHEC), 'the failure');
    expect(s.shows(t('incidents.retards_vide'))).toBe(false);
    s.unmount();

    const premier = await chambre();
    await attendre(premier, () => premier.shows(ECHEC), 'the first read failed');
    book.poser(lu([AWA]));
    await uneMinute();
    await attendre(premier, () => premier.shows(TITRE), 'the page');
    expect(premier.shows(ECHEC)).toBe(false);
    premier.unmount();
  }, 20_000);

  it('a minute’s read that left before « J’ai vu » and comes back after it never brings the page back', async () => {
    const book = livre(lu([AWA]));
    book.auVu(OUI, lu([]));
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    const { relacher, enRoute } = retenir(true);
    await uneMinute();
    await attendre(s, () => enRoute(LECTURE) === 1, 'the minute’s read, on its way back');
    await s.press(JAI_VU);
    await relacher(VU);
    await attendre(s, () => enRoute(LECTURE) === 2, 'the read after « J’ai vu »');
    await relacher(LECTURE, 'dernier');
    await attendre(s, () => !s.shows(TITRE), 'taken away');
    await relacher(LECTURE);
    await laisser(s);
    expect(s.shows(TITRE) || s.shows('Awa Traoré')).toBe(false);
    s.unmount();
  }, 20_000);

  it('the minute that passes while the read after « J’ai vu » is on its way starts none: he waits for that one', async () => {
    const book = livre(lu([AWA]));
    book.auVu(OUI, lu([]));
    wire([book.route]);
    const s = await chambre();
    await attendre(s, () => s.shows(TITRE), 'the pages');
    const { relacher, enRoute } = retenir();
    await s.press(JAI_VU);
    await relacher(VU);
    await attendre(s, () => enRoute(LECTURE) === 1, 'the read after « J’ai vu »');
    await uneMinute();
    await laisser(s);
    expect(enRoute(LECTURE)).toBe(1);
    await relacher(LECTURE);
    await attendre(s, () => !s.shows(TITRE), 'taken away');
    await uneMinute();
    expect(enRoute(LECTURE), 'and the minutes go on').toBe(1);
    s.unmount();
  }, 20_000);

  it('closed, it reads no more', async () => {
    const w = wire([livre(lu([])).route]);
    const s = await chambre();
    await attendre(s, () => s.shows(t('incidents.retards_vide')), 'the first read');
    s.unmount();
    vi.advanceTimersByTime(3 * ALERTES_RELECTURE_MS);
    await new Promise((r) => setTimeout(r, 50));
    expect(lectures(w)).toBe(1);
  }, 20_000);
});

describe('an answer this console cannot read', () => {
  const MESSAGE = { orderId: 'ord-1', to: 'shop-plus', fact: 'accepted', since: HIER, retrying: true };
  const bancals: readonly [string, unknown][] = [
    ['no list', 'x'],
    ['an entry that is nothing', [null]],
    ['no supplier', [{ ...AWA, supplierId: '' }]],
    ['no name field', [{ ...AWA, nom: undefined }]],
    ['no number field', [{ ...AWA, telephone: 7 }]],
    ['a count of none', [{ ...AWA, fois: 0 }]],
    ['half a time', [{ ...AWA, fois: 1.5 }]],
    ['no date', [{ ...AWA, dernier: 'hier' }]],
    ['no error', [{ ...AWA, erreur: null }]],
    ['places in one text', [{ ...AWA, ou: 'index' }]],
    ['a place that is a number', [{ ...AWA, ou: [1] }]],
  ];
  it.each(bancals)('%s: a read that failed, never a shorter list, and the messages beside it are not half shown', async (_quoi, ecrans) => {
    wire([livre({ status: 200, json: { retards: [MESSAGE] as never, total: 1, ecrans: ecrans as never } }).route]);
    const s = await chambre();
    await attendre(s, () => s.shows(ECHEC), 'the failed read');
    expect(s.shows(TITRE) || s.shows('Réf. ORD1')).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('the line above every page', () => {
  it('counts the suppliers, keeps its count over a failed read, and goes with a real read of none or a forgotten key', async () => {
    const appareil = storage({ [OPS_SLOT]: CLE });
    const book = livre(lu([ISSA, AWA]));
    const w = wire([book.route]);
    const s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(ligneN(2)), 'the count');
    expect(s.texts().filter((x) => x === VOIR_INCIDENTS)).toHaveLength(1);
    const minute = async (): Promise<void> => {
      const avant = lectures(w);
      await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
      await attendre(s, () => lectures(w) > avant, 'read again at the minute');
      await laisser(s);
    };
    book.poser(PANNE);
    await minute();
    expect(s.shows(ligneN(2)), 'kept').toBe(true);
    book.poser(lu([AWA]));
    await minute();
    expect(s.shows(LIGNE_UN)).toBe(true);
    book.poser(lu([]));
    await minute();
    expect(s.texts()).toEqual([]);

    book.poser(lu([AWA]));
    await minute();
    expect(s.shows(LIGNE_UN)).toBe(true);
    appareil.delete(OPS_SLOT);
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(s, () => !s.shows(LIGNE_UN), 'nothing said without his key');
    s.unmount();
  }, 30_000);

  it('with a late message too: both said, one way to Incidents', async () => {
    const MESSAGE = { orderId: 'ord-1', to: 'shop-plus', fact: 'accepted', since: HIER, retrying: true };
    wire([livre(lu([AWA], [MESSAGE])).route]);
    const s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(LIGNE_UN) && s.shows(t('incidents.ligne_retard_un')), 'both');
    expect(s.texts().filter((x) => x === VOIR_INCIDENTS)).toHaveLength(1);
    s.unmount();

    wire([livre(lu([], [MESSAGE])).route]);
    const seul = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(seul, () => seul.shows(t('incidents.ligne_retard_un')), 'the message');
    expect(seul.texts(), 'and not a word on pages').toEqual([t('incidents.ligne_retard_un'), VOIR_INCIDENTS]);
    seul.unmount();
  }, 20_000);
});
