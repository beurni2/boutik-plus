import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * « LE COURSIER NE REVIENT PAS » — the order book's half, on REAL workerd
 * through the combined bundle.
 *
 * The first rider checked the parcel at the stall and never came back. The
 * founder annuls that check at Séra (its own door answers `annule`, and the
 * course gets a fresh pickup code). But this book wrote the handover when the
 * supplier confirmed the first rider's code, so his card sat in « En route »
 * with no code box: the next rider's code could never be checked at the
 * stall. HIS door clears that handover, for every article of the parcel, and
 * touches nothing else.
 *
 * The ledger is asked, never the answer: the supplier's own list, the
 * founder's board, the parcels the stock count still waits for, and the next
 * rider's code checked through the supplier's own door.
 *
 * ⚠ THE SÉRA DOUBLE is the one `ramassage-verify.e2e.test.ts` certifies
 * against Séra's actual `POST /intake/ramassage/verify`: Bearer must be the
 * intake secret, the answer is always `{ok:true, verdict}`. It holds each
 * course's CURRENT code, as Séra's book does; the annulment gives the course
 * a new one. Séra's readiness door answers as the shared « prêt » stand-in
 * does (sera-pret.ts); any other door answers a plain 200.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const FULFILL_SECRET = 'test-fulfillment-write-secret-absent';
const OPS_SECRET = 'test-fulfillment-ops-secret-absent';
const SERA_SECRET = 'test-sera-intake-secret-absent';
const T0 = '2026-12-06T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-absent-pagne';
const PV_COLIS = 'pv-absent-sandales';
const PV_AUTRE = 'pv-absent-panier';
const ORDER = 'ord-absent-1';
const COLIS = { packageId: 'col-absent-1', orderIds: ['ord-absent-c1', 'ord-absent-c2'] };
const LIVREE = 'ord-absent-livree';
/** A parcel whose first article the founder cancels before « prêt »; the second goes on alone. */
const COLIS_ENTAME = { packageId: 'col-absent-2', orderIds: ['ord-absent-d1', 'ord-absent-d2'] };
/** The readiness proof, in the shape the readiness door takes (as `readiness-regle.e2e` sends it). */
const PREUVE = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'c'.repeat(64), mimeType: 'image/jpeg' };
const ANNULEE = 'ord-absent-annulee';

/** Each course's CURRENT pickup code, as Séra's book holds it (a colis is one course). */
const codes: Record<string, string> = { [ORDER]: 'KVN-38M', 'ord-absent-c1': 'COL-11A', 'ord-absent-c2': 'COL-11A', [LIVREE]: 'LIV-77Q', 'ord-absent-d1': 'COL-22B', 'ord-absent-d2': 'COL-22B' };
const norm = (v: string): string => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
let seraServer: Server;
let seraBase = '';
const persist = mkdtempSync(join(tmpdir(), 'coursier-absent-'));
let mf: Miniflare;
let code = '';

type Rep = { status: number; text: string; json: Record<string, unknown> };

