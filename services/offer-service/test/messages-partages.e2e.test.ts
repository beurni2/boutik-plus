import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CodeCheckAnswerV1Schema,
  CodeCheckAskV1Schema,
  ReadinessMessageV1Schema,
  type CodeCheckAnswerV1,
  type DeliveryRefusedEvent,
  type DeliveryValidatedEvent,
  type StockHoldMessageV1,
  type StockReleaseMessageV1,
} from '@platform/contracts';

/**
 * ═══ MESSAGES-PARTAGES — the shared shapes, checked at both ends, on the offer Worker that runs ═══
 *
 * Execution Contract §3: « Producer/consumer conformance tests run in CI. »
 * The founder's plan: « The messages between apps get one shared shape in the
 * canon, checked at both ends. » Each shape is strict: a field it does not
 * name is refused by name at the receiver, and the sender checks its own
 * message before it sends.
 *
 * WHAT RUNS: the bundled offer Worker (dist/worker/worker.mjs) on workerd, no
 * Worker code stubbed. Séra is a local http origin that records every request
 * verbatim, on the network, and holds the bounds of Séra's real doors: its
 * intake key or 401, a body that fits the canon or 400, and an answer built
 * from the canon type. Shop+'s progress leg is left unbound: those rows wait.
 *
 * SENDS: the readiness fact and the two code-check asks, composed by the
 * Worker's own code; the bytes that crossed are parsed with the canon shape,
 * and the same bytes with one unknown field must fail it.
 *
 * RECEIVES: Séra's answer to each code check, `delivery.validated.v1`,
 * `delivery.refused.v1` in its four forms, the stock hold and its release.
 * Each is built with the canon type and the sender's own fields; it is taken,
 * and the BOOK says so. The same message with one unknown field is refused,
 * the refusal names the field, and the book says nothing moved.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const WRITE_SECRET = 'test-offer-write-secret-mp01';
const FULFILL_SECRET = 'test-fulfillment-write-secret-mp01';
const OPS_SECRET = 'test-fulfillment-ops-secret-mp01';
const READ_SECRET = 'test-supply-read-secret-mp01';
const SERA_SECRET = 'test-sera-intake-secret-mp01';
const T0 = '2026-11-29T08:00:00.000Z';
const T1 = '2026-11-29T09:00:00.000Z';
const T2 = '2026-11-29T10:00:00.000Z';
const SUPPLIER = 'supplier-mp-001';
const PV = 'pv-mp-pagne';
const PV_HOLD = 'pv-mp-hold';
const PV_HOLD_NEG = 'pv-mp-hold-neg';
const PV_REL = 'pv-mp-release';
const PV_PINS = 'pv-mp-pins';
const CODE_RAMASSAGE = 'KVN-38M';
const CODE_RETOUR = 'RTR-K7M';
const PHOTO = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'd'.repeat(64), mimeType: 'image/jpeg' };

type Json = Record<string, unknown>;

/** Every request the offer Worker sent to Séra, as it crossed the network. */
const versSera: { path: string; auth: string | null; body: string }[] = [];
/** When true, Séra's code-check answer carries one field the canon does not name. */
let reponseEnTrop = false;
let seraServer: Server;
let seraBase = '';

const norm = (v: string): string => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

