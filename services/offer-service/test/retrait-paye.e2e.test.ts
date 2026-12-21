import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { portePret } from './sera-pret.js';
import { FulfillmentProgressPayloadSchema, PlatformEventSchema } from '@platform/contracts';
import { gardePhotos } from './doubles/garde-photos.js';
import { journalDeLOffre } from './journal-offre.js';

/**
 * ═══ RETRAIT-PAYE-1 — « Retirer cette commande » keeps a paid order on its way ═══
 *
 * The retire was ruled for test orders (2026-08-10), but each order here was
 * registered on Shop+'s word that she paid, and the door cannot tell a test
 * from a sale. So it asks the road instead: delivered, back, refused at
 * pickup, or refused with her refund notice sent — else refused by name.
 *
 * B+I-13: « No seller-caused refund or logistics loss may delay the buyer's
 * refund ». A retired order has no refusal road left: « Annuler et
 * rembourser » and the supplier's « Refuser » both answer that the order is
 * unknown, and no `fulfillment.rejected.v1` can ever leave for Shop+.
 *
 * Driven through the REAL combined bundle on workerd. Every outcome is asked of
 * a READ (his board, the supplier's board) or of what the Shop+ stand-in
 * actually RECEIVED — never of the retire's own answer alone.
 *
 * ⚠ THE SHOP+ STAND-IN takes what Shop+'s progress door takes, on its secret,
 * and the test holds each body to the canon envelope and the strict progress
 * payload (the parse Shop+ runs on receipt). THE SÉRA DOUBLE answers the two
 * verify doors with Séra's own shape (`{ok:true, verdict}`), as
 * `annuler-rembourser.e2e.test.ts` certifies it.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const FULFILL_SECRET = 'test-fulfillment-write-secret-retrait';
const OPS_SECRET = 'test-fulfillment-ops-secret-retrait';
const PROGRESS_SECRET = 'test-progress-write-secret-retrait';
const SERA_SECRET = 'test-sera-intake-secret-retrait';
const T0 = '2026-12-01T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-retrait-pagne';

/** What the Shop+ stand-in received, verbatim, on its own secret. */
const recu: string[] = [];
let shopInjoignable = false;
const RAMASSAGE: Record<string, string> = {};
const RETOUR: Record<string, string> = {};
let seraServer: Server;
let seraBase = '';
const persist = mkdtempSync(join(tmpdir(), 'retrait-paye-'));
let mf: Miniflare;
let code = '';

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const answer = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) return answer(401, { error: 'unauthorized' });
      if (req.url === '/intake/readiness') {
        const r = porte(Buffer.concat(chunks).toString('utf8'));
        return answer(r.status, r.body);
      }
      let b: Record<string, unknown> | null = null;
      try { b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; } catch { /* malformed */ }
      const s = (v: unknown): v is string => typeof v === 'string' && v !== '';
      if (b === null || !s(b['command_id']) || !s(b['orderId']) || !s(b['code'])) return answer(400, { ok: false, reason: 'malformed' });
      const book = req.url === '/intake/ramassage/verify' ? RAMASSAGE : req.url === '/intake/retour/verify' ? RETOUR : null;
      if (book === null) return answer(404, { error: 'not_found' });
      const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const attendu = book[b['orderId']];
      return answer(200, { ok: true, verdict: attendu !== undefined && norm(b['code']) === norm(attendu) ? 'confirme' : 'non_confirme' });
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
      FULFILLMENT_WRITE_SECRET: FULFILL_SECRET,
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      PROGRESS_WRITE_SECRET: PROGRESS_SECRET,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
    serviceBindings: {
      MEDIA_PHOTO: gardePhotos,
      STOREFRONT: async (request: Request) => {
        if (shopInjoignable) return Response.json({ ok: false }, { status: 503 });
        if (request.headers.get('Authorization') !== `Bearer ${PROGRESS_SECRET}`) {
          return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
        }
        recu.push(await request.text());
        return Response.json({ ok: true, status: 'recorded' });
      },
    },
  });
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  const seeded = await post('/offers', {
    commandId: 'seed-retrait',
    offerId: 'offer-retrait-pagne',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (retrait)', productCode: 'RETRAIT-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
      effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 30,
    asOf: T0,
  });
  expect(seeded.status, seeded.text).toBe(200);
});

