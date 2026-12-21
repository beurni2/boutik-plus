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
import { portePret } from './sera-pret.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * « PRÊT » PRESSED AGAIN WHILE THE READINESS MESSAGE IS OUT SENDS IT NOW.
 *
 * Pressed again, « prêt » makes a waiting readiness message to Séra due at
 * once. The background sender may be sending that very message at the time:
 * the book takes other requests while it waits on Séra. When that send comes
 * back failed, what it writes on the row is the copy it took out; a row
 * changed meanwhile is left as it is, so the press is never undone and the
 * message goes out on the next wake, not at the next rung of the ladder.
 *
 * The real offer Worker under Miniflare; Séra's intake is a real local http
 * origin that answers the first try 503, holds the second until the test lets
 * it answer 503, and holds the third; its door's own answer is the shared
 * « prêt » stand-in's (sera-pret.ts). The row is asked of the Worker's own
 * storage, read with it stopped — never of an answer.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'rearme-envoi-'));
const OPS = 'test-fulfillment-ops-secret-rearme';
const INTAKE = 'test-fulfillment-write-secret-rearme';
const PROGRESS = 'test-progress-write-secret-rearme';
const SERA = 'test-sera-intake-secret-rearme';
const T0 = '2026-12-08T08:00:00.000Z';
const PV = 'pv-rearme';
const ORDER = 'ord-rearme-1';
const LIGNE = `progressoutbox:${ORDER}:sera_ready`;

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function attendreQue(cond: () => boolean, ms: number): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await pause(20);
}

/** When each readiness try reached Séra. */
const essais: number[] = [];
let lacherDeuxieme: () => void = () => {};
const deuxiemeTenu = new Promise<void>((r) => {
  lacherDeuxieme = r;
});
let lacherTroisieme: () => void = () => {};
const troisiemeTenu = new Promise<void>((r) => {
  lacherTroisieme = r;
});
let seraServer: Server;
let mf: Miniflare | undefined;
let code = '';
let challenge = '';

async function appel(path: string, body: unknown, cle: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

const pret = () =>
  appel('/fulfillment/ready', {
    orderId: ORDER,
    photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: challenge, qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  }, code);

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
/** Every stored key with its row, as the runtime wrote it. Read with the Worker stopped. */
function rangees(dir: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const f of fichiersSous(dir).filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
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

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      // 200 here means « the door answers »: its answer is the shared stand-in's.
      const repondre = (status: number): void => {
        const r = status === 200 ? porte(Buffer.concat(chunks).toString('utf8')) : { status, body: { ok: false } };
        res.writeHead(r.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r.body));
      };
      if (req.url !== '/intake/readiness' || req.headers['authorization'] !== `Bearer ${SERA}`) return repondre(404);
      essais.push(Date.now());
      if (essais.length === 1) return repondre(503);
      if (essais.length === 2) return void deuxiemeTenu.then(() => repondre(503));
      if (essais.length === 3) return void troisiemeTenu.then(() => repondre(200));
      return repondre(200);
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS,
      SERA_INTAKE_BASE: `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`, SERA_INTAKE_SECRET: SERA,
    },
    serviceBindings: { MEDIA_PHOTO: gardePhotos, STOREFRONT: async () => Response.json({ ok: true, status: 'recorded' }) },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  code = admis.code;
  const seed = await appel('/offers', {
    commandId: 'seed-rearme', offerId: `offer-${PV}`,
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Pagne', productCode: 'RA-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 3, assets: PHOTOS, asOf: T0,
  }, OPS);
  expect(seed.status, seed.text).toBe(200);
  const paye = await appel('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId: ORDER, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  }, INTAKE);
  expect(paye.status, paye.text).toBe(200);
  expect((await appel('/fulfillment/accept', { orderId: ORDER }, code)).status).toBe(200);
  const ch = await appel('/fulfillment/ready/challenge', { orderId: ORDER }, code);
  expect(ch.status, ch.text).toBe(200);
  challenge = ch.json['challenge'] as string;
  const premier = await pret();
  expect(premier.status, premier.text).toBe(200);
}, 60_000);

afterAll(async () => {
  lacherDeuxieme();
  lacherTroisieme();
  await mf?.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('« prêt » pressed again while its readiness message is out', () => {
  it('the send that comes back failed never undoes the press: the row stays due now, and the message goes out on the next wake', async () => {
    // First try: Séra answers 503; the ladder's first rung brings the second, which Séra holds.
    await attendreQue(() => essais.length >= 2, 10_000);
    expect(essais.length, 'the second try never reached Séra').toBe(2);

    const encore = await pret();
    expect(`${encore.status} ${String(encore.json['status'])}`, encore.text).toBe('200 already_ready');

    lacherDeuxieme();
    const lache = Date.now();
    await attendreQue(() => essais.length >= 3, 4_000);
    expect(essais.length, 'the pressed message waited for the ladder\'s next rung').toBe(3);
    expect(essais[2]! - lache, 'it went out on the next wake').toBeLessThan(3_000);

    // The third try is held: the row is read as the press left it.
    await mf!.dispose();
    mf = undefined;
    const ligne = rangees(persist).get(LIGNE) as { status?: string; attempts?: number; nextAttemptAt?: number } | undefined;
    expect(ligne, 'ASK THE BOOK: the message row').toBeDefined();
    expect({ status: ligne!.status, attempts: ligne!.attempts, nextAttemptAt: ligne!.nextAttemptAt }, 'ASK THE BOOK: due now, the failed send written nowhere').toEqual({
      status: 'pending', attempts: 1, nextAttemptAt: 0,
    });
  }, 30_000);
});
