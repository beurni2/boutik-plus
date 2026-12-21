import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { looksLikeContactNumber } from '@platform/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ A NAME SHAPED LIKE A PHONE NUMBER IS NOT « EN LIGNE » ═══
 *
 * Shop+ leaves out of its shops every product whose typed text holds something
 * shaped like a Burkina phone number (the canon check, `looksLikeContactNumber`),
 * so a supplier cannot slip her number to the resellers. Ordinary names trip it
 * too (« Calendrier 2026-2027 »). Boutik+ must not tell her such a product is
 * on sale: her list and the founder's inventory carry a hidden reason of its
 * own, decided on the same record Shop+ reads, with the same canon check.
 *
 * The real offer Worker under Miniflare. Every outcome is asked of the reads
 * the screens use (his list, the founder's inventory) and of the record Shop+
 * reads — never of the publish answer.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'nom-numero-'));
const OPS_SECRET = 'test-fulfillment-ops-secret-nom-numero';
const READ_SECRET = 'test-supply-read-secret-nom-numero';
const T0 = '2026-12-08T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission

const PV_NUMERO = 'pv-nom-numero';
const NOM_NUMERO = 'Calendrier 2026-2027';
const PV_SIMPLE = 'pv-nom-simple';
const NOM_SIMPLE = 'Pagne indigo';

const seed = (pv: string, name: string) => ({
  commandId: `seed-${pv}`,
  offerId: `offer-${pv}`,
  product: {
    id: pv, supplierId: SUPPLIER, version: 1, name, productCode: pv.toUpperCase(), facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
    effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 3,
  assets: PHOTOS,
  asOf: T0,
});

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS_SECRET, SUPPLY_READ_SECRET: READ_SECRET },
});
let code = '';

afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function call(method: 'GET' | 'POST', path: string, auth: string, body?: unknown) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const ligne = async (path: string, auth: string, pv: string) => {
  const r = await call('GET', path, auth);
  expect(r.status, r.text).toBe(200);
  return (r.json['items'] as Record<string, unknown>[]).find((i) => i['productVersionId'] === pv);
};

beforeAll(async () => {
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  code = admis.code;
  for (const [pv, nom] of [[PV_NUMERO, NOM_NUMERO], [PV_SIMPLE, NOM_SIMPLE]] as const) {
    const r = await call('POST', '/offers', `Bearer ${OPS_SECRET}`, seed(pv, nom));
    expect(r.status, r.text).toBe(200);
  }
});

describe('a product whose name looks like a phone number is never « en ligne » in Boutik+', () => {
  it('the record Shop+ reads carries a value the canon check refuses (the reason it leaves the shops)', async () => {
    const r = await call('GET', `/supply-projection/${PV_NUMERO}`, `Bearer ${READ_SECRET}`);
    expect(r.status, r.text).toBe(200);
    const valeur = r.json['value'] as Record<string, unknown>;
    expect(looksLikeContactNumber(String(valeur['productName']))).toBe(true);
  });

  it('his own list marks it with its own reason; the other product stays on sale', async () => {
    expect((await ligne('/offers/mine', `Bearer ${code}`, PV_NUMERO))?.['hiddenReason']).toBe('looks_like_phone');
    const simple = await ligne('/offers/mine', `Bearer ${code}`, PV_SIMPLE);
    expect(simple, 'the other product is on his list').toBeDefined();
    expect('hiddenReason' in simple!).toBe(false);
  });

  it("the founder's inventory marks it the same way", async () => {
    expect((await ligne('/offers/inventaire', `Bearer ${OPS_SECRET}`, PV_NUMERO))?.['hiddenReason']).toBe('looks_like_phone');
    expect('hiddenReason' in ((await ligne('/offers/inventaire', `Bearer ${OPS_SECRET}`, PV_SIMPLE)) ?? { hiddenReason: 'absent row' })).toBe(false);
  });
});
