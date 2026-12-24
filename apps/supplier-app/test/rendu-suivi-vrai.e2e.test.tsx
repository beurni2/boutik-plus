import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Linking } from './doubles/react-native';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SERA, miniflareDuDepot, voisin } from './bundle-voisin';
import { carteAvecLieu, confierArrive } from './confier-nav';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL + SEAM — SUIVI-VRAI-1: what « Commandes » says of a course,
 * read off the REAL Séra logistics and custody Workers ═══
 *
 * His orders screen says where an order really is from four things on Séra's
 * board: the course's state and the end of the rider's five minutes, the
 * roster's names and numbers, the rider's round, and custody's word on each
 * parcel. Read under a name the real board does not use, any of them leaves
 * him on « En route » with nothing to say so. So Séra's own books go through
 * the real steps here — waiting for a rider, offered, accepted, checked at the
 * stall, sealed, and sent back by him — on her own doors with the rider's own
 * code, and the screen is mounted and read after each.
 *
 * WHAT RUNS: the orders screen mounted whole, on the app's own ports; Séra's
 * OWN logistics and custody bundles, each bound to the other as deployed.
 *
 * STATED STAND-INS, not the seam under test: his own book's doors (the paid
 * orders, the supplier's card); Shop+, whose key is not on the device; and
 * custody's Shop+ progress door, which answers 503 (an outage is never kinder).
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

const OPS = 'test-sera-ops-suivi-walk';
const INTAKE = 'test-sera-intake-suivi-walk';
const VERIFY = 'test-sera-verify-suivi-walk';
const CUSTODY_OPS = 'test-custody-ops-suivi-walk';
const PRODUCE = 'test-sera-produce-suivi-walk';
const LIVREE = 'test-sera-livree-suivi-walk';
const SHOP_PROGRESS = 'test-shop-progress-suivi-walk';
const BASE = 'http://sera.test';
const T = '2026-12-01T08:00:00.000Z';
const RIDER = 'rider-suivi-walk';
const NOM = 'Issa';
const APPELE = '+226 70 11 22 33';

const ATTENTE = "En attente d'un coursier";
const PROPOSEE = 'Proposée au coursier';
const RAMASSAGE = 'Ramassage à venir';

type Json = Record<string, unknown>;
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };
interface Seres { logistics: Mf; custody: Mf }

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
let vivants: Mf[] = [];
const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `suivi-walk-${tag}-`));
  dirs.push(d);
  return d;
};

function seres(): Seres {
  SERA.exigerAJour();
  CUSTODY.exigerAJour();
  let custody!: Mf;
  const logistics = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    ...compatDe(SERA.bundle, 'Séra logistics'),
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dossier('logistics'),
    serviceBindings: { CUSTODY: ((request: Request) => custody.dispatchFetch(request.url, request as never)) as never },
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
      SERA_CUSTODY_OPS_SECRET: CUSTODY_OPS, SERA_PRODUCE_SECRET: PRODUCE, SERA_RIDER_VERIFY_SECRET: VERIFY,
      SERA_COURSE_LIVREE_SECRET: LIVREE, SHOP_PROGRESS_SECRET: SHOP_PROGRESS,
    },
  }) as Mf;
  vivants.push(logistics, custody);
  return { logistics, custody };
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
/** The course on the rider's own phone. */
const moi = async (s: Seres, code: string): Promise<Json> => ((await appel(s.logistics, `${BASE}/rider/moi`, code)).json['rider'] as Json)['assignment'] as Json;

async function patienter<V>(lire: () => Promise<V>, fini: (v: V) => boolean, pourquoi: string): Promise<V> {
  let v = await lire();
  for (let i = 0; i < 120 && !fini(v); i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    v = await lire();
  }
  if (!fini(v)) throw new Error(`${pourquoi} — last: ${JSON.stringify(v)}`);
  return v;
}

