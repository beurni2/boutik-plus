import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveFournisseurService, type FournisseurServicePort } from '../src/fournisseur/service';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';
import { admettre } from './admettre';
import { expirerALaPorte } from './porte-objet-custody';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * THE SEAM: his readiness, his pickup code check and his return code check,
 * from his own app, through the real offer Worker, to Séra's real services.
 *
 * B+I-06: a Séra pickup is never requested before he accepted and confirmed
 * the package ready. SE-I05: pickup needs the assigned session and the pickup
 * code. Until this file, the two halves of each road were proven apart: the
 * offer Worker against a local Séra double that always says yes, his app
 * against hand-written answers. A change made on one side with its own test
 * left both halves green.
 *
 * WHAT RUNS: his OWN port (resolveFournisseurService: accept, challenge,
 * ready, verifierRamassage, verifierRetour) against the built offer bundle.
 * The offer Worker's own calls to Séra (the readiness fact and the two code
 * checks) land on Séra's OWN logistics bundle, bound to Séra's OWN custody
 * bundle. No Worker and no app code is stubbed. Only globalThis.fetch is
 * replaced, and only to route his app's calls to the offer Worker.
 *
 * THE NETWORK BETWEEN THE TWO WORKERS: the offer Miniflare's outboundService
 * hands every request the offer Worker sends to SERA_INTAKE_BASE to Séra
 * logistics' own dispatchFetch, unchanged. Any other host throws. The whole
 * request is recorded on the way, for observation only (the challenge guard
 * reads it): no answer is ever made here.
 *
 * WHO DOES WHAT, each at the real door they use:
 *   the founder seeds the product and mints the two supplier codes (offer);
 *   Shop+ sends order.confirmed.v1 (offer) and its funding fact to Séra's
 *   /intake/funding, written exactly as Shop+ composes it in its order
 *   Durable Object (orderId, status funded, paymentMode, asOf);
 *   Séra's founder composes and assigns the course (ops key);
 *   the rider acts with his own code on Séra's logistics and custody doors.
 * After every act the BOOKS are asked: the offer Worker's founder list, Séra's
 * list of ready orders, the rider's own session read, custody's ledger. Never
 * the answer his app got alone.
 *
 * STATED STAND-INS, for Shop+ only, neither of them the seam under test:
 *   the offer Worker's Shop+ progress binding is left unbound (those rows wait,
 *   as in preuve-prete); custody's Shop+ progress door answers 503 to every
 *   call. Neither ever answers kinder than an outage.
 *
 * NOT CLAIMED HERE:
 *   the photo upload. The ref is a well-formed media key and no media Worker
 *   runs: the offer door checks the ref's shape only, and the upload itself is
 *   proven by preuve-prete.e2e.test.ts.
 *   Séra's older_fact_ignored answer. No offer door can reach it: the offer
 *   Worker sends a readiness fact once, and a delivered row is never sent
 *   again. It stays with the later re-certification of the offer doubles.
 *
 * The bundles live in the Séra repo: skipped, with the reason in the title,
 * where no clone sits beside this one; under CI nothing skips.
 */

