import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { ReadinessMessageV1Schema } from '@platform/contracts';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ REVEIL-2 — A WAKE ASKED FOR DURING THE OUTBOX WALK KEEPS ITS TURN ═══
 *
 * The whole book is one FulfillmentDO, and one alarm walks every waiting row,
 * from a list it reads once at its start. A readiness confirmed while that walk
 * waits on Séra writes its row and asks for a wake « now ». The walk, ending,
 * books the nearer of its own next retry and that wake, so the new fact leaves
 * as soon as the walk ends — and a sibling row on the ladder's 30-second rung
 * still waits its own turn (VERIFIER M5: a row's wait is its own).
 *
 * The real offer Worker under Miniflare. Séra is a local http origin answering
 * per order; Shop+ is the stand-in binding answering 200, as in
 * sera-readiness.e2e. The sibling reaches its rung by real refused tries, and
 * the walk is held open by network timing alone. What crossed is read at Séra's
 * door; each row's state is read from the Worker's own stored rows, with the
 * Worker stopped.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'reveil-pendant-tournee-'));
const WRITE_SECRET = 'test-offer-write-secret-rv02';
const FULFILL_SECRET = 'test-fulfillment-write-secret-rv02';
const OPS_SECRET = 'test-fulfillment-ops-secret-rv02';
const PROGRESS_SECRET = 'test-progress-write-secret-rv02';
const SERA_SECRET = 'test-sera-intake-secret-rv02';
const T0 = '2026-11-29T08:00:00.000Z';
const PV = 'pv-reveil-001';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PHOTO = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };

// The ids sort in this order, so in any one walk the sibling's row comes before the third order's.
/** Séra answers this order 503 every time: its row climbs the ladder. */
const LONGUE = 'ord-reveil-1-longue';
/** Séra holds this order's request open until the test lets it go, then answers 200. */
const TENUE = 'ord-reveil-2-tenue';
/** Confirmed while the walk waits on Séra for TENUE. */
const PENDANT = 'ord-reveil-3-pendant';
/** Confirmed while no walk is running. */
const TEMOIN = 'ord-reveil-4-temoin';

/** Every request Séra's door received, verbatim, with the instant it arrived. */
const versSera: { t: number; path: string; auth: string | null; body: string }[] = [];
let tenue: Promise<void> = Promise.resolve();
let seraServer: Server;
let seraBase = '';

const estPour = (body: string, orderId: string): boolean => body.includes(`"orderId":"${orderId}"`);
const postsFor = (orderId: string): number => versSera.filter((p) => estPour(p.body, orderId)).length;
const premierPour = (orderId: string) => versSera.find((p) => estPour(p.body, orderId));

let mf: Miniflare | undefined;
let code = '';

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      versSera.push({ t: Date.now(), path: req.url ?? '', auth: req.headers['authorization'] ?? null, body });
      const repondre = (status: number, json: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (estPour(body, LONGUE)) return repondre(503, { ok: false });
      if (estPour(body, TENUE)) {
        void tenue.then(() => {
          const r = porte(body);
          repondre(r.status, r.body);
        });
        return;
      }
      const r = porte(body);
      return repondre(r.status, r.body);
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;

  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    // SQLite-backed, as wrangler.toml declares the book: what getAlarm() answers
    // inside a running alarm is read on the backend production runs.
    durableObjects: {
      OFFER: { className: 'OfferDO', useSQLite: true },
      FULFILLMENT: { className: 'FulfillmentDO', useSQLite: true },
    },
    durableObjectsPersist: persist,
    bindings: {
      OFFER_WRITE_SECRET: WRITE_SECRET,
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      PROGRESS_WRITE_SECRET: PROGRESS_SECRET,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
    serviceBindings: {
      MEDIA_PHOTO: gardePhotos,
      STOREFRONT: async () => Response.json({ ok: true, status: 'recorded' }),
    },
  });
  const admis = await admettre(mf!, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  const seeded = await post('/offers', {
    commandId: 'seed-reveil-1',
    offerId: 'offer-reveil-1',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (réveil)',
      productCode: 'FASO-0218', facts: {}, category: 'fashion_bags_fabrics',
      zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
      eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
    },
    available: 10,
    asOf: T0,
  }, OPS_SECRET);
  expect(seeded.status, seeded.text).toBe(200);
});

afterAll(async () => {
  await mf?.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown, bearer: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

/** The whole real path: Shop+'s paid order, his acceptance, a live challenge, his readiness. */
async function driveToReady(orderId: string): Promise<{ confirmedAt: string; challenge: string }> {
  const confirmed = await post('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
    },
  }, FULFILL_SECRET);
  expect(confirmed.status, confirmed.text).toBe(200);
  const accepted = await post('/fulfillment/accept', { orderId }, code);
  expect(accepted.status, accepted.text).toBe(200);
  const challenge = await post('/fulfillment/ready/challenge', { orderId }, code);
  expect(challenge.status, challenge.text).toBe(200);
  const ready = await post('/fulfillment/ready', {
    orderId, photoRef: PHOTO, readinessChallenge: challenge.json['challenge'],
    qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  }, code);
  expect(ready.status, ready.text).toBe(200);
  return { confirmedAt: ready.json['confirmedAt'] as string, challenge: challenge.json['challenge'] as string };
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Poll until the condition holds or the time runs out; the assertions after it decide. */
async function attendreQue(cond: () => boolean, ms: number): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await pause(20);
}

