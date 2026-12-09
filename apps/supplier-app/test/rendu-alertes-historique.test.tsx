import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { AppV2 } from '../src/v2/AppV2';
import { livreHistorique, ouverte, vue, TAILLE_PAGE, type HistoriqueDouble } from './alertes-historique-double';

/**
 * ═══ RENDU-RÉEL — the alerts he has already seen, on Opérations ═══
 *
 * Under Séra's open alerts, « Voir les alertes déjà vues » opens a desk that
 * reads Séra's whole book in pages and shows each alert he closed, with when.
 * Walked on his real console (AppV2), pressing the real controls; only
 * `fetch` and the browser's storage are doubled. Séra's book is
 * `alertes-historique-double.ts`; every other door at Séra's base meets a
 * network fault, and Boutik+'s own services go to the harness, unrouted.
 *
 * ⚠ UNTIL SÉRA'S PAGED READ IS RECORDED, the walks whose book answers a seen
 * line or a `suite` fail AFTER their own checks pass: the harness refuses a
 * stand-in answer no recording holds (« a stand-in said what the real door
 * never says »). That red is the certification waiting, by design.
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
const FERMER = 'Fermer';
const SANS_CLE = 'Les alertes Séra ont besoin de la clé Séra. Tapez-la dans « Coursiers ».';
const OUVERTE_TITRE = 'Colis prêt, sans course';

const aujourdhui = (h: number, m: number): string => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m)).toISOString();
};

/**
 * Séra's base: the book on its alerts door, a network fault on every other
 * door. `couper` cuts the whole-book read only; `sansOuvertes` cuts the open
 * read above, so only the desk ever hears the book.
 */
function brancher(livre: HistoriqueDouble, o: { sansOuvertes?: boolean } = {}): { couper(c: boolean): void } {
  wire([livre.route]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let coupe = false;
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.origin === new URL(SERA_BASE).origin) {
      if (url.pathname !== '/ops/alertes') throw new TypeError('Failed to fetch');
      const tout = url.searchParams.get('tout') === '1';
      if ((coupe && tout) || (o.sansOuvertes === true && !tout)) throw new TypeError('Failed to fetch');
    }
    return viaWire(input, init);
  };
  return { couper: (c) => { coupe = c; } };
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
  await screen.press('Opérations');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

/** Open the desk from its button and wait for the first page to have answered. */
async function ouvrirHistorique(screen: Screen): Promise<void> {
  expect(screen.canPress(OUVRIR), 'the history button is there and pressable').toBe(true);
  await screen.press(OUVRIR);
  await attendre(screen, () => screen.shows(TITRE) && !screen.shows(LECTURE), 'the history desk read its first page');
}

const lignesVues = (screen: Screen): string[] => screen.texts().filter((t) => t.startsWith('Vue ') && t.endsWith(', heure de Ouagadougou.'));
const combien = (screen: Screen, phrase: string): number => screen.texts().filter((t) => t === phrase).length;