/** One paid order each, ready at its supplier's, and one course for them all, waiting in Séra's queue. */
async function enFile(s: Seres, ids: readonly string[]): Promise<string> {
  const colis = ids.length > 1 ? { package: { packageId: `col-${ids[0]}`, orderIds: ids } } : {};
  for (const orderId of ids) {
    await intake(s, '/intake/funding', { orderId, status: 'funded', paymentMode: 'FULL_PREPAY', asOf: T, ...colis });
    await intake(s, '/intake/readiness', { orderId, ready: true, asOf: T, supplierRef: 'sup-1' });
  }
  const debut = Date.now();
  const tache = await ops(s, '/ops/task', {
    command_id: `suivi-t-${ids[0]}`, orderId: ids[0],
    location: { zone: 'Zogona, Ouagadougou', landmark: "À l'échangeur", directions: '', maskedRelay: '' },
    window: { start: new Date(debut).toISOString(), end: new Date(debut + 10 * 3_600_000).toISOString() },
    ...(ids.length > 1 ? { articles: ids.map((orderId) => ({ orderId, libelle: orderId })) } : {}),
  });
  expect(tache.status, JSON.stringify(tache.json)).toBe(200);
  return tache.json['taskId'] as string;
}

/** Issa, certified and on shift, is offered the course. His code, and what Séra answered. */
async function proposer(s: Seres, taskId: string): Promise<{ code: string; assignmentId: string; finOffre: Date }> {
  expect((await ops(s, '/ops/riders', { riderId: RIDER, displayName: NOM, phoneAlias: APPELE })).status).toBe(200);
  expect((await ops(s, '/ops/riders/certify', { riderId: RIDER, certified: true })).status).toBe(200);
  const code = (await ops(s, '/ops/rider-code/mint', { riderId: RIDER })).json['code'] as string;
  for (const pas of ['/rider/ack-privacy', '/rider/shift/start']) expect((await rider(s, pas, code)).status, pas).toBe(200);
  const donne = await ops(s, '/ops/assign', { command_id: `suivi-a-${taskId}`, taskId, riderId: RIDER });
  expect(donne.json['ok'], JSON.stringify(donne.json)).toBe(true);
  const a = donne.json['assignment'] as Json;
  const finOffre = new Date(a['ackDeadline'] as string);
  expect(finOffre.getTime(), 'Séra says until when she waits for his answer').toBeGreaterThan(Date.now());
  return { code, assignmentId: a['assignmentId'] as string, finOffre };
}

/** His yes, and custody's file opened on every order of the course. */
async function accepter(s: Seres, code: string, assignmentId: string, ids: readonly string[]): Promise<void> {
  expect((await rider(s, '/rider/assignment/ack', code, { assignmentId })).status).toBe(200);
  for (const orderId of ids) await patienter(async () => (await ledger(s, orderId)).status, (x) => x === 200, `custody never opened the file of ${orderId}`);
}

/** At the stall: the supplier's own confirmation, then his check of one order. */
async function verifier(s: Seres, code: string, orderId: string): Promise<void> {
  const a = await patienter(() => moi(s, code), (x) => typeof x['codeVerification'] === 'string', 'the stall check never reached the rider');
  const v = await riderCustody(s, '/rider/verification', code, {
    orderId, command_id: `suivi-v-${orderId}`, presentedPickupCode: a['codeVerification'],
    checkResults: { produit_conforme: true, quantite_complete: true, emballage_intact: true }, dwellSec: 150, evidenceBundleId: `ev-${orderId}`,
  });
  expect(v.json, JSON.stringify(v.json)).toMatchObject({ ok: true, kind: 'accepted' });
}

/** The seal: custody begins with him, and his phone's next read brings the word to the board. */
async function sceller(s: Seres, code: string, orderId: string): Promise<void> {
  const b = await riderCustody(s, '/rider/custody/begin', code, { orderId, command_id: `suivi-b-${orderId}`, custodySealId: (await moi(s, code))['codeScelle'], sealPhotoRefs: [] });
  expect(b.status, JSON.stringify(b.json)).toBe(200);
  expect((await ledger(s, orderId)).json['currentCustodian'], 'custody began with the rider').toBe(`courier:${RIDER}`);
  await moi(s, code);
}

