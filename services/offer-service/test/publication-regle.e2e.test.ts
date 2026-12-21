import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ PUBLICATION-REGLE — WHO MAY PUBLISH, ON THE OFFER WORKER THAT RUNS ═══
 *
 * The board's two `unverified-cannot-publish` lines replay a phone-verified
 * onboarding over supplier-service, which is not deployed and which this
 * Worker never calls. The live rule is a different one, in the Worker's own
 * terms: authoring is the founder's alone (his ruling of 2026-08 — every
 * other supplier's surface is fulfillment-only), and he may list only for a
 * supplier whose personal code he minted and did not revoke (LISTER-POUR-1a').
 * B0.2's verify half was split out by him and is not claimed here.
 *
 * Driven on the bundled Worker (dist/worker/worker.mjs) on workerd, no Worker
 * code stubbed. After every act the book is asked (the founder's per-supplier
 * offer list) and so is what Shop+ would read (the gated supply projection,
 * single and collection), so « nothing published » is a read, not a status.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS_SECRET = 'test-fulfillment-ops-secret-pr01';
const READ_SECRET = 'test-supply-read-secret-pr01';
/** The retired shared write key, bound so its refusal is a real comparison. */
const RETIRED_WRITE_KEY = 'test-offer-write-secret-pr01';
const T0 = '2026-11-28T08:00:00.000Z';
// ACTIF and COUPE are the numbers the book gives, in admission order (asserted at admission).
const ACTIF = 'F-0001';
const FANTOME = 'supplier-publie-fantome';
const COUPE = 'F-0002';

const persist = mkdtempSync(join(tmpdir(), 'publication-regle-'));
let mf: Miniflare;
let codeActif = '';

type Rep = { status: number; text: string; json: Record<string, unknown> };

async function call(method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown): Promise<Rep> {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const fondateur = { Authorization: `Bearer ${OPS_SECRET}` };

const offre = (pv: string, supplierId: string, n: string) => ({
  commandId: `seed-publie-${n}`,
  offerId: `offer-publie-${n}`,
  product: {
    id: pv, supplierId, version: 1, name: `Bogolan teint (${n})`,
    productCode: `FASO-P${n}`, facts: {}, category: 'fashion_bags_fabrics',
    zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: pv, basePrice: 8_000, resellerCommission: 800,
    eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
  },
  available: 4,
  asOf: T0,
  assets: PHOTOS,
});

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS_SECRET,
      SUPPLY_READ_SECRET: READ_SECRET,
      OFFER_WRITE_SECRET: RETIRED_WRITE_KEY,
    },
  });
  const admis = await admettre(mf, OPS_SECRET, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(ACTIF);
  codeActif = admis.code;
});

afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

// ── the book and the supply wire, asked ───────────────────────────────────

/** The founder's list of one supplier's offers. */
async function livre(supplierId: string): Promise<Record<string, unknown>[]> {
  const res = await call('GET', `/offers?supplierId=${encodeURIComponent(supplierId)}`, fondateur);
  expect(res.status, res.text).toBe(200);
  return res.json['items'] as Record<string, unknown>[];
}

/** What Shop+ reads: the single projection and the discovery collection. */
async function projection(pv: string): Promise<Rep> {
  return call('GET', `/supply-projection/${encodeURIComponent(pv)}`, { Authorization: `Bearer ${READ_SECRET}` });
}
async function collection(): Promise<string[]> {
  const res = await call('GET', '/supply-projections', { Authorization: `Bearer ${READ_SECRET}` });
  expect(res.status, res.text).toBe(200);
  return (res.json['items'] as { value: { productVersionId: string } }[]).map((i) => i.value.productVersionId);
}

/** Nothing was published: not in the book under the supplier the body named,
 *  not on the single read, not in the collection. */
async function rienPublie(pv: string, supplierId: string): Promise<void> {
  expect((await livre(supplierId)).map((i) => i['productVersionId']), `${pv} is not in the book`).not.toContain(pv);
  const p = await projection(pv);
  expect(p.status, p.text).toBe(404);
  expect(p.json['reason']).toBe('unknown_product_version');
  expect(await collection(), `${pv} is not offered to Shop+`).not.toContain(pv);
}

// ══════════════════════════════════════════════════════════════════════════

