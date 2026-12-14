import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';

/**
 * ═══ RENDU-RÉEL + SEAM — « Reprendre » on the riders desk, pressed against
 * the REAL Séra logistics and custody Workers ═══
 *
 * Séra's parcel record decides the take-back: once custody says the rider has
 * the parcel, the take-back is refused whatever was answered to the custody
 * question (`custody_begun`), and the course stays with him. The desk says so
 * in plain words, with what to do instead, and offers no « Reprendre » to try
 * again: nothing on this desk could change that answer.
 *
 * The founder's screen read the board while the parcel was still at the
 * stall; the rider checked and sealed it before he answered the question.
 * That is the moment this walk drives: the question is on screen, the record
 * has already moved on.
 *
 * This walk mounts the REAL riders desk and routes its fetch into Séra's OWN
 * logistics bundle, bound to Séra's OWN custody bundle, on workerd. No app
 * code is stubbed; only globalThis.fetch is replaced. The rider's gestures
 * (privacy, shift, accept, the stall check, the seal) are made on Séra's own
 * doors with his own code, as his phone would. After the act it asks
 * logistics' board, the rider's session and custody's LEDGER, never the screen
 * or the response alone.
 *
 * Stand-in, stated: custody's Shop+ progress door answers 503 to every call
 * (Shop+ is not in this walk; an outage is never kinder). In the one walk
 * that turns it on, logistics' relay to custody answers 503 to custody's
 * `GET /produce/custodian` while the desk's board read is in flight: the
 * re-read of custody's record is not answered, as a custody that is down or
 * slow leaves it. Every other custody call passes untouched.
 *
 * ⚠ The bundles live in the Séra repo: skipped, with the reason in the title,
 * where no clone sits beside this one; a bundle older than its source is
 * refused rather than trusted.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const CUSTODY = voisin({
  depot: 'sera',
  env: 'SERA_REPO',
  service: 'services/custody-service',
  dist: 'dist-worker/worker.mjs',
  rebuild: 'pnpm --filter @sera/custody-service bundle:worker',
});

/** Each Séra Worker runs on the date and flags Séra deploys it with, read from its own wrangler.toml. */
function compatDe(bundle: string, nom: string): { compatibilityDate: string; compatibilityFlags: string[] } {
  const toml = readFileSync(join(dirname(dirname(bundle)), 'wrangler.toml'), 'utf8');
  const date = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (date === null) throw new Error(`${nom} wrangler.toml has no compatibility_date`);
  const flags = /^compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(toml);
  return { compatibilityDate: date[1]!, compatibilityFlags: flags === null ? [] : [...flags[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) };
}

const OPS = 'test-sera-ops-reprendre-walk';
const INTAKE = 'test-sera-intake-reprendre-walk';
const VERIFY = 'test-sera-verify-reprendre-walk';
const CUSTODY_OPS = 'test-custody-ops-reprendre-walk';
const PRODUCE = 'test-sera-produce-reprendre-walk';
const LIVREE = 'test-sera-livree-reprendre-walk';
const SHOP_PROGRESS = 'test-shop-progress-reprendre-walk';
const BASE = 'http://sera.test';
const CLE_SLOT = 'boutik.coursiers.cle';
const T = '2026-12-01T08:00:00.000Z';
const LOC = { zone: 'Zogona, Ouagadougou', landmark: "À l'échangeur", directions: '', maskedRelay: '' };
const WIN = { start: T, end: '2026-12-01T18:00:00.000Z' };
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };

const PAYEE = "La cliente a payé. La course reste sur le tableau jusqu'à la fin de sa route.";
const QUESTION = 'Le coursier a-t-il déjà pris le colis chez le vendeur ?';
const NON = 'Non, reprendre la course';
const CHEZ_LUI =
  "Le coursier a déjà pris le colis chez le vendeur, la course reste donc avec lui. Si la cliente refuse le colis, il le ramène au vendeur. Si la livraison est manquée, elle revient sur la console Séra, dans « Prochain passage à fixer ». Si le colis est perdu, déclarez-le dans Incidents, « Colis perdu en route ».";
