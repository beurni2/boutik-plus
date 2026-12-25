import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize, serialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { portePret, refusPret } from './sera-pret.js';
import {
  FulfillmentAcceptedEventSchema,
  FulfillmentProgressPayloadSchema,
  FulfillmentReadyEventSchema,
  PlatformEventSchema,
  ReadinessMessageV1Schema,
} from '@platform/contracts';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * THE MESSAGES A SUPPLIER'S ACTS LEAVE FOR SHOP+ AND SÉRA, on the offer Worker that runs.
 *
 * « Accepté » and « prêt » each leave a message: Shop+ hears both, Séra hears
 * « prêt ». They wait in the book and one walk sends them, in turn. The rules
 * kept here:
 *   · a Shop+ that takes a message and never answers holds nothing: the call
 *     gives up on the same 10 s clock as Séra's, counts as one failed try, and
 *     the walk goes on to every other parcel;
 *   · the message that tells Séra a parcel is ready is never set aside: a
 *     refusal is tried again on the ladder, a « prêt » pressed again sends it
 *     at once, and one set aside by an older build waits again;
 *   · MESSAGES-SHOP-ECHELLE — a Shop+ refusal of « accepté » or « prêt » is
 *     never set aside either: one failed try on the ladder, its reason kept,
 *     and one an older build set aside waits again;
 *   · a message still not delivered past one hour shows on the founder's
 *     board line for that order, and an order with nothing late keeps its
 *     line byte for byte; his alerts list every such line, each exactly as
 *     its order's board line names it.
 *
 * WHAT RUNS: the bundled offer Worker (dist/worker/worker.mjs) on workerd, no
 * Worker code stubbed. Outcomes are read from the BOOK: the Worker's own
 * persisted rows (read with it stopped) and the founder's board read.
 *
 * SÉRA HERE IS A STAND-IN for its readiness door, a local http origin: 401
 * on a wrong key, and otherwise the answer of the shared « prêt » stand-in
 * (sera-pret.ts), which reads the body the way the real door does and is
 * certified against the forms Séra recorded. A test may give an order a
 * planned answer instead: the door's own 400 `malformed` (a Séra whose shape
 * refuses this message), a 503 (a Séra that is down), or no answer until the
 * test lets it go (then a 503, only so the stand-in can close). It records
 * what arrived.
 *
 * SHOP+ HERE IS A STAND-IN for its progress door, on the Worker's own service
 * binding. Its answers are the real door's (shop-plus: its Worker's index.ts
 * `/fulfillment/progress` and order-do.ts `/entry/preparation`): 401
 * `unauthorized` on a wrong key, 400 `event_not_canonical` on an event outside
 * the canon, 404 `unknown_order` for an order it does not know, else 200
 * `{ ok, status: 'recorded', at }`. A test may hold one message's answer: the
 * call is taken and never answered until the test lets it go, at its end, as
 * a 503, only so the stand-in can close. A test may also plan one message's
 * answers in turn: the door's own 404 `unknown_order`, its 400
 * `event_not_canonical` (a Shop+ whose shape refuses this message), or a hold.
 *
 * PLANTED ROWS: a row is changed only through SQLite with the Worker stopped,
 * re-encoded by node's own V8 serializer (workerd reads it back: the walk sends
 * what was planted), and every plant counts the rows it matched.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const WRITE_SECRET = 'test-offer-write-secret-fils';
const FULFILL_SECRET = 'test-fulfillment-write-secret-fils';
const OPS_SECRET = 'test-fulfillment-ops-secret-fils';
const READ_SECRET = 'test-supply-read-secret-fils';
const SERA_SECRET = 'test-sera-intake-secret-fils';
const PROGRESS_SECRET = 'test-progress-write-secret-fils';
const T0 = '2026-11-29T08:00:00.000Z';
// The numbers the book gives, in admission order on each fresh book (asserted at admission).
const SUP_A = 'F-0001';
const SUP_B = 'F-0002';
const PV_A = 'pv-fils-a';
const PV_B = 'pv-fils-b';
const PHOTO = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'd'.repeat(64), mimeType: 'image/jpeg' };
const HEURE = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
/** An order id in Shop+'s minted shape: the only shape a fault line names. */
const mintee = (n: number): string => `ord-quote-5e471e11-0000-4000-8000-${String(n).padStart(12, '0')}`;

type Json = Record<string, unknown>;

/* ─────────────── Séra's readiness door, as a stand-in ─────────────── */

/** Every readiness message that reached Séra: its order, the answer given, when. */
const recusSera: { orderId: string; status: number; at: number }[] = [];
/** Planned answers for one order, taken in turn; when none is left, the door answers as it would. */
const planSera = new Map<string, number[]>();
/** One answer for one order, every time. */
const seraToujours = new Map<string, number>();
/** A planned `0`: the request is taken and never answered until the test lets it go (then a 503). */
const TENIR = 0;
const lachersSera: (() => void)[] = [];
let seraServer: Server;
let seraBase = '';

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const repondre = (status: number, json: unknown, orderId?: string) => {
        if (orderId !== undefined) recusSera.push({ orderId, status, at: Date.now() });
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) return repondre(401, { error: 'unauthorized' });
      if (req.url !== '/intake/readiness') return repondre(404, { ok: false });
      const corps = Buffer.concat(chunks).toString('utf8');
      let lu: unknown = null;
      try { lu = JSON.parse(corps); } catch { /* not JSON */ }
      // The order a plan is for; every answer the door itself gives is the shared stand-in's.
      const fait = ReadinessMessageV1Schema.safeParse(lu);
      const orderId = fait.success ? fait.data.orderId : undefined;
      const prevu = orderId === undefined ? undefined : (seraToujours.get(orderId) ?? planSera.get(orderId)?.shift());
      if (prevu === TENIR && orderId !== undefined) {
        recusSera.push({ orderId, status: TENIR, at: Date.now() });
        lachersSera.push(() => repondre(503, { ok: false }));
        return;
      }
      if (prevu === 400) {
        const r = refusPret();
        return repondre(r.status, r.body, orderId);
      }
      if (prevu === 503) return repondre(503, { ok: false }, orderId);
      const r = porte(corps);
      return repondre(r.status, r.body, orderId);
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
});

/* ─────────────── Shop+'s progress door, as a stand-in ─────────────── */

/** Every message that reached Shop+: its order, its name, the answer given (or `tenu`), when. */
const recusShop: { orderId: string; name: string; status: number | 'tenu'; at: number }[] = [];
/** Orders Shop+ does not know: 404 `unknown_order`. */
const shopInconnues = new Set<string>();
/** `${orderId}:${name}` — taken and never answered while the test runs. */
const shopTenues = new Set<string>();
/**
 * `${orderId}:${name}` — planned answers, taken in turn: 404 `unknown_order`,
 * 400 `event_not_canonical` (a Shop+ whose shape refuses this message), or
 * `tenu` (taken and never answered until the test lets it go). When none is
 * left, the door answers as it would.
 */
