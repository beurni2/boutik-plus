import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ CORPS-BORNE-FOURNISSEUR — WHAT A BODY MAY WEIGH ON THE SUPPLIER'S OWN
 * DOORS, decided before anything reads it ═══
 *
 * The six acts his personal code opens (accept, refuse, the readiness
 * challenge and proof, the pickup and return checks) all land in the ONE
 * order book every supplier and the founder share. Their bodies are bounded
 * at the Worker, before a byte is parsed or forwarded: a declared length over
 * the cap is refused at once, and a body with no declared length is read up
 * to the cap and refused the byte it crosses — the bound is the bytes, never
 * the header's word. The cap and the refusal are the ones Shop+'s own
 * Worker already applies to its own writes (CORPS-BORNE, 64 KiB,
 * `413 body_too_large`), in these doors' own `{ ok, reason }` shape.
 *
 * Driven on the bundled Worker (dist/worker/worker.mjs) on workerd, nothing
 * stubbed. The refusal is checked on the answer AND on the founder's board
 * read: an act refused for its size is absent from the book. The cap's edge
 * is pinned from both sides — exactly the cap is an ordinary act, one byte
 * more is refused — with JSON whitespace as the padding, so the same act is
 * valid at every size.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-ops-corps-0030-kkkkkkkkkkkk';
const INTAKE = 'test-intake-corps-0030';
const T0 = '2026-12-06T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-corps-001';
const ORDER_TROP = 'ord-corps-trop';
const ORDER_PILE = 'ord-corps-pile';
const ORDER_FLUX = 'ord-corps-flux';
const ORDER_DECLARE = 'ord-corps-declare';

/** Shop+'s own Worker write cap (CORPS_MAX). */
const CAP = 64 * 1024;
const MIB = 1024 * 1024;

/** The six supplier acts that carry a body. */
const ACTES = [
  '/fulfillment/accept',
  '/fulfillment/refuse',
  '/fulfillment/ready/challenge',
  '/fulfillment/ready',
  '/fulfillment/ramassage/verify',
  '/fulfillment/retour/verify',
];

const REFUS = { ok: false, reason: 'body_too_large' };

const persist = mkdtempSync(join(tmpdir(), 'corps-borne-'));
let mf: Miniflare;
let code = '';

type Rep = { status: number; text: string; json: Record<string, unknown>; cors: string | null };

async function lire(res: Response): Promise<Rep> {
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, text, json, cors: res.headers.get('Access-Control-Allow-Origin') };
}

/** A body sent as a string: undici declares its length. */
async function envoyer(path: string, bearer: string, body: string): Promise<Rep> {
  return lire(await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body,
  }));
}

/** A body sent as a stream: no length is declared, the Worker must count the bytes. */
async function envoyerEnFlux(path: string, bearer: string, body: string, morceau = 16 * 1024): Promise<Rep> {
  const octets = new TextEncoder().encode(body);
  let at = 0;
  const flux = new ReadableStream<Uint8Array>({
    pull(ctl) {
      if (at >= octets.length) { ctl.close(); return; }
      ctl.enqueue(octets.subarray(at, at + morceau));
      at += morceau;
    },
  });
  return lire(await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: flux,
    duplex: 'half',
  } as RequestInit));
}

/**
 * A large body HELD BACK: `avant` bytes go at once, the rest waits until the
 * Worker has answered (or 3 s pass, for a Worker that waits for it). Over a
 * real socket, a server that answers a large body early closes the line while
 * the client is still writing — so the client must not still be writing when
 * the answer comes. It also proves the order of things: `avantLaSuite` is true
 * only when the refusal came while the rest of the body was still unsent, so
 * the Worker never waited for the bytes it refused.
 */
async function envoyerRetenu(
  path: string,
  bearer: string,
  body: string,
  opts: { avant: number; declare: boolean },
): Promise<Rep & { avantLaSuite: boolean }> {
  const octets = new TextEncoder().encode(body);
  let ouvrir!: () => void;
  const porte = new Promise<void>((r) => { ouvrir = r; });
  let repondu = false;
  let parMinuterie = false;
  const minuterie = setTimeout(() => { parMinuterie = true; ouvrir(); }, 3_000);
  let at = opts.avant;
  const flux = new ReadableStream<Uint8Array>({
    start(ctl) { ctl.enqueue(octets.subarray(0, opts.avant)); },
    async pull(ctl) {
      await porte;
      if (repondu || at >= octets.length) { ctl.close(); return; }
      ctl.enqueue(octets.subarray(at, at + 64 * 1024));
      at += 64 * 1024;
    },
  });
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      ...(opts.declare ? { 'Content-Length': String(octets.length) } : {}),
    },
    body: flux,
    duplex: 'half',
  } as RequestInit);
  const avantLaSuite = !parMinuterie;
  clearTimeout(minuterie);
  const rep = await lire(res);
  repondu = true;
  ouvrir();
  return { ...rep, avantLaSuite };
}

/** A valid JSON object padded with whitespace to exactly `taille` bytes (ASCII only). */
function rembourre(objet: Record<string, unknown>, taille: number): string {
  const brut = JSON.stringify(objet);
  if (brut.length > taille) throw new Error(`object already ${brut.length} bytes`);
  return brut + ' '.repeat(taille - brut.length);
}

/** A valid JSON body of about `taille` bytes: one long string field. */
const lourd = (taille: number): string => JSON.stringify({ orderId: ORDER_TROP, note: 'x'.repeat(taille) });