afterAll(async () => {
  await mf?.dispose();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

async function call(method: 'GET' | 'POST', path: string, body: unknown, auth: string | null) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth === null ? {} : { Authorization: auth }) },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const ops = `Bearer ${OPS_SECRET}`;
const post = (path: string, body: unknown, auth: string | null = ops) => call('POST', path, body, auth);
const get = (path: string, auth: string | null = ops) => call('GET', path, null, auth);
const retirer = (orderId: string) => post('/fulfillment/order/retirer', { orderId });

const payer = (orderId: string) =>
  post(
    '/fulfillment/order-confirmed',
    {
      name: 'order.confirmed.v1',
      envelope: {
        command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
        aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
      },
      payload: {
        orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
        paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 9_000,
      },
    },
    `Bearer ${FULFILL_SECRET}`,
  );

async function pret(orderId: string): Promise<void> {
  expect((await post('/fulfillment/accept', { orderId }, `Bearer ${code}`)).status).toBe(200);
  const ch = await post('/fulfillment/ready/challenge', { orderId }, `Bearer ${code}`);
  expect(ch.status, ch.text).toBe(200);
  const ready = await post(
    '/fulfillment/ready',
    {
      orderId,
      photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'c'.repeat(64), mimeType: 'image/jpeg' },
      readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true,
      at: new Date().toISOString(),
    },
    `Bearer ${code}`,
  );
  expect(ready.status, ready.text).toBe(200);
}

const rejetsPour = (orderId: string) =>
  recu.filter((body) => {
    const e = JSON.parse(body) as { name?: string; payload?: { orderId?: string } };
    return e.name === 'fulfillment.rejected.v1' && e.payload?.orderId === orderId;
  });

async function attendre(check: () => boolean, timeoutMs = 12_000): Promise<void> {
  const started = Date.now();
  while (!check() && Date.now() - started < timeoutMs) await new Promise((r) => setTimeout(r, 50));
}

