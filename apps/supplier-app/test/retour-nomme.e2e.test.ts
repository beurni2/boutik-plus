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
import { journalDeLOffre, type AvecObjets } from '../../../services/offer-service/test/journal-offre';

/**
 * ═══ RETOUR-NOMMÉ-1 — HIS RETURN CONFIRMATION MARKS THE ARTICLES SÉRA NAMES,
 * FROM HIS OWN APP THROUGH THE REAL OFFER WORKER TO THE REAL SÉRA ═══
 *
 * Canon 3.31.0, the return check's answer: on « confirmé » Séra names « the
 * order numbers of the bag this confirmation covers ». Séra's book is the one
 * that knows which articles came back in the bag; the offer book follows it.
 * So his confirmation marks returned, and puts back on sale (RETOUR-RAYON-1),
 * exactly the articles of HIS package that Séra's answer lists — an article
 * still at the buyer's door, or one Séra lists that is not an article of his
 * package, is never written.
 *
 * WHAT RUNS: his OWN port (resolveFournisseurService: accept, challenge,
 * ready, verifierRamassage, verifierRetour) against the built offer bundle;
 * the offer Worker's calls to Séra land on Séra's OWN logistics bundle, bound
 * to Séra's OWN custody bundle. The rider and Séra's founder act at their own
 * real doors. No Worker and no app code is stubbed; only globalThis.fetch is
 * replaced, to route his app's calls to the offer Worker.
 *
 * THE NETWORK BETWEEN THE WORKERS: everything the offer Worker sends to
 * SERA_INTAKE_BASE goes to Séra logistics unchanged; what Séra answered is
 * read on a copy, for observation only, so each test can show the list Séra
 * actually sent before it asks the book what was written.
 *
 * SHOP+ IN THIS SEAM, stated: custody's Shop+ progress door records the
 * refusal custody sends and answers 503 (an outage, never kinder). The test
 * then plays Shop+'s relay: the event, as custody composed it, posted to the
 * offer Worker's refusal door with the intake key. Nothing in it is written
 * here. The offer Worker's own Shop+ binding is left unbound.
 *
 * THE BOOKS ASKED after every act: the founder's offer list (each order's
 * marks), the offer journal (the « rendu » rows that put a unit back on sale),
 * the rider's own session on Séra. Never the answer his app got alone.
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
/** Each Séra Worker runs on the date and flags Séra deploys it with, read from its own wrangler.toml. */
function compatDe(bundle: string, nom: string): { compatibilityDate: string; compatibilityFlags: string[] } {
  const toml = readFileSync(join(dirname(dirname(bundle)), 'wrangler.toml'), 'utf8');
  const date = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (date === null) throw new Error(`${nom} wrangler.toml has no compatibility_date`);
  const flags = /^compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(toml);
  return { compatibilityDate: date[1]!, compatibilityFlags: flags === null ? [] : [...flags[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) };
}

const OPS = 'test-nomme-ops-secret-kkkkkkkkkk';
const INTAKE = 'test-nomme-fulfillment-write';
const SERA_OPS = 'test-nomme-sera-ops';
const SERA_INTAKE = 'test-nomme-sera-intake';
const VERIFY = 'test-nomme-sera-verify';
const CUSTODY_OPS = 'test-nomme-custody-ops';
const PRODUCE = 'test-nomme-sera-produce';
const SHOP_ARM = 'test-nomme-shop-arm';
const LIVREE = 'test-nomme-sera-livree';
const SHOP_PROGRESS = 'test-nomme-shop-progress';
const SERA_BASE = 'http://sera.test';
const OFFER_BASE = 'http://offer';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV_A = 'pv-nomme-pagne';
const OFFRE_A = 'offer-nomme-pagne';
const PV_B = 'pv-nomme-sandales';
const OFFRE_B = 'offer-nomme-sandales';
const T0 = '2026-11-20T08:00:00.000Z';
const T0_PLUS_16 = '2026-11-20T08:16:00.000Z';
const LOC = { zone: 'Zogona, Ouagadougou', landmark: 'Pres du marche', directions: '', maskedRelay: '' };
const WIN = { start: T0, end: '2026-11-20T16:00:00.000Z' };
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };
const PHOTO_REF = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };
const PORTE = 'DELIVERY_FEE_PREPAID_PRODUCT_AT_DOOR';
const CODE_SHAPE = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/;

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };
type Row = { seq: number; kind: string; from: number; to: number; orderId?: string };

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
const vivants: Mf[] = [];
const previous = globalThis.fetch;
let offre!: Mf & AvecObjets;
let logistics!: Mf;
let custody!: Mf;
let code = '';
/** Every request the offer Worker sent to Séra, with Séra's answer as it crossed back. */
const versSera: { path: string; body: Json; reponse: unknown }[] = [];
/** Every refusal custody tried to send to Shop+, as composed. */
const versShop: Json[] = [];