type Marques = Readonly<Record<string, string>>;
/** His book: each order paid, made ready, and named, with what else it was told; the supplier's card. */
const carnet = (ids: readonly string[], marques: Marques) => wire([
  (p) => (p === '/fulfillment/orders' ? {
    status: 200,
    json: {
      ok: true,
      orders: ids.map((orderId, i) => ({
        orderId, productVersionId: `pv-${i}`, productName: `Article ${i + 1}`, productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
        paidAt: T, zoneTo: 'Zogona', sellerBasePrice: 9_000, supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
        fulfillment: { acceptedAt: T, readyAt: T, ...marques },
      })),
    },
  } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [carteAvecLieu('sup-1')] } } : null),
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
]);

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 400 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never came. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** « Commandes », opened fresh: his book through its stand-in, Séra for real. */
async function ouvrir(s: Seres, ids: readonly string[], marques: Marques = {}, onglet?: string): Promise<Screen> {
  carnet(ids, marques);
  const sonCarnet = globalThis.fetch;
  let tableauLu = false;
  globalThis.fetch = (async (input: string, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.startsWith(BASE)) return sonCarnet(url, init);
    const res = await s.logistics.dispatchFetch(url, init as never);
    expect(res.status, url).toBe(200);
    tableauLu ||= new URL(url).pathname === '/ops/board';
    return res;
  }) as typeof globalThis.fetch;
  const screen = await mountEcran(<SCommandesReel />);
  await attendre(screen, () => tableauLu, 'Séra’s board');
  if (onglet !== undefined) await screen.press(onglet);
  await attendre(screen, () => ids.every((_, i) => screen.shows(`Article ${i + 1} · Zogona`)), 'his orders');
  await screen.laisserPoser();
  return screen;
}
const ecran = (s: Screen): string => `On screen: ${JSON.stringify(s.texts())}`;
const fois = (s: Screen, mots: string): number => s.texts().filter((x) => x === mots).length;
async function page(screen: Screen, article: string): Promise<void> {
  await screen.press(`${article} · Zogona`);
  await confierArrive(screen);
  await screen.settle();
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = BASE;
  storage({ 'boutik.operateur.cle': 'cle-carnet', 'boutik.coursiers.cle': OPS });
  Linking.opened.length = 0;
});
afterEach(async () => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  await Promise.all(vivants.map((m) => m.dispose().catch(() => undefined)));
  vivants = [];
});
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(SERA.raisonSaut !== null || CUSTODY.raisonSaut !== null)(
  SERA.titre(CUSTODY.titre('SUIVI-VRAI-1 — « Commandes » says where an order is, off the real Séra’s own books')),
  () => {
    it('waiting for a rider, offered until a stated hour, accepted with the parcel still at its supplier, then on the road: each step in its own words, and the rider’s number dials', async () => {
      const s = seres();
      const O = 'ord-suivi-un';
      const taskId = await enFile(s, [O]);
      let screen = await ouvrir(s, [O]);
      expect(fois(screen, ATTENTE), ecran(screen)).toBe(1);
      expect(fois(screen, 'En route'), 'the tab alone').toBe(1);
      screen.unmount();

      const { code, assignmentId, finOffre } = await proposer(s, taskId);
      screen = await ouvrir(s, [O]);
      expect(fois(screen, PROPOSEE), ecran(screen)).toBe(1);
      expect(fois(screen, 'En route'), 'the tab alone').toBe(1);
      await page(screen, 'Article 1');
      const heure = `${finOffre.getUTCHours()} h ${String(finOffre.getUTCMinutes()).padStart(2, '0')}`;
      expect(fois(screen, `Proposée à ${NOM}. Sa réponse est attendue avant ${heure}, heure de Ouagadougou. Sans réponse, la commande revient dans « Prêt à livrer ».`), ecran(screen)).toBe(1);
      screen.unmount();

      await accepter(s, code, assignmentId, [O]);
      screen = await ouvrir(s, [O]);
      expect(fois(screen, RAMASSAGE), ecran(screen)).toBe(1);
      await page(screen, 'Article 1');
      expect(fois(screen, `${NOM} a accepté la course. Le colis est encore chez le fournisseur.`), ecran(screen)).toBe(1);
      await screen.press(`Appeler ${NOM}`);
      expect(Linking.opened, 'the number he typed for that rider, off Séra’s own roster').toEqual(['tel:+22670112233']);
      screen.unmount();

      // The supplier confirms his code, and his book keeps that hour: handed over, before he has sealed anything.
      await intake(s, '/intake/ramassage/verify', { command_id: 'suivi-ram', orderId: O, code: (await moi(s, code))['codeRamassage'] });
      await verifier(s, code, O);
      expect((await ledger(s, O)).json['currentCustodian'], 'custody has not begun with him').not.toBe(`courier:${RIDER}`);
      for (const marques of [{ handedOverAt: T }, {}]) {
        screen = await ouvrir(s, [O], marques);
        expect(screen.shows(RAMASSAGE), `the check alone already ends « still at its supplier ». ${ecran(screen)}`).toBe(false);
        await page(screen, 'Article 1');
        expect(fois(screen, `En route avec ${NOM}`), ecran(screen)).toBe(1);
        screen.unmount();
      }

      await sceller(s, code, O);
      screen = await ouvrir(s, [O]);
      expect(fois(screen, 'En route'), `the tab and the row. ${ecran(screen)}`).toBe(2);
      expect(screen.shows(RAMASSAGE)).toBe(false);
      await page(screen, 'Article 1');
      expect(fois(screen, `En route avec ${NOM}`), ecran(screen)).toBe(1);
      screen.unmount();
    }, 120_000);

    it('a bag of two orders is one course: both rows say it is offered, both that its pickup is to come, and both « En route » once he has the bag', async () => {
      const s = seres();
      const ids = ['ord-suivi-sac-a', 'ord-suivi-sac-b'];
      const taskId = await enFile(s, ids);
      const { code, assignmentId } = await proposer(s, taskId);
      let screen = await ouvrir(s, ids);
      expect(fois(screen, PROPOSEE), ecran(screen)).toBe(2);
      screen.unmount();

      await accepter(s, code, assignmentId, ids);
      screen = await ouvrir(s, ids);
      expect(fois(screen, RAMASSAGE), ecran(screen)).toBe(2);
      screen.unmount();

      await intake(s, '/intake/ramassage/verify', { command_id: 'suivi-ram-sac', orderId: ids[0], code: (await moi(s, code))['codeRamassage'] });
      for (const orderId of ids) await verifier(s, code, orderId);
      for (const orderId of ids) await sceller(s, code, orderId);
      screen = await ouvrir(s, ids);
      expect(fois(screen, 'En route'), `the tab and both rows. ${ecran(screen)}`).toBe(3);
      expect(screen.shows(RAMASSAGE)).toBe(false);
      screen.unmount();
    }, 120_000);

    it('cancelled once the parcel was sealed, then sent back by him: the page says the rider still has it, then that it comes back, with his number each time', async () => {
      const s = seres();
      const O = 'ord-suivi-annulee';
      const { code, assignmentId } = await proposer(s, await enFile(s, [O]));
      await accepter(s, code, assignmentId, [O]);
      // Séra heard the supplier's confirmation, his book did not (its answer was lost): the one way he can still cancel.
      await intake(s, '/intake/ramassage/verify', { command_id: 'suivi-ram-annulee', orderId: O, code: (await moi(s, code))['codeRamassage'] });
      await verifier(s, code, O);
      await sceller(s, code, O);
      await intake(s, '/intake/funding', { orderId: O, status: 'cancelled', paymentMode: 'FULL_PREPAY', asOf: new Date().toISOString() });
      const annulee = { refusedAt: T, refusPar: 'fondateur' };
      const dit = async (phrase: string): Promise<void> => {
        const screen = await ouvrir(s, [O], annulee, 'Incidents');
        expect(fois(screen, phrase), ecran(screen)).toBe(1);
        await page(screen, 'Article 1');
        expect(fois(screen, phrase), ecran(screen)).toBe(1);
        Linking.opened.length = 0;
        await screen.press(`Appeler ${NOM}`);
        expect(Linking.opened).toEqual(['tel:+22670112233']);
        screen.unmount();
      };
      await dit('Vous avez annulé cette commande. Un coursier a encore le colis.');

      const decide = await ops(s, '/ops/retour/decider', { command_id: 'suivi-renvoi', orderId: O });
      expect(decide.json, JSON.stringify(decide.json)).toMatchObject({ ok: true });
      expect((await ledger(s, O)).json['currentCustodian'], 'the decision moves nothing: he still has it').toBe(`courier:${RIDER}`);
      await dit('Vous avez annulé cette commande. Séra ramène le colis au fournisseur.');
    }, 120_000);
  },
);
