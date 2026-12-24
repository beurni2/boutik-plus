import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ THE FOUNDER STOPS SELLING ONE PRODUCT CATEGORY, WITHOUT A RELEASE ═══
 *
 * Contract §7.2: « Every high-risk capability ships behind a remotely
 * controlled flag », and its list of kill switches ends with « any single
 * product category ». With his own key he stops one category: from that second
 * every product in it is off sale on every road Shop+ reads — its page, the
 * catalogue, the ask to set a unit aside — by the ladder's own reason
 * `category_stopped`, and his lists and the supplier's say the same. Every
 * other category sells on. A buyer whose payment has started keeps her unit
 * and her paid order goes on. The day he reopens the category its products are
 * back, with nothing to do on any of them.
 *
 * The real offer Worker under Miniflare, its storage on disk: the last test
 * stops it and starts another on the same storage.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-fulfillment-ops-secret-arret';
const INTAKE = 'test-fulfillment-write-secret-arret';
const READ = 'test-supply-read-secret-arret';
const ARRETEE = 'Chaussures';
const VOISINE = 'Sacs';
const PV_ARRETE = 'pv-arret-chaussures';
const PV_VOISIN = 'pv-arret-sacs';

const persist = mkdtempSync(join(tmpdir(), 'arret-categorie-'));
const demarrer = (): Miniflare =>
  new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
  });
let mf = demarrer();
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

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
const arrets = (cle: string | null = OPS) => appel('GET', '/offers/categories-arretees', null, cle);
const tourner = (corps: unknown, cle: string | null = OPS) => appel('POST', '/offers/categories-arretees', corps, cle);
const retenir = (pv: string, reservationId: string, orderId: string) =>
  appel('POST', '/fulfillment/stock-hold', { productVersionId: pv, reservationId, orderId }, INTAKE);
const page = (pv: string) => appel('GET', `/supply-projection/${pv}`, null, READ);
const enVente = async (pv: string): Promise<number> => {
  const p = await page(pv);
  expect(p.status, p.text).toBe(200);
  return (p.json['value'] as { available: number }).available;
};
/** What a reseller's catalogue shows. */
const catalogue = async (): Promise<string[]> => {
  const c = await appel('GET', '/supply-projections', null, READ);
  expect(c.status, c.text).toBe(200);
  return (c.json['items'] as { value: { productVersionId: string } }[]).map((i) => i.value.productVersionId).sort();
};
type Rangee = { productVersionId: string; category: string; hiddenReason?: string };
/** Why each product is off sale, as each list says it: his whole inventory, his list of one supplier, the supplier's own. */
const raisons = async (pv: string): Promise<(string | undefined)[]> => {
  const lues = await Promise.all([
    appel('GET', '/offers/inventaire?limit=40', null, OPS),
    appel('GET', `/offers?supplierId=${fournisseur}&limit=40`, null, OPS),
    appel('GET', '/offers/mine?limit=40', null, code),
  ]);
  return lues.map((l) => {
    expect(l.status, l.text).toBe(200);
    const r = (l.json['items'] as Rangee[]).find((x) => x.productVersionId === pv);
    expect(r, `${pv} left the list`).toBeDefined();
    return r!.hiddenReason;
  });
};

async function produit(pv: string, category: string): Promise<void> {
  const r = await appel('POST', '/offers', {
    commandId: `seed-${pv}`,
    offerId: `offer-${pv}`,
    product: {
      id: pv, supplierId: fournisseur, version: 1, name: `Article ${pv}`, productCode: pv.slice(0, 20), facts: {},
      category, zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
    },
    available: 5,
    assets: PHOTOS,
    asOf: new Date().toISOString(),
  }, OPS);
  expect(r.status, r.text).toBe(200);
}

let fournisseur = '';
let code = '';
let depuis = '';

beforeAll(async () => {
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  fournisseur = admis.supplierId;
  code = admis.code;
  await produit(PV_ARRETE, ARRETEE);
  await produit(PV_VOISIN, VOISINE);
}, 60_000);

