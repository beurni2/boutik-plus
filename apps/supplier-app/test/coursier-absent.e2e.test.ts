import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { act } from 'react-test-renderer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCommandesReel } from '../src/commandes/screen';
import { resolveCoursiersService } from '../src/coursiers/service';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { resolveFournisseurService, type FournisseurServicePort } from '../src/fournisseur/service';
import { etapeOf } from '../src/fournisseur/view';
import { resolveOperationsService } from '../src/operations/service';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';
import { admettre } from './admettre';
import { mountEcran, storage, type Screen } from './rendu';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * THE SEAM: « Le coursier ne revient pas », from the founder's console through
 * the real offer Worker and Séra's real logistics and custody.
 *
 * COURSE-REPRISE-1 — and every other way a paid course leaves its rider after
 * the supplier confirmed his code: the rider checked the parcel before the
 * founder tapped « Retirer »; the founder takes the course back with
 * « Reprendre »; the course was taken back at Séra from elsewhere and the
 * order still reads « En route ». Each ends the same: his book lets go of the
 * handover, the supplier's card is « prête », and the next rider's code finds
 * its box.
 *
 * The first rider's code is confirmed at the stall, he checks the parcel, and
 * he never comes back. « Reprendre » is refused (the check spent the order's
 * only pickup code). The founder's two acts, through the console's OWN ports:
 * Séra's door annuls the check and takes the course back; then his order
 * book clears the handover the supplier's confirmed code wrote. The supplier's
 * card is « prête » again; the second rider's code is confirmed at the stall
 * through the supplier's own port; the first rider's code no longer is; the
 * second rider checks and seals, and custody's ledger names him.
 *
 * WHAT RUNS: the console's ports (resolveCoursiersService, resolveOperationsService)
 * and the supplier's port (resolveFournisseurService), each resolved from the
 * app's own env. Only globalThis.fetch is replaced, and only to route each
 * call to the Worker its base names. The offer Worker's own calls to Séra go
 * through its outboundService to Séra logistics, unchanged. No Worker and no
 * app code is stubbed.
 *
 * After every act the BOOKS are asked: the offer book's founder list, the
 * supplier's own list, Séra's board and its list of orders waiting for a
 * course, the riders' sessions, custody's ledger.
 *
 * STATED STAND-INS, for Shop+ only, not the seam under test: the offer
 * Worker's Shop+ progress binding is left unbound; custody's Shop+ progress
 * door answers 503 to every call. Neither ever answers kinder than an outage.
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

const OPS = 'test-seam-ops-secret-absent-kkkk';
const INTAKE = 'test-seam-fulfillment-write-absent';
const SERA_OPS = 'test-seam-sera-ops-absent';
const SERA_INTAKE = 'test-seam-sera-intake-absent';
const VERIFY = 'test-seam-sera-verify-absent';
const CUSTODY_OPS = 'test-seam-custody-ops-absent';
const PRODUCE = 'test-seam-sera-produce-absent';
const SHOP_ARM = 'test-seam-shop-arm-absent';
const LIVREE = 'test-seam-sera-livree-absent';
const SHOP_PROGRESS = 'test-seam-shop-progress-absent';
const SERA_BASE = 'http://sera.test';
const OFFER_BASE = 'http://offer';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-absent-1';
const T0 = '2026-12-06T08:00:00.000Z';
const LOC = { zone: 'Zogona, Ouagadougou', landmark: 'Pres du marche', directions: '', maskedRelay: '' };
const WIN = { start: T0, end: '2026-12-06T16:00:00.000Z' };
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };
const PHOTO_REF = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };
const PREPAY = 'FULL_PREPAY';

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

const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `absent-seam-${tag}-`));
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
const opsSera = (path: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, SERA_OPS, body);
const rider = (path: string, codeRider: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, codeRider, body ?? {});
const riderCustody = (path: string, codeRider: string, body: unknown) => appel(custody, `http://custody${path}`, codeRider, body);
const ledger = (orderId: string) => appel(custody, `http://custody/ops/ledger?orderId=${orderId}`, CUSTODY_OPS);