const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `retour-nomme-${tag}-`));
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
const shopVersOffre = (path: string, body: unknown) => appel(offre, `${OFFER_BASE}${path}`, INTAKE, body);
const shopVersSera = (body: unknown) => appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, body);
const opsSera = (path: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, SERA_OPS, body);
const rider = (path: string, codeRider: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, codeRider, body ?? {});
const riderCustody = (path: string, codeRider: string, body: unknown) => appel(custody, `http://custody${path}`, codeRider, body);
const custodyOps = (path: string, body?: unknown) => appel(custody, `http://custody/ops${path}`, CUSTODY_OPS, body);

/** THE OFFER BOOK: the order's row on the founder's list, every mark folded in. */
async function ligne(orderId: string): Promise<Json> {
  const r = await fondateur('/fulfillment/orders');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const l = (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
  expect(l, `${orderId} is not in the offer book`).toBeDefined();
  return l!;
}
const marques = async (orderId: string): Promise<Json> => ((await ligne(orderId))['fulfillment'] as Json | undefined) ?? {};
/** THE OFFER JOURNAL: the rows that put a unit of this order back on sale. */
async function rendus(offerId: string, orderId: string): Promise<Row[]> {
  const r = await journalDeLOffre(offre, offerId);
  expect(r.status, r.text).toBe(200);
  return (r.json['rows'] as Row[]).filter((x) => x.kind === 'rendu' && x.orderId === orderId);
}
/** SÉRA'S BOOK: the founder's list of paid and ready orders with no course. */
async function pretChezSera(orderId: string): Promise<Json | undefined> {
  const r = await opsSera('/ops/a-preparer');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json['attente'] as Json[]).find((l) => l['orderId'] === orderId);
}
/** SÉRA'S BOOK: the rider's own session read. */
async function moi(codeRider: string): Promise<Json> {
  const r = await appel(logistics, `${SERA_BASE}/rider/moi`, codeRider);
  expect(r.status).toBe(200);
  const a = (r.json['rider'] as Json)['assignment'] as Json | null;
  expect(a, 'the rider has no course on his session').not.toBeNull();
  return a!;
}
const etat = (a: Json, orderId: string): unknown =>
  ((a['colis'] as { articles: Json[] } | null)?.articles ?? []).find((x) => x['orderId'] === orderId)?.['etat'];
const ledger = (orderId: string) => custodyOps(`/ledger?orderId=${orderId}`);
/** What Séra answered each of his return checks on this order, as it crossed back to the offer Worker. */
const reponsesRetour = (orderId: string): unknown[] =>
  versSera.filter((d) => d.path === '/intake/retour/verify' && d.body['orderId'] === orderId).map((d) => d.reponse);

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

/** Shop+ at both doors: the paid order to the offer Worker, the funding fact to Séra, each naming the package it names. */
async function payee(orderId: string, pv: string, pourOffre?: Json, pourSera?: Json): Promise<void> {
  const confirme = await shopVersOffre('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: PORTE,
      paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
      ...(pourOffre !== undefined ? { package: pourOffre } : {}),
    },
  });
  expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
  const financee = await shopVersSera({ orderId, status: 'funded', paymentMode: PORTE, asOf: T0, ...(pourSera !== undefined ? { package: pourSera } : {}) });
  expect(financee.status, JSON.stringify(financee.json)).toBe(200);
  expect(financee.json).toMatchObject({ ok: true, applied: true });
}

