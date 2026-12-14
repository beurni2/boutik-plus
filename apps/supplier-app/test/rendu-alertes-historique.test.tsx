import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { ouvrir } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { livreHistorique, ouverte, vue, type HistoriqueDouble } from './alertes-historique-double';

/**
 * ═══ RENDU-RÉEL — the alerts he has already seen, on Opérations ═══
 *
 * Under Séra's open alerts, « Voir les alertes déjà vues » opens a desk that
 * reads Séra's whole book, page after page, and shows each alert he closed,
 * newest first, with when. BOUTIK-R2 phase 5b (pack F-75): the desk is a page
 * of the « Incidents » room, left by its « Retour »; each seen alert opens its
 * own page, which reads and never acts. Séra pages in its own storage order, never by
 * time: the order on screen is the console's. Walked on his real console
 * (AppV2), pressing the real controls; only `fetch` and the browser's storage
 * are doubled. Séra's book is `alertes-historique-double.ts`; every other door
 * at Séra's base meets a network fault, and Boutik+'s own services go to the
 * harness, unrouted.
 *
 * The stand-in is judged against the canon's recordings (3.40.0) by the harness.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const CLE = 'cle-sera-du-fondateur';

const PERDU = 'Colis perdu en route';
const OUVRIR = 'Voir les alertes déjà vues';
const TITRE = 'Alertes déjà vues';
const LECTURE = 'Lecture chez Séra…';
const VIDE = "Aucune alerte vue pour l'instant.";
const PLUS = 'Voir les plus anciennes';
const ILLISIBLE = "L'historique n'a pas pu être lu. Réessayez.";
const REESSAYER = 'Réessayer';
const RETOUR = 'Retour';
const SANS_CLE = 'Les alertes Séra ont besoin de la clé Séra. Tapez-la dans « Livraisons ».';
const VERIF_BLOQUEE = 'Vérification au ramassage bloquée';

const aujourdhui = (h: number, m: number): string => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m)).toISOString();
};
const pad = (i: number): string => String(i).padStart(3, '0');
const aLaMinute = (debut: number, i: number): string => new Date(debut + i * 60_000).toISOString();

/**
 * 150 ready-parcel closes seen early in November, then 100 custody closes
 * seen later: Séra keeps the ready-parcel closes first, so its first page
 * holds the OLDEST 150 and the second page the newest 50.
 */
const LIVRE_DEUX_PAGES = [
  ...Array.from({ length: 150 }, (_, i) => vue('ready_package_no_task', `ord-a${pad(i)}`, '2026-11-01T08:00:00.000Z', aLaMinute(Date.UTC(2026, 10, 2, 8, 0), i))),
  ...Array.from({ length: 100 }, (_, i) => vue('drop_code_locked', `ord-b${pad(i)}`, '2026-11-01T08:00:00.000Z', aLaMinute(Date.UTC(2026, 10, 10, 8, 0), i))),
];
/** The same book, newest seen first. */
const DEUX_PAGES_DU_PLUS_RECENT = [
  ...Array.from({ length: 100 }, (_, i) => `Commande ord-b${pad(99 - i)}`),
  ...Array.from({ length: 150 }, (_, i) => `Commande ord-a${pad(149 - i)}`),
];

type Coupure = 'aucune' | 'livre' | 'suivantes';

/**
 * Séra's base: the book on its alerts door, a network fault on every other
 * door. `couper('livre')` cuts every whole-book read, `couper('suivantes')`
 * every page after the first; `sansOuvertes` cuts the open read above, so
 * only the desk ever hears the book. `asks` holds every whole-book read the
 * console sent, cut or not, by its `apres`.
 */