const planShop = new Map<string, (404 | 400 | 'tenu')[]>();
/** A Shop+ that is only slow: it takes every message, and answers after this long (ms). */
let shopLente = 0;
const lachers: (() => void)[] = [];
const lacherTout = (): void => {
  for (const l of lachers.splice(0)) l();
};

async function porteShop(request: Request): Promise<Response> {
  if (request.headers.get('Authorization') !== `Bearer ${PROGRESS_SECRET}`) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const raw = (await request.json().catch(() => null)) as { name?: string; payload?: { orderId?: string; at?: string } } | null;
  const progres =
    FulfillmentAcceptedEventSchema.safeParse(raw).success ||
    FulfillmentReadyEventSchema.safeParse(raw).success ||
    (PlatformEventSchema.safeParse(raw).success &&
      raw?.name === 'fulfillment.rejected.v1' &&
      FulfillmentProgressPayloadSchema.safeParse(raw.payload).success);
  if (!progres) return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  const orderId = raw!.payload!.orderId!;
  const name = raw!.name!;
  const prevu = planShop.get(`${orderId}:${name}`)?.shift();
  if (prevu === 404 || prevu === 400) {
    recusShop.push({ orderId, name, status: prevu, at: Date.now() });
    return Response.json({ ok: false, reason: prevu === 404 ? 'unknown_order' : 'event_not_canonical' }, { status: prevu });
  }
  if (prevu === 'tenu' || shopTenues.has(`${orderId}:${name}`)) {
    recusShop.push({ orderId, name, status: 'tenu', at: Date.now() });
    return new Promise<Response>((resolve) => lachers.push(() => resolve(Response.json({ ok: false }, { status: 503 }))));
  }
  if (shopInconnues.has(orderId)) {
    recusShop.push({ orderId, name, status: 404, at: Date.now() });
    return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
  }
  recusShop.push({ orderId, name, status: 200, at: Date.now() });
  if (shopLente > 0) await new Promise((r) => { setTimeout(r, shopLente); });
  return Response.json({ ok: true, status: 'recorded', at: raw!.payload!.at });
}

/* ─────────────── the Worker, its books, its rows ─────────────── */

const dossiers: string[] = [];
const vivants = new Set<Miniflare>();
afterAll(async () => {
  lacherTout();
  for (const l of lachersSera.splice(0)) l();
  await Promise.all([...vivants].map((m) => m.dispose()));
  vivants.clear();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
});
function dossier(tag: string): string {
  const d = mkdtempSync(join(tmpdir(), `fils-messages-${tag}-`));
  dossiers.push(d);
  return d;
}

/** The offer Worker on `dir`, Séra's door and Shop+'s door wired or not, its log lines collected when asked. */
function allumer(dir: string, o: { sera: boolean; shop: boolean; lignes?: string[] }): Miniflare {
  const lignes = o.lignes;
  const m = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: dir,
    bindings: {
      OFFER_WRITE_SECRET: WRITE_SECRET,
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      SUPPLY_READ_SECRET: READ_SECRET,
      ...(o.sera ? { SERA_INTAKE_BASE: seraBase, SERA_INTAKE_SECRET: SERA_SECRET } : {}),
      ...(o.shop ? { PROGRESS_WRITE_SECRET: PROGRESS_SECRET } : {}),
    },
    serviceBindings: { MEDIA_PHOTO: gardePhotos, ...(o.shop ? { STOREFRONT: porteShop } : {}) },
    ...(lignes !== undefined
      ? { handleStructuredLogs: ({ message }: { message: string }) => { lignes.push(message); } }
      : {}),
  });
  vivants.add(m);
  return m;
}
async function eteindre(m: Miniflare): Promise<void> {
  vivants.delete(m);
  await m.dispose();
}

async function appel(m: Miniflare, method: 'GET' | 'POST', path: string, bearer: string, body?: unknown): Promise<{ status: number; json: Json; text: string }> {
  const res = await m.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

/** A supplier admitted (his code given), then his one product seeded. */
async function fournisseur(m: Miniflare, supplierId: string, pv: string, available: number): Promise<string> {
  const admis = await admettre(m, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(supplierId);
  const seeded = await appel(m, 'POST', '/offers', OPS_SECRET, {
    commandId: `seed-${pv}`,
    offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId, version: 1, name: 'Pagne tissé (fils)', productCode: `FILS-${pv}`.slice(0, 20),
      facts: {}, category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
    },
    available,
    asOf: T0,
  });
  expect(seeded.status, seeded.text).toBe(200);
  return admis.code;
}

/** Shop+'s paid order, on the intake it already uses. */
async function commande(m: Miniflare, orderId: string, pv: string): Promise<void> {
  const r = await appel(m, 'POST', '/fulfillment/order-confirmed', FULFILL_SECRET, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 10_000 },
  });
  expect(r.status, r.text).toBe(200);
}

async function accepter(m: Miniflare, code: string, orderId: string): Promise<void> {
  const r = await appel(m, 'POST', '/fulfillment/accept', code, { orderId });
  expect(r.status, r.text).toBe(200);
}

/** « Prêt », the way his app says it: a fresh challenge, then the act. Returns the body, to press again. */
async function pret(m: Miniflare, code: string, orderId: string, pv: string): Promise<Json> {
  const defi = await appel(m, 'POST', '/fulfillment/ready/challenge', code, { orderId });
  expect(defi.status, defi.text).toBe(200);
  const corps = { orderId, photoRef: PHOTO, readinessChallenge: defi.json['challenge'], qty: 1, variant: pv, availableConfirmed: true, at: new Date().toISOString() };
  const r = await appel(m, 'POST', '/fulfillment/ready', code, corps);
  expect(r.status, r.text).toBe(200);
  return corps;
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Poll until the condition holds or the time runs out; the assertions after it decide. */
async function attendreQue(cond: () => boolean, ms: number): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await pause(20);
}
const chezSera = (orderId: string) => recusSera.filter((r) => r.orderId === orderId);
const chezShop = (orderId: string, name?: string) => recusShop.filter((r) => r.orderId === orderId && (name === undefined || r.name === name));
const lignesDe = (recues: readonly string[]): Json[] =>
  recues.flatMap((t) => {
    try {
      const v = JSON.parse(t) as unknown;
      return typeof v === 'object' && v !== null ? [v as Json] : [];
    } catch {
      return [];
    }
  });

function fichiersSous(dir: string): string[] {
  const trouves: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else trouves.push(p);
    }
  };
  marcher(dir);
  return trouves;
}
/** The Durable Objects' own SQLite files, as workerd persists them (the alarm book aside). */
const magasins = (dir: string): string[] => fichiersSous(dir).filter((f) => f.endsWith('.sqlite') && !f.includes('metadata'));
type RangeeKV = { key: string; value: Uint8Array };

