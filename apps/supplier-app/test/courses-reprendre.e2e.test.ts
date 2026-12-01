import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { httpCoursiersService, type CoursiersServicePort } from '../src/coursiers/service';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';

/**
 * ═══ RETOUR-NOMMÉ-1 — THE RIDERS DESK ON A PAID COURSE: THIS CONSOLE'S OWN
 * PORT AGAINST SÉRA'S REAL LOGISTICS AND CUSTODY WORKERS ═══
 *
 * A course the buyer has paid for stays on Séra's board until its road ends:
 * Séra's retire door refuses it by name (`commande_payee_en_cours`) and moves
 * nothing. What the desk can do instead, while the parcel is still at the
 * stall, is take the course back from its rider so it can be given to
 * another: Séra's take-back door, which acts only when the dispatcher answers
 * that custody never began (`custodyNotBegun: true`) and which, on its own,
 * refuses once the rider has checked the parcel at the stall without sealing
 * it.
 *
 * WHAT RUNS: the console's OWN port (httpCoursiersService, the code the
 * founder's browser runs) against Séra's shipped logistics bundle, bound to
 * Séra's shipped custody bundle. The rider and the producers act at their
 * own real doors. Every request the port sends, and Séra's answer, is
 * recorded on the way for observation only. The BOARD, the rider's own
 * session and the ready list are asked after each act, never the answer
 * alone.
 *
 * STATED STAND-IN: custody's Shop+ progress door answers 503 (an outage,
 * never kinder). Shop+ is not in this seam.
 *
 * Skipped, with the reason in the title, where no Séra clone sits beside this
 * repo; a bundle older than Séra's source is refused rather than trusted.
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

const OPS = 'test-reprendre-sera-ops';
const INTAKE = 'test-reprendre-sera-intake';
const VERIFY = 'test-reprendre-sera-verify';
const CUSTODY_OPS = 'test-reprendre-custody-ops';
const PRODUCE = 'test-reprendre-sera-produce';
const LIVREE = 'test-reprendre-sera-livree';
const SHOP_PROGRESS = 'test-reprendre-shop-progress';
const T = '2026-11-20T08:00:00.000Z';
const LOC = { zone: 'Zogona, Ouagadougou', landmark: "À l'échangeur", directions: '', maskedRelay: '' };
const WIN = { start: T, end: '2026-11-20T18:00:00.000Z' };
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `courses-reprendre-${tag}-`));
  dirs.push(d);
  return d;
};

interface Banc {
  logistics: Mf;
  custody: Mf;
  port: CoursiersServicePort;
  /** What the port sent and what Séra answered, as it crossed. */
  fils: { path: string; body: Json | null; status: number; reponse: unknown }[];
  appel(mf: Mf, url: string, key: string, body?: unknown): Promise<{ status: number; json: Json }>;
  dispose(): Promise<void>;
}

function banc(tag: string): Banc {
  SERA.exigerAJour();
  CUSTODY.exigerAJour();
  let custody!: Mf;
  const logistics = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    ...compatDe(SERA.bundle, 'Séra logistics'),
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dossier(`${tag}-logistics`),
    serviceBindings: { CUSTODY: ((request: Request) => custody.dispatchFetch(request.url, request as never)) as never },
    bindings: { SERA_OPS_SECRET: OPS, SERA_INTAKE_SECRET: INTAKE, SERA_RIDER_VERIFY_SECRET: VERIFY, SERA_PRODUCE_SECRET: PRODUCE, SERA_COURSE_LIVREE_SECRET: LIVREE },
  }) as Mf;
  custody = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-custody.mjs', contents: readFileSync(CUSTODY.bundle, 'utf8') }],
    ...compatDe(CUSTODY.bundle, 'Séra custody'),
    durableObjects: { CUSTODY: 'CustodyDO', PACKAGE_CLAIM: 'PackageClaimDO' },
    durableObjectsPersist: dossier(`${tag}-custody`),
    serviceBindings: {
      LOGISTICS: ((request: Request) => logistics.dispatchFetch(request.url, request as never)) as never,
      // Shop+ is not in this seam: an outage, never kinder.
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
  const fils: Banc['fils'] = [];
  // THE CONSOLE'S OWN PORT; its fetch reaches the real logistics Worker, the exchange recorded on the way.
  const viaSera = (async (url: string, init?: RequestInit) => {
    const res = await logistics.dispatchFetch(url, init as never);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : null;
    fils.push({ path: new URL(url).pathname, body, status: res.status, reponse: await res.clone().json().catch(() => null) });
    return res;
  }) as unknown as typeof globalThis.fetch;
  const port = httpCoursiersService('http://sera', OPS, viaSera as never);
  const appel = async (mf: Mf, url: string, key: string, body?: unknown): Promise<{ status: number; json: Json }> => {
    const res = await mf.dispatchFetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
  };
  return {
    logistics, custody, port, fils, appel,
    dispose: async () => {
      await Promise.all([logistics.dispose().catch(() => undefined), custody.dispose().catch(() => undefined)]);
    },
  };
}

