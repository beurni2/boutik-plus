import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PackageLostEventSchema } from '@platform/contracts';
import { admettre } from './admettre.js';
import { portePret } from './sera-pret.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ A PARCEL SÉRA DECLARED LOST ENDS THE SUPPLIER'S ORDER ═══
 *
 * Founder choice 4: when Séra declares a parcel lost, the supplier's order
 * ends (« Séra a déclaré ce colis perdu. L'acheteuse est remboursée. Vous
 * n'avez rien à faire. »). Nothing is ever taken from him. The founder may
 * « Retirer » it, and the one-open-order limit counts it closed.
 *
 * The fact is the canon `package.lost.v1` (one event per order, no money,
 * no person, no code), sent by Séra to Shop+, which passes it here word for
 * word, on the same intake key as the delivered and refused facts. This
 * book is the RECEIVER: it ships before or with the sender.
 *
 * His own list carries a lost order with Séra's instant ALONE: a supplier
 * page older than this mark then reads no mark it knows and leaves the row
 * out, where with his handover mark beside it, it would file a lost parcel
 * under « en route ». The founder's board keeps every mark.
 *
 * The real offer Worker under Miniflare; Séra's pickup-code check is the
 * stand-in this repo's other suites use (it confirms the code it was given).
 * Every outcome is asked of a READ (the supplier's own list, the founder's
 * board, the limit's next answer, the product delete), never of the intake's
 * answer alone.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-fulfillment-ops-secret-perdu';
const INTAKE = 'test-fulfillment-write-secret-perdu';
const READ = 'test-supply-read-secret-perdu';
const SERA = 'test-sera-intake-secret-perdu';
const RAMASSAGE: Record<string, string> = {};
let seraServer: Server;
const SUPPLIER = 'F-0001';
const PV = 'pv-perdu-a';
const PV_B = 'pv-perdu-b';
const persist = mkdtempSync(join(tmpdir(), 'colis-perdu-carnet-'));
let mf: Miniflare;
let code = '';

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string | null) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cle === null ? {} : { Authorization: `Bearer ${cle}` }) },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

const T_PAYE = '2026-12-02T08:00:00.000Z';
const T_PERDU = '2026-12-02T15:30:00.000Z';