/** One stored row, decoded as the runtime wrote it. Read with the Worker stopped. */
function lireRangee(dir: string, cle: string): Json | undefined {
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f);
    try {
      for (const r of db.prepare('select key, value from _cf_KV where key = ?').all(cle) as unknown as RangeeKV[]) {
        return deserialize(Buffer.from(r.value)) as Json;
      }
    } finally {
      db.close();
    }
  }
  return undefined;
}

/** One stored row read while the Worker runs; undefined while the store is busy or the row not yet written. */
function lireEnMarche(dir: string, cle: string): Json | undefined {
  try {
    for (const f of magasins(dir)) {
      const db = new DatabaseSync(f, { readOnly: true });
      try {
        const r = db.prepare('select value from _cf_KV where key = ?').get(cle) as { value: Uint8Array } | undefined;
        if (r !== undefined) return deserialize(Buffer.from(r.value)) as Json;
      } finally {
        db.close();
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}
/** One read of the book while the Worker runs: the message's row says delivered and its pointer is gone. False while the store is busy. */
function livreeEnMarche(dir: string, cle: string): boolean {
  const pointeur = cle.replace(/^progressoutbox:/, 'progresspending:');
  try {
    for (const f of magasins(dir)) {
      const db = new DatabaseSync(f, { readOnly: true });
      try {
        const rows = db.prepare('select key, value from _cf_KV where key in (?, ?)').all(cle, pointeur) as unknown as RangeeKV[];
        const row = rows.find((r) => r.key === cle);
        if (row !== undefined) return (deserialize(Buffer.from(row.value)) as Json)['status'] === 'delivered' && rows.length === 1;
      } finally {
        db.close();
      }
    }
  } catch {
    return false;
  }
  return false;
}
/**
 * A delivery is done when the Worker has written it, not when the stand-in answered: wait on the book before stopping.
 * The walk writes « delivered » first and drops the pointers at its end, in a write of their own, so a stop between
 * the two would find a pointer the next wake clears. The assertions after the stop decide.
 */
async function attendreLivree(dir: string, cle: string, ms: number): Promise<void> {
  await attendreQue(() => livreeEnMarche(dir, cle), ms);
}

/** Replace ONE stored row by `changer(row)`, with the Worker stopped. Returns how many rows had that key. */
function planter(dir: string, cle: string, changer: (row: Json) => Json): number {
  let n = 0;
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f);
    try {
      for (const r of db.prepare('select key, value from _cf_KV where key = ?').all(cle) as unknown as RangeeKV[]) {
        n += 1;
        db.prepare('update _cf_KV set value = ? where key = ?').run(serialize(changer(deserialize(Buffer.from(r.value)) as Json)), cle);
      }
    } finally {
      db.close();
    }
  }
  return n;
}

/** Delete ONE stored key, with the Worker stopped. Returns how many rows went. */
function effacer(dir: string, cle: string): number {
  let n = 0;
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f);
    try {
      n += Number(db.prepare('delete from _cf_KV where key = ?').run(cle).changes);
    } finally {
      db.close();
    }
  }
  return n;
}

/** The founder's board, as his console reads it: one 100-order page, or the whole book. */
async function carnet(m: Miniflare, page: boolean): Promise<Map<string, Json>> {
  const r = await appel(m, 'GET', page ? '/fulfillment/orders?limit=100' : '/fulfillment/orders', OPS_SECRET);
  expect(r.status, r.text).toBe(200);
  return new Map((r.json['orders'] as Json[]).map((o) => [o['orderId'] as string, o]));
}

/* ─────────────── one slow answer holds nothing ─────────────── */

describe('a Shop+ that never answers holds no other parcel', () => {
  it("another supplier's « prêt » reaches Séra within the 10 s limit and a small margin, and the held message is tried again on the ladder", async () => {
    const dir = dossier('lent');
    const X = 'ord-fils-1-tenue';
    const Y = 'ord-fils-2-voisine';
    shopTenues.add(`${X}:fulfillment.accepted.v1`);
    const m = allumer(dir, { sera: true, shop: true });
    try {
      const codeA = await fournisseur(m, SUP_A, PV_A, 5);
      const codeB = await fournisseur(m, SUP_B, PV_B, 5);
      await commande(m, X, PV_A);
      await accepter(m, codeA, X);
      await attendreQue(() => chezShop(X).length >= 1, 8_000);
      expect(chezShop(X), 'the walk is out, waiting on Shop+ for the held message').toHaveLength(1);
      const premier = chezShop(X)[0]!.at;

      await commande(m, Y, PV_B);
      await accepter(m, codeB, Y);
      await pret(m, codeB, Y, PV_B);

      await attendreQue(() => chezSera(Y).length >= 1 && chezShop(X).length >= 2, 25_000);
      expect(chezSera(Y), "the other supplier's « prêt » never reached Séra: one silent answer held the whole walk").toHaveLength(1);
      expect(chezSera(Y)[0]!.at - premier, 'it left within the 10 s limit and a small margin').toBeLessThanOrEqual(11_500);
      expect(chezShop(X).length, 'the held message is tried again').toBeGreaterThanOrEqual(2);
      const ecart = chezShop(X)[1]!.at - premier;
      expect(ecart, 'the first try waited its limit before giving up').toBeGreaterThanOrEqual(9_500);
      expect(ecart, "then the ladder's first rung, not a faster retry").toBeLessThanOrEqual(14_000);
      // Control: the other supplier's messages each arrived once, answered.
      expect(chezShop(Y, 'fulfillment.accepted.v1').map((r) => r.status)).toEqual([200]);
      expect(chezShop(Y, 'fulfillment.ready.v1').map((r) => r.status)).toEqual([200]);
      expect(chezSera(Y).map((r) => r.status)).toEqual([200]);
      for (const fait of ['accepted', 'ready', 'sera_ready']) await attendreLivree(dir, `progressoutbox:${Y}:${fait}`, 5_000);
    } finally {
      shopTenues.clear();
      lacherTout();
      await eteindre(m);
    }
    // THE BOOK: the held message still waits, with its pointer; the other's are delivered.
    expect(lireRangee(dir, `progressoutbox:${X}:accepted`)).toMatchObject({ status: 'pending', attempts: expect.any(Number) });
    expect(lireRangee(dir, `progressoutbox:${X}:accepted`)!['attempts'] as number).toBeGreaterThanOrEqual(1);
    expect(lireRangee(dir, `progresspending:${X}:accepted`)).toBe(1);
    for (const fait of ['accepted', 'ready', 'sera_ready']) {
      expect(lireRangee(dir, `progressoutbox:${Y}:${fait}`), fait).toMatchObject({ status: 'delivered' });
    }
  }, 60_000);
});

/* ─────────────── one line per neighbour ─────────────── */

