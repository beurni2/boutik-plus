import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { portePret } from './sera-pret.js';
import { journalDeLOffre } from './journal-offre.js';

/**
 * ═══ RETOUR-NOMMÉ-1 — what his return confirmation writes, read off the
 * answer Séra gives, on the real offer Worker ═══
 *
 * Canon 3.31.0: Séra's « confirmé » names the orders of the return bag the
 * confirmation covers. The offer book marks returned, and puts back on sale
 * under RETOUR-RAYON-1, exactly those that are articles of HIS package for
 * the order he typed the code on. The seam with Séra's real Workers is
 * apps/supplier-app/test/retour-nomme.e2e.test.ts; this file holds the
 * controls around it, each asking the books (his row on the founder's list,
 * the offer journal's « rendu » rows), never the answer alone:
 *   · a delivered article in Séra's list keeps « livré »: no return mark, not
 *     put back on sale;
 *   · an order of ANOTHER supplier in Séra's list is never written;
 *   · the older answer `{ok:true, verdict:'confirme'}` (Séra before the
 *     list) covers only the order he typed it on, even inside a package;
 *   · an answer that fits neither canon shape is « Séra could not be heard »
 *     and writes nothing.
 *
 * ⚠ THE SÉRA DOUBLE keeps the bounds `retour-verify.e2e.test.ts` certifies
 * for `POST /intake/retour/verify` (Bearer = intake secret or 401; string
 * command_id, orderId and code or 400) and answers, with 200, exactly the
 * body each control sets. Two of those bodies are ones Séra's book does not
 * send (a delivered article or another supplier's order in its bag): they are
 * the answers this door must withstand, stated as such where they are set.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const WRITE_SECRET = 'test-offer-write-secret-nomme';
const FULFILL_SECRET = 'test-fulfillment-write-secret-nomme';
const OPS_SECRET = 'test-fulfillment-ops-secret-nomme';
const READ_SECRET = 'test-supply-read-secret-nomme';
const SERA_SECRET = 'test-sera-intake-secret-nomme';
const T0 = '2026-12-01T08:00:00.000Z';
// The numbers the book gives, in admission order (asserted at admission).
const SUPPLIER = 'F-0001';
const AUTRE = 'F-0002';
const PV = 'pv-nomme-pagne';
const OFFER = 'offer-nomme-pagne';
const PV_AUTRE = 'pv-nomme-panier';
const OFFER_AUTRE = 'offer-nomme-panier';
const CODE_RETOUR = 'RTR-N7K';

type Json = Record<string, unknown>;
type Row = { seq: number; kind: string; from: number; to: number; orderId?: string };

let seraServer: Server;
let seraBase = '';
/** What Séra's return door answers next, set by each control. */
let reponseSera: unknown = { ok: true, verdict: 'non_confirme' };
const persist = mkdtempSync(join(tmpdir(), 'retour-nomme-'));
let mf: Miniflare;
let code = '';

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
      let b: Json | null = null;
      try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Json; } catch { /* malformed */ }
      const isStr = (v: unknown): boolean => typeof v === 'string' && v !== '';
      if (b === null || !isStr(b['command_id']) || !isStr(b['orderId']) || !isStr(b['code'])) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, reason: 'malformed' }));
        return;
      }
      res.writeHead(200);
      res.end(JSON.stringify(reponseSera));
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: {
      OFFER_WRITE_SECRET: WRITE_SECRET,
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      SUPPLY_READ_SECRET: READ_SECRET,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
  });
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  expect((await admettre(mf, OPS_SECRET, 'Fatou Sawadogo')).supplierId).toBe(AUTRE);
  for (const [pv, offerId, supplierId, n] of [[PV, OFFER, SUPPLIER, '1'], [PV_AUTRE, OFFER_AUTRE, AUTRE, '2']] as const) {
    const seeded = await post('/offers', {
      commandId: `seed-nomme-${n}`,
      offerId,
      product: {
        id: pv, supplierId, version: 1, name: `Article ${n}`, productCode: `NOMME-${n}`, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: { productVersionId: pv, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [], effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z' },
      available: 10,
      asOf: T0,
    }, `Bearer ${OPS_SECRET}`);
    expect(seeded.status, seeded.text).toBe(200);
  }
});

