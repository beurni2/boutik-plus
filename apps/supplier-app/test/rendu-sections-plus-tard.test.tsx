import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { avecLimite } from '../src/ui/limite-erreur';
import { SOperations } from '../src/operations/screen';
import { SZoneCoursiers } from '../src/coursiers/zone';

/**
 * ═══ RENDU-RÉEL — A SECTION THAT LOADS LATER COSTS ONLY ITSELF WHEN ITS FILE DOES NOT COME ═══
 *
 * Three parts of the founder's console are their own files, fetched after the
 * console opens: the « Incidents » room (BOUTIK-R2 phase 5b: Séra's alerts,
 * « Colis perdu en route » and « À vérifier », which no other room carries
 * any more), the « Fonds » zone, and « Ne porte jamais pour ce fournisseur »
 * on the riders desk. On a page
 * opened with no network after a release, such a file may not come. Each walk:
 *   · the file does not arrive: the console stays (the page's own boundary
 *     never takes it over), and the rest of the console is still his to use.
 *     The console's own rooms (RECHARGER-1) say the part did not open and that
 *     a new version may have come, with « Recharger la page » and « Réessayer »;
 *     the riders desk's section still says « Ça n'a pas marché. Réessayez. »
 *     with « Réessayer »;
 *   · « Réessayer », with the file back, loads the real section and he
 *     reaches its next step.
 *
 * The console is mounted inside the page's own boundary, exactly as the page
 * root mounts it (`avecLimite`, index.ts), so a throw that would replace the
 * whole console shows here as « Recharger » — which the harness fails.
 *
 * ═══ BOUNDS OF THE ONE IMPORT DOUBLE (coordinator's ruling, as in
 * rendu-fournisseur-flux-pret.test.tsx) ═══
 * · It ONLY makes the load fail. Its factory throws the error a browser gives
 *   when a lazily loaded file cannot be fetched; it never returns a module, so
 *   no app code is replaced by a stand-in.
 * · It is set in one walk only, and removed before the « Réessayer » tap,
 *   which loads the real file.
 * · Everything else is the harness's usual boundary: `fetch` and the browser
 *   storage — and, in the console's two walks, the page's own reload
 *   (`location.reload`, a host boundary), recorded and never run.
 * · APPEARANCE: nothing.
 */

const INCIDENTS = '../src/incidents/zone';
const FONDS = '../src/fonds/zone';
const EXCLUSIONS = '../src/coursiers/exclusions';
const PANNE = (): never => {
  throw new TypeError('Failed to fetch dynamically imported module');
};

const OPS = 'cle-ops';
const ECHEC = "Ça n'a pas marché. Réessayez.";
const REESSAYER = 'Réessayer';
/** RECHARGER-1 — what a part of the console says when its file did not come. */
const ABSENTE = "Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.";
const RECHARGER = 'Recharger la page';
/** Said by a room over its own lists (ACTUALISER-VRAI-1): never while its file has not come. */
const AUTO = 'La page se met à jour toute seule, chaque minute.';
/** The foot of every zone: pressable means his console is still there, and the rest of the zone is still his. */
const PIED = 'Oublier la clé sur cet appareil';

const SALLE = 'Incidents';
const PERDU_SENS = 'Vous seul le déclarez, et seulement quand un coursier a le colis en main.';
const PERDU_PAS_RELIE = "Cette console n'est pas reliée à Séra. Aucun colis ne peut être déclaré perdu ici.";
const FONDS_CLE = 'Clé du fonds';
const FONDS_OUVRIR = 'Ouvrir le registre';

const EXCLU_TITRE = 'Ne porte jamais pour ce fournisseur';
const EXCLU_VIDE = "Aucun pour l'instant.";
const LISTE_ARRIVEE = "La liste n'est pas arrivée.";

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