/** What reached Séra for this order: the canon readiness fact, and nothing seller-side. */
function octetsCanon(orderId: string, drive: { confirmedAt: string; challenge: string }): void {
  const recu = premierPour(orderId)!;
  expect(recu.path).toBe('/intake/readiness');
  expect(recu.auth).toBe(`Bearer ${SERA_SECRET}`);
  const fait = JSON.parse(recu.body) as unknown;
  const lu = ReadinessMessageV1Schema.safeParse(fait);
  expect(lu.success, `the readiness fact that crossed does not fit the canon: ${JSON.stringify(lu.error?.issues)}`).toBe(true);
  expect(fait).toEqual({ orderId, ready: true, asOf: drive.confirmedAt, supplierRef: SUPPLIER });
  for (const banni of ['srch-', 'readinessChallenge', 'dropCode', 'DropCode', drive.challenge, code]) {
    expect(recu.body, `« ${banni} » must never reach Séra`).not.toContain(banni);
  }
}

/* ─── The book: the Worker's own stored rows, read with the Worker stopped ─── */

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
function lireRangee(dir: string, cle: string): Record<string, unknown> | undefined {
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as RangeeKV[]) {
        if (r.key === cle) return deserialize(Buffer.from(r.value)) as Record<string, unknown>;
      }
    } finally {
      db.close();
    }
  }
  return undefined;
}
/** The book's word on one message while the Worker runs; false while the store is busy. */
function livreeEnMarche(dir: string, cle: string): boolean {
  try {
    return lireRangee(dir, cle)?.['status'] === 'delivered';
  } catch {
    return false;
  }
}

describe('REVEIL-2 — a readiness confirmed during the outbox walk leaves when that walk ends', () => {
  /** When the sibling's third refused try reached Séra: its 30-second rung starts here. */
  let troisieme = 0;

  it('the sibling row reaches the ladder\'s 30-second rung by three real refused tries (1 s, then 5 s apart)', async () => {
    await driveToReady(LONGUE);
    await attendreQue(() => postsFor(LONGUE) >= 3, 15_000);
    const essais = versSera.filter((p) => estPour(p.body, LONGUE)).map((p) => p.t);
    expect(essais, 'three refused tries reached Séra within 15 s').toHaveLength(3);
    expect(essais[1]! - essais[0]!, 'the first rung').toBeGreaterThanOrEqual(900);
    expect(essais[2]! - essais[1]!, 'the second rung').toBeGreaterThanOrEqual(4_500);
    troisieme = essais[2]!;
  });

  it('a readiness confirmed while no walk is running reaches Séra within 10 s, and the sibling still waits its turn', async () => {
    expect(postsFor(LONGUE)).toBe(3);
    const drive = await driveToReady(TEMOIN);
    await attendreQue(() => postsFor(TEMOIN) >= 1, 10_000);
    expect(postsFor(TEMOIN), 'the readiness fact reached Séra within 10 s').toBe(1);
    octetsCanon(TEMOIN, drive);
    expect(postsFor(LONGUE), 'the sibling was not tried before its own due time').toBe(3);
  });

  it('a readiness confirmed while the walk waits on Séra reaches Séra within 10 s of that walk ending; the sibling still waits its 30 s; the book agrees', async () => {
    expect(postsFor(LONGUE)).toBe(3);
    let lacher!: () => void;
    tenue = new Promise<void>((r) => { lacher = r; });
    try {
      await driveToReady(TENUE);
      await attendreQue(() => postsFor(TENUE) >= 1, 8_000);
      expect(postsFor(TENUE), 'the walk is out, waiting on Séra').toBe(1);

      const drive = await driveToReady(PENDANT);
      expect(postsFor(PENDANT), 'its row was written after the walk read its list').toBe(0);
      expect(postsFor(TENUE), 'the walk is still out on its one try').toBe(1);
      lacher();
      const relache = Date.now();

      await attendreQue(() => postsFor(PENDANT) >= 1, 10_000);
      expect(postsFor(PENDANT), 'the readiness confirmed during the walk reached Séra within 10 s of that walk ending').toBe(1);
      const arrivee = premierPour(PENDANT)!.t;
      expect(arrivee - relache).toBeLessThanOrEqual(10_000);
      expect(arrivee, 'and well inside the sibling\'s 30-second rung').toBeLessThan(troisieme + 30_000);
      expect(
        versSera.filter((p) => estPour(p.body, LONGUE) && p.t <= arrivee).length,
        'the sibling was not tried before its own due time',
      ).toBe(3);
      octetsCanon(PENDANT, drive);
    } finally {
      lacher();
    }

    // Séra has it before the book says so: stopped between the two, the Worker would leave the row waiting.
    await attendreQue(() => livreeEnMarche(persist, `progressoutbox:${PENDANT}:sera_ready`), 5_000);
    await mf!.dispose();
    mf = undefined;
    expect(lireRangee(persist, `progressoutbox:${PENDANT}:sera_ready`)).toMatchObject({ status: 'delivered', target: 'sera', attempts: 1 });
    expect(lireRangee(persist, `progressoutbox:${TENUE}:sera_ready`), 'the held try was one try, never timed out').toMatchObject({ status: 'delivered', target: 'sera', attempts: 1 });
    expect(lireRangee(persist, `progressoutbox:${LONGUE}:sera_ready`), 'the sibling waits on its own rung').toMatchObject({ status: 'pending', target: 'sera', attempts: 3 });
  });
});
