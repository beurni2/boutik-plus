import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { AppV2 } from '../src/v2/AppV2';
import { livreLogistique } from './alertes-porte-double';

/**
 * ═══ RENDU-RÉEL — an SOS from a phone where nobody was signed in, on the REAL
 * console root ═══
 *
 * A rider in danger does not have to sign in first. Séra keeps that alert with
 * no rider, and the founder's strip shows it as from « un coursier inconnu »:
 * where it came from, when Séra received it, no course line (the phone did not
 * say), and an answer that does not promise a call he has no number for.
 *
 * Séra's SOS read and its answer door have no recorded answers yet. Here they
 * are answered by hand, in the exact form Séra's own read and answer give
 * (`logistics-do.ts`: every row carries `ackSeconds`; an answer carries
 * `duplicate`, the incident, `ackSeconds` and the event name; an unknown alert
 * is a 404 naming `unknown_incident`). Every such answer is also walked on the
 * REAL Séra worker in `rendu-sos-sans-nom.e2e.test.tsx`. Everything else goes
 * to the recorded stand-in, so an unexpected call fails the walk.
 *
 * The four questions: the tree survives each press · the answer is present,
 * pressable and wired (the book changed) · an answer that fails leaves the
 * card and a way to try again · he reaches the next state (the card leaves
 * only on Séra's « acknowledged »).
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
const ORIGINE = "Envoyé d'un téléphone où personne n'était connecté. Pas de nom, pas de numéro.";
const VU_SANS_NOM = "J'ai vu cette alerte";
const VU_NOMME = "J'ai vu, j'appelle";
const PAS_CONFIRME = "Séra n'a pas confirmé votre réponse. Réessayez.";
/** Both course sentences end with this; neither may be said for an alert with no rider. */
const COURSE = "course au moment de l'alerte";
const TITRE_NOMME = 'SOS de Awa Sos · 70 11 22 33';

/** An open alert raised where nobody was signed in, as Séra's book keeps it. */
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

const nomme = (commandId: string, riderId: string, activeCourseId: string | null): Record<string, unknown> => ({
  commandId,
  riderId,
  hours: 'in_hours',
  onShift: true,
  activeCourseId,
  raisedAt: T_NOMME,
  receivedAt: T_NOMME,
  state: 'open',
  acknowledgedAt: null,
  acknowledgedBy: null,
});

/** A roster row in the form Séra's recorded `/ops/riders` gives. */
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
  /** Every request the console made, in order. */
  readonly appels: string[];
  /** Every answer he sent: the body and the credential it carried. */
  readonly reponses: { body: Record<string, unknown>; auth: string | undefined }[];
  /** While true, his answers never reach Séra. */
  coupe: boolean;
  /** Ask the book, never the screen. */
  etat(commandId: string): string | undefined;
}

// Phase 5c: the open-alerts line above every page reads Séra's alert list on its own; this walk counts the strip's calls.
const duBandeau = (b: Livre): string[] => b.appels.filter((c) => c !== 'GET /ops/alertes');

/** Séra's SOS book behind its two ops doors, answered by hand; every other request through `wire`. */
function brancher(lignes: Record<string, unknown>[], routes: readonly Route[] = []): Livre {
  // Phase 5c: the open-alerts line above every page reads Séra's alert book; here it holds none, so the line stays silent.
  wire([livreLogistique(SERA_BASE, OPS, []).route, ...routes]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const sera = new URL(SERA_BASE).origin;
  const ackSeconds = (l: Record<string, unknown>): number | null =>
    l['state'] === 'acknowledged' ? Math.round((Date.parse(String(l['acknowledgedAt'])) - Date.parse(String(l['receivedAt']))) / 1000) : null;
  const livre: Livre = {
    appels: [],
    reponses: [],
    coupe: false,
    etat: (commandId) => lignes.find((l) => l['commandId'] === commandId)?.['state'] as string | undefined,
  };
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const cle = `${init?.method ?? 'GET'} ${url.pathname}`;
    livre.appels.push(cle);
    if (url.origin === sera && cle === 'GET /ops/sos') {
      return Response.json({ ok: true, incidents: lignes.map((l) => ({ ...l, ackSeconds: ackSeconds(l) })) });
    }
    if (url.origin === sera && cle === 'POST /ops/sos/ack') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      livre.reponses.push({ body, auth: (init?.headers as Record<string, string> | undefined)?.['Authorization'] });
      if (livre.coupe) throw new TypeError('Failed to fetch');
      const i = lignes.findIndex((l) => l['commandId'] === body['command_id']);
      if (i < 0) return Response.json({ ok: false, reason: 'unknown_incident' }, { status: 404 });
      const avant = lignes[i]!;
      const duplicate = avant['state'] === 'acknowledged';
      const incident = duplicate ? avant : { ...avant, state: 'acknowledged', acknowledgedAt: T_ACK, acknowledgedBy: body['by'] };
      lignes[i] = incident;
      return Response.json({ ok: true, duplicate, incident, ackSeconds: ackSeconds(incident), event: 'safety.sos_acknowledged.v1' });
    }
    return viaWire(input, init);
  };
  return livre;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  // His browser: `#operateur` opens the founder's door on this device.
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

