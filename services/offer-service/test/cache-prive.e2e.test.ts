import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ CACHE-PRIVE — EVERY ANSWER OF THIS WORKER SAYS « DO NOT KEEP » ═══
 *
 * The founder's rule for gated routes: `Cache-Control: private` EXPLICITLY,
 * never by omission — omission lets a browser or a phone's HTTP stack apply
 * heuristic freshness and write the answer to its disk. These answers carry
 * buyer quartiers, supplier codes in clear, his own orders. So the Worker's
 * single exit stamps `private, no-store` on every answer that did not choose
 * its own header, server side.
 *
 * Driven on the bundled Worker (dist/worker/worker.mjs) on workerd. Two
 * proofs: the private reads, called with their real keys, answer 200 with
 * the header; and EVERY route this Worker names — walked from its own route
 * table, not a hand-kept list — carries it on whatever it answers a caller
 * with no key.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-ops-cache-0030-kkkkkkkkkkkk';
const INTAKE = 'test-intake-cache-0030';
const T0 = '2026-12-06T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-cache-001';
const PRIVE = 'private, no-store';

const persist = mkdtempSync(join(tmpdir(), 'cache-prive-'));
let mf: Miniflare;
let code = '';

/** The Worker's own route table, read from its source: a route added there is walked here. */
function routesDuWorker(): string[] {
  const src = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8');
  const bloc = /const ROUTES = new Set\(\[([\s\S]*?)\]\);/.exec(src);
  if (bloc === null) throw new Error('the route table was not found in worker/index.ts');
  const routes = [...bloc[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  return [...routes, `/supply-projection/${PV}`];
}

async function appel(method: 'GET' | 'POST' | 'OPTIONS', path: string, cle?: string, body?: unknown): Promise<Response> {
  return mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cle !== undefined ? { Authorization: `Bearer ${cle}` } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  });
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
  const offre = await appel('POST', '/offers', OPS, {
    commandId: 'seed-cache-1',
    offerId: 'offer-cache-1',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (cache)',
      productCode: 'FASO-0031', facts: {}, category: 'fashion_bags_fabrics',
      zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
      eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 3,
    asOf: T0,
  });
  expect(offre.status).toBe(200);
});

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('every answer of the offer Worker says « do not keep »', () => {
  it('the founder’s and the supplier’s private reads answer 200 with private, no-store', async () => {
    const lectures: [string, 'GET' | 'POST', string, string, unknown?][] = [
      ['founder board', 'GET', '/fulfillment/orders', OPS],
      ['founder alerts', 'GET', '/fulfillment/retards', OPS],
      ['supplier contacts', 'GET', '/fulfillment/supplier-contacts', OPS],
      ['supplier codes', 'GET', '/fulfillment/supplier-codes', OPS],
      ['inventory', 'GET', '/offers/inventaire', OPS],
      ['code reveal', 'POST', '/fulfillment/supplier-code/reveal', OPS, { supplierId: SUPPLIER }],
      ['his orders', 'GET', '/fulfillment/mine', code],
      ['his products', 'GET', '/offers/mine', code],
    ];
    for (const [nom, method, path, cle, body] of lectures) {
      const r = await appel(method, path, cle, body);
      expect({ nom, status: r.status, cache: r.headers.get('Cache-Control') }).toEqual({ nom, status: 200, cache: PRIVE });
    }
  });

  it('the mint, which carries a new code in clear, says it too', async () => {
    const r = await appel('POST', '/fulfillment/supplier-code', OPS, { nom: 'Fatou Sawadogo' });
    expect({ status: r.status, cache: r.headers.get('Cache-Control') }).toEqual({ status: 200, cache: PRIVE });
  });

  it('every route in the Worker’s own table carries it, whatever it answers a caller with no key', async () => {
    const routes = routesDuWorker();
    expect(routes.length, 'the route table was read').toBeGreaterThan(30);
    for (const path of routes) {
      // OPTIONS too: a browser's preflight is an answer like any other.
      for (const method of ['GET', 'POST', 'OPTIONS'] as const) {
        const r = await appel(method, path);
        expect({ route: `${method} ${path}`, cache: r.headers.get('Cache-Control') }).toEqual({ route: `${method} ${path}`, cache: PRIVE });
      }
    }
  });

  it('an address no route answers carries it too', async () => {
    const r = await appel('GET', '/nulle-part');
    expect(r.headers.get('Cache-Control')).toBe(PRIVE);
  });
});