describe('PUBLICATION-REGLE — only the founder’s key opens the create door', () => {
  it('(a) a supplier’s own personal code is refused 401 — even naming himself, whose code is live — and nothing is published', async () => {
    const pv = 'pv-publie-a-code-fournisseur';
    const res = await call('POST', '/offers', { Authorization: `Bearer ${codeActif}` }, offre(pv, ACTIF, 'a'));
    expect(res.status, res.text).toBe(401);
    expect(res.json['error']).toBe('unauthorized');
    await rienPublie(pv, ACTIF);
  });

  it('(b) no key, a made-up key and the retired app write key (both forms) are refused 401, and nothing is published', async () => {
    const pv = 'pv-publie-b-sans-cle';
    for (const headers of [
      {},
      { Authorization: 'Bearer cle-inventee-pr01' },
      { Authorization: `Bearer ${RETIRED_WRITE_KEY}` },
      { 'X-Write-Key': RETIRED_WRITE_KEY },
    ]) {
      const res = await call('POST', '/offers', headers, offre(pv, ACTIF, 'b'));
      expect(res.status, `${JSON.stringify(Object.keys(headers))}: ${res.text}`).toBe(401);
      expect(res.json['error']).toBe('unauthorized');
    }
    await rienPublie(pv, ACTIF);
  });
});

describe('PUBLICATION-REGLE — the founder lists only for a supplier whose code he minted and did not revoke', () => {
  it('(c) a supplier never minted is refused by name, and nothing is published', async () => {
    const pv = 'pv-publie-c-fantome';
    const res = await call('POST', '/offers', fondateur, offre(pv, FANTOME, 'c'));
    expect(res.status, res.text).toBe(400);
    expect(res.json).toEqual({ error: 'unknown_supplier', supplierId: FANTOME });
    await rienPublie(pv, FANTOME);
  });

  it('(d) a supplier whose code was revoked is refused the same way, and nothing is published', async () => {
    const pv = 'pv-publie-d-coupe';
    expect((await admettre(mf, OPS_SECRET, 'Fatou Sawadogo')).supplierId).toBe(COUPE);
    const revoked = await call('POST', '/fulfillment/supplier-code/revoke', fondateur, { supplierId: COUPE });
    expect(revoked.json['status'], revoked.text).toBe('revoked');
    const res = await call('POST', '/offers', fondateur, offre(pv, COUPE, 'd'));
    expect(res.status, res.text).toBe(400);
    expect(res.json).toEqual({ error: 'unknown_supplier', supplierId: COUPE });
    await rienPublie(pv, COUPE);
  });

  it('(e) a minted, active supplier: the founder’s create lands in the book and, active and approved, is served to Shop+', async () => {
    const pv = 'pv-publie-e-actif';
    const res = await call('POST', '/offers', fondateur, offre(pv, ACTIF, 'e'));
    expect(res.status, res.text).toBe(200);
    expect(res.json['status'], res.text).toBe('created');

    const ligne = (await livre(ACTIF)).find((i) => i['productVersionId'] === pv);
    expect(ligne, 'in the book under his name').toBeDefined();
    expect(ligne!['hiddenReason'], 'nothing hides it').toBeUndefined();
    const p = await projection(pv);
    expect(p.status, p.text).toBe(200);
    expect((p.json['value'] as { productVersionId?: string }).productVersionId).toBe(pv);
    expect(await collection()).toContain(pv);
  });
});

/**
 * The platform-owned supply mode (PackLab, B+9) is build-gated: spec §1
 * « behind the PackLab build gate (§12) », §10 item 9 « begins only after the
 * §12 PackLab gate is satisfied ». Until it opens, the live service itself
 * publishes the seller-held mode only — whoever sends the product, the
 * founder's own key included — and Shop+ is never offered anything else.
 */
describe('PUBLICATION-REGLE — only the seller-held supply mode is published while the platform-owned mode stays behind its build gate', () => {
  it('(f) the founder’s key, a minted supplier, a platform-owned product: refused by name, nothing stored, nothing served', async () => {
    const pv = 'pv-publie-f-plateforme';
    const corps = offre(pv, ACTIF, 'f');
    const res = await call('POST', '/offers', fondateur, { ...corps, product: { ...corps.product, supplyMode: 'PLATFORM_OWNED' } });
    expect(res.status, res.text).toBe(200);
    expect(res.json).toEqual({ status: 'refused', reason: 'supply_mode_gated' });
    await rienPublie(pv, ACTIF);

    // Nothing was kept under that offer: the same offer, seller-held, under a
    // new command is a first create — a stored refusal would answer `collision`.
    const ensuite = await call('POST', '/offers', fondateur, { ...corps, commandId: 'seed-publie-f-2' });
    expect(ensuite.json['status'], ensuite.text).toBe('created');
  });
});