afterAll(async () => {
  await mf?.dispose();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown, auth: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
async function get(path: string, auth: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, { headers: { Authorization: auth } });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

const payer = async (orderId: string, pv: string, pkg?: { packageId: string; orderIds: string[] }) => {
  const r = await post('/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: {
      orderId, productVersionId: pv, offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 10_000,
      ...(pkg !== undefined ? { package: pkg } : {}),
    },
  }, `Bearer ${FULFILL_SECRET}`);
  expect(r.status, r.text).toBe(200);
};
/** Séra's door fact, as Shop+ relays it: refused by the buyer, a fault that sends the unit home. */
const refuserALaPorte = async (orderId: string) => {
  const r = await post('/fulfillment/delivery-refused', {
    name: 'delivery.refused.v1',
    envelope: { command_id: `door-refusal-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 9, actor: 'sera:custody', serverTime: T0, version: 'v1' },
    payload: { order_id: orderId, task_id: `task-${orderId}`, family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true },
  }, `Bearer ${FULFILL_SECRET}`);
  expect(r.json, r.text).toEqual({ ok: true, status: 'restock_on_return' });
};
const livrer = async (orderId: string, supplierRef: string) => {
  const r = await post('/fulfillment/delivered', {
    name: 'delivery.validated.v1',
    envelope: { command_id: `delivered-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 12, actor: 'sera:custody', serverTime: T0, version: 'v1' },
    payload: { order_id: orderId, task_id: `task-${orderId}`, validation_id: `val-${orderId}`, result: 'validated', settlement_eligibility: true, supplier_ref: supplierRef },
  }, `Bearer ${FULFILL_SECRET}`);
  expect(r.status, r.text).toBe(200);
};
/** HIS act: the rider's return code, typed on this order's card. */
const confirmerRetour = (orderId: string) => post('/fulfillment/retour/verify', { orderId, codeRetour: CODE_RETOUR }, `Bearer ${code}`);

/** THE OFFER BOOK: the order's whole row on the founder's list. */
async function ligne(orderId: string): Promise<Json> {
  const r = await get('/fulfillment/orders', `Bearer ${OPS_SECRET}`);
  expect(r.status).toBe(200);
  const l = (r.json['orders'] as Json[]).find((o) => o['orderId'] === orderId);
  expect(l, `${orderId} is not in the offer book`).toBeDefined();
  return l!;
}
const marques = async (orderId: string): Promise<Json> => ((await ligne(orderId))['fulfillment'] as Json | undefined) ?? {};
/** THE OFFER JOURNAL: the rows that put a unit of this order back on sale. */
const rendus = async (offerId: string, orderId: string): Promise<Row[]> =>
  ((await journalDeLOffre(mf, offerId)).json['rows'] as Row[]).filter((r) => r.kind === 'rendu' && r.orderId === orderId);
async function attendreRendu(offerId: string, orderId: string): Promise<Row[]> {
  for (let i = 0; i < 60; i += 1) {
    const r = await rendus(offerId, orderId);
    if (r.length > 0) return r;
    await new Promise((res) => setTimeout(res, 50));
  }
  return rendus(offerId, orderId);
}

