import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ THE STOP LIST CANNOT BE READ ═══
 *
 * Every release resets the service's objects, so one ask of the stop list may
 * fail: it is asked a second time, and nobody notices. When the second fails
 * too, nobody can say which categories the founder stopped, and « on sale » is
 * never guessed: the product's page, the catalogue and the lists answer 503,
 * « ask again ». A product that is off sale for another reason still says that
 * reason. One road goes on: a unit asked for a buyer who is paying is set
 * aside, with one warn line, because Shop+ starts her payment on any answer
 * but a « no » — a unit left on the shelf could only be sold twice. For the
 * same reason that road does not wait for a list that answers slowly: Shop+
 * gives the whole ask two seconds.
 *
 * The real offer Worker under Miniflare. TWO STATED FAULTS: the next N reads of
 * the stop list throw, as a call to an object that is being reset does; or,
 * while `lente` is set, each of them answers only after twenty seconds. Every
 * other call is the real one. `/__pannes` sets them, or says how many are left.
 */

const OPS = 'test-fulfillment-ops-secret-illisible';
const INTAKE = 'test-fulfillment-write-secret-illisible';
const READ = 'test-supply-read-secret-illisible';
const ARRETEE = 'Chaussures';
const PV_ARRETE = 'pv-ill-chaussures';
const PV_VOISIN = 'pv-ill-sacs';
const PV_SANS_PHOTO = 'pv-ill-sans-photo';

const ENTREE = `
import worker, { FulfillmentDO, OfferDO } from './worker.mjs';
export { FulfillmentDO };
let pannes = 0;
let lente = false;
export class OffresAvecPanne extends OfferDO {
  async fetch(request) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/arrets') {
      if (pannes > 0) {
        pannes -= 1;
        throw new Error('Durable Object reset because its code was updated.');
      }
      if (lente) await new Promise((r) => setTimeout(r, 20_000));
    }
    return super.fetch(request);
  }
}
export default {
  async fetch(request, env, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname !== '/__pannes') return worker.fetch(request, env, ctx);
    if (searchParams.has('n')) pannes = Number(searchParams.get('n'));
    if (searchParams.has('lente')) lente = searchParams.get('lente') === '1';
    return Response.json({ restantes: pannes });
  },
};
`;

const sorties: string[] = [];
const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'entree.mjs', contents: ENTREE },
    { type: 'ESModule', path: 'worker.mjs', contents: readFileSync('dist/worker/worker.mjs', 'utf8') },
  ],
  durableObjects: { OFFER: 'OffresAvecPanne', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
  handleStructuredLogs: (l) => {
    sorties.push(l.message);
  },
});
afterAll(async () => {
  await mf.dispose();
});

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
const pannes = async (n?: number): Promise<number> =>
  (await appel('GET', `/__pannes${n === undefined ? '' : `?n=${n}`}`, null, '')).json['restantes'] as number;
/** One ask while the next `n` reads of the stop list fail; every failure must have been met. */
async function avecPannes<T>(n: number, demande: () => Promise<T>): Promise<T> {
  await pannes(n);
  const r = await demande();
  expect(await pannes(), 'the fault was never met').toBe(0);
  return r;
}
const page = (pv: string) => appel('GET', `/supply-projection/${pv}`, null, READ);
const avertissements = (): Record<string, unknown>[] =>
  sorties.flatMap((m) => {
    try {
      const l = JSON.parse(m) as Record<string, unknown>;
      return l['msg'] === 'category_stops_unread' ? [l] : [];
    } catch {
      return [];
    }
  });

let fournisseur = '';
let code = '';
async function produit(pv: string, category: string, photos: boolean): Promise<void> {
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
    ...(photos ? { assets: PHOTOS } : {}),
    asOf: new Date().toISOString(),
  }, OPS);
  expect(r.status, r.text).toBe(200);
}

beforeAll(async () => {
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  fournisseur = admis.supplierId;
  code = admis.code;
  await produit(PV_ARRETE, ARRETEE, true);
  await produit(PV_VOISIN, 'Sacs', true);
  await produit(PV_SANS_PHOTO, 'Sacs', false);
  expect((await appel('POST', '/offers/categories-arretees', { category: ARRETEE, stopped: true }, OPS)).status).toBe(200);
}, 60_000);

describe('one ask fails, as it does when a release resets the object', () => {
  it('the second ask answers: the stopped product is refused by name, the other is sold', async () => {
    const arrete = await avecPannes(1, () => page(PV_ARRETE));
    expect(`${arrete.status} ${String(arrete.json['reason'])}`).toBe('409 category_stopped');
    expect((await avecPannes(1, () => page(PV_VOISIN))).status).toBe(200);
    const lue = await avecPannes(1, () => appel('GET', '/offers/categories-arretees', null, OPS));
    expect(lue.status, lue.text).toBe(200);
  });
});

