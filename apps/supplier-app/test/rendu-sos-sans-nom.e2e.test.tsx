import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { AppV2 } from '../src/v2/AppV2';
import { SERA, miniflareDuDepot } from './bundle-voisin';
import { telephoneDuCoursier } from './sos-coursier-voisin';

/**
 * ═══ RENDU-RÉEL + SEAM — an SOS raised with nobody signed in, on the
 * founder's console, pressed against the REAL Séra worker ═══
 *
 * The rider app's OWN senders raise the alerts; the REAL console root reads
 * and answers them through Séra's OWN logistics bundle on workerd — no app
 * code stubbed and no stand-in at all, so none can be kinder than the door.
 * The only fault is the network's: an answer that never arrives. After each
 * act it ASKS THE BOOK, not the screen. These are the walks the hand-answered
 * `rendu-sos-sans-nom.test.tsx` repeats where no Séra clone sits beside this one.
 *
 * The four questions: the tree survives each press · « J'ai vu cette alerte »
 * is present, pressable and wired (the book changed) · an answer that fails
 * leaves the card and a way to try again · the card leaves only on Séra's
 * « acknowledged », and a named alert beside it stays as it was.
 *
 * ⚠ The bundle lives in the Séra repo: skipped, with the reason in the title,
 * where no clone sits beside this one.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'test-sera-ops-sos-sans-nom-walk';
const INTAKE = 'test-sera-intake-sos-sans-nom-walk';
const BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const RIDER = 'rider-sos-sans-nom-walk';
const NOM = 'Awa Sos';
const TEL = '70 11 22 33';

const TITRE = "SOS d'un coursier inconnu";
const ORIGINE = "Envoyé d'un téléphone où personne n'était connecté. Pas de nom, pas de numéro.";
const VU_SANS_NOM = "J'ai vu cette alerte";
const VU_NOMME = "J'ai vu, j'appelle";
const PAS_CONFIRME = "Séra n'a pas confirmé votre réponse. Réessayez.";
const COURSE = "course au moment de l'alerte";
const TITRE_NOMME = `SOS de ${NOM} · ${TEL}`;

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface Livre {
  readonly appels: string[];
  readonly inattendus: string[];
  /** Ask the book, never the screen. */
  etat(commandId: string): Promise<{ state?: unknown; acknowledgedBy?: unknown } | undefined>;
  /** Nobody signed in, on a phone of its own: the rider app's own SOS press. Gives the alert's id. */
  leverSansNom(): Promise<string>;
  /** The signed-in rider, on his phone: the rider app's own SOS press. Gives the alert's id. */
  leverNomme(activeCourseId: string | null): Promise<string>;
  /** The network drops every console request this says yes to. */
  couper(f: (cle: string) => boolean): void;
}

async function livre(): Promise<Livre> {
  SERA.exigerAJour();
  const dir = mkdtempSync(join(tmpdir(), 'sos-sans-nom-walk-'));
  dirs.push(dir);
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dir,
    bindings: { SERA_OPS_SECRET: OPS, SERA_INTAKE_SECRET: INTAKE },
  });
  const asFetch = ((url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never)) as unknown as typeof globalThis.fetch;
  const appels: string[] = [];
  const inattendus: string[] = [];
  let coupe: (cle: string) => boolean = () => false;

  // ONLY globalThis.fetch is replaced: the strip's own port calls it.
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.startsWith(BASE)) {
      inattendus.push(url);
      throw new Error(`unexpected call ${url}`);
    }
    const cle = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
    appels.push(cle);
    if (coupe(cle)) throw new TypeError('Failed to fetch');
    return asFetch(url, init);
  };

  const direct = async (path: string, body: unknown, key: string): Promise<Response> =>
    (await mf.dispatchFetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    })) as unknown as Response;
  expect((await direct('/ops/riders', { riderId: RIDER, displayName: NOM, phoneAlias: TEL }, OPS)).status).toBe(200);
  expect((await direct('/ops/riders/certify', { riderId: RIDER, certified: true }, OPS)).status).toBe(200);
  const code = ((await (await direct('/ops/rider-code/mint', { riderId: RIDER }, OPS)).json()) as Record<string, unknown>)['code'] as string;
  await mf.dispatchFetch(`${BASE}/rider/ack-privacy`, { method: 'POST', headers: { Authorization: `Bearer ${code}` } });
  await mf.dispatchFetch(`${BASE}/rider/shift/start`, { method: 'POST', headers: { Authorization: `Bearer ${code}` } });
  const sonTelephone = await telephoneDuCoursier(BASE, asFetch);

  return {
    appels,
    inattendus,
    etat: async (commandId) => {
      const r = (await mf.dispatchFetch(`${BASE}/ops/sos?tout=1`, { headers: { Authorization: `Bearer ${OPS}` } })) as unknown as Response;
      const incidents = ((await r.json()) as { incidents: Record<string, unknown>[] }).incidents;
      return incidents.find((i) => i['commandId'] === commandId);
    },
    leverSansNom: async () => {
      const appui = await (await telephoneDuCoursier(BASE, asFetch)).sos(null);
      expect(appui.issue, `the unnamed alert reached Séra: ${JSON.stringify(appui)}`).toBe('applied');
      return appui.commandId;
    },
    leverNomme: async (activeCourseId) => {
      const appui = await sonTelephone.sos({ code, riderId: RIDER, activeCourseId });
      expect(appui.issue, `the named alert reached Séra: ${JSON.stringify(appui)}`).toBe('applied');
      return appui.commandId;
    },
    couper: (f) => {
      coupe = f;
    },
  };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = BASE;
  // His browser: `#operateur` opens the founder's door on this device.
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

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