describe('the door', () => {
  it('ships with nothing stopped, and opens to his key alone', async () => {
    const r = await arrets();
    expect(r.status, r.text).toBe(200);
    expect(r.json).toEqual({ ok: true, categories: [] });
    for (const cle of [INTAKE, READ, code, 'mauvaise', null]) {
      expect((await arrets(cle)).status, `read with ${cle}`).toBe(401);
      expect((await tourner({ category: ARRETEE, stopped: true }, cle)).status, `turned with ${cle}`).toBe(401);
    }
    expect((await arrets()).json['categories'], 'a refused key stopped a category').toEqual([]);
  });

  it('a body that is not exactly a category and a yes or no is refused, and nothing moves', async () => {
    const mauvais: unknown[] = [
      null, [], 'Chaussures', {}, { category: ARRETEE }, { stopped: true },
      { category: ARRETEE, stopped: 'oui' }, { category: '', stopped: true }, { category: '   ', stopped: true },
      { category: 7, stopped: true }, { category: 'x'.repeat(121), stopped: true },
      { category: ARRETEE, stopped: true, pour: 'toujours' },
    ];
    for (const corps of mauvais) {
      const r = await tourner(corps);
      expect(r.status, JSON.stringify(corps)).toBe(400);
      expect(r.json, JSON.stringify(corps)).toEqual({ ok: false, reason: 'malformed' });
    }
    expect((await arrets()).json['categories']).toEqual([]);
    expect(await catalogue()).toEqual([PV_ARRETE, PV_VOISIN]);
  });
});