const payee = (orderId: string, pv = PV) =>
  appel('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T_PAYE, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T_PAYE, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  }, INTAKE);

/** The canon fact, as Séra builds it and Shop+ passes it on. */
function perduEvent(orderId: string, at = T_PERDU): Record<string, unknown> {
  return {
    name: 'package.lost.v1',
    envelope: { command_id: `perdu-${orderId}`, correlation_id: `corr-perdu-${orderId}`, aggregateVersion: 1, actor: 'sera:custody', serverTime: at, version: 'v1' },
    payload: { orderId, at },
  };
}
const perdu = (event: unknown, cle: string | null = INTAKE) => appel('POST', '/fulfillment/package-lost', event, cle);

async function ligneFournisseur(orderId: string): Promise<Record<string, unknown> | undefined> {
  const r = await appel('GET', '/fulfillment/mine', null, code);
  expect(r.status, r.text).toBe(200);
  return (r.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
}
async function ligneFondateur(orderId: string): Promise<Record<string, unknown> | undefined> {
  const r = await appel('GET', '/fulfillment/orders', null, OPS);
  expect(r.status, r.text).toBe(200);
  return (r.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === orderId);
}

/** His three acts before the parcel left: accepted, made ready, handed to the rider (Séra confirms the code). */
async function sesTroisMarques(orderId: string): Promise<void> {
  expect((await appel('POST', '/fulfillment/accept', { orderId }, code)).status).toBe(200);
  const ch = await appel('POST', '/fulfillment/ready/challenge', { orderId }, code);
  expect(ch.status, ch.text).toBe(200);
  const pret = await appel('POST', '/fulfillment/ready', {
    orderId,
    photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  }, code);
  expect(pret.status, pret.text).toBe(200);
  RAMASSAGE[orderId] = `RMS-${orderId.slice(-1)}`;
  const v = await appel('POST', '/fulfillment/ramassage/verify', { orderId, codeRamassage: RAMASSAGE[orderId] }, code);
  expect(`${v.status} ${v.json['verdict']}`, v.text).toBe('200 confirme');
}

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const morceaux: Buffer[] = [];
    req.on('data', (c: Buffer) => morceaux.push(c));
    req.on('end', () => {
      const repondre = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.headers['authorization'] !== `Bearer ${SERA}`) return repondre(401, { error: 'unauthorized' });
      if (req.url === '/intake/readiness') {
        const r = porte(Buffer.concat(morceaux).toString('utf8'));
        return repondre(r.status, r.body);
      }
      if (req.url !== '/intake/ramassage/verify') return repondre(404, { error: 'not_found' });
      let b: Record<string, unknown> | null = null;
      try { b = JSON.parse(Buffer.concat(morceaux).toString('utf8')) as Record<string, unknown>; } catch { /* malformed */ }
      const s = (v: unknown): v is string => typeof v === 'string' && v !== '';
      if (b === null || !s(b['command_id']) || !s(b['orderId']) || !s(b['code'])) return repondre(400, { ok: false, reason: 'malformed' });
      const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const attendu = RAMASSAGE[b['orderId']];
      return repondre(200, { ok: true, verdict: attendu !== undefined && norm(b['code']) === norm(attendu) ? 'confirme' : 'non_confirme' });
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ,
      SERA_INTAKE_BASE: `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`, SERA_INTAKE_SECRET: SERA,
    },
  });
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  for (const pv of [PV, PV_B]) {
    const r = await appel('POST', '/offers', {
      commandId: `seed-${pv}`,
      offerId: `offer-${pv}`,
      product: {
        id: pv, supplierId: SUPPLIER, version: 1, name: `Pagne ${pv}`, productCode: pv.toUpperCase(), facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 5,
      assets: PHOTOS,
      asOf: new Date().toISOString(),
    }, OPS);
    expect(r.status, r.text).toBe(200);
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('the door: the intake key only, the canon fact only', () => {
  it('the fact built here is the canon one (so every refusal below is about the door, not the fixture)', () => {
    expect(PackageLostEventSchema.safeParse(perduEvent('ord-x')).success).toBe(true);
  });

  it('no key, a wrong key, and the founder\'s key are all 401, and nothing is written', async () => {
    expect((await payee('ord-perdu-cle')).status).toBe(200);
    for (const cle of [null, 'mauvaise', OPS]) {
      const r = await perdu(perduEvent('ord-perdu-cle'), cle);
      expect(r.status, `key ${cle}: ${r.text}`).toBe(401);
    }
    expect(((await ligneFournisseur('ord-perdu-cle'))?.['fulfillment'] as Record<string, unknown> | undefined)?.['lostAt']).toBeUndefined();
  });

  it('a fact that is not the canon one is refused by name, and nothing is written', async () => {
    const pasCanon: unknown[] = [
      { ...perduEvent('ord-perdu-cle'), name: 'delivery.validated.v1' },
      { ...perduEvent('ord-perdu-cle'), payload: { orderId: 'ord-perdu-cle' } },
      { ...perduEvent('ord-perdu-cle'), payload: { orderId: 'ord-perdu-cle', at: T_PERDU, amount: 8_000 } },
      { ...perduEvent('ord-perdu-cle'), payload: { orderId: 'ord-perdu-cle', at: T_PERDU, riderId: 'r-1' } },
      null,
    ];
    for (const e of pasCanon) {
      const r = await perdu(e);
      expect({ status: r.status, reason: r.json['reason'] }, `${JSON.stringify(e)} → ${r.text}`).toEqual({ status: 400, reason: 'event_not_canonical' });
    }
    expect(((await ligneFournisseur('ord-perdu-cle'))?.['fulfillment'] as Record<string, unknown> | undefined)?.['lostAt']).toBeUndefined();
  });

  it('an order this book never registered is 404 by name, so the sender tries again later', async () => {
    const r = await perdu(perduEvent('ord-jamais-vue'));
    expect({ status: r.status, json: r.json }, r.text).toEqual({ status: 404, json: { ok: false, reason: 'unknown_order' } });
  });
});

describe('the order ends on every list', () => {
  it('his own list carries Séra\'s instant alone; the founder\'s board keeps every mark beside it; the first fact wins', async () => {
    expect((await payee('ord-perdu-1')).status).toBe(200);
    await sesTroisMarques('ord-perdu-1');
    const avant = (await ligneFournisseur('ord-perdu-1'))?.['fulfillment'] as Record<string, unknown> | undefined;
    expect(Object.keys(avant ?? {}).sort(), 'his three marks are on his list before the fact').toEqual(['acceptedAt', 'handedOverAt', 'readyAt']);
    const r = await perdu(perduEvent('ord-perdu-1'));
    expect(r.status, r.text).toBe(200);
    expect(r.json['ok']).toBe(true);

    const encore = await perdu(perduEvent('ord-perdu-1', '2026-12-03T09:00:00.000Z'));
    expect(encore.status, `a replay is absorbed: ${encore.text}`).toBe(200);

    const chezLui = (await ligneFournisseur('ord-perdu-1'))?.['fulfillment'] as Record<string, unknown> | undefined;
    expect(chezLui, 'the supplier\'s list: Séra\'s instant and nothing else').toEqual({ lostAt: T_PERDU });
    const chezLeFondateur = (await ligneFondateur('ord-perdu-1'))?.['fulfillment'] as Record<string, unknown> | undefined;
    expect(chezLeFondateur, 'the founder\'s board').toMatchObject({
      acceptedAt: expect.any(String), readyAt: expect.any(String), handedOverAt: expect.any(String), lostAt: T_PERDU,
    });
  });

  it('« Retirer » takes it off the book', async () => {
    const r = await appel('POST', '/fulfillment/order/retirer', { orderId: 'ord-perdu-1' }, OPS);
    expect(r.status, r.text).toBe(200);
    expect(await ligneFondateur('ord-perdu-1'), 'still on the board').toBeUndefined();
    expect(await ligneFournisseur('ord-perdu-1'), 'still on his list').toBeUndefined();
  });

  it('the product it was sold from may be deleted: a lost order is not an open one', async () => {
    expect((await payee('ord-perdu-2', PV_B)).status).toBe(200);
    expect((await perdu(perduEvent('ord-perdu-2'))).status).toBe(200);
    const r = await appel('POST', '/offers/delete', { commandId: 'del-perdu-b', offerId: `offer-${PV_B}`, productVersionId: PV_B }, OPS);
    expect(`${r.status} ${r.json['status'] ?? r.json['error']}`, r.text).toBe('200 deleted');
  });
});

describe('the one-open-order limit counts it closed', () => {
  it('switched on: his order on the road blocks the next one; once Séra declares it lost, the next one holds', async () => {
    // The door tests above left one order of his on the road: the founder cancels it, so only the order below counts.
    const annule = await appel('POST', '/fulfillment/order/annuler', { orderId: 'ord-perdu-cle' }, OPS);
    expect(annule.json['status'], annule.text).toBe('annulee');
    expect((await appel('POST', '/fulfillment/limite-provisoire', { actif: true }, OPS)).status).toBe(200);
    expect((await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV, reservationId: 'res-perdu-3', orderId: 'ord-perdu-3' }, INTAKE)).status).toBe(200);
    expect((await payee('ord-perdu-3')).status).toBe(200);
    const avant = await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV, reservationId: 'res-perdu-4', orderId: 'ord-perdu-4' }, INTAKE);
    expect(avant.status, `the order on the road did not count: ${avant.text}`).toBe(409);

    expect((await perdu(perduEvent('ord-perdu-3'))).status).toBe(200);
    const apres = await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV, reservationId: 'res-perdu-4', orderId: 'ord-perdu-4' }, INTAKE);
    expect(apres.status, `a lost order still blocked him: ${apres.text}`).toBe(200);
    expect((await appel('POST', '/fulfillment/limite-provisoire', { actif: false }, OPS)).status).toBe(200);
  });
});