const CUSTODY = voisin({
  depot: 'sera',
  env: 'SERA_REPO',
  service: 'services/custody-service',
  dist: 'dist-worker/worker.mjs',
  rebuild: 'pnpm --filter @sera/custody-service bundle:worker',
});

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const OFFER_COMPAT = ((): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
})();
/** Each Séra Worker runs here on the date and flags Séra deploys it with, read from its own wrangler.toml, never typed here. */
function compatDe(bundle: string, nom: string): { compatibilityDate: string; compatibilityFlags: string[] } {
  const toml = readFileSync(join(dirname(dirname(bundle)), 'wrangler.toml'), 'utf8');
  const date = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (date === null) throw new Error(`${nom} wrangler.toml has no compatibility_date`);
  const flags = /^compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(toml);
  return { compatibilityDate: date[1]!, compatibilityFlags: flags === null ? [] : [...flags[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) };
}

const OPS = 'test-seam-ops-secret-codes-kkkkk';
const INTAKE = 'test-seam-fulfillment-write-codes';
const SERA_OPS = 'test-seam-sera-ops-codes';
const SERA_INTAKE = 'test-seam-sera-intake-codes';
const VERIFY = 'test-seam-sera-verify-codes';
const CUSTODY_OPS = 'test-seam-custody-ops-codes';
const PRODUCE = 'test-seam-sera-produce-codes';
const SHOP_ARM = 'test-seam-shop-arm-codes';
const LIVREE = 'test-seam-sera-livree-codes';
const SHOP_PROGRESS = 'test-seam-shop-progress-codes';
const SERA_BASE = 'http://sera.test';
const OFFER_BASE = 'http://offer';
// The numbers the book gives, in admission order (asserted at admission).
const SUPPLIER = 'F-0001';
const AUTRE = 'F-0002';
const PV = 'pv-codes-1';
const T0 = '2026-11-20T08:00:00.000Z';
const T0_PLUS_16 = '2026-11-20T08:16:00.000Z';
const LOC = { zone: 'Zogona, Ouagadougou', landmark: 'Pres du marche', directions: '', maskedRelay: '' };
const WIN = { start: T0, end: '2026-11-20T16:00:00.000Z' };
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };
const PHOTO_REF = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };
const PREPAY = 'FULL_PREPAY';
const PORTE = 'DELIVERY_FEE_PREPAID_PRODUCT_AT_DOOR';
const CODE_SHAPE = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/;

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
const vivants: Mf[] = [];
const previous = globalThis.fetch;
let offre!: Mf;
let logistics!: Mf;
let custody!: Mf;
let code = '';
let codeAutre = '';
/** Every request the offer Worker sent to Séra, as it crossed the network. */
const versSera: { path: string; body: Json; brut: string }[] = [];
/** Every readiness challenge his port was handed: none may ever reach Séra. */
const defis: string[] = [];

const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `codes-seam-${tag}-`));
  dirs.push(d);
  return d;
};

async function appel(mf: Mf, url: string, key: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await mf.dispatchFetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const fondateur = (path: string, body?: unknown) => appel(offre, `${OFFER_BASE}${path}`, OPS, body);
const shopVersOffre = (body: unknown) => appel(offre, `${OFFER_BASE}/fulfillment/order-confirmed`, INTAKE, body);
const shopVersSera = (body: unknown) => appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, body);
const opsSera = (path: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, SERA_OPS, body);
const rider = (path: string, codeRider: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, codeRider, body ?? {});
const riderCustody = (path: string, codeRider: string, body: unknown) => appel(custody, `http://custody${path}`, codeRider, body);
const custodyOps = (path: string, body?: unknown) => appel(custody, `http://custody/ops${path}`, CUSTODY_OPS, body);