// Phase 5c: the open-alerts line above every page reads Séra's alert list on its own; this walk counts the strip's calls.
const duBandeau = (l: Livre): string[] => l.appels.filter((c) => c !== 'GET /ops/alertes');
const acks = (l: Livre): number => l.appels.filter((c) => c === 'POST /ops/sos/ack').length;

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('SOS-SANS-NOM — an SOS raised with nobody signed in, on the console, pressed against the real Séra book'), () => {
  it('shows as from an unknown rider, with no course line; « J\'ai vu cette alerte » answers it, and only Séra\'s « acknowledged » takes it away', async () => {
    const l = await livre();
    const id = await l.leverSansNom();
    storage({ [CLE_SERA]: OPS });
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE), 'the unknown rider\'s SOS on screen');
    expect(screen.shows(ORIGINE), 'where it came from, and why there is nobody to call back').toBe(true);
    expect(screen.texts().some((t) => t.startsWith('Reçu ') && t.includes('heure de Ouagadougou')), 'when Séra received it').toBe(true);
    expect(screen.shows(COURSE), 'no course line: the phone did not say').toBe(false);
    expect(screen.shows(VU_NOMME), 'no promise of a call').toBe(false);
    expect(duBandeau(l), 'nobody to look up: the roster is never asked').toEqual(['GET /ops/sos']);

    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE), 'the strip emptying on Séra\'s answer');
    expect(acks(l), 'one press, one answer').toBe(1);
    const apres = await l.etat(id);
    expect(apres?.state, 'ASK THE BOOK: answered').toBe('acknowledged');
    expect(apres?.acknowledgedBy, 'ASK THE BOOK: by the founder').toBe('founder');
    expect(screen.canPress('Vendre un nouveau produit'), 'the tree survived the press, on the screen he was on').toBe(true);
    expect(l.inattendus, 'nothing but Séra was asked').toEqual([]);
    screen.unmount();
  }, 60_000);

  it('an answer that never reaches Séra keeps the card and says « Réessayez »; the retry is the one that lands', async () => {
    const l = await livre();
    const id = await l.leverSansNom();
    storage({ [CLE_SERA]: OPS });
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE), 'the unknown rider\'s SOS on screen');

    l.couper((cle) => cle === 'POST /ops/sos/ack');
    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => screen.shows(PAS_CONFIRME), 'the « Réessayez » sentence');
    expect(screen.shows(TITRE), 'a lost answer never takes the alert away').toBe(true);
    expect(screen.canPress(VU_SANS_NOM), 'and the button is there to try again').toBe(true);
    expect((await l.etat(id))?.state, 'ASK THE BOOK: still open').toBe('open');

    l.couper(() => false);
    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE), 'the strip emptying on the retry');
    expect(screen.shows(PAS_CONFIRME), 'the failure sentence leaves with the alert').toBe(false);
    expect((await l.etat(id))?.state, 'ASK THE BOOK: answered').toBe('acknowledged');
    screen.unmount();
  }, 60_000);

  it('a named alert beside it is unchanged: its name, its course, « J\'ai vu, j\'appelle »; answering the unknown one leaves it open', async () => {
    const l = await livre();
    const idNomme = await l.leverNomme('course-walk-3');
    await new Promise((r) => setTimeout(r, 10));
    const idInconnu = await l.leverSansNom();
    storage({ [CLE_SERA]: OPS });
    const screen = await demarrer();
    await attendre(screen, () => screen.shows(TITRE) && screen.shows(TITRE_NOMME), 'both alerts on screen');
    const textes = screen.texts();
    expect(textes.indexOf(TITRE), 'newest first').toBeLessThan(textes.indexOf(TITRE_NOMME));
    expect(textes.filter((t) => t.includes(COURSE)), 'one course line, the named rider\'s').toEqual(["En course au moment de l'alerte."]);
    expect(textes.filter((t) => t === ORIGINE), 'one origin line, the unknown one\'s').toHaveLength(1);
    expect(screen.canPress(VU_NOMME), 'the named card keeps its answer').toBe(true);
    expect(duBandeau(l), 'the SOS list, then the roster once for the named rider').toEqual(['GET /ops/sos', 'GET /ops/riders']);

    await screen.press(VU_SANS_NOM);
    await attendre(screen, () => !screen.shows(TITRE), 'the unknown one leaving on Séra\'s answer');
    expect(screen.shows(TITRE_NOMME), 'the named one stays').toBe(true);
    expect(screen.canPress(VU_NOMME), 'and is still answerable').toBe(true);
    expect((await l.etat(idInconnu))?.state, 'ASK THE BOOK: the unknown one is answered').toBe('acknowledged');
    expect((await l.etat(idNomme))?.state, 'ASK THE BOOK: the named one is still open').toBe('open');
    expect(l.inattendus, 'nothing but Séra was asked').toEqual([]);
    screen.unmount();
  }, 60_000);
});