async function patienter<T>(lire: () => Promise<T>, fini: (v: T) => boolean, pourquoi: string): Promise<T> {
  let v = await lire();
  for (let i = 0; i < 80 && !fini(v); i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    v = await lire();
  }
  if (!fini(v)) throw new Error(`${pourquoi}. Last read: ${JSON.stringify(v)}`);
  return v;
}

/**
 * A course the buyer paid for in full, composed by Séra's founder, given to a
 * rider who accepted it: the producers' two facts, then each act at its door.
 */
async function coursePayee(b: Banc, orderId: string, riderId: string, prefix: string): Promise<{ codeRider: string; assignmentId: string; taskId: string }> {
  const ops = (path: string, body?: unknown) => b.appel(b.logistics, `http://sera${path}`, OPS, body);
  expect((await b.appel(b.logistics, 'http://sera/intake/funding', INTAKE, { orderId, status: 'funded', paymentMode: 'FULL_PREPAY', asOf: T })).status).toBe(200);
  expect((await b.appel(b.logistics, 'http://sera/intake/readiness', INTAKE, { orderId, ready: true, asOf: T, supplierRef: 'supplier-reprendre' })).status).toBe(200);
  const tache = await ops('/ops/task', { command_id: `${prefix}-t`, orderId, location: LOC, window: WIN });
  expect(tache.status, JSON.stringify(tache.json)).toBe(200);
  const taskId = tache.json['taskId'] as string;
  await ops('/ops/riders', { riderId, displayName: riderId, phoneAlias: prefix });
  await ops('/ops/riders/certify', { riderId, certified: true });
  const codeRider = (await ops('/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect((await b.appel(b.logistics, 'http://sera/rider/ack-privacy', codeRider, {})).status).toBe(200);
  expect((await b.appel(b.logistics, 'http://sera/rider/shift/start', codeRider, {})).status).toBe(200);
  const donne = await ops('/ops/assign', { command_id: `${prefix}-a`, taskId, riderId });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const assignmentId = (donne.json['assignment'] as Json)['assignmentId'] as string;
  expect((await b.appel(b.logistics, 'http://sera/rider/assignment/ack', codeRider, { assignmentId })).status).toBe(200);
  await patienter(async () => (await b.appel(b.custody, `http://custody/ops/ledger?orderId=${orderId}`, CUSTODY_OPS)).status, (s) => s === 200, `custody never opened the file of ${orderId}`);
  return { codeRider, assignmentId, taskId };
}

/** THE RIDER'S OWN SESSION: the course on his phone, or null. */
async function saCourse(b: Banc, codeRider: string): Promise<Json | null> {
  const r = await b.appel(b.logistics, 'http://sera/rider/moi', codeRider);
  expect(r.status).toBe(200);
  return ((r.json['rider'] as Json)['assignment'] as Json | null) ?? null;
}

async function tableau(b: Banc) {
  const r = await b.port.courses();
  if (r.kind !== 'ok') throw new Error(`board unreadable: ${JSON.stringify(r)}`);
  return r.value;
}

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('RETOUR-NOMMÉ-1 — the riders desk on a paid course, through its own port, against the real Séra')),
  () => {
    it('a paid course: the retire is refused by name, and the board and the rider keep it exactly as it was', async () => {
      const b = banc('payee');
      const O = 'ord-reprendre-payee';
      const { codeRider } = await coursePayee(b, O, 'rider-reprendre-payee', 'rp');
      const avant = await tableau(b);
      expect(avant.find((c) => c.orderId === O), 'the course is on the desk, with its rider').toMatchObject({ confiee: true, coursier: 'rider-reprendre-payee' });

      const retire = await b.port.retirerCourse(O, 'rp-cmd-1');
      const fil = b.fils.filter((f) => f.path === '/ops/order/retirer');
      expect(fil.map((f) => ({ status: f.status, reponse: f.reponse })), 'Séra’s own words at the retire door').toEqual([
        { status: 409, reponse: { ok: false, reason: 'commande_payee_en_cours', orderIds: [O] } },
      ]);
      expect(retire).toEqual({ kind: 'refused', reason: 'commande_payee_en_cours' });
      expect(await tableau(b), 'ASK THE BOARD: nothing moved').toEqual(avant);
      expect(await saCourse(b, codeRider), 'the course is still on his phone').toMatchObject({ orderId: O });
      await b.dispose();
    }, 60_000);

    it('« Reprendre »: the desk row names the course to take back; the take-back, with his answer that custody never began, frees the order to be composed again for another rider', async () => {
      const b = banc('reprise');
      const O = 'ord-reprendre-reprise';
      const { codeRider, assignmentId } = await coursePayee(b, O, 'rider-reprendre-reprise', 'rr');

      const ligne = (await tableau(b)).find((c) => c.orderId === O);
      expect(ligne, 'the row names the course Séra can take back while the parcel is still at the stall').toMatchObject({ confiee: true, reprendre: assignmentId });

      const reprise = await b.port.reprendreCourse(assignmentId, 'rr-cmd-1');
      const fil = b.fils.filter((f) => f.path === '/ops/assignment/take-back');
      expect(fil.map((f) => f.body), 'ONE call, carrying his answer and nothing else').toEqual([{ command_id: 'rr-cmd-1', assignmentId, custodyNotBegun: true }]);
      expect(fil[0]!.status).toBe(200);
      expect(fil[0]!.reponse).toMatchObject({ ok: true, duplicate: false, assignment: { assignmentId, orderId: O, status: 'taken_back_by_dispatch' } });
      expect(reprise.kind, JSON.stringify(reprise)).toBe('ok');

      // ASK THE BOOKS: off the desk, off his phone, back on the ready list…
      expect((await tableau(b)).map((c) => c.orderId), 'the board no longer carries the course').not.toContain(O);
      expect(await saCourse(b, codeRider), 'the course left his phone').toBeNull();
      const prets = await b.appel(b.logistics, 'http://sera/ops/a-preparer', OPS);
      expect((prets.json['attente'] as Json[]).map((l) => l['orderId']), 'the order is ready to be given to a rider again').toContain(O);
      // …and Séra admits a new course for it, which the desk shows waiting for a rider.
      const encore = await b.appel(b.logistics, 'http://sera/ops/task', OPS, { command_id: 'rr-t2', orderId: O, location: LOC, window: WIN });
      expect(encore.json, JSON.stringify(encore.json)).toMatchObject({ ok: true, admitted: true });
      expect((await tableau(b)).find((c) => c.orderId === O)).toMatchObject({ confiee: false });
      await b.dispose();
    }, 60_000);

    it('once the rider checked the parcel at the stall without sealing it, the take-back is refused by name and the course stays with him', async () => {
      const b = banc('verifie');
      const O = 'ord-reprendre-verifie';
      const { codeRider, assignmentId } = await coursePayee(b, O, 'rider-reprendre-verifie', 'rv');
      // The supplier confirms the pickup code; the rider checks the parcel and does not seal it.
      const dit = (await saCourse(b, codeRider))!['codeRamassage'];
      expect((await b.appel(b.logistics, 'http://sera/intake/ramassage/verify', INTAKE, { command_id: 'rv-ram', orderId: O, code: dit })).json).toEqual({ ok: true, verdict: 'confirme' });
      const a = await patienter(async () => (await saCourse(b, codeRider))!, (x) => typeof x['codeVerification'] === 'string', 'the stall check never reached the rider');
      const v = await b.appel(b.custody, 'http://custody/rider/verification', codeRider, {
        orderId: O, command_id: 'rv-v', presentedPickupCode: a['codeVerification'], checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: 'ev-rv',
      });
      expect(v.json, JSON.stringify(v.json)).toMatchObject({ ok: true, kind: 'accepted' });

      const ligne = (await tableau(b)).find((c) => c.orderId === O);
      expect(ligne, 'nobody holds the parcel yet: the desk still offers the take-back').toMatchObject({ confiee: true, reprendre: assignmentId });
      const reprise = await b.port.reprendreCourse(assignmentId, 'rv-cmd-1');
      const fil = b.fils.filter((f) => f.path === '/ops/assignment/take-back');
      expect(fil.map((f) => ({ status: f.status, reponse: f.reponse })), 'Séra’s own words at the take-back door').toEqual([
        { status: 409, reponse: { ok: false, reason: 'pickup_verified_not_sealed', orderIds: [O] } },
      ]);
      expect(reprise).toEqual({ kind: 'refused', reason: 'pickup_verified_not_sealed' });
      expect((await tableau(b)).find((c) => c.orderId === O), 'ASK THE BOARD: the course stays with its rider').toMatchObject({ confiee: true });
      expect(await saCourse(b, codeRider), 'and on his phone').toMatchObject({ orderId: O });
      await b.dispose();
    }, 60_000);
  },
);