/** THE OFFER BOOK: the founder's own list, read with his key. */
async function marques(orderId: string): Promise<Json> {
  const r = await fondateur('/fulfillment/orders');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const ligne = (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
  expect(ligne, `${orderId} is not in the offer book`).toBeDefined();
  return (ligne!['fulfillment'] as Json | undefined) ?? {};
}
/** THE OFFER BOOK, whole: the order's row on the founder's list, every mark folded in. A wrong tap must move nothing, so the row is compared, never one field. */
async function ligne(orderId: string): Promise<Json> {
  const r = await fondateur('/fulfillment/orders');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const l = (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
  expect(l, `${orderId} is not in the offer book`).toBeDefined();
  return l!;
}
/** SÉRA'S BOOK: the founder's list of paid and ready orders with no course. */
async function pretChezSera(orderId: string): Promise<Json | undefined> {
  const r = await opsSera('/ops/a-preparer');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json['attente'] as Json[]).find((l) => l['orderId'] === orderId);
}
/** SÉRA'S BOOK: the rider's own session read, what Séra released to his phone. */
async function moi(codeRider: string): Promise<Json> {
  const r = await appel(logistics, `${SERA_BASE}/rider/moi`, codeRider);
  expect(r.status).toBe(200);
  const a = (r.json['rider'] as Json)['assignment'] as Json | null;
  expect(a, 'the rider has no course on his session').not.toBeNull();
  return a!;
}
/** CUSTODY'S LEDGER. */
async function ledger(orderId: string): Promise<{ status: number; json: Json }> {
  return await custodyOps(`/ledger?orderId=${orderId}`);
}
const demandesDe = (path: string, orderId: string) => versSera.filter((d) => d.path === path && d.body['orderId'] === orderId);

/** Ten Laws #3, the secrets are separate: no challenge his app was handed is in any part of any request to Séra. Only paths are ever shown. */
function aucunDefiVersSera(): void {
  expect(defis.length, 'no challenge was handed out, the guard would prove nothing').toBeGreaterThan(0);
  expect(versSera.length, 'nothing crossed to Séra, the guard would prove nothing').toBeGreaterThan(0);
  const porteurs = versSera.filter((d) => defis.some((c) => d.brut.includes(c))).map((d) => d.path);
  expect(porteurs, 'a readiness challenge crossed to Séra on these paths').toEqual([]);
}

async function patienter<T>(lire: () => Promise<T>, fini: (v: T) => boolean, pourquoi: string): Promise<T> {
  let v = await lire();
  for (let i = 0; i < 120 && !fini(v); i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    v = await lire();
  }
  if (!fini(v)) throw new Error(`${pourquoi}. Last read: ${JSON.stringify(v)}`);
  return v;
}

function port(): FournisseurServicePort {
  const p = resolveFournisseurService();
  expect(p, 'his port did not resolve on a wired build').not.toBeNull();
  return p!;
}

/** Shop+ at both doors: the paid order to the offer Worker, the funding fact to Séra. */
async function payee(orderId: string, mode: string): Promise<void> {
  const confirme = await shopVersOffre({
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: mode,
      paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
    },
  });
  expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
  const financee = await shopVersSera({ orderId, status: 'funded', paymentMode: mode, asOf: T0 });
  expect(financee.status, JSON.stringify(financee.json)).toBe(200);
  expect(financee.json).toMatchObject({ ok: true, applied: true });
}

/** His road to ready, through his own port, the offer book asked after each act. */
async function pretParLui(svc: FournisseurServicePort, orderId: string): Promise<string> {
  const accepte = await svc.accept(code, orderId);
  expect((await marques(orderId))['acceptedAt'], 'the offer book has no acceptance').toEqual(expect.any(String));
  expect(accepte).toEqual({ ok: true });
  const ch = await svc.challenge(code, orderId);
  expect(ch.ok, JSON.stringify(ch)).toBe(true);
  if (!ch.ok) throw new Error('no challenge');
  defis.push(ch.challenge);
  const pret = await svc.ready(code, {
    orderId, photoRef: PHOTO_REF, readinessChallenge: ch.challenge,
    qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  });
  const readyAt = (await marques(orderId))['readyAt'];
  expect(readyAt, 'the offer book does not hold the order as ready').toEqual(expect.any(String));
  expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready', confirmedAt: readyAt });
  return readyAt as string;
}

/** The readiness fact is sent from the offer Worker's alarm: wait on Séra's own book, bounded. */
async function admisChezSera(orderId: string, readyAt: string, mode: string): Promise<void> {
  const ligne = await patienter(() => pretChezSera(orderId), (l) => l !== undefined, `Séra never listed ${orderId} as ready`);
  expect(ligne).toMatchObject({ orderId, paymentMode: mode, readyAsOf: readyAt });
  expect(demandesDe('/intake/readiness', orderId), 'one readiness fact crossed for this order').toHaveLength(1);
}

