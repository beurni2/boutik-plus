import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { deserialize } from 'node:v8';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveCoursiersService } from '../src/coursiers/service';
import { resolveFournisseurService, type FournisseurServicePort } from '../src/fournisseur/service';
import { etapeOf } from '../src/fournisseur/view';
import { resolveOperationsService } from '../src/operations/service';
import { admettre } from './admettre';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * THE SEAM: « Annuler et rembourser » after « prêt », from the founder's
 * console through the real offer Worker, with Séra's real logistics and
 * custody on the other side of the stall.
 *
 * Until a rider's code is confirmed at the stall, the parcel is still in the
 * supplier's hands, so the founder may still cancel: the book closes the order
 * as his act and Shop+ hears the refusal (the same canon message as before
 * « prêt »). From then on the book refuses the stall check for that order
 * without asking Séra, so no rider is ever released a cancelled parcel. While
 * a rider's code is being checked at the stall, the cancel is refused by name
 * and can be tried again; once the code is confirmed, the parcel is in the
 * rider's hands and the cancel is refused by name — « Le coursier ne revient
 * pas » is the road from there: once Séra has annulled the rider's check and
 * the book has let go of the handover, the founder's cancel closes the order,
 * and a stall code typed afterwards is refused by the book without asking Séra.
 *
 * WHAT RUNS: the console's ports (resolveOperationsService, resolveCoursiersService)
 * and the supplier's port (resolveFournisseurService), each resolved from the app's own env. Only
 * globalThis.fetch is replaced, and only to route each call to the Worker its
 * base names. The offer Worker's calls to Séra go through its outboundService
 * to Séra logistics unchanged — held at the door for one stall check only, to
 * put the founder's cancel in the middle of it. No Worker and no app code is
 * stubbed.
 *
 * After every act the BOOKS are asked: the offer book's founder list, the
 * supplier's own list, what reached Shop+'s progress door, what reached Séra's
 * stall-check door, the rider's session and custody's ledger — and, at the end
 * of the last road, the offer book's own store, read once its Worker is closed.
 *
 * STATED STAND-INS, for Shop+ only: the offer Worker's Shop+ progress door
 * records what it receives and answers as Shop+'s door does; custody's Shop+
 * progress door answers 503 to every call. Shop+'s own news to Séra of a
 * cancel is not part of this seam (Séra's side of it is crossed in Séra's
 * repository).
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
function compatDe(bundle: string, nom: string): { compatibilityDate: string; compatibilityFlags: string[] } {
  const toml = readFileSync(join(dirname(dirname(bundle)), 'wrangler.toml'), 'utf8');
  const date = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (date === null) throw new Error(`${nom} wrangler.toml has no compatibility_date`);
  const flags = /^compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(toml);
  return { compatibilityDate: date[1]!, compatibilityFlags: flags === null ? [] : [...flags[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) };
}

const OPS = 'test-seam-ops-secret-apres-kkkkk';
const INTAKE = 'test-seam-fulfillment-write-apres';
const PROGRESS = 'test-seam-progress-write-apres';
const SERA_OPS = 'test-seam-sera-ops-apres';
const SERA_INTAKE = 'test-seam-sera-intake-apres';
const VERIFY = 'test-seam-sera-verify-apres';
const CUSTODY_OPS = 'test-seam-custody-ops-apres';
const PRODUCE = 'test-seam-sera-produce-apres';
const SHOP_ARM = 'test-seam-shop-arm-apres';
const LIVREE = 'test-seam-sera-livree-apres';
const SHOP_PROGRESS = 'test-seam-shop-progress-apres';
const SERA_BASE = 'http://sera.test';
const OFFER_BASE = 'http://offer';
const PV = 'pv-apres-1';
const T0 = new Date().toISOString();
const LOC = { zone: 'Zogona, Ouagadougou', landmark: 'Pres du marche', directions: '', maskedRelay: '' };
const WIN = { start: T0, end: new Date(Date.now() + 8 * 3_600_000).toISOString() };
const PHOTO_REF = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };
const PREPAY = 'FULL_PREPAY';
const ALL_PASS = { produit_conforme: true, quantite_complete: true, emballage_intact: true };

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
const vivants: Mf[] = [];
const previous = globalThis.fetch;
let offre!: Mf;
let logistics!: Mf;
let custody!: Mf;
let persistOffre = '';
let code = '';