async function call(method: 'GET' | 'POST', path: string, bearer: string | null, body?: unknown): Promise<Rep> {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(bearer !== null ? { Authorization: `Bearer ${bearer}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

const absent = (body: unknown, bearer: string | null = OPS_SECRET) => call('POST', '/fulfillment/order/coursier-absent', bearer, body);

const offre = (pv: string, n: string) => ({
  commandId: `seed-absent-${n}`,
  offerId: `offer-${pv}`,
  product: {
    id: pv, supplierId: SUPPLIER, version: 1, name: `Article ${n}`, productCode: `FASO-A${n}`, facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 9,
  asOf: T0,
  assets: PHOTOS,
});

async function payer(orderId: string, pv: string, pkg?: { packageId: string; orderIds: string[] }): Promise<void> {
  const r = await call('POST', '/fulfillment/order-confirmed', FULFILL_SECRET, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: {
      orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
      ...(pkg !== undefined ? { package: pkg } : {}),
    },
  });
  expect(r.status, r.text).toBe(200);
}

/** HIS acts, through his own doors: accept, then « prêt » with its proof. */
async function preparer(orderId: string, pv: string): Promise<void> {
  expect((await call('POST', '/fulfillment/accept', code, { orderId })).json['status']).toBe('accepted');
  const defi = await call('POST', '/fulfillment/ready/challenge', code, { orderId });
  expect(defi.json['ok'], defi.text).toBe(true);
  const pret = await call('POST', '/fulfillment/ready', code, {
    orderId, photoRef: PREUVE, readinessChallenge: defi.json['challenge'],
    qty: 1, variant: pv, availableConfirmed: true, at: new Date().toISOString(),
  });
  expect(pret.status, pret.text).toBe(200);
}

/** HIS act at the stall: the code the rider says, checked by Séra through his door. */
const ramassage = (orderId: string, dit: string) => call('POST', '/fulfillment/ramassage/verify', code, { orderId, codeRamassage: dit });

/** His own list, as his page reads it: the marks of one order. */
async function saLigne(orderId: string): Promise<Record<string, unknown>> {
  const r = await call('GET', '/fulfillment/mine', code);
  expect(r.status, r.text).toBe(200);
  const o = (r.json['orders'] as Record<string, unknown>[]).find((x) => x['orderId'] === orderId);
  expect(o, `${orderId} is not on his list`).toBeDefined();
  return (o!['fulfillment'] ?? {}) as Record<string, unknown>;
}

/** The founder's board row. */
async function sonTableau(orderId: string): Promise<Record<string, unknown>> {
  const r = await call('GET', '/fulfillment/orders', OPS_SECRET);
  expect(r.status, r.text).toBe(200);
  const o = (r.json['orders'] as Record<string, unknown>[]).find((x) => x['orderId'] === orderId);
  return (o?.['fulfillment'] ?? {}) as Record<string, unknown>;
}

/** The parcels of one product the stock count still waits for at the stall. */
const attente = async (pv: string) => (await call('GET', `/offers/stock/attente?offerId=offer-${pv}`, OPS_SECRET)).json['enAttente'];

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/intake/ramassage/verify') {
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
      const attendu = codes[b['orderId'] ?? ''];
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, verdict: attendu !== undefined && norm(b['code'] ?? '') === norm(attendu) ? 'confirme' : 'non_confirme' }));
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
  });
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  for (const [pv, n] of [[PV, '1'], [PV_COLIS, '2'], [PV_AUTRE, '3']] as const) {
    const seeded = await call('POST', '/offers', OPS_SECRET, offre(pv, n));
    expect(seeded.status, seeded.text).toBe(200);
  }
  await payer(ORDER, PV);
  await payer(COLIS.orderIds[0]!, PV_COLIS, COLIS);
  await payer(COLIS.orderIds[1]!, PV_COLIS, COLIS);
  await payer(LIVREE, PV_AUTRE);
  await payer(ANNULEE, PV_AUTRE);
  for (const [o, pv] of [[ORDER, PV], [COLIS.orderIds[0]!, PV_COLIS], [COLIS.orderIds[1]!, PV_COLIS], [LIVREE, PV_AUTRE]] as const) await preparer(o, pv);
  // The first rider at the stall: the supplier types the code he says, Séra confirms it.
  expect((await ramassage(ORDER, 'KVN-38M')).json).toEqual({ ok: true, verdict: 'confirme' });
  expect((await ramassage(COLIS.orderIds[0]!, 'COL-11A')).json).toEqual({ ok: true, verdict: 'confirme' });
  expect((await ramassage(LIVREE, 'LIV-77Q')).json).toEqual({ ok: true, verdict: 'confirme' });
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('« Le coursier ne revient pas » — the order book clears the handover of a parcel still at the stall', () => {
  it('HIS key alone opens the door: no key, the supplier\'s own code and the intake key are refused, and nothing moves', async () => {
    for (const bearer of [null, code, FULFILL_SECRET]) {
      expect((await absent({ orderId: ORDER }, bearer)).status).toBe(401);
    }
    expect((await saLigne(ORDER))['handedOverAt'], 'the handover is still there').toEqual(expect.any(String));
  });

  it('a malformed ask (no id, or a field the door does not take) is refused by name; an order this book does not know is refused by name', async () => {
    expect((await absent({})).json).toEqual({ ok: false, reason: 'malformed' });
    expect((await absent({ orderId: ORDER, supplierId: SUPPLIER })).json).toEqual({ ok: false, reason: 'malformed' });
    const inconnue = await absent({ orderId: 'ord-absent-personne' });
    expect(`${inconnue.status} ${inconnue.json['reason']}`).toBe('404 unknown_order');
    expect((await saLigne(ORDER))['handedOverAt']).toEqual(expect.any(String));
  });

  it('the handover is cleared: his card is back at « prête », the founder\'s board agrees, and the stock count waits for the parcel again', async () => {
    expect(await saLigne(ORDER)).toMatchObject({ readyAt: expect.any(String), handedOverAt: expect.any(String) });
    expect(await attente(PV), 'handed over: the count no longer waits for it').toBe(0);

    const r = await absent({ orderId: ORDER });
    expect(`${r.status}`, r.text).toBe('200');
    expect(r.json).toEqual({ ok: true, orderIds: [ORDER] });

    const lui = await saLigne(ORDER);
    expect(lui['handedOverAt'], 'his card leaves « En route »').toBeUndefined();
    expect(lui['readyAt'], 'and is « prête » again').toEqual(expect.any(String));
    expect((await sonTableau(ORDER))['handedOverAt']).toBeUndefined();
    expect(await attente(PV), 'the parcel is at his stall again').toBe(1);
  });

  it('the same ask again finds nothing to clear and answers the same way, with no article named', async () => {
    const r = await absent({ orderId: ORDER });
    expect(`${r.status}`, r.text).toBe('200');
    expect(r.json).toEqual({ ok: true, orderIds: [] });
  });

  it('the next rider brings the course\'s NEW code: the first one is no longer good, the new one is checked through his door, and the parcel leaves his hands again', async () => {
    codes[ORDER] = 'NEU-52P';
    expect((await ramassage(ORDER, 'KVN-38M')).json).toEqual({ ok: true, verdict: 'non_confirme' });
    expect((await saLigne(ORDER))['handedOverAt'], 'a refused code hands nothing over').toBeUndefined();
    expect((await ramassage(ORDER, 'NEU-52P')).json).toEqual({ ok: true, verdict: 'confirme' });
    expect((await saLigne(ORDER))['handedOverAt'], 'handed over to the next rider').toEqual(expect.any(String));
    expect(await attente(PV)).toBe(0);
  });

  it('a parcel of two articles is one course: asking for one article clears the handover of both', async () => {
    for (const o of COLIS.orderIds) expect((await saLigne(o))['handedOverAt'], o).toEqual(expect.any(String));
    const r = await absent({ orderId: COLIS.orderIds[1] });
    expect(r.json['ok'], r.text).toBe(true);
    expect([...(r.json['orderIds'] as string[])].sort()).toEqual([...COLIS.orderIds].sort());
    for (const o of COLIS.orderIds) expect((await saLigne(o))['handedOverAt'], o).toBeUndefined();
  });

  it('a parcel whose first article was cancelled before « prêt »: asking by that article still clears the article that was handed over, and only that one', async () => {
    const [annulee, remise] = COLIS_ENTAME.orderIds as [string, string];
    await payer(annulee, PV_COLIS, COLIS_ENTAME);
    await payer(remise, PV_COLIS, COLIS_ENTAME);
    expect((await call('POST', '/fulfillment/order/annuler', OPS_SECRET, { orderId: annulee })).json['ok']).toBe(true);
    await preparer(remise, PV_COLIS);
    expect((await ramassage(remise, 'COL-22B')).json).toEqual({ ok: true, verdict: 'confirme' });
    expect((await saLigne(remise))['handedOverAt']).toEqual(expect.any(String));

    const r = await absent({ orderId: annulee });
    expect(`${r.status}`, r.text).toBe('200');
    expect(r.json).toEqual({ ok: true, orderIds: [remise] });
    expect((await saLigne(remise))['handedOverAt'], 'the live article is « prête » again').toBeUndefined();
  });

  it('an order already past the stall (delivered) is refused by name, and its handover stays', async () => {
    const livre = await call('POST', '/fulfillment/delivered', FULFILL_SECRET, {
      name: 'delivery.validated.v1',
      envelope: { command_id: `delivered-${LIVREE}`, correlation_id: `corr-${LIVREE}`, aggregateVersion: 12, actor: 'sera:custody', serverTime: T0, version: 'v1' },
      payload: { order_id: LIVREE, task_id: `task-${LIVREE}`, validation_id: `val-${LIVREE}`, result: 'validated', settlement_eligibility: true, supplier_ref: SUPPLIER },
    });
    expect(livre.status, livre.text).toBe(200);
    const r = await absent({ orderId: LIVREE });
    expect(`${r.status} ${r.json['reason']}`, r.text).toBe('409 past_stall');
    expect((await saLigne(LIVREE))['handedOverAt']).toEqual(expect.any(String));
  });

  it('an order that ended at the stall (the founder cancelled it) is refused by name', async () => {
    const annule = await call('POST', '/fulfillment/order/annuler', OPS_SECRET, { orderId: ANNULEE });
    expect(annule.json['ok'], annule.text).toBe(true);
    const r = await absent({ orderId: ANNULEE });
    expect(`${r.status} ${r.json['reason']}`, r.text).toBe('409 commande_finie');
  });
});