/** Séra's founder composes and assigns; the rider accepts on his own session; custody opens its file. */
async function confiee(orderId: string, riderId: string, prefix: string): Promise<{ codeRider: string; assignmentId: string }> {
  const tache = await opsSera('/ops/task', { command_id: `${prefix}-t`, orderId, location: LOC, window: WIN });
  expect(tache.status, JSON.stringify(tache.json)).toBe(200);
  expect(tache.json).toMatchObject({ ok: true, admitted: true });
  expect((await opsSera('/ops/riders', { riderId, displayName: riderId, phoneAlias: prefix })).status).toBe(200);
  expect((await opsSera('/ops/riders/certify', { riderId, certified: true })).status).toBe(200);
  const codeRider = (await opsSera('/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect(codeRider).toEqual(expect.any(String));
  expect((await rider('/rider/ack-privacy', codeRider)).status).toBe(200);
  expect((await rider('/rider/shift/start', codeRider)).status).toBe(200);
  const donne = await opsSera('/ops/assign', { command_id: `${prefix}-a`, taskId: tache.json['taskId'], riderId });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const assignmentId = (donne.json['assignment'] as Json)['assignmentId'] as string;
  expect((await rider('/rider/assignment/ack', codeRider, { assignmentId })).status).toBe(200);
  await patienter(async () => (await ledger(orderId)).status, (s) => s === 200, `custody never opened the file of ${orderId}`);
  return { codeRider, assignmentId };
}

/** The rider checks the package at the stall and seals it, with what his session carries. */
async function enMain(orderId: string, codeRider: string, prefix: string): Promise<{ codeScelle: string; chain: Json }> {
  const a = await moi(codeRider);
  const v = await riderCustody('/rider/verification', codeRider, {
    orderId, command_id: `${prefix}-v`, presentedPickupCode: a['codeVerification'], checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: `ev-${prefix}`,
  });
  expect(v.json, JSON.stringify(v.json)).toMatchObject({ ok: true, kind: 'accepted' });
  const b = await riderCustody('/rider/custody/begin', codeRider, { orderId, command_id: `${prefix}-b`, custodySealId: a['codeScelle'], sealPhotoRefs: [] });
  expect(b.status, JSON.stringify(b.json)).toBe(200);
  return { codeScelle: a['codeScelle'] as string, chain: b.json['chain'] as Json };
}

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('his readiness and his two code checks, from his own app through the real offer Worker to the real Séra')),
  () => {
    beforeAll(async () => {
      SERA.exigerAJour();
      CUSTODY.exigerAJour();
      expect(existsSync(OFFER_BUNDLE), `run pnpm --filter @boutik/offer-service bundle:worker, missing ${OFFER_BUNDLE}`).toBe(true);
      logistics = new Miniflare({
        modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
        ...compatDe(SERA.bundle, 'Séra logistics'),
        durableObjects: { LOGISTICS: 'LogisticsDO' },
        durableObjectsPersist: dossier('logistics'),
        serviceBindings: { CUSTODY: ((request: Request) => custody.dispatchFetch(request.url, request as never)) as never },
        bindings: { SERA_OPS_SECRET: SERA_OPS, SERA_INTAKE_SECRET: SERA_INTAKE, SERA_RIDER_VERIFY_SECRET: VERIFY, SERA_PRODUCE_SECRET: PRODUCE, SERA_COURSE_LIVREE_SECRET: LIVREE },
      }) as Mf;
      custody = new Miniflare({
        modules: [{ type: 'ESModule', path: 'sera-custody.mjs', contents: readFileSync(CUSTODY.bundle, 'utf8') }],
        ...compatDe(CUSTODY.bundle, 'Séra custody'),
        durableObjects: { CUSTODY: 'CustodyDO', PACKAGE_CLAIM: 'PackageClaimDO' },
        durableObjectsPersist: dossier('custody'),
        serviceBindings: {
          LOGISTICS: ((request: Request) => logistics.dispatchFetch(request.url, request as never)) as never,
          // Shop+ is not in this seam: an outage, never kinder.
          SHOP_PROGRESS: (async () => Response.json({ ok: false, reason: 'unavailable' }, { status: 503 })) as never,
        },
        bindings: {
          SERA_CUSTODY_OPS_SECRET: CUSTODY_OPS,
          SERA_PRODUCE_SECRET: PRODUCE,
          SHOP_ARM_SECRET: SHOP_ARM,
          SERA_RIDER_VERIFY_SECRET: VERIFY,
          SERA_COURSE_LIVREE_SECRET: LIVREE,
          SHOP_PROGRESS_SECRET: SHOP_PROGRESS,
        },
      }) as Mf;
      offre = new Miniflare({
        modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
        compatibilityDate: OFFER_COMPAT,
        durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
        durableObjectsPersist: dossier('offre'),
        bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SERA_INTAKE_BASE: SERA_BASE, SERA_INTAKE_SECRET: SERA_INTAKE },
        // PHOTO-PORTE-2 — media's claim door, as the certified stand-in answers it: « prêt » claims its photo first.
        serviceBindings: { MEDIA_PHOTO: gardePhotos },
        // The network between the two Workers: handed to Séra as sent, recorded on the way.
        outboundService: async (request: Request) => {
          const u = new URL(request.url);
          if (u.origin !== SERA_BASE) throw new TypeError(`no route to ${u.host}`);
          const texte = await request.text();
          let body: Json = {};
          try { body = JSON.parse(texte) as Json; } catch { /* recorded empty, sent as is */ }
          const headers: Record<string, string> = {};
          request.headers.forEach((v, k) => { headers[k] = v; });
          // Kept in memory for the challenge guard only; never printed.
          versSera.push({ path: u.pathname, body, brut: [request.method, request.url, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), texte].join('\n') });
          return logistics.dispatchFetch(request.url, { method: request.method, headers, body: texte });
        },
      }) as Mf;
      vivants.push(offre, logistics, custody);

      // ONLY his app's calls are routed, each to the real offer Worker.
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (!u.startsWith(OFFER_BASE)) throw new TypeError('Failed to fetch');
        return offre.dispatchFetch(u, init as never);
      }) as unknown as typeof globalThis.fetch;
      process.env['EXPO_PUBLIC_OFFER_BASE'] = OFFER_BASE;

      for (const [supplierId, set] of [[SUPPLIER, (c: string) => { code = c; }], [AUTRE, (c: string) => { codeAutre = c; }]] as const) {
        const admis = await admettre(offre, OFFER_BASE, OPS, supplierId === SUPPLIER ? 'Awa Ouédraogo' : 'Fatou Sawadogo');
        expect(admis.supplierId).toBe(supplierId);
        set(admis.code);
      }
      expect(code.length).toBeGreaterThan(0);
      expect(codeAutre.length).toBeGreaterThan(0);
      const seeded = await fondateur('/offers', {
        commandId: 'seed-codes-1',
        offerId: 'offer-codes-1',
        product: {
          id: PV, supplierId: SUPPLIER, version: 1, name: 'Bazin brode',
          productCode: 'FASO-C1', facts: {}, category: 'fashion_bags_fabrics',
          zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
          eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
        },
        available: 20,
        asOf: T0,
      });
      expect(seeded.status, JSON.stringify(seeded.json)).toBe(200);
    }, 60_000);

    afterAll(async () => {
      globalThis.fetch = previous;
      delete process.env['EXPO_PUBLIC_OFFER_BASE'];
      await Promise.all(vivants.map((m) => m.dispose().catch(() => undefined)));
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    }, 30_000);

    it('(a) readiness crosses: before his ready Séra holds no readiness and refuses the course; after it, Séra lists the order ready at the instant his book recorded, composes it, assigns it and custody opens its file', async () => {
      const O = 'ord-codes-a';
      await payee(O, PREPAY);
      const svc = port();

      expect(await pretChezSera(O), 'paid but not ready: Séra must not list it').toBeUndefined();
      const tropTot = await opsSera('/ops/task', { command_id: 'ca-t0', orderId: O, location: LOC, window: WIN });
      expect(tropTot.status, JSON.stringify(tropTot.json)).toBe(422);
      expect(tropTot.json).toMatchObject({ ok: false, admitted: false, reason: 'readiness_projection_stale' });

      const accepte = await svc.accept(code, O);
      expect((await marques(O))['acceptedAt']).toEqual(expect.any(String));
      expect(accepte).toEqual({ ok: true });
      const ch = await svc.challenge(code, O);
      expect(ch.ok, JSON.stringify(ch)).toBe(true);
      if (!ch.ok) return;
      defis.push(ch.challenge);
      expect((await marques(O))['readyAt'], 'a challenge is not a ready').toBeUndefined();
      expect(await pretChezSera(O), 'accepted and challenged is not ready for Séra').toBeUndefined();
      expect(demandesDe('/intake/readiness', O)).toHaveLength(0);

      const pret = await svc.ready(code, {
        orderId: O, photoRef: PHOTO_REF, readinessChallenge: ch.challenge,
        qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
      });
      const readyAt = (await marques(O))['readyAt'];
      expect(readyAt, 'the offer book does not hold the order as ready').toEqual(expect.any(String));
      expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready', confirmedAt: readyAt });

      await admisChezSera(O, readyAt as string, PREPAY);
      const { codeRider } = await confiee(O, 'rider-codes-a', 'ca');
      expect((await ledger(O)).json['currentCustodian'] ?? null, 'nobody holds it before the stall check').toBeNull();
      expect(await moi(codeRider)).toMatchObject({ orderId: O, codeRamassage: expect.stringMatching(CODE_SHAPE), ramassageConfirmeAt: null, codeVerification: null });
      aucunDefiVersSera();
    }, 120_000);

    it('(b) pickup code, wrong: his port answers non_confirme, and nothing moved on the offer book or on Séra', async () => {
      const O = 'ord-codes-b';
      await payee(O, PREPAY);
      const svc = port();
      await admisChezSera(O, await pretParLui(svc, O), PREPAY);
      const { codeRider } = await confiee(O, 'rider-codes-b', 'cb');
      const dit = (await moi(codeRider))['codeRamassage'] as string;
      expect(dit).toMatch(CODE_SHAPE);
      const faux = dit === 'ZZZ-ZZZ' ? 'YYY-YYY' : 'ZZZ-ZZZ';

      const avant = await ligne(O);
      const r = await svc.verifierRamassage(code, O, faux);
      expect(demandesDe('/intake/ramassage/verify', O), 'his check reached Séra').toHaveLength(1);
      expect((await marques(O))['handedOverAt'], 'a wrong code is no handover').toBeUndefined();
      expect(await ligne(O), 'a wrong code moved nothing on the offer book').toEqual(avant);
      expect(await moi(codeRider), 'Séra released nothing').toMatchObject({ ramassageConfirmeAt: null, codeVerification: null });
      expect(r).toEqual({ ok: true, verdict: 'non_confirme' });
      aucunDefiVersSera();
    }, 120_000);

    it('(d) not his order: another supplier types the right code on it, her own port answers not_yours_or_unknown, Séra is never asked and nothing moved; then his own tap with the same code confirms it', async () => {
      const O = 'ord-codes-d';
      await payee(O, PREPAY);
      const svc = port();
      await admisChezSera(O, await pretParLui(svc, O), PREPAY);
      const { codeRider } = await confiee(O, 'rider-codes-d', 'cd');
      const dit = (await moi(codeRider))['codeRamassage'] as string;

      const avant = await ligne(O);
      const r = await svc.verifierRamassage(codeAutre, O, dit);
      expect(await moi(codeRider), 'Séra released nothing').toMatchObject({ ramassageConfirmeAt: null, codeVerification: null });
      expect((await marques(O))['handedOverAt']).toBeUndefined();
      expect(await ligne(O), 'her tap moved nothing on the offer book').toEqual(avant);
      expect(demandesDe('/intake/ramassage/verify', O), 'Séra was never asked').toHaveLength(0);
      expect(r).toEqual({ ok: false, reason: 'not_yours_or_unknown' });

      const lui = await svc.verifierRamassage(code, O, dit);
      expect((await moi(codeRider))['ramassageConfirmeAt'], 'the code she typed was the right one').toEqual(expect.any(String));
      expect(lui).toEqual({ ok: true, verdict: 'confirme' });
      aucunDefiVersSera();
    }, 120_000);

    it('(c) pickup code, right: the code on the rider session confirms; the offer book marks the handover and Séra its instant; again confirms with neither instant moving; custody then names him as the seller the package left', async () => {
      const O = 'ord-codes-c';
      const RIDER = 'rider-codes-c';
      await payee(O, PREPAY);
      const svc = port();
      await admisChezSera(O, await pretParLui(svc, O), PREPAY);
      const { codeRider } = await confiee(O, RIDER, 'cc');
      const dit = (await moi(codeRider))['codeRamassage'] as string;

      const r = await svc.verifierRamassage(code, O, dit);
      const seance = await moi(codeRider);
      expect(seance['ramassageConfirmeAt'], 'Séra did not record his confirmation').toEqual(expect.any(String));
      expect(seance['codeVerification'], 'his confirmation releases the stall check to the rider').toEqual(expect.any(String));
      const handedOverAt = (await marques(O))['handedOverAt'];
      expect(handedOverAt, 'the offer book has no handover').toEqual(expect.any(String));
      expect(r).toEqual({ ok: true, verdict: 'confirme' });

      const encore = await svc.verifierRamassage(code, O, dit);
      expect((await moi(codeRider))['ramassageConfirmeAt'], 'Séra kept the first instant').toBe(seance['ramassageConfirmeAt']);
      expect((await marques(O))['handedOverAt'], 'the offer book kept the first instant').toBe(handedOverAt);
      expect(encore).toEqual({ ok: true, verdict: 'confirme' });

      await enMain(O, codeRider, 'cc');
      const livre = await ledger(O);
      expect(livre.json['currentCustodian']).toBe(`courier:${RIDER}`);
      const passages = (livre.json['entries'] as Json[]).map((e) => e['payload'] as Json | undefined);
      expect(passages, 'custody names the supplier his readiness named').toContainEqual(expect.objectContaining({ from: `seller:${SUPPLIER}`, to: `courier:${RIDER}` }));
      aucunDefiVersSera();
    }, 120_000);

    it('(e) return: on a course coming back, a wrong return code is non_confirme with nothing moved; the rider return code confirms, the offer book marks the return and Séra releases his key onto the rider session; again moves nothing; the two keys bring custody back to him', async () => {
      const O = 'ord-codes-e';
      const RIDER = 'rider-codes-e';
      await payee(O, PORTE);
      const svc = port();
      await admisChezSera(O, await pretParLui(svc, O), PORTE);
      const { codeRider } = await confiee(O, RIDER, 'ce');
      const dit = (await moi(codeRider))['codeRamassage'] as string;
      expect(await svc.verifierRamassage(code, O, dit)).toEqual({ ok: true, verdict: 'confirme' });
      expect((await marques(O))['handedOverAt']).toEqual(expect.any(String));
      const { codeScelle, chain } = await enMain(O, codeRider, 'ce');

      // The road home, on Séra's own doors (Séra's retour-vivant seam): Shop+ arms
      // the buyer's code, the rider records the door, the buyer cannot pay, the
      // founder lets the window run out, the rider opens the return.
      const arme = await appel(custody, 'http://custody/produce-shop/secrets/arm', SHOP_ARM, { orderId: O, command_id: 'ce-arm', kind: 'buyer_drop_code', secret: 'DROP-CODES-E' });
      expect(arme.status, JSON.stringify(arme.json)).toBe(200);
      // On the road, then at her door: every door act comes after the arrival.
      for (const etape of ['depart', 'arrive'] as const) expect((await riderCustody(`/rider/transit/${etape}`, codeRider, { orderId: O, command_id: `ce-${etape}` })).status).toBe(200);
      const preuve = await riderCustody('/rider/delivery/evidence', codeRider, {
        orderId: O, command_id: 'ce-e',
        bundle: { taskId: chain['task_id'], packageId: chain['package_id'], custodySealId: codeScelle, artifacts: [], capturedAt: T0 },
      });
      expect(preuve.status, JSON.stringify(preuve.json)).toBe(200);
      // Séra takes a money reason at a pay-at-door order only after her accord at the door, as the rider's phone sends it.
      const accord = await riderCustody('/rider/door/inspection', codeRider, {
        orderId: O, command_id: 'ce-insp', inspectionCategory: 'uncategorised_conservative',
        packageOpened: false, manufacturerSealOpened: false, custodySealIntact: true, buyerAccepts: true,
        startedAt: T0, completedAt: T0, evidenceBundleId: 'ce-door',
      });
      expect(accord.status, JSON.stringify(accord.json)).toBe(200);
      const refus = await riderCustody('/rider/door/refusal', codeRider, { orderId: O, command_id: 'ce-ref', reasonCode: 'insufficient_balance' });
      expect(refus.json, JSON.stringify(refus.json)).toMatchObject({ ok: true, kind: 'window_opened' });
      const expire = await expirerALaPorte(custody, { orderId: O, command_id: 'ce-exp', at: new Date(Date.now() + 16 * 60_000).toISOString() });
      expect(expire.json['outcome'], JSON.stringify(expire.json)).toMatchObject({ family: 'return', faultClass: 'buyer' });
      const scelleRetour = (await moi(codeRider))['codeScelleRetour'];
      const ouvert = await riderCustody('/rider/return/open', codeRider, { orderId: O, command_id: 'ce-ret', returnSealId: scelleRetour, at: T0_PLUS_16 });
      expect(ouvert.json, JSON.stringify(ouvert.json)).toMatchObject({ ok: true, kind: 'return_opened' });
      const enRetour = await patienter(() => moi(codeRider), (a) => typeof a['codeRetour'] === 'string', 'Séra never put a return code on the rider session');
      const codeRetour = enRetour['codeRetour'] as string;
      expect(codeRetour).toMatch(CODE_SHAPE);
      expect(enRetour).toMatchObject({ retourConfirmeAt: null, codeRetourFournisseur: null });

      const faux = codeRetour === 'ZZZ-ZZZ' ? 'YYY-YYY' : 'ZZZ-ZZZ';
      const avant = await ligne(O);
      const non = await svc.verifierRetour(code, O, faux);
      expect(demandesDe('/intake/retour/verify', O), 'his check reached Séra').toHaveLength(1);
      expect((await marques(O))['returnedAt'], 'a wrong code is no return').toBeUndefined();
      expect(await ligne(O), 'a wrong code moved nothing on the offer book').toEqual(avant);
      expect(await moi(codeRider), 'Séra released nothing').toMatchObject({ retourConfirmeAt: null, codeRetourFournisseur: null });
      expect(non).toEqual({ ok: true, verdict: 'non_confirme' });

      const oui = await svc.verifierRetour(code, O, codeRetour);
      const seance = await moi(codeRider);
      expect(seance['retourConfirmeAt'], 'Séra did not record his confirmation').toEqual(expect.any(String));
      const cleFournisseur = seance['codeRetourFournisseur'];
      expect(cleFournisseur, 'Séra did not release his key onto the rider session').toEqual(expect.stringMatching(CODE_SHAPE));
      expect(cleFournisseur).not.toBe(codeRetour);
      const returnedAt = (await marques(O))['returnedAt'];
      expect(returnedAt, 'the offer book has no return').toEqual(expect.any(String));
      expect(oui).toEqual({ ok: true, verdict: 'confirme' });

      const encore = await svc.verifierRetour(code, O, codeRetour);
      const apres = await moi(codeRider);
      expect(apres['retourConfirmeAt'], 'Séra kept the first instant').toBe(seance['retourConfirmeAt']);
      expect(apres['codeRetourFournisseur']).toBe(cleFournisseur);
      expect((await marques(O))['returnedAt'], 'the offer book kept the first instant').toBe(returnedAt);
      expect(encore).toEqual({ ok: true, verdict: 'confirme' });

      // The key Séra released is one custody takes: both keys, the package is his again.
      expect((await ledger(O)).json['currentCustodian']).toBe(`courier:${RIDER}`);
      // No custody read shows the two return keys armed without giving a key back, so the handover itself is retried (bounded); each refused try lands in custody's log.
      const rendu = await patienter(
        async () => await riderCustody('/rider/return/handover', codeRider, { orderId: O, command_id: `ce-ho-${Date.now()}`, sellerKey: cleFournisseur, riderKey: codeRetour, at: T0_PLUS_16 }),
        (h) => h.status === 200,
        'custody never took the two keys',
      );
      expect(rendu.json).toMatchObject({ ok: true, kind: 'returned_to_supplier' });
      expect((await ledger(O)).json['currentCustodian']).toBe(`seller:${SUPPLIER}`);
      aucunDefiVersSera();
    }, 180_000);
  },
);
