import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ A UNIT IS SET ASIDE ONLY FOR A PRODUCT THAT IS ON SALE ═══
 *
 * When a buyer's payment starts, Shop+ asks Boutik+ to set a unit aside. The
 * product page refuses to sell a product by its ladder (product not active —
 * a cut supplier's, product not approved, offer not running, no photo, stock
 * not reconfirmed in time). The hold now answers by the SAME ladder: such a
 * product gets 409 `unavailable` with the ladder's own reason, and nothing is
 * set aside. A hold already granted before the product left sale still
 * answers to its own retry — the buyer who was already paying keeps her unit.
 *
 * The real offer Worker under Miniflare. The reason is compared with the
 * product page's own answer at that moment; « nothing set aside » is asked of
 * the selling road once the product is back on sale.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-fulfillment-ops-secret-hors';
const INTAKE = 'test-fulfillment-write-secret-hors';
const READ = 'test-supply-read-secret-hors';
const DUE_MS = 1000;
const dossiers: string[] = [];
const vivants: Miniflare[] = [];

function demarrer(extra: Record<string, string> = {}): Miniflare {
  const d = mkdtempSync(join(tmpdir(), 'hors-vente-'));
  dossiers.push(d);
  const m = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: d,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ, ...extra },
  });
  vivants.push(m);
  return m;
}
const mf = demarrer();
// Its own Worker, with the reconfirmation window lowered to one second: the
// other products must never race that clock.
const mfDelai = demarrer({ STOCK_RECONFIRM_DUE_MS: String(DUE_MS) });
afterAll(async () => {
  for (const m of vivants) await m.dispose();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

async function appel(m: Miniflare, method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await m.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const retenir = (m: Miniflare, pv: string, reservationId: string, orderId: string) =>
  appel(m, 'POST', '/fulfillment/stock-hold', { productVersionId: pv, reservationId, orderId }, INTAKE);
const page = (m: Miniflare, pv: string) => appel(m, 'GET', `/supply-projection/${pv}`, null, READ);

async function produit(
  m: Miniflare,
  supplierId: string,
  pv: string,
  o: { moderationState?: string; expiry?: string; photos?: boolean } = {},
): Promise<void> {
  const r = await appel(m, 'POST', '/offers', {
    commandId: `seed-${pv}`,
    offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId, version: 1, name: `Pagne ${pv}`, productCode: `HV-${pv}`.slice(0, 20), facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: o.moderationState ?? 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: o.expiry ?? '2027-12-31T00:00:00.000Z',
    },
    available: 5,
    ...(o.photos === false ? {} : { assets: PHOTOS }),
    asOf: new Date().toISOString(),
  }, OPS);
  expect(r.status, r.text).toBe(200);
}

/** The product page refuses it, and the hold refuses it with the page's own reason, setting nothing aside. */
async function refuseeCommeLaPage(m: Miniflare, pv: string, raison: string): Promise<void> {
  const p = await page(m, pv);
  expect(p.status, p.text).toBe(409);
  expect(p.json['reason']).toBe(raison);
  const h = await retenir(m, pv, `res-${pv}-x`, `ord-${pv}-x`);
  expect(h.status, `a unit was set aside on a product off sale (${raison}): ${h.text}`).toBe(409);
  expect(h.json).toEqual({ error: 'unavailable', reason: raison });
}

let fournisseur = '';
let fournisseurDelai = '';

beforeAll(async () => {
  fournisseur = (await admettre(mf, OPS, 'Awa Ouédraogo')).supplierId;
  fournisseurDelai = (await admettre(mfDelai, OPS, 'Issa Kaboré')).supplierId;
  await produit(mf, fournisseur, 'pv-hv-vente');
  await produit(mf, fournisseur, 'pv-hv-soumis', { moderationState: 'submitted' });
  await produit(mf, fournisseur, 'pv-hv-fini', { expiry: '2026-08-01T00:00:00.000Z' });
  await produit(mf, fournisseur, 'pv-hv-sansphoto', { photos: false });
  await produit(mfDelai, fournisseurDelai, 'pv-hv-gel');
}, 60_000);

describe('the hold answers by the product page\'s own ladder', () => {
  it('a product on sale: one unit is set aside (the control)', async () => {
    const h = await retenir(mf, 'pv-hv-vente', 'res-vente-1', 'ord-vente-1');
    expect(h.status, h.text).toBe(200);
    expect(h.json['status']).toBe('held');
  });

  it('not approved, offer no longer running, no photo: each refused with the page\'s reason', async () => {
    await refuseeCommeLaPage(mf, 'pv-hv-soumis', 'product_not_approved');
    await refuseeCommeLaPage(mf, 'pv-hv-fini', 'offer_not_effective');
    await refuseeCommeLaPage(mf, 'pv-hv-sansphoto', 'no_photo');
  });

  it('stock not reconfirmed in time: refused with the page\'s reason; once reconfirmed, all five units are on sale — none was set aside', async () => {
    await new Promise((r) => setTimeout(r, DUE_MS + 300));
    await refuseeCommeLaPage(mfDelai, 'pv-hv-gel', 'stock_unconfirmed');
    const confirme = await appel(mfDelai, 'POST', '/offers/stock', { offerId: 'offer-pv-hv-gel', commandId: 'reconf-hv-1', available: 5 }, OPS);
    expect(confirme.status, confirme.text).toBe(200);
    const p = await page(mfDelai, 'pv-hv-gel');
    expect(p.status, p.text).toBe(200);
    expect((p.json['value'] as { available: number }).available).toBe(5);
  });

  it('his supplier cut: a new ask is refused with the page\'s reason, the buyer already paying keeps her unit, and once his code is back exactly one unit is set aside', async () => {
    expect((await appel(mf, 'POST', '/fulfillment/supplier-code/revoke', { supplierId: fournisseur }, OPS)).status).toBe(200);
    const p = await page(mf, 'pv-hv-vente');
    expect(p.status, p.text).toBe(409);
    await refuseeCommeLaPage(mf, 'pv-hv-vente', p.json['reason'] as string);

    const sienne = await retenir(mf, 'pv-hv-vente', 'res-vente-1', 'ord-vente-1');
    expect(sienne.status, `the buyer already paying lost her unit: ${sienne.text}`).toBe(200);

    const redonne = await appel(mf, 'POST', '/fulfillment/supplier-code', { supplierId: fournisseur }, OPS);
    expect(redonne.status, redonne.text).toBe(200);
    const apres = await page(mf, 'pv-hv-vente');
    expect(apres.status, apres.text).toBe(200);
    expect((apres.json['value'] as { available: number }).available, 'the refused ask set a unit aside').toBe(4);
  });
});