async function patienter<T>(lire: () => Promise<T>, fini: (v: T) => boolean, pourquoi: string): Promise<T> {
  let v = await lire();
  for (let i = 0; i < 120 && !fini(v); i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    v = await lire();
  }
  if (!fini(v)) throw new Error(`${pourquoi}. Last read: ${JSON.stringify(v)}`);
  return v;
}

/** THE OFFER BOOK: the founder's own list, read with his key. */
async function marques(orderId: string): Promise<Json> {
  const r = await fondateur('/fulfillment/orders');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const l = (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
  expect(l, `${orderId} is not in the offer book`).toBeDefined();
  return (l!['fulfillment'] as Json | undefined) ?? {};
}
/** HIS CARD: the stage his own page shows, from his own list read through his port. */
async function saCarte(svc: FournisseurServicePort, orderId: string): Promise<string> {
  const r = await svc.listMine(code);
  if (!r.ok) throw new Error(`his list did not answer: ${r.reason}`);
  const row = r.orders.find((o) => o.orderId === orderId);
  expect(row, `${orderId} is not on his list`).toBeDefined();
  return etapeOf(row!);
}
/** SÉRA'S BOOK: the rider's own session, what Séra released to his phone. */
async function moi(codeRider: string): Promise<Json> {
  const r = await appel(logistics, `${SERA_BASE}/rider/moi`, codeRider);
  expect(r.status).toBe(200);
  const a = (r.json['rider'] as Json)['assignment'] as Json | null;
  expect(a, 'the rider has no course on his session').not.toBeNull();
  return a!;
}
/** SÉRA'S BOOK: the paid and ready orders waiting for a course. */
async function enAttenteChezSera(orderId: string): Promise<boolean> {
  const r = await opsSera('/ops/a-preparer');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json['attente'] as Json[]).some((l) => l['orderId'] === orderId);
}

/** A rider on Séra's roster, certified, with his code, on shift. */
async function coursier(riderId: string, prefix: string): Promise<string> {
  expect((await opsSera('/ops/riders', { riderId, displayName: riderId, phoneAlias: prefix })).status).toBe(200);
  expect((await opsSera('/ops/riders/certify', { riderId, certified: true })).status).toBe(200);
  const codeRider = (await opsSera('/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect(codeRider).toEqual(expect.any(String));
  expect((await rider('/rider/ack-privacy', codeRider)).status).toBe(200);
  expect((await rider('/rider/shift/start', codeRider)).status).toBe(200);
  return codeRider;
}

/** Séra's founder composes a course for the order and gives it; the rider accepts on his session. */
async function course(orderId: string, riderId: string, codeRider: string, prefix: string): Promise<string> {
  const tache = await opsSera('/ops/task', { command_id: `${prefix}-t`, orderId, location: LOC, window: WIN });
  expect(tache.json, JSON.stringify(tache.json)).toMatchObject({ ok: true, admitted: true });
  const donne = await opsSera('/ops/assign', { command_id: `${prefix}-a`, taskId: tache.json['taskId'], riderId });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const assignmentId = (donne.json['assignment'] as Json)['assignmentId'] as string;
  expect((await rider('/rider/assignment/ack', codeRider, { assignmentId })).status).toBe(200);
  return assignmentId;
}

/** After the supplier confirmed his code: the stall check and the seal reach the rider's session. */
async function codesDe(codeRider: string): Promise<{ pickup: string; scelle: string }> {
  const a = await patienter(
    () => moi(codeRider),
    (x) => typeof x['codeVerification'] === 'string' && typeof x['codeScelle'] === 'string',
    'the custody codes never reached the rider',
  );
  return { pickup: a['codeVerification'] as string, scelle: a['codeScelle'] as string };
}

/** The desk's words, as the catalog has them. */
const VERIFIE = 'Le coursier a déjà vérifié le colis : la course continue avec lui.';
const BOUTON = 'Le coursier ne revient pas';
const ECHEC = "Ça n'a pas marché. Réessayez.";
const FAIT = "C'est fait : sa vérification est annulée. La course revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.";
const RESTE = "Il reste une étape : noter dans votre carnet que le colis n'est pas parti.";
const SANS = "Séra n'a plus de coursier pour cette commande.";
const reprise = (orderId: string): string =>
  `Course reprise : ${orderId}. Elle revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.`;

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 400 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

const verifier = (orderId: string, codeRider: string, pickup: string, prefix: string) =>
  riderCustody('/rider/verification', codeRider, {
    orderId, command_id: `${prefix}-v`, presentedPickupCode: pickup, checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: `ev-${prefix}`,
  });

/** A paid order on its road to « prêt »: Shop+ at both doors, the supplier through his own port, Séra listing it as waiting. */
async function jusquaPret(svc: FournisseurServicePort, orderId: string): Promise<void> {
  const confirme = await appel(offre, `${OFFER_BASE}/fulfillment/order-confirmed`, INTAKE, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: PREPAY, paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000 },
  });
  expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
  expect((await appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, { orderId, status: 'funded', paymentMode: PREPAY, asOf: T0 })).json).toMatchObject({ ok: true });
  expect(await svc.accept(code, orderId)).toEqual({ ok: true });
  const ch = await svc.challenge(code, orderId);
  if (!ch.ok) throw new Error(JSON.stringify(ch));
  const pret = await svc.ready(code, { orderId, photoRef: PHOTO_REF, readinessChallenge: ch.challenge, qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString() });
  expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready' });
  await patienter(() => enAttenteChezSera(orderId), (v) => v, `Séra never listed ${orderId} as ready`);
}