describe('RETOUR-NOMMÉ-1 — his return confirmation writes what Séra names, kept to the articles of his package', () => {
  it('a delivered article in Séra’s list keeps « livré »: only the refused one is marked and put back on sale', async () => {
    const P1 = 'ord-nm-livre-1';
    const P2 = 'ord-nm-livre-2';
    const pkg = { packageId: 'col-nm-livre', orderIds: [P1, P2] };
    await payer(P1, PV, pkg);
    await payer(P2, PV, pkg);
    await livrer(P1, SUPPLIER);
    await refuserALaPorte(P2);
    const livreAvant = await marques(P1);
    expect(livreAvant['deliveredAt']).toEqual(expect.any(String));

    // Not what Séra's book sends (its bag never holds a delivered article): the answer this door must withstand.
    reponseSera = { ok: true, verdict: 'confirme', orderIds: [P1, P2] };
    const r = await confirmerRetour(P2);
    expect((await marques(P2))['returnedAt'], 'the refused article is back in his hands').toEqual(expect.any(String));
    expect(await attendreRendu(OFFER, P2), 'and back on sale once').toHaveLength(1);
    expect(await marques(P1), 'the delivered article: nothing written').toEqual(livreAvant);
    expect(await rendus(OFFER, P1), 'and never put back on sale').toEqual([]);
    expect(r.json).toEqual({ ok: true, verdict: 'confirme' });
  });

  it('an order of another supplier in Séra’s list is never written: his own article is marked, the other row stays as it was', async () => {
    const A = 'ord-nm-sien';
    const Z = 'ord-nm-autre-fournisseur';
    await payer(A, PV);
    await payer(Z, PV_AUTRE);
    await refuserALaPorte(A);
    await refuserALaPorte(Z);
    const autreAvant = await ligne(Z);

    // Not what Séra's book sends (one course carries one supplier's package): the answer this door must withstand.
    reponseSera = { ok: true, verdict: 'confirme', orderIds: [A, Z] };
    const r = await confirmerRetour(A);
    expect((await marques(A))['returnedAt']).toEqual(expect.any(String));
    expect(await attendreRendu(OFFER, A)).toHaveLength(1);
    expect(await ligne(Z), 'another supplier’s order: nothing written on its row').toEqual(autreAvant);
    expect(await rendus(OFFER_AUTRE, Z), 'and nothing put back on sale for it').toEqual([]);
    expect(r.json).toEqual({ ok: true, verdict: 'confirme' });
  });

  it('the older answer `{ok:true, verdict:"confirme"}`, read for compatibility, covers only the order he typed it on, even inside a package', async () => {
    const B1 = 'ord-nm-ancien-1';
    const B2 = 'ord-nm-ancien-2';
    const pkg = { packageId: 'col-nm-ancien', orderIds: [B1, B2] };
    await payer(B1, PV, pkg);
    await payer(B2, PV, pkg);
    await refuserALaPorte(B1);
    await refuserALaPorte(B2);
    const autreAvant = await ligne(B2);

    reponseSera = { ok: true, verdict: 'confirme' };
    const r = await confirmerRetour(B1);
    expect((await marques(B1))['returnedAt'], 'the order he typed it on is marked').toEqual(expect.any(String));
    expect(await attendreRendu(OFFER, B1)).toHaveLength(1);
    expect(await ligne(B2), 'the answer named no other article: nothing written').toEqual(autreAvant);
    expect(await rendus(OFFER, B2)).toEqual([]);
    expect(r.json).toEqual({ ok: true, verdict: 'confirme' });
  });

  it('an answer that fits neither canon shape is « Séra could not be heard », and writes nothing', async () => {
    const C = 'ord-nm-illisible';
    await payer(C, PV);
    await refuserALaPorte(C);
    const avant = await ligne(C);
    for (const corps of [
      { ok: true, verdict: 'confirme', orderIds: [] },
      { ok: true, verdict: 'non_confirme', orderIds: [C] },
      { ok: true, verdict: 'confirme', orderIds: [C], bag: 'col-x' },
    ]) {
      reponseSera = corps;
      const r = await confirmerRetour(C);
      expect({ status: r.status, json: r.json }, JSON.stringify(corps)).toEqual({ status: 503, json: { ok: false, reason: 'sera_unreachable' } });
      expect(await ligne(C), JSON.stringify(corps)).toEqual(avant);
    }
    expect(await rendus(OFFER, C)).toEqual([]);
  });
});