/**
 * DEUX-FILES-1 — the book's messages left one by one, whoever they were for.
 * With Shop+ silent, each of its waiting messages held the round for its 10 s:
 * 8 of them kept a parcel's « prêt » from Séra for more than a minute. Each
 * neighbour now has its own line, and a round starts no new send after its
 * first 2 s, so a « prêt » written while a round is out waits for that round
 * only, however many messages stand in Shop+'s line.
 */
describe('DEUX-FILES-1 — a neighbour that stops answering holds its own line only', () => {
  const SILENCE = Array.from({ length: 8 }, (_, i) => `ord-files-${i + 1}-muette`);

  it('8 messages wait on a silent Shop+: a « prêt » pressed then reaches Séra within one round, and Shop+ is asked for 3 orders at a time at most', async () => {
    const dir = dossier('files');
    const Z = 'ord-files-9-prete';
    for (const o of [...SILENCE, Z]) for (const n of ['accepted', 'ready']) shopTenues.add(`${o}:fulfillment.${n}.v1`);
    const m = allumer(dir, { sera: true, shop: true });
    try {
      const code = await fournisseur(m, SUP_A, PV_A, 20);
      for (const o of [...SILENCE, Z]) await commande(m, o, PV_A);
      for (const o of SILENCE) await accepter(m, code, o);
      await attendreQue(() => SILENCE.some((o) => chezShop(o).length >= 1), 8_000);
      // Two rounds in, so the line is really standing behind a silent Shop+.
      await attendreQue(() => SILENCE.filter((o) => chezShop(o).length >= 1).length >= 4, 25_000);

      await accepter(m, code, Z);
      await pret(m, code, Z, PV_A);
      const presse = Date.now();
      await attendreQue(() => chezSera(Z).length >= 1, 40_000);
      expect(chezSera(Z).map((r) => r.status), 'the parcel is announced to Séra').toEqual([200]);
      expect(chezSera(Z)[0]!.at - presse, 'within one round of the silent neighbour, not its whole line').toBeLessThanOrEqual(13_000);

      // Every order's message is tried in its turn: the first ones, due again, do not pass before those never tried.
      await attendreQue(() => SILENCE.every((o) => chezShop(o).length >= 1), 40_000);
      expect(SILENCE.filter((o) => chezShop(o).length === 0), 'an order whose message was never tried').toEqual([]);
      // Taken and not answered, a call stays out its 10 s: no more than 3 start within any 9 s.
      const departs = [...SILENCE, Z].flatMap((o) => chezShop(o).map((r) => r.at)).sort((a, b) => a - b);
      for (const t of departs) {
        expect(departs.filter((x) => x >= t && x < t + 9_000).length, 'calls out to Shop+ at once').toBeLessThanOrEqual(3);
      }
    } finally {
      shopTenues.clear();
      lacherTout();
      await eteindre(m);
    }
  }, 120_000);

  it('a silent Séra holds no message to Shop+, and one order\'s « accepté » still reaches Shop+ before its « prêt »', async () => {
    const dir = dossier('files-sera');
    const S1 = 'ord-files-s1';
    const S2 = 'ord-files-s2';
    const S3 = 'ord-files-s3';
    for (const o of [S1, S2, S3]) seraToujours.set(o, TENIR);
    const m = allumer(dir, { sera: true, shop: true });
    try {
      const code = await fournisseur(m, SUP_A, PV_A, 20);
      for (const o of [S1, S2, S3]) await commande(m, o, PV_A);
      for (const o of [S1, S2]) {
        await accepter(m, code, o);
        await pret(m, code, o, PV_A);
      }
      await attendreQue(() => chezSera(S1).length >= 1, 8_000);
      const tenu = Date.now();
      // Both are written while the round is out, so the next one takes both; and
      // Shop+ now needs a second to answer: « prêt » must wait for that answer.
      shopLente = 1_000;
      await accepter(m, code, S3);
      await pret(m, code, S3, PV_A);
      await attendreQue(() => chezShop(S3, 'fulfillment.ready.v1').length >= 1, 30_000);
      expect(chezShop(S3, 'fulfillment.ready.v1')[0]!.at - tenu).toBeLessThanOrEqual(14_000);
      expect(chezShop(S3, 'fulfillment.ready.v1')[0]!.at - chezShop(S3, 'fulfillment.accepted.v1')[0]!.at, '« prêt » left beside « accepté », not after it').toBeGreaterThanOrEqual(900);
      for (const o of [S1, S2, S3]) {
        expect(chezShop(o).map((r) => [r.name, r.status]), o).toEqual([
          ['fulfillment.accepted.v1', 200],
          ['fulfillment.ready.v1', 200],
        ]);
      }
    } finally {
      shopLente = 0;
      for (const o of [S1, S2, S3]) seraToujours.delete(o);
      for (const l of lachersSera.splice(0)) l();
      await eteindre(m);
    }
  }, 60_000);

  it('a neighbour that is only slow: what a round leaves behind goes in the next one, by itself', async () => {
    const dir = dossier('files-lente');
    const LENTES = Array.from({ length: 8 }, (_, i) => `ord-files-lente-${i + 1}`);
    shopLente = 1_500;
    const m = allumer(dir, { sera: true, shop: true });
    try {
      const code = await fournisseur(m, SUP_A, PV_A, 20);
      for (const o of LENTES) await commande(m, o, PV_A);
      for (const o of LENTES) await accepter(m, code, o);
      // No send fails and nothing more is written: only the round itself can ask for the next.
      await attendreQue(() => LENTES.every((o) => chezShop(o).length >= 1), 20_000);
      expect(LENTES.filter((o) => chezShop(o).length !== 1), 'left behind, or sent twice').toEqual([]);
    } finally {
      shopLente = 0;
      await eteindre(m);
    }
  }, 60_000);
});

/* ─────────────── the message to Séra is never set aside ─────────────── */