describe('both asks fail: nobody can say what is stopped', () => {
  it('no product is said to be on sale: its page and the catalogue answer 503', async () => {
    for (const pv of [PV_ARRETE, PV_VOISIN]) {
      const p = await avecPannes(2, () => page(pv));
      expect(p.status, `${pv}: ${p.text}`).toBe(503);
      expect(p.json).toEqual({ service: 'offer-service', status: 'unreadable', reason: 'category_stops_unread' });
    }
    const c = await avecPannes(2, () => appel('GET', '/supply-projections', null, READ));
    expect(c.status, c.text).toBe(503);
    expect(c.json).toEqual({ service: 'offer-service', status: 'unreadable', reason: 'category_stops_unread' });
  });

  it('a product off sale for another reason still says it, and an unknown one is still unknown', async () => {
    const p = await avecPannes(2, () => page(PV_SANS_PHOTO));
    expect(`${p.status} ${String(p.json['reason'])}`).toBe('409 no_photo');
    const inconnu = await avecPannes(2, () => page('pv-ill-jamais-vu'));
    expect(`${inconnu.status} ${String(inconnu.json['reason'])}`).toBe('404 unknown_product_version');
  });

  it('his lists, the supplier\'s and the stop page answer 503, never « on sale » nor « nothing stopped »', async () => {
    for (const [chemin, cle] of [
      ['/offers/inventaire?limit=40', OPS], ['/offers/inventaire', OPS], [`/offers?supplierId=${fournisseur}`, OPS],
      ['/offers/mine?limit=40', code], ['/offers/categories-arretees', OPS],
    ] as const) {
      const r = await avecPannes(2, () => appel('GET', chemin, null, cle));
      expect(r.status, `${chemin}: ${r.text}`).toBe(503);
      expect(r.json, chemin).toEqual({ ok: false, reason: 'arrets_unavailable' });
    }
  });

  it('a buyer who is paying still gets her unit set aside, with one warn line that says nothing of her', async () => {
    const h = await avecPannes(2, () =>
      appel('POST', '/fulfillment/stock-hold', { productVersionId: PV_VOISIN, reservationId: 'res-ill-1', orderId: 'ord-ill-1' }, INTAKE));
    expect(h.status, h.text).toBe(200);
    expect(h.json['status']).toBe('held');
    expect(((await page(PV_VOISIN)).json['value'] as { available: number }).available).toBe(4);
    for (let i = 0; i < 40 && avertissements().length === 0; i += 1) await new Promise((r) => setTimeout(r, 50));
    const w = avertissements();
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ level: 'warn', productVersionId: PV_VOISIN });
    expect(JSON.stringify(w[0])).not.toMatch(/res-ill-1|ord-ill-1/);
  });

  it('a list that answers slowly does not hold her payment: her unit is set aside before Shop+ stops waiting', async () => {
    const lus = avertissements().length;
    await appel('GET', '/__pannes?lente=1', null, '');
    const durees: number[] = [];
    const etats: unknown[] = [];
    // Three asks for the same unit, the quickest one judged: a busy machine does not decide.
    for (let i = 0; i < 3; i += 1) {
      const debut = Date.now();
      const h = await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV_VOISIN, reservationId: 'res-ill-3', orderId: 'ord-ill-3' }, INTAKE);
      durees.push(Date.now() - debut);
      etats.push(h.json['status']);
    }
    await appel('GET', '/__pannes?lente=0', null, '');
    expect(etats).toEqual(['held', 'idempotent', 'idempotent']);
    expect(Math.min(...durees), `Shop+ gives the whole ask 2 000 ms; it took ${durees.join(', ')}`).toBeLessThan(2_000);
    expect(((await page(PV_VOISIN)).json['value'] as { available: number }).available).toBe(3);
    for (let i = 0; i < 40 && avertissements().length < lus + 3; i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(avertissements(), 'one warn line for each ask that went on without the list').toHaveLength(lus + 3);
  }, 70_000);

  it('the list reads again: the stopped category is still stopped, and nothing was lost', async () => {
    expect(`${(await page(PV_ARRETE)).status}`).toBe('409');
    expect((await appel('GET', '/supply-projections', null, READ)).json['items']).toHaveLength(1);
    const h = await appel('POST', '/fulfillment/stock-hold', { productVersionId: PV_ARRETE, reservationId: 'res-ill-2', orderId: 'ord-ill-2' }, INTAKE);
    expect(h.json).toEqual({ error: 'unavailable', reason: 'category_stopped' });
  });
});