function brancher(livre: HistoriqueDouble, o: { sansOuvertes?: boolean } = {}): { couper(c: Coupure): void; asks: (string | null)[] } {
  wire([livre.route]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let coupure: Coupure = 'aucune';
  const asks: (string | null)[] = [];
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.origin === new URL(SERA_BASE).origin) {
      if (url.pathname !== '/ops/alertes') throw new TypeError('Failed to fetch');
      const tout = url.searchParams.get('tout') === '1';
      const suivante = tout && [...url.searchParams.keys()].some((k) => k !== 'tout');
      if (tout) asks.push(url.searchParams.get('apres'));
      if ((coupure === 'livre' && tout) || (coupure === 'suivantes' && suivante) || (o.sansOuvertes === true && !tout)) throw new TypeError('Failed to fetch');
    }
    return viaWire(input, init);
  };
  return { couper: (c) => { coupure = c; }, asks };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 120 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts().slice(0, 60))}`).toBe(true);
}

async function ouvrirOperations(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  await ouvrir(screen, 'Incidents');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

/** Open the desk from its button and wait until it has stopped reading. */
async function ouvrirHistorique(screen: Screen): Promise<void> {
  expect(screen.canPress(OUVRIR), 'the history button is there and pressable').toBe(true);
  await screen.press(OUVRIR);
  await attendre(screen, () => screen.shows(TITRE) && !screen.shows(LECTURE), 'the history desk read the book');
}

/** What the desk itself shows: everything under its title (the page is the desk alone). */
const bureau = (screen: Screen): string[] => {
  const t = screen.texts();
  return t.slice(t.indexOf(TITRE) + 1);
};
const commandes = (screen: Screen): string[] => bureau(screen).filter((t) => t.startsWith('Commande '));
const lignesVues = (screen: Screen): string[] => bureau(screen).filter((t) => t.startsWith('Vue ') && t.endsWith(', heure de Ouagadougou.'));
const combien = (screen: Screen, phrase: string): number => screen.texts().filter((t) => t === phrase).length;

describe('the alerts already seen: read whole, shown newest first, paged on screen, and closed again', () => {
  it('opens on his tap, shows each seen alert newest first with when he saw it, keeps the open alerts out of it, opens a seen alert read-only, and goes back with « Retour »', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [
      ouverte('pickup_check_locked', 'ord-ouverte', '2026-12-01T08:00:00.000Z'),
      ouverte('ready_package_no_task', 'ord-pret', '2026-12-01T09:00:00.000Z'),
      vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', aujourdhui(9, 5)),
      // Seen at the same moment: Séra keeps the ready-parcel close first; by id, the message comes first.
      vue('ready_package_no_task', 'ord-v3', '2026-11-19T07:00:00.000Z', '2026-11-20T10:00:00.000Z'),
      vue('message_not_delivered', 'ord-v4', '2026-11-19T07:00:00.000Z', '2026-11-20T10:00:00.000Z'),
      vue('return_handover_locked', 'ord-v2', '2026-11-17T10:00:00.000Z', '2026-11-18T13:55:00.000Z'),
    ]);
    const sera = brancher(livre);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(VERIF_BLOQUEE) && screen.shows('Commande ord-pret'), 'the open alerts above');
    expect(sera.asks, 'nothing of the history is read before he asks').toEqual([]);

    await ouvrirHistorique(screen);
    expect(sera.asks, 'one page holds the whole book: read once').toEqual([null]);
    expect(commandes(screen), 'newest seen first, never Séra’s order').toEqual(['Commande ord-v1', 'Commande ord-v4', 'Commande ord-v3', 'Commande ord-v2']);
    expect(bureau(screen)).toContain('Code de la cliente bloqué');
    expect(bureau(screen)).toContain("Shop+ n'a pas encore reçu un message de Séra");
    expect(bureau(screen)).toContain('Retour chez le vendeur bloqué');
    expect(lignesVues(screen)).toEqual([
      "Vue aujourd'hui à 9 h 05, heure de Ouagadougou.",
      'Vue le 20/11 à 10 h 00, heure de Ouagadougou.',
      'Vue le 20/11 à 10 h 00, heure de Ouagadougou.',
      'Vue le 18/11 à 13 h 55, heure de Ouagadougou.',
    ]);
    expect(bureau(screen), 'an open alert is never history').not.toContain(VERIF_BLOQUEE);
    expect(combien(screen, VERIF_BLOQUEE), 'the page is the history alone').toBe(0);
    expect(screen.shows(VIDE) || screen.shows(PLUS) || screen.shows(ILLISIBLE)).toBe(false);

    // A seen alert opens on its own page: the facts Séra kept and when he saw it; nothing to press but « Retour ».
    await screen.press('Retour chez le vendeur bloqué');
    await attendre(screen, () => !screen.shows(TITRE), 'the seen alert’s page');
    expect(screen.shows('Commande ord-v2')).toBe(true);
    expect(screen.shows('Vue le 18/11 à 13 h 55, heure de Ouagadougou.')).toBe(true);
    expect(screen.shows('Une alerte vue n’est pas forcément réglée.'), 'seen is not solved').toBe(true);
    expect(screen.canPress("J'ai vu"), 'a seen alert is never closed again').toBe(false);
    await screen.press(RETOUR);
    await attendre(screen, () => screen.shows(TITRE) && commandes(screen).length === 4, 'back on the history, as it was');
    expect(sera.asks, 'no new read for coming back').toEqual([null]);

    expect(combien(screen, RETOUR), 'one « Retour » on screen: the page’s').toBe(1);
    // « Retour chez le vendeur bloqué » is a row of the desk: the page's own « Retour » is drawn first.
    await screen.press(RETOUR, 0);
    await attendre(screen, () => !screen.shows(TITRE), 'the desk closed');
    expect(screen.canPress(OUVRIR), 'the button is back').toBe(true);
    expect(screen.shows(VERIF_BLOQUEE), 'the open alert stays').toBe(true);
    screen.unmount();
  }, 30_000);

  it('a book on two pages, out of time order: both read before anything shows, the newest 200 first, and « Voir les plus anciennes » shows the rest without asking Séra again', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, LIVRE_DEUX_PAGES);
    const sera = brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(sera.asks, 'the first page, then the next with Séra’s mark as given').toEqual([null, livre.cles[199]]);
    expect(commandes(screen), 'the newest 200, whichever page they came on').toEqual(DEUX_PAGES_DU_PLUS_RECENT.slice(0, 200));
    expect(lignesVues(screen)).toHaveLength(200);
    expect(screen.canPress(PLUS)).toBe(true);

    await screen.press(PLUS);
    await attendre(screen, () => commandes(screen).length === 250, 'the older ones shown');
    expect(commandes(screen), 'the older ones come under the newer').toEqual(DEUX_PAGES_DU_PLUS_RECENT);
    expect(sera.asks, 'no new read on « Voir les plus anciennes »').toEqual([null, livre.cles[199]]);
    expect(screen.shows(PLUS), 'nothing more to show, no button').toBe(false);
    expect(screen.shows(VIDE) || screen.shows(ILLISIBLE)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('the second page does not come: nothing is shown as if it were the whole history, and « Réessayer » asks for that page only, keeping the first', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, LIVRE_DEUX_PAGES);
    const sera = brancher(livre);
    sera.couper('suivantes');
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(sera.asks).toEqual([null, livre.cles[199]]);
    expect(screen.shows(ILLISIBLE)).toBe(true);
    expect(commandes(screen), 'half a book is never shown as the book').toEqual([]);
    expect(screen.shows(VIDE) || screen.shows(PLUS)).toBe(false);
    expect(screen.canPress(RETOUR), 'a way out').toBe(true);

    sera.couper('aucune');
    // The desk is drawn above the console's own read notice: its « Réessayer » is the first.
    await screen.press(REESSAYER, 0);
    await attendre(screen, () => commandes(screen).length === 200, 'the history read on « Réessayer »');
    expect(sera.asks, 'the failed page asked again, and only it').toEqual([null, livre.cles[199], livre.cles[199]]);
    expect(livre.pages, 'the first page reached Séra once').toEqual([null, livre.cles[199]]);
    expect(commandes(screen), 'the first page kept: the whole book, newest first').toEqual(DEUX_PAGES_DU_PLUS_RECENT.slice(0, 200));
    expect(screen.shows(ILLISIBLE)).toBe(false);
    expect(screen.canPress(PLUS)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('an answer with no `suite` — a Séra that answers only its open list — says the history could not be read, never « nothing seen »', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(
      CLE,
      [ouverte('pickup_check_locked', 'ord-ouverte', '2026-12-01T08:00:00.000Z'), vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', '2026-11-18T13:55:00.000Z')],
      { ancienSera: true },
    );
    const sera = brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(sera.asks).toEqual([null]);
    expect(screen.shows(ILLISIBLE)).toBe(true);
    expect(screen.shows(VIDE), 'an open list is never « nothing seen »').toBe(false);
    expect(commandes(screen)).toEqual([]);
    expect(screen.canPress(REESSAYER) && screen.canPress(RETOUR)).toBe(true);

    await screen.press(REESSAYER, 0);
    await attendre(screen, () => sera.asks.length === 2 && screen.shows(ILLISIBLE) && !screen.shows(LECTURE), 'read again on « Réessayer »');
    expect(sera.asks).toEqual([null, null]);
    expect(screen.shows(VIDE)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('nothing seen yet: it says so, and offers nothing older', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [ouverte('pickup_check_locked', 'ord-ouverte', '2026-12-01T08:00:00.000Z')]);
    brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(screen.shows(VIDE)).toBe(true);
    expect(commandes(screen)).toEqual([]);
    expect(screen.shows(PLUS) || screen.shows(ILLISIBLE)).toBe(false);
    expect(screen.canPress(RETOUR)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('Séra not answering: the desk says the history could not be read, and « Réessayer » reads it once Séra answers', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', '2026-11-18T13:55:00.000Z')]);
    const sera = brancher(livre);
    sera.couper('livre');
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(screen.shows(ILLISIBLE)).toBe(true);
    expect(screen.shows(VIDE), 'a history not read is never « nothing seen »').toBe(false);
    const t = screen.texts();
    expect(t[t.indexOf(ILLISIBLE) + 1], 'the desk’s own « Réessayer », right under what failed').toBe(REESSAYER);
    expect(screen.canPress(RETOUR), 'a way out').toBe(true);

    sera.couper('aucune');
    await screen.press(REESSAYER, 0);
    await attendre(screen, () => commandes(screen).length === 1, 'the history read on « Réessayer »');
    expect(screen.shows(ILLISIBLE)).toBe(false);
    expect(lignesVues(screen)).toEqual(['Vue le 18/11 à 13 h 55, heure de Ouagadougou.']);
    screen.unmount();
  }, 30_000);

  it('a key Séra refuses: it is cleared from this browser, and the desk says where the key goes', async () => {
    const cles = storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: 'une-cle-que-sera-refuse' });
    const livre = livreHistorique(CLE, [vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', '2026-11-18T13:55:00.000Z')]);
    // The open read above never reaches the book, so the refusal is the desk's own.
    brancher(livre, { sansOuvertes: true });
    const screen = await ouvrirOperations();
    expect(cles.get(CLE_SERA), 'the key is still on this browser when the desk opens').toBe('une-cle-que-sera-refuse');
    await ouvrirHistorique(screen);
    await attendre(screen, () => screen.shows(SANS_CLE), 'the « no key » sentence');
    expect(livre.pages, 'the desk asked the book').toEqual([null]);
    expect(cles.has(CLE_SERA), 'the refused key is cleared').toBe(false);
    expect(commandes(screen)).toEqual([]);
    expect(screen.canPress(RETOUR)).toBe(true);
    screen.unmount();
  }, 30_000);
});