describe('the alerts already seen: opened, read, paged, and closed again', () => {
  it('opens on his tap, shows each seen alert with when he saw it, keeps the open alert out of it, and closes with « Fermer »', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [
      ouverte('ready_package_no_task', 'ord-ouverte', '2026-12-01T08:00:00.000Z'),
      vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', aujourdhui(9, 5)),
      vue('message_not_delivered', 'ord-v2', '2026-11-27T10:00:00.000Z', '2026-11-28T13:55:00.000Z'),
    ]);
    brancher(livre);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(OUVERTE_TITRE), 'the open alert above');
    expect(livre.pages, 'nothing of the history is read before he asks').toEqual([]);

    await ouvrirHistorique(screen);
    expect(livre.pages, 'the first page of the whole book, asked once').toEqual([null]);
    expect(screen.shows('Code de la cliente bloqué')).toBe(true);
    expect(screen.shows('Commande ord-v1')).toBe(true);
    expect(screen.shows("Shop+ n'a pas encore reçu un message de Séra")).toBe(true);
    expect(screen.shows('Commande ord-v2')).toBe(true);
    expect(lignesVues(screen)).toEqual([
      "Vue aujourd'hui à 9 h 05, heure de Ouagadougou.",
      'Vue le 28/11 à 13 h 55, heure de Ouagadougou.',
    ]);
    expect(combien(screen, OUVERTE_TITRE), 'the open alert is shown once — above, never in the history').toBe(1);
    expect(screen.shows(VIDE) || screen.shows(PLUS) || screen.shows(ILLISIBLE)).toBe(false);

    expect(combien(screen, FERMER), 'one « Fermer » on screen: the desk’s').toBe(1);
    await screen.press(FERMER);
    await attendre(screen, () => !screen.shows(TITRE), 'the desk closed');
    expect(screen.canPress(OUVRIR), 'the button is back').toBe(true);
    expect(screen.shows(OUVERTE_TITRE), 'the open alert stays').toBe(true);
    screen.unmount();
  }, 30_000);

  it(`more than ${TAILLE_PAGE} seen: the newest ${TAILLE_PAGE} first, « Voir les plus anciennes » adds the rest under them, and Séra's mark goes back as given`, async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const lignes = Array.from({ length: TAILLE_PAGE + 50 }, (_, i) =>
      vue('pickup_check_locked', `ord-p${String(i).padStart(3, '0')}`, '2026-11-01T08:00:00.000Z', new Date(Date.UTC(2026, 10, 2, 8, 0) + i * 60_000).toISOString()));
    const livre = livreHistorique(CLE, lignes);
    brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(lignesVues(screen)).toHaveLength(TAILLE_PAGE);
    expect(screen.shows('Commande ord-p249'), 'the newest first').toBe(true);
    expect(screen.shows('Commande ord-p049')).toBe(false);
    expect(screen.canPress(PLUS)).toBe(true);

    await screen.press(PLUS);
    await attendre(screen, () => lignesVues(screen).length === TAILLE_PAGE + 50, 'the older page added');
    expect(livre.pages).toEqual([null, livre.marque(TAILLE_PAGE)]);
    const textes = screen.texts();
    expect(textes.indexOf('Commande ord-p049'), 'the older ones come under the newer').toBeGreaterThan(textes.indexOf('Commande ord-p050'));
    expect(screen.shows(PLUS), 'no further page, no button').toBe(false);
    expect(screen.shows(VIDE)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('nothing seen yet: it says so, and offers no older page', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [ouverte('ready_package_no_task', 'ord-ouverte', '2026-12-01T08:00:00.000Z')]);
    brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    expect(screen.shows(VIDE)).toBe(true);
    expect(lignesVues(screen)).toEqual([]);
    expect(screen.shows(PLUS)).toBe(false);
    expect(screen.canPress(FERMER)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('Séra not answering: the desk says the history could not be read, and « Réessayer » reads it once Séra answers', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const livre = livreHistorique(CLE, [vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', '2026-11-28T13:55:00.000Z')]);
    const sera = brancher(livre);
    sera.couper(true);
    const screen = await ouvrirOperations();
    const reessaisAvant = combien(screen, REESSAYER);
    await ouvrirHistorique(screen);
    expect(screen.shows(ILLISIBLE)).toBe(true);
    expect(screen.shows(VIDE), 'a history not read is never « nothing seen »').toBe(false);
    expect(combien(screen, REESSAYER), 'the desk’s own « Réessayer »').toBe(reessaisAvant + 1);
    expect(screen.canPress(REESSAYER)).toBe(true);
    expect(screen.canPress(FERMER), 'a way out').toBe(true);

    sera.couper(false);
    // The desk renders above every other section on Opérations: its « Réessayer » is the first.
    await screen.press(REESSAYER, 0);
    await attendre(screen, () => screen.shows('Commande ord-v1'), 'the history read on « Réessayer »');
    expect(screen.shows(ILLISIBLE)).toBe(false);
    expect(lignesVues(screen)).toEqual(['Vue le 28/11 à 13 h 55, heure de Ouagadougou.']);
    screen.unmount();
  }, 30_000);

  it('an older page that does not come: what was shown stays, and « Réessayer » asks for that same page', async () => {
    storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: CLE });
    const lignes = Array.from({ length: TAILLE_PAGE + 1 }, (_, i) =>
      vue('return_handover_locked', `ord-r${String(i).padStart(3, '0')}`, '2026-11-01T08:00:00.000Z', new Date(Date.UTC(2026, 10, 2, 8, 0) + i * 60_000).toISOString()));
    const livre = livreHistorique(CLE, lignes);
    const sera = brancher(livre);
    const screen = await ouvrirOperations();
    await ouvrirHistorique(screen);
    sera.couper(true);
    await screen.press(PLUS);
    await attendre(screen, () => screen.shows(ILLISIBLE), 'the failed page said');
    expect(lignesVues(screen), 'what was shown stays').toHaveLength(TAILLE_PAGE);

    sera.couper(false);
    await screen.press(REESSAYER, 0);
    await attendre(screen, () => lignesVues(screen).length === TAILLE_PAGE + 1, 'the same page asked again');
    expect(livre.pages.filter((p) => p !== null)).toEqual([livre.marque(TAILLE_PAGE)]);
    expect(screen.shows('Commande ord-r000')).toBe(true);
    expect(screen.shows(ILLISIBLE)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('a key Séra refuses: it is cleared from this browser, and the desk says where the key goes', async () => {
    const cles = storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: 'une-cle-que-sera-refuse' });
    const livre = livreHistorique(CLE, [vue('drop_code_locked', 'ord-v1', '2026-12-01T07:00:00.000Z', '2026-11-28T13:55:00.000Z')]);
    // The open read above never reaches the book, so the refusal is the desk's own.
    brancher(livre, { sansOuvertes: true });
    const screen = await ouvrirOperations();
    expect(cles.get(CLE_SERA), 'the key is still on this browser when the desk opens').toBe('une-cle-que-sera-refuse');
    await ouvrirHistorique(screen);
    await attendre(screen, () => screen.shows(SANS_CLE), 'the « no key » sentence');
    expect(livre.pages, 'the desk asked the book').toEqual([null]);
    expect(cles.has(CLE_SERA), 'the refused key is cleared').toBe(false);
    expect(screen.shows('Commande ord-v1')).toBe(false);
    expect(screen.canPress(FERMER)).toBe(true);
    screen.unmount();
  }, 30_000);
});