describe('the readiness message to Séra is never set aside', () => {
  it('a Séra 400 is one failed try: the book keeps the message waiting with its reason and its pointer, no line says it was set aside, and the next try delivers it', async () => {
    const dir = dossier('refus');
    const V = mintee(201);
    const cle = `progressoutbox:${V}:sera_ready`;
    // The second try is held, so the book is read between the 400 and the 200 whatever the timing.
    planSera.set(V, [400, TENIR]);
    const lignes: string[] = [];
    let m = allumer(dir, { sera: true, shop: true, lignes });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, V, PV_A);
    await accepter(m, code, V);
    await pret(m, code, V, PV_A);
    const siennes = (): Json[] => lignesDe(lignes).filter((l) => l['msg'] === 'outbox_undelivered' && l['orderId'] === V);
    await attendreQue(() => siennes().length >= 1, 8_000);
    await eteindre(m);
    expect(chezSera(V)[0]?.status, 'Séra refused the first try').toBe(400);
    expect(siennes()).toEqual([expect.objectContaining({ outbox: 'sera', attempts: 1, status: 400 })]);
    expect(siennes()[0]).not.toHaveProperty('parked');
    // THE BOOK, after the 400 and before the 200: waiting, the refusal written on it, its pointer kept.
    expect(lireRangee(dir, cle), 'a refused readiness message was set aside').toMatchObject({
      status: 'pending', target: 'sera', reason: 'refused_by_consumer', attempts: 1, firstAttemptAt: expect.any(Number),
    });
    expect(lireRangee(dir, `progresspending:${V}:sera_ready`), 'its pointer is kept').toBe(1);

    planSera.delete(V); // the held answer, if the walk got that far, went with the stopped Worker
    m = allumer(dir, { sera: true, shop: true });
    try {
      await attendreQue(() => chezSera(V).some((r) => r.status === 200), 10_000);
      expect(chezSera(V).filter((r) => r.status !== TENIR).map((r) => r.status), 'the next try never came').toEqual([400, 200]);
      await attendreLivree(dir, cle, 5_000);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, cle)).toMatchObject({ status: 'delivered' });
    expect(lireRangee(dir, `progresspending:${V}:sera_ready`), 'delivered, it no longer waits').toBeUndefined();
  }, 40_000);

  it('« prêt » pressed again sends a waiting readiness message at once, not at its next rung', async () => {
    const dir = dossier('relance');
    const V = mintee(202);
    planSera.set(V, [503, 503, 503]);
    const m = allumer(dir, { sera: true, shop: true });
    let quatrieme: number | undefined;
    let appui = 0;
    try {
      const code = await fournisseur(m, SUP_A, PV_A, 5);
      await commande(m, V, PV_A);
      await accepter(m, code, V);
      const corps = await pret(m, code, V, PV_A);
      // Tries at 0, 1 s and 6 s; the next rung is 30 s after the third.
      await attendreQue(() => chezSera(V).length >= 3, 15_000);
      expect(chezSera(V).map((r) => r.status)).toEqual([503, 503, 503]);

      appui = Date.now();
      const encore = await appel(m, 'POST', '/fulfillment/ready', code, corps);
      expect(encore.status, encore.text).toBe(200);
      expect(encore.json['status']).toBe('already_ready');
      await attendreQue(() => chezSera(V).length >= 4, 5_000);
      quatrieme = chezSera(V)[3]?.at;
      expect(quatrieme, 'pressing « prêt » again did not wake the waiting message').toBeDefined();
      expect(quatrieme! - appui).toBeLessThanOrEqual(5_000);
      expect(chezSera(V)[3]!.status).toBe(200);
      await attendreLivree(dir, `progressoutbox:${V}:sera_ready`, 5_000);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, `progressoutbox:${V}:sera_ready`)).toMatchObject({ status: 'delivered', attempts: 4 });
  }, 40_000);

  it('a readiness message an older build set aside waits again on the next wake of a new release, and reaches Séra', async () => {
    const dir = dossier('ancien');
    const V = mintee(203);
    const U = mintee(204);
    const cle = `progressoutbox:${V}:sera_ready`;

    // 1 · The message, composed by the Worker's own code while Séra's door is not wired: it waits.
    const avant: string[] = [];
    let m = allumer(dir, { sera: false, shop: true, lignes: avant });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, V, PV_A);
    await accepter(m, code, V);
    await pret(m, code, V, PV_A);
    const nonCablee = (l: Json): boolean => l['msg'] === 'outbox_undelivered' && l['outbox'] === 'sera' && l['orderId'] === V;
    await attendreQue(() => lignesDe(avant).some(nonCablee), 10_000);
    await eteindre(m);
    const rangee = lireRangee(dir, cle);
    expect(rangee).toMatchObject({ status: 'pending', target: 'sera', event: { orderId: V, ready: true } });

    // 2 · As an older build left it: set aside after a refusal, its pointer gone.
    //     The release marker is deleted too: in tests the release is always
    //     'dev', so this is how a NEW release's first wake is made to happen.
    expect(planter(dir, cle, (r) => ({ ...r, status: 'unsendable', reason: 'refused_by_consumer', attempts: (r['attempts'] as number) + 1, nextAttemptAt: 0 })), 'the anchor must match once').toBe(1);
    expect(effacer(dir, `progresspending:${V}:sera_ready`), 'its pointer, once').toBe(1);
    expect(effacer(dir, 'progresspending-bati'), 'the release marker, once').toBe(1);
    expect(lireRangee(dir, cle)).toMatchObject({ status: 'unsendable', reason: 'refused_by_consumer' });

    // 3 · Revived with Séra wired; another order's « accepté » wakes the walk.
    m = allumer(dir, { sera: true, shop: true });
    try {
      await commande(m, U, PV_A);
      await accepter(m, code, U);
      await attendreQue(() => chezSera(V).length >= 1, 10_000);
      expect(chezSera(V).map((r) => r.status), 'the message set aside by an older build never reached Séra').toEqual([200]);
      await attendreLivree(dir, cle, 5_000);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, cle)).toMatchObject({ status: 'delivered', target: 'sera' });
  }, 60_000);
});

/* ─────────────── a message to Shop+ is never set aside ─────────────── */