/** A rider with this order's course whose code the supplier just confirmed: the book holds the handover. Gives his code back. */
async function remisA(svc: FournisseurServicePort, orderId: string, riderId: string, codeRider: string, prefix: string): Promise<{ assignmentId: string; dit: string }> {
  const assignmentId = await course(orderId, riderId, codeRider, prefix);
  const dit = (await moi(codeRider))['codeRamassage'] as string;
  expect(await svc.verifierRamassage(code, orderId, dit)).toEqual({ ok: true, verdict: 'confirme' });
  expect((await marques(orderId))['handedOverAt'], 'his book holds the handover').toEqual(expect.any(String));
  expect(await saCarte(svc, orderId)).toBe('en_route');
  await patienter(async () => (await ledger(orderId)).status, (s) => s === 200, `custody never opened the file of ${orderId}`);
  return { assignmentId, dit };
}

/** After the course left its rider: his book let go, the supplier's card is « prête », and only the next rider's code is confirmed. */
async function prochainCoursier(svc: FournisseurServicePort, orderId: string, ancien: string, riderId: string, prefix: string): Promise<void> {
  expect((await marques(orderId))['handedOverAt'], 'the offer ledger let go of the handover').toBeUndefined();
  expect(await saCarte(svc, orderId), 'his card leaves « En route »: the code box is back').toBe('prete');
  expect(await enAttenteChezSera(orderId), 'the order waits for a course at Séra').toBe(true);
  const codeRider = await coursier(riderId, prefix);
  await course(orderId, riderId, codeRider, prefix);
  const dit = (await moi(codeRider))['codeRamassage'] as string;
  expect(await svc.verifierRamassage(code, orderId, ancien), 'the first rider\'s code').toEqual({ ok: true, verdict: 'non_confirme' });
  expect(await svc.verifierRamassage(code, orderId, dit), 'the next rider\'s code').toEqual({ ok: true, verdict: 'confirme' });
  expect((await marques(orderId))['handedOverAt'], 'handed over to the next rider').toEqual(expect.any(String));
}