beforeAll(async () => {
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const path = req.url ?? '';
      versSera.push({ path, auth: req.headers['authorization'] ?? null, body });
      const repondre = (status: number, json: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) return repondre(401, { error: 'unauthorized' });
      let lu: unknown = null;
      try { lu = JSON.parse(body); } catch { /* not JSON */ }
      if (path === '/intake/readiness') {
        const fait = ReadinessMessageV1Schema.safeParse(lu);
        if (!fait.success) return repondre(400, { ok: false, reason: 'malformed' });
        return repondre(200, { ok: true, orderId: fait.data.orderId, applied: true });
      }
      if (path === '/intake/ramassage/verify' || path === '/intake/retour/verify') {
        const ask = CodeCheckAskV1Schema.safeParse(lu);
        if (!ask.success) return repondre(400, { ok: false, reason: 'malformed' });
        const attendu = path === '/intake/ramassage/verify' ? CODE_RAMASSAGE : CODE_RETOUR;
        const reponse: CodeCheckAnswerV1 = CodeCheckAnswerV1Schema.parse({
          ok: true,
          verdict: norm(ask.data.code) === norm(attendu) ? 'confirme' : 'non_confirme',
        });
        return repondre(200, reponseEnTrop ? { ...reponse, extra: 'x' } : reponse);
      }
      return repondre(404, { ok: false });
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
  const minted = await appel('POST', '/fulfillment/supplier-code', OPS_SECRET, { supplierId: SUPPLIER });
  expect(minted.status, JSON.stringify(minted.json)).toBe(200);
  code = minted.json['code'] as string;
  for (const [pv, available] of [[PV, 50], [PV_HOLD, 1], [PV_HOLD_NEG, 1], [PV_REL, 1], [PV_PINS, 1]] as const) {
    const seeded = await appel('POST', '/offers', OPS_SECRET, offre(pv, available));
    expect(seeded.status, JSON.stringify(seeded.json)).toBe(200);
  }
}, 60_000);

const persist = mkdtempSync(join(tmpdir(), 'messages-partages-'));
let mf: Miniflare;
let code = '';

