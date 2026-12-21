import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ AN OFFER THAT LEAVES ITS SUPPLIER NO NET IS NOT ON SALE, AT ANY RATE ═══
 *
 * Boutik+ §5.4: `sellerNet = B − C − sellerPlatformFee`, `sellerPlatformFee =
 * 0.05 × B` — and by the founder's order of 2026-08-25 both rates are 0 until
 * he names a fee design; the formulas stand. B+I-12: the supplier never pays
 * to sell. The publish door refuses a commission that leaves no net, but only
 * at the rate in force when he published: the same offer must leave every
 * selling road the moment the rate in force says it leaves nothing.
 *
 * ⚠ THE RATE IS CHANGED INSIDE THIS TEST ONLY. The canon pin and every file
 * outside this test keep the real rates (0). The Worker is bundled here a
 * second time with the canon's two rate numbers set to the specs' target
 * design (5 % of B, 20 % of C + M), nothing else changed — and the test checks
 * the swap actually landed before it believes anything.
 *
 * The real offer Worker under Miniflare: published at the real rate, then
 * read by the same store under the scratch rate.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'net-au-taux-'));
const OPS = 'test-fulfillment-ops-secret-net-taux';
const READ = 'test-supply-read-secret-net-taux';
const SUPPLIER = 'F-0001';
const PV_SANS_NET = 'pv-net-sans';
const PV_AVEC_NET = 'pv-net-avec';
const PV_NET_ZERO = 'pv-net-zero';

/** The specs' target design, for this test's bundle only. */
const TAUX_CIBLE = `export const SELLER_PLATFORM_FEE = { numerator: 5, denominator: 100 };
export const RESELLER_PLATFORM_FEE = { numerator: 20, denominator: 100 };
`;
let swaps = 0;
const tauxCible: Plugin = {
  name: 'taux-cible',
  setup(b) {
    b.onLoad({ filter: /[\\/]money[\\/]fee-rates\.js$/ }, () => {
      swaps += 1;
      return { contents: TAUX_CIBLE, loader: 'js' };
    });
  },
};

async function bundleAuTauxCible(): Promise<string> {
  const out = await build({
    entryPoints: ['worker/index.ts'],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    conditions: ['import'],
    define: { __BOUTIK_RELEASE__: "'test'", __BOUTIK_CANON__: "'test'" },
    write: false,
    logLevel: 'silent',
    plugins: [tauxCible],
  });
  return out.outputFiles[0]!.text;
}

function worker(contents: string): Miniflare {
  return new Miniflare({
    modules: [{ type: 'ESModule', path: 'worker.mjs', contents }],
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, SUPPLY_READ_SECRET: READ, FULFILLMENT_WRITE_SECRET: 'test-fulfillment-write-secret-net-taux' },
  });
}

let mf: Miniflare;
let code = '';
let cible = '';

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const publier = (pv: string, basePrice: number, resellerCommission: number) =>
  appel('POST', '/offers', {
    commandId: `seed-${pv}`,
    offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId: SUPPLIER, version: 1, name: `Pagne ${pv}`, productCode: pv.toUpperCase(), facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice, resellerCommission, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 5,
    assets: PHOTOS,
    asOf: new Date().toISOString(),
  }, OPS);
const lecture = (pv: string) => appel('GET', `/supply-projection/${pv}`, null, READ);
const ligne = async (path: string, cle: string, pv: string) => {
  const r = await appel('GET', path, null, cle);
  expect(r.status, r.text).toBe(200);
  return (r.json['items'] as Record<string, unknown>[]).find((i) => i['productVersionId'] === pv);
};

beforeAll(async () => {
  cible = await bundleAuTauxCible();
  // ANCHOR: the swap landed exactly once, and the real bundle still carries the real rates.
  expect(swaps, 'the scratch rate never reached the bundle').toBe(1);
  expect(cible).toContain('numerator: 5, denominator: 100');
  expect(readFileSync(SCRIPT, 'utf8')).not.toContain('numerator: 5, denominator: 100');

  // Published at the real rate (0): 10 000 − 9 600 − 0 = 400 left to him.
  mf = worker(readFileSync(SCRIPT, 'utf8'));
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  expect((await publier(PV_SANS_NET, 10_000, 9_600)).status).toBe(200);
  // 10 000 − 1 000 − 500 = 8 500 at the target rate: on sale either way.
  expect((await publier(PV_AVEC_NET, 10_000, 1_000)).status).toBe(200);
  // 10 000 − 9 500 − 500 = 0 at the target rate: nothing left is no net.
  expect((await publier(PV_NET_ZERO, 10_000, 9_500)).status).toBe(200);
  expect((await lecture(PV_SANS_NET)).status, 'served at the real rate').toBe(200);
  await mf.dispose();

  // The same store, read under the target rate: 10 000 − 9 600 − 500 = −100.
  mf = worker(cible);
}, 120_000);
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

describe('at a rate above 0, an offer that leaves him nothing leaves every selling road', () => {
  it('the read Shop+ makes refuses it by name; the offer that still leaves a net is served', async () => {
    const sans = await lecture(PV_SANS_NET);
    expect({ status: sans.status, reason: sans.json['reason'] }, sans.text).toEqual({ status: 409, reason: 'commission_leaves_no_net' });
    expect((await lecture(PV_AVEC_NET)).status).toBe(200);
  });

  it('a net of exactly 0 is no net: refused by the same name', async () => {
    const zero = await lecture(PV_NET_ZERO);
    expect({ status: zero.status, reason: zero.json['reason'] }, zero.text).toEqual({ status: 409, reason: 'commission_leaves_no_net' });
  });

  it('the collection resellers browse leaves it out', async () => {
    const r = await appel('GET', '/supply-projections', null, READ);
    expect(r.status, r.text).toBe(200);
    const pvs = (r.json['items'] as { value?: { productVersionId?: string } }[]).map((i) => i.value?.productVersionId);
    expect(pvs).not.toContain(PV_SANS_NET);
    expect(pvs).toContain(PV_AVEC_NET);
  });

  it('his own list and the founder\'s inventory say it is not on sale, with the same reason', async () => {
    expect((await ligne('/offers/mine', code, PV_SANS_NET))?.['hiddenReason']).toBe('commission_leaves_no_net');
    expect((await ligne('/offers/inventaire', OPS, PV_SANS_NET))?.['hiddenReason']).toBe('commission_leaves_no_net');
    expect('hiddenReason' in ((await ligne('/offers/mine', code, PV_AVEC_NET)) ?? { hiddenReason: 'absent row' })).toBe(false);
  });

  it('no unit of it can be set aside for a buyer', async () => {
    const r = await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV_SANS_NET, reservationId: 'res-net-1', orderId: 'ord-net-1' }, 'test-fulfillment-write-secret-net-taux');
    expect({ status: r.status, reason: r.json['reason'] }, r.text).toEqual({ status: 409, reason: 'commission_leaves_no_net' });
  });
});