describe('MESSAGES-SHOP-ECHELLE — « accepté » and « prêt » refused by Shop+ are never set aside', () => {
  it('a Shop+ refusal (404, 400) is one failed try: each message waits with its reason and its pointer, no line says it was set aside, and the next try delivers it', async () => {
    const dir = dossier('refus-shop');
    const V = mintee(205);
    const accepte = `${V}:fulfillment.accepted.v1`;
    const prete = `${V}:fulfillment.ready.v1`;
    // The second tries are held, so the book is read between the refusal and the delivery whatever the timing.
    planShop.set(accepte, [404, 'tenu']);
    planShop.set(prete, [400, 'tenu']);
    const lignes: string[] = [];
    let m = allumer(dir, { sera: true, shop: true, lignes });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, V, PV_A);
    await accepter(m, code, V);
    await pret(m, code, V, PV_A);
    const siennes = (): Json[] => lignesDe(lignes).filter((l) => l['msg'] === 'outbox_undelivered' && l['orderId'] === V && l['outbox'] === 'storefront');
    await attendreQue(() => siennes().length >= 2, 8_000);
    await eteindre(m);
    expect(chezShop(V, 'fulfillment.accepted.v1')[0]?.status, 'Shop+ refused the first « accepté »').toBe(404);
    expect(chezShop(V, 'fulfillment.ready.v1')[0]?.status, 'Shop+ refused the first « prêt »').toBe(400);
    expect(siennes().map((l) => [l['level'], l['attempts'], l['status']]).sort()).toEqual([['warn', 1, 400], ['warn', 1, 404]]);
    for (const l of siennes()) expect(l, 'a line says the message was set aside').not.toHaveProperty('parked');
    // THE BOOK, after the refusals and before the deliveries: waiting, the refusal written on it, its pointer kept.
    for (const fait of ['accepted', 'ready']) {
      expect(lireRangee(dir, `progressoutbox:${V}:${fait}`), `a refused « ${fait} » was set aside`).toMatchObject({
        status: 'pending', reason: 'refused_by_consumer', attempts: 1, firstAttemptAt: expect.any(Number),
      });
      expect(lireRangee(dir, `progresspending:${V}:${fait}`), `the pointer of « ${fait} » is kept`).toBe(1);
    }

    planShop.delete(accepte);
    planShop.delete(prete);
    m = allumer(dir, { sera: true, shop: true });
    try {
      await attendreQue(() => chezShop(V).filter((r) => r.status === 200).length >= 2, 15_000);
      await attendreLivree(dir, `progressoutbox:${V}:accepted`, 5_000);
      await attendreLivree(dir, `progressoutbox:${V}:ready`, 5_000);
    } finally {
      await eteindre(m);
    }
    for (const fait of ['accepted', 'ready']) {
      expect(lireRangee(dir, `progressoutbox:${V}:${fait}`), `the next try never delivered « ${fait} »`).toMatchObject({ status: 'delivered' });
      expect(lireRangee(dir, `progresspending:${V}:${fait}`), 'delivered, it no longer waits').toBeUndefined();
    }
  }, 60_000);

  it('a Shop+ message an older build set aside waits again on the next wake of a new release and reaches Shop+; one composed outside the canon stays aside', async () => {
    const dir = dossier('ancien-shop');
    const V = mintee(206);
    const W = mintee(207);
    const U = mintee(208);

    // 1 · Composed by the Worker's own code while Shop+'s door is not wired: both wait.
    let m = allumer(dir, { sera: true, shop: false });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    for (const o of [V, W]) {
      await commande(m, o, PV_A);
      await accepter(m, code, o);
    }
    // The release's first wake has run (its marker is written) before the stop, or step 2 has no marker to take away.
    await attendreQue(() => lireEnMarche(dir, 'progresspending-bati') !== undefined, 10_000);
    await eteindre(m);
    expect(lireRangee(dir, `progressoutbox:${V}:accepted`)).toMatchObject({ status: 'pending', event: { payload: { orderId: V } } });

    // 2 · As an older build left them: V set aside after a refusal; W composed
    //     outside the canon at its birth (no event kept). Pointers gone, and the
    //     release marker — in tests the release is always 'dev', so this is how
    //     a NEW release's first wake is made to happen.
    expect(planter(dir, `progressoutbox:${V}:accepted`, (r) => ({ ...r, status: 'unsendable', reason: 'refused_by_consumer', nextAttemptAt: 0 })), 'the anchor must match once').toBe(1);
    expect(planter(dir, `progressoutbox:${W}:accepted`, ({ event: _sans, ...r }) => ({ ...r, status: 'unsendable', reason: 'not_canonical', attempts: 0, nextAttemptAt: 0 })), 'the anchor must match once').toBe(1);
    for (const o of [V, W]) expect(effacer(dir, `progresspending:${o}:accepted`), `the pointer of ${o}, once`).toBe(1);
    expect(effacer(dir, 'progresspending-bati'), 'the release marker, once').toBe(1);

    // 3 · Shop+ wired; another order's « accepté » wakes the walk.
    m = allumer(dir, { sera: true, shop: true });
    try {
      await commande(m, U, PV_A);
      await accepter(m, code, U);
      await attendreQue(() => chezShop(V).length >= 1 && chezShop(U).length >= 1, 10_000);
      expect(chezShop(V).map((r) => r.status), 'the message set aside by an older build never reached Shop+').toEqual([200]);
      await attendreLivree(dir, `progressoutbox:${V}:accepted`, 5_000);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, `progressoutbox:${V}:accepted`)).toMatchObject({ status: 'delivered', reason: 'refused_by_consumer' });
    expect(lireRangee(dir, `progressoutbox:${W}:accepted`), 'a message composed outside the canon was put back on the ladder').toMatchObject({ status: 'unsendable', reason: 'not_canonical' });
    expect(lireRangee(dir, `progresspending:${W}:accepted`)).toBeUndefined();
    expect(chezShop(W), 'a message composed outside the canon was sent').toEqual([]);
  }, 60_000);

  it('a Shop+ row an older build set aside, read before any wake: the board says it is still tried', async () => {
    const dir = dossier('ancienne-garee-shop');
    const V = mintee(209);
    let m = allumer(dir, { sera: true, shop: false });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, V, PV_A);
    await accepter(m, code, V);
    // The release's first wake has run (its marker is written) before the stop: the next life sweeps nothing, so its board reads the row as planted.
    await attendreQue(() => lireEnMarche(dir, 'progresspending-bati') !== undefined, 10_000);
    await eteindre(m);

    // As an older build left it: set aside after a refusal two hours ago, its pointer gone.
    const premier = Date.now() - 2 * HEURE;
    expect(planter(dir, `progressoutbox:${V}:accepted`, (r) => ({ ...r, status: 'unsendable', reason: 'refused_by_consumer', firstAttemptAt: premier })), 'the anchor must match once').toBe(1);
    expect(effacer(dir, `progresspending:${V}:accepted`), 'its pointer, once').toBe(1);

    m = allumer(dir, { sera: true, shop: true });
    try {
      const page = await carnet(m, true);
      expect(page.get(V)!['undelivered'], 'a refused « accepté » is re-filed at the next wake: it is still tried').toEqual([
        { to: 'shop-plus', fact: 'accepted', since: new Date(premier).toISOString(), retrying: true },
      ]);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, `progressoutbox:${V}:accepted`), 'read before any wake: the row is as the older build left it').toMatchObject({ status: 'unsendable' });
  }, 60_000);
});

/* ─────────────── the founder sees a message that did not get through ─────────────── */

