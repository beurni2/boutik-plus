import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { httpSosService } from '../src/sos/service';
import { SERA, miniflareDuDepot } from './bundle-voisin';
import { telephoneDuCoursier } from './sos-coursier-voisin';

/**
 * ═══ THE SEAM: an SOS raised with nobody signed in, rider app → REAL Séra
 * worker → the console's own port, and back ═══
 *
 * A rider in danger does not have to sign in first. The rider app's OWN
 * unnamed sender raises one alert with no rider, its OWN named sender raises
 * one from a rider who is signed in, and the console's OWN port reads both,
 * answers the unnamed one, and the BOOK (`GET /ops/sos`) is asked whether the
 * answer landed and the named one was left alone — never the port's word.
 *
 * It also holds the console's hand-written stand-in
 * (`rendu-sos-sans-nom.test.tsx`) to this door: the unnamed row and the answer
 * carry exactly the keys that stand-in serves.
 *
 * ⚠ MINIFLARE IS RESOLVED FROM A SERVICE PACKAGE, and the file SKIPS — with the
 * reason in its title — when the Séra bundle is absent (`bundle-voisin.ts`).
 */

const OPS = 'test-sera-ops-sos-sans-nom';
const INTAKE = 'test-sera-intake-sos-sans-nom';
const RIDER = 'rider-sos-sans-nom';
const NOM = 'Awa Sos';
const TEL = '70 11 22 33';

/** The keys of an unnamed row on Séra's SOS list, as the console's stand-in serves them. */
const CLES_LIGNE = [
  'commandId', 'riderId', 'unnamed', 'hours', 'onShift', 'activeCourseId',
  'raisedAt', 'receivedAt', 'state', 'acknowledgedAt', 'acknowledgedBy', 'ackSeconds',
].sort();
const CLES_REPONSE = ['ok', 'duplicate', 'incident', 'ackSeconds', 'event'].sort();

