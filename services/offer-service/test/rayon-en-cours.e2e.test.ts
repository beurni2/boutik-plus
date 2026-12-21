import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * A RETURNED UNIT STILL ON ITS WAY BACK TO SALE IS NOT A FINISHED ORDER — on
 * REAL workerd through the combined bundle, the ledger asked (his own list
 * and the delete's refusal), never a response believed.
 *
 * His return is confirmed, the buyer's refusal arrives, and the unit's way
 * back to the counter is queued — and it cannot be delivered: the book is
 * run once WITHOUT the offer binding, so every try fails and the ladder
 * climbs to its 30-second rung (read off the runtime's own log, not a
 * sleep). The same stored state is then reopened whole, and inside that
 * window: the order stays on his first page among the orders still on the
 * road (40 newer finished ones fill the rest), and its product cannot be
 * deleted. His row says « en_cours » before AND after, so a retry slipping in
 * makes this red, never falsely green.
 *
 * ⚠ THE SÉRA DOUBLE answers only the return check, in the shape
 * `retour-verify.e2e.test.ts` certifies against Séra's real door.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const WRITE_SECRET = 'test-offer-write-secret-rayon-ec';
const FULFILL_SECRET = 'test-fulfillment-write-secret-rayon-ec';
const OPS_SECRET = 'test-fulfillment-ops-secret-rayon-ec';
const SERA_SECRET = 'test-sera-intake-secret-rayon-ec';
const T0 = '2026-09-28T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-rayon-ec-pagne';
const OFFER = 'offer-rayon-ec-pagne';
const ORDER = 'ord-rec-retour';
const CODE_RETOUR = 'RTR-EC1';
const at = (i: number): string => new Date(Date.parse(T0) + i * 60_000).toISOString();
/** 40 newer orders, each refused by him (finished): with them, a finished
 *  ORDER would be the 41st and leave his first page. */
const NEUVES = Array.from({ length: 40 }, (_, i) => ({ orderId: `ord-rec-n${String(i).padStart(2, '0')}`, paidAt: at(10 + i) }));

const persist = mkdtempSync(join(tmpdir(), 'rayon-en-cours-'));
let seraServer: Server;
let seraBase = '';
let code = '';
let mf: Miniflare | undefined;

function instance(avecOffre: boolean, sortie?: (ligne: string) => void): Miniflare {
  return new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: avecOffre ? { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' } : { FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: {
      OFFER_WRITE_SECRET: WRITE_SECRET,
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
    ...(sortie !== undefined
      ? {
          handleRuntimeStdio(out, err) {
            out.on('data', (c: Buffer) => sortie(c.toString('utf8')));
            err.on('data', (c: Buffer) => sortie(c.toString('utf8')));
          },
        }
      : {}),
  });
}