async function ligneChezLui(orderId: string): Promise<Record<string, unknown> | undefined> {
  const list = await get('/fulfillment/orders');
  expect(list.status, list.text).toBe(200);
  return (list.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
}
async function ligneChezLeFournisseur(orderId: string): Promise<Record<string, unknown> | undefined> {
  const mine = await get('/fulfillment/mine', `Bearer ${code}`);
  expect(mine.status, mine.text).toBe(200);
  return (mine.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
}

describe('R1 — a paid order not yet « prêt »: « Retirer » keeps it, and its refund road stays open', () => {
  const ORDER = 'ord-rp-01';

  it('is refused by name and writes nothing; « Annuler et rembourser » then refunds her, and exactly one refusal reaches Shop+', async () => {
    expect((await payer(ORDER)).status).toBe(200);
    expect((await post('/fulfillment/accept', { orderId: ORDER }, `Bearer ${code}`)).status).toBe(200);
    const avant = await ligneChezLui(ORDER);
    expect(avant, 'the stage: a paid, accepted order on his board').toBeDefined();

    const retire = await retirer(ORDER);
    expect.soft(`${retire.status} ${retire.json['reason'] ?? retire.json['status']}`, retire.text).toBe('409 route_en_cours');
    expect.soft(retire.json).toEqual({ ok: false, reason: 'route_en_cours' });

    // WRITES NOTHING — asked of both boards, field for field.
    expect.soft(await ligneChezLui(ORDER), 'his board lost the order').toEqual(avant);
    expect.soft(await ligneChezLeFournisseur(ORDER), 'the supplier lost the order').toBeDefined();

    // The road the retire would have closed: her refund.
    const annule = await post('/fulfillment/order/annuler', { orderId: ORDER });
    expect(`${annule.status} ${annule.json['status'] ?? annule.json['reason']}`, annule.text).toBe('200 annulee');
    const at = annule.json['refusedAt'] as string;
    await attendre(() => rejetsPour(ORDER).length === 1);
    await new Promise((r) => setTimeout(r, 300));
    const envoyes = rejetsPour(ORDER);
    expect(envoyes, 'what Shop+ received, not what the door answered').toHaveLength(1);
    const event = PlatformEventSchema.safeParse(JSON.parse(envoyes[0]!));
    expect(event.success).toBe(true);
    const payload = FulfillmentProgressPayloadSchema.safeParse(event.success ? event.data.payload : null);
    expect(payload.success && payload.data).toEqual({ orderId: ORDER, at });
  });
});

describe('R2 — after « prêt »: « Retirer » keeps the order on both boards until its road ends', () => {
  const ORDER = 'ord-rp-02';

  it('is refused by name; his board and the supplier\'s still carry it, made ready', async () => {
    expect((await payer(ORDER)).status).toBe(200);
    await pret(ORDER);
    const avant = await ligneChezLui(ORDER);
    expect(typeof (avant?.['fulfillment'] as Record<string, unknown> | undefined)?.['readyAt']).toBe('string');

    const retire = await retirer(ORDER);
    expect.soft(`${retire.status} ${retire.json['reason'] ?? retire.json['status']}`, retire.text).toBe('409 route_en_cours');

    expect(await ligneChezLui(ORDER), 'his board lost a paid order on its road').toEqual(avant);
    const sienne = await ligneChezLeFournisseur(ORDER);
    expect(sienne, 'the supplier lost a paid order he made ready').toBeDefined();
    expect(typeof (sienne?.['fulfillment'] as Record<string, unknown> | undefined)?.['readyAt']).toBe('string');
  });
});

/** A written-after-the-answer row (a delivered notice, a unit back on sale)
 *  lands a beat after the act — the same beat `annuler-rembourser` gives it. */
async function retirerApresUnTemps(orderId: string) {
  let r = await retirer(orderId);
  for (let i = 0; i < 40 && r.status === 409; i += 1) {
    await new Promise((res) => setTimeout(res, 50));
    r = await retirer(orderId);
  }
  return r;
}
async function remis(orderId: string): Promise<void> {
  RAMASSAGE[orderId] = `RMS-${orderId.slice(-2)}`;
  const v = await post('/fulfillment/ramassage/verify', { orderId, codeRamassage: RAMASSAGE[orderId] }, `Bearer ${code}`);
  expect(`${v.status} ${v.json['verdict']}`, v.text).toBe('200 confirme');
}
const refusEvent = (orderId: string, payload: Record<string, unknown>) => ({
  name: 'delivery.refused.v1',
  envelope: {
    command_id: `refusal-${orderId}`, correlation_id: `corr-${orderId}`,
    aggregateVersion: 9, actor: 'sera:custody', serverTime: T0, version: 'v1',
  },
  payload: { order_id: orderId, task_id: `task-${orderId}`, ...payload },
});
/** The product's counter, asked of the offer itself (`retour-rayon.e2e.test.ts`). */
async function disponible(): Promise<number> {
  const j = await journalDeLOffre(mf, 'offer-retrait-pagne');
  expect(j.status, j.text).toBe(200);
  expect(typeof j.json['available'], j.text).toBe('number');
  return j.json['available'] as number;
}
async function partiDesDeuxTableaux(orderId: string): Promise<void> {
  expect(await ligneChezLui(orderId), 'still on his board').toBeUndefined();
  expect(await ligneChezLeFournisseur(orderId), 'still on the supplier board — and his code still opens it').toBeUndefined();
}

describe('controls — an order whose road HAS ended still leaves, as before', () => {
  it('refused by the supplier, its notice delivered to Shop+: retired from both boards', async () => {
    const ORDER = 'ord-rp-c1';
    expect((await payer(ORDER)).status).toBe(200);
    const refus = await post('/fulfillment/refuse', { orderId: ORDER }, `Bearer ${code}`);
    expect(refus.json['status'], refus.text).toBe('refused');
    await attendre(() => rejetsPour(ORDER).length === 1);
    const r = await retirerApresUnTemps(ORDER);
    expect(`${r.status} ${r.json['status']}`, r.text).toBe('200 retire');
    await partiDesDeuxTableaux(ORDER);
  });

  it('delivered: retired at once', async () => {
    const ORDER = 'ord-rp-c2';
    expect((await payer(ORDER)).status).toBe(200);
    const d = await post(
      '/fulfillment/delivered',
      {
        name: 'delivery.validated.v1',
        envelope: {
          command_id: `delivered-${ORDER}`, correlation_id: `corr-${ORDER}`,
          aggregateVersion: 12, actor: 'sera:custody', serverTime: T0, version: 'v1',
        },
        payload: { order_id: ORDER, task_id: `task-${ORDER}`, validation_id: `val-${ORDER}`, result: 'validated', settlement_eligibility: true, supplier_ref: SUPPLIER },
      },
      `Bearer ${FULFILL_SECRET}`,
    );
    expect(d.status, d.text).toBe(200);
    const stock = await disponible();
    const r = await retirer(ORDER);
    expect(`${r.status} ${r.json['status']}`, r.text).toBe('200 retire');
    await partiDesDeuxTableaux(ORDER);
    expect(await disponible(), 'retiring an order moved the catalogue').toBe(stock);
  });

  it('refused by the rider at pickup: retired at once', async () => {
    const ORDER = 'ord-rp-c4';
    expect((await payer(ORDER)).status).toBe(200);
    await pret(ORDER);
    await remis(ORDER);
    const p = await post(
      '/fulfillment/delivery-refused',
      refusEvent(ORDER, { rejection: 'pickup_refusal', fault_class: 'seller', failed_checks: ['item_mismatch'] }),
      `Bearer ${FULFILL_SECRET}`,
    );
    expect(p.status, p.text).toBe(200);
    const r = await retirer(ORDER);
    expect(`${r.status} ${r.json['status']}`, r.text).toBe('200 retire');
    await partiDesDeuxTableaux(ORDER);
  });

  it('refused at her door: kept while it is on its way back, retired once he confirms the return', async () => {
    const ORDER = 'ord-rp-c3';
    expect((await payer(ORDER)).status).toBe(200);
    await pret(ORDER);
    await remis(ORDER);
    const p = await post(
      '/fulfillment/delivery-refused',
      refusEvent(ORDER, { family: 'return', reason_code: 'change_of_mind', fault_class: 'buyer', fee_retained: true }),
      `Bearer ${FULFILL_SECRET}`,
    );
    expect(p.status, p.text).toBe(200);
    const avant = await ligneChezLui(ORDER);
    const garde = await retirer(ORDER);
    expect(`${garde.status} ${garde.json['reason']}`, garde.text).toBe('409 route_en_cours');
    expect(await ligneChezLui(ORDER), 'a parcel on its way back lost its order').toEqual(avant);

    RETOUR[ORDER] = 'RTR-C3';
    const v = await post('/fulfillment/retour/verify', { orderId: ORDER, codeRetour: RETOUR[ORDER] }, `Bearer ${code}`);
    expect(`${v.status} ${v.json['verdict']}`, v.text).toBe('200 confirme');
    const r = await retirerApresUnTemps(ORDER);
    expect(`${r.status} ${r.json['status']}`, r.text).toBe('200 retire');
    await partiDesDeuxTableaux(ORDER);
  });

  it('a refund notice Shop+ has not received answers refus_en_attente first, as before, then leaves once it is delivered', async () => {
    const ORDER = 'ord-rp-c5';
    expect((await payer(ORDER)).status).toBe(200);
    shopInjoignable = true;
    try {
      const refus = await post('/fulfillment/refuse', { orderId: ORDER }, `Bearer ${code}`);
      expect(refus.json['status'], refus.text).toBe('refused');
      const r = await retirer(ORDER);
      expect(`${r.status} ${r.json['reason']}`, r.text).toBe('409 refus_en_attente');
      expect(await ligneChezLui(ORDER)).toBeDefined();
    } finally {
      shopInjoignable = false;
    }
    await attendre(() => rejetsPour(ORDER).length === 1);
    const r = await retirerApresUnTemps(ORDER);
    expect(`${r.status} ${r.json['status']}`, r.text).toBe('200 retire');
  });

  it('an order this book never knew answers inconnu, as before', async () => {
    const r = await retirer('ord-rp-jamais-vu');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, status: 'inconnu' });
  });
});