describe("the founder's board line names a message still not delivered past one hour", () => {
  const dir = dossier('carnet');
  const L = 'ord-fils-c-late';
  const E = 'ord-fils-c-early';
  const D = 'ord-fils-c-delivered';
  const N = 'ord-fils-c-nothing';
  const P = 'ord-fils-c-parked';
  const Q = 'ord-fils-c-old';
  /** Its id begins with P's and sorts last on the page: the page must still find P's messages. */
  const P2 = 'ord-fils-c-parked-2';
  const TOUS = [L, E, D, N, P, Q, P2];
  let code = '';
  let pretL = 0;
  const avantArret = new Map<string, string>();

  it('a message that failed carries the moment of its first failed try, kept through the next tries; one delivered at once carries none', async () => {
    seraToujours.set(L, 503);
    seraToujours.set(E, 503);
    shopInconnues.add(P);
    shopInconnues.add(Q);
    const m = allumer(dir, { sera: true, shop: true });
    try {
      code = await fournisseur(m, SUP_A, PV_A, 20);
      for (const o of TOUS) await commande(m, o, PV_A);
      for (const o of [L, E, D, P, Q]) await accepter(m, code, o);
      pretL = Date.now();
      for (const o of [L, E, D]) await pret(m, code, o, PV_A);
      await attendreQue(
        () =>
          chezSera(L).length >= 2 && chezSera(E).length >= 1 && chezSera(D).length >= 1 &&
          chezShop(D).length >= 2 && chezShop(P).length >= 1 && chezShop(Q).length >= 1,
        15_000,
      );
      expect(chezSera(L).length).toBeGreaterThanOrEqual(2);
      expect(chezSera(D).map((r) => r.status)).toEqual([200]);
      // MESSAGES-SHOP-ECHELLE — a refused « accepté » is tried again on the ladder: every try so far was refused.
      for (const o of [P, Q]) {
        expect(chezShop(o).length, `${o} never reached Shop+`).toBeGreaterThanOrEqual(1);
        expect(chezShop(o).map((r) => r.status).filter((s) => s !== 404), o).toEqual([]);
      }
      await pause(500);
      const page = await carnet(m, true);
      for (const o of TOUS) avantArret.set(o, JSON.stringify(page.get(o)));
    } finally {
      await eteindre(m);
    }
    const l = lireRangee(dir, `progressoutbox:${L}:sera_ready`)!;
    expect(l, 'a failed readiness message carries no time of its first failed try').toHaveProperty('firstAttemptAt');
    expect(l['firstAttemptAt'] as number).toBeGreaterThanOrEqual(pretL - 1_000);
    expect(l['firstAttemptAt'] as number, 'kept from the first try, not moved by the next').toBeLessThanOrEqual(chezSera(L)[0]!.at);
    expect(lireRangee(dir, `progressoutbox:${P}:accepted`), 'a refused Shop+ message carries the time of its one try').toHaveProperty('firstAttemptAt');
    expect(lireRangee(dir, `progressoutbox:${D}:sera_ready`)).not.toHaveProperty('firstAttemptAt');
    expect(lireRangee(dir, `progressoutbox:${D}:accepted`)).not.toHaveProperty('firstAttemptAt');
  }, 60_000);

  let page = new Map<string, Json>();
  let livre = new Map<string, Json>();

  it('past one hour: the late message shows on that order only — to whom, which, since when, and whether it is still tried', async () => {
    const maintenant = Date.now();
    const depuis = (ms: number): string => new Date(ms).toISOString();
    const vieux = depuis(maintenant - 3 * HEURE);
    expect(planter(dir, `progressoutbox:${L}:sera_ready`, (r) => ({ ...r, firstAttemptAt: maintenant - 61 * MINUTE }))).toBe(1);
    expect(planter(dir, `progressoutbox:${E}:sera_ready`, (r) => ({ ...r, firstAttemptAt: maintenant - 59 * MINUTE }))).toBe(1);
    expect(planter(dir, `progressoutbox:${D}:sera_ready`, (r) => ({ ...r, firstAttemptAt: maintenant - 120 * MINUTE }))).toBe(1);
    expect(planter(dir, `progressoutbox:${P}:accepted`, (r) => ({ ...r, firstAttemptAt: maintenant - 90 * MINUTE }))).toBe(1);
    // A row written before rows carried a first-try time: its fact's own instant stands in.
    expect(planter(dir, `progressoutbox:${Q}:accepted`, (r) => {
      const { firstAttemptAt: _sans, ...reste } = r;
      const ev = reste['event'] as { envelope: Json; payload: Json };
      return { ...reste, event: { ...ev, envelope: { ...ev.envelope, serverTime: vieux }, payload: { ...ev.payload, at: vieux } } };
    })).toBe(1);
    expect(lireRangee(dir, `progressoutbox:${Q}:accepted`)).toMatchObject({ status: 'pending', reason: 'refused_by_consumer', event: { payload: { orderId: Q, at: vieux } } });
    expect(lireRangee(dir, `progressoutbox:${Q}:accepted`)).not.toHaveProperty('firstAttemptAt');

    const m = allumer(dir, { sera: true, shop: true });
    try {
      page = await carnet(m, true);
      livre = await carnet(m, false);
    } finally {
      await eteindre(m);
    }

    expect(page.get(L)!['undelivered'], 'the late readiness message is not on his board line').toEqual([
      { to: 'sera', fact: 'ready', since: depuis(maintenant - 61 * MINUTE), retrying: true },
    ]);
    expect(page.get(P)!['undelivered']).toEqual([
      { to: 'shop-plus', fact: 'accepted', since: depuis(maintenant - 90 * MINUTE), retrying: true },
    ]);
    expect(page.get(Q)!['undelivered']).toEqual([{ to: 'shop-plus', fact: 'accepted', since: vieux, retrying: true }]);
  }, 60_000);

  it('control: the same line on a page and on the whole book, and a line with nothing late past one hour unchanged byte for byte', () => {
    expect(page.size, 'the board was read').toBe(TOUS.length);
    for (const o of TOUS) {
      expect(JSON.stringify(livre.get(o)), `${o}: the whole book and a page disagree`).toBe(JSON.stringify(page.get(o)));
    }
    for (const o of [E, D, N, P2]) {
      expect(page.get(o), o).not.toHaveProperty('undelivered');
      expect(JSON.stringify(page.get(o)), `${o}: a line with nothing late must not change`).toBe(avantArret.get(o));
    }
  });
});

/* ─────────────── the founder's alerts: every late line, in one read ─────────────── */

