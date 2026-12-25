import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre, type Admis } from './admettre.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { ServicePush } from './doubles/service-push.js';
import { PHOTOS } from './photos.js';

/**
 * SONNERIE-1 — FROM THE PAID ORDER TO THE RING, ON THE REAL WORKER.
 *
 * `sonnerie.test.ts` drives the order book on a clock it moves. Here the real
 * bundle runs on workerd, through its own front door, on the real clock: the
 * page reads the key and gives a phone's address, Shop+'s paid orders arrive on
 * their own door, and the ring leaves by the Worker's own outbound call, signed
 * by workerd's own cryptography, to a phone maker's service that checks it
 * (doubles/service-push.ts: its bounds are at its top).
 *
 * The outcome is asked of that service and of the Worker's stored rows, read
 * with it stopped.
 */

const persist = mkdtempSync(join(tmpdir(), 'sonnerie-'));
const OPS = 'test-fulfillment-ops-secret-sonnerie';
const INTAKE = 'test-fulfillment-write-secret-sonnerie';
const T0 = '2026-12-08T08:00:00.000Z';
const ordre = (n: number): string => `ord-quote-5e471e22-0000-4000-8000-${String(n).padStart(12, '0')}`;

const push = new ServicePush();
/** Everything this Worker called outside, whoever was asked. */
const dehors: string[] = [];
let mf: Miniflare | undefined;
let awa: Admis;
let issa: Admis;
let tel = '';
let telIssa = '';

async function appel(methode: 'GET' | 'POST', path: string, cle: string, body?: unknown) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method: methode,
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json, cors: res.headers.get('Access-Control-Allow-Origin') };
}

async function publier(pv: string, supplierId: string): Promise<void> {
  const r = await appel('POST', '/offers', OPS, {
    commandId: `seed-${pv}`, offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId, version: 1, name: 'Pagne', productCode: pv, facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 9, assets: PHOTOS, asOf: T0,
  });
  expect(r.status, r.text).toBe(200);
}

async function payer(orderId: string, pv: string): Promise<void> {
  const r = await appel('POST', '/fulfillment/order-confirmed', INTAKE, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `c-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
  });
  expect(r.status, r.text).toBe(200);
}

/** The page's own asks: read the key, subscribe the phone with it, give its address. */
async function allumer(code: string): Promise<string> {
  const lue = await appel('GET', '/fulfillment/sonnerie', code);
  expect(lue.status, lue.text).toBe(200);
  const endpoint = push.abonner(lue.json['cle'] as string);
  const r = await appel('POST', '/fulfillment/sonnerie', code, { endpoint, cle: lue.json['cle'] });
  expect({ status: r.status, json: r.json, cors: r.cors }, r.text).toEqual({ status: 200, json: { ok: true }, cors: '*' });
  return endpoint;
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function attendreQue(cond: () => boolean, ms: number): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await pause(50);
}

/** Every stored key with its row, as the runtime wrote it. Read with the Worker stopped. */
function rangees(): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) { marcher(p); continue; }
      if (!p.endsWith('.sqlite') || p.includes('metadata')) continue;
      const db = new DatabaseSync(p, { readOnly: true });
      try {
        if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
        for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as { key: string; value: Uint8Array }[]) {
          out.set(r.key, deserialize(Buffer.from(r.value)));
        }
      } finally {
        db.close();
      }
    }
  };
  marcher(persist);
  return out;
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/worker/worker.mjs',
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    outboundService: (request: Request) => {
      dehors.push(request.url);
      return push.fetch(request);
    },
  });
  awa = await admettre(mf, OPS, 'Awa Ouédraogo');
  issa = await admettre(mf, OPS, 'Issa Kaboré');
  await publier('pv-awa', awa.supplierId);
  await publier('pv-issa', issa.supplierId);
  tel = await allumer(awa.code);
  telIssa = await allumer(issa.code);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('from the paid order to the ring, on the real Worker', () => {
  it('two articles of one parcel ring the supplier’s phone once; a phone that was stopped, or whose code was cut, stays silent; what is stored is what may be', async () => {
    // An order arrives for Issa, and their code is cut before the ring leaves.
    await payer(ordre(3), 'pv-issa');
    expect((await appel('POST', '/fulfillment/supplier-code/revoke', OPS, { supplierId: issa.supplierId })).json).toMatchObject({ ok: true, status: 'revoked' });
    // Awa's other phone asked too, then was stopped.
    const range = await allumer(awa.code);
    expect((await appel('POST', '/fulfillment/sonnerie/arreter', awa.code, { endpoint: range })).json).toEqual({ ok: true });
    const debut = Date.now();
    await payer(ordre(1), 'pv-awa');
    await payer(ordre(2), 'pv-awa');

    await attendreQue(() => push.demandes.length > 0, 20_000);
    expect(Date.now() - debut, 'the ring waits for the parcel’s other articles').toBeGreaterThan(9_000);
    expect(push.demandes, 'the maker accepted it: address, signature, hours and headers').toEqual([{ endpoint: tel, status: 201 }]);
    const ring = push.recus[0]!;
    expect({ corps: ring.corps, taille: ring.headers['content-length'], sub: ring.jwt.sub }).toEqual({
      corps: '', taille: '0', sub: 'https://boutik-plus-fournisseur.pages.dev',
    });

    // A second look at the clock: nothing else leaves, for anyone.
    await pause(1_500);
    expect(push.demandes).toHaveLength(1);
    expect(dehors, 'and the Worker called nobody else').toEqual([tel]);

    // The phone that asked is told to no one: not the supplier's own list, not the founder's.
    const lectures = await Promise.all([
      appel('GET', '/fulfillment/mine', awa.code), appel('GET', '/fulfillment/orders', OPS), appel('GET', '/fulfillment/supplier-codes', OPS),
    ]);
    for (const l of lectures) {
      expect(l.status, l.text).toBe(200);
      expect(l.text).not.toContain('fcm.googleapis.com');
    }

    await mf!.dispose();
    mf = undefined;
    const lignes = rangees();
    expect([...lignes.keys()].filter((k) => k.startsWith('sonn')).sort(), 'ASK THE BOOK: one phone, the key, no ring waiting').toEqual([
      `sonnerie:${awa.supplierId}`, 'sonneriecle',
    ]);
    expect((lignes.get(`sonnerie:${awa.supplierId}`) as { adresses: string[] }).adresses).toEqual([tel]);
    expect(JSON.stringify([...lignes]), 'ASK THE BOOK: the cut supplier’s phone is forgotten').not.toContain(telIssa);
  }, 60_000);
});