async function post(sur: Miniflare, path: string, body: unknown, auth: string) {
  const res = await sur.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
async function premierePage(sur: Miniflare) {
  const res = await sur.dispatchFetch('http://o/fulfillment/mine', { headers: { Authorization: `Bearer ${code}` } });
  expect(res.status).toBe(200);
  return (await res.json()) as { orders: { orderId: string; fulfillment?: Record<string, unknown> }[]; next?: string };
}
const payer = (sur: Miniflare, orderId: string, paidAt: string) =>
  post(sur, '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: paidAt, version: 'v1' },
    payload: { orderId, productVersionId: PV, offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt, zoneTo: 'Gounghin', sellerBasePrice: 10_000 },
  }, `Bearer ${FULFILL_SECRET}`);

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/intake/retour/verify') {
        // Séra's « prêt » door answers as the shared stand-in does; its other doors get a plain success.
        const r = req.url === '/intake/readiness' ? porte(Buffer.concat(chunks).toString('utf8')) : { status: 200, body: { ok: true } };
        res.writeHead(r.status);
        res.end(JSON.stringify(r.body));
        return;
      }
      if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) {
        res.writeHead(401);
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, string>;
      res.writeHead(200);
      res.end(JSON.stringify(
        b['orderId'] === ORDER && b['code'] === CODE_RETOUR
          ? { ok: true, verdict: 'confirme', orderIds: [ORDER] }
          : { ok: true, verdict: 'non_confirme' },
      ));
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;

  // 1 — whole: his code, his product, the order sold, his return confirmed, 40 newer orders he refused.
  const entier = instance(true);
  const admis = await admettre(entier, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  const seeded = await post(entier, '/offers', {
    commandId: 'seed-rayon-ec', offerId: OFFER,
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (en cours)', productCode: 'RAYON-EC1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: { productVersionId: PV, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [], effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z' },
    available: 50,
    asOf: T0,
    assets: PHOTOS,
  }, `Bearer ${OPS_SECRET}`);
  expect(seeded.status, seeded.text).toBe(200);
  expect((await payer(entier, ORDER, at(0))).status).toBe(200);
  const retour = await post(entier, '/fulfillment/retour/verify', { orderId: ORDER, codeRetour: CODE_RETOUR }, `Bearer ${code}`);
  expect(retour.json['verdict'], retour.text).toBe('confirme');
  for (const o of NEUVES) {
    expect((await payer(entier, o.orderId, o.paidAt)).status).toBe(200);
    const r = await post(entier, '/fulfillment/refuse', { orderId: o.orderId }, `Bearer ${code}`);
    expect(r.json['ok'], `${o.orderId}: ${r.text}`).toBe(true);
  }
  await entier.dispose();

  // 2 — the book with no offer binding: the buyer's refusal queues the unit's way back, and every try fails.
  let journal = '';
  const sansOffre = instance(false, (l) => { journal += l; });
  const refus = await post(sansOffre, '/fulfillment/delivery-refused', {
    name: 'delivery.refused.v1',
    envelope: { command_id: `door-refusal-${ORDER}`, correlation_id: `corr-${ORDER}`, aggregateVersion: 9, actor: 'sera:custody', serverTime: T0, version: 'v1' },
    payload: { order_id: ORDER, task_id: `task-${ORDER}`, family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true },
  }, `Bearer ${FULFILL_SECRET}`);
  expect(refus.json, refus.text).toEqual({ ok: true, status: 'restock_queued' });
  const troisieme = /"msg":"outbox_undelivered"[^\n]*"outbox":"rayon","attempts":3/;
  for (let i = 0; i < 100 && !troisieme.test(journal); i += 1) await new Promise((r) => setTimeout(r, 200));
  expect(troisieme.test(journal), 'the way back never reached its third failed try').toBe(true);
  await sansOffre.dispose();

  // 3 — whole again, inside the 30-second rung.
  mf = instance(true);
});

afterAll(async () => {
  await mf?.dispose();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('a returned unit still on its way back to sale keeps the order open', () => {
  it('his first page keeps it among the open ones, and its product cannot be deleted', async () => {
    const avant = await premierePage(mf!);
    const ligne = avant.orders.find((o) => o.orderId === ORDER);
    expect(ligne, `not on his first page: ${avant.orders.map((o) => o.orderId).join(',')}`).toBeDefined();
    expect(ligne!.fulfillment?.['remiseEnVente'], 'the way back is still pending (control)').toBe('en_cours');
    expect(avant.orders).toHaveLength(41);
    expect('next' in avant).toBe(false);

    const del = await post(mf!, '/offers/delete', { commandId: 'del-rayon-ec', offerId: OFFER, productVersionId: PV }, `Bearer ${OPS_SECRET}`);
    expect(`${del.status} ${del.json['error']}`, del.text).toBe('409 commande_ouverte');

    const apres = (await premierePage(mf!)).orders.find((o) => o.orderId === ORDER);
    expect(apres?.fulfillment?.['remiseEnVente'], 'the hold lasted through the delete (control)').toBe('en_cours');
  });
});
