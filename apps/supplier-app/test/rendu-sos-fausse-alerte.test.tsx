import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { AppV2 } from '../src/v2/AppV2';
import { livreLogistique } from './alertes-porte-double';

/**
 * ═══ RENDU-RÉEL — « Fausse alerte » on an SOS from a phone where nobody was
 * signed in, on the REAL console root ═══
 *
 * An SOS with no name can be a pocket press. On that card only, the founder
 * can say it was a false alarm: one press asks him first (« C'est une fausse
 * alerte ? Elle quitte la liste. »), « Annuler » sends nothing, « Oui, fausse
 * alerte » tells Séra, and only Séra's « acknowledged » takes the card away. A
 * named rider's card never offers it.
 *
 * The SOS read and the door `POST /ops/sos/fausse-alerte` `{command_id, by}`
 * are answered here in the forms Séra's suite recorded (canon 3.39.0) — 200
 * `{ok, duplicate, event, incident (state acknowledged, fausseAlerte),
 * ackSeconds}`, 404 `unknown_incident`, 400 `malformed` — and judged at
 * Séra's base like every other stand-in; everything else goes to the recorded
 * stand-in.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const OPS = 'cle-ops-fondateur';
const T = '2026-11-30T16:40:00.000Z';
const T_NOMME = '2026-11-30T16:30:00.000Z';
const T_ACK = '2026-11-30T16:45:00.000Z';

const TITRE = "SOS d'un coursier inconnu";
const TITRE_NOMME = 'SOS de Awa Sos · 70 11 22 33';
const FAUSSE = 'Fausse alerte';
const QUESTION = "C'est une fausse alerte ? Elle quitte la liste.";
const OUI = 'Oui, fausse alerte';
const ANNULER = 'Annuler';
const PAS_CONFIRME = "Séra n'a pas confirmé votre réponse. Réessayez.";
const VU_SANS_NOM = "J'ai vu cette alerte";

const sansNom = (commandId: string): Record<string, unknown> => ({
  commandId,
  riderId: null,
  unnamed: true,
  hours: 'in_hours',
  onShift: false,
  activeCourseId: null,
  raisedAt: T,
  receivedAt: T,
  state: 'open',
  acknowledgedAt: null,
  acknowledgedBy: null,
});

const nomme = (commandId: string, riderId: string): Record<string, unknown> => ({
  commandId,
  riderId,
  hours: 'in_hours',
  onShift: true,
  activeCourseId: 'course-7',
  raisedAt: T_NOMME,
  receivedAt: T_NOMME,
  state: 'open',
  acknowledgedAt: null,
  acknowledgedBy: null,
});

const RIDER = {
  riderId: 'rider-1',
  displayName: 'Awa Sos',
  phoneAlias: '70 11 22 33',
  certified: true,
  privacyAck: { ackAt: T_NOMME, noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: T_NOMME, confirmedBy: 'server' },
  assignable: true,
};
const roster: Route = (path) => (path === '/ops/riders' ? { status: 200, json: { ok: true, riders: [RIDER] } } : null);

interface Livre {
  readonly appels: string[];
  /** Every false-alarm call he sent: the body and the credential it carried. */
  readonly fausses: { body: Record<string, unknown>; auth: string | undefined }[];
  coupe: boolean;
  /** Ask the book, never the screen. */
  ligne(commandId: string): Record<string, unknown> | undefined;
}

/**
 * Séra's SOS book as routes on the harness's checked path: every answer given
 * at Séra's base is judged against the forms Séra's suite recorded. Only a
 * close lost on the network is thrown before it, because a lost call is no
 * answer at all.
 */
function brancher(lignes: Record<string, unknown>[], routes: readonly Route[] = []): Livre {
  const ackSeconds = (l: Record<string, unknown>): number | null =>
    l['state'] === 'acknowledged' ? Math.round((Date.parse(String(l['acknowledgedAt'])) - Date.parse(String(l['receivedAt']))) / 1000) : null;
  const livre: Livre = {
    appels: [],
    fausses: [],
    coupe: false,
    ligne: (commandId) => lignes.find((l) => l['commandId'] === commandId),
  };
  const sos: Route = (path, body) => {
    if (path === '/ops/sos' && body === null) {
      return { status: 200, json: { ok: true, incidents: lignes.map((l) => ({ ...l, ackSeconds: ackSeconds(l) })) } };
    }
    if (path !== '/ops/sos/fausse-alerte') return null;
    if (typeof body?.['command_id'] !== 'string' || typeof body['by'] !== 'string') return { status: 400, json: { ok: false, reason: 'malformed' } };
    const i = lignes.findIndex((l) => l['commandId'] === body['command_id']);
    if (i < 0) return { status: 404, json: { ok: false, reason: 'unknown_incident' } };
    const avant = lignes[i]!;
    const duplicate = avant['state'] === 'acknowledged';
    const incident = duplicate ? avant : { ...avant, state: 'acknowledged', acknowledgedAt: T_ACK, acknowledgedBy: body['by'], fausseAlerte: true };
    lignes[i] = incident;
    return { status: 200, json: { ok: true, duplicate, event: 'evt-fausse-alerte', incident, ackSeconds: ackSeconds(incident) } };
  };
  // Phase 5c: the open-alerts line above every page reads Séra's alert book; here it holds none, so the line stays silent.
  const w = wire([sos, livreLogistique(SERA_BASE, OPS, []).route, ...routes]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const sera = new URL(SERA_BASE).origin;
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.origin === sera && url.pathname === '/ops/sos/fausse-alerte') {
      livre.fausses.push({
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        auth: (init?.headers as Record<string, string> | undefined)?.['Authorization'],
      });
      if (livre.coupe) throw new TypeError('Failed to fetch');
    }
    const r = await viaWire(input, init);
    livre.appels.splice(0, livre.appels.length, ...w.calls.map((c) => `${c.method} ${c.path}`));
    return r;
  };
  return livre;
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