/** The shell boots on a real ¾ s timer (§4.3 boot 750) before the Dock shows. */
async function demarrer(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

/** Wait, inside act, until `fait` holds or the time runs out; the caller asserts. */
async function attendre(screen: Screen, fait: () => boolean): Promise<void> {
  for (let i = 0; i < 40 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}

describe('an SOS from a phone where nobody was signed in shows on the founder\'s strip', () => {
  it('as from an unknown rider: where it came from, when Séra received it, no course line, and an answer he can press', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([sansNom('sos-inconnu-1')]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE));
    const ecran = JSON.stringify(screen.texts());

    expect(b.appels, 'the strip read Séra\'s SOS list').toContain('GET /ops/sos');
    expect(screen.shows(TITRE), `the alert is on screen, said as from an unknown rider. On screen: ${ecran}`).toBe(true);
    expect(screen.shows(ORIGINE), 'it says where it came from, and why there is nobody to call back').toBe(true);
    expect(
      screen.texts().some((t) => t.startsWith('Reçu ') && t.includes('heure de Ouagadougou')),
      'when Séra received it, on the rider\'s clock',
    ).toBe(true);
    expect(screen.shows(COURSE), 'no course line: the phone did not say').toBe(false);
    expect(screen.texts().some((t) => t.includes('null')), 'no empty value written as a word').toBe(false);
    expect(screen.canPress(VU_SANS_NOM), `« ${VU_SANS_NOM} » is present and pressable`).toBe(true);
    expect(screen.shows(VU_NOMME), 'no promise of a call he has no number for').toBe(false);
    expect(duBandeau(b), 'nobody to look up: the roster is never asked').toEqual(['GET /ops/sos']);
    expect(screen.canPress('Vendre un nouveau produit'), 'and the home below it is still itself').toBe(true);
    screen.unmount();
  }, 20_000);

  it('his answer reaches Séra once, as the founder, and only Séra\'s « acknowledged » takes the card away', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([sansNom('sos-inconnu-1')]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE));
    expect(screen.canPress(VU_SANS_NOM)).toBe(true);

    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE));
    expect(screen.shows(TITRE), 'the card leaves on Séra\'s answer').toBe(false);
    expect(b.reponses, 'one answer, for this alert, by the founder, with his key').toEqual([
      { body: { command_id: 'sos-inconnu-1', by: 'founder' }, auth: `Bearer ${OPS}` },
    ]);
    expect(b.etat('sos-inconnu-1'), 'ASK THE BOOK: answered').toBe('acknowledged');
    expect(screen.shows(ORIGINE), 'its lines leave with it').toBe(false);
    expect(screen.shows(PAS_CONFIRME), 'no failure said for an answer that landed').toBe(false);
    expect(screen.canPress('Vendre un nouveau produit'), 'the tree survived the press, on the screen he was on').toBe(true);
    screen.unmount();
  }, 20_000);

  it('an answer that never reaches Séra keeps the card and says « Réessayez »; the retry is the one that lands', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([sansNom('sos-inconnu-1')]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE));

    b.coupe = true;
    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => screen.shows(PAS_CONFIRME));
    expect(screen.shows(PAS_CONFIRME), 'the card says his answer was not confirmed').toBe(true);
    expect(screen.shows(TITRE), 'a lost answer never takes the alert away').toBe(true);
    expect(screen.canPress(VU_SANS_NOM), 'and the button is there to try again').toBe(true);
    expect(b.etat('sos-inconnu-1'), 'ASK THE BOOK: still open').toBe('open');

    b.coupe = false;
    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE));
    expect(screen.shows(TITRE), 'the card leaves on the retry').toBe(false);
    expect(screen.shows(PAS_CONFIRME), 'the failure sentence leaves with it').toBe(false);
    expect(b.reponses.map((r) => r.body['command_id']), 'two presses, two answers, the same alert').toEqual(['sos-inconnu-1', 'sos-inconnu-1']);
    expect(b.etat('sos-inconnu-1'), 'ASK THE BOOK: answered').toBe('acknowledged');
    screen.unmount();
  }, 20_000);

  it('a named alert beside it is unchanged: its name, its course, « J\'ai vu, j\'appelle »; answering the unknown one leaves it open', async () => {
    storage({ [CLE_SERA]: OPS });
    const b = brancher([nomme('sos-nomme-1', 'rider-1', 'course-7'), sansNom('sos-inconnu-2')], [roster]);
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE) && screen.shows(TITRE_NOMME));

    expect(screen.shows(TITRE_NOMME), `the named alert, by the name and phone he typed. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(TITRE), 'the unknown one beside it').toBe(true);
    const textes = screen.texts();
    expect(textes.indexOf(TITRE), 'newest first').toBeLessThan(textes.indexOf(TITRE_NOMME));
    expect(textes.filter((t) => t.includes(COURSE)), 'one course line, the named rider\'s').toEqual(["En course au moment de l'alerte."]);
    expect(textes.filter((t) => t === ORIGINE), 'one origin line, the unknown one\'s').toHaveLength(1);
    expect(screen.canPress(VU_NOMME), 'the named card keeps its answer').toBe(true);
    expect(screen.canPress(VU_SANS_NOM)).toBe(true);
    expect(duBandeau(b), 'the SOS list, then the roster once for the named rider').toEqual(['GET /ops/sos', 'GET /ops/riders']);

    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE));
    expect(screen.shows(TITRE), 'the unknown one leaves on Séra\'s answer').toBe(false);
    expect(screen.shows(TITRE_NOMME), 'the named one stays').toBe(true);
    expect(screen.canPress(VU_NOMME), 'and is still answerable').toBe(true);
    expect(b.reponses.map((r) => r.body), 'only the unknown alert was answered').toEqual([{ command_id: 'sos-inconnu-2', by: 'founder' }]);
    expect(b.etat('sos-nomme-1'), 'ASK THE BOOK: the named alert is still open').toBe('open');
    expect(b.etat('sos-inconnu-2'), 'ASK THE BOOK: the unknown one is answered').toBe('acknowledged');
    screen.unmount();
  }, 20_000);
});
