import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ READINESS-REGLE — « Produit prêt » ON THE OFFER WORKER THAT RUNS ═══
 *
 * B+I-06: « A Séra pickup MUST NOT be requested until fulfillment is accepted
 * and the supplier has confirmed package-ready (readiness evidence + dynamic
 * readiness challenge). » B6.2: photo + `sellerReadinessChallenge`
 * (short-TTL) + qty/variant/availability « → only then enters dispatch
 * queue »; a package of several orders is made ready in ONE act — one photo
 * and ONE challenge, one confirmation per order under it.
 *
 * The board's four `readiness` lines replay fixtures over the reference
 * library (fulfillment-service), which this Worker does not import. This file
 * is the board line for the rule as deployed: the bundled Worker
 * (dist/worker/worker.mjs) on workerd, no Worker code stubbed, and after
 * every act the book is asked (the founder's order list and the per-order
 * evidence read) and Séra's door is watched for what left the Worker.
 *
 * Not asserted here: « dispatched only when every order in it is ready » is
 * Séra's dispatch rule, not this Worker's — this book records readiness per
 * order and tells Séra per order.
 *
 * THE SÉRA STAND-IN is a local http origin that records every request
 * verbatim and answers with the shared « prêt » stand-in (sera-pret.ts),
 * which reads the body the way Séra's `/intake/readiness` does.
 * No Shop+ leg is wired: its rows wait unconfigured and never reach Séra's.
 *
 * TWO BOOKS, because one TTL cannot serve both proofs: the refusals below
 * re-use their live challenge after a witness order has run, which can take
 * longer than 300 ms on a loaded runner, so they run on the canon 10-minute
 * TTL; only the expiry case runs on a 300 ms book, so expiry is proven on a
 * real clock.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const FULFILL_SECRET = 'test-fulfillment-write-secret-rr01';
const OPS_SECRET = 'test-fulfillment-ops-secret-rr01';
const SERA_SECRET = 'test-sera-intake-secret-rr01';
const SHORT_TTL_MS = 300;
const T0 = '2026-11-28T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission, on each fresh book
const PV = 'pv-regle-pagne';
const PV_COLIS = 'pv-regle-sandales';
const PHOTO = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'c'.repeat(64), mimeType: 'image/jpeg' };

/** Every request Séra's door received, verbatim. */
const seraPosts: { auth: string | null; path: string; body: string }[] = [];
let seraServer: Server;
let seraBase = '';

interface Livre {
  readonly mf: Miniflare;
  /** Order ids on this book start with it; witnesses are `${tag}-zz-…`. */
  readonly tag: string;
  readonly code: string;
  readonly shortTtl: boolean;
  temoins: number;
}
const dirs: string[] = [];
let canon: Livre;
let court: Livre;

type Rep = { status: number; text: string; json: Record<string, unknown> };

