import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ A PRICE OR A COMMISSION BELOW ZERO IS REFUSED BY NAME AT THE PUBLISH DOOR ═══
 *
 * Boutik+ §5.4: B and C are integer FCFA, and the kernel refuses a negative
 * one. The publish door refuses a commission below zero itself, before the
 * kernel, the way it already refuses a price that is not a whole number: 400
 * `{ error: 'malformed' }`, with the header a browser needs to read it. The
 * founder's console then says « not published » instead of « no answer ».
 * A price below zero is already refused by the category floor, by name; that
 * answer is kept as it is.
 *
 * The real offer Worker under Miniflare; the outcome is asked of the index's
 * own store and of the founder's inventory, never of the answer alone.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'prix-signe-'));
const OPS = 'test-fulfillment-ops-secret-prix-signe';
const T0 = '2026-12-08T08:00:00.000Z';

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: 'test-fulfillment-write-secret-prix-signe' },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function post(path: string, body: unknown) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS}`, Origin: 'http://console.test' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json, cors: res.headers.get('Access-Control-Allow-Origin') };
}

async function index(): Promise<string[]> {
  const OFFER = await mf.getDurableObjectNamespace('OFFER');
  const res = await OFFER.get(OFFER.idFromName('index')).fetch('https://do/index');
  return ((await res.json()) as { offerId: string }[]).map((r) => r.offerId);
}

const produit = (supplierId: string, pv: string) => ({
  id: pv, supplierId, version: 1, name: `Produit ${pv}`, productCode: pv.slice(0, 20), facts: {},
  category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
});
const draft = (pv: string, basePrice: number, resellerCommission: number) => ({
  productVersionId: pv, basePrice, resellerCommission, eligibleVariants: [], zones: [],
  effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
});

let supplierId = '';
beforeAll(async () => {
  supplierId = (await admettre(mf, OPS, 'Fournisseur Test Prix')).supplierId;
}, 60_000);

describe('a draft with a figure below zero', () => {
  it('a commission below zero: 400 malformed, readable by a browser, and no index row left behind', async () => {
    const pv = 'pv-signe-commission';
    const r = await post('/offers', {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`, product: produit(supplierId, pv), draft: draft(pv, 10_000, -1_000), available: 2, asOf: T0,
    });
    expect({ status: r.status, json: r.json, cors: r.cors }, r.text).toEqual({ status: 400, json: { error: 'malformed' }, cors: '*' });
    expect(await index(), 'ASK THE STORE: a row names an offer that was never created').not.toContain(`offer-${pv}`);
  });

  it('a price below zero: refused by the category floor, by name, readable by a browser, and no index row left behind', async () => {
    const pv = 'pv-signe-prix';
    const r = await post('/offers', {
      commandId: `seed-${pv}`, offerId: `offer-${pv}`, product: produit(supplierId, pv), draft: draft(pv, -10_000, 0), available: 2, asOf: T0,
    });
    expect({ status: r.status, statut: r.json['status'], raison: r.json['reason'], cors: r.cors }, r.text)
      .toEqual({ status: 200, statut: 'refused', raison: 'below_category_floor', cors: '*' });
    expect(await index(), 'ASK THE STORE: a row names an offer that was never created').not.toContain(`offer-${pv}`);
  });

  it('zero stays a figure the door accepts (a gift commission of 0 is a real price)', async () => {
    const r = await post('/offers', {
      commandId: 'seed-pv-zero', offerId: 'offer-pv-zero', product: produit(supplierId, 'pv-zero'), draft: draft('pv-zero', 10_000, 0), available: 2, asOf: T0,
    });
    expect(r.status, r.text).toBe(200);
    expect(await index()).toContain('offer-pv-zero');
  });
});