/** His road to ready for these orders, under ONE challenge (one code per parcel), the offer book asked after each act. */
async function pretsParLui(svc: FournisseurServicePort, orderIds: readonly string[], pvs: Record<string, string>): Promise<void> {
  for (const o of orderIds) {
    expect(await svc.accept(code, o)).toEqual({ ok: true });
    expect((await marques(o))['acceptedAt'], `the offer book has no acceptance for ${o}`).toEqual(expect.any(String));
  }
  const ch = await svc.challenge(code, orderIds[0]!);
  expect(ch.ok, JSON.stringify(ch)).toBe(true);
  if (!ch.ok) throw new Error('no challenge');
  for (const o of orderIds) {
    const pret = await svc.ready(code, {
      orderId: o, photoRef: PHOTO_REF, readinessChallenge: ch.challenge,
      qty: 1, variant: pvs[o]!, availableConfirmed: true, at: new Date().toISOString(),
    });
    const readyAt = (await marques(o))['readyAt'];
    expect(readyAt, `the offer book does not hold ${o} as ready`).toEqual(expect.any(String));
    expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready', confirmedAt: readyAt });
  }
}

/** Séra lists a package as ONE line, under its first article, once every article is paid and ready. */
const admisChezSera = (premier: string): Promise<Json | undefined> =>
  patienter(() => pretChezSera(premier), (l) => l !== undefined, `Séra never listed ${premier} as ready`);

/**
 * Séra's founder composes ONE course carrying these articles and gives it to a
 * rider; he types the rider's pickup code on the first article's card; the
 * rider checks and seals every article at the stall and records his proof at
 * the door. Each act at its own real door.
 */
async function colisALaPorte(svc: FournisseurServicePort, ids: readonly string[], riderId: string, prefix: string): Promise<{ codeRider: string; codeScelleRetour: string }> {
  const tache = await opsSera('/ops/task', {
    command_id: `${prefix}-t`, orderId: ids[0], location: LOC, window: WIN,
    articles: ids.map((orderId, i) => ({ orderId, libelle: i === 0 ? 'Le pagne' : 'Les sandales' })),
  });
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
  for (const o of ids) await patienter(async () => (await ledger(o)).status, (s) => s === 200, `custody never opened the file of ${o}`);

  const dit = (await moi(codeRider))['codeRamassage'] as string;
  expect(dit).toMatch(CODE_SHAPE);
  expect(await svc.verifierRamassage(code, ids[0]!, dit)).toEqual({ ok: true, verdict: 'confirme' });
  const a = await patienter(() => moi(codeRider), (x) => typeof x['codeVerification'] === 'string', 'his confirmation never released the stall check');
  for (const o of ids) {
    const v = await riderCustody('/rider/verification', codeRider, {
      orderId: o, command_id: `${prefix}-v-${o}`, presentedPickupCode: a['codeVerification'], checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: `ev-${o}`,
    });
    expect(v.json, JSON.stringify(v.json)).toMatchObject({ ok: true, kind: 'accepted' });
    const b = await riderCustody('/rider/custody/begin', codeRider, { orderId: o, command_id: `${prefix}-b-${o}`, custodySealId: a['codeScelle'], sealPhotoRefs: [] });
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    const chain = b.json['chain'] as Json;
    const arme = await appel(custody, 'http://custody/produce-shop/secrets/arm', SHOP_ARM, { orderId: o, command_id: `${prefix}-arm-${o}`, kind: 'buyer_drop_code', secret: `DROP-${o}` });
    expect(arme.status, JSON.stringify(arme.json)).toBe(200);
    // On the road, then at her door: every door act comes after the arrival.
    for (const etape of ['depart', 'arrive'] as const) expect((await riderCustody(`/rider/transit/${etape}`, codeRider, { orderId: o, command_id: `${prefix}-${etape}-${o}` })).status).toBe(200);
    const preuve = await riderCustody('/rider/delivery/evidence', codeRider, {
      orderId: o, command_id: `${prefix}-e-${o}`,
      bundle: { taskId: chain['task_id'], packageId: chain['package_id'], custodySealId: a['codeScelle'], artifacts: [], capturedAt: T0 },
    });
    expect(preuve.status, JSON.stringify(preuve.json)).toBe(200);
    expect((await ledger(o)).json['currentCustodian'], o).toBe(`courier:${riderId}`);
  }
  return { codeRider, codeScelleRetour: a['codeScelleRetour'] as string };
}