async function call(l: Livre, method: 'GET' | 'POST', path: string, bearer: string | null, body?: unknown): Promise<Rep> {
  const res = await l.mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(bearer !== null ? { Authorization: `Bearer ${bearer}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

const offre = (pv: string, n: string, name: string) => ({
  commandId: `seed-regle-${n}`,
  offerId: `offer-regle-${n}`,
  product: {
    id: pv, supplierId: SUPPLIER, version: 1, name,
    productCode: `FASO-R${n}`, facts: {}, category: 'fashion_bags_fabrics',
    zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 8_000, resellerCommission: 800,
    eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 9,
  asOf: T0,
});

async function ouvrir(tag: string, shortTtl: boolean): Promise<Livre> {
  const persist = mkdtempSync(join(tmpdir(), `readiness-regle-${tag}-`));
  dirs.push(persist);
  const mf = new Miniflare({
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
      ...(shortTtl ? { READINESS_TTL_MS: String(SHORT_TTL_MS) } : {}),
    },
  });
  const draft: Livre = { mf, tag, code: '', shortTtl, temoins: 0 };
  // The founder admits the supplier (his code given) before listing for him
  // (a create may only name a supplier who holds one).
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  for (const [pv, n, name] of [[PV, `${tag}-1`, 'Pagne wax'], [PV_COLIS, `${tag}-2`, 'Sandales cuir']] as const) {
    const seeded = await call(draft, 'POST', '/offers', OPS_SECRET, offre(pv, n, name));
    expect(seeded.json['status'], seeded.text).toBe('created');
  }
  return { ...draft, code: admis.code };
}

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seraPosts.push({ auth: req.headers['authorization'] ?? null, path: req.url ?? '', body: Buffer.concat(chunks).toString('utf8') });
      const r = porte(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
  canon = await ouvrir('ord-rr', false);
  court = await ouvrir('ord-rs', true);
});

afterAll(async () => {
  await canon?.mf.dispose();
  await court?.mf.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// ── the acts, through the doors the supplier app and Shop+ use ─────────────

async function intake(l: Livre, orderId: string, pv: string = PV, pkg?: { packageId: string; orderIds: string[] }): Promise<void> {
  const res = await call(l, 'POST', '/fulfillment/order-confirmed', FULFILL_SECRET, {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
      ...(pkg !== undefined ? { package: pkg } : {}),
    },
  });
  expect(res.status, res.text).toBe(200);
}

async function accepter(l: Livre, orderId: string): Promise<void> {
  const res = await call(l, 'POST', '/fulfillment/accept', l.code, { orderId });
  expect(res.json['status'], res.text).toBe('accepted');
}

async function defi(l: Livre, orderId: string): Promise<{ challenge: string; expiresAt: string }> {
  const res = await call(l, 'POST', '/fulfillment/ready/challenge', l.code, { orderId });
  expect(res.json['ok'], res.text).toBe(true);
  return { challenge: res.json['challenge'] as string, expiresAt: res.json['expiresAt'] as string };
}

function pret(l: Livre, orderId: string, challenge: string, over: Record<string, unknown> = {}, pv: string = PV): Promise<Rep> {
  return call(l, 'POST', '/fulfillment/ready', l.code, {
    orderId,
    photoRef: PHOTO,
    readinessChallenge: challenge,
    qty: 1,
    variant: pv,
    availableConfirmed: true,
    at: new Date().toISOString(),
    ...over,
  });
}

// ── the book, asked ───────────────────────────────────────────────────────

/** The founder's order list: the row exactly as his console reads it. */
async function ligne(l: Livre, orderId: string): Promise<Record<string, unknown>> {
  const res = await call(l, 'GET', '/fulfillment/orders', OPS_SECRET);
  expect(res.status, res.text).toBe(200);
  const row = (res.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
  expect(row, `${orderId} is in the book`).toBeDefined();
  return row!;
}
const marques = (row: Record<string, unknown>) => (row['fulfillment'] ?? {}) as { acceptedAt?: string; readyAt?: string };

/** The per-order readiness evidence read (founder key). */
const preuve = (l: Livre, orderId: string) => call(l, 'GET', `/fulfillment/order-evidence?orderId=${encodeURIComponent(orderId)}`, OPS_SECRET);

async function pasPret(l: Livre, orderId: string): Promise<void> {
  expect(marques(await ligne(l, orderId)).readyAt, `${orderId} has no readiness`).toBeUndefined();
  const e = await preuve(l, orderId);
  expect(e.status, e.text).toBe(404);
  expect(e.json['reason']).toBe('not_ready');
}

/** A refusal BY NAME that moved nothing: same status, same reason, the row
 *  byte-for-byte what it was, and still no readiness evidence. */
async function refuseSansBouger(l: Livre, orderId: string, res: Rep, status: number, reason: string, avant: Record<string, unknown>): Promise<void> {
  expect(res.status, res.text).toBe(status);
  expect(res.json['reason'], res.text).toBe(reason);
  expect(await ligne(l, orderId), 'the book did not move').toEqual(avant);
  await pasPret(l, orderId);
}

// ── Séra's door, watched ──────────────────────────────────────────────────

function faitsPour(orderId: string): { auth: string | null; path: string; body: string; fact: Record<string, unknown> }[] {
  return seraPosts
    .map((p) => ({ ...p, fact: JSON.parse(p.body) as Record<string, unknown> }))
    .filter((p) => p.fact['orderId'] === orderId);
}

async function attendreFait(orderId: string, timeoutMs = 10_000): Promise<void> {
  for (const debut = Date.now(); faitsPour(orderId).length === 0 && Date.now() - debut < timeoutMs;) {
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(faitsPour(orderId).length, `the readiness fact of ${orderId} reached Séra`).toBeGreaterThanOrEqual(1);
}

/** The whole honest road, for a witness. On the 300 ms book two requests can
 *  outlast the challenge on a loaded runner; the witness only has to become
 *  ready, so an expired challenge is simply minted again. */
async function routeHonnete(l: Livre, orderId: string): Promise<void> {
  await intake(l, orderId);
  await accepter(l, orderId);
  for (let essai = 0; essai < 5; essai += 1) {
    const { challenge } = await defi(l, orderId);
    const res = await pret(l, orderId, challenge);
    if (res.json['status'] === 'ready') return;
    expect(l.shortTtl && res.json['reason'] === 'challenge_expired', res.text).toBe(true);
  }
  throw new Error(`witness ${orderId} never became ready`);
}

/**
 * « Nothing was queued for Séra », asked without a sleep. No door reads the
 * outbox, so Séra's door is the only place a queued fact can be seen. A
 * witness order goes the honest road on the SAME book and its fact is awaited.
 * Why that proves the absence: the book's one alarm walks every waiting row in
 * key order (`progresspending:{orderId}:{fact}`) and sends them one after the
 * other, and the stand-in answers 200, so a row is never left for later. A row
 * the refused act had queued was written before the witness's, so it rides the
 * same walk or an earlier one; every order in this file sorts before the
 * witnesses' `…-zz-`, so it would have reached Séra first.
 */
async function rienPourSera(l: Livre, orderId: string): Promise<void> {
  l.temoins += 1;
  const temoin = `${l.tag}-zz-temoin-${String(l.temoins).padStart(2, '0')}`;
  await routeHonnete(l, temoin);
  await attendreFait(temoin);
  expect(faitsPour(orderId), `nothing may reach Séra for ${orderId}`).toHaveLength(0);
}

// ══════════════════════════════════════════════════════════════════════════

describe('READINESS-REGLE — the honest road, and only it, puts an order on Séra’s road', () => {
  it('(b0) an order not yet accepted: the challenge door and the confirm door both refuse it by name, and nothing moves', async () => {
    const o = 'ord-rr-b0-pas-accepte';
    await intake(canon, o);
    const avant = await ligne(canon, o);
    expect(marques(avant)).toEqual({});

    const ch = await call(canon, 'POST', '/fulfillment/ready/challenge', canon.code, { orderId: o });
    await refuseSansBouger(canon, o, ch, 409, 'not_accepted', avant);
    const res = await pret(canon, o, `srch-${crypto.randomUUID()}`);
    await refuseSansBouger(canon, o, res, 409, 'not_accepted', avant);
    await rienPourSera(canon, o);
  });

  it('(a) accept → challenge → confirm with the live challenge: the order is ready and its readiness fact goes to Séra — and only now', async () => {
    const o = 'ord-rr-a-honnete';
    await intake(canon, o);
    expect(marques(await ligne(canon, o))).toEqual({});
    await accepter(canon, o);
    expect(marques(await ligne(canon, o)).acceptedAt).toEqual(expect.any(String));
    await pasPret(canon, o);
    const { challenge } = await defi(canon, o);
    await pasPret(canon, o);
    await rienPourSera(canon, o);

    const res = await pret(canon, o, challenge);
    expect(res.status, res.text).toBe(200);
    expect(res.json['status']).toBe('ready');
    const confirmedAt = res.json['confirmedAt'] as string;

    expect(marques(await ligne(canon, o)).readyAt).toBe(confirmedAt);
    const e = await preuve(canon, o);
    expect(e.status, e.text).toBe(200);
    expect(e.json).toMatchObject({ ok: true, orderId: o, readyAt: confirmedAt, photoRef: PHOTO, qty: 1, variant: PV, availableConfirmed: true });
    expect(e.text).not.toContain(challenge);

    await attendreFait(o);
    const faits = faitsPour(o);
    expect(faits).toHaveLength(1);
    expect(faits[0]!.path).toBe('/intake/readiness');
    expect(faits[0]!.auth).toBe(`Bearer ${SERA_SECRET}`);
    expect(faits[0]!.fact).toEqual({ orderId: o, ready: true, asOf: confirmedAt, supplierRef: SUPPLIER });
    for (const interdit of ['srch-', challenge, 'readinessChallenge', 'photoRef', PHOTO.ref, 'dropCode', canon.code]) {
      expect(faits[0]!.body, `« ${interdit} » never travels to Séra`).not.toContain(interdit);
    }
  });

  it('(b) an order accepted and challenged but never confirmed has no readiness — nothing exists for Séra’s dispatch to admit', async () => {
    const o = 'ord-rr-b-jamais-pret';
    await intake(canon, o);
    await accepter(canon, o);
    await defi(canon, o);
    expect(marques(await ligne(canon, o)).acceptedAt).toEqual(expect.any(String));
    await pasPret(canon, o);
    await rienPourSera(canon, o);
  });
});

describe('READINESS-REGLE — every refusal answers by name, and nothing moves', () => {
  it('(c) a confirmation carrying a drop code, or any field the canon does not declare, is refused as not canonical — the challenge survives', async () => {
    const o = 'ord-rr-c-champ-etranger';
    await intake(canon, o);
    await accepter(canon, o);
    const { challenge } = await defi(canon, o);
    const avant = await ligne(canon, o);

    const avecCode = await pret(canon, o, challenge, { buyerDropCode: '4242' });
    await refuseSansBouger(canon, o, avecCode, 400, 'not_canonical_or_foreign_secret', avant);
    const avecChamp = await pret(canon, o, challenge, { note: 'colis prêt' });
    await refuseSansBouger(canon, o, avecChamp, 400, 'not_canonical_or_foreign_secret', avant);
    await rienPourSera(canon, o);

    // Nothing was consumed: the SAME challenge still readies the order.
    const ok = await pret(canon, o, challenge);
    expect(ok.json['status'], ok.text).toBe('ready');
  });

  it('(d) an expired challenge is refused by name on a real clock', async () => {
    const o = 'ord-rs-d-expire';
    await intake(court, o);
    await accepter(court, o);
    const { challenge, expiresAt } = await defi(court, o);
    const avant = await ligne(court, o);
    // `expiresAt` is the Worker's own clock plus the TTL, and the door compares
    // its own clock with it. The 200 ms only cover the two clocks reading the
    // same machine at different instants; a longer wait on a loaded runner
    // changes nothing, since an expired challenge stays expired.
    const echeance = Date.parse(expiresAt) + 200;
    while (Date.now() < echeance) await new Promise((r) => setTimeout(r, echeance - Date.now()));

    const res = await pret(court, o, challenge);
    await refuseSansBouger(court, o, res, 409, 'challenge_expired', avant);
    await rienPourSera(court, o);
  });

  it('(e) a wrong challenge is refused by name — and the live one still works', async () => {
    const o = 'ord-rr-e-mauvais-defi';
    await intake(canon, o);
    await accepter(canon, o);
    const { challenge } = await defi(canon, o);
    const avant = await ligne(canon, o);

    const faux = `srch-${crypto.randomUUID()}`;
    expect(faux).not.toBe(challenge);
    const res = await pret(canon, o, faux);
    await refuseSansBouger(canon, o, res, 409, 'challenge_missing_or_mismatched', avant);
    await rienPourSera(canon, o);

    const ok = await pret(canon, o, challenge);
    expect(ok.json['status'], ok.text).toBe('ready');
  });
});

describe('READINESS-REGLE — a package of several orders: one act, one challenge, one confirmation per order', () => {
  it('(f) one challenge covers both articles; each is ready only once its own confirmation is in, and Séra hears of each only then', async () => {
    const o1 = 'ord-rr-f-colis-1';
    const o2 = 'ord-rr-f-colis-2';
    const colis = { packageId: 'col-rr-f', orderIds: [o1, o2] };
    await intake(canon, o1, PV, colis);
    await intake(canon, o2, PV_COLIS, colis);
    await accepter(canon, o1);
    await accepter(canon, o2);

    // ONE act at the challenge door, named on the first article's card.
    const { challenge } = await defi(canon, o1);
    for (const o of [o1, o2]) {
      expect(marques(await ligne(canon, o)).acceptedAt).toEqual(expect.any(String));
      await pasPret(canon, o);
    }

    const r1 = await pret(canon, o1, challenge, {}, PV);
    expect(r1.json['status'], r1.text).toBe('ready');
    expect(marques(await ligne(canon, o1)).readyAt).toBe(r1.json['confirmedAt']);
    await pasPret(canon, o2);
    await attendreFait(o1);
    await rienPourSera(canon, o2);

    // The second article, under the SAME challenge — no second mint.
    const r2 = await pret(canon, o2, challenge, {}, PV_COLIS);
    expect(r2.status, r2.text).toBe(200);
    expect(r2.json['status']).toBe('ready');
    expect(marques(await ligne(canon, o2)).readyAt).toBe(r2.json['confirmedAt']);
    await attendreFait(o2);
    expect(faitsPour(o1)).toHaveLength(1);
    expect(faitsPour(o2)).toHaveLength(1);
    expect(faitsPour(o2)[0]!.fact).toEqual({ orderId: o2, ready: true, asOf: r2.json['confirmedAt'], supplierRef: SUPPLIER });
  });
});