async function demarrer(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

async function attendre(screen: Screen, fait: () => boolean): Promise<void> {
  for (let i = 0; i < 40 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}

describe('« Fausse alerte » on an SOS with no name', () => {
  it('only the card with no name offers it; « Annuler » at the question sends nothing and gives the card back', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([nomme('sos-nomme-1', 'rider-1'), sansNom('sos-inconnu-1')], [roster]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE) && screen.shows(TITRE_NOMME));
    expect(screen.texts().filter((t) => t === FAUSSE), `one « Fausse alerte », the unknown card's. On screen: ${JSON.stringify(screen.texts())}`).toHaveLength(1);
    expect(screen.canPress(FAUSSE)).toBe(true);

    await screen.press(FAUSSE);
    expect(screen.shows(QUESTION), 'he is asked first').toBe(true);
    expect(screen.canPress(OUI)).toBe(true);
    expect(screen.canPress(ANNULER)).toBe(true);
    expect(b.fausses, 'nothing is sent at the first press').toEqual([]);

    await screen.press(ANNULER);
    expect(screen.shows(QUESTION), 'the question leaves').toBe(false);
    expect(screen.canPress(FAUSSE), 'and the card is as it was').toBe(true);
    expect(screen.shows(TITRE)).toBe(true);
    expect(b.fausses, '« Annuler » sends nothing').toEqual([]);
    screen.unmount();
  }, 20_000);

  it('« Oui, fausse alerte » tells Séra once, as the founder, with his key; only Séra\'s answer takes the card away; the named one stays', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([nomme('sos-nomme-1', 'rider-1'), sansNom('sos-inconnu-1')], [roster]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE) && screen.shows(TITRE_NOMME));
    await screen.press(FAUSSE);
    await screen.press(OUI);
    await attendre(screen, () => !screen.shows(TITRE));
    expect(screen.shows(TITRE), `the card leaves on Séra's answer. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(b.fausses).toEqual([{ body: { command_id: 'sos-inconnu-1', by: 'founder' }, auth: `Bearer ${OPS}` }]);
    expect(b.ligne('sos-inconnu-1')?.['state'], 'ASK THE BOOK: closed').toBe('acknowledged');
    expect(b.ligne('sos-inconnu-1')?.['fausseAlerte'], 'ASK THE BOOK: as a false alarm').toBe(true);
    expect(b.appels.includes('POST /ops/sos/ack'), 'not answered as « J\'ai vu »').toBe(false);
    expect(screen.shows(TITRE_NOMME), 'the named alert stays').toBe(true);
    expect(b.ligne('sos-nomme-1')?.['state'], 'ASK THE BOOK: the named one is still open').toBe('open');
    expect(screen.canPress('Vendre un nouveau produit'), 'the tree survived the press').toBe(true);
    screen.unmount();
  }, 20_000);

  it('a call that never reaches Séra keeps the card and says « Réessayez »; the retry sends the same alert and lands', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([sansNom('sos-inconnu-1')]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE));
    b.coupe = true;
    await screen.press(FAUSSE);
    await screen.press(OUI);
    await attendre(screen, () => screen.shows(PAS_CONFIRME));
    expect(screen.shows(PAS_CONFIRME), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(TITRE), 'a lost call never takes the alert away').toBe(true);
    expect(screen.canPress(OUI), 'and the way to try again is there').toBe(true);
    expect(screen.canPress(VU_SANS_NOM), '« J\'ai vu » is still there too').toBe(true);
    expect(b.ligne('sos-inconnu-1')?.['state'], 'ASK THE BOOK: still open').toBe('open');

    b.coupe = false;
    await screen.press(OUI);
    await attendre(screen, () => !screen.shows(TITRE));
    expect(screen.shows(TITRE), 'the card leaves on the retry').toBe(false);
    expect(b.fausses.map((f) => f.body['command_id']), 'two presses, the same alert').toEqual(['sos-inconnu-1', 'sos-inconnu-1']);
    expect(b.ligne('sos-inconnu-1')?.['state'], 'ASK THE BOOK: closed').toBe('acknowledged');
    screen.unmount();
  }, 20_000);
});