/** The buyer cannot pay for this article at her door; the window runs out; the rider opens its return. */
async function refuseeALaPorte(orderId: string, codeRider: string, codeScelleRetour: string, prefix: string): Promise<void> {
  // Séra takes a money reason at a pay-at-door order only after her accord at the door, as the rider's phone sends it.
  const accord = await riderCustody('/rider/door/inspection', codeRider, {
    orderId, command_id: `${prefix}-insp-${orderId}`, inspectionCategory: 'uncategorised_conservative',
    packageOpened: false, manufacturerSealOpened: false, custodySealIntact: true, buyerAccepts: true,
    startedAt: T0, completedAt: T0, evidenceBundleId: `${prefix}-door-${orderId}`,
  });
  expect(accord.status, JSON.stringify(accord.json)).toBe(200);
  const refus = await riderCustody('/rider/door/refusal', codeRider, { orderId, command_id: `${prefix}-ref-${orderId}`, reasonCode: 'insufficient_balance' });
  expect(refus.json, JSON.stringify(refus.json)).toMatchObject({ ok: true, kind: 'window_opened' });
  const expire = await expirerALaPorte(custody, { orderId, command_id: `${prefix}-exp-${orderId}`, at: new Date(Date.now() + 16 * 60_000).toISOString() });
  expect(expire.json['outcome'], JSON.stringify(expire.json)).toMatchObject({ family: 'return', faultClass: 'buyer' });
  const ouvert = await riderCustody('/rider/return/open', codeRider, { orderId, command_id: `${prefix}-ret-${orderId}`, returnSealId: codeScelleRetour, at: T0_PLUS_16 });
  expect(ouvert.json, JSON.stringify(ouvert.json)).toMatchObject({ ok: true, kind: 'return_opened' });
}

/** Shop+'s relay: custody's own refusal for this order, posted as it came to the offer Worker. */
async function relaye(orderId: string): Promise<Json> {
  const evenement = await patienter(
    async () => versShop.find((e) => (e['payload'] as Json | undefined)?.['order_id'] === orderId),
    (e) => e !== undefined,
    `custody never sent the refusal of ${orderId}`,
  );
  const r = await shopVersOffre('/fulfillment/delivery-refused', evenement);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json;
}