describe('he stops one category', () => {
  it('a buyer starts paying for one of its products first: her unit is set aside (the control)', async () => {
    const h = await retenir(PV_ARRETE, 'res-avant', 'ord-avant');
    expect(h.status, h.text).toBe(200);
    expect(await enVente(PV_ARRETE)).toBe(4);
  });

  it('the answer names the category and the moment, and so does the next read', async () => {
    const debut = Date.now();
    const r = await tourner({ category: ARRETEE, stopped: true });
    expect(r.status, r.text).toBe(200);
    const [une, ...autres] = r.json['categories'] as { category: string; since: string }[];
    expect(autres).toEqual([]);
    expect(une!.category).toBe(ARRETEE);
    depuis = une!.since;
    expect(Date.parse(depuis)).toBeGreaterThanOrEqual(debut);
    expect(Date.parse(depuis)).toBeLessThanOrEqual(Date.now());
    expect((await arrets()).json).toEqual({ ok: true, categories: [{ category: ARRETEE, since: depuis }] });
  });

  it('its product leaves the page and the catalogue Shop+ reads; the other category sells on', async () => {
    const p = await page(PV_ARRETE);
    expect(p.status, p.text).toBe(409);
    expect(p.json).toEqual({ service: 'offer-service', status: 'unavailable', reason: 'category_stopped' });
    expect(await catalogue()).toEqual([PV_VOISIN]);
    expect(await enVente(PV_VOISIN)).toBe(5);
  });

  it('no unit is set aside for a new buyer of it; the other category still sets one aside', async () => {
    const refus = await retenir(PV_ARRETE, 'res-apres', 'ord-apres');
    expect(refus.status, `a unit was set aside in a stopped category: ${refus.text}`).toBe(409);
    expect(refus.json).toEqual({ error: 'unavailable', reason: 'category_stopped' });
    const autre = await retenir(PV_VOISIN, 'res-voisin', 'ord-voisin');
    expect(autre.status, autre.text).toBe(200);
    expect(await enVente(PV_VOISIN)).toBe(4);
  });

  it('the three lists say why, and only for that category', async () => {
    expect(await raisons(PV_ARRETE)).toEqual(['category_stopped', 'category_stopped', 'category_stopped']);
    expect(await raisons(PV_VOISIN)).toEqual([undefined, undefined, undefined]);
  });

  it('the buyer already paying keeps her unit, and her paid order goes to the supplier', async () => {
    const encore = await retenir(PV_ARRETE, 'res-avant', 'ord-avant');
    expect(encore.status, `the buyer already paying lost her unit: ${encore.text}`).toBe(200);
    const payee = await appel('POST', '/fulfillment/order-confirmed', {
      name: 'order.confirmed.v1',
      envelope: { command_id: 'ord-confirm-avant', correlation_id: 'corr-avant', aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: new Date().toISOString(), version: 'v1' },
      payload: { orderId: 'ord-avant', productVersionId: PV_ARRETE, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: new Date().toISOString(), zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
    }, INTAKE);
    expect(payee.status, payee.text).toBe(200);
    const accepte = await appel('POST', '/fulfillment/accept', { orderId: 'ord-avant' }, code);
    expect(accepte.status, accepte.text).toBe(200);
  });

  it('a new product of that category is saved, and is not on sale', async () => {
    await produit('pv-arret-neuf', ARRETEE);
    expect((await page('pv-arret-neuf')).json['reason']).toBe('category_stopped');
    expect(await catalogue()).toEqual([PV_VOISIN]);
  });

  it('stopped twice, it keeps the first moment; a name that differs by one letter is another category', async () => {
    await new Promise((r) => setTimeout(r, 5));
    expect((await tourner({ category: ARRETEE, stopped: true })).json).toEqual({ ok: true, categories: [{ category: ARRETEE, since: depuis }] });
    const autre = await tourner({ category: 'chaussures', stopped: true });
    expect((autre.json['categories'] as { category: string }[]).map((c) => c.category)).toEqual([ARRETEE, 'chaussures']);
    expect(await enVente(PV_VOISIN)).toBe(4);
    expect((await tourner({ category: 'chaussures', stopped: false })).json).toEqual({ ok: true, categories: [{ category: ARRETEE, since: depuis }] });
  });

  it('the list is one object of its own, `arrets`, the name the guide on getting data back gives', async () => {
    const OFFER = await mf.getDurableObjectNamespace('OFFER');
    const lue = async (nom: string): Promise<unknown> => (await OFFER.get(OFFER.idFromName(nom)).fetch('https://do/arrets')).json();
    expect(await lue('arrets')).toEqual({ ok: true, categories: [{ category: ARRETEE, since: depuis }] });
    expect(await lue('index')).toEqual({ ok: true, categories: [] });
    const guide = readFileSync(fileURLToPath(new URL('../../../docs/runbooks/RESTAURATION.md', import.meta.url)), 'utf8');
    expect(guide).toMatch(/the categories you stopped: `arrets`/);
  });

  it('a service that restarts still knows what he stopped', async () => {
    await mf.dispose();
    mf = demarrer();
    expect((await arrets()).json).toEqual({ ok: true, categories: [{ category: ARRETEE, since: depuis }] });
    expect((await page(PV_ARRETE)).json['reason']).toBe('category_stopped');
  }, 30_000);
});

describe('he reopens it', () => {
  it('its products are back on sale at once, and the refused buyer took no unit', async () => {
    const r = await tourner({ category: ARRETEE, stopped: false });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toEqual({ ok: true, categories: [] });
    // Five, less the one unit the paid order took.
    expect(await enVente(PV_ARRETE)).toBe(4);
    expect(await catalogue()).toEqual([PV_ARRETE, 'pv-arret-neuf', PV_VOISIN].sort());
    expect(await raisons(PV_ARRETE)).toEqual([undefined, undefined, undefined]);
    expect((await retenir(PV_ARRETE, 'res-retour', 'ord-retour')).status).toBe(200);
  });

  it('reopened twice is still open', async () => {
    expect((await tourner({ category: ARRETEE, stopped: false })).json).toEqual({ ok: true, categories: [] });
  });
});