const VERIFIE = 'Le coursier a déjà vérifié le colis : la course continue avec lui.';
const ECHEC_REPRISE = "La course n'a pas été reprise. Réessayez.";

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
let vivants: Mf[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
afterEach(async () => {
  await Promise.all(vivants.map((m) => m.dispose().catch(() => undefined)));
  vivants = [];
});
const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `reprendre-walk-${tag}-`));
  dirs.push(d);
  return d;
};

interface Seres {
  logistics: Mf;
  custody: Mf;
  /** Every call the desk made, and Séra's answer, as it crossed. */
  fils: { path: string; body: Json | null; status: number; reponse: unknown }[];
  /** Off unless a walk turns it on: custody's record cannot be re-read while the desk's board read is in flight. */
  couperGardiens: boolean;
}

function seres(): Seres {
  SERA.exigerAJour();
  CUSTODY.exigerAJour();
  let custody!: Mf;
  let s!: Seres;
  /** The desk's board reads in flight (counted by the console-side wrapper below). */
  let tableauxEnCours = 0;
  const logistics = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    ...compatDe(SERA.bundle, 'Séra logistics'),
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dossier('logistics'),
    serviceBindings: {
      CUSTODY: ((request: Request) =>
        s.couperGardiens && tableauxEnCours > 0 && request.method === 'GET' && new URL(request.url).pathname === '/produce/custodian'
          ? Promise.resolve(Response.json({ ok: false, reason: 'unavailable' }, { status: 503 }))
          : custody.dispatchFetch(request.url, request as never)) as never,
    },
    bindings: { SERA_OPS_SECRET: OPS, SERA_INTAKE_SECRET: INTAKE, SERA_RIDER_VERIFY_SECRET: VERIFY, SERA_PRODUCE_SECRET: PRODUCE, SERA_COURSE_LIVREE_SECRET: LIVREE },
  }) as Mf;
  custody = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-custody.mjs', contents: readFileSync(CUSTODY.bundle, 'utf8') }],
    ...compatDe(CUSTODY.bundle, 'Séra custody'),
    durableObjects: { CUSTODY: 'CustodyDO', PACKAGE_CLAIM: 'PackageClaimDO' },
    durableObjectsPersist: dossier('custody'),
    serviceBindings: {
      LOGISTICS: ((request: Request) => logistics.dispatchFetch(request.url, request as never)) as never,
      SHOP_PROGRESS: (async () => Response.json({ ok: false, reason: 'unavailable' }, { status: 503 })) as never,
    },
    bindings: {
      SERA_CUSTODY_OPS_SECRET: CUSTODY_OPS,
      SERA_PRODUCE_SECRET: PRODUCE,
      SERA_RIDER_VERIFY_SECRET: VERIFY,
      SERA_COURSE_LIVREE_SECRET: LIVREE,
      SHOP_PROGRESS_SECRET: SHOP_PROGRESS,
    },
  }) as Mf;
  vivants.push(logistics, custody);
  s = { logistics, custody, fils: [], couperGardiens: false };

  // ONLY globalThis.fetch is replaced: the desk's own port calls it.
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.startsWith(BASE)) throw new TypeError('Failed to fetch');
    const tableau = new URL(url).pathname === '/ops/board';
    if (tableau) tableauxEnCours += 1;
    let res: Response;
    try {
      res = await logistics.dispatchFetch(url, init as never);
    } finally {
      if (tableau) tableauxEnCours -= 1;
    }
    s.fils.push({
      path: new URL(url).pathname,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : null,
      status: res.status,
      reponse: await res.clone().json().catch(() => null),
    });
    return res;
  };
  return s;
}