/** The unit comes back through the offer book's own ladder (its alarm): the journal is asked until it says so. */
const attendreRendu = (offerId: string, orderId: string): Promise<Row[]> =>
  patienter(() => rendus(offerId, orderId), (r) => r.length > 0, `${orderId} never went back on sale`);

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('his return confirmation marks only the articles Séra names, from his own app through the real offer Worker to the real Séra')),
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
          // Shop+ is played by the test: what custody sends is recorded, and the door answers as an outage, never kinder.
          SHOP_PROGRESS: (async (request: Request) => {
            const corps = (await request.json().catch(() => null)) as Json | null;
            if (corps !== null && corps['name'] === 'delivery.refused.v1') versShop.push(corps);
            return Response.json({ ok: false, reason: 'unavailable' }, { status: 503 });
          }) as never,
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
        // The network between the Workers: handed to Séra as sent; Séra's answer read on a copy.
        outboundService: async (request: Request) => {
          const u = new URL(request.url);
          if (u.origin !== SERA_BASE) throw new TypeError(`no route to ${u.host}`);
          const texte = await request.text();
          let body: Json = {};
          try { body = JSON.parse(texte) as Json; } catch { /* recorded empty, sent as is */ }
          const headers: Record<string, string> = {};
          request.headers.forEach((v, k) => { headers[k] = v; });
          const res = await logistics.dispatchFetch(request.url, { method: request.method, headers, body: texte });
          versSera.push({ path: u.pathname, body, reponse: await res.clone().json().catch(() => null) });
          return res;
        },
      }) as Mf & AvecObjets;
      vivants.push(offre, logistics, custody);

      // ONLY his app's calls are routed, each to the real offer Worker.
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (!u.startsWith(OFFER_BASE)) throw new TypeError('Failed to fetch');
        return offre.dispatchFetch(u, init as never);
      }) as unknown as typeof globalThis.fetch;
      process.env['EXPO_PUBLIC_OFFER_BASE'] = OFFER_BASE;

      const admis = await admettre(offre, OFFER_BASE, OPS, 'Awa Ouédraogo');
      expect(admis.supplierId).toBe(SUPPLIER);
      code = admis.code;
      expect(code.length).toBeGreaterThan(0);
      for (const [pv, offerId, name, n] of [[PV_A, OFFRE_A, 'Pagne wax', '1'], [PV_B, OFFRE_B, 'Sandales cuir', '2']] as const) {
        const seeded = await fondateur('/offers', {
          commandId: `seed-nomme-${n}`,
          offerId,
          product: {
            id: pv, supplierId: SUPPLIER, version: 1, name,
            productCode: `FASO-N${n}`, facts: {}, category: 'fashion_bags_fabrics',
            zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
          },
          draft: {
            productVersionId: pv, basePrice: 8_000, resellerCommission: 800,
            eligibleVariants: [], zones: [],
            effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
          },
          available: 10,
          asOf: T0,
        });
        expect(seeded.status, JSON.stringify(seeded.json)).toBe(200);
      }
    }, 60_000);

    afterAll(async () => {
      globalThis.fetch = previous;
      delete process.env['EXPO_PUBLIC_OFFER_BASE'];
      await Promise.all(vivants.map((m) => m.dispose().catch(() => undefined)));
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    }, 30_000);

    it('R1 — a package of two: the buyer refuses the pagne, his confirmation marks it returned and puts it back on sale while the sandals stay as they were; the sandals, refused later, are marked only by his next confirmation', async () => {
      const A = 'ord-nomme-r1-pagne';
      const B = 'ord-nomme-r1-sandales';
      const RIDER = 'rider-nomme-r1';
      const colis = { packageId: 'col-nomme-r1', orderIds: [A, B] };
      await payee(A, PV_A, colis, colis);
      await payee(B, PV_B, colis, colis);
      const svc = port();
      await pretsParLui(svc, [A, B], { [A]: PV_A, [B]: PV_B });
      await admisChezSera(A);
      const { codeRider, codeScelleRetour } = await colisALaPorte(svc, [A, B], RIDER, 'r1');
      for (const o of [A, B]) expect((await marques(o))['handedOverAt'], `${o} left his hands`).toEqual(expect.any(String));

      // The pagne: refused at the door, on its way back; Shop+ relays the refusal.
      await refuseeALaPorte(A, codeRider, codeScelleRetour, 'r1');
      const enRetour = await patienter(() => moi(codeRider), (x) => typeof x['codeRetour'] === 'string', 'Séra never put a return code on the rider session');
      const codeRetour = enRetour['codeRetour'] as string;
      expect(codeRetour).toMatch(CODE_SHAPE);
      expect(etat(enRetour, B), 'the sandals are still on their way to the buyer').toBe('en_cours');
      expect(await relaye(A), 'the pagne goes back on sale when it is back in his hands').toEqual({ ok: true, status: 'restock_on_return' });
      expect(await rendus(OFFRE_A, A)).toEqual([]);
      const sandalesAvant = await ligne(B);

      // HIS first confirmation, on the pagne's card.
      const premiere = await svc.verifierRetour(code, A, codeRetour);
      expect(reponsesRetour(A), 'Séra named the bag as it stood: the pagne alone').toEqual([{ ok: true, verdict: 'confirme', orderIds: [A] }]);
      const returnedA = (await marques(A))['returnedAt'];
      expect(returnedA, 'the offer book has no return for the pagne').toEqual(expect.any(String));
      expect(await attendreRendu(OFFRE_A, A), 'the pagne went back on sale once').toHaveLength(1);
      expect(await ligne(B), 'the sandals Séra did not name: nothing written on their row').toEqual(sandalesAvant);
      expect(await rendus(OFFRE_B, B)).toEqual([]);
      expect(premiere).toEqual({ ok: true, verdict: 'confirme' });

      // The pagne crosses on the two keys, as Séra's own seam does it.
      const cles = await patienter(() => moi(codeRider), (x) => typeof x['codeRetourFournisseur'] === 'string', 'Séra never released his key');
      const rendu = await patienter(
        async () => await riderCustody('/rider/return/handover', codeRider, { orderId: A, command_id: `r1-ho-${Date.now()}`, sellerKey: cles['codeRetourFournisseur'], riderKey: codeRetour, at: T0_PLUS_16 }),
        (h) => h.status === 200,
        'custody never took the two keys for the pagne',
      );
      expect(rendu.json).toMatchObject({ ok: true, kind: 'returned_to_supplier' });
      expect((await ledger(A)).json['currentCustodian']).toBe(`seller:${SUPPLIER}`);

      // The sandals: refused later, after his first confirmation; Séra waits for his next one.
      await refuseeALaPorte(B, codeRider, codeScelleRetour, 'r1');
      const attente = await patienter(
        () => moi(codeRider),
        (x) => etat(x, B) === 'en_retour' && x['retourConfirmeAt'] === null,
        'the sandals never joined the return bag',
      );
      expect(attente).toMatchObject({ codeRetour, retourConfirmeAt: null, codeRetourFournisseur: null });
      expect(await relaye(B)).toEqual({ ok: true, status: 'restock_on_return' });
      expect((await marques(B))['returnedAt'], 'a refusal at the door is not a return').toBeUndefined();
      expect(await rendus(OFFRE_B, B)).toEqual([]);

      // HIS second confirmation, on the sandals' card: Séra names the bag again, the pagne included.
      const seconde = await svc.verifierRetour(code, B, codeRetour);
      expect(reponsesRetour(B), 'Séra named the whole bag: the pagne already home, and the sandals').toEqual([{ ok: true, verdict: 'confirme', orderIds: [A, B] }]);
      expect((await marques(B))['returnedAt'], 'the offer book has no return for the sandals').toEqual(expect.any(String));
      expect(await attendreRendu(OFFRE_B, B), 'the sandals went back on sale once').toHaveLength(1);
      expect((await marques(A))['returnedAt'], 'the pagne keeps its first return').toBe(returnedA);
      expect(await rendus(OFFRE_A, A), 'and goes back on sale only once').toHaveLength(1);
      expect(seconde).toEqual({ ok: true, verdict: 'confirme' });
    }, 240_000);

    it('R2 — an order Séra names that is not an article of his package is never written: his confirmation marks his own article and leaves the other row exactly as it was', async () => {
      const A = 'ord-nomme-r2-pagne';
      const X = 'ord-nomme-r2-autre';
      const RIDER = 'rider-nomme-r2';
      // His book holds two lone orders; Séra's funding names them as one package.
      const auxYeuxDeSera = { packageId: 'col-nomme-r2', orderIds: [A, X] };
      await payee(A, PV_A, undefined, auxYeuxDeSera);
      await payee(X, PV_B, undefined, auxYeuxDeSera);
      const svc = port();
      await pretsParLui(svc, [A], { [A]: PV_A });
      await pretsParLui(svc, [X], { [X]: PV_B });
      await admisChezSera(A);
      const { codeRider, codeScelleRetour } = await colisALaPorte(svc, [A, X], RIDER, 'r2');

      // Both refused at the door before any confirmation: one bag holding both.
      await refuseeALaPorte(A, codeRider, codeScelleRetour, 'r2');
      await refuseeALaPorte(X, codeRider, codeScelleRetour, 'r2');
      const enRetour = await patienter(
        () => moi(codeRider),
        (x) => typeof x['codeRetour'] === 'string' && etat(x, A) === 'en_retour' && etat(x, X) === 'en_retour',
        'the return bag never held both',
      );
      const codeRetour = enRetour['codeRetour'] as string;
      for (const o of [A, X]) expect(await relaye(o)).toEqual({ ok: true, status: 'restock_on_return' });
      const autreAvant = await ligne(X);

      const r = await svc.verifierRetour(code, A, codeRetour);
      expect(reponsesRetour(A), 'Séra named both orders of its bag').toEqual([{ ok: true, verdict: 'confirme', orderIds: [A, X] }]);
      expect((await marques(A))['returnedAt'], 'the offer book has no return for his article').toEqual(expect.any(String));
      expect(await attendreRendu(OFFRE_A, A), 'his article went back on sale once').toHaveLength(1);
      expect(await ligne(X), 'the order outside his package: nothing written on its row').toEqual(autreAvant);
      expect(await rendus(OFFRE_B, X), 'and nothing put back on sale for it').toEqual([]);
      expect(r).toEqual({ ok: true, verdict: 'confirme' });
    }, 240_000);
  },
);