describe('MESSAGES-SHOP-ECHELLE — GET /fulfillment/retards lists every message late past the hour, exactly as the board names it', () => {
  it('oldest first, each entry its order’s board line plus its order, the founder’s own cancel named; nothing early, nothing delivered; his key alone', async () => {
    const dir = dossier('retards');
    const LS = mintee(401); // « prêt » that Séra keeps refusing (503)
    const PA = mintee(402); // « accepté » for an order Shop+ does not know
    const RF = mintee(403); // cancelled by the founder, its refusal not yet taken by Shop+
    const EA = mintee(404); // late by 59 minutes only
    const DL = mintee(405); // delivered at once
    seraToujours.set(LS, 503);
    for (const o of [PA, RF, EA]) shopInconnues.add(o);
    let m = allumer(dir, { sera: true, shop: true });
    let code = '';
    try {
      code = await fournisseur(m, SUP_A, PV_A, 20);
      for (const o of [LS, PA, RF, EA, DL]) await commande(m, o, PV_A);
      for (const o of [LS, PA, EA, DL]) await accepter(m, code, o);
      await pret(m, code, LS, PV_A);
      const annule = await appel(m, 'POST', '/fulfillment/order/annuler', OPS_SECRET, { orderId: RF });
      expect(annule.json, annule.text).toMatchObject({ ok: true, status: 'annulee' });
      await attendreQue(
        () => chezSera(LS).length >= 1 && chezShop(PA).length >= 1 && chezShop(RF).length >= 1 && chezShop(EA).length >= 1 &&
          chezShop(DL).some((r) => r.status === 200),
        15_000,
      );
      await attendreLivree(dir, `progressoutbox:${DL}:accepted`, 5_000);
    } finally {
      await eteindre(m);
    }

    const maintenant = Date.now();
    const depuis = (ms: number): string => new Date(ms).toISOString();
    for (const [cle, il] of [
      [`progressoutbox:${LS}:sera_ready`, 61 * MINUTE],
      [`progressoutbox:${PA}:accepted`, 90 * MINUTE],
      [`progressoutbox:${RF}:rejected`, 150 * MINUTE],
      [`progressoutbox:${EA}:accepted`, 59 * MINUTE],
      [`progressoutbox:${DL}:accepted`, 300 * MINUTE],
    ] as const) {
      expect(planter(dir, cle, (r) => ({ ...r, firstAttemptAt: maintenant - il })), cle).toBe(1);
    }

    m = allumer(dir, { sera: true, shop: true });
    try {
      const page = await carnet(m, true);
      const r = await appel(m, 'GET', '/fulfillment/retards', OPS_SECRET);
      expect(r.status, r.text).toBe(200);
      expect(r.json).toEqual({
        retards: [
          { orderId: RF, to: 'shop-plus', fact: 'rejected', since: depuis(maintenant - 150 * MINUTE), retrying: true, refusPar: 'fondateur' },
          { orderId: PA, to: 'shop-plus', fact: 'accepted', since: depuis(maintenant - 90 * MINUTE), retrying: true },
          { orderId: LS, to: 'sera', fact: 'ready', since: depuis(maintenant - 61 * MINUTE), retrying: true },
        ],
        total: 3,
        ecrans: [],
      });
      // Each entry is its order's board line, word for word.
      for (const e of r.json['retards'] as Json[]) {
        const { orderId, refusPar, ...ligne } = e;
        expect(page.get(orderId as string)!['undelivered'], String(orderId)).toContainEqual(ligne);
        expect(refusPar, String(orderId)).toBe((page.get(orderId as string)!['fulfillment'] as Json | undefined)?.['refusPar']);
      }
      for (const o of [EA, DL]) expect(page.get(o), o).not.toHaveProperty('undelivered');

      // His key alone: none, a wrong one, the supplier's code, the intake secret — the one uniform 401.
      for (const cle of ['', 'mauvaise-cle', code, FULFILL_SECRET]) {
        const refus = await appel(m, 'GET', '/fulfillment/retards', cle);
        expect([refus.status, refus.json], cle === '' ? '(none)' : cle).toEqual([401, { error: 'unauthorized' }]);
      }
    } finally {
      await eteindre(m);
    }
  }, 60_000);
});

/* ─────────────── a row an older build left ─────────────── */

describe('a row an older build left keeps its first send on the board', () => {
  it('a failing row with no first-try time keeps its fact’s instant through its next failed try: the late line still names it, since that instant', async () => {
    const dir = dossier('ancienne-date');
    const W = mintee(301);
    const U = mintee(302);
    const cle = `progressoutbox:${W}:sera_ready`;
    seraToujours.set(W, 503);
    let m = allumer(dir, { sera: true, shop: true });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, W, PV_A);
    await accepter(m, code, W);
    await pret(m, code, W, PV_A);
    // Séra hears the try before the Worker books its failure: stop only once the book holds that failed try.
    await attendreQue(() => chezSera(W).length >= 1 && ((lireEnMarche(dir, cle)?.['attempts'] as number | undefined) ?? 0) >= 1, 8_000);
    await eteindre(m);

    // As an older build left it: failing, no first-try time, its fact dated two hours ago, due now.
    const fait = new Date(Date.now() - 2 * HEURE).toISOString();
    expect(planter(dir, cle, (r) => {
      const { firstAttemptAt: _sans, ...reste } = r;
      return { ...reste, event: { ...(reste['event'] as Json), asOf: fait }, nextAttemptAt: 0 };
    }), 'the anchor must match once').toBe(1);
    const plantee = lireRangee(dir, cle)!;
    expect(plantee).toMatchObject({ status: 'pending', target: 'sera', event: { orderId: W, asOf: fait } });
    expect(plantee).not.toHaveProperty('firstAttemptAt');
    const essais = plantee['attempts'] as number;
    expect(essais, 'it has failed before').toBeGreaterThanOrEqual(1);

    // Revived; another order's « accepté » wakes the walk, and the row fails once more.
    const recus = chezSera(W).length;
    m = allumer(dir, { sera: true, shop: true });
    try {
      await commande(m, U, PV_A);
      await accepter(m, code, U);
      await attendreQue(() => ((lireEnMarche(dir, cle)?.['attempts'] as number | undefined) ?? 0) > essais, 15_000);
      expect(chezSera(W).length, 'one more try reached Séra').toBeGreaterThan(recus);
      const page = await carnet(m, true);
      expect(page.get(W)!['undelivered'], 'the late line vanished, or moved its first send to this try').toEqual([
        { to: 'sera', fact: 'ready', since: fait, retrying: true },
      ]);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, cle)!['firstAttemptAt'], 'its first send is its fact’s instant').toBe(Date.parse(fait));
  }, 60_000);

  it('a Séra row an older build set aside, read before any wake: the board says it is still tried', async () => {
    const dir = dossier('ancienne-garee');
    const V = mintee(303);
    const cle = `progressoutbox:${V}:sera_ready`;
    seraToujours.set(V, 503);
    let m = allumer(dir, { sera: true, shop: true });
    const code = await fournisseur(m, SUP_A, PV_A, 5);
    await commande(m, V, PV_A);
    await accepter(m, code, V);
    await pret(m, code, V, PV_A);
    await attendreQue(() => chezSera(V).length >= 1, 8_000);
    await eteindre(m);

    // As an older build left it: set aside after a refusal two hours ago, its pointer gone.
    const premier = Date.now() - 2 * HEURE;
    expect(planter(dir, cle, (r) => ({ ...r, status: 'unsendable', reason: 'refused_by_consumer', firstAttemptAt: premier })), 'the anchor must match once').toBe(1);
    expect(effacer(dir, `progresspending:${V}:sera_ready`), 'its pointer, once').toBe(1);

    m = allumer(dir, { sera: true, shop: true });
    try {
      const page = await carnet(m, true);
      expect(page.get(V)!['undelivered'], 'a readiness message to Séra is never set aside: it is still tried').toEqual([
        { to: 'sera', fact: 'ready', since: new Date(premier).toISOString(), retrying: true },
      ]);
    } finally {
      await eteindre(m);
    }
    expect(lireRangee(dir, cle), 'read before any wake: the row is as the older build left it').toMatchObject({ status: 'unsendable' });
  }, 60_000);
});