/** The riders desk on the page of this course: his own taps, the « Courses » tab then the row. */
async function bureauSur(orderId: string): Promise<Screen> {
  const bureau = await mountEcran(createElement(SZoneCoursiers));
  await attendre(bureau, () => bureau.canPress('Courses'), 'the desk opened');
  await bureau.press('Courses');
  await attendre(bureau, () => bureau.canPress(orderId), 'the desk read the board');
  await bureau.press(orderId);
  await attendre(bureau, () => bureau.canPress('Retirer cette course'), 'the course has its own page');
  return bureau;
}

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('« Le coursier ne revient pas », from the founder\'s console through the real offer Worker to the real Séra')),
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
        // The network between the two Workers: handed to Séra as sent.
        outboundService: async (request: Request) => {
          const u = new URL(request.url);
          if (u.origin !== SERA_BASE) throw new TypeError(`no route to ${u.host}`);
          const headers: Record<string, string> = {};
          request.headers.forEach((v, k) => { headers[k] = v; });
          return logistics.dispatchFetch(request.url, { method: request.method, headers, body: await request.text() });
        },
      }) as Mf;
      vivants.push(offre, logistics, custody);

      // The apps' calls, each to the Worker its base names; nothing else answers.
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.startsWith(OFFER_BASE)) return offre.dispatchFetch(u, init as never);
        if (u.startsWith(SERA_BASE)) return logistics.dispatchFetch(u, init as never);
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof globalThis.fetch;
      process.env['EXPO_PUBLIC_OFFER_BASE'] = OFFER_BASE;
      process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;

      const admis = await admettre(offre, OFFER_BASE, OPS, 'Awa Ouédraogo');
      expect(admis.supplierId).toBe(SUPPLIER);
      code = admis.code;
      // LIEU-BOUTIQUE-1 — her shop's place, so his course leaves with it.
      const lieu = await fondateur('/fulfillment/supplier-lieu', {
        supplierId: SUPPLIER, lieu: { zone: 'Gounghin', landmark: 'Portail bleu', directions: '', maskedRelay: '' },
      });
      expect(lieu.status, JSON.stringify(lieu.json)).toBe(200);
      const seeded = await fondateur('/offers', {
        commandId: 'seed-absent-1',
        offerId: 'offer-absent-1',
        product: {
          id: PV, supplierId: SUPPLIER, version: 1, name: 'Bazin brode',
          productCode: 'FASO-AB1', facts: {}, category: 'fashion_bags_fabrics',
          zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
          eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
        },
        available: 9,
        asOf: T0,
      });
      expect(seeded.status, JSON.stringify(seeded.json)).toBe(200);
    }, 60_000);

    afterAll(async () => {
      globalThis.fetch = previous;
      delete process.env['EXPO_PUBLIC_OFFER_BASE'];
      delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
      await Promise.all(vivants.map((m) => m.dispose().catch(() => undefined)));
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    }, 30_000);

    // First in the file: the desk names its controls by label, and this course must be the only one on Séra's board.
    it('on the riders desk: Séra says yes and his book\'s answer is lost on the way; he leaves the desk and comes back; the order waits there, « Réessayer » asks his book alone, the offer ledger lets go of the handover and the supplier\'s card is « prête » again', async () => {
      const O = 'ord-absent-attente-1';
      const X = 'rider-attente-x';
      const svc = resolveFournisseurService();
      expect(svc, 'the supplier port did not resolve on a wired build').not.toBeNull();
      if (svc === null) return;

      const confirme = await appel(offre, `${OFFER_BASE}/fulfillment/order-confirmed`, INTAKE, {
        name: 'order.confirmed.v1',
        envelope: { command_id: `ord-confirm-${O}`, correlation_id: `corr-${O}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
        payload: { orderId: O, productVersionId: PV, offerVersion: 'ov-1', paymentMode: PREPAY, paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000 },
      });
      expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
      expect((await appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, { orderId: O, status: 'funded', paymentMode: PREPAY, asOf: T0 })).json).toMatchObject({ ok: true });
      expect(await svc.accept(code, O)).toEqual({ ok: true });
      const ch = await svc.challenge(code, O);
      if (!ch.ok) throw new Error(JSON.stringify(ch));
      const pret = await svc.ready(code, { orderId: O, photoRef: PHOTO_REF, readinessChallenge: ch.challenge, qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString() });
      expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready' });
      await patienter(() => enAttenteChezSera(O), (v) => v, `Séra never listed ${O} as ready`);

      // The rider: his code confirmed at the stall.
      const codeX = await coursier(X, 'tx');
      await course(O, X, codeX, 'tx');
      const ditX = (await moi(codeX))['codeRamassage'] as string;
      expect(await svc.verifierRamassage(code, O, ditX)).toEqual({ ok: true, verdict: 'confirme' });
      await patienter(async () => (await ledger(O)).status, (s) => s === 200, `custody never opened the file of ${O}`);

      // The founder's console: his two keys on this device; every call is counted, and the book's first answer is lost.
      storage({ 'boutik.coursiers.cle': SERA_OPS, 'boutik.operateur.cle': OPS });
      const routage = globalThis.fetch;
      const fils: string[] = [];
      let perdre = 1;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        fils.push(new URL(u).pathname);
        if (u === `${OFFER_BASE}/fulfillment/order/coursier-absent` && perdre > 0) {
          perdre -= 1;
          throw new TypeError('Network request failed');
        }
        return routage(url, init);
      }) as typeof globalThis.fetch;
      const seraAbsent = () => fils.filter((p) => p === '/ops/course/coursier-absent').length;
      try {
        const bureau = await mountEcran(createElement(SZoneCoursiers));
        // Phase 3b: the founder's own taps — the « Courses » tab, then the course's row.
        await attendre(bureau, () => bureau.canPress('Courses'), 'the desk opened');
        await bureau.press('Courses');
        await attendre(bureau, () => bureau.canPress(O), 'the desk read the board');
        await bureau.press(O);
        await attendre(bureau, () => bureau.canPress('Retirer cette course'), 'the course has its own page');
        await bureau.press('Retirer cette course');
        await bureau.press('Oui, retirer');
        await attendre(bureau, () => bureau.canPress('Reprendre'), 'Séra kept the paid course and the desk offered « Reprendre »');
        // Meanwhile the rider checks the parcel at the stall, and never seals it.
        const x = await codesDe(codeX);
        expect((await verifier(O, codeX, x.pickup, 'tx')).json, 'his check at the stall').toMatchObject({ ok: true, kind: 'accepted' });
        expect(await saCarte(svc, O), 'his card: the parcel left his hands').toBe('en_route');
        await bureau.press('Reprendre');
        await bureau.press('Non, reprendre la course');
        await attendre(bureau, () => bureau.shows(VERIFIE) && bureau.canPress(BOUTON), 'Séra refused the take-back by the stall check');
        await bureau.press(BOUTON);
        await bureau.press(BOUTON);
        await attendre(bureau, () => bureau.shows(ECHEC), 'the lost answer was said');
        expect(perdre, 'the book\'s answer was lost on the way').toBe(0);
        expect(seraAbsent()).toBe(1);
        expect(await enAttenteChezSera(O), 'Séra took the course back').toBe(true);
        expect((await marques(O))['handedOverAt'], 'his book still holds the handover').toEqual(expect.any(String));
        expect(await saCarte(svc, O)).toBe('en_route');
        bureau.unmount();

        const retour = await mountEcran(createElement(SZoneCoursiers));
        await attendre(retour, () => retour.canPress('Courses'), 'the desk opened');
        await retour.press('Courses');
        await attendre(retour, () => retour.shows('Aucune course sur le tableau.'), 'the desk read the board again: Séra took the course back, its row is gone');
        await attendre(retour, () => retour.canPress('Réessayer'), 'the order waiting for his book was offered again');
        expect(retour.shows(RESTE), 'what is left to do is named').toBe(true);
        expect(retour.canPress(BOUTON), 'the act is never offered again').toBe(false);
        expect(retour.shows(ECHEC)).toBe(true);
        await retour.press('Réessayer');
        await attendre(retour, () => retour.shows(reprise(O)), 'his book answered');
        expect(seraAbsent(), 'Séra is never asked again').toBe(1);
        expect((await marques(O))['handedOverAt'], 'the offer ledger let go of the handover').toBeUndefined();
        expect(await saCarte(svc, O), 'his card leaves « En route »: the code box is back').toBe('prete');
        retour.unmount();

        const encore = await mountEcran(createElement(SZoneCoursiers));
        await attendre(encore, () => encore.canPress('Courses'), 'the desk opened');
        await encore.press('Courses');
        await attendre(encore, () => encore.shows('Aucune course sur le tableau.'), 'the desk read the board');
        expect(encore.shows(ECHEC), 'nothing waits any more').toBe(false);
        expect(encore.shows(RESTE)).toBe(false);
        encore.unmount();
      } finally {
        globalThis.fetch = routage;
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }, 180_000);

    it('COURSE-REPRISE-1 — the rider checked the parcel before the founder tapped « Retirer »: Séra names it at once, the page offers « Le coursier ne revient pas », his book lets go, and the next rider\'s code finds its box', async () => {
      const O = 'ord-reprise-verifie-1';
      const svc = resolveFournisseurService();
      if (svc === null) throw new Error('the supplier port did not resolve on a wired build');
      await jusquaPret(svc, O);
      const codeX = await coursier('rider-verifie-x', 'vx');
      const x = await remisA(svc, O, 'rider-verifie-x', codeX, 'vx');
      const codes = await codesDe(codeX);
      expect((await verifier(O, codeX, codes.pickup, 'vx')).json, 'his check at the stall').toMatchObject({ ok: true, kind: 'accepted' });

      storage({ 'boutik.coursiers.cle': SERA_OPS, 'boutik.operateur.cle': OPS });
      try {
        const bureau = await bureauSur(O);
        await bureau.press('Retirer cette course');
        await bureau.press('Oui, retirer');
        await attendre(bureau, () => bureau.shows(VERIFIE), 'Séra refused the retire by the stall check');
        expect(bureau.shows("Cette course n'a pas été retirée. Réessayez."), 'never a retry that cannot work').toBe(false);
        await bureau.press(BOUTON);
        await bureau.press(BOUTON);
        await attendre(bureau, () => bureau.shows(FAIT), 'Séra and his book both answered');
        await attendre(bureau, () => bureau.shows('Aucune course sur le tableau.'), 'the board was read again: the course is off it');
        bureau.unmount();
      } finally {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      await prochainCoursier(svc, O, x.dit, 'rider-verifie-y', 'vy');
    }, 180_000);

    it('COURSE-REPRISE-1 — the supplier confirmed the rider\'s code, the rider left before checking, and the founder takes the course back with « Reprendre »: Séra gives it back, his book lets go, and the next rider\'s code finds its box', async () => {
      const O = 'ord-reprise-code-1';
      const svc = resolveFournisseurService();
      if (svc === null) throw new Error('the supplier port did not resolve on a wired build');
      await jusquaPret(svc, O);
      const codeX = await coursier('rider-code-x', 'cx');
      const x = await remisA(svc, O, 'rider-code-x', codeX, 'cx');

      storage({ 'boutik.coursiers.cle': SERA_OPS, 'boutik.operateur.cle': OPS });
      try {
        const bureau = await bureauSur(O);
        await bureau.press('Retirer cette course');
        await bureau.press('Oui, retirer');
        await attendre(bureau, () => bureau.canPress('Reprendre'), 'Séra kept the paid course and the desk offered « Reprendre »');
        await bureau.press('Reprendre');
        await bureau.press('Non, reprendre la course');
        await attendre(bureau, () => bureau.shows(reprise(O)), 'Séra and his book both answered');
        await attendre(bureau, () => !bureau.canPress('Retirer cette course') && !bureau.canPress(O), 'the board was read again: the course has neither its page nor its row');
        bureau.unmount();
      } finally {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      await prochainCoursier(svc, O, x.dit, 'rider-code-y', 'cy');
    }, 180_000);

    it('COURSE-REPRISE-1 — the course was taken back at Séra from elsewhere: his « Commandes » still reads « En route », the order\'s page says Séra has no rider for it, and the act there puts it back in « Prêt à livrer »', async () => {
      const O = 'ord-reprise-ailleurs-1';
      const svc = resolveFournisseurService();
      if (svc === null) throw new Error('the supplier port did not resolve on a wired build');
      await jusquaPret(svc, O);
      const codeX = await coursier('rider-ailleurs-x', 'ex');
      const x = await remisA(svc, O, 'rider-ailleurs-x', codeX, 'ex');
      const pris = await opsSera('/ops/assignment/take-back', { command_id: 'ailleurs-1', assignmentId: x.assignmentId, custodyNotBegun: true });
      expect(pris.status, JSON.stringify(pris.json)).toBe(200);
      expect(await saCarte(svc, O), 'his book still holds the handover').toBe('en_route');

      storage({ 'boutik.coursiers.cle': SERA_OPS, 'boutik.operateur.cle': OPS });
      try {
        const commandes = await mountEcran(createElement(SCommandesReel));
        await attendre(commandes, () => commandes.canPress('Prêt à livrer'), 'his book was read');
        await commandes.press('En route', 0);
        await commandes.press(O);
        await attendre(commandes, () => commandes.shows(SANS) && commandes.canPress(BOUTON), 'the page says Séra has no rider for it');
        await commandes.press(BOUTON);
        await commandes.press(BOUTON);
        await attendre(commandes, () => commandes.shows(reprise(O)), 'Séra and his book both answered');
        await attendre(commandes, () => commandes.canPress('Créer la course'), 'the same page is « Prêt à livrer » and gives it to a rider');
        commandes.unmount();
      } finally {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      await prochainCoursier(svc, O, x.dit, 'rider-ailleurs-y', 'ey');
    }, 180_000);

    it('the first rider checks and never comes back; the founder cancels at Séra, then in his book; the supplier\'s card is « prête » again; the second rider\'s code is confirmed at the stall and the first one\'s no longer is; the ledger names the second rider', async () => {
      const O = 'ord-absent-seam-1';
      const X = 'rider-absent-x';
      const Y = 'rider-absent-y';
      const svc = resolveFournisseurService();
      const bureau = resolveCoursiersService(SERA_OPS);
      const carnet = resolveOperationsService();
      expect(svc !== null && bureau !== null && carnet !== null, 'a port did not resolve on a wired build').toBe(true);
      if (svc === null || bureau === null || carnet === null) return;

      // Shop+ at both doors: the paid order to the offer Worker, the funding fact to Séra.
      const confirme = await appel(offre, `${OFFER_BASE}/fulfillment/order-confirmed`, INTAKE, {
        name: 'order.confirmed.v1',
        envelope: { command_id: `ord-confirm-${O}`, correlation_id: `corr-${O}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
        payload: { orderId: O, productVersionId: PV, offerVersion: 'ov-1', paymentMode: PREPAY, paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000 },
      });
      expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
      expect((await appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, { orderId: O, status: 'funded', paymentMode: PREPAY, asOf: T0 })).json).toMatchObject({ ok: true });

      // His road to « prêt », through his own port.
      expect(await svc.accept(code, O)).toEqual({ ok: true });
      const ch = await svc.challenge(code, O);
      if (!ch.ok) throw new Error(JSON.stringify(ch));
      const pret = await svc.ready(code, { orderId: O, photoRef: PHOTO_REF, readinessChallenge: ch.challenge, qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString() });
      expect(pret, JSON.stringify(pret)).toMatchObject({ ok: true, status: 'ready' });
      await patienter(() => enAttenteChezSera(O), (v) => v, `Séra never listed ${O} as ready`);

      // The first rider: his code confirmed at the stall, the parcel checked, never sealed.
      const codeX = await coursier(X, 'ax');
      const coursX = await course(O, X, codeX, 'ax');
      const ditX = (await moi(codeX))['codeRamassage'] as string;
      expect(await svc.verifierRamassage(code, O, ditX)).toEqual({ ok: true, verdict: 'confirme' });
      await patienter(async () => (await ledger(O)).status, (s) => s === 200, `custody never opened the file of ${O}`);
      const x = await codesDe(codeX);
      expect((await verifier(O, codeX, x.pickup, 'ax')).json, 'his check at the stall').toMatchObject({ ok: true, kind: 'accepted' });
      expect(await saCarte(svc, O), 'his card: the parcel left his hands').toBe('en_route');
      expect(await bureau.reprendreCourse(coursX, 'tb-ax'), '« Reprendre » cannot take it back').toEqual({ kind: 'refused', reason: 'pickup_verified_not_sealed' });

      // The founder: Séra first, then his book.
      expect(await bureau.coursierAbsent(O, 'abs-ax')).toEqual({ kind: 'ok', value: { orderIds: [O] } });
      const tableau = (await opsSera('/ops/board')).json['board'] as Json;
      expect((tableau['assignments'] as Json[]).some((a) => a['assignmentId'] === coursX), 'Séra took the course back from him').toBe(false);
      expect(await enAttenteChezSera(O), 'the order waits for a course again').toBe(true);
      expect(await carnet.annulerRemise(OPS, O)).toEqual({ ok: true, orderIds: [O] });
      expect((await marques(O))['handedOverAt'], 'the offer book has no handover').toBeUndefined();
      expect(await saCarte(svc, O), 'his card is « prête » again: the code box is back').toBe('prete');

      // The second rider: a new course, his own code confirmed at the stall; the first code no longer is.
      const codeY = await coursier(Y, 'ay');
      await course(O, Y, codeY, 'ay');
      const ditY = (await moi(codeY))['codeRamassage'] as string;
      expect(ditY, 'a new course, a new pickup code').not.toBe(ditX);
      expect(await svc.verifierRamassage(code, O, ditX), 'the first rider\'s code').toEqual({ ok: true, verdict: 'non_confirme' });
      expect((await marques(O))['handedOverAt'], 'a refused code hands nothing over').toBeUndefined();
      expect(await svc.verifierRamassage(code, O, ditY)).toEqual({ ok: true, verdict: 'confirme' });
      expect((await marques(O))['handedOverAt'], 'handed over to the second rider').toEqual(expect.any(String));
      expect(await saCarte(svc, O)).toBe('en_route');

      // He checks and seals: custody's ledger names him, and never the first rider.
      const y = await codesDe(codeY);
      expect((await verifier(O, codeY, y.pickup, 'ay')).json).toMatchObject({ ok: true, kind: 'accepted' });
      const b = await riderCustody('/rider/custody/begin', codeY, { orderId: O, command_id: 'ay-b', custodySealId: y.scelle, sealPhotoRefs: [] });
      expect(b.status, JSON.stringify(b.json)).toBe(200);
      const livre = await ledger(O);
      expect(livre.json['currentCustodian']).toBe(`courier:${Y}`);
      const passages = (livre.json['entries'] as Json[]).map((e) => e['payload'] as Json | undefined);
      expect(passages).toContainEqual(expect.objectContaining({ from: `seller:${SUPPLIER}`, to: `courier:${Y}` }));
      expect(passages.some((p) => p?.['to'] === `courier:${X}`), 'the first rider never held it').toBe(false);
    }, 180_000);
  },
);
