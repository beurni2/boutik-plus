import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * AN ORDER RETIRED WHILE ONE OF ITS MESSAGES IS BEING SENT STAYS RETIRED.
 *
 * The background sender reads a waiting message, sends it, then writes what
 * the try gave back on the message's row. « Retirer » can land while that send
 * is out (the book takes other requests while it waits on the far side): the
 * order, its marks, its messages and their pointers leave together. When the
 * send comes back, nothing of that order is written again — no message row, no
 * pointer — so no later release can find it and send it once more.
 *
 * The real offer Worker under Miniflare. Shop+'s intake is a service-binding
 * stand-in that holds ONE delivery open until the test lets it answer (503,
 * the answer a busy Shop+ gives), so the retire is certain to land inside the
 * send. The outcome is asked of the Worker's own stored rows, read with it
 * stopped — never of an answer.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'envoi-retrait-'));
const OPS = 'test-fulfillment-ops-secret-envoi-retrait';
const INTAKE = 'test-fulfillment-write-secret-envoi-retrait';
const PROGRESS = 'test-progress-write-secret-envoi-retrait';
const T0 = '2026-12-04T08:00:00.000Z';
const PV = 'pv-envoi-retrait';
const ORDER = 'ord-envoi-retrait-1';

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function attendreQue(cond: () => boolean, ms: number): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await pause(20);
}

/** Shop+'s intake: every message recorded; the held one waits for `lacher`. */
const arrivees: { name: string; orderId: string }[] = [];
let repondus = 0;
let lacher: () => void = () => {};
const tenue = new Promise<void>((r) => {
  lacher = r;
});
let mf: Miniflare | undefined;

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
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS },
    serviceBindings: {
      MEDIA_PHOTO: gardePhotos,
      STOREFRONT: async (request: Request) => {
        const corps = (await request.json().catch(() => null)) as { name?: string; payload?: { orderId?: string } } | null;
        const arrivee = { name: corps?.name ?? '', orderId: corps?.payload?.orderId ?? '' };
        arrivees.push(arrivee);
        if (arrivee.orderId === ORDER && arrivee.name === 'fulfillment.accepted.v1') {
          await tenue;
          repondus += 1;
          return Response.json({ ok: false }, { status: 503 });
        }
        repondus += 1;
        return Response.json({ ok: true, status: 'recorded' });
      },
    },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  const seed = await appel('/offers', {
    commandId: 'seed-envoi-retrait', offerId: `offer-${PV}`,
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Pagne', productCode: 'ER-1', facts: {},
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
  // His « Accepter » queues the message for Shop+; the sender takes it out at once.
  const accepte = await appel('/fulfillment/accept', { orderId: ORDER }, admis.code);
  expect(accepte.json['ok'], accepte.text).toBe(true);
  // The buyer has her parcel: the order's road is over, so « Retirer » may take it.
  const livre = await appel('/fulfillment/delivered', {
    name: 'delivery.validated.v1',
    envelope: { command_id: `eligibility-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 9, actor: 'custody-service:e1', serverTime: T0, version: '1' },
    payload: { order_id: ORDER, task_id: `task-${ORDER}`, validation_id: `val-${ORDER}`, result: 'validated', settlement_eligibility: true, supplier_ref: admis.supplierId },
  }, INTAKE);
  expect(livre.status, livre.text).toBe(200);
}, 60_000);

afterAll(async () => {
  lacher();
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('an order retired while its message is out stays retired', () => {
  it('the retire lands inside the send; when the send comes back, no row of that order is written again', async () => {
    await attendreQue(() => arrivees.some((a) => a.orderId === ORDER && a.name === 'fulfillment.accepted.v1'), 10_000);
    expect(arrivees.some((a) => a.orderId === ORDER && a.name === 'fulfillment.accepted.v1'), 'the send never started').toBe(true);

    const retire = await appel('/fulfillment/order/retirer', { orderId: ORDER }, OPS);
    expect(`${retire.status} ${String(retire.json['status'])}`, retire.text).toBe('200 retire');

    const avant = repondus;
    lacher();
    await attendreQue(() => repondus > avant, 5_000);
    // The send has its answer; give the sender its turn to write, then stop the Worker.
    await pause(1_500);
    await mf!.dispose();
    mf = undefined;

    // The book's rows for this order (the product's own sale count, kept by the
    // offer's object, is not the book's and stays).
    const restes = [...rangees(persist).keys()].filter(
      (k) => k.includes(ORDER) && (k.startsWith('order:') || k.startsWith('progressoutbox:') || k.startsWith('progresspending:')),
    );
    expect(restes, 'a row of the retired order was written back').toEqual([]);
  }, 30_000);
});