const Miniflare = miniflareDuDepot();

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Incident = Record<string, unknown> & { commandId: string; state: string };

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('SOS-SANS-NOM — an SOS raised with nobody signed in reaches the console, and its answer reaches the book'), () => {
  it('raised with no rider and with one, read by the console, the unnamed one answered — asked of the book, not the answer', async () => {
    SERA.exigerAJour();
    const dir = mkdtempSync(join(tmpdir(), 'sos-sans-nom-seam-'));
    dirs.push(dir);
    const mf = new Miniflare({
      modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
      durableObjects: { LOGISTICS: 'LogisticsDO' },
      durableObjectsPersist: dir,
      bindings: { SERA_OPS_SECRET: OPS, SERA_INTAKE_SECRET: INTAKE },
    });
    const asFetch = ((url: string, init?: RequestInit) =>
      mf.dispatchFetch(url, init as never)) as unknown as typeof globalThis.fetch;
    const appels: string[] = [];
    const surveille = ((url: string, init?: RequestInit) => {
      appels.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
      return asFetch(url, init);
    }) as typeof globalThis.fetch;

    // THE CONSOLE'S OWN PORT — the same code the founder's browser runs.
    const port = httpSosService('http://sera', OPS, surveille);

    const direct = async (path: string, body: unknown, key: string): Promise<Response> =>
      mf.dispatchFetch(`http://sera${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
      });
    const livre = async (): Promise<Incident[]> => {
      const r = await mf.dispatchFetch('http://sera/ops/sos?tout=1', { headers: { Authorization: `Bearer ${OPS}` } });
      expect(r.status).toBe(200);
      return ((await r.json()) as { incidents: Incident[] }).incidents;
    };

    // A real rider: on the roster with the phone he typed, certified, a code.
    expect((await direct('/ops/riders', { riderId: RIDER, displayName: NOM, phoneAlias: TEL }, OPS)).status).toBe(200);
    expect((await direct('/ops/riders/certify', { riderId: RIDER, certified: true }, OPS)).status).toBe(200);
    const code = ((await (await direct('/ops/rider-code/mint', { riderId: RIDER }, OPS)).json()) as Record<string, unknown>)['code'] as string;
    expect(typeof code).toBe('string');
    await mf.dispatchFetch('http://sera/rider/ack-privacy', { method: 'POST', headers: { Authorization: `Bearer ${code}` } });
    await mf.dispatchFetch('http://sera/rider/shift/start', { method: 'POST', headers: { Authorization: `Bearer ${code}` } });

    const envoyes: string[] = [];
    const reseau = ((url: string, init?: RequestInit) => {
      envoyes.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
      return asFetch(url, init);
    }) as typeof globalThis.fetch;

    // ── NOBODY IS SIGNED IN, AND THE PHONE RAISES SOS ───────────────────────
    const sansSession = await telephoneDuCoursier('http://sera', reseau);
    const inconnu = await sansSession.sos(null);
    expect(inconnu.issue, JSON.stringify(inconnu)).toBe('applied');
    expect(envoyes, 'it left by the door for alerts with no name').toEqual(['POST /sos/inconnu']);

    const ligne = (await livre()).find((i) => i.commandId === inconnu.commandId);
    expect(ligne, 'ASK THE BOOK: the alert is there').toBeDefined();
    expect(ligne).toMatchObject({ riderId: null, unnamed: true, onShift: false, activeCourseId: null, state: 'open', acknowledgedAt: null, acknowledgedBy: null });
    expect(Object.keys(ligne ?? {}).sort(), 'the row the console\'s stand-in serves, key for key').toEqual(CLES_LIGNE);

    // ── THE CONSOLE READS IT OPEN, AND ASKS NO ROSTER FOR IT ────────────────
    appels.length = 0;
    const seul = await port.lire();
    expect(seul, JSON.stringify(seul)).toEqual({
      kind: 'ok',
      ouverts: [{ commandId: inconnu.commandId, riderId: null, nom: null, telephone: null, enCourse: null, recuA: ligne?.['receivedAt'] }],
    });
    expect(appels, 'nobody to look up: the SOS list only').toEqual(['GET /ops/sos']);

    // ── A SIGNED-IN RIDER, ON A COURSE, RAISES ONE LATER ────────────────────
    await new Promise((r) => setTimeout(r, 10));
    const sonTelephone = await telephoneDuCoursier('http://sera', reseau);
    const nomme = await sonTelephone.sos({ code, riderId: RIDER, activeCourseId: 'course-seam-7' });
    expect(nomme.issue, JSON.stringify(nomme)).toBe('applied');
    expect(envoyes[1], 'it left by the rider door').toBe('POST /rider/sos');

    appels.length = 0;
    const deux = await port.lire();
    expect(deux.kind, JSON.stringify(deux)).toBe('ok');
    expect(
      (deux.kind === 'ok' ? deux.ouverts : []).map((o) => [o.commandId, o.riderId, o.nom, o.telephone, o.enCourse]),
      'both open, newest first; only the named one carries a name and a course',
    ).toEqual([
      [nomme.commandId, RIDER, NOM, TEL, true],
      [inconnu.commandId, null, null, null, null],
    ]);
    expect(appels, 'the SOS list, then the roster once for the named rider').toEqual(['GET /ops/sos', 'GET /ops/riders']);

    // ── THE FOUNDER ANSWERS THE UNKNOWN ONE — and the BOOK says so ──────────
    expect(await port.repondre(inconnu.commandId)).toEqual({ kind: 'acknowledged' });
    const apres = await livre();
    const inconnuLu = apres.find((i) => i.commandId === inconnu.commandId);
    const nommeLu = apres.find((i) => i.commandId === nomme.commandId);
    expect(inconnuLu?.state, 'ASK THE BOOK: the unknown one is answered').toBe('acknowledged');
    expect(inconnuLu?.acknowledgedBy, 'ASK THE BOOK: by the founder').toBe('founder');
    expect(nommeLu?.state, 'ASK THE BOOK: the named one is untouched').toBe('open');
    expect(nommeLu?.acknowledgedBy).toBeNull();

    const relu = await port.lire();
    expect(relu.kind === 'ok' ? relu.ouverts.map((o) => o.commandId) : relu, 'the console now reads only the named one').toEqual([nomme.commandId]);

    // The answer door's form, held to the console's stand-in: a second answer
    // is the same word, marked duplicate, and the first answer keeps the record.
    const encore = await direct('/ops/sos/ack', { command_id: inconnu.commandId, by: 'founder' }, OPS);
    expect(encore.status).toBe(200);
    const corps = (await encore.json()) as Record<string, unknown>;
    expect(Object.keys(corps).sort(), 'the answer the stand-in serves, key for key').toEqual(CLES_REPONSE);
    expect(corps['duplicate']).toBe(true);
    expect(Object.keys(corps['incident'] as object).sort(), 'the answered row, without the read\'s ackSeconds').toEqual(CLES_LIGNE.filter((k) => k !== 'ackSeconds'));

    await mf.dispose();
  }, 60_000);
});