afterEach(() => {
  vi.doUnmock(INCIDENTS);
  vi.doUnmock(FONDS);
  vi.doUnmock(EXCLUSIONS);
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('the console: « Incidents » and « Fonds » load after it opens', () => {
  const lieuAvant = (globalThis as { location?: unknown }).location;
  let rechargements = 0;
  /** What the board reads, answered emptily: the board is not this walk's subject. */
  const planche: Route[] = [
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
    (path, body) => (path === '/fulfillment/limite-provisoire' && body === null ? { status: 200, json: { ok: true, actif: true } } : null),
  ];
  const Console = avecLimite(SOperations);

  beforeEach(() => {
    wiredEnv();
    // The fund's address is set, so the zone that loads opens on its own door.
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://protection.test';
    storage({ 'boutik.operateur.cle': OPS });
    rechargements = 0;
    (globalThis as { location?: unknown }).location = { reload: () => { rechargements += 1; } };
  });
  afterEach(() => {
    (globalThis as { location?: unknown }).location = lieuAvant;
  });

  async function ouvrirConsole(zone: 'fournisseurs' | 'incidents' = 'fournisseurs'): Promise<Screen> {
    wire(planche);
    const screen = await mountEcran(<Console zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await screen.settle();
    return screen;
  }

  it('« Incidents » does not arrive: the console stays, the room says so under its name, « Recharger la page » reloads, and « Réessayer » loads it', async () => {
    vi.doMock(INCIDENTS, PANNE);
    const screen = await ouvrirConsole('incidents');
    await attendre(screen, () => screen.shows(ABSENTE), 'the room saying its file did not come');

    // The tree survived: his console is still there, and its doors still open.
    expect(screen.canPress(PIED), 'the rest of the zone went with the room').toBe(true);
    expect(screen.shows(AUTO), 'nothing refreshes by itself here yet').toBe(false);
    // It is said where the room stands, under the room's own name.
    const t = screen.texts();
    expect(t[t.indexOf(ABSENTE) - 1], 'the line does not say what did not open').toBe(SALLE);
    expect(screen.shows(ECHEC), 'a file that did not come said as an act that failed').toBe(false);
    expect(screen.shows(PERDU_SENS), 'the room claimed to have loaded').toBe(false);
    // The page's own reload is offered and wired.
    await screen.press(RECHARGER);
    expect(rechargements, '« Recharger la page » reloaded nothing').toBe(1);
    expect(screen.canPress(REESSAYER), 'no way to try the load again').toBe(true);

    vi.doUnmock(INCIDENTS);
    await screen.press(REESSAYER);
    await attendre(screen, () => screen.shows(PERDU_SENS), 'the real section after « Réessayer »');
    expect(screen.shows(PERDU_PAS_RELIE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(AUTO), 'the room is there, and says it of its own lists').toBe(true);
    expect(screen.shows(ABSENTE), 'the line stayed after the section loaded').toBe(false);
    screen.unmount();
  }, 20_000);

  it('« Fonds » does not arrive: the console stays, the zone says so, and « Réessayer » opens the fund\'s door', async () => {
    const screen = await ouvrirConsole();
    await attendre(screen, () => screen.canPress(PIED), 'the console, opened on « fournisseurs »');
    expect(screen.shows(PERDU_SENS), 'no lost-parcel section outside « Incidents »').toBe(false);

    vi.doMock(FONDS, PANNE);
    // The console's menu changes the zone (BOUTIK-R2 phase 2): the SAME
    // mounted desk is given « fonds », exactly as the frame does it.
    await screen.rerender(<Console zone="fonds" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(ABSENTE), 'the zone saying its file did not come');
    expect(screen.canPress(PIED), 'the rest of the zone went with this one').toBe(true);
    expect(screen.shows(ECHEC), 'a file that did not come said as an act that failed').toBe(false);
    expect(screen.shows(FONDS_CLE), 'the zone claimed to have loaded').toBe(false);
    await screen.press(RECHARGER);
    expect(rechargements, '« Recharger la page » reloaded nothing').toBe(1);
    expect(screen.canPress(REESSAYER), 'no way to try the load again').toBe(true);

    vi.doUnmock(FONDS);
    await screen.press(REESSAYER);
    await attendre(screen, () => screen.canPress(FONDS_OUVRIR), 'the fund\'s door after « Réessayer »');
    expect(screen.shows(FONDS_CLE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ABSENTE), 'the line stayed after the zone loaded').toBe(false);
    screen.unmount();
  }, 20_000);
});

describe('the riders desk: « Ne porte jamais pour ce fournisseur » loads when he opens it', () => {
  const T = '2026-12-06T09:00:00.000Z';
  const BOSS = {
    riderId: 'rider-boss',
    displayName: 'Boss',
    phoneAlias: 'alias-rider-boss',
    certified: true,
    privacyAck: { ackAt: T, noticeVersion: 'privacy-notice.v1' },
    shift: { status: 'on_shift', startedAt: T, confirmedBy: 'server' },
    assignable: true,
  };
  const PLANCHE_VIDE = { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} };

  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage({ 'boutik.coursiers.cle': 'cle-ops-test', 'boutik.operateur.cle': 'cle-ops-boutik' });
  });

  /** RECHARGER-1 — what a part that did not come says (the shared « partie absente » card). */
  const PARTIE_ABSENTE = "Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.";

  it('the section\'s file does not arrive: it says the part could not open (not that a list did) and offers « Recharger la page », and « Réessayer » opens the list Séra holds', async () => {
    // the page's own reload, stood in where a browser has it
    const rechargements: number[] = [];
    (globalThis as { location?: unknown }).location = { reload: () => rechargements.push(1) };
    const lectures = { exclusions: 0 };
    wire([
      (path, body) => {
        if (path !== '/ops/riders/exclusions' || body !== null) return null;
        lectures.exclusions += 1;
        return { status: 200, json: { ok: true, exclusions: [] } as never };
      },
      (path, body) => (path === '/ops/riders' && body === null ? { status: 200, json: { ok: true, riders: [BOSS] } as never } : null),
      (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } as never } : null),
      (path) => (path === '/ops/board' ? { status: 200, json: { ok: true, board: PLANCHE_VIDE } as never } : null),
      (path) =>
        path === '/fulfillment/supplier-codes'
          ? { status: 200, json: { ok: true, codes: [{ supplierId: 'F-0002', mintedAt: T, revelable: true }] } as never }
          : null,
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } as never } : null),
    ]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();

    vi.doMock(EXCLUSIONS, PANNE);
    await screen.press('Restrictions'); // BOUTIK-R2 phase 3b: its own tab
    await attendre(screen, () => !screen.shows('Un instant…'), 'the section\'s load to end');
    expect(screen.shows(PARTIE_ABSENTE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(EXCLU_TITRE), 'the tab names its section over the failure').toBe(true);
    expect(screen.shows(LISTE_ARRIVEE), 'a load that failed said as a list that did not come').toBe(false);
    expect(lectures.exclusions, 'Séra was asked with no section to show it').toBe(0);
    // after a release the old file is gone for good: reloading the page is what helps
    await screen.press('Recharger la page');
    expect(rechargements, '« Recharger la page » did not reload the page').toHaveLength(1);
    expect(screen.canPress(REESSAYER), 'no way to try the load again').toBe(true);

    vi.doUnmock(EXCLUSIONS);
    await screen.press(REESSAYER);
    await attendre(screen, () => screen.shows(EXCLU_VIDE), 'the list Séra holds, after « Réessayer »');
    expect(lectures.exclusions, 'the list was never asked of Séra').toBe(1);
    expect(screen.shows(PARTIE_ABSENTE), 'the failure line stayed after the section loaded').toBe(false);
    screen.unmount();
    delete (globalThis as { location?: unknown }).location;
  }, 20_000);
});