/** What reached Shop+'s progress door, verbatim. */
const versShop: Json[] = [];
/** The order of every stall check that reached Séra's door. */
const verifsVersSera: string[] = [];
/** One stall check held at Séra's door, for the order it names. */
let tenue: { orderId: string; arrivee: () => void; ouvrir: Promise<void> } | null = null;

const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `apres-pret-seam-${tag}-`));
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
const ledger = (orderId: string) => appel(custody, `http://custody/ops/ledger?orderId=${orderId}`, CUSTODY_OPS);
const riderCustody = (path: string, codeRider: string, body: unknown) => appel(custody, `http://custody${path}`, codeRider, body);
/** The rider's own check of the parcel at the stall, at custody. */
const verifier = (orderId: string, codeRider: string, pickup: string, prefix: string) =>
  riderCustody('/rider/verification', codeRider, {
    orderId, command_id: `${prefix}-v`, presentedPickupCode: pickup, checkResults: ALL_PASS, dwellSec: 150, evidenceBundleId: `ev-${prefix}`,
  });

/** THE OFFER BOOK'S STORE, read from disk once its Worker is closed: every row, by key. */
function rangees(dir: string): Map<string, unknown> {
  const fichiers: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else fichiers.push(p);
    }
  };
  marcher(dir);
  const out = new Map<string, unknown>();
  for (const f of fichiers.filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as { key: string; value: Uint8Array }[]) {
        out.set(r.key, deserialize(Buffer.from(r.value)));
      }
    } finally {
      db.close();
    }
  }
  return out;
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
/** SÉRA'S BOOK: the rider's own session. */
async function moi(codeRider: string): Promise<Json> {
  const r = await appel(logistics, `${SERA_BASE}/rider/moi`, codeRider);
  expect(r.status).toBe(200);
  const a = (r.json['rider'] as Json)['assignment'] as Json | null;
  expect(a, 'the rider has no course on his session').not.toBeNull();
  return a!;
}
/** After the supplier confirmed his code: the stall check reaches the rider's session. */
async function codeDeVerification(codeRider: string): Promise<string> {
  const a = await patienter(() => moi(codeRider), (x) => typeof x['codeVerification'] === 'string', 'the stall check never reached the rider');
  return a['codeVerification'] as string;
}
async function enAttenteChezSera(orderId: string): Promise<boolean> {
  const r = await opsSera('/ops/a-preparer');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json['attente'] as Json[]).some((l) => l['orderId'] === orderId);
}
async function coursier(riderId: string, prefix: string): Promise<string> {
  expect((await opsSera('/ops/riders', { riderId, displayName: riderId, phoneAlias: prefix })).status).toBe(200);
  expect((await opsSera('/ops/riders/certify', { riderId, certified: true })).status).toBe(200);
  const codeRider = (await opsSera('/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect(codeRider).toEqual(expect.any(String));
  expect((await rider('/rider/ack-privacy', codeRider)).status).toBe(200);
  expect((await rider('/rider/shift/start', codeRider)).status).toBe(200);
  return codeRider;
}
async function course(orderId: string, riderId: string, codeRider: string, prefix: string): Promise<void> {
  const tache = await opsSera('/ops/task', { command_id: `${prefix}-t`, orderId, location: LOC, window: WIN });
  expect(tache.json, JSON.stringify(tache.json)).toMatchObject({ ok: true, admitted: true });
  const donne = await opsSera('/ops/assign', { command_id: `${prefix}-a`, taskId: tache.json['taskId'], riderId });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const assignmentId = (donne.json['assignment'] as Json)['assignmentId'] as string;
  expect((await rider('/rider/assignment/ack', codeRider, { assignmentId })).status).toBe(200);
}
/** Shop+ at both doors, then his road to « prêt » through his own port; Séra lists the order. */
async function jusquAPret(svc: FournisseurServicePort, orderId: string): Promise<void> {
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
const refusPourShop = (orderId: string): Json[] =>
  versShop.filter((e) => e['name'] === 'fulfillment.rejected.v1' && (e['payload'] as Json | undefined)?.['orderId'] === orderId);

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('« Annuler et rembourser » after « prêt », from the founder\'s console through the real offer Worker, beside the real Séra')),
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
        durableObjectsPersist: (persistOffre = dossier('offre')),
        bindings: {
          FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS,
          SERA_INTAKE_BASE: SERA_BASE, SERA_INTAKE_SECRET: SERA_INTAKE,
        },
        serviceBindings: {
          // PHOTO-PORTE-2 — media's claim door, as the certified stand-in answers it: « prêt » claims its photo first.
          MEDIA_PHOTO: gardePhotos,
          // Shop+'s progress door: what it receives, kept verbatim; its own answer.
          STOREFRONT: async (request: Request) => {
            if (request.headers.get('Authorization') !== `Bearer ${PROGRESS}`) return Response.json({ error: 'unauthorized' }, { status: 401 });
            versShop.push(JSON.parse(await request.text()) as Json);
            return Response.json({ ok: true, status: 'recorded' });
          },
        },
        // The network between the two Workers: handed to Séra as sent.
        outboundService: async (request: Request) => {
          const u = new URL(request.url);
          if (u.origin !== SERA_BASE) throw new TypeError(`no route to ${u.host}`);
          const headers: Record<string, string> = {};
          request.headers.forEach((v, k) => { headers[k] = v; });
          const body = await request.text();
          if (u.pathname === '/intake/ramassage/verify') {
            const orderId = (JSON.parse(body) as { orderId?: string }).orderId ?? '';
            verifsVersSera.push(orderId);
            if (tenue !== null && tenue.orderId === orderId) {
              tenue.arrivee();
              await tenue.ouvrir;
            }
          }
          return logistics.dispatchFetch(request.url, { method: request.method, headers, body });
        },
      }) as Mf;
      vivants.push(offre, logistics, custody);

      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.startsWith(OFFER_BASE)) return offre.dispatchFetch(u, init as never);
        if (u.startsWith(SERA_BASE)) return logistics.dispatchFetch(u, init as never);
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof globalThis.fetch;
      process.env['EXPO_PUBLIC_OFFER_BASE'] = OFFER_BASE;
      process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;

      const admis = await admettre(offre, OFFER_BASE, OPS, 'Awa Ouédraogo');
      code = admis.code;
      const seeded = await fondateur('/offers', {
        commandId: 'seed-apres-1',
        offerId: 'offer-apres-1',
        product: {
          id: PV, supplierId: admis.supplierId, version: 1, name: 'Bazin brode',
          productCode: 'FASO-AP1', facts: {}, category: 'fashion_bags_fabrics',
          zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
          eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
        },
        available: 5,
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

    it('ready, a rider on his way, no code checked at the stall: the founder cancels through his console\'s port; the book closes it as his act and Shop+ hears the refusal; the supplier\'s card says cancelled; the rider\'s code typed afterwards is refused by the book without asking Séra, and no custody code is ever released', async () => {
      const O = 'ord-apres-annule-1';
      const X = 'rider-apres-x';
      const svc = resolveFournisseurService();
      const carnet = resolveOperationsService();
      expect(svc !== null && carnet !== null, 'a port did not resolve on a wired build').toBe(true);
      if (svc === null || carnet === null) return;

      await jusquAPret(svc, O);
      const codeX = await coursier(X, 'ax');
      await course(O, X, codeX, 'ax');
      const ditX = (await moi(codeX))['codeRamassage'] as string;
      expect(ditX).toEqual(expect.any(String));

      const r = await carnet.annulerCommande(OPS, O);
      expect(r, 'the founder\'s cancel after « prêt »').toEqual({ ok: true, status: 'annulee' });
      const m = await marques(O);
      expect(m['refusedAt'], 'the book did not close the order').toEqual(expect.any(String));
      expect(m['refusPar']).toBe('fondateur');
      expect(m['handedOverAt']).toBeUndefined();
      await patienter(async () => refusPourShop(O).length, (n) => n === 1, `Shop+ never heard the refusal of ${O}`);
      const refus = refusPourShop(O)[0]!;
      expect(refus['payload']).toEqual({ orderId: O, at: m['refusedAt'] });
      expect((refus['envelope'] as Json)['aggregateVersion'], 'after « accepté » (1) and « prêt » (2), the cancel is the third step').toBe(3);
      expect(await saCarte(svc, O), 'his card').toBe('annulee');

      const tard = await svc.verifierRamassage(code, O, ditX);
      expect(tard, 'the stall check of a cancelled order').toEqual({ ok: false, reason: 'annulee' });
      expect(verifsVersSera.filter((o) => o === O), 'Séra was asked about a cancelled parcel').toHaveLength(0);
      expect((await marques(O))['handedOverAt'], 'a cancelled parcel was handed over').toBeUndefined();
      const session = await moi(codeX);
      // Séra's rider read says « nothing released » with null, as it does before any handover.
      expect(session, 'a custody code reached the rider for a cancelled parcel').toMatchObject({ ramassageConfirmeAt: null, codeVerification: null });
      // Custody opens the file at dispatch; what matters is that nobody was ever made its holder.
      const livre = await ledger(O);
      expect(livre.status, 'custody\'s file could not be read').toBe(200);
      expect(livre.json['currentCustodian'] ?? null, `a cancelled parcel has a custodian: ${JSON.stringify(livre.json)}`).toBeNull();
      expect(livre.json['entries'], 'custody recorded a move of a cancelled parcel').toEqual([]);
    }, 180_000);

    it('a rider\'s code is being checked at the stall: the cancel is refused by name meanwhile; once the code is confirmed the parcel is in his hands and the cancel is refused by name; nothing reached Shop+', async () => {
      const O = 'ord-apres-tenu-1';
      const Y = 'rider-apres-y';
      const svc = resolveFournisseurService();
      const carnet = resolveOperationsService();
      expect(svc !== null && carnet !== null, 'a port did not resolve on a wired build').toBe(true);
      if (svc === null || carnet === null) return;

      await jusquAPret(svc, O);
      const codeY = await coursier(Y, 'ay');
      await course(O, Y, codeY, 'ay');
      const ditY = (await moi(codeY))['codeRamassage'] as string;

      let ouvrir!: () => void;
      let arrivee!: () => void;
      const arrivees = new Promise<void>((r) => { arrivee = r; });
      tenue = { orderId: O, arrivee, ouvrir: new Promise<void>((r) => { ouvrir = r; }) };
      try {
        const verif = svc.verifierRamassage(code, O, ditY);
        await arrivees;
        const pendant = await carnet.annulerCommande(OPS, O);
        expect(pendant, 'the cancel while the stall check is on its way').toEqual({ ok: false, reason: 'verification_en_cours' });
        ouvrir();
        expect(await verif, 'the stall check').toEqual({ ok: true, verdict: 'confirme' });
      } finally {
        tenue = null;
        ouvrir?.();
      }
      expect((await marques(O))['handedOverAt'], 'the confirmed code wrote the handover').toEqual(expect.any(String));

      const apres = await carnet.annulerCommande(OPS, O);
      expect(apres, 'the cancel once the parcel is in the rider\'s hands').toEqual({ ok: false, reason: 'remis_au_coursier' });
      expect((await marques(O))['refusedAt'], 'the book closed an order whose parcel a rider holds').toBeUndefined();
      await new Promise((r) => setTimeout(r, 500));
      expect(refusPourShop(O), 'Shop+ was told to refund a parcel a rider holds').toHaveLength(0);
      expect(await saCarte(svc, O)).toBe('en_route');
    }, 180_000);

    // LAST in this file: it closes the offer Worker to read its store.
    it('the parcel is in the rider\'s hands and he never comes back: the cancel is refused by name and writes nothing; « Le coursier ne revient pas » at Séra, then in his book; the cancel then closes the order as his act, Shop+ hears it once as the third step; a stall code typed afterwards is refused by the book without asking Séra', async () => {
      const O = 'ord-apres-absent-1';
      const X = 'rider-apres-z';
      const Y = 'rider-apres-w';
      const svc = resolveFournisseurService();
      const carnet = resolveOperationsService();
      const bureau = resolveCoursiersService(SERA_OPS);
      expect(svc !== null && carnet !== null && bureau !== null, 'a port did not resolve on a wired build').toBe(true);
      if (svc === null || carnet === null || bureau === null) return;

      // Ready; the first rider's code confirmed at the stall; he checks the parcel and never seals.
      await jusquAPret(svc, O);
      const codeX = await coursier(X, 'az');
      await course(O, X, codeX, 'az');
      const ditX = (await moi(codeX))['codeRamassage'] as string;
      expect(await svc.verifierRamassage(code, O, ditX), 'the stall check').toEqual({ ok: true, verdict: 'confirme' });
      expect((await marques(O))['handedOverAt'], 'the confirmed code wrote the handover').toEqual(expect.any(String));
      await patienter(async () => (await ledger(O)).status, (s) => s === 200, `custody never opened the file of ${O}`);
      const pickupX = await codeDeVerification(codeX);
      expect((await verifier(O, codeX, pickupX, 'az')).json, 'his check at the stall').toMatchObject({ ok: true, kind: 'accepted' });

      // The cancel while the parcel is in his hands: refused by name, nothing written.
      const tot = await carnet.annulerCommande(OPS, O);
      expect(tot, 'the cancel once the parcel is in the rider\'s hands').toEqual({ ok: false, reason: 'remis_au_coursier' });
      const avant = await marques(O);
      expect(avant['refusedAt'], 'a refused cancel closed the order').toBeUndefined();
      expect(avant['refusPar'], 'a refused cancel wrote whose act it was').toBeUndefined();
      await new Promise((r) => setTimeout(r, 500));
      expect(refusPourShop(O), 'a refused cancel told Shop+ to refund').toHaveLength(0);

      // « Le coursier ne revient pas »: Séra annuls his check, then the book lets go of the handover.
      expect(await bureau.coursierAbsent(O, 'abs-az'), 'Séra\'s half').toEqual({ kind: 'ok', value: { orderIds: [O] } });
      expect(await carnet.annulerRemise(OPS, O), 'the book\'s half').toEqual({ ok: true, orderIds: [O] });
      expect((await marques(O))['handedOverAt'], 'the book still holds a handover').toBeUndefined();
      expect(await saCarte(svc, O), 'his card is « prête » again').toBe('prete');

      // Now the cancel closes the order as his act; Shop+ hears it once, as the third step.
      const r = await carnet.annulerCommande(OPS, O);
      expect(r, 'the cancel once the rider is declared gone').toEqual({ ok: true, status: 'annulee' });
      const m = await marques(O);
      expect(m['refusedAt'], 'the book did not close the order').toEqual(expect.any(String));
      expect(m['refusPar']).toBe('fondateur');
      await patienter(async () => refusPourShop(O).length, (n) => n === 1, `Shop+ never heard the refusal of ${O}`);
      const refus = refusPourShop(O)[0]!;
      expect(refus['payload']).toEqual({ orderId: O, at: m['refusedAt'] });
      expect((refus['envelope'] as Json)['aggregateVersion'], 'after « accepté » (1) and « prêt » (2), the cancel is the third step').toBe(3);
      expect(await saCarte(svc, O), 'his card').toBe('annulee');

      // A new rider, a live code, typed at the stall afterwards: the book refuses it and Séra is not asked.
      const verifsAvant = verifsVersSera.filter((o) => o === O).length;
      expect(verifsAvant, 'the one stall check that was confirmed').toBe(1);
      const codeY = await coursier(Y, 'aw');
      await course(O, Y, codeY, 'aw');
      const ditY = (await moi(codeY))['codeRamassage'] as string;
      expect(ditY, 'a new course, a new pickup code').not.toBe(ditX);
      expect(await svc.verifierRamassage(code, O, ditY), 'the stall check of a cancelled order, through his port').toEqual({ ok: false, reason: 'annulee' });
      const brut = await appel(offre, `${OFFER_BASE}/fulfillment/ramassage/verify`, code, { orderId: O, codeRamassage: ditY });
      expect(`${brut.status} ${JSON.stringify(brut.json)}`, 'the book\'s own answer').toBe('409 {"ok":false,"reason":"refusee"}');
      expect(verifsVersSera.filter((o) => o === O).length, 'Séra was asked about a cancelled parcel').toBe(verifsAvant);
      expect((await marques(O))['handedOverAt'], 'a cancelled parcel was handed over').toBeUndefined();
      expect(await moi(codeY), 'a custody code reached the new rider for a cancelled parcel').toMatchObject({ ramassageConfirmeAt: null, codeVerification: null });
      await new Promise((r) => setTimeout(r, 500));
      expect(refusPourShop(O), 'Shop+ heard the refusal more than once').toHaveLength(1);

      // ASK THE STORE: one refusal row, his; exactly one cancel message for Shop+, the third step.
      await offre.dispose();
      vivants.splice(vivants.indexOf(offre), 1);
      const lus = rangees(persistOffre);
      expect(lus.get(`refus:${O}`), 'the refusal row').toMatchObject({ orderId: O, par: 'fondateur' });
      const annonces = [...lus.entries()]
        .filter(([k]) => k.startsWith(`progressoutbox:${O}:`))
        .map(([, v]) => (v as { event?: Json }).event)
        .filter((e) => e?.['name'] === 'fulfillment.rejected.v1');
      expect(annonces, 'the cancel messages filed for Shop+').toHaveLength(1);
      expect((annonces[0]!['envelope'] as Json)['aggregateVersion']).toBe(3);
      expect(annonces[0]!['payload']).toEqual({ orderId: O, at: m['refusedAt'] });
    }, 240_000);
  },
);