afterAll(async () => {
  await mf?.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

function offre(pv: string, available: number) {
  return {
    commandId: `seed-${pv}`,
    offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (messages)', productCode: `MP-${pv}`.slice(0, 20),
      facts: {}, category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
    },
    available,
    asOf: T0,
  };
}

async function appel(method: 'GET' | 'POST', path: string, bearer: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

/** Shop+'s paid order, on the intake it already uses. */
async function commande(orderId: string, pv = PV): Promise<void> {
  const r = await appel('POST', '/fulfillment/order-confirmed', FULFILL_SECRET, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 10_000 },
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
}

/** THE BOOK: his own list, read with his own code — the marks each fact leaves. */
async function marques(orderId: string): Promise<Json> {
  const r = await appel('GET', '/fulfillment/mine', code);
  const row = (r.json['orders'] as Json[] | undefined)?.find((o) => o['orderId'] === orderId);
  expect(row, `${orderId} is not on his list`).toBeDefined();
  return (row!['fulfillment'] as Json | undefined) ?? {};
}

/** THE BOOK for stock: the net count every selling road reads. */
async function enVente(pv: string): Promise<number | undefined> {
  const res = await mf.dispatchFetch(`http://o/supply-projection/${pv}`, { headers: { Authorization: `Bearer ${READ_SECRET}` } });
  return ((await res.json()) as { value?: { available?: number } }).value?.available;
}

/** What reached Séra for this order on this door: its raw bytes, parsed as JSON. */
async function arriveChezSera(path: string, orderId: string, timeoutMs = 10_000): Promise<Json> {
  const debut = Date.now();
  for (;;) {
    const vu = versSera.find((r) => r.path === path && r.body.includes(`"orderId":"${orderId}"`));
    if (vu !== undefined) return JSON.parse(vu.body) as Json;
    if (Date.now() - debut > timeoutMs) throw new Error(`nothing for ${orderId} reached Séra's ${path}: the sender kept it`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Séra's own envelope, as its custody spine composes every event it emits. */
const enveloppeSera = (command_id: string, orderId: string, serverTime: string) => ({
  command_id, correlation_id: `corr-${orderId}`, aggregateVersion: 9, actor: 'custody-service:e1', serverTime, version: '1',
});

describe('SENDS — each message leaves exactly as its canon shape says, on the bytes that crossed', () => {
  it('the readiness fact: accept, challenge, ready — what reaches Séra fits ReadinessMessageV1, supplierRef as sent today; one field more does not fit', async () => {
    const orderId = 'ord-mp-pret';
    await commande(orderId);
    expect((await appel('POST', '/fulfillment/accept', code, { orderId })).status).toBe(200);
    const defi = await appel('POST', '/fulfillment/ready/challenge', code, { orderId });
    expect(defi.status, JSON.stringify(defi.json)).toBe(200);
    const pret = await appel('POST', '/fulfillment/ready', code, {
      orderId, photoRef: PHOTO, readinessChallenge: defi.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
    });
    expect(pret.status, JSON.stringify(pret.json)).toBe(200);

    const fait = await arriveChezSera('/intake/readiness', orderId);
    const lu = ReadinessMessageV1Schema.safeParse(fait);
    expect(lu.success, `the readiness fact that crossed does not fit the canon: ${JSON.stringify(lu.error?.issues)}`).toBe(true);
    expect(fait).toEqual({ orderId, ready: true, asOf: pret.json['confirmedAt'], supplierRef: SUPPLIER });

    const enTrop = ReadinessMessageV1Schema.safeParse({ ...fait, extra: 'x' });
    expect(enTrop.success).toBe(false);
    expect(enTrop.error?.issues).toContainEqual(expect.objectContaining({ code: 'unrecognized_keys', keys: ['extra'] }));
  }, 30_000);

  for (const [porte, chemin, champDit, dit] of [
    ['pickup', '/intake/ramassage/verify', 'codeRamassage', CODE_RAMASSAGE],
    ['return', '/intake/retour/verify', 'codeRetour', CODE_RETOUR],
  ] as const) {
    it(`the ${porte} code-check ask: what reaches Séra fits CodeCheckAskV1; one field more does not fit`, async () => {
      const orderId = `ord-mp-ask-${porte}`;
      await commande(orderId);
      const door = porte === 'pickup' ? '/fulfillment/ramassage/verify' : '/fulfillment/retour/verify';
      const r = await appel('POST', door, code, { orderId, [champDit]: dit });

      // The bytes first: an ask Séra refused would otherwise hide behind the door's 503.
      const ask = await arriveChezSera(chemin, orderId, 2_000);
      const lu = CodeCheckAskV1Schema.safeParse(ask);
      expect(lu.success, `the ${porte} ask that crossed does not fit the canon: ${JSON.stringify(lu.error?.issues)}`).toBe(true);
      expect(lu.data).toMatchObject({ orderId, code: dit });
      expect(r.status, JSON.stringify(r.json)).toBe(200);

      const enTrop = CodeCheckAskV1Schema.safeParse({ ...ask, extra: 'x' });
      expect(enTrop.success).toBe(false);
      expect(enTrop.error?.issues).toContainEqual(expect.objectContaining({ code: 'unrecognized_keys', keys: ['extra'] }));
    }, 30_000);
  }
});

describe("RECEIVES — Séra's answer to each code check", () => {
  for (const [porte, door, champDit, dit, marque] of [
    ['pickup', '/fulfillment/ramassage/verify', 'codeRamassage', CODE_RAMASSAGE, 'handedOverAt'],
    ['return', '/fulfillment/retour/verify', 'codeRetour', CODE_RETOUR, 'returnedAt'],
  ] as const) {
    it(`${porte}: the canon answer is taken — « confirmé » reaches him and his book marks it`, async () => {
      const orderId = `ord-mp-rep-${porte}`;
      await commande(orderId);
      const r = await appel('POST', door, code, { orderId, [champDit]: dit });
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: true, verdict: 'confirme' });
      expect((await marques(orderId))[marque], `his book has no ${marque}`).toEqual(expect.any(String));
    }, 30_000);

    it(`${porte}: the same answer with one unknown field is not taken — 503 sera_unreachable, exactly as for an unreadable answer, and nothing is marked`, async () => {
      const orderId = `ord-mp-rep-trop-${porte}`;
      await commande(orderId);
      reponseEnTrop = true;
      try {
        const r = await appel('POST', door, code, { orderId, [champDit]: dit });
        expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('503 {"ok":false,"reason":"sera_unreachable"}');
      } finally {
        reponseEnTrop = false;
      }
      expect((await marques(orderId))[marque], `an answer the canon refuses marked ${marque}`).toBeUndefined();
    }, 30_000);
  }
});

describe('RECEIVES — delivery.validated.v1, as Séra emits it and Shop+ relays it', () => {
  const valide = (orderId: string): DeliveryValidatedEvent => ({
    name: 'delivery.validated.v1',
    envelope: enveloppeSera(`eligibility-${orderId}`, orderId, T2),
    payload: {
      order_id: orderId, task_id: `task-${orderId}`, validation_id: `val-${orderId}`,
      result: 'validated', settlement_eligibility: true, supplier_ref: SUPPLIER,
    },
  });

  it('the canon event is taken: delivered, and his book carries Séra’s instant', async () => {
    const orderId = 'ord-mp-livre';
    await commande(orderId);
    const r = await appel('POST', '/fulfillment/delivered', FULFILL_SECRET, valide(orderId));
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual({ ok: true, status: 'delivered', deliveredAt: T2 });
    expect((await marques(orderId))['deliveredAt']).toBe(T2);
  }, 30_000);

  it('one unknown field is refused 400 by name, and nothing is delivered', async () => {
    const orderId = 'ord-mp-livre-trop';
    await commande(orderId);
    const e = valide(orderId);
    const r = await appel('POST', '/fulfillment/delivered', FULFILL_SECRET, { ...e, payload: { ...e.payload, extra: 'x' } });
    expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('400 {"ok":false,"reason":"event_not_canonical","field":"payload.extra"}');
    expect((await marques(orderId))['deliveredAt']).toBeUndefined();
  }, 30_000);

  it('a validated event without the supplier’s reference is a body Séra never sends: refused 400, the field named, nothing delivered', async () => {
    const orderId = 'ord-mp-livre-sans-ref';
    await commande(orderId);
    const { supplier_ref: _ref, ...sansRef } = valide(orderId).payload;
    const r = await appel('POST', '/fulfillment/delivered', FULFILL_SECRET, { ...valide(orderId), payload: sansRef });
    expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('400 {"ok":false,"reason":"event_not_canonical","field":"payload.supplier_ref"}');
    expect((await marques(orderId))['deliveredAt']).toBeUndefined();
  }, 30_000);

  // The door's other refusals are pinned, byte for byte, in
  // ramassage-verify.e2e.test.ts (« only the CANONICAL event opens this door »,
  // « an UNREADABLE instant », « an order this book never registered »).
  it('an order id longer than the door allows keeps its old refusal, with no field', async () => {
    const r = await appel('POST', '/fulfillment/delivered', FULFILL_SECRET, valide(`ord-${'x'.repeat(256)}`));
    expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('400 {"ok":false,"reason":"event_not_canonical"}');
  }, 30_000);
});

describe('RECEIVES — delivery.refused.v1 in its four forms, as Séra emits them and Shop+ relays them', () => {
  const FORMES: readonly {
    nom: string;
    evenement: (orderId: string) => DeliveryRefusedEvent;
    reponse: Json;
    marque: 'pickupRefusedAt' | 'refuseePorteAt';
  }[] = [
    {
      nom: 'the rider refused the parcel at pickup',
      evenement: (o) => ({
        name: 'delivery.refused.v1',
        envelope: enveloppeSera(`pickup-refusal-${o}`, o, T1),
        payload: { order_id: o, task_id: `task-${o}`, rejection: 'pickup_refusal', fault_class: 'seller', failed_checks: ['produit_conforme'] },
      }),
      reponse: { ok: true, status: 'no_restock', faultClass: 'seller' },
      marque: 'pickupRefusedAt',
    },
    {
      nom: 'the proof of delivery was rejected',
      evenement: (o) => ({
        name: 'delivery.refused.v1',
        envelope: enveloppeSera(`rejected-${o}`, o, T1),
        payload: { order_id: o, task_id: `task-${o}`, result: 'rejected', reasons: ['damaged_on_arrival_claim'] },
      }),
      reponse: { ok: true, status: 'no_restock', faultClass: null },
      marque: 'refuseePorteAt',
    },
    {
      nom: 'the rider refused at the door for a fault',
      evenement: (o) => ({
        name: 'delivery.refused.v1',
        envelope: enveloppeSera(`door-valid-rejection-${o}`, o, T1),
        payload: { order_id: o, task_id: `task-${o}`, rejection: 'valid_rejection', fault_class: 'seller' },
      }),
      reponse: { ok: true, status: 'no_restock', faultClass: 'seller' },
      marque: 'refuseePorteAt',
    },
    {
      nom: 'the buyer refused at her door',
      evenement: (o) => ({
        name: 'delivery.refused.v1',
        envelope: enveloppeSera(`door-refusal-${o}`, o, T1),
        payload: { order_id: o, task_id: `task-${o}`, family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true },
      }),
      reponse: { ok: true, status: 'restock_on_return' },
      marque: 'refuseePorteAt',
    },
  ];

  for (const [i, forme] of FORMES.entries()) {
    it(`${forme.nom}: the canon form is taken with its usual answer, and his book marks it`, async () => {
      const orderId = `ord-mp-refus-${i + 1}`;
      await commande(orderId);
      const r = await appel('POST', '/fulfillment/delivery-refused', FULFILL_SECRET, forme.evenement(orderId));
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toEqual(forme.reponse);
      expect((await marques(orderId))[forme.marque], `his book has no ${forme.marque}`).toEqual(expect.any(String));
    }, 30_000);

    it(`${forme.nom}: one unknown field is refused 400 by name, and his book marks nothing`, async () => {
      const orderId = `ord-mp-refus-trop-${i + 1}`;
      await commande(orderId);
      const e = forme.evenement(orderId);
      const r = await appel('POST', '/fulfillment/delivery-refused', FULFILL_SECRET, { ...e, payload: { ...e.payload, extra: 'x' } });
      expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('400 {"ok":false,"reason":"event_not_canonical","field":"payload.extra"}');
      const m = await marques(orderId);
      expect(m['pickupRefusedAt'], 'a refused body marked a pickup refusal').toBeUndefined();
      expect(m['refuseePorteAt'], 'a refused body marked a refusal at the door').toBeUndefined();
    }, 30_000);
  }

  // Its 401 and its 200 unknown_order are pinned in stock-vendu.e2e.test.ts,
  // retour-rayon.e2e.test.ts and annuler-rembourser.e2e.test.ts. Its 400s were
  // pinned nowhere; they keep their exact old body, with no field.
  it('the door’s own 400s keep their exact old answer: not an event, another event’s name, an empty order id, an order id too long', async () => {
    const base = FORMES[0]!.evenement('ord-mp-refus-vieux');
    for (const corps of [
      { rien: true },
      { ...base, name: 'delivery.validated.v1' },
      { ...base, payload: { ...base.payload, order_id: '' } },
      { ...base, payload: { ...base.payload, order_id: `ord-${'x'.repeat(256)}` } },
    ]) {
      const r = await appel('POST', '/fulfillment/delivery-refused', FULFILL_SECRET, corps);
      expect(`${r.status} ${JSON.stringify(r.json)}`, JSON.stringify(corps).slice(0, 80)).toBe('400 {"ok":false,"reason":"event_not_canonical"}');
    }
  }, 30_000);
});

describe('RECEIVES — the stock hold and its release, as Shop+ composes them', () => {
  it('the canon hold holds the unit: held, and the selling count says 0', async () => {
    const hold = { productVersionId: PV_HOLD, reservationId: 'res-mp-1', orderId: 'ord-mp-hold-1' } satisfies StockHoldMessageV1;
    const r = await appel('POST', '/fulfillment/stock-hold', FULFILL_SECRET, hold);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json['status']).toBe('held');
    expect(await enVente(PV_HOLD)).toBe(0);
  }, 30_000);

  it('the same hold with one unknown field is refused 400 by name, and nothing is held', async () => {
    const hold = { productVersionId: PV_HOLD_NEG, reservationId: 'res-mp-2', orderId: 'ord-mp-hold-2' } satisfies StockHoldMessageV1;
    const r = await appel('POST', '/fulfillment/stock-hold', FULFILL_SECRET, { ...hold, extra: 'x' });
    expect(`${r.status} ${JSON.stringify(r.json)}`).toBe('400 {"error":"malformed","param":"extra"}');
    expect(await enVente(PV_HOLD_NEG)).toBe(1);
  }, 30_000);

  it('a release with one unknown field, or with a reason no app sends, is refused 400 by name and the unit stays held; the canon release gives it back', async () => {
    const hold = { productVersionId: PV_REL, reservationId: 'res-mp-3', orderId: 'ord-mp-hold-3' } satisfies StockHoldMessageV1;
    expect((await appel('POST', '/fulfillment/stock-hold', FULFILL_SECRET, hold)).json['status']).toBe('held');
    expect(await enVente(PV_REL)).toBe(0);
    const release = { productVersionId: PV_REL, reservationId: 'res-mp-3', reason: 'payment_failed' } satisfies StockReleaseMessageV1;

    const enTrop = await appel('POST', '/fulfillment/stock-hold/release', FULFILL_SECRET, { ...release, extra: 'x' });
    expect(`${enTrop.status} ${JSON.stringify(enTrop.json)}`).toBe('400 {"error":"malformed","param":"extra"}');
    expect(await enVente(PV_REL)).toBe(0);

    const autreRaison = await appel('POST', '/fulfillment/stock-hold/release', FULFILL_SECRET, { ...release, reason: 'cancelled' });
    expect(`${autreRaison.status} ${JSON.stringify(autreRaison.json)}`).toBe('400 {"error":"malformed","param":"reason"}');
    expect(await enVente(PV_REL)).toBe(0);

    const r = await appel('POST', '/fulfillment/stock-hold/release', FULFILL_SECRET, release);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual({ status: 'released', available: 1 });
    expect(await enVente(PV_REL)).toBe(1);
  }, 30_000);

  // 401, 409 insufficient_stock, held/idempotent/released are pinned in
  // stock-hold.e2e.test.ts; these bodies were pinned by status only.
  it('the door’s own refusals keep their exact answers: a missing product, reservation or order, and an unknown product', async () => {
    const cas: readonly [string, unknown, string][] = [
      ['/fulfillment/stock-hold', { reservationId: 'r', orderId: 'o' }, '400 {"error":"malformed","param":"productVersionId"}'],
      ['/fulfillment/stock-hold', { productVersionId: PV_PINS, orderId: 'o' }, '400 {"error":"malformed","param":"reservationId"}'],
      ['/fulfillment/stock-hold', { productVersionId: PV_PINS, reservationId: 'r' }, '400 {"error":"malformed","param":"orderId"}'],
      ['/fulfillment/stock-hold/release', { productVersionId: PV_PINS, reason: 'payment_failed' }, '400 {"error":"malformed","param":"reservationId"}'],
      ['/fulfillment/stock-hold', { productVersionId: 'pv-mp-jamais-vu', reservationId: 'r', orderId: 'o' }, '404 {"error":"not_found"}'],
      ['/fulfillment/stock-hold/release', { productVersionId: 'pv-mp-jamais-vu', reservationId: 'r', reason: 'payment_failed' }, '404 {"error":"not_found"}'],
    ];
    for (const [door, corps, attendu] of cas) {
      const r = await appel('POST', door, FULFILL_SECRET, corps);
      expect(`${r.status} ${JSON.stringify(r.json)}`, `${door} ${JSON.stringify(corps)}`).toBe(attendu);
    }
    expect(await enVente(PV_PINS)).toBe(1);
  }, 30_000);
});