async function appel(mf: Mf, url: string, key: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await mf.dispatchFetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const ops = (s: Seres, path: string, body?: unknown) => appel(s.logistics, `${BASE}${path}`, OPS, body);
const intake = async (s: Seres, path: string, body: unknown): Promise<void> => {
  const r = await appel(s.logistics, `${BASE}${path}`, INTAKE, body);
  expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
};
const rider = (s: Seres, path: string, code: string, body?: unknown) => appel(s.logistics, `${BASE}${path}`, code, body ?? {});
const riderCustody = (s: Seres, path: string, code: string, body: unknown) => appel(s.custody, `http://custody${path}`, code, body);
const ledger = (s: Seres, orderId: string) => appel(s.custody, `http://custody/ops/ledger?orderId=${orderId}`, CUSTODY_OPS);

/** THE RIDER'S OWN SESSION: the course on his phone, or null. */
const moi = async (s: Seres, code: string): Promise<Json | null> => {
  const r = await appel(s.logistics, `${BASE}/rider/moi`, code);
  expect(r.status).toBe(200);
  return ((r.json['rider'] as Json)['assignment'] as Json | null) ?? null;
};

async function patienter<T>(lire: () => Promise<T>, fini: (v: T) => boolean, pourquoi: string): Promise<T> {
  let v = await lire();
  for (let i = 0; i < 120 && !fini(v); i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    v = await lire();
  }
  if (!fini(v)) throw new Error(`${pourquoi} — last: ${JSON.stringify(v)}`);
  return v;
}

/** A course the buyer paid for in full, accepted by its rider, the supplier's pickup code confirmed (Séra's own doors). */
async function coursePayee(s: Seres, orderId: string, riderId: string, prefix: string): Promise<{ code: string; assignmentId: string }> {
  await intake(s, '/intake/funding', { orderId, status: 'funded', paymentMode: 'FULL_PREPAY', asOf: T });
  await intake(s, '/intake/readiness', { orderId, ready: true, asOf: T, supplierRef: 'supplier-reprendre-walk' });
  const tache = await ops(s, '/ops/task', { command_id: `${prefix}-t`, orderId, location: LOC, window: WIN });
  expect(tache.status, JSON.stringify(tache.json)).toBe(200);
  expect((await ops(s, '/ops/riders', { riderId, displayName: riderId, phoneAlias: prefix })).status).toBe(200);
  expect((await ops(s, '/ops/riders/certify', { riderId, certified: true })).status).toBe(200);
  const code = (await ops(s, '/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect((await rider(s, '/rider/ack-privacy', code)).status).toBe(200);
  expect((await rider(s, '/rider/shift/start', code)).status).toBe(200);
  const donne = await ops(s, '/ops/assign', { command_id: `${prefix}-a`, taskId: tache.json['taskId'], riderId });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const assignmentId = (donne.json['assignment'] as Json)['assignmentId'] as string;
  expect((await rider(s, '/rider/assignment/ack', code, { assignmentId })).status).toBe(200);
  await patienter(async () => (await ledger(s, orderId)).status, (x) => x === 200, `custody never opened the file of ${orderId}`);
  const a = (await moi(s, code))!;
  await intake(s, '/intake/ramassage/verify', { command_id: `${prefix}-ram`, orderId, code: a['codeRamassage'] });
  return { code, assignmentId };
}

/** At the stall: the rider checks the parcel and, unless told otherwise, seals it — custody begins with him.
 *  `phoneLit`: his phone reads its session after the seal (false: it has not yet, so the board has not heard). */
async function aLEtal(s: Seres, orderId: string, code: string, prefix: string, sceller: boolean, phoneLit = true): Promise<void> {
  const a = await patienter(async () => (await moi(s, code))!, (x) => typeof x['codeVerification'] === 'string', 'the stall check never reached the rider');
  const v = await riderCustody(s, '/rider/verification', code, {
    orderId, command_id: `${prefix}-v`, presentedPickupCode: a['codeVerification'], checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: `ev-${prefix}`,
  });
  expect(v.json, JSON.stringify(v.json)).toMatchObject({ ok: true, kind: 'accepted' });
  if (!sceller) return;
  const b = await riderCustody(s, '/rider/custody/begin', code, { orderId, command_id: `${prefix}-b`, custodySealId: a['codeScelle'], sealPhotoRefs: [] });
  expect(b.status, JSON.stringify(b.json)).toBe(200);
  // His phone reads its session after the seal, as it does on its own clock:
  // that read is what brings custody's word back to the board.
  if (phoneLit) await moi(s, code);
}

/** THE BOARD, as Séra's founder reads it: the live assignment for this order, or undefined. */
async function affectation(s: Seres, orderId: string): Promise<Json | undefined> {
  const board = (await ops(s, '/ops/board')).json['board'] as Json;
  return (board['assignments'] as Json[]).find((a) => a['orderId'] === orderId);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = BASE;
  storage({ [CLE_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 400 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** The desk opened on the course's page, the paid course's retire refused by Séra, the custody question asked. */
async function jusquALaQuestion(orderId: string): Promise<Screen> {
  const screen = await mountEcran(<SZoneCoursiers />);
  // BOUTIK-R2 phase 3b: the board on its tab, the course on its own page.
  await attendre(screen, () => screen.canPress('Courses'), 'the desk');
  await screen.press('Courses');
  await attendre(screen, () => screen.canPress(orderId), 'the desk read the board');
  await screen.press(orderId);
  await screen.press('Retirer cette course');
  await screen.press('Oui, retirer');
  await attendre(screen, () => screen.shows(PAYEE) && screen.canPress('Reprendre'), 'Séra kept the paid course and the desk offered « Reprendre »');
  await screen.press('Reprendre');
  expect(screen.shows(QUESTION), 'the custody question comes before the act').toBe(true);
  return screen;
}

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('« Reprendre » on the riders desk, against the real Séra: Séra’s parcel record decides')),
  () => {
    it('the rider sealed the parcel before the founder answered: Séra refuses the take-back by its record, the desk says the course stays with him and what to do instead, offers no retry, and the row stays; the board, his phone and the LEDGER keep the course with him', async () => {
      const s = seres();
      const O = 'ord-reprendre-chez-lui';
      const R = 'rider-reprendre-chez-lui';
      const { code, assignmentId } = await coursePayee(s, O, R, 'cl');
      const screen = await jusquALaQuestion(O);

      await aLEtal(s, O, code, 'cl', true);
      expect((await ledger(s, O)).json['currentCustodian'], 'custody began with the rider').toBe(`courier:${R}`);

      const lectures = s.fils.filter((f) => f.path === '/ops/board').length;
      await screen.press(NON);
      await attendre(screen, () => s.fils.some((f) => f.path === '/ops/assignment/take-back'), 'his answer reached the take-back door');
      await attendre(screen, () => s.fils.filter((f) => f.path === '/ops/board').length > lectures, 'the desk read the board again');

      const fil = s.fils.filter((f) => f.path === '/ops/assignment/take-back');
      expect(fil.map((f) => f.body), 'ONE call, with his answer').toEqual([{ command_id: expect.any(String), assignmentId, custodyNotBegun: true }]);
      expect(fil.map((f) => ({ status: f.status, reponse: f.reponse })), 'Séra’s own words at the take-back door').toEqual([
        { status: 409, reponse: { ok: false, reason: 'custody_begun', orderIds: [O] } },
      ]);

      // The tree survived; the course stays with him, said in plain words, with no way to try again.
      expect(screen.shows(CHEZ_LUI), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(ECHEC_REPRISE), 'a refusal nothing can change is never « Réessayez »').toBe(false);
      expect(screen.canPress('Reprendre'), 'no « Reprendre » to try again').toBe(false);
      expect(screen.canPress(NON), 'the question is over').toBe(false);
      expect(screen.shows('Course reprise'), 'nothing was taken back').toBe(false);
      expect(screen.shows(O), 'the row stays: the course is still on the board').toBe(true);
      expect(screen.shows(PAYEE)).toBe(true);

      // ASK THE BOOKS: the board, his phone and custody's LEDGER keep the course with him.
      expect(await affectation(s, O), 'the board keeps the course with its rider').toMatchObject({ assignmentId, riderId: R });
      const rangee = (s.fils.filter((f) => f.path === '/ops/board').at(-1)!.reponse as Json)['board'] as Json;
      const arrets = Object.values(rangee['manifestes'] as Record<string, Json>).flatMap((m) => m['stops'] as Json[]);
      expect(
        arrets.some((a) => a['kind'] === 'ramassage' && a['assignmentId'] === assignmentId),
        'the board the desk read again shows no stall stop: the line stands without it',
      ).toBe(false);
      expect(await moi(s, code), 'the course is still on his phone').toMatchObject({ orderId: O });
      expect((await ledger(s, O)).json['currentCustodian'], 'custody still names him').toBe(`courier:${R}`);
      screen.unmount();
    }, 90_000);

    it('the board has not heard of the seal yet and still shows the stall stop: Séra refuses by its record all the same, the desk says the course stays with him, and neither « Réessayez » nor a second « Reprendre » is offered', async () => {
      const s = seres();
      const O = 'ord-reprendre-pas-entendu';
      const R = 'rider-reprendre-pas-entendu';
      const { code, assignmentId } = await coursePayee(s, O, R, 'pe');
      const screen = await jusquALaQuestion(O);

      // His phone has not read its session since the seal, and from the seal on
      // custody's record cannot be re-read while the desk reads the board: the
      // board is behind custody, still shows the stall stop, and says the cut.
      await aLEtal(s, O, code, 'pe', true, false);
      s.couperGardiens = true;
      expect((await ledger(s, O)).json['currentCustodian'], 'custody began with the rider').toBe(`courier:${R}`);

      const lectures = s.fils.filter((f) => f.path === '/ops/board').length;
      await screen.press(NON);
      await attendre(screen, () => s.fils.some((f) => f.path === '/ops/assignment/take-back'), 'his answer reached the take-back door');
      await attendre(screen, () => s.fils.filter((f) => f.path === '/ops/board').length > lectures, 'the desk read the board again');

      expect(s.fils.filter((f) => f.path === '/ops/assignment/take-back').map((f) => ({ status: f.status, reponse: f.reponse }))).toEqual([
        { status: 409, reponse: { ok: false, reason: 'custody_begun', orderIds: [O] } },
      ]);
      const rangee = (s.fils.filter((f) => f.path === '/ops/board').at(-1)!.reponse as Json)['board'] as Json;
      const arrets = Object.values(rangee['manifestes'] as Record<string, Json>).flatMap((m) => m['stops'] as Json[]);
      expect(
        arrets.some((a) => a['kind'] === 'ramassage' && a['assignmentId'] === assignmentId),
        'the board the desk read again still shows the stall stop',
      ).toBe(true);
      expect(rangee['gardiensPartiel'], 'the board the desk read again says custody’s record could not be re-read').toBe(true);

      expect(screen.shows(CHEZ_LUI), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(ECHEC_REPRISE), 'a refusal nothing can change is never « Réessayez »').toBe(false);
      expect(screen.canPress('Reprendre'), 'no second « Reprendre », though the board still shows the stall stop').toBe(false);
      expect(screen.shows('Course reprise')).toBe(false);
      expect(screen.shows(O), 'the row stays').toBe(true);
      expect(await affectation(s, O), 'the board keeps the course with its rider').toMatchObject({ assignmentId, riderId: R });
      expect((await ledger(s, O)).json['currentCustodian'], 'custody still names him').toBe(`courier:${R}`);
      screen.unmount();
    }, 90_000);

    it('control — the rider checked the parcel at the stall without sealing it: Séra refuses by that name and the desk says the course continues with him, as before', async () => {
      const s = seres();
      const O = 'ord-reprendre-verifie-walk';
      const R = 'rider-reprendre-verifie-walk';
      const { code, assignmentId } = await coursePayee(s, O, R, 'vw');
      const screen = await jusquALaQuestion(O);

      await aLEtal(s, O, code, 'vw', false);
      await screen.press(NON);
      await attendre(screen, () => s.fils.some((f) => f.path === '/ops/assignment/take-back'), 'his answer reached the take-back door');

      const fil = s.fils.filter((f) => f.path === '/ops/assignment/take-back');
      expect(fil.map((f) => ({ status: f.status, reponse: f.reponse }))).toEqual([
        { status: 409, reponse: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: [O] } },
      ]);
      await attendre(screen, () => screen.shows(VERIFIE), 'the stall-check refusal was said');
      expect(screen.shows(CHEZ_LUI), 'the record-keeps-it line is for custody begun only').toBe(false);
      expect(screen.shows(ECHEC_REPRISE)).toBe(false);
      expect(screen.shows(O)).toBe(true);
      expect(await affectation(s, O), 'the board keeps the course with its rider').toMatchObject({ assignmentId, riderId: R });
      expect(await moi(s, code)).toMatchObject({ orderId: O });
      screen.unmount();
    }, 90_000);
  },
);