async function fondateur(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Rep> {
  return lire(await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
}

/** The founder's board: the book's own word on an order's acceptance. */
async function accepteeLe(orderId: string): Promise<unknown> {
  const b = await fondateur('GET', '/fulfillment/orders');
  expect(b.status, b.text).toBe(200);
  const row = (b.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
  expect(row, `the board lists ${orderId}`).toBeDefined();
  return (row!['fulfillment'] as Record<string, unknown> | undefined)?.['acceptedAt'];
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  const offre = await fondateur('POST', '/offers', {
    commandId: 'seed-corps-1',
    offerId: 'offer-corps-1',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (corps)',
      productCode: 'FASO-0030', facts: {}, category: 'fashion_bags_fabrics',
      zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
      eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 10,
    asOf: T0,
  });
  expect(offre.status, offre.text).toBe(200);
  for (const orderId of [ORDER_TROP, ORDER_PILE, ORDER_FLUX, ORDER_DECLARE]) {
    const c = await lire(await mf.dispatchFetch('http://o/fulfillment/order-confirmed', {
      method: 'POST',
      headers: { Authorization: `Bearer ${INTAKE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order.confirmed.v1',
        envelope: {
          command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
          aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
        },
        payload: {
          orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
          paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
        },
      }),
    }));
    expect(c.status, `${orderId}: ${c.text}`).toBe(200);
  }
});

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('the supplier’s acts: a body over the cap is refused by name, before anything reads it', () => {
  it('a declared 1 MiB body with a made-up code is refused 413 on every act before the rest is sent, readable by his page', async () => {
    for (const path of ACTES) {
      const r = await envoyerRetenu(path, 'invente', lourd(MIB), { avant: 1024, declare: true });
      expect({ path, status: r.status, corps: r.json, cors: r.cors, avantLaSuite: r.avantLaSuite })
        .toEqual({ path, status: 413, corps: REFUS, cors: '*', avantLaSuite: true });
    }
  });

  it('a declared 8 MiB body is refused the same way', async () => {
    const r = await envoyerRetenu('/fulfillment/accept', 'invente', lourd(8 * MIB), { avant: 1024, declare: true });
    expect({ status: r.status, corps: r.json, avantLaSuite: r.avantLaSuite }).toEqual({ status: 413, corps: REFUS, avantLaSuite: true });
  });

  it('a 1 MiB body with no declared length is counted, and refused once it crosses the cap, before the rest is sent', async () => {
    const r = await envoyerRetenu('/fulfillment/accept', 'invente', lourd(MIB), { avant: CAP + 1, declare: false });
    expect({ status: r.status, corps: r.json, avantLaSuite: r.avantLaSuite }).toEqual({ status: 413, corps: REFUS, avantLaSuite: true });
  });

  it('with HIS real code, one byte over the cap is refused and the book records no acceptance', async () => {
    const r = await envoyer('/fulfillment/accept', code, rembourre({ orderId: ORDER_TROP }, CAP + 1));
    expect({ status: r.status, corps: r.json }).toEqual({ status: 413, corps: REFUS });
    expect(await accepteeLe(ORDER_TROP), 'the book did not accept it').toBeUndefined();
  });

  it('streamed, one byte over the cap with his real code is refused and the book records nothing', async () => {
    const r = await envoyerEnFlux('/fulfillment/accept', code, rembourre({ orderId: ORDER_FLUX }, CAP + 1), 4096);
    expect({ status: r.status, corps: r.json }).toEqual({ status: 413, corps: REFUS });
    expect(await accepteeLe(ORDER_FLUX), 'the book did not accept it').toBeUndefined();
  });

  it('declared one byte over the cap, with his real code, is refused before the rest is sent and the book records nothing', async () => {
    const r = await envoyerRetenu('/fulfillment/accept', code, rembourre({ orderId: ORDER_TROP }, CAP + 1), { avant: 1024, declare: true });
    expect({ status: r.status, corps: r.json, avantLaSuite: r.avantLaSuite }).toEqual({ status: 413, corps: REFUS, avantLaSuite: true });
    expect(await accepteeLe(ORDER_TROP), 'the book did not accept it').toBeUndefined();
  });

  it('declared exactly the cap is an ordinary act: accepted, and the book says so', async () => {
    const corps = rembourre({ orderId: ORDER_DECLARE }, CAP);
    const r = await envoyerRetenu('/fulfillment/accept', code, corps, { avant: CAP, declare: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json['ok'], r.text).toBe(true);
    expect(typeof (await accepteeLe(ORDER_DECLARE)), 'the book accepted it').toBe('string');
  });

  it('exactly the cap is an ordinary act: accepted, and the book says so', async () => {
    const r = await envoyer('/fulfillment/accept', code, rembourre({ orderId: ORDER_PILE }, CAP));
    expect(r.status, r.text).toBe(200);
    expect(r.json['ok'], r.text).toBe(true);
    expect(typeof (await accepteeLe(ORDER_PILE)), 'the book accepted it').toBe('string');
  });

  it('a small body with a made-up code is still the same 401 it always was', async () => {
    const r = await envoyer('/fulfillment/accept', 'invente', JSON.stringify({ orderId: ORDER_PILE }));
    expect({ status: r.status, corps: r.json }).toEqual({ status: 401, corps: { ok: false, reason: 'unauthorized' } });
  });
});
